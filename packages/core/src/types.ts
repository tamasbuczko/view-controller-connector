/** Locked public types — see docs/api-surface.md */

export type ConnectionMode = "1-1" | "1-n" | "n-1" | "n-n";
export type Role = "observer" | "view" | "controller";
export type DisconnectPolicy =
  | "observer-only"
  | "observer+view"
  | "observer+view+self-leave";
export type ConflictStrategy =
  | "last-write-wins"
  | "active-lock"
  | "media-exclusive";
export type Delivery = "reliable" | "lossy";
export type SessionStatus =
  | "idle"
  | "preparing"
  | "active"
  | "closing"
  | "closed";

export type HealthLevel = "ok" | "warn" | "bad";

export interface PeerHealth {
  peerId: string;
  ice: string;
  connection: string;
  dcState: string;
  dcBuffered: number;
  framesDelta: number | null;
  blackCam: boolean;
  outboundCongested: boolean;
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

export type VccErrorCode =
  | "CONFIG_INVALID"
  | "MODE_NOT_ALLOWED"
  | "SESSION_NOT_FOUND"
  | "TOKEN_INVALID"
  | "TOKEN_CONSUMED"
  | "POLICY_DENIED"
  | "NAME_NOT_IN_CATALOG"
  | "TARGET_OUT_OF_SCOPE"
  | "SIGNALING_DISCONNECT"
  | "ICE_FAILED"
  | "MEDIA_DENIED"
  | "RECORDING_FAILED"
  | "NOT_IMPLEMENTED"
  | "INTERNAL";

export interface VccError {
  code: VccErrorCode;
  message: string;
  retryable?: boolean;
  cause?: unknown;
}

export interface IceServersConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface CatalogEntry {
  name: string;
  type: "event" | "feature" | "asset" | "state" | "system";
  delivery?: Delivery;
  payloadSchema?: unknown;
}

export interface GroupTemplate {
  id: string;
  label?: string;
  maxMembers: number;
  memberRoles?: ["view"];
}

export interface VccConfig {
  signaling: {
    adapter: "websocket" | "php-poll";
    url: string;
    /**
     * If true, `send()` may fall back to signaling `data.relay`.
     * Default false — domain messages go over WebRTC DataChannel only.
     */
    dataRelayFallback?: boolean;
  };
  media?: {
    transport: "p2p" | "sfu";
    iceServers?: IceServersConfig[];
    /**
     * Only advertise/accept host|srflx ICE addresses under this prefix
     * (e.g. `"192.168.137."`). Drops Chrome mDNS `*.local` host candidates
     * that break laptop-hotspot P2P. Set from `VCC_LAN_IP` in demó config.
     */
    iceHostFilter?: string;
  };
  allowedModes: ConnectionMode[];
  defaultMode: ConnectionMode;
  disconnectPolicy: DisconnectPolicy;
  groupTemplates: GroupTemplate[];
  catalog: CatalogEntry[];
  featureConflict?: Record<string, ConflictStrategy>;
  limits?: { maxPeers?: number; maxCameras?: number };
  /**
   * Offline `licence.json` body. Invalid / missing → demo mode (warn only).
   * @see packages/core/src/licence.ts
   */
  licence?: unknown;
}

export type PairingTarget =
  | { type: "view"; viewId: string }
  | { type: "group"; groupId: string };

export interface PairPayload {
  v: 1;
  sessionId: string;
  target: PairingTarget;
  pairToken: string;
  signalingUrl: string;
  mode: ConnectionMode;
  uri: string;
}

export interface TopologySnapshot {
  sessionId: string;
  mode: ConnectionMode;
  peers: Array<{
    id: string;
    role: Role;
    label?: string;
    groups: string[];
  }>;
  groups: Array<{ id: string; members: string[] }>;
  links: Array<{
    controllerId: string;
    viewId: string;
    state: "pairing" | "connected" | "failed";
  }>;
}

/** Active session summary from signaling `session.list`. */
export interface SessionListItem {
  id: string;
  code: string;
  mode: ConnectionMode;
  peerCounts: {
    observer: number;
    view: number;
    controller: number;
  };
  createdAt: number;
}

export interface OutboundMessage {
  name: string;
  payload?: unknown;
  to?: string | string[] | "*";
  delivery?: Delivery;
}

export interface InboundMessage {
  v: 1;
  id: string;
  name: string;
  type: string;
  ts: number;
  from: string;
  to: string | string[];
  payload: unknown;
  delivery: Delivery;
  replyTo?: string;
}

export interface PublishMediaOpts {
  kind: "camera" | "microphone" | "screen" | "custom";
  track?: MediaStreamTrack;
  stream?: MediaStream;
  to?: string | string[] | "*";
  label?: string;
}

export interface MediaPublication {
  id: string;
  kind: string;
  /** Local MediaStream when the SDK acquired or was given one. */
  stream?: MediaStream;
  stop(): Promise<void>;
}

export interface RemoteTrackEvent {
  track: MediaStreamTrack;
  stream: MediaStream;
  from: string;
  publicationId: string;
  label?: string;
}

export interface RecordOpts {
  windowSeconds?: number;
  trackIds?: string[];
  /** Prefer an explicit local stream (e.g. video.captureStream()). */
  stream?: MediaStream;
  /** Live preview <video> elements — drawn to canvas for MediaRecorder. */
  videos?: HTMLVideoElement[];
  /**
   * Clockwise quarter-turns (0–3) when sampling preview into the record
   * canvas. Default 0 = natural phone orientation (portrait/landscape as filmed).
   */
  rotateQuarterTurns?: number;
  /**
   * Resume same bout after replay — keep existing archives, do not wipe buffer.
   */
  continueBout?: boolean;
}

export interface ReplayQuery {
  lastSeconds?: number;
  fromTs?: number;
  toTs?: number;
  trackIds?: string[];
}

export interface ReplaySession {
  play(): Promise<void>;
  pause(): void;
  setRate(rate: number): void;
  seek(offsetMs: number): Promise<void>;
  /** Single <video> or multi-cam grid container (optional host). */
  getElement(): HTMLElement | null;
  /** Synced lane videos (0–4). */
  getVideos(): HTMLVideoElement[];
  /** Max duration across lanes (ms); 0 if unknown. */
  getDurationMs(): number;
  close(): void;
}

export interface SessionEvents {
  status: (s: SessionStatus) => void;
  topology: (t: TopologySnapshot) => void;
  message: (m: InboundMessage) => void;
  track: (e: RemoteTrackEvent) => void;
  trackEnded: (publicationId: string, from: string) => void;
  pairingQr: (e: {
    target: PairingTarget;
    payload: PairPayload;
    visible: boolean;
  }) => void;
  peerJoined: (peerId: string) => void;
  peerLeft: (peerId: string, reason?: string) => void;
  conflict: (e: {
    name: string;
    strategy: ConflictStrategy;
    winnerPeerId?: string;
  }) => void;
  error: (e: VccError) => void;
  recording: (e: { active: boolean }) => void;
  /** A2 connection health (ICE / DC / black-cam / signaling). */
  health: (h: ConnectionHealth) => void;
}
