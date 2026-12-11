import { ConflictBoard, denyUnlessKickAllowed } from "./conflict.js";
import {
  buildDiagnostics,
  summarizeHealth,
  type DiagnosticsExport,
} from "./connection-health.js";
import { Emitter } from "./emitter.js";
import { toVccError, VccClientError } from "./errors.js";
import { PeerMesh } from "./peer-mesh.js";
import { CanvasRecordMixer } from "./canvas-record-mixer.js";
import { MultiCamRecorder } from "./multi-cam-recorder.js";
import { LocalRecorder } from "./recording.js";
import { SignalingClient } from "./signaling-client.js";
import type {
  ConnectionHealth,
  ConnectionMode,
  IceServersConfig,
  MediaPublication,
  OutboundMessage,
  PairingTarget,
  PairPayload,
  PublishMediaOpts,
  RecordOpts,
  ReplayQuery,
  ReplaySession,
  Role,
  SessionEvents,
  SessionListItem,
  SessionStatus,
  TopologySnapshot,
  VccConfig,
} from "./types.js";
import { resolveLicence, warnLicenceStatus } from "./licence.js";
import { validateConfig } from "./validate-config.js";

const DEFAULT_ICE: IceServersConfig[] = [
  { urls: "stun:stun.l.google.com:19302" },
];

const emptyTopology = (sessionId = "", mode: ConnectionMode = "1-1"): TopologySnapshot => ({
  sessionId,
  mode,
  peers: [],
  groups: [],
  links: [],
});

export interface Session {
  readonly id: string | null;
  readonly role: Role | null;
  readonly mode: ConnectionMode | null;
  readonly status: SessionStatus;
  readonly sessionCode: string | null;
  readonly peerId: string | null;

  prepare(): Promise<void>;
  createAndActivate(opts?: { mode?: ConnectionMode }): Promise<{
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
  on<E extends keyof SessionEvents>(
    event: E,
    handler: SessionEvents[E],
  ): () => void;
  /**
   * Local teardown + close signaling. Soft-detach on server (no peer.leave).
   * Use leave() for an intentional permanent exit that clears resume state.
   */
  destroy(): Promise<void>;
}

export function createSession(config: VccConfig): Session {
  validateConfig(config);
  return new SessionImpl(config);
}

class SessionImpl implements Session {
  private readonly config: VccConfig;
  private readonly emitter = new Emitter<SessionEvents>();
  private signaling: SignalingClient | null = null;

  private _id: string | null = null;
  private _role: Role | null = null;
  private _mode: ConnectionMode | null = null;
  private _status: SessionStatus = "idle";
  private _sessionCode: string | null = null;
  private _peerId: string | null = null;
  private topology: TopologySnapshot = emptyTopology();
  private mesh: PeerMesh | null = null;
  private readonly conflicts = new ConflictBoard();
  private readonly remoteTracks = new Map<
    string,
    { track: MediaStreamTrack; stream: MediaStream }
  >();
  private recorder: LocalRecorder | null = null;
  private multiRecorder: MultiCamRecorder | null = null;
  private recordMixer: CanvasRecordMixer | null = null;
  private pending = new Map<
    string,
    { resolve: (v: unknown) => void; reject: (e: unknown) => void }
  >();
  private reqSeq = 0;
  private msgSeq = 0;
  private resumeToken: string | null = null;
  private healthTimer: ReturnType<typeof setInterval> | null = null;
  private lastHealth: ConnectionHealth = summarizeHealth("ok", []);
  private signalingLevel: ConnectionHealth["signaling"] = "ok";
  private networkHooksBound = false;
  /** Shared in-flight prepare — concurrent callers must await the same socket. */
  private preparePromise: Promise<void> | null = null;

  constructor(config: VccConfig) {
    this.config = config;
  }

  get id(): string | null {
    return this._id;
  }
  get role(): Role | null {
    return this._role;
  }
  get mode(): ConnectionMode | null {
    return this._mode;
  }
  get status(): SessionStatus {
    return this._status;
  }
  get sessionCode(): string | null {
    return this._sessionCode;
  }
  get peerId(): string | null {
    return this._peerId;
  }

  on<E extends keyof SessionEvents>(
    event: E,
    handler: SessionEvents[E],
  ): () => void {
    return this.emitter.on(event, handler);
  }

  private setStatus(s: SessionStatus): void {
    this._status = s;
    this.emitter.emit("status", s);
  }

  private emitError(err: unknown): void {
    this.emitter.emit("error", toVccError(err));
  }

  async prepare(): Promise<void> {
    // Hard-refresh race: refreshSessions + joinController both call prepare().
    // Early-return while status===preparing left resume/join with no open socket.
    if (this.preparePromise) return this.preparePromise;
    if (this.signaling?.isOpen) return;
    if (this._status === "active" && this.signaling) {
      // Active but socket mid-reconnect — wait for connect if possible.
      try {
        await this.signaling.connect();
      } catch {
        /* fall through to full prepare */
      }
      if (this.signaling?.isOpen) return;
    }

    this.preparePromise = this.runPrepare().finally(() => {
      this.preparePromise = null;
    });
    return this.preparePromise;
  }

