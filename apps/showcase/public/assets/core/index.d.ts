/** Connection health snapshots + anonymized diagnostics (A2). */
type HealthLevel$1 = "ok" | "warn" | "bad";
interface PeerHealth$1 {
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
    level: HealthLevel$1;
}
interface ConnectionHealth$1 {
    ts: number;
    signaling: HealthLevel$1;
    signalingDetail: string;
    peers: PeerHealth$1[];
    level: HealthLevel$1;
}
interface DiagPeer {
    peerIdPrefix: string;
    ice: string;
    connection: string;
    dcState: string;
    blackCam: boolean;
    framesDelta: number | null;
    outboundCongested: boolean;
    backpressureStep: number;
    lastRttMs: number | null;
    level: HealthLevel$1;
}
/** Token-free diagnostics blob for one-click export. */
interface DiagnosticsExport {
    v: 1;
    exportedAt: string;
    role: string | null;
    mode: string | null;
    sessionIdPrefix: string | null;
    signalingUrlHost: string;
    health: ConnectionHealth$1;
    peers: DiagPeer[];
    notes: string[];
}
declare function worstLevel(...levels: HealthLevel$1[]): HealthLevel$1;
declare function peerHealthLevel(p: {
    ice: string;
    connection: string;
    dcState: string;
    blackCam: boolean;
    dcBuffered: number;
    outboundCongested?: boolean;
}): HealthLevel$1;
declare function summarizeHealth(signaling: HealthLevel$1, peers: PeerHealth$1[]): ConnectionHealth$1;
declare function buildDiagnostics(opts: {
    role: string | null;
    mode: string | null;
    sessionId: string | null;
    signalingUrl: string;
    health: ConnectionHealth$1;
}): DiagnosticsExport;
/**
 * Detect outbound video congestion for A2 bitrate backpressure.
 * Uses qualityLimitationReason + remote-inbound loss / RTT when available.
 */
declare function probeOutboundCongestion(pc: RTCPeerConnection): Promise<{
    congested: boolean;
    qualityLimitation: string | null;
}>;

