/** Connection health snapshots + anonymized diagnostics (A2). */

export type HealthLevel = "ok" | "warn" | "bad";

export interface PeerHealth {
  peerId: string;
  ice: string;
  connection: string;
  dcState: string;
  dcBuffered: number;
  /** Inbound video framesDecoded delta over last probe window; null if unknown. */
  framesDelta: number | null;
  /** True when remote video looks black/stalled (muted or no new frames). */
  blackCam: boolean;
  /** Outbound encoder limited by bandwidth/cpu or high remote loss. */
  outboundCongested: boolean;
  /** Current outbound video backpressure step (0 = full quality). */
  backpressureStep: number;
  lastRttMs: number | null;
  level: HealthLevel;
}

export interface ConnectionHealth {
  ts: number;
  signaling: HealthLevel;
  signalingDetail: string;
  peers: PeerHealth[];
  level: HealthLevel;
}

export interface DiagPeer {
  peerIdPrefix: string;
  ice: string;
  connection: string;
  dcState: string;
  blackCam: boolean;
  framesDelta: number | null;
  outboundCongested: boolean;
  backpressureStep: number;
  lastRttMs: number | null;
  level: HealthLevel;
}

/** Token-free diagnostics blob for one-click export. */
export interface DiagnosticsExport {
  v: 1;
  exportedAt: string;
  role: string | null;
  mode: string | null;
  sessionIdPrefix: string | null;
  signalingUrlHost: string;
  health: ConnectionHealth;
  peers: DiagPeer[];
  notes: string[];
}

export function worstLevel(...levels: HealthLevel[]): HealthLevel {
  if (levels.includes("bad")) return "bad";
  if (levels.includes("warn")) return "warn";
  return "ok";
}

export function peerHealthLevel(p: {
  ice: string;
  connection: string;
  dcState: string;
  blackCam: boolean;
  dcBuffered: number;
  outboundCongested?: boolean;
}): HealthLevel {
  if (
    p.connection === "failed" ||
    p.ice === "failed" ||
    p.dcState === "closed"
  ) {
    return "bad";
  }
  if (
    p.connection === "disconnected" ||
    p.ice === "disconnected" ||
    p.ice === "checking" ||
    p.dcState !== "open" ||
    p.blackCam ||
    p.dcBuffered > 256_000 ||
    p.outboundCongested
  ) {
    return "warn";
  }
  return "ok";
}

export function summarizeHealth(
  signaling: HealthLevel,
  peers: PeerHealth[],
): ConnectionHealth {
  const level = worstLevel(signaling, ...peers.map((p) => p.level));
  return {
    ts: Date.now(),
    signaling,
    signalingDetail:
      signaling === "ok"
        ? "connected"
        : signaling === "warn"
          ? "reconnecting"
          : "down",
    peers,
    level,
  };
}

export function buildDiagnostics(opts: {
  role: string | null;
  mode: string | null;
  sessionId: string | null;
  signalingUrl: string;
  health: ConnectionHealth;
}): DiagnosticsExport {
  let host = "";
  try {
    host = new URL(opts.signalingUrl).host;
  } catch {
    host = "(invalid)";
  }
  return {
    v: 1,
    exportedAt: new Date().toISOString(),
    role: opts.role,
    mode: opts.mode,
    sessionIdPrefix: opts.sessionId ? opts.sessionId.slice(0, 10) : null,
    signalingUrlHost: host,
    health: opts.health,
    peers: opts.health.peers.map((p) => ({
      peerIdPrefix: p.peerId.slice(0, 10),
      ice: p.ice,
      connection: p.connection,
      dcState: p.dcState,
      blackCam: p.blackCam,
      framesDelta: p.framesDelta,
      outboundCongested: p.outboundCongested,
      backpressureStep: p.backpressureStep,
      lastRttMs: p.lastRttMs,
      level: p.level,
    })),
    notes: [
      "No pair tokens, full session codes, or secrets included.",
      "Peer ids truncated.",
      "backpressureStep 0 = full quality; higher = reduced bitrate/scale.",
    ],
  };
}

/** Detect stalled inbound video via framesDecoded (black / frozen). */
export async function probeInboundVideo(
  pc: RTCPeerConnection,
  prevFrames: Map<string, number>,
): Promise<{ framesDelta: number | null; blackCam: boolean }> {
  try {
    const stats = await pc.getStats();
    let framesDelta: number | null = null;
    let anyVideo = false;
    let stalled = true;
    stats.forEach((r) => {
      if (r.type !== "inbound-rtp") return;
      const row = r as RTCInboundRtpStreamStats & { framesDecoded?: number };
      if (row.kind !== "video" && (row as { mediaType?: string }).mediaType !== "video") {
        if (typeof row.framesDecoded !== "number") return;
      }
      if (typeof row.framesDecoded !== "number") return;
      anyVideo = true;
      const id = String(row.id ?? row.ssrc ?? "v");
      const prev = prevFrames.get(id);
      const delta = prev == null ? 0 : row.framesDecoded - prev;
      prevFrames.set(id, row.framesDecoded);
      framesDelta = (framesDelta ?? 0) + delta;
      if (delta > 0) stalled = false;
    });
    if (!anyVideo) return { framesDelta: null, blackCam: false };
    return { framesDelta, blackCam: stalled && framesDelta === 0 };
  } catch {
    return { framesDelta: null, blackCam: false };
  }
}

/**
 * Detect outbound video congestion for A2 bitrate backpressure.
 * Uses qualityLimitationReason + remote-inbound loss / RTT when available.
 */
export async function probeOutboundCongestion(
  pc: RTCPeerConnection,
): Promise<{ congested: boolean; qualityLimitation: string | null }> {
  try {
    const stats = await pc.getStats();
    let congested = false;
    let qualityLimitation: string | null = null;
    stats.forEach((r) => {
      if (r.type === "outbound-rtp") {
        const row = r as RTCOutboundRtpStreamStats & {
          qualityLimitationReason?: string;
          mediaType?: string;
        };
        const isVideo =
          row.kind === "video" || row.mediaType === "video";
        if (!isVideo) return;
        const q = row.qualityLimitationReason;
        if (q === "bandwidth" || q === "cpu") {
          congested = true;
          qualityLimitation = q;
        }
      }
      if (r.type === "remote-inbound-rtp") {
        const row = r as RTCStats & {
          kind?: string;
          mediaType?: string;
          fractionLost?: number;
          roundTripTime?: number;
        };
        const isVideo =
          row.kind === "video" || row.mediaType === "video";
        if (!isVideo) return;
        if (typeof row.fractionLost === "number" && row.fractionLost > 0.05) {
          congested = true;
        }
        if (
          typeof row.roundTripTime === "number" &&
          row.roundTripTime > 0.4
        ) {
          congested = true;
        }
      }
    });
    return { congested, qualityLimitation };
  } catch {
    return { congested: false, qualityLimitation: null };
  }
}