  private async runPrepare(): Promise<void> {
    this.setStatus("preparing");
    if (this.config.licence !== undefined) {
      warnLicenceStatus(resolveLicence(this.config.licence));
    }
    try {
      this.signaling = new SignalingClient(this.config.signaling.url, {
        onMessage: (msg) => this.handleSignal(msg),
        autoReconnect: true,
        maxAttempts: 20,
        onDisconnect: (reason) => {
          if (this._status === "closed" || this._status === "idle") return;
          this.signalingLevel = reason === "gave-up" ? "bad" : "warn";
          void this.refreshHealth();
          this.emitError(
            new VccClientError(
              "SIGNALING_DISCONNECT",
              reason === "gave-up"
                ? "signaling reconnect gave up"
                : "signaling disconnected — reconnecting",
              { retryable: reason !== "gave-up" },
            ),
          );
          if (reason === "gave-up") {
            this.signaling = null;
          }
        },
        onReconnect: async () => {
          this.signalingLevel = "ok";
          try {
            this.signaling?.send({ type: "hello", protocol: 1 });
            this.hydrateResumeCredentials();
            await this.tryResumeSession();
          } catch (e) {
            this.emitError(e);
          }
          void this.refreshHealth();
        },
      });
      await this.signaling.connect();
      this.signaling.send({ type: "hello", protocol: 1 });
      this.signalingLevel = "ok";
      this.startHealthLoop();
      this.bindNetworkHooks();
      this.setStatus("idle");
    } catch (e) {
      this.signaling = null;
      this.setStatus("idle");
      this.emitError(e);
      throw e;
    }
  }

