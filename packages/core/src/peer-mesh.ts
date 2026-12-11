import { Backoff, sleep } from "./backoff.js";
import {
  peerHealthLevel,
  probeInboundVideo,
  probeOutboundCongestion,
  type PeerHealth,
} from "./connection-health.js";
import {
  applyEncoderBackpressure,
  DC_BUFFER_WARN_BYTES,
  encoderTargetsForStep,
  localBackpressureTrigger,
  meshInboundStutter,
  nextBackpressureStep,
  shouldEaseBackpressure,
  type BackpressureSignals,
} from "./media-backpressure.js";
import { VccClientError } from "./errors.js";
import type {
  IceServersConfig,
  InboundMessage,
  RemoteTrackEvent,
  TopologySnapshot,
} from "./types.js";

type SignalPayload =
  | { kind: "offer"; sdp: string }
  | { kind: "answer"; sdp: string }
  | { kind: "ice"; candidate: RTCIceCandidateInit | null };

export interface PeerMeshOpts {
  localPeerId: string;
  role: "observer" | "view" | "controller";
  iceServers: IceServersConfig[];
  /** Prefer this LAN prefix; drop mDNS host and off-subnet host/srflx. */
  iceHostFilter?: string;
  relaySignal: (toPeerId: string, payload: SignalPayload) => void;
  onMessage: (msg: InboundMessage) => void;
  onTrack: (e: RemoteTrackEvent) => void;
  onTrackEnded: (publicationId: string, from: string) => void;
  onIceFailed?: (remotePeerId: string) => void;
  onIceState?: (remotePeerId: string, state: string) => void;
  /** Fired when auto ICE restart begins / succeeds / gives up. */
  onHeal?: (
    remotePeerId: string,
    phase: "restart" | "recovered" | "gave-up",
  ) => void;
}

interface PeerEntry {
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  makingOffer: boolean;
  ignoreOffer: boolean;
  /** Controller is impolite offerer; View is polite. */
  polite: boolean;
  /** senderId → publicationId for local publishes on this PC */
  senders: Map<string, RTCRtpSender>;
  healBackoff: Backoff;
  healing: boolean;
  lastRttMs: number | null;
  prevFrames: Map<string, number>;
  disconnectTimer: ReturnType<typeof setTimeout> | null;
  /** Outbound video encoder backpressure step (0 = full quality). */
  backpressureStep: number;
}

interface LocalPublication {
  id: string;
  kind: string;
  label?: string;
  track: MediaStreamTrack;
  stream: MediaStream;
  targets: string[];
  /** Publish to all current + future linked peers. */
  broadcast: boolean;
}

const DC_LABEL = "vcc";

/** Poll until DataChannel bufferedAmount drops or timeout. */
async function waitDcBufferedBelow(
  dc: RTCDataChannel,
  below: number,
  timeoutMs: number,
): Promise<void> {
  const start = Date.now();
  while (dc.bufferedAmount > below && Date.now() - start < timeoutMs) {
    await sleep(50);
  }
}

export class PeerMesh {
  private readonly opts: PeerMeshOpts;
  private readonly peers = new Map<string, PeerEntry>();
  private readonly publications = new Map<string, LocalPublication>();
  private pubSeq = 0;
  private closed = false;

  constructor(opts: PeerMeshOpts) {
    this.opts = opts;
  }

  /** Sync mesh to topology links involving the local peer. */
  syncTopology(topology: TopologySnapshot): void {
    if (this.closed) return;
    const wanted = new Set<string>();
    for (const link of topology.links) {
      if (link.state === "failed") continue;
      if (link.controllerId === this.opts.localPeerId) {
        wanted.add(link.viewId);
      } else if (link.viewId === this.opts.localPeerId) {
        wanted.add(link.controllerId);
      }
    }
    for (const id of wanted) {
      void this.ensurePeer(id).then(() => {
        void this.attachBroadcastPubs(id);
      });
    }
    for (const id of [...this.peers.keys()]) {
      if (!wanted.has(id)) this.teardownPeer(id);
    }
  }