/** Locked public types — see docs/api-surface.md */
type ConnectionMode = "1-1" | "1-n" | "n-1" | "n-n";
type Role = "observer" | "view" | "controller";
type DisconnectPolicy = "observer-only" | "observer+view" | "observer+view+self-leave";
type ConflictStrategy = "last-write-wins" | "active-lock" | "media-exclusive";
type Delivery = "reliable" | "lossy";
type SessionStatus = "idle" | "preparing" | "active" | "closing" | "closed";
type HealthLevel = "ok" | "warn" | "bad";
interface PeerHealth {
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
interface ConnectionHealth {
    ts: number;
    signaling: HealthLevel;
    signalingDetail: string;
    peers: PeerHealth[];
    level: HealthLevel;
}
type VccErrorCode = "CONFIG_INVALID" | "MODE_NOT_ALLOWED" | "SESSION_NOT_FOUND" | "TOKEN_INVALID" | "TOKEN_CONSUMED" | "POLICY_DENIED" | "NAME_NOT_IN_CATALOG" | "TARGET_OUT_OF_SCOPE" | "SIGNALING_DISCONNECT" | "ICE_FAILED" | "MEDIA_DENIED" | "RECORDING_FAILED" | "NOT_IMPLEMENTED" | "INTERNAL";
interface VccError {
    code: VccErrorCode;
    message: string;
    retryable?: boolean;
    cause?: unknown;
}
interface IceServersConfig {
    urls: string | string[];
    username?: string;
    credential?: string;
}
interface CatalogEntry {
    name: string;
    type: "event" | "feature" | "asset" | "state" | "system";
    delivery?: Delivery;
    payloadSchema?: unknown;
}
interface GroupTemplate {
    id: string;
    label?: string;
    maxMembers: number;
    memberRoles?: ["view"];
}
interface VccConfig {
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
    limits?: {
        maxPeers?: number;
        maxCameras?: number;
    };
    /**
     * Offline `licence.json` body. Invalid / missing → demo mode (warn only).
     * @see packages/core/src/licence.ts
     */
    licence?: unknown;
}
type PairingTarget = {
    type: "view";
    viewId: string;
} | {
    type: "group";
    groupId: string;
};
interface PairPayload {
    v: 1;
    sessionId: string;
    target: PairingTarget;
    pairToken: string;
    signalingUrl: string;
    mode: ConnectionMode;
    uri: string;
}
interface TopologySnapshot {
    sessionId: string;
    mode: ConnectionMode;
    peers: Array<{
        id: string;
        role: Role;
        label?: string;
        groups: string[];
    }>;
    groups: Array<{
        id: string;
        members: string[];
    }>;
    links: Array<{
        controllerId: string;
        viewId: string;
        state: "pairing" | "connected" | "failed";
    }>;
}
/** Active session summary from signaling `session.list`. */
interface SessionListItem {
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
interface OutboundMessage {
    name: string;
    payload?: unknown;
    to?: string | string[] | "*";
    delivery?: Delivery;
}
interface InboundMessage {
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
interface PublishMediaOpts {
    kind: "camera" | "microphone" | "screen" | "custom";
    track?: MediaStreamTrack;
    stream?: MediaStream;
    to?: string | string[] | "*";
    label?: string;
}
interface MediaPublication {
    id: string;
    kind: string;
    /** Local MediaStream when the SDK acquired or was given one. */
    stream?: MediaStream;
    stop(): Promise<void>;
}
interface RemoteTrackEvent {
    track: MediaStreamTrack;
    stream: MediaStream;
    from: string;
    publicationId: string;
    label?: string;
}
interface RecordOpts {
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
interface ReplayQuery {
    lastSeconds?: number;
    fromTs?: number;
    toTs?: number;
    trackIds?: string[];
}
interface ReplaySession {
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
interface SessionEvents {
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
    recording: (e: {
        active: boolean;
    }) => void;
    /** A2 connection health (ICE / DC / black-cam / signaling). */
    health: (h: ConnectionHealth) => void;
}

interface Session {
    readonly id: string | null;
    readonly role: Role | null;
    readonly mode: ConnectionMode | null;
    readonly status: SessionStatus;
    readonly sessionCode: string | null;
    readonly peerId: string | null;
    prepare(): Promise<void>;
    createAndActivate(opts?: {
        mode?: ConnectionMode;
    }): Promise<{
        sessionId: string;
        sessionCode: string;
    }>;
    listSessions(): Promise<SessionListItem[]>;
    setMode(mode: ConnectionMode): Promise<void>;
    defineGroup(groupId: string, memberViewIds: string[]): Promise<void>;
    deactivate(): Promise<void>;
    joinWithCode(code: string, role: "view" | "controller"): Promise<void>;
    joinWithPairToken(tokenPayload: PairPayload): Promise<void>;
    /**
     * Resume a soft-detached peer after reload / Wi‑Fi drop (no new join code).
     * Returns false when nothing is stored.
     */
    tryRestoreSession(opts?: {
        sessionCode?: string;
        role?: Role;
    }): Promise<boolean>;
    pair(tokenPayload: PairPayload): Promise<void>;
    leave(): Promise<void>;
    kick(peerId: string, reason?: string): Promise<void>;
    getTopology(): TopologySnapshot;
    getPairingPayload(target: PairingTarget): PairPayload;
    showPairingQr(target: PairingTarget): void;
    hidePairingQr(target: PairingTarget): void;
    send(msg: OutboundMessage): Promise<void>;
    publishMedia(opts: PublishMediaOpts): Promise<MediaPublication>;
    unpublishMedia(publicationId: string): Promise<void>;
    startLocalRecording(opts?: RecordOpts): Promise<void>;
    stopLocalRecording(): Promise<void>;
    openReplay(query: ReplayQuery): Promise<ReplaySession>;
    /** Latest connection health snapshot (A2). */
    getHealth(): ConnectionHealth;
    /** Anonymized diagnostics JSON (no tokens / secrets). */
    exportDiagnostics(): Promise<DiagnosticsExport>;
    on<E extends keyof SessionEvents>(event: E, handler: SessionEvents[E]): () => void;
    /**
     * Local teardown + close signaling. Soft-detach on server (no peer.leave).
     * Use leave() for an intentional permanent exit that clears resume state.
     */
    destroy(): Promise<void>;
}
declare function createSession(config: VccConfig): Session;

/** Offline Site licence — soft-fail to demo mode (A3). No secrets / online check. */
type LicenceSku = "site" | "event" | "isv" | "demo";
interface VccLicenceFile {
    schemaVersion: 1;
    sku: LicenceSku;
    siteKey: string;
    issuedAt?: string;
    expiresAt?: string | null;
    org?: string;
}
type LicenceMode = "licensed" | "demo";
interface LicenceStatus {
    mode: LicenceMode;
    valid: boolean;
    warnings: string[];
    licence: VccLicenceFile | null;
}
declare function parseLicenceFile(data: unknown): {
    licence: VccLicenceFile | null;
    errors: string[];
};
declare function evaluateLicence(licence: VccLicenceFile | null, opts?: {
    now?: number;
}): LicenceStatus;
/** Parse + evaluate; always soft-fail (never throws). */
declare function resolveLicence(data: unknown, opts?: {
    now?: number;
}): LicenceStatus;
declare function warnLicenceStatus(status: LicenceStatus): void;

declare class VccClientError extends Error implements VccError {
    readonly code: VccErrorCode;
    readonly retryable?: boolean;
    readonly cause?: unknown;
    constructor(code: VccErrorCode, message: string, opts?: {
        retryable?: boolean;
        cause?: unknown;
    });
    toJSON(): VccError;
}
declare function toVccError(err: unknown): VccError;

/** 1-1 / 1-n: QR must hide after first successful pair. */
declare function shouldHideQrAfterPair(mode: ConnectionMode): boolean;
/** n-1 / n-n: QR may stay and support hide/show. */
declare function allowsPersistentQr(mode: ConnectionMode): boolean;
/** Parse deep link / QR URI into PairPayload fields (best-effort). */
declare function parsePairUri(uri: string): PairPayload | null;

/** Who may call kick() for a given disconnectPolicy. */
declare function canKick(policy: "observer-only" | "observer+view" | "observer+view+self-leave", role: Role | null): boolean;
declare class ConflictBoard {
    private locks;
    private mediaHolders;
    tryClaim(feature: string, strategy: ConflictStrategy, peerId: string): {
        ok: true;
    } | {
        ok: false;
        winnerPeerId: string;
    };
    noteRemote(feature: string, strategy: ConflictStrategy, peerId: string): void;
    release(feature: string, peerId: string, strategy: ConflictStrategy): void;
    releaseAllForPeer(peerId: string): void;
}

/** Exponential backoff with jitter for reconnect / ICE restart. */
interface BackoffOpts {
    /** Initial delay (ms). Default 400. */
    baseMs?: number;
    /** Cap (ms). Default 8_000. */
    maxMs?: number;
    /** Multiplier per attempt. Default 2. */
    factor?: number;
    /** Random jitter fraction 0–1 of delay. Default 0.25. */
    jitter?: number;
}
declare class Backoff {
    private attempt;
    private readonly baseMs;
    private readonly maxMs;
    private readonly factor;
    private readonly jitter;
    constructor(opts?: BackoffOpts);
    reset(): void;
    get attempts(): number;
    /** Next delay; increments attempt counter. */
    next(): number;
}

/** Pure logic for outbound video encoder backpressure (A2 stutter path). */

/** Matches `peerHealthLevel` warn threshold for DataChannel backlog. */
declare const DC_BUFFER_WARN_BYTES = 256000;
interface BackpressureSignals {
    dcBuffered: number;
    blackCam: boolean;
    framesDelta: number | null;
    /** Outbound RTP congested (bandwidth/cpu limit or high remote loss). */
    outboundCongested?: boolean;
    level?: HealthLevel$1;
}
interface EncoderBackpressureTargets {
    maxBitrate: number;
    scaleResolutionDownBy: number;
}
declare const BACKPRESSURE_MAX_STEP = 4;
/** Local link pressure (DC backlog, inbound stall, or outbound congestion). */
declare function localBackpressureTrigger(signals: BackpressureSignals): boolean;
declare function nextBackpressureStep(step: number, direction: "worse" | "better"): number;
declare function encoderTargetsForStep(step: number): EncoderBackpressureTargets;
/** Apply encoder targets to an RTCRtpSender (no-op if unsupported). */
declare function applyEncoderBackpressure(sender: RTCRtpSender, targets: EncoderBackpressureTargets): Promise<void>;

export { BACKPRESSURE_MAX_STEP, Backoff, type BackpressureSignals, type CatalogEntry, ConflictBoard, type ConflictStrategy, type ConnectionHealth, type ConnectionMode, DC_BUFFER_WARN_BYTES, type Delivery, type DiagnosticsExport, type DisconnectPolicy, type EncoderBackpressureTargets, type GroupTemplate, type HealthLevel, type IceServersConfig, type InboundMessage, type LicenceMode, type LicenceSku, type LicenceStatus, type MediaPublication, type OutboundMessage, type PairPayload, type PairingTarget, type PeerHealth, type PublishMediaOpts, type RecordOpts, type RemoteTrackEvent, type ReplayQuery, type ReplaySession, type Role, type Session, type SessionEvents, type SessionListItem, type SessionStatus, type TopologySnapshot, VccClientError, type VccConfig, type VccError, type VccErrorCode, type VccLicenceFile, allowsPersistentQr, applyEncoderBackpressure, buildDiagnostics, canKick, createSession, encoderTargetsForStep, evaluateLicence, localBackpressureTrigger, nextBackpressureStep, parseLicenceFile, parsePairUri, peerHealthLevel, probeOutboundCongestion, resolveLicence, shouldHideQrAfterPair, summarizeHealth, toVccError, warnLicenceStatus, worstLevel };