  /** Wi‑Fi / tab focus: wake WS reconnect and session.resume without user action. */
  private bindNetworkHooks(): void {
    if (this.networkHooksBound || typeof window === "undefined") return;
    this.networkHooksBound = true;
    const kick = () => {
      void this.recoverAfterNetwork();
    };
    window.addEventListener("online", kick);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") kick();
    });
  }

  private async recoverAfterNetwork(): Promise<void> {
    if (this._status === "closed") return;
    this.hydrateResumeCredentials();
    const canResume = Boolean(this.resumeToken && this._peerId && this._id);
    if (!canResume) return;

    try {
      let sig = this.signaling;
      if (!sig) {
        // Reconnect gave up earlier — open a fresh socket and resume.
        const wasActive = this._status === "active";
        this.setStatus("idle");
        await this.prepare();
        this.setStatus(wasActive || canResume ? "active" : "idle");
        sig = this.signaling;
        if (!sig) return;
      }
      if (!sig.isOpen) {
        sig.wakeReconnect();
        return; // onReconnect → tryResumeSession
      }
      if (this._status === "active") {
        sig.send({ type: "hello", protocol: 1 });
        await this.tryResumeSession();
      }
    } catch (e) {
      this.emitError(e);
    }
  }

  /** Fill in-memory resume fields from storage (survives weird mobile drops). */
  private hydrateResumeCredentials(): void {
    if (this.resumeToken && this._peerId && this._id) return;
    const saved = this.loadPersistedResumeState();
    if (!saved) return;
    this.resumeToken = saved.resumeToken;
    this._peerId = saved.peerId;
    this._id = saved.sessionId;
    if (saved.sessionCode) this._sessionCode = saved.sessionCode;
    if (saved.role) this._role = saved.role;
    if (saved.mode) this._mode = saved.mode;
  }

  private resumeStatePayload(): string | null {
    if (!this.resumeToken || !this._peerId || !this._id) return null;
    return JSON.stringify({
      peerId: this._peerId,
      resumeToken: this.resumeToken,
      sessionId: this._id,
      sessionCode: this._sessionCode,
      role: this._role,
      mode: this._mode,
    });
  }

  private persistResumeState(): void {
    const payload = this.resumeStatePayload();
    if (!payload) return;
    // sessionStorage: same-tab refresh. localStorage: survives some mobile
    // WebView refreshes that drop sessionStorage.
    try {
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.setItem("vcc.session.resume", payload);
      }
    } catch {
      /* private mode */
    }
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem("vcc.session.resume", payload);
      }
    } catch {
      /* private mode */
    }
  }

  private clearPersistedResumeState(): void {
    try {
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.removeItem("vcc.session.resume");
      }
    } catch {
      /* ignore */
    }
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.removeItem("vcc.session.resume");
      }
    } catch {
      /* ignore */
    }
  }

  private parseResumeState(raw: string | null): {
    peerId: string;
    resumeToken: string;
    sessionId: string;
    sessionCode: string | null;
    role: Role | null;
    mode: ConnectionMode | null;
  } | null {
    if (!raw) return null;
    try {
      const j = JSON.parse(raw) as Record<string, unknown>;
      const peerId = String(j.peerId ?? "");
      const resumeToken = String(j.resumeToken ?? "");
      const sessionId = String(j.sessionId ?? "");
      if (!peerId || !resumeToken || !sessionId) return null;
      return {
        peerId,
        resumeToken,
        sessionId,
        sessionCode: j.sessionCode ? String(j.sessionCode) : null,
        role: (j.role as Role) ?? null,
        mode: (j.mode as ConnectionMode) ?? null,
      };
    } catch {
      return null;
    }
  }

  private loadPersistedResumeState(): {
    peerId: string;
    resumeToken: string;
    sessionId: string;
    sessionCode: string | null;
    role: Role | null;
    mode: ConnectionMode | null;
  } | null {
    try {
      if (typeof sessionStorage !== "undefined") {
        const fromSession = this.parseResumeState(
          sessionStorage.getItem("vcc.session.resume"),
        );
        if (fromSession) return fromSession;
      }
    } catch {
      /* ignore */
    }
    try {
      if (typeof localStorage !== "undefined") {
        return this.parseResumeState(localStorage.getItem("vcc.session.resume"));
      }
    } catch {
      /* ignore */
    }
    return null;
  }

  /**
   * After prepare(), restore an interrupted Controller/View session via
   * session.resume (no session-code re-entry). Returns true if resumed.
   */
  async tryRestoreSession(opts?: {
    sessionCode?: string;
    role?: Role;
  }): Promise<boolean> {
    const saved = this.loadPersistedResumeState();
    if (!saved) return false;
    if (opts?.role && saved.role && saved.role !== opts.role) {
      return false;
    }
    if (
      opts?.sessionCode &&
      saved.sessionCode &&
      saved.sessionCode.toUpperCase() !== opts.sessionCode.trim().toUpperCase()
    ) {
      return false;
    }
    this.resumeToken = saved.resumeToken;
    this._peerId = saved.peerId;
    this._id = saved.sessionId;
    this._sessionCode = saved.sessionCode;
    this._role = saved.role;
    this._mode = saved.mode;
    this.setStatus("active");
    try {
      await this.tryResumeSession();
      return true;
    } catch (e) {
      this.clearPersistedResumeState();
      this.resumeToken = null;
      this._id = null;
      this._peerId = null;
      this._sessionCode = null;
      this._role = null;
      this._mode = null;
      this.setStatus("idle");
      // SESSION_NOT_FOUND / TOKEN_INVALID → caller should joinWithCode.
      // Do not throw: a reload must be able to fall through to a fresh join.
      const code =
        e instanceof VccClientError ? e.code : (e as { code?: string })?.code;
      if (code === "SESSION_NOT_FOUND" || code === "TOKEN_INVALID") {
        return false;
      }
      throw e;
    }
  }

  private async tryResumeSession(): Promise<void> {
    this.hydrateResumeCredentials();
    const peerId = this._peerId;
    const resumeToken = this.resumeToken;
    const sessionId = this._id;
    if (!resumeToken || !peerId || !sessionId || this._status !== "active") {
      return;
    }

    const maxAttempts = 5;
    let lastErr: unknown;
    for (let i = 0; i < maxAttempts; i++) {
      try {
        const res = await this.request<Record<string, unknown>>(
          "session.resume",
          {
            peerId,
            resumeToken,
            sessionId,
          },
        );
        if (typeof res.resumeToken === "string") {
          this.resumeToken = res.resumeToken;
        }
        if (typeof res.peerId === "string") {
          this._peerId = res.peerId;
        }
        if (res.topology) {
          this.topology = res.topology as TopologySnapshot;
          this.emitter.emit("topology", this.topology);
          this.ensureMesh()?.syncTopology(this.topology);
        }
        this.persistResumeState();
        return;
      } catch (e) {
        lastErr = e;
        const code =
          e instanceof VccClientError ? e.code : (e as { code?: string })?.code;
        // Wait for server soft-detach if resume raced ahead of WS close.
        if (code === "SESSION_NOT_FOUND" && i < maxAttempts - 1) {
          await new Promise((r) => setTimeout(r, 250 * (i + 1)));
          continue;
        }
        throw e;
      }
    }
    throw lastErr;
  }

  private startHealthLoop(): void {
    if (this.healthTimer) return;
    this.healthTimer = setInterval(() => {
      void this.refreshHealth();
    }, 2_000);
  }

  private stopHealthLoop(): void {
    if (this.healthTimer) {
      clearInterval(this.healthTimer);
      this.healthTimer = null;
    }
  }

  private async refreshHealth(): Promise<ConnectionHealth> {
    const peers = this.mesh ? await this.mesh.collectHealth() : [];
    const health = summarizeHealth(this.signalingLevel, peers);
    this.lastHealth = health;
    this.emitter.emit("health", health);
    return health;
  }

  getHealth(): ConnectionHealth {
    return this.lastHealth;
  }

  async exportDiagnostics(): Promise<DiagnosticsExport> {
    const health = await this.refreshHealth();
    return buildDiagnostics({
      role: this._role,
      mode: this._mode,
      sessionId: this._id,
      signalingUrl: this.config.signaling.url,
      health,
    });
  }

  private ensureSignal(): SignalingClient {
    if (!this.signaling) {
      throw new VccClientError(
        "SIGNALING_DISCONNECT",
        "call prepare() first",
        { retryable: true },
      );
    }
    return this.signaling;
  }

  private request<T>(
    type: string,
    body: Record<string, unknown>,
  ): Promise<T> {
    const reqId = `r${++this.reqSeq}`;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(reqId, {
        resolve: resolve as (v: unknown) => void,
        reject,
      });
      try {
        this.ensureSignal().send({ type, reqId, ...body });
      } catch (e) {
        this.pending.delete(reqId);
        reject(e);
      }
      setTimeout(() => {
        if (this.pending.has(reqId)) {
          this.pending.delete(reqId);
          reject(
            new VccClientError("SIGNALING_DISCONNECT", `timeout: ${type}`, {
              retryable: true,
            }),
          );
        }
      }, 15_000);
    });
  }

  private handleSignal(msg: Record<string, unknown>): void {
    const type = String(msg.type ?? "");
    const reqId = typeof msg.reqId === "string" ? msg.reqId : undefined;

    if (type === "error") {
      const err = new VccClientError(
        (msg.code as VccClientError["code"]) || "INTERNAL",
        String(msg.message ?? "signaling error"),
      );
      if (reqId && this.pending.has(reqId)) {
        this.pending.get(reqId)!.reject(err);
        this.pending.delete(reqId);
      } else {
        this.emitError(err);
      }
      return;
    }

    if (reqId && this.pending.has(reqId)) {
      this.pending.get(reqId)!.resolve(msg);
      this.pending.delete(reqId);
    }

    switch (type) {
      case "welcome": {
        const wid = String(msg.peerId ?? "");
        // During A2 reconnect the first welcome is a throwaway peer id —
        // keep the session identity until session.resume rebinds it.
        if (
          this._status === "active" &&
          this.resumeToken &&
          this._peerId &&
          wid &&
          wid !== this._peerId
        ) {
          break;
        }
        this._peerId = wid;
        break;
      }
      case "topology":
        this.topology = msg.topology as TopologySnapshot;
        this.emitter.emit("topology", this.topology);
        this.ensureMesh()?.syncTopology(this.topology);
        break;
      case "peer.joined":
        this.emitter.emit("peerJoined", String(msg.peerId));
        break;
      case "peer.left":
        this.emitter.emit("peerLeft", String(msg.peerId), msg.reason as string | undefined);
        break;
      case "signal.relay": {
        const from = String(msg.fromPeerId ?? "");
        const payload = msg.payload as
          | { kind: "offer" | "answer" | "ice"; sdp?: string; candidate?: RTCIceCandidateInit | null }
          | undefined;
        if (from && payload?.kind && this.mesh) {
          void this.mesh.handleSignal(from, payload as never).catch((e) =>
            this.emitError(e),
          );
        }
        break;
      }
      case "data":
        // Fallback path only when dataRelayFallback is enabled.
        this.emitter.emit("message", {
          v: 1,
          id: String(msg.id ?? ""),
          name: String(msg.name ?? ""),
          type: String(msg.msgType ?? "event"),
          ts: Number(msg.ts ?? Date.now()),
          from: String(msg.from ?? ""),
          to: (msg.to as string | string[]) ?? "*",
          payload: msg.payload,
          delivery: (msg.delivery as "reliable" | "lossy") ?? "reliable",
        });
        break;
      case "pairing.closed": {
        const target = msg.target as PairingTarget;
        this.emitter.emit("pairingQr", {
          target,
          payload: {
            v: 1,
            sessionId: this._id ?? "",
            target,
            pairToken: "",
            signalingUrl: this.config.signaling.url,
            mode: this._mode ?? this.config.defaultMode,
            uri: "",
          },
          visible: false,
        });
        break;
      }
      case "conflict.claim": {
        const feature = String(msg.feature ?? "");
        const strategy = msg.strategy as
          | "media-exclusive"
          | "active-lock"
          | "last-write-wins";
        const winner = String(msg.peerId ?? msg.fromPeerId ?? "");
        if (feature && strategy && winner) {
          this.conflicts.noteRemote(feature, strategy, winner);
          this.emitter.emit("conflict", {
            name: feature,
            strategy,
            winnerPeerId: winner,
          });
        }
        break;
      }
      case "conflict.release": {
        const feature = String(msg.feature ?? "");
        const strategy = msg.strategy as
          | "media-exclusive"
          | "active-lock"
          | "last-write-wins";
        const who = String(msg.peerId ?? msg.fromPeerId ?? "");
        if (feature && strategy && who) {
          this.conflicts.release(feature, who, strategy);
        }
        break;
      }
      default:
        break;
    }
  }

  async createAndActivate(opts?: {
    mode?: ConnectionMode;
  }): Promise<{ sessionId: string; sessionCode: string }> {
    const mode = opts?.mode ?? this.config.defaultMode;
    if (!this.config.allowedModes.includes(mode)) {
      throw new VccClientError("MODE_NOT_ALLOWED", `mode not allowed: ${mode}`);
    }
    const res = await this.request<Record<string, unknown>>("session.create", {
      mode,
    });
    this._id = String(res.sessionId);
    this._sessionCode = String(res.sessionCode);
    this._mode = mode;
    this._role = "observer";
    if (typeof res.resumeToken === "string") this.resumeToken = res.resumeToken;
    if (typeof res.peerId === "string") this._peerId = res.peerId;
    this.setStatus("active");
    this.persistResumeState();
    // Keep observer visible — do not wipe a topology broadcast that raced in.
    this.topology = {
      sessionId: this._id,
      mode,
      peers: this._peerId
        ? [{ id: this._peerId, role: "observer", groups: [] }]
        : [],
      groups: [],
      links: [],
    };
    this.emitter.emit("topology", this.topology);
    // Observer does not mesh for S4 data path (controllers ↔ views).
    return { sessionId: this._id, sessionCode: this._sessionCode };
  }

  async listSessions(): Promise<SessionListItem[]> {
    const res = await this.request<{ sessions?: SessionListItem[] }>(
      "session.list",
      {},
    );
    return Array.isArray(res.sessions) ? res.sessions : [];
  }

  async setMode(mode: ConnectionMode): Promise<void> {
    if (!this.config.allowedModes.includes(mode)) {
      throw new VccClientError("MODE_NOT_ALLOWED", `mode not allowed: ${mode}`);
    }
    await this.request("session.setMode", {
      sessionId: this._id,
      mode,
    });
    this._mode = mode;
  }

  async defineGroup(
    groupId: string,
    memberViewIds: string[],
  ): Promise<void> {
    await this.request("group.define", {
      sessionId: this._id,
      groupId,
      memberIds: memberViewIds,
    });
  }

  async deactivate(): Promise<void> {
    if (!this._id) return;
    const res = await this.request<Record<string, unknown>>(
      "session.deactivate",
      { sessionId: this._id },
    );
    if (res.topology) {
      this.topology = res.topology as TopologySnapshot;
      this.emitter.emit("topology", this.topology);
    } else {
      this.topology = emptyTopology();
      this.emitter.emit("topology", this.topology);
    }
    this.resumeToken = null;
    this.clearPersistedResumeState();
    this._id = null;
    this._role = null;
    this._sessionCode = null;
    this.mesh?.close();
    this.mesh = null;
    this.setStatus("idle");
  }

  async joinWithCode(
    code: string,
    role: "view" | "controller",
  ): Promise<void> {
    const res = await this.request<Record<string, unknown>>("session.join", {
      code: code.trim().toUpperCase(),
      role,
    });
    this._id = String(res.sessionId);
    this._role = role;
    this._mode = res.mode as ConnectionMode;
    this._sessionCode = code.trim().toUpperCase();
    if (typeof res.resumeToken === "string") this.resumeToken = res.resumeToken;
    if (typeof res.peerId === "string") this._peerId = res.peerId;
    if (res.topology) {
      this.topology = res.topology as TopologySnapshot;
      this.emitter.emit("topology", this.topology);
    }
    this.setStatus("active");
    this.persistResumeState();
    this.ensureMesh()?.syncTopology(this.topology);
  }

  async joinWithPairToken(tokenPayload: PairPayload): Promise<void> {
    const res = await this.request<Record<string, unknown>>("session.join", {
      pairToken: tokenPayload.pairToken,
      role: "controller",
      target: tokenPayload.target,
    });
    this._id = String(res.sessionId);
    this._role = "controller";
    this._mode = (res.mode as ConnectionMode) ?? tokenPayload.mode;
    if (typeof res.resumeToken === "string") this.resumeToken = res.resumeToken;
    if (typeof res.peerId === "string") this._peerId = res.peerId;
    if (res.topology) {
      this.topology = res.topology as TopologySnapshot;
      this.emitter.emit("topology", this.topology);
    }
    this.setStatus("active");
    this.persistResumeState();
    this.ensureMesh()?.syncTopology(this.topology);
  }

  async pair(tokenPayload: PairPayload): Promise<void> {
    if (this._role !== "controller" || !this._id) {
      throw new VccClientError(
        "POLICY_DENIED",
        "pair() requires an active controller session",
      );
    }
    await this.request("session.pair", {
      sessionId: this._id,
      pairToken: tokenPayload.pairToken,
      target: tokenPayload.target,
    });
    this.ensureMesh()?.syncTopology(this.topology);
  }

  async leave(): Promise<void> {
    try {
      await this.request("peer.leave", {});
    } catch {
      // best effort
    }
    this.mesh?.close();
    this.mesh = null;
    this.resumeToken = null;
    this.clearPersistedResumeState();
    this._id = null;
    this._role = null;
    this._sessionCode = null;
    this._peerId = null;
    this.setStatus("closed");
  }

  async kick(peerId: string, reason?: string): Promise<void> {
    denyUnlessKickAllowed(this.config.disconnectPolicy, this._role);
    await this.request("peer.kick", { peerId, reason });
  }

  getTopology(): TopologySnapshot {
    return this.topology;
  }

  getPairingPayload(_target: PairingTarget): PairPayload {
    if (!this._id || !this._mode) {
      throw new VccClientError("SESSION_NOT_FOUND", "no active session");
    }
    // Sync API cannot await mint; use showPairingQr → pairingQr event.
    throw new VccClientError(
      "NOT_IMPLEMENTED",
      "use showPairingQr() and listen for pairingQr (async mint)",
    );
  }

  showPairingQr(target: PairingTarget): void {
    void this.request<Record<string, unknown>>("pairing.mint", {
      sessionId: this._id,
      target,
    })
      .then((res) => {
        const payload = res.payload as PairPayload;
        this.emitter.emit("pairingQr", {
          target,
          payload,
          visible: true,
        });
      })
      .catch((e) => this.emitError(e));
  }

  hidePairingQr(target: PairingTarget): void {
    this.emitter.emit("pairingQr", {
      target,
      payload: {
        v: 1,
        sessionId: this._id ?? "",
        target,
        pairToken: "",
        signalingUrl: this.config.signaling.url,
        mode: this._mode ?? this.config.defaultMode,
        uri: "",
      },
      visible: false,
    });
  }

  async send(msg: OutboundMessage): Promise<void> {
    const entry = this.config.catalog.find((c) => c.name === msg.name);
    if (!entry) {
      throw new VccClientError(
        "NAME_NOT_IN_CATALOG",
        `unknown message name: ${msg.name}`,
      );
    }
    const strategy = this.config.featureConflict?.[msg.name];
    if (strategy && this._peerId) {
      const claim = this.conflicts.tryClaim(msg.name, strategy, this._peerId);
      if (!claim.ok) {
        this.emitter.emit("conflict", {
          name: msg.name,
          strategy,
          winnerPeerId: claim.winnerPeerId,
        });
        throw new VccClientError(
          "POLICY_DENIED",
          `feature ${msg.name} locked by ${claim.winnerPeerId} (${strategy})`,
        );
      }
      if (strategy === "last-write-wins") {
        this.emitter.emit("conflict", {
          name: msg.name,
          strategy,
          winnerPeerId: this._peerId,
        });
      }
      if (strategy === "active-lock") {
        this.broadcastConflict(
          "conflict.claim",
          msg.name,
          strategy,
          this._peerId,
        );
      }
    }
    const envelope = {
      v: 1 as const,
      id: `m${++this.msgSeq}_${Date.now()}`,
      name: msg.name,
      type: entry.type,
      ts: Date.now(),
      to: (msg.to ?? "*") as string | string[],
      payload: msg.payload ?? null,
      delivery: (msg.delivery ?? entry.delivery ?? "reliable") as
        | "reliable"
        | "lossy",
    };

    const mesh = this.ensureMesh();
    if (mesh) {
      try {
        await mesh.sendJson(msg.to ?? "*", envelope);
        return;
      } catch (e) {
        if (!this.config.signaling.dataRelayFallback) throw e;
        // fall through to relay
      }
    } else if (!this.config.signaling.dataRelayFallback) {
      throw new VccClientError(
        "ICE_FAILED",
        "no PeerMesh (Observer cannot send over DataChannel; use View/Controller or enable dataRelayFallback)",
      );
    }

    await this.request("data.relay", {
      sessionId: this._id,
      name: msg.name,
      type: entry.type,
      payload: msg.payload ?? null,
      to: msg.to ?? "*",
      delivery: msg.delivery ?? entry.delivery ?? "reliable",
    });
  }

  private ensureMesh(): PeerMesh | null {
    if (this._role !== "view" && this._role !== "controller") return null;
    if (!this._peerId) return null;
    if (this.mesh) return this.mesh;
    // Explicit [] = LAN-only (no STUN). Undefined → default public STUN.
    const iceServers =
      this.config.media?.iceServers !== undefined
        ? this.config.media.iceServers
        : DEFAULT_ICE;
    this.mesh = new PeerMesh({
      localPeerId: this._peerId,
      role: this._role,
      iceServers,
      iceHostFilter: this.config.media?.iceHostFilter,
      relaySignal: (toPeerId, payload) => {
        try {
          this.ensureSignal().send({
            type: "signal.relay",
            toPeerId,
            payload,
          });
        } catch (e) {
          this.emitError(e);
        }
      },
      onIceState: () => {
        void this.refreshHealth();
      },
      onHeal: (peerId, phase) => {
        if (phase === "gave-up") {
          this.emitError(
            new VccClientError(
              "ICE_FAILED",
              `auto-heal gave up ↔ ${peerId}`,
              { retryable: false },
            ),
          );
        }
        void this.refreshHealth();
      },
      onMessage: (m) => {
        if (m.name === "vcc.media.ended" && m.payload) {
          const publicationId = String(
            (m.payload as { publicationId?: string }).publicationId ?? "",
          );
          if (publicationId) {
            this.emitter.emit("trackEnded", publicationId, m.from);
          }
          return;
        }
        if (m.name === "vcc.media.meta") {
          return;
        }
        if (m.name === "vcc.conflict.claim" && m.payload) {
          const p = m.payload as {
            feature: string;
            strategy: "media-exclusive" | "active-lock" | "last-write-wins";
            peerId: string;
          };
          this.conflicts.noteRemote(p.feature, p.strategy, p.peerId);
          this.emitter.emit("conflict", {
            name: p.feature,
            strategy: p.strategy,
            winnerPeerId: p.peerId,
          });
          return;
        }
        if (m.name === "vcc.conflict.release" && m.payload) {
          const p = m.payload as {
            feature: string;
            strategy: "media-exclusive" | "active-lock" | "last-write-wins";
            peerId: string;
          };
          this.conflicts.release(p.feature, p.peerId, p.strategy);
          return;
        }
        const strategy = this.config.featureConflict?.[m.name];
        if (strategy === "last-write-wins") {
          this.conflicts.noteRemote(m.name, strategy, m.from);
          this.emitter.emit("conflict", {
            name: m.name,
            strategy,
            winnerPeerId: m.from,
          });
        } else if (strategy === "active-lock") {
          this.conflicts.noteRemote(m.name, strategy, m.from);
        }
        this.emitter.emit("message", m);
      },
      onTrack: (e) => {
        this.remoteTracks.set(e.publicationId, {
          track: e.track,
          stream: e.stream,
        });
        this.emitter.emit("track", e);
      },
      onTrackEnded: (publicationId, from) => {
        this.remoteTracks.delete(publicationId);
        this.emitter.emit("trackEnded", publicationId, from);
      },
      onIceFailed: () => {
        this.emitError(
          new VccClientError("ICE_FAILED", "peer connection failed", {
            retryable: true,
          }),
        );
      },
    });
    return this.mesh;
  }

  async publishMedia(opts: PublishMediaOpts): Promise<MediaPublication> {
    const mesh = this.ensureMesh();
    if (!mesh) {
      throw new VccClientError(
        "POLICY_DENIED",
        "publishMedia requires View or Controller role with PeerMesh",
      );
    }

    const featureName =
      opts.kind === "camera" || opts.kind === "screen"
        ? "camera.live"
        : opts.label
          ? `media.${opts.label}`
          : undefined;
    const strategy = featureName
      ? this.config.featureConflict?.[featureName]
      : undefined;
    if (strategy === "media-exclusive" && featureName && this._peerId) {
      const claim = this.conflicts.tryClaim(
        featureName,
        strategy,
        this._peerId,
      );
      if (!claim.ok) {
        this.emitter.emit("conflict", {
          name: featureName,
          strategy,
          winnerPeerId: claim.winnerPeerId,
        });
        throw new VccClientError(
          "POLICY_DENIED",
          `media-exclusive: ${featureName} held by ${claim.winnerPeerId}`,
        );
      }
    }

    let track = opts.track;
    let stream = opts.stream;
    if (!track) {
      const devices = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
      if (!devices?.getUserMedia) {
        throw new VccClientError(
          "MEDIA_DENIED",
          "Kamera nem elérhető: a böngésző csak HTTPS (vagy localhost) alatt engedi. Nyisd a demót https://… címen.",
        );
      }
      try {
        if (opts.kind === "screen") {
          if (!devices.getDisplayMedia) {
            throw new VccClientError(
              "MEDIA_DENIED",
              "getDisplayMedia nem támogatott ebben a böngészőben",
            );
          }
          stream = await devices.getDisplayMedia({
            video: true,
            audio: false,
          });
        } else if (opts.kind === "microphone") {
          stream = await devices.getUserMedia({ audio: true });
        } else if (opts.kind === "camera") {
          // Prefer rear cam on phones; fall back to any video if constrained fail
          try {
            stream = await devices.getUserMedia({
              video: {
                facingMode: { ideal: "environment" },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              },
              audio: false,
            });
          } catch {
            stream = await devices.getUserMedia({
              video: true,
              audio: false,
            });
          }
        } else {
          throw new VccClientError(
            "CONFIG_INVALID",
            "custom publishMedia requires track or stream",
          );
        }
        track = stream.getTracks()[0];
      } catch (e) {
        if (e instanceof VccClientError) throw e;
        throw new VccClientError(
          "MEDIA_DENIED",
          e instanceof Error ? e.message : "getUserMedia denied",
          { cause: e },
        );
      }
    }
    if (!track) {
      throw new VccClientError("MEDIA_DENIED", "no media track available");
    }
    if (!stream) {
      stream = new MediaStream([track]);
    }

    const pub = await mesh.publishTrack({
      kind: opts.kind,
      track,
      stream,
      to: opts.to,
      label: opts.label,
    });

    if (strategy === "media-exclusive" && featureName && this._peerId) {
      this.broadcastConflict("conflict.claim", featureName, strategy, this._peerId);
    }

    const feature = featureName;
    const strat = strategy;
    const peer = this._peerId;
    return {
      id: pub.id,
      kind: pub.kind,
      stream,
      stop: async () => {
        await pub.stop();
        if (feature && strat && peer) {
          this.conflicts.release(feature, peer, strat);
          this.broadcastConflict("conflict.release", feature, strat, peer);
        }
      },
    };
  }

  private broadcastConflict(
    type: "conflict.claim" | "conflict.release",
    feature: string,
    strategy: string,
    peerId: string,
  ): void {
    try {
      this.ensureSignal().send({
        type,
        feature,
        strategy,
        peerId,
      });
    } catch {
      /* best effort */
    }
  }

  async unpublishMedia(publicationId: string): Promise<void> {
    const mesh = this.mesh;
    if (!mesh) return;
    await mesh.unpublish(publicationId);
  }

  async startLocalRecording(opts?: RecordOpts): Promise<void> {
    const rotate = opts?.rotateQuarterTurns ?? 0;
    const windowSeconds = Math.max(opts?.windowSeconds ?? 1800, 60);

    // Preferred path: one recorder lane per live preview (synced multi-cam replay)
    if (opts?.videos?.length && typeof document !== "undefined") {
      if (!this.multiRecorder) {
        this.multiRecorder = new MultiCamRecorder({
          maxWindowSeconds: windowSeconds,
          rotateQuarterTurns: rotate,
          onActiveChange: (active) => this.emitter.emit("recording", { active }),
          onError: (e) => this.emitError(e),
        });
      }
      await this.multiRecorder.start(opts.videos, opts);
      return;
    }

    if (this.recorder?.isActive) {
      await this.recorder.stop();
    }
    const stream = this.composeRecordStream(opts);
    if (!this.recorder) {
      this.recorder = new LocalRecorder({
        maxWindowSeconds: windowSeconds,
        onActiveChange: (active) => this.emitter.emit("recording", { active }),
        onError: (e) => this.emitError(e),
      });
    }
    if (this.recordMixer) {
      await this.recordMixer.waitForFrame(3000);
    } else {
      await new Promise((r) => setTimeout(r, 200));
    }
    this.recorder.start(stream, opts);
  }

  async stopLocalRecording(): Promise<void> {
    // Finalize buffers but KEEP multiRecorder/recorder so openReplay still works
    await this.multiRecorder?.stop();
    await this.recorder?.stop();
    this.recordMixer?.stop();
    this.recordMixer = null;
  }

  async openReplay(query: ReplayQuery): Promise<ReplaySession> {
    if (this.multiRecorder && this.multiRecorder.laneCount > 0) {
      return this.multiRecorder.openReplay({
        lastSeconds: query.lastSeconds,
        fromTs: query.fromTs,
        toTs: query.toTs,
        trackIds: query.trackIds,
      });
    }
    if (!this.recorder) {
      throw new VccClientError("RECORDING_FAILED", "recording was never started");
    }
    return this.recorder.openReplay({
      lastSeconds: query.lastSeconds,
      fromTs: query.fromTs,
      toTs: query.toTs,
      trackIds: query.trackIds,
    });
  }

  private composeRecordStream(opts?: RecordOpts): MediaStream {
    if (opts?.stream && opts.stream.getTracks().length) {
      this.recordMixer?.stop();
      this.recordMixer = null;
      return opts.stream;
    }

    const rotate = opts?.rotateQuarterTurns ?? 0;
    const ids = opts?.trackIds;
    const entries = [...this.remoteTracks.entries()];
    const picked = ids?.length
      ? entries.filter(([id]) => ids.includes(id))
      : entries;
    if (!picked.length) {
      throw new VccClientError(
        "RECORDING_FAILED",
        "no remote tracks to record — wait for incoming media",
      );
    }
    const tracks = picked.map(([, { track }]) => track);
    if (typeof document !== "undefined") {
      try {
        this.recordMixer?.stop();
        this.recordMixer = new CanvasRecordMixer({
          rotateQuarterTurns: rotate,
        });
        return this.recordMixer.start(tracks, 0);
      } catch {
        this.recordMixer?.stop();
        this.recordMixer = null;
      }
    }
    const stream = new MediaStream();
    for (const track of tracks) {
      stream.addTrack(track);
    }
    return stream;
  }

  /**
   * Tear down local media + signaling socket.
   * Does NOT send peer.leave — WS close soft-detaches so reload / Wi‑Fi can
   * session.resume. Call leave() first for an intentional permanent exit.
   */
  async destroy(): Promise<void> {
    this.setStatus("closing");
    try {
      await this.stopLocalRecording();
    } catch {
      /* ignore */
    }
    this.multiRecorder = null;
    this.recorder = null;
    this.recordMixer?.stop();
    this.recordMixer = null;
    this.mesh?.close();
    this.mesh = null;
    this.remoteTracks.clear();
    this.stopHealthLoop();
    // Keep resumeToken + persisted resume so the next page load can restore.
    this.signaling?.close();
    this.signaling = null;
    this.emitter.clear();
    this.pending.clear();
    this.setStatus("closed");
  }
}