  async handleSignal(fromPeerId: string, payload: SignalPayload): Promise<void> {
    if (this.closed) return;
    const entry = await this.ensurePeer(fromPeerId);
    const { pc } = entry;

    try {
      if (payload.kind === "offer") {
        const offerCollision =
          entry.makingOffer || pc.signalingState !== "stable";
        entry.ignoreOffer = !entry.polite && offerCollision;
        if (entry.ignoreOffer) return;
        await pc.setRemoteDescription({ type: "offer", sdp: payload.sdp });
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        this.opts.relaySignal(fromPeerId, {
          kind: "answer",
          sdp: answer.sdp ?? "",
        });
      } else if (payload.kind === "answer") {
        await pc.setRemoteDescription({ type: "answer", sdp: payload.sdp });
      } else if (payload.kind === "ice") {
        if (payload.candidate) {
          try {
            await pc.addIceCandidate(payload.candidate);
          } catch {
            if (!entry.ignoreOffer) throw new Error("addIceCandidate failed");
          }
        } else {
          await pc.addIceCandidate(null);
        }
      }
    } catch (e) {
      this.opts.onIceFailed?.(fromPeerId);
      throw e;
    }
  }

  async sendJson(
    to: string | string[] | "*",
    envelope: Omit<InboundMessage, "from"> & { from?: string },
  ): Promise<void> {
    const targets =
      to === "*"
        ? [...this.peers.keys()]
        : Array.isArray(to)
          ? to
          : [to];

    if (targets.length === 0) {
      throw new VccClientError(
        "TARGET_OUT_OF_SCOPE",
        "no linked peers for DataChannel send",
      );
    }

    const body = JSON.stringify({
      ...envelope,
      from: envelope.from ?? this.opts.localPeerId,
    });

    const errors: string[] = [];
    for (const id of targets) {
      try {
        const entry = await this.ensurePeer(id);
        const dc = await this.waitDc(entry, 10_000);
        if (dc.readyState !== "open") {
          errors.push(`${id}: dc ${dc.readyState}`);
          continue;
        }
        // A2: wait for DC backlog to drain before enqueue (score/state must not grow unbounded).
        if (dc.bufferedAmount > DC_BUFFER_WARN_BYTES) {
          await waitDcBufferedBelow(dc, DC_BUFFER_WARN_BYTES, 2_000);
        }
        if (dc.bufferedAmount > DC_BUFFER_WARN_BYTES * 2) {
          errors.push(`${id}: dc backpressure`);
          continue;
        }
        dc.send(body);
      } catch (e) {
        errors.push(`${id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (errors.length === targets.length) {
      throw new VccClientError(
        "ICE_FAILED",
        `DataChannel send failed: ${errors.join("; ")}`,
        { retryable: true },
      );
    }
  }

  async publishTrack(opts: {
    kind: string;
    track: MediaStreamTrack;
    stream: MediaStream;
    to?: string | string[] | "*";
    label?: string;
  }): Promise<{ id: string; kind: string; stop: () => Promise<void> }> {
    // Use MediaStreamTrack.id so remote ontrack / trackEnded line up.
    const id = opts.track.id || `pub_${++this.pubSeq}_${Date.now()}`;
    const broadcast = opts.to === undefined || opts.to === "*";
    const targets = broadcast
      ? [...this.peers.keys()]
      : Array.isArray(opts.to)
        ? opts.to
        : [opts.to as string];

    // Broadcast may start with zero peers (camera before any View links).
    if (!broadcast && targets.length === 0) {
      throw new VccClientError(
        "TARGET_OUT_OF_SCOPE",
        "no linked peers for publishMedia",
      );
    }

    const pub: LocalPublication = {
      id,
      kind: opts.kind,
      label: opts.label,
      track: opts.track,
      stream: opts.stream,
      targets: [...targets],
      broadcast,
    };
    this.publications.set(id, pub);

    for (const remoteId of targets) {
      await this.pushTrackToPeer(pub, remoteId);
    }

    opts.track.addEventListener("ended", () => {
      void this.unpublish(id);
    });

    return {
      id,
      kind: opts.kind,
      stop: () => this.unpublish(id),
    };
  }

  private async attachBroadcastPubs(remoteId: string): Promise<void> {
    for (const pub of this.publications.values()) {
      if (!pub.broadcast && !pub.targets.includes(remoteId)) continue;
      if (pub.targets.includes(remoteId)) {
        const entry = this.peers.get(remoteId);
        if (entry?.senders.has(pub.id)) continue;
      } else if (pub.broadcast) {
        pub.targets.push(remoteId);
      }
      await this.pushTrackToPeer(pub, remoteId);
    }
  }

  private async pushTrackToPeer(
    pub: LocalPublication,
    remoteId: string,
  ): Promise<void> {
    const entry = await this.ensurePeer(remoteId);
    if (entry.senders.has(pub.id)) return;
    const sender = entry.pc.addTrack(pub.track, pub.stream);
    entry.senders.set(pub.id, sender);
    if (!pub.targets.includes(remoteId)) pub.targets.push(remoteId);
    void this.sendJson(remoteId, {
      v: 1,
      id: `meta_${pub.id}`,
      name: "vcc.media.meta",
      type: "system",
      ts: Date.now(),
      to: remoteId,
      payload: {
        publicationId: pub.id,
        kind: pub.kind,
        label: pub.label,
        trackId: pub.track.id,
      },
      delivery: "reliable",
    }).catch(() => {
      /* meta best-effort; track still flows */
    });
    await this.makeOffer(remoteId, entry);
  }

  async unpublish(publicationId: string): Promise<void> {
    const pub = this.publications.get(publicationId);
    if (!pub) return;
    this.publications.delete(publicationId);

    for (const remoteId of pub.targets) {
      const entry = this.peers.get(remoteId);
      if (!entry) continue;
      const sender = entry.senders.get(publicationId);
      if (sender) {
        try {
          entry.pc.removeTrack(sender);
        } catch {
          /* ignore */
        }
        entry.senders.delete(publicationId);
      }
      void this.sendJson(remoteId, {
        v: 1,
        id: `end_${publicationId}`,
        name: "vcc.media.ended",
        type: "system",
        ts: Date.now(),
        to: remoteId,
        payload: { publicationId },
        delivery: "reliable",
      }).catch(() => undefined);
      void this.makeOffer(remoteId, entry);
    }

    try {
      pub.track.stop();
    } catch {
      /* ignore */
    }
  }

  close(): void {
    this.closed = true;
    for (const id of [...this.publications.keys()]) {
      void this.unpublish(id);
    }
    for (const id of [...this.peers.keys()]) this.teardownPeer(id);
  }

  /** Snapshot mesh health for Autopilot / diagnostics. */
  async collectHealth(): Promise<PeerHealth[]> {
    const out: PeerHealth[] = [];
    const signals: BackpressureSignals[] = [];

    for (const [peerId, entry] of this.peers) {
      const { framesDelta, blackCam: stalled } = await probeInboundVideo(
        entry.pc,
        entry.prevFrames,
      );
      const { congested: outboundCongested } = await probeOutboundCongestion(
        entry.pc,
      );
      const mutedBlack = [...entry.pc.getReceivers()].some(
        (r) => r.track?.kind === "video" && (r.track.muted || r.track.readyState !== "live"),
      );
      const blackCam = stalled || mutedBlack;
      const ice = entry.pc.iceConnectionState;
      const connection = entry.pc.connectionState;
      const dcState = entry.dc?.readyState ?? "none";
      const dcBuffered = entry.dc?.bufferedAmount ?? 0;
      const snap = {
        ice,
        connection,
        dcState,
        blackCam,
        dcBuffered,
        outboundCongested,
      };
      const bp: BackpressureSignals = {
        dcBuffered,
        blackCam,
        framesDelta,
        outboundCongested,
      };
      signals.push(bp);
      out.push({
        peerId,
        ice,
        connection,
        dcState,
        dcBuffered,
        framesDelta,
        blackCam,
        outboundCongested,
        backpressureStep: entry.backpressureStep,
        lastRttMs: entry.lastRttMs,
        level: peerHealthLevel(snap),
      });
    }

    await this.reconcileVideoBackpressure(signals);
    // Reflect steps after reconcile (health consumers / soak).
    let j = 0;
    for (const entry of this.peers.values()) {
      const row = out[j++];
      if (row) row.backpressureStep = entry.backpressureStep;
    }
    return out;
  }

  private hasVideoSenders(entry: PeerEntry): boolean {
    for (const sender of entry.senders.values()) {
      if (sender.track?.kind === "video") return true;
    }
    return false;
  }

  private async reconcileVideoBackpressure(
    signals: BackpressureSignals[],
  ): Promise<void> {
    if (signals.length === 0) return;
    const inboundStall = meshInboundStutter(signals);
    const meshEase = shouldEaseBackpressure(signals);

    let i = 0;
    for (const entry of this.peers.values()) {
      const sig = signals[i++]!;
      const local = localBackpressureTrigger(sig);
      const publishPressure =
        local || (inboundStall && this.hasVideoSenders(entry));

      const prevStep = entry.backpressureStep;
      if (publishPressure) {
        entry.backpressureStep = nextBackpressureStep(
          entry.backpressureStep,
          "worse",
        );
      } else if (meshEase && entry.backpressureStep > 0) {
        entry.backpressureStep = nextBackpressureStep(
          entry.backpressureStep,
          "better",
        );
      }

      // Apply when step changes (including ease back to 0 = restore full bitrate).
      const stepChanged = entry.backpressureStep !== prevStep;
      if (!stepChanged && entry.backpressureStep === 0) continue;

      const targets = encoderTargetsForStep(entry.backpressureStep);
      for (const sender of entry.senders.values()) {
        await applyEncoderBackpressure(sender, targets);
      }
    }
  }

  /** Controller-driven ICE restart (View waits for remote offer). */
  async restartIce(remoteId: string): Promise<void> {
    const entry = this.peers.get(remoteId);
    if (!entry || this.closed) return;
    if (entry.polite) return; // View: polite side waits for controller offer
    try {
      entry.healBackoff.next(); // count attempt
      this.opts.onHeal?.(remoteId, "restart");
      if (typeof entry.pc.restartIce === "function") {
        entry.pc.restartIce();
      }
      await this.makeOffer(remoteId, entry);
    } catch {
      this.opts.onIceFailed?.(remoteId);
    }
  }

  private iceConfig(): RTCConfiguration {
    return {
      iceServers: this.opts.iceServers.map((s) => ({
        urls: s.urls,
        username: s.username,
        credential: s.credential,
      })),
      iceCandidatePoolSize: 4,
    };
  }

  private async ensurePeer(remoteId: string): Promise<PeerEntry> {
    const existing = this.peers.get(remoteId);
    if (existing) return existing;

    if (typeof RTCPeerConnection === "undefined") {
      throw new VccClientError(
        "NOT_IMPLEMENTED",
        "RTCPeerConnection unavailable in this runtime",
      );
    }

    const polite = this.opts.role !== "controller";
    const pc = new RTCPeerConnection(this.iceConfig());
    const entry: PeerEntry = {
      pc,
      dc: null,
      makingOffer: false,
      ignoreOffer: false,
      polite,
      senders: new Map(),
      healBackoff: new Backoff({ baseMs: 500, maxMs: 10_000 }),
      healing: false,
      lastRttMs: null,
      prevFrames: new Map(),
      disconnectTimer: null,
      backpressureStep: 0,
    };
    this.peers.set(remoteId, entry);

    pc.onicecandidate = (ev) => {
      if (ev.candidate && !allowIceCandidate(ev.candidate, this.opts.iceHostFilter)) {
        return;
      }
      this.opts.relaySignal(remoteId, {
        kind: "ice",
        candidate: ev.candidate ? ev.candidate.toJSON() : null,
      });
    };

    pc.oniceconnectionstatechange = () => {
      this.opts.onIceState?.(remoteId, pc.iceConnectionState);
      this.noteConnectivity(remoteId, entry);
    };

    pc.onconnectionstatechange = () => {
      this.opts.onIceState?.(remoteId, pc.connectionState);
      this.noteConnectivity(remoteId, entry);
    };

    pc.ontrack = (ev) => {
      const track = ev.track;
      const stream = ev.streams[0] ?? new MediaStream([track]);
      const publicationId = track.id;
      this.opts.onTrack({
        track,
        stream,
        from: remoteId,
        publicationId,
        label: track.label,
      });
      track.addEventListener("ended", () => {
        this.opts.onTrackEnded(publicationId, remoteId);
      });
    };

    pc.ondatachannel = (ev) => {
      if (ev.channel.label === DC_LABEL) {
        this.bindDc(entry, ev.channel);
      }
    };

    // Attach any already-published local tracks to a newly linked peer.
    for (const pub of this.publications.values()) {
      if (pub.broadcast || pub.targets.includes(remoteId) || pub.targets.length === 0) {
        if (!pub.targets.includes(remoteId)) pub.targets.push(remoteId);
        const sender = pc.addTrack(pub.track, pub.stream);
        entry.senders.set(pub.id, sender);
      }
    }

    if (!polite) {
      // Controller creates the DataChannel and offers.
      const dc = pc.createDataChannel(DC_LABEL, { ordered: true });
      this.bindDc(entry, dc);
      void this.makeOffer(remoteId, entry);
    }

    return entry;
  }

  private async makeOffer(remoteId: string, entry: PeerEntry): Promise<void> {
    try {
      entry.makingOffer = true;
      const offer = await entry.pc.createOffer();
      await entry.pc.setLocalDescription(offer);
      this.opts.relaySignal(remoteId, {
        kind: "offer",
        sdp: offer.sdp ?? "",
      });
    } catch {
      this.opts.onIceFailed?.(remoteId);
    } finally {
      entry.makingOffer = false;
    }
  }

  private bindDc(entry: PeerEntry, dc: RTCDataChannel): void {
    entry.dc = dc;
    dc.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as InboundMessage;
        this.opts.onMessage(msg);
      } catch {
        /* ignore malformed */
      }
    };
  }

  private waitDc(entry: PeerEntry, ms: number): Promise<RTCDataChannel> {
    if (entry.dc && entry.dc.readyState === "open") {
      return Promise.resolve(entry.dc);
    }
    return new Promise((resolve, reject) => {
      const start = Date.now();
      const tick = () => {
        if (entry.dc?.readyState === "open") {
          resolve(entry.dc);
          return;
        }
        if (Date.now() - start > ms) {
          reject(new Error("DataChannel open timeout"));
          return;
        }
        setTimeout(tick, 50);
      };
      if (entry.dc) {
        entry.dc.addEventListener("open", () => resolve(entry.dc!), {
          once: true,
        });
      }
      tick();
    });
  }

  private noteConnectivity(remoteId: string, entry: PeerEntry): void {
    const ice = entry.pc.iceConnectionState;
    const conn = entry.pc.connectionState;
    if (ice === "connected" || ice === "completed" || conn === "connected") {
      if (entry.disconnectTimer) {
        clearTimeout(entry.disconnectTimer);
        entry.disconnectTimer = null;
      }
      if (entry.healing) {
        entry.healing = false;
        entry.healBackoff.reset();
        this.opts.onHeal?.(remoteId, "recovered");
      }
      return;
    }
    if (ice === "failed" || conn === "failed") {
      void this.scheduleHeal(remoteId, entry, 0);
      return;
    }
    if (ice === "disconnected" || conn === "disconnected") {
      if (entry.disconnectTimer) return;
      // Brief blip grace — many Wi‑Fi toggles recover without restart.
      entry.disconnectTimer = setTimeout(() => {
        entry.disconnectTimer = null;
        const stillBad =
          entry.pc.iceConnectionState === "disconnected" ||
          entry.pc.iceConnectionState === "failed" ||
          entry.pc.connectionState === "disconnected" ||
          entry.pc.connectionState === "failed";
        if (stillBad) void this.scheduleHeal(remoteId, entry, 0);
      }, 1_500);
    }
  }

  private async scheduleHeal(
    remoteId: string,
    entry: PeerEntry,
    depth: number,
  ): Promise<void> {
    if (this.closed || !this.peers.has(remoteId)) return;
    if (entry.healing && depth === 0) return;
    if (entry.healBackoff.attempts >= 8) {
      entry.healing = false;
      this.opts.onHeal?.(remoteId, "gave-up");
      this.opts.onIceFailed?.(remoteId);
      return;
    }
    entry.healing = true;
    const wait = depth === 0 ? 0 : entry.healBackoff.next();
    if (wait > 0) await sleep(wait);
    if (this.closed || !this.peers.has(remoteId)) return;
    const ice = entry.pc.iceConnectionState;
    const conn = entry.pc.connectionState;
    if (ice === "connected" || ice === "completed" || conn === "connected") {
      entry.healing = false;
      entry.healBackoff.reset();
      this.opts.onHeal?.(remoteId, "recovered");
      return;
    }
    if (!entry.polite) {
      this.opts.onHeal?.(remoteId, "restart");
      try {
        if (typeof entry.pc.restartIce === "function") entry.pc.restartIce();
        await this.makeOffer(remoteId, entry);
      } catch {
        /* retry below */
      }
    }
    // Re-check after offer / wait for remote (View).
    await sleep(entry.healBackoff.next());
    if (this.closed || !this.peers.has(remoteId)) return;
    const ok =
      entry.pc.iceConnectionState === "connected" ||
      entry.pc.iceConnectionState === "completed" ||
      entry.pc.connectionState === "connected";
    if (ok) {
      entry.healing = false;
      entry.healBackoff.reset();
      this.opts.onHeal?.(remoteId, "recovered");
      return;
    }
    await this.scheduleHeal(remoteId, entry, depth + 1);
  }

  private teardownPeer(remoteId: string): void {
    const entry = this.peers.get(remoteId);
    if (!entry) return;
    if (entry.disconnectTimer) clearTimeout(entry.disconnectTimer);
    try {
      entry.dc?.close();
    } catch {
      /* ignore */
    }
    try {
      entry.pc.close();
    } catch {
      /* ignore */
    }
    this.peers.delete(remoteId);
  }
}

/** Keep LAN-usable ICE only (hotspot + multi-homed laptops). */
export function allowIceCandidate(
  candidate: RTCIceCandidate,
  filter?: string,
): boolean {
  if (!filter) return true;
  const typ = candidate.type;
  if (typ === "relay") return true;

  const addr =
    candidate.address ||
    extractIpFromCandidate(candidate.candidate) ||
    "";

  // Chrome mDNS host obfuscation — useless across hotspot clients
  if (!addr || addr.endsWith(".local")) return false;

  if (addr.includes(":") && !addr.startsWith(filter)) return false;

  return addr.startsWith(filter);
}

function extractIpFromCandidate(cand: string): string | null {
  const m = /\s(\d{1,3}(?:\.\d{1,3}){3})\s/.exec(cand);
  return m?.[1] ?? null;
}
