// src/errors.ts
var VccClientError = class extends Error {
  code;
  retryable;
  cause;
  constructor(code, message, opts) {
    super(message);
    this.name = "VccClientError";
    this.code = code;
    this.retryable = opts?.retryable;
    this.cause = opts?.cause;
  }
  toJSON() {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable
    };
  }
};
function toVccError(err) {
  if (err instanceof VccClientError) return err.toJSON();
  if (err instanceof Error) {
    return { code: "INTERNAL", message: err.message, cause: err };
  }
  return { code: "INTERNAL", message: String(err) };
}

// src/conflict.ts
function canKick(policy, role) {
  if (role === "observer") return true;
  if (role === "view" && (policy === "observer+view" || policy === "observer+view+self-leave")) {
    return true;
  }
  return false;
}
var ConflictBoard = class {
  locks = /* @__PURE__ */ new Map();
  // feature → peerId
  mediaHolders = /* @__PURE__ */ new Map();
  // feature → peerId
  tryClaim(feature, strategy, peerId) {
    if (strategy === "last-write-wins") {
      this.locks.set(feature, peerId);
      return { ok: true };
    }
    if (strategy === "active-lock") {
      const holder2 = this.locks.get(feature);
      if (holder2 && holder2 !== peerId) {
        return { ok: false, winnerPeerId: holder2 };
      }
      this.locks.set(feature, peerId);
      return { ok: true };
    }
    const holder = this.mediaHolders.get(feature);
    if (holder && holder !== peerId) {
      return { ok: false, winnerPeerId: holder };
    }
    this.mediaHolders.set(feature, peerId);
    return { ok: true };
  }
  noteRemote(feature, strategy, peerId) {
    if (strategy === "last-write-wins" || strategy === "active-lock") {
      this.locks.set(feature, peerId);
    }
    if (strategy === "media-exclusive") {
      this.mediaHolders.set(feature, peerId);
    }
  }
  release(feature, peerId, strategy) {
    if (strategy === "active-lock" && this.locks.get(feature) === peerId) {
      this.locks.delete(feature);
    }
    if (strategy === "media-exclusive" && this.mediaHolders.get(feature) === peerId) {
      this.mediaHolders.delete(feature);
    }
  }
  releaseAllForPeer(peerId) {
    for (const [k, v] of [...this.locks.entries()]) {
      if (v === peerId) this.locks.delete(k);
    }
    for (const [k, v] of [...this.mediaHolders.entries()]) {
      if (v === peerId) this.mediaHolders.delete(k);
    }
  }
};
function denyUnlessKickAllowed(policy, role) {
  if (!canKick(policy, role)) {
    throw new VccClientError(
      "POLICY_DENIED",
      `kick not allowed by disconnectPolicy=${policy} for role=${role}`
    );
  }
}

// src/connection-health.ts
function worstLevel(...levels) {
  if (levels.includes("bad")) return "bad";
  if (levels.includes("warn")) return "warn";
  return "ok";
}
function peerHealthLevel(p) {
  if (p.connection === "failed" || p.ice === "failed" || p.dcState === "closed") {
    return "bad";
  }
  if (p.connection === "disconnected" || p.ice === "disconnected" || p.ice === "checking" || p.dcState !== "open" || p.blackCam || p.dcBuffered > 256e3 || p.outboundCongested) {
    return "warn";
  }
  return "ok";
}
function summarizeHealth(signaling, peers) {
  const level = worstLevel(signaling, ...peers.map((p) => p.level));
  return {
    ts: Date.now(),
    signaling,
    signalingDetail: signaling === "ok" ? "connected" : signaling === "warn" ? "reconnecting" : "down",
    peers,
    level
  };
}
function buildDiagnostics(opts) {
  let host = "";
  try {
    host = new URL(opts.signalingUrl).host;
  } catch {
    host = "(invalid)";
  }
  return {
    v: 1,
    exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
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
      level: p.level
    })),
    notes: [
      "No pair tokens, full session codes, or secrets included.",
      "Peer ids truncated.",
      "backpressureStep 0 = full quality; higher = reduced bitrate/scale."
    ]
  };
}
async function probeInboundVideo(pc, prevFrames) {
  try {
    const stats = await pc.getStats();
    let framesDelta = null;
    let anyVideo = false;
    let stalled = true;
    stats.forEach((r) => {
      if (r.type !== "inbound-rtp") return;
      const row = r;
      if (row.kind !== "video" && row.mediaType !== "video") {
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
async function probeOutboundCongestion(pc) {
  try {
    const stats = await pc.getStats();
    let congested = false;
    let qualityLimitation = null;
    stats.forEach((r) => {
      if (r.type === "outbound-rtp") {
        const row = r;
        const isVideo = row.kind === "video" || row.mediaType === "video";
        if (!isVideo) return;
        const q = row.qualityLimitationReason;
        if (q === "bandwidth" || q === "cpu") {
          congested = true;
          qualityLimitation = q;
        }
      }
      if (r.type === "remote-inbound-rtp") {
        const row = r;
        const isVideo = row.kind === "video" || row.mediaType === "video";
        if (!isVideo) return;
        if (typeof row.fractionLost === "number" && row.fractionLost > 0.05) {
          congested = true;
        }
        if (typeof row.roundTripTime === "number" && row.roundTripTime > 0.4) {
          congested = true;
        }
      }
    });
    return { congested, qualityLimitation };
  } catch {
    return { congested: false, qualityLimitation: null };
  }
}

// src/emitter.ts
var Emitter = class {
  map = /* @__PURE__ */ new Map();
  on(event, handler) {
    let set = this.map.get(event);
    if (!set) {
      set = /* @__PURE__ */ new Set();
      this.map.set(event, set);
    }
    set.add(handler);
    return () => this.off(event, handler);
  }
  off(event, handler) {
    this.map.get(event)?.delete(handler);
  }
  emit(event, ...args) {
    const set = this.map.get(event);
    if (!set) return;
    for (const handler of [...set]) {
      handler(...args);
    }
  }
  clear() {
    this.map.clear();
  }
};

// src/backoff.ts
var Backoff = class {
  attempt = 0;
  baseMs;
  maxMs;
  factor;
  jitter;
  constructor(opts = {}) {
    this.baseMs = opts.baseMs ?? 400;
    this.maxMs = opts.maxMs ?? 8e3;
    this.factor = opts.factor ?? 2;
    this.jitter = opts.jitter ?? 0.25;
  }
  reset() {
    this.attempt = 0;
  }
  get attempts() {
    return this.attempt;
  }
  /** Next delay; increments attempt counter. */
  next() {
    const exp = Math.min(
      this.maxMs,
      this.baseMs * this.factor ** this.attempt
    );
    this.attempt += 1;
    const j = exp * this.jitter * Math.random();
    return Math.round(exp - j / 2 + Math.random() * j);
  }
};
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// src/media-backpressure.ts
var DC_BUFFER_WARN_BYTES = 256e3;
var DC_BUFFER_EASE_BYTES = 128e3;
var BACKPRESSURE_MAX_STEP = 4;
var STEP_TARGETS = [
  { maxBitrate: 25e5, scaleResolutionDownBy: 1 },
  { maxBitrate: 15e5, scaleResolutionDownBy: 1.5 },
  { maxBitrate: 9e5, scaleResolutionDownBy: 2 },
  { maxBitrate: 5e5, scaleResolutionDownBy: 2.5 },
  { maxBitrate: 25e4, scaleResolutionDownBy: 3 }
];
function inboundStutter(signals) {
  return signals.blackCam || signals.framesDelta !== null && signals.framesDelta === 0;
}
function localBackpressureTrigger(signals) {
  return signals.dcBuffered > DC_BUFFER_WARN_BYTES || inboundStutter(signals) || Boolean(signals.outboundCongested);
}
function meshInboundStutter(peers) {
  return peers.some((p) => inboundStutter(p));
}
function shouldEaseBackpressure(peers) {
  return peers.every(
    (p) => p.dcBuffered <= DC_BUFFER_EASE_BYTES && !p.blackCam && !p.outboundCongested && (p.framesDelta === null || p.framesDelta > 0)
  );
}
function nextBackpressureStep(step, direction) {
  if (direction === "worse") {
    return Math.min(step + 1, BACKPRESSURE_MAX_STEP);
  }
  return Math.max(step - 1, 0);
}
function encoderTargetsForStep(step) {
  const idx = Math.min(Math.max(step, 0), BACKPRESSURE_MAX_STEP);
  return { ...STEP_TARGETS[idx] };
}
async function applyEncoderBackpressure(sender, targets) {
  if (sender.track?.kind !== "video") return;
  try {
    const params = sender.getParameters();
    const encodings = params.encodings?.length ? params.encodings : [{}];
    encodings[0] = {
      ...encodings[0],
      maxBitrate: targets.maxBitrate,
      scaleResolutionDownBy: targets.scaleResolutionDownBy
    };
    params.encodings = encodings;
    await sender.setParameters(params);
  } catch {
  }
}

// src/peer-mesh.ts
var DC_LABEL = "vcc";
async function waitDcBufferedBelow(dc, below, timeoutMs) {
  const start = Date.now();
  while (dc.bufferedAmount > below && Date.now() - start < timeoutMs) {
    await sleep(50);
  }
}
var PeerMesh = class {
  opts;
  peers = /* @__PURE__ */ new Map();
  publications = /* @__PURE__ */ new Map();
  pubSeq = 0;
  closed = false;
  constructor(opts) {
    this.opts = opts;
  }
  /** Sync mesh to topology links involving the local peer. */
  syncTopology(topology) {
    if (this.closed) return;
    const wanted = /* @__PURE__ */ new Set();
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
  async handleSignal(fromPeerId, payload) {
    if (this.closed) return;
    const entry = await this.ensurePeer(fromPeerId);
    const { pc } = entry;
    try {
      if (payload.kind === "offer") {
        const offerCollision = entry.makingOffer || pc.signalingState !== "stable";
        entry.ignoreOffer = !entry.polite && offerCollision;
        if (entry.ignoreOffer) return;
        await pc.setRemoteDescription({ type: "offer", sdp: payload.sdp });
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        this.opts.relaySignal(fromPeerId, {
          kind: "answer",
          sdp: answer.sdp ?? ""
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
  async sendJson(to, envelope) {
    const targets = to === "*" ? [...this.peers.keys()] : Array.isArray(to) ? to : [to];
    if (targets.length === 0) {
      throw new VccClientError(
        "TARGET_OUT_OF_SCOPE",
        "no linked peers for DataChannel send"
      );
    }
    const body = JSON.stringify({
      ...envelope,
      from: envelope.from ?? this.opts.localPeerId
    });
    const errors = [];
    for (const id of targets) {
      try {
        const entry = await this.ensurePeer(id);
        const dc = await this.waitDc(entry, 1e4);
        if (dc.readyState !== "open") {
          errors.push(`${id}: dc ${dc.readyState}`);
          continue;
        }
        if (dc.bufferedAmount > DC_BUFFER_WARN_BYTES) {
          await waitDcBufferedBelow(dc, DC_BUFFER_WARN_BYTES, 2e3);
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
        { retryable: true }
      );
    }
  }
  async publishTrack(opts) {
    const id = opts.track.id || `pub_${++this.pubSeq}_${Date.now()}`;
    const broadcast = opts.to === void 0 || opts.to === "*";
    const targets = broadcast ? [...this.peers.keys()] : Array.isArray(opts.to) ? opts.to : [opts.to];
    if (!broadcast && targets.length === 0) {
      throw new VccClientError(
        "TARGET_OUT_OF_SCOPE",
        "no linked peers for publishMedia"
      );
    }
    const pub = {
      id,
      kind: opts.kind,
      label: opts.label,
      track: opts.track,
      stream: opts.stream,
      targets: [...targets],
      broadcast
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
      stop: () => this.unpublish(id)
    };
  }
  async attachBroadcastPubs(remoteId) {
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
  async pushTrackToPeer(pub, remoteId) {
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
        trackId: pub.track.id
      },
      delivery: "reliable"
    }).catch(() => {
    });
    await this.makeOffer(remoteId, entry);
  }
  async unpublish(publicationId) {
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
        delivery: "reliable"
      }).catch(() => void 0);
      void this.makeOffer(remoteId, entry);
    }
    try {
      pub.track.stop();
    } catch {
    }
  }
  close() {
    this.closed = true;
    for (const id of [...this.publications.keys()]) {
      void this.unpublish(id);
    }
    for (const id of [...this.peers.keys()]) this.teardownPeer(id);
  }
  /** Snapshot mesh health for Autopilot / diagnostics. */
  async collectHealth() {
    const out = [];
    const signals = [];
    for (const [peerId, entry] of this.peers) {
      const { framesDelta, blackCam: stalled } = await probeInboundVideo(
        entry.pc,
        entry.prevFrames
      );
      const { congested: outboundCongested } = await probeOutboundCongestion(
        entry.pc
      );
      const mutedBlack = [...entry.pc.getReceivers()].some(
        (r) => r.track?.kind === "video" && (r.track.muted || r.track.readyState !== "live")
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
        outboundCongested
      };
      const bp = {
        dcBuffered,
        blackCam,
        framesDelta,
        outboundCongested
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
        level: peerHealthLevel(snap)
      });
    }
    await this.reconcileVideoBackpressure(signals);
    let j = 0;
    for (const entry of this.peers.values()) {
      const row = out[j++];
      if (row) row.backpressureStep = entry.backpressureStep;
    }
    return out;
  }
  hasVideoSenders(entry) {
    for (const sender of entry.senders.values()) {
      if (sender.track?.kind === "video") return true;
    }
    return false;
  }
  async reconcileVideoBackpressure(signals) {
    if (signals.length === 0) return;
    const inboundStall = meshInboundStutter(signals);
    const meshEase = shouldEaseBackpressure(signals);
    let i = 0;
    for (const entry of this.peers.values()) {
      const sig = signals[i++];
      const local = localBackpressureTrigger(sig);
      const publishPressure = local || inboundStall && this.hasVideoSenders(entry);
      const prevStep = entry.backpressureStep;
      if (publishPressure) {
        entry.backpressureStep = nextBackpressureStep(
          entry.backpressureStep,
          "worse"
        );
      } else if (meshEase && entry.backpressureStep > 0) {
        entry.backpressureStep = nextBackpressureStep(
          entry.backpressureStep,
          "better"
        );
      }
      const stepChanged = entry.backpressureStep !== prevStep;
      if (!stepChanged && entry.backpressureStep === 0) continue;
      const targets = encoderTargetsForStep(entry.backpressureStep);
      for (const sender of entry.senders.values()) {
        await applyEncoderBackpressure(sender, targets);
      }
    }
  }
  /** Controller-driven ICE restart (View waits for remote offer). */
  async restartIce(remoteId) {
    const entry = this.peers.get(remoteId);
    if (!entry || this.closed) return;
    if (entry.polite) return;
    try {
      entry.healBackoff.next();
      this.opts.onHeal?.(remoteId, "restart");
      if (typeof entry.pc.restartIce === "function") {
        entry.pc.restartIce();
      }
      await this.makeOffer(remoteId, entry);
    } catch {
      this.opts.onIceFailed?.(remoteId);
    }
  }
  iceConfig() {
    return {
      iceServers: this.opts.iceServers.map((s) => ({
        urls: s.urls,
        username: s.username,
        credential: s.credential
      })),
      iceCandidatePoolSize: 4
    };
  }
  async ensurePeer(remoteId) {
    const existing = this.peers.get(remoteId);
    if (existing) return existing;
    if (typeof RTCPeerConnection === "undefined") {
      throw new VccClientError(
        "NOT_IMPLEMENTED",
        "RTCPeerConnection unavailable in this runtime"
      );
    }
    const polite = this.opts.role !== "controller";
    const pc = new RTCPeerConnection(this.iceConfig());
    const entry = {
      pc,
      dc: null,
      makingOffer: false,
      ignoreOffer: false,
      polite,
      senders: /* @__PURE__ */ new Map(),
      healBackoff: new Backoff({ baseMs: 500, maxMs: 1e4 }),
      healing: false,
      lastRttMs: null,
      prevFrames: /* @__PURE__ */ new Map(),
      disconnectTimer: null,
      backpressureStep: 0
    };
    this.peers.set(remoteId, entry);
    pc.onicecandidate = (ev) => {
      if (ev.candidate && !allowIceCandidate(ev.candidate, this.opts.iceHostFilter)) {
        return;
      }
      this.opts.relaySignal(remoteId, {
        kind: "ice",
        candidate: ev.candidate ? ev.candidate.toJSON() : null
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
        label: track.label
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
    for (const pub of this.publications.values()) {
      if (pub.broadcast || pub.targets.includes(remoteId) || pub.targets.length === 0) {
        if (!pub.targets.includes(remoteId)) pub.targets.push(remoteId);
        const sender = pc.addTrack(pub.track, pub.stream);
        entry.senders.set(pub.id, sender);
      }
    }
    if (!polite) {
      const dc = pc.createDataChannel(DC_LABEL, { ordered: true });
      this.bindDc(entry, dc);
      void this.makeOffer(remoteId, entry);
    }
    return entry;
  }
  async makeOffer(remoteId, entry) {
    try {
      entry.makingOffer = true;
      const offer = await entry.pc.createOffer();
      await entry.pc.setLocalDescription(offer);
      this.opts.relaySignal(remoteId, {
        kind: "offer",
        sdp: offer.sdp ?? ""
      });
    } catch {
      this.opts.onIceFailed?.(remoteId);
    } finally {
      entry.makingOffer = false;
    }
  }
  bindDc(entry, dc) {
    entry.dc = dc;
    dc.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data));
        this.opts.onMessage(msg);
      } catch {
      }
    };
  }
  waitDc(entry, ms) {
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
        entry.dc.addEventListener("open", () => resolve(entry.dc), {
          once: true
        });
      }
      tick();
    });
  }
  noteConnectivity(remoteId, entry) {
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
      entry.disconnectTimer = setTimeout(() => {
        entry.disconnectTimer = null;
        const stillBad = entry.pc.iceConnectionState === "disconnected" || entry.pc.iceConnectionState === "failed" || entry.pc.connectionState === "disconnected" || entry.pc.connectionState === "failed";
        if (stillBad) void this.scheduleHeal(remoteId, entry, 0);
      }, 1500);
    }
  }
  async scheduleHeal(remoteId, entry, depth) {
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
      }
    }
    await sleep(entry.healBackoff.next());
    if (this.closed || !this.peers.has(remoteId)) return;
    const ok = entry.pc.iceConnectionState === "connected" || entry.pc.iceConnectionState === "completed" || entry.pc.connectionState === "connected";
    if (ok) {
      entry.healing = false;
      entry.healBackoff.reset();
      this.opts.onHeal?.(remoteId, "recovered");
      return;
    }
    await this.scheduleHeal(remoteId, entry, depth + 1);
  }
  teardownPeer(remoteId) {
    const entry = this.peers.get(remoteId);
    if (!entry) return;
    if (entry.disconnectTimer) clearTimeout(entry.disconnectTimer);
    try {
      entry.dc?.close();
    } catch {
    }
    try {
      entry.pc.close();
    } catch {
    }
    this.peers.delete(remoteId);
  }
};
function allowIceCandidate(candidate, filter) {
  if (!filter) return true;
  const typ = candidate.type;
  if (typ === "relay") return true;
  const addr = candidate.address || extractIpFromCandidate(candidate.candidate) || "";
  if (!addr || addr.endsWith(".local")) return false;
  if (addr.includes(":") && !addr.startsWith(filter)) return false;
  return addr.startsWith(filter);
}
function extractIpFromCandidate(cand) {
  const m = /\s(\d{1,3}(?:\.\d{1,3}){3})\s/.exec(cand);
  return m?.[1] ?? null;
}

// src/canvas-record-mixer.ts
var CanvasRecordMixer = class {
  canvas;
  ctx;
  videos = [];
  rotateQuarterTurns;
  raf = 0;
  stream = null;
  stopped = false;
  hasDrawnFrame = false;
  constructor(opts) {
    this.canvas = document.createElement("canvas");
    this.canvas.width = opts?.width ?? 1280;
    this.canvas.height = opts?.height ?? 720;
    this.rotateQuarterTurns = ((opts?.rotateQuarterTurns ?? 0) % 4 + 4) % 4;
    const ctx = this.canvas.getContext("2d", { alpha: false });
    if (!ctx) {
      throw new Error("2d canvas unavailable");
    }
    this.ctx = ctx;
  }
  /**
   * Composite playing preview videos into canvas.captureStream.
   * Does not take ownership of the video elements.
   */
  startFromVideos(videos, fps = 0) {
    this.stopCapture();
    this.stopped = false;
    this.hasDrawnFrame = false;
    this.videos.length = 0;
    for (const v of videos) {
      if (v) this.videos.push(v);
    }
    if (!this.videos.length) {
      throw new Error("no preview videos for canvas mixer");
    }
    if (this.videos.length > 1) {
      this.canvas.width = 1280;
      this.canvas.height = 720;
    }
    this.ctx.fillStyle = "#12140f";
    this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const draw = () => {
      if (this.stopped) return;
      const n = Math.min(this.videos.length, 4);
      const cols = n <= 1 ? 1 : 2;
      const rows = n <= 2 ? 1 : 2;
      const cw = this.canvas.width;
      const ch = this.canvas.height;
      const tw = cw / cols;
      const th = ch / rows;
      this.ctx.fillStyle = "#12140f";
      this.ctx.fillRect(0, 0, cw, ch);
      if (n > 1) {
        for (let i = 0; i < cols * rows; i++) {
          const col = i % cols;
          const row = Math.floor(i / cols);
          this.ctx.strokeStyle = "rgba(255,255,255,0.08)";
          this.ctx.strokeRect(col * tw + 0.5, row * th + 0.5, tw - 1, th - 1);
        }
      }
      for (let i = 0; i < n; i++) {
        const v = this.videos[i];
        const col = i % cols;
        const row = Math.floor(i / cols);
        try {
          if (v.readyState >= 2 && v.videoWidth > 0) {
            drawVideoInTile(
              this.ctx,
              v,
              col * tw,
              row * th,
              tw,
              th,
              this.rotateQuarterTurns
            );
            this.hasDrawnFrame = true;
          }
        } catch {
        }
      }
      this.raf = requestAnimationFrame(draw);
    };
    draw();
    this.stream = this.canvas.captureStream(fps);
    for (const t of this.stream.getVideoTracks()) t.enabled = true;
    return this.stream;
  }
  /** @deprecated Prefer startFromVideos — track sinks often stay black. */
  start(tracks, fps = 0) {
    const temps = [];
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;left:-9999px;width:4px;height:4px;overflow:hidden;opacity:0";
    document.body.appendChild(host);
    for (const track of tracks) {
      if (track.kind !== "video" || track.readyState !== "live") continue;
      const v = document.createElement("video");
      v.muted = true;
      v.playsInline = true;
      v.autoplay = true;
      v.srcObject = new MediaStream([track]);
      host.appendChild(v);
      void v.play().catch(() => void 0);
      temps.push(v);
    }
    if (!temps.length) throw new Error("no live video tracks for canvas mixer");
    const stream = this.startFromVideos(temps, fps);
    this._host = host;
    return stream;
  }
  waitForFrame(timeoutMs = 1500) {
    if (this.hasDrawnFrame) return Promise.resolve(true);
    return new Promise((resolve) => {
      const start = Date.now();
      const tick = () => {
        if (this.hasDrawnFrame || this.videos.some((v) => v.readyState >= 2 && v.videoWidth > 0)) {
          this.hasDrawnFrame = true;
          resolve(true);
          return;
        }
        if (Date.now() - start >= timeoutMs) {
          resolve(false);
          return;
        }
        requestAnimationFrame(tick);
      };
      tick();
    });
  }
  stop() {
    this.stopped = true;
    this.stopCapture();
    const host = this._host;
    if (host) {
      host.remove();
      this._host = void 0;
    }
    this.videos.length = 0;
  }
  stopCapture() {
    this.stopped = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.stream) {
      for (const t of this.stream.getTracks()) {
        try {
          t.stop();
        } catch {
        }
      }
      this.stream = null;
    }
    this.stopped = false;
  }
};
function drawVideoInTile(ctx, video, dx, dy, dw, dh, quarterTurns) {
  const turns = (quarterTurns % 4 + 4) % 4;
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(dx, dy, dw, dh);
  ctx.clip();
  ctx.translate(dx + dw / 2, dy + dh / 2);
  if (turns) ctx.rotate(turns * Math.PI / 2);
  const bw = turns % 2 === 1 ? vh : vw;
  const bh = turns % 2 === 1 ? vw : vh;
  const scale = Math.max(dw / bw, dh / bh);
  ctx.scale(scale, scale);
  ctx.drawImage(video, -vw / 2, -vh / 2);
  ctx.restore();
}

// src/recording.ts
var LocalRecorder = class {
  recorder = null;
  stream = null;
  parts = [];
  archives = [];
  active = false;
  mimeType = "";
  startedAt = 0;
  watchdogTimer = null;
  rollTimer = null;
  maxWindowMs;
  onActiveChange;
  onError;
  constructor(opts) {
    this.maxWindowMs = (opts?.maxWindowSeconds ?? 1800) * 1e3;
    this.onActiveChange = opts?.onActiveChange;
    this.onError = opts?.onError;
  }
  get isActive() {
    return this.active;
  }
  get bufferedMs() {
    this.trimArchives();
    const now = Date.now();
    if (this.archives.length) {
      const end = this.active ? now : this.archives[this.archives.length - 1].to;
      return Math.max(0, end - this.archives[0].from);
    }
    if (this.active || this.parts.length) {
      return Math.max(0, now - this.startedAt);
    }
    return 0;
  }
  /** Wall-clock span of current archives (ms). */
  archiveSpanMs() {
    this.trimArchives();
    if (!this.archives.length) return 0;
    return Math.max(
      0,
      this.archives[this.archives.length - 1].to - this.archives[0].from
    );
  }
  start(stream, _opts) {
    if (this.active) return;
    this.archives = [];
    this.beginSegment(stream);
  }
  /** Continue same bout — do not clear archives. */
  resume(stream) {
    if (this.active) return;
    this.beginSegment(stream, true);
  }
  async stop() {
    await this.finalizeIntoArchive();
    this.stream = null;
    if (this.active) {
      this.active = false;
      this.onActiveChange?.(false);
    }
  }
  /**
   * Flush current segment into archives and immediately continue recording
   * on the same stream (small gap). Used for live review without ending the bout.
   */
  async checkpoint() {
    const stream = this.stream;
    const wasActive = this.active;
    await this.finalizeIntoArchive();
    this.recorder = null;
    if (wasActive && stream?.getTracks().some((t) => t.readyState === "live")) {
      this.beginSegment(stream, true);
    } else if (wasActive) {
      this.active = false;
      this.onActiveChange?.(false);
    }
  }
  buildBlob(query) {
    const selected = this.selectArchives(query);
    if (!selected.length) {
      throw new VccClientError(
        "RECORDING_FAILED",
        "no recorded media yet \u2014 wait a few seconds after REC"
      );
    }
    if (selected.length === 1) return selected[0].blob;
    return selected[selected.length - 1].blob;
  }
  /** All archive blobs (for bout export). */
  exportArchives() {
    this.trimArchives();
    return [...this.archives];
  }
  async openReplay(query, opts) {
    if (!this.stream && !this.archives.length && !this.parts.length && !this.recorder) {
      throw new VccClientError(
        "RECORDING_FAILED",
        "no recorded media yet \u2014 wait a few seconds after REC"
      );
    }
    if (!opts?.skipCheckpoint) {
      if (this.active) {
        await this.checkpoint();
      } else {
        await this.finalizeIntoArchive();
      }
    }
    const selected = this.selectArchives(query);
    if (!selected.length) {
      throw new VccClientError(
        "RECORDING_FAILED",
        "no recorded media yet \u2014 wait a few seconds after REC"
      );
    }
    const lastSeconds = query.lastSeconds;
    const playAll = lastSeconds == null || lastSeconds <= 0 || lastSeconds >= this.maxWindowMs / 1e3;
    const wallMs = Math.max(
      0,
      selected[selected.length - 1].to - selected[0].from
    );
    return createPlaylistSession(selected, {
      lastSeconds: playAll ? null : lastSeconds,
      fallbackDurationMs: wallMs
    });
  }
  selectArchives(query) {
    this.trimArchives();
    if (!this.archives.length) return [];
    const now = Date.now();
    let from = query.fromTs;
    if (query.lastSeconds != null && query.lastSeconds > 0) {
      from = now - query.lastSeconds * 1e3;
    }
    if (from == null) {
      return [...this.archives];
    }
    const out = [];
    for (let i = this.archives.length - 1; i >= 0; i--) {
      out.unshift(this.archives[i]);
      if (this.archives[i].from <= from) break;
    }
    return out.length ? out : this.archives.slice(-1);
  }
  async finalizeIntoArchive() {
    const from = this.startedAt || Date.now();
    await this.finalizeSegment();
    if (!this.parts.length) return;
    const type = this.parts[0]?.type || this.mimeType || "video/webm";
    const blob = new Blob(this.parts, { type });
    this.parts = [];
    if (blob.size < 64) return;
    this.archives.push({ blob, from, to: Date.now() });
    this.trimArchives();
  }
  trimArchives() {
    const cutoff = Date.now() - this.maxWindowMs;
    while (this.archives.length > 1 && this.archives[0].to < cutoff) {
      this.archives.shift();
    }
  }
  beginSegment(stream, resume = false) {
    if (typeof MediaRecorder === "undefined") {
      throw new VccClientError(
        "RECORDING_FAILED",
        "MediaRecorder not available"
      );
    }
    if (!stream.getTracks().length) {
      throw new VccClientError("RECORDING_FAILED", "no tracks to record");
    }
    if (!stream.getTracks().some((t) => t.readyState === "live")) {
      throw new VccClientError(
        "RECORDING_FAILED",
        "media tracks are not live"
      );
    }
    this.stream = stream;
    this.parts = [];
    this.mimeType = pickMime(stream);
    this.startedAt = Date.now();
    try {
      const rec = this.createRecorder(stream);
      this.recorder = rec;
      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) this.parts.push(ev.data);
      };
      rec.onerror = () => {
        this.onError?.(
          new VccClientError("RECORDING_FAILED", "MediaRecorder error")
        );
        void this.stop();
      };
      rec.start();
      this.active = true;
      if (!resume) this.onActiveChange?.(true);
      this.startWatchdog();
      this.scheduleRoll();
    } catch (e) {
      this.clearWatchdog();
      throw new VccClientError(
        "RECORDING_FAILED",
        e instanceof Error ? e.message : "failed to start recorder",
        { cause: e }
      );
    }
  }
  /** Only roll when hitting max window — one file per bout in normal use. */
  scheduleRoll() {
    if (this.rollTimer) clearTimeout(this.rollTimer);
    this.rollTimer = setTimeout(() => {
      void this.rollSegment();
    }, this.maxWindowMs);
  }
  async rollSegment() {
    if (!this.active || !this.stream) return;
    const stream = this.stream;
    await this.finalizeIntoArchive();
    if (stream.getTracks().some((t) => t.readyState === "live")) {
      this.beginSegment(stream, true);
    }
  }
  async finalizeSegment() {
    this.clearWatchdog();
    if (this.rollTimer) {
      clearTimeout(this.rollTimer);
      this.rollTimer = null;
    }
    const rec = this.recorder;
    this.recorder = null;
    if (!rec || rec.state === "inactive") return;
    await new Promise((resolve) => {
      const done = () => resolve();
      rec.addEventListener("stop", done, { once: true });
      try {
        rec.requestData();
      } catch {
      }
      try {
        rec.stop();
      } catch {
        resolve();
      }
      setTimeout(resolve, 1500);
    });
  }
  createRecorder(stream) {
    const tryMime = (mime) => {
      const opts = {};
      if (mime) opts.mimeType = mime;
      return new MediaRecorder(stream, opts);
    };
    try {
      return tryMime(this.mimeType);
    } catch {
      this.mimeType = "";
      return tryMime("");
    }
  }
  startWatchdog() {
    this.clearWatchdog();
    this.watchdogTimer = setTimeout(() => {
      if (!this.active || this.parts.length) return;
      const stream = this.stream;
      if (!stream || !this.recorder) return;
      try {
        const old = this.recorder;
        old.ondataavailable = null;
        if (old.state !== "inactive") old.stop();
      } catch {
      }
      this.mimeType = pickMime(stream, true);
      try {
        const rec = this.createRecorder(stream);
        this.recorder = rec;
        this.parts = [];
        this.startedAt = Date.now();
        rec.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) this.parts.push(ev.data);
        };
        rec.onerror = () => {
          this.onError?.(
            new VccClientError("RECORDING_FAILED", "MediaRecorder error")
          );
          void this.stop();
        };
        rec.start();
        this.scheduleRoll();
      } catch (e) {
        this.onError?.(
          new VccClientError(
            "RECORDING_FAILED",
            e instanceof Error ? e.message : "recorder restart failed",
            { cause: e }
          )
        );
      }
    }, 2e3);
  }
  clearWatchdog() {
    if (this.watchdogTimer) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }
};
function createPlaylistSession(archives, opts) {
  const video = document.createElement("video");
  video.playsInline = true;
  video.setAttribute("playsinline", "");
  video.controls = false;
  video.muted = true;
  video.preload = "auto";
  let closed = false;
  let url = null;
  let index = 0;
  const spans = archives.map((a) => Math.max(1, a.to - a.from));
  const totalWall = spans.reduce((a, b) => a + b, 0);
  const fallbackMs = Math.max(opts.fallbackDurationMs ?? 0, totalWall);
  const revoke = () => {
    if (url) {
      URL.revokeObjectURL(url);
      url = null;
    }
  };
  const loadIndex = (i) => new Promise((resolve, reject) => {
    if (closed || i < 0 || i >= archives.length) {
      resolve();
      return;
    }
    index = i;
    revoke();
    url = URL.createObjectURL(archives[i].blob);
    const onReady = () => {
      video.removeEventListener("loadeddata", onReady);
      video.removeEventListener("error", onErr);
      resolve();
    };
    const onErr = () => {
      video.removeEventListener("loadeddata", onReady);
      video.removeEventListener("error", onErr);
      reject(new Error("webm load failed"));
    };
    video.addEventListener("loadeddata", onReady, { once: true });
    video.addEventListener("error", onErr, { once: true });
    video.src = url;
    video.load();
    setTimeout(onReady, 2e3);
  });
  const mediaDur = () => {
    if (Number.isFinite(video.duration) && video.duration !== Infinity && video.duration > 0) {
      return video.duration;
    }
    return spans[index] / 1e3;
  };
  const seekWall = async (offsetMs) => {
    let t = Math.max(0, offsetMs);
    let i = 0;
    while (i < spans.length - 1 && t >= spans[i]) {
      t -= spans[i];
      i++;
    }
    if (i !== index) {
      await loadIndex(i);
    }
    const localSec = Math.min(t / 1e3, Math.max(0, mediaDur() - 0.05));
    try {
      video.currentTime = localSec;
    } catch {
    }
  };
  video.addEventListener("ended", () => {
    if (closed) return;
    if (index + 1 < archives.length) {
      void loadIndex(index + 1).then(() => {
        video.currentTime = 0;
        void video.play().catch(() => void 0);
      });
    }
  });
  return (async () => {
    let startMs = 0;
    if (opts.lastSeconds != null && opts.lastSeconds > 0) {
      startMs = Math.max(0, fallbackMs - opts.lastSeconds * 1e3);
    }
    await loadIndex(0);
    await forceWebmDuration(video);
    await seekWall(startMs);
    const session = {
      async play() {
        if (closed) return;
        if (video.ended) {
          await seekWall(0);
        }
        try {
          await video.play();
        } catch (e) {
          throw new VccClientError(
            "RECORDING_FAILED",
            e instanceof Error ? e.message : "video.play failed",
            { cause: e }
          );
        }
      },
      pause() {
        video.pause();
      },
      setRate(rate) {
        video.playbackRate = Math.min(2, Math.max(0.25, rate));
      },
      async seek(offsetMs) {
        await seekWall(offsetMs);
      },
      getElement() {
        return closed ? null : video;
      },
      getVideos() {
        return closed ? [] : [video];
      },
      getDurationMs() {
        if (closed) return 0;
        if (Number.isFinite(video.duration) && video.duration !== Infinity && video.duration > 0) {
          return Math.round(video.duration * 1e3);
        }
        return fallbackMs;
      },
      close() {
        if (closed) return;
        closed = true;
        video.pause();
        video.removeAttribute("src");
        video.load();
        revoke();
      }
    };
    return session;
  })();
}
function forceWebmDuration(video) {
  return new Promise((resolve) => {
    if (Number.isFinite(video.duration) && video.duration !== Infinity && video.duration > 0) {
      resolve();
      return;
    }
    const done = () => resolve();
    const onSeeked = () => {
      video.removeEventListener("seeked", onSeeked);
      try {
        video.currentTime = 0;
      } catch {
      }
      done();
    };
    video.addEventListener("seeked", onSeeked);
    try {
      video.currentTime = 1e101;
    } catch {
      done();
      return;
    }
    setTimeout(done, 1200);
  });
}
function pickMime(stream, videoOnlyForce = false) {
  if (typeof MediaRecorder === "undefined") return "";
  const hasAudio = !videoOnlyForce && !!stream?.getAudioTracks().some((t) => t.readyState === "live");
  const withAudio = [
    "video/webm;codecs=vp8,opus",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8",
    "video/webm"
  ];
  const videoOnly = [
    "video/webm;codecs=vp8",
    "video/webm;codecs=vp9",
    "video/webm",
    "video/mp4"
  ];
  for (const m of hasAudio ? withAudio : videoOnly) {
    if (MediaRecorder.isTypeSupported(m)) return m;
  }
  return "";
}

// src/multi-cam-recorder.ts
var MAX_LANES = 4;
function captureFromPreview(video) {
  const anyV = video;
  const cap = anyV.captureStream || anyV.mozCaptureStream;
  if (typeof cap === "function") {
    const stream = cap.call(video, 25);
    if (stream.getTracks().length) return stream;
  }
  const mixer = new CanvasRecordMixer({
    width: 960,
    height: 540,
    rotateQuarterTurns: 0
  });
  return mixer.startFromVideos([video], 0);
}
var MultiCamRecorder = class {
  lanes = [];
  active = false;
  onActiveChange;
  onError;
  maxWindowSeconds;
  constructor(opts) {
    this.maxWindowSeconds = opts?.maxWindowSeconds ?? 1800;
    void opts?.rotateQuarterTurns;
    this.onActiveChange = opts?.onActiveChange;
    this.onError = opts?.onError;
  }
  get isActive() {
    return this.active;
  }
  get laneCount() {
    return this.lanes.length;
  }
  async start(videos, opts) {
    const list = videos.filter(Boolean).slice(0, MAX_LANES);
    if (!list.length) {
      throw new VccClientError(
        "RECORDING_FAILED",
        "no preview videos to record"
      );
    }
    if (opts?.continueBout && this.lanes.length) {
      await this.resume(list);
      return;
    }
    await this.disposeLanes();
    for (const video of list) {
      await video.play().catch(() => void 0);
      const capture = captureFromPreview(video);
      let mixer = null;
      const recorder = new LocalRecorder({
        maxWindowSeconds: this.maxWindowSeconds,
        onError: (e) => this.onError?.(e)
      });
      this.lanes.push({ mixer, recorder, capture });
      await new Promise((r) => setTimeout(r, 150));
      recorder.start(capture);
    }
    this.active = true;
    this.onActiveChange?.(true);
  }
  /** Stop REC for review — keep archives on each LocalRecorder. */
  async stop() {
    for (const lane of this.lanes) {
      try {
        await lane.recorder.stop();
      } catch {
      }
      this.releaseCapture(lane);
    }
    if (this.active) {
      this.active = false;
      this.onActiveChange?.(false);
    }
  }
  async openReplay(query) {
    if (!this.lanes.length) {
      throw new VccClientError(
        "RECORDING_FAILED",
        "recording was never started"
      );
    }
    if (this.active) {
      await this.stop();
    }
    const sessions = await Promise.all(
      this.lanes.map(
        (l) => l.recorder.openReplay(query, { skipCheckpoint: true })
      )
    );
    const videos = sessions.map((s) => s.getElement()).filter(
      (el) => !!el && el instanceof HTMLVideoElement
    );
    if (!videos.length) {
      for (const s of sessions) s.close();
      throw new VccClientError("RECORDING_FAILED", "empty multi-cam replay");
    }
    for (const v of videos) {
      v.controls = true;
      v.muted = true;
      v.playsInline = true;
      v.setAttribute("playsinline", "");
      v.style.cssText = "width:100%;height:100%;object-fit:contain;display:block;background:#12140f";
    }
    let closed = false;
    const session = {
      async play() {
        if (closed) return;
        const results = await Promise.all(
          videos.map(
            (v) => v.play().then(
              () => null,
              (e) => e instanceof Error ? e.message : String(e)
            )
          )
        );
        const err = results.find((x) => x);
        if (err) throw new VccClientError("RECORDING_FAILED", `play: ${err}`);
      },
      pause() {
        for (const v of videos) v.pause();
      },
      setRate(rate) {
        const r = Math.min(2, Math.max(0.25, rate));
        for (const v of videos) v.playbackRate = r;
      },
      async seek(offsetMs) {
        await Promise.all(sessions.map((s) => s.seek(offsetMs)));
      },
      getElement() {
        return closed ? null : videos[0] ?? null;
      },
      getVideos() {
        return closed ? [] : [...videos];
      },
      getDurationMs() {
        let max = 0;
        for (const s of sessions) max = Math.max(max, s.getDurationMs());
        for (const v of videos) {
          if (Number.isFinite(v.duration) && v.duration !== Infinity && v.duration > 0) {
            max = Math.max(max, Math.round(v.duration * 1e3));
          }
        }
        return max;
      },
      close() {
        if (closed) return;
        closed = true;
        for (const s of sessions) s.close();
      }
    };
    return session;
  }
  exportLaneBlobs() {
    return this.lanes.map((l) => {
      const archives = l.recorder.exportArchives();
      if (!archives.length) return new Blob([], { type: "video/webm" });
      if (archives.length === 1) return archives[0].blob;
      return archives[archives.length - 1].blob;
    });
  }
  async resume(videos) {
    for (let i = 0; i < this.lanes.length; i++) {
      const video = videos[i];
      const lane = this.lanes[i];
      if (!video || !lane) continue;
      this.releaseCapture(lane);
      await video.play().catch(() => void 0);
      lane.capture = captureFromPreview(video);
      await new Promise((r) => setTimeout(r, 150));
      lane.recorder.resume(lane.capture);
    }
    this.active = true;
    this.onActiveChange?.(true);
  }
  releaseCapture(lane) {
    try {
      lane.mixer?.stop();
    } catch {
    }
    lane.mixer = null;
    if (lane.capture) {
      for (const t of lane.capture.getTracks()) {
        try {
          t.stop();
        } catch {
        }
      }
      lane.capture = null;
    }
  }
  async disposeLanes() {
    const wasActive = this.active;
    for (const lane of this.lanes) {
      try {
        await lane.recorder.stop();
      } catch {
      }
      this.releaseCapture(lane);
    }
    this.lanes.length = 0;
    this.active = false;
    if (wasActive) this.onActiveChange?.(false);
  }
};

// src/signaling-client.ts
var SignalingClient = class {
  ws = null;
  url;
  opts;
  opened = false;
  intentionalClose = false;
  reconnecting = false;
  backoff = new Backoff({ baseMs: 250, maxMs: 4e3 });
  maxAttempts;
  sleepCancel = null;
  /** Shared so concurrent connect()/openSocket callers await one handshake. */
  connectPromise = null;
  constructor(url, opts, onClose) {
    this.url = url;
    if (typeof opts === "function") {
      this.opts = {
        onMessage: opts,
        onDisconnect: onClose,
        autoReconnect: false
      };
      this.maxAttempts = 0;
    } else {
      this.opts = opts;
      this.maxAttempts = opts.maxAttempts ?? 20;
    }
  }
  get isOpen() {
    return Boolean(
      this.ws && this.opened && this.ws.readyState === WebSocket.OPEN
    );
  }
  get isReconnecting() {
    return this.reconnecting;
  }
  async connect() {
    this.intentionalClose = false;
    if (this.isOpen) return;
    await this.openSocket();
  }
  /**
   * Wi‑Fi returned: cancel backoff sleep and reconnect ASAP so session.resume
   * can land inside the server soft-detach grace window.
   */
  wakeReconnect() {
    this.intentionalClose = false;
    this.backoff.reset();
    this.sleepCancel?.();
    this.sleepCancel = null;
    if (this.isOpen) return;
    if (!this.reconnecting) {
      void this.reconnectLoop();
    }
  }
  sleepInterruptible(ms) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.sleepCancel = null;
        resolve();
      }, ms);
      this.sleepCancel = () => {
        clearTimeout(timer);
        this.sleepCancel = null;
        resolve();
      };
    });
  }
  openSocket() {
    if (this.isOpen) return Promise.resolve();
    if (this.connectPromise) return this.connectPromise;
    this.connectPromise = new Promise((resolve, reject) => {
      const ws = new WebSocket(this.url);
      this.ws = ws;
      const timer = setTimeout(() => {
        ws.close();
        reject(
          new VccClientError("SIGNALING_DISCONNECT", "signaling connect timeout", {
            retryable: true
          })
        );
      }, 8e3);
      ws.onopen = () => {
        clearTimeout(timer);
        this.opened = true;
        resolve();
      };
      ws.onerror = () => {
        clearTimeout(timer);
        if (!this.opened) {
          reject(
            new VccClientError(
              "SIGNALING_DISCONNECT",
              "signaling connection failed",
              { retryable: true }
            )
          );
        }
      };
      ws.onmessage = (ev) => {
        try {
          const data = JSON.parse(String(ev.data));
          if (data.type === "ping") {
            if (ws.readyState === WebSocket.OPEN) {
              try {
                ws.send(JSON.stringify({ type: "pong", t: data.t }));
              } catch {
              }
            }
            return;
          }
          this.opts.onMessage(data);
        } catch {
        }
      };
      ws.onclose = () => {
        this.opened = false;
        this.ws = null;
        if (this.intentionalClose) {
          this.opts.onDisconnect?.("closed");
          return;
        }
        if (this.opts.autoReconnect !== false && this.maxAttempts > 0) {
          this.opts.onDisconnect?.("dropped");
          void this.reconnectLoop();
          return;
        }
        this.opts.onDisconnect?.("closed");
      };
    }).finally(() => {
      this.connectPromise = null;
    });
    return this.connectPromise;
  }
  async reconnectLoop() {
    if (this.reconnecting || this.intentionalClose) return;
    this.reconnecting = true;
    this.backoff.reset();
    while (!this.intentionalClose && this.backoff.attempts < this.maxAttempts) {
      const delay = this.backoff.next();
      await this.sleepInterruptible(delay);
      if (this.intentionalClose) break;
      try {
        await this.openSocket();
        this.reconnecting = false;
        this.backoff.reset();
        await this.opts.onReconnect?.();
        return;
      } catch {
      }
    }
    this.reconnecting = false;
    this.opts.onDisconnect?.("gave-up");
  }
  send(msg) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new VccClientError(
        "SIGNALING_DISCONNECT",
        "signaling socket not open",
        { retryable: true }
      );
    }
    this.ws.send(JSON.stringify(msg));
  }
  close() {
    this.intentionalClose = true;
    this.reconnecting = false;
    this.sleepCancel?.();
    this.sleepCancel = null;
    this.ws?.close();
    this.ws = null;
    this.opened = false;
  }
};

// src/licence.ts
var SITE_KEY_RE = /^SITE-[A-Z0-9]{4}-[A-Z0-9]{4}$/;
function isRecord(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function parseLicenceFile(data) {
  const errors = [];
  if (data === void 0 || data === null) {
    return { licence: null, errors: ["licence file missing"] };
  }
  if (!isRecord(data)) {
    return { licence: null, errors: ["licence must be a JSON object"] };
  }
  if (data.schemaVersion !== 1) {
    errors.push("schemaVersion must be 1");
  }
  const sku = data.sku;
  if (sku !== "site" && sku !== "event" && sku !== "isv" && sku !== "demo") {
    errors.push("invalid or missing sku");
  }
  const siteKeyRaw = data.siteKey;
  if (typeof siteKeyRaw !== "string" || !SITE_KEY_RE.test(siteKeyRaw)) {
    errors.push("siteKey must match SITE-XXXX-XXXX (dummy format)");
  }
  if (errors.length) {
    return { licence: null, errors };
  }
  const siteKey = siteKeyRaw;
  return {
    licence: {
      schemaVersion: 1,
      sku,
      siteKey,
      issuedAt: typeof data.issuedAt === "string" ? data.issuedAt : void 0,
      expiresAt: data.expiresAt === null ? null : typeof data.expiresAt === "string" ? data.expiresAt : void 0,
      org: typeof data.org === "string" ? data.org : void 0
    },
    errors: []
  };
}
function evaluateLicence(licence, opts) {
  const now = opts?.now ?? Date.now();
  const warnings = [];
  if (!licence) {
    return {
      mode: "demo",
      valid: false,
      warnings: ["no valid licence \u2014 demo mode"],
      licence: null
    };
  }
  if (licence.sku === "demo") {
    warnings.push("licence sku is demo");
    return { mode: "demo", valid: true, warnings, licence };
  }
  if (licence.expiresAt) {
    const exp = Date.parse(licence.expiresAt);
    if (!Number.isNaN(exp) && exp < now) {
      warnings.push(`licence expired at ${licence.expiresAt}`);
      return { mode: "demo", valid: false, warnings, licence };
    }
  }
  return { mode: "licensed", valid: true, warnings, licence };
}
function resolveLicence(data, opts) {
  const { licence, errors } = parseLicenceFile(data);
  if (errors.length) {
    return {
      mode: "demo",
      valid: false,
      warnings: [...errors, "demo mode"],
      licence: null
    };
  }
  const status = evaluateLicence(licence, opts);
  if (status.warnings.length === 0 && status.mode === "licensed") {
    return status;
  }
  if (status.mode === "demo" && !status.warnings.includes("demo mode")) {
    status.warnings.push("demo mode");
  }
  return status;
}
function warnLicenceStatus(status) {
  const tag = status.mode === "licensed" ? "licensed" : "demo";
  const lines = status.warnings.length ? status.warnings : [status.mode === "licensed" ? "licence ok" : "demo mode"];
  for (const line of lines) {
    console.warn(`[vcc/licence:${tag}] ${line}`);
  }
}

// src/validate-config.ts
var MODES = ["1-1", "1-n", "n-1", "n-n"];
function validateConfig(config) {
  if (!config.signaling?.url) {
    throw new VccClientError("CONFIG_INVALID", "signaling.url is required");
  }
  if (config.signaling.adapter !== "websocket" && config.signaling.adapter !== "php-poll") {
    throw new VccClientError("CONFIG_INVALID", "signaling.adapter invalid");
  }
  if (config.signaling.adapter === "php-poll") {
    throw new VccClientError(
      "NOT_IMPLEMENTED",
      "php-poll signaling adapter is not implemented yet"
    );
  }
  if (!config.allowedModes?.length) {
    throw new VccClientError("CONFIG_INVALID", "allowedModes is required");
  }
  for (const m of config.allowedModes) {
    if (!MODES.includes(m)) {
      throw new VccClientError("CONFIG_INVALID", `invalid mode: ${m}`);
    }
  }
  if (!config.allowedModes.includes(config.defaultMode)) {
    throw new VccClientError(
      "CONFIG_INVALID",
      "defaultMode must be in allowedModes"
    );
  }
  if (!config.catalog || !Array.isArray(config.catalog)) {
    throw new VccClientError("CONFIG_INVALID", "catalog is required");
  }
  const names = /* @__PURE__ */ new Set();
  for (const entry of config.catalog) {
    if (!entry.name) {
      throw new VccClientError("CONFIG_INVALID", "catalog entry missing name");
    }
    if (names.has(entry.name)) {
      throw new VccClientError(
        "CONFIG_INVALID",
        `duplicate catalog name: ${entry.name}`
      );
    }
    names.add(entry.name);
  }
  if (config.media?.transport === "sfu") {
    throw new VccClientError(
      "NOT_IMPLEMENTED",
      "SFU media transport is not implemented yet"
    );
  }
}

// src/session.ts
var DEFAULT_ICE = [
  { urls: "stun:stun.l.google.com:19302" }
];
var emptyTopology = (sessionId = "", mode = "1-1") => ({
  sessionId,
  mode,
  peers: [],
  groups: [],
  links: []
});
function createSession(config) {
  validateConfig(config);
  return new SessionImpl(config);
}
var SessionImpl = class {
  config;
  emitter = new Emitter();
  signaling = null;
  _id = null;
  _role = null;
  _mode = null;
  _status = "idle";
  _sessionCode = null;
  _peerId = null;
  topology = emptyTopology();
  mesh = null;
  conflicts = new ConflictBoard();
  remoteTracks = /* @__PURE__ */ new Map();
  recorder = null;
  multiRecorder = null;
  recordMixer = null;
  pending = /* @__PURE__ */ new Map();
  reqSeq = 0;
  msgSeq = 0;
  resumeToken = null;
  healthTimer = null;
  lastHealth = summarizeHealth("ok", []);
  signalingLevel = "ok";
  networkHooksBound = false;
  /** Shared in-flight prepare — concurrent callers must await the same socket. */
  preparePromise = null;
  constructor(config) {
    this.config = config;
  }
  get id() {
    return this._id;
  }
  get role() {
    return this._role;
  }
  get mode() {
    return this._mode;
  }
  get status() {
    return this._status;
  }
  get sessionCode() {
    return this._sessionCode;
  }
  get peerId() {
    return this._peerId;
  }
  on(event, handler) {
    return this.emitter.on(event, handler);
  }
  setStatus(s) {
    this._status = s;
    this.emitter.emit("status", s);
  }
  emitError(err) {
    this.emitter.emit("error", toVccError(err));
  }
  async prepare() {
    if (this.preparePromise) return this.preparePromise;
    if (this.signaling?.isOpen) return;
    if (this._status === "active" && this.signaling) {
      try {
        await this.signaling.connect();
      } catch {
      }
      if (this.signaling?.isOpen) return;
    }
    this.preparePromise = this.runPrepare().finally(() => {
      this.preparePromise = null;
    });
    return this.preparePromise;
  }
  async runPrepare() {
    this.setStatus("preparing");
    if (this.config.licence !== void 0) {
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
              reason === "gave-up" ? "signaling reconnect gave up" : "signaling disconnected \u2014 reconnecting",
              { retryable: reason !== "gave-up" }
            )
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
        }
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
  bindNetworkHooks() {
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
  async recoverAfterNetwork() {
    if (this._status === "closed") return;
    this.hydrateResumeCredentials();
    const canResume = Boolean(this.resumeToken && this._peerId && this._id);
    if (!canResume) return;
    try {
      let sig = this.signaling;
      if (!sig) {
        const wasActive = this._status === "active";
        this.setStatus("idle");
        await this.prepare();
        this.setStatus(wasActive || canResume ? "active" : "idle");
        sig = this.signaling;
        if (!sig) return;
      }
      if (!sig.isOpen) {
        sig.wakeReconnect();
        return;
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
  hydrateResumeCredentials() {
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
  resumeStatePayload() {
    if (!this.resumeToken || !this._peerId || !this._id) return null;
    return JSON.stringify({
      peerId: this._peerId,
      resumeToken: this.resumeToken,
      sessionId: this._id,
      sessionCode: this._sessionCode,
      role: this._role,
      mode: this._mode
    });
  }
  persistResumeState() {
    const payload = this.resumeStatePayload();
    if (!payload) return;
    try {
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.setItem("vcc.session.resume", payload);
      }
    } catch {
    }
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem("vcc.session.resume", payload);
      }
    } catch {
    }
  }
  clearPersistedResumeState() {
    try {
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.removeItem("vcc.session.resume");
      }
    } catch {
    }
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.removeItem("vcc.session.resume");
      }
    } catch {
    }
  }
  parseResumeState(raw) {
    if (!raw) return null;
    try {
      const j = JSON.parse(raw);
      const peerId = String(j.peerId ?? "");
      const resumeToken = String(j.resumeToken ?? "");
      const sessionId = String(j.sessionId ?? "");
      if (!peerId || !resumeToken || !sessionId) return null;
      return {
        peerId,
        resumeToken,
        sessionId,
        sessionCode: j.sessionCode ? String(j.sessionCode) : null,
        role: j.role ?? null,
        mode: j.mode ?? null
      };
    } catch {
      return null;
    }
  }
  loadPersistedResumeState() {
    try {
      if (typeof sessionStorage !== "undefined") {
        const fromSession = this.parseResumeState(
          sessionStorage.getItem("vcc.session.resume")
        );
        if (fromSession) return fromSession;
      }
    } catch {
    }
    try {
      if (typeof localStorage !== "undefined") {
        return this.parseResumeState(localStorage.getItem("vcc.session.resume"));
      }
    } catch {
    }
    return null;
  }
  /**
   * After prepare(), restore an interrupted Controller/View session via
   * session.resume (no session-code re-entry). Returns true if resumed.
   */
  async tryRestoreSession(opts) {
    const saved = this.loadPersistedResumeState();
    if (!saved) return false;
    if (opts?.role && saved.role && saved.role !== opts.role) {
      return false;
    }
    if (opts?.sessionCode && saved.sessionCode && saved.sessionCode.toUpperCase() !== opts.sessionCode.trim().toUpperCase()) {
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
      const code = e instanceof VccClientError ? e.code : e?.code;
      if (code === "SESSION_NOT_FOUND" || code === "TOKEN_INVALID") {
        return false;
      }
      throw e;
    }
  }
  async tryResumeSession() {
    this.hydrateResumeCredentials();
    const peerId = this._peerId;
    const resumeToken = this.resumeToken;
    const sessionId = this._id;
    if (!resumeToken || !peerId || !sessionId || this._status !== "active") {
      return;
    }
    const maxAttempts = 5;
    let lastErr;
    for (let i = 0; i < maxAttempts; i++) {
      try {
        const res = await this.request(
          "session.resume",
          {
            peerId,
            resumeToken,
            sessionId
          }
        );
        if (typeof res.resumeToken === "string") {
          this.resumeToken = res.resumeToken;
        }
        if (typeof res.peerId === "string") {
          this._peerId = res.peerId;
        }
        if (res.topology) {
          this.topology = res.topology;
          this.emitter.emit("topology", this.topology);
          this.ensureMesh()?.syncTopology(this.topology);
        }
        this.persistResumeState();
        return;
      } catch (e) {
        lastErr = e;
        const code = e instanceof VccClientError ? e.code : e?.code;
        if (code === "SESSION_NOT_FOUND" && i < maxAttempts - 1) {
          await new Promise((r) => setTimeout(r, 250 * (i + 1)));
          continue;
        }
        throw e;
      }
    }
    throw lastErr;
  }
  startHealthLoop() {
    if (this.healthTimer) return;
    this.healthTimer = setInterval(() => {
      void this.refreshHealth();
    }, 2e3);
  }
  stopHealthLoop() {
    if (this.healthTimer) {
      clearInterval(this.healthTimer);
      this.healthTimer = null;
    }
  }
  async refreshHealth() {
    const peers = this.mesh ? await this.mesh.collectHealth() : [];
    const health = summarizeHealth(this.signalingLevel, peers);
    this.lastHealth = health;
    this.emitter.emit("health", health);
    return health;
  }
  getHealth() {
    return this.lastHealth;
  }
  async exportDiagnostics() {
    const health = await this.refreshHealth();
    return buildDiagnostics({
      role: this._role,
      mode: this._mode,
      sessionId: this._id,
      signalingUrl: this.config.signaling.url,
      health
    });
  }
  ensureSignal() {
    if (!this.signaling) {
      throw new VccClientError(
        "SIGNALING_DISCONNECT",
        "call prepare() first",
        { retryable: true }
      );
    }
    return this.signaling;
  }
  request(type, body) {
    const reqId = `r${++this.reqSeq}`;
    return new Promise((resolve, reject) => {
      this.pending.set(reqId, {
        resolve,
        reject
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
              retryable: true
            })
          );
        }
      }, 15e3);
    });
  }
  handleSignal(msg) {
    const type = String(msg.type ?? "");
    const reqId = typeof msg.reqId === "string" ? msg.reqId : void 0;
    if (type === "error") {
      const err = new VccClientError(
        msg.code || "INTERNAL",
        String(msg.message ?? "signaling error")
      );
      if (reqId && this.pending.has(reqId)) {
        this.pending.get(reqId).reject(err);
        this.pending.delete(reqId);
      } else {
        this.emitError(err);
      }
      return;
    }
    if (reqId && this.pending.has(reqId)) {
      this.pending.get(reqId).resolve(msg);
      this.pending.delete(reqId);
    }
    switch (type) {
      case "welcome": {
        const wid = String(msg.peerId ?? "");
        if (this._status === "active" && this.resumeToken && this._peerId && wid && wid !== this._peerId) {
          break;
        }
        this._peerId = wid;
        break;
      }
      case "topology":
        this.topology = msg.topology;
        this.emitter.emit("topology", this.topology);
        this.ensureMesh()?.syncTopology(this.topology);
        break;
      case "peer.joined":
        this.emitter.emit("peerJoined", String(msg.peerId));
        break;
      case "peer.left":
        this.emitter.emit("peerLeft", String(msg.peerId), msg.reason);
        break;
      case "signal.relay": {
        const from = String(msg.fromPeerId ?? "");
        const payload = msg.payload;
        if (from && payload?.kind && this.mesh) {
          void this.mesh.handleSignal(from, payload).catch(
            (e) => this.emitError(e)
          );
        }
        break;
      }
      case "data":
        this.emitter.emit("message", {
          v: 1,
          id: String(msg.id ?? ""),
          name: String(msg.name ?? ""),
          type: String(msg.msgType ?? "event"),
          ts: Number(msg.ts ?? Date.now()),
          from: String(msg.from ?? ""),
          to: msg.to ?? "*",
          payload: msg.payload,
          delivery: msg.delivery ?? "reliable"
        });
        break;
      case "pairing.closed": {
        const target = msg.target;
        this.emitter.emit("pairingQr", {
          target,
          payload: {
            v: 1,
            sessionId: this._id ?? "",
            target,
            pairToken: "",
            signalingUrl: this.config.signaling.url,
            mode: this._mode ?? this.config.defaultMode,
            uri: ""
          },
          visible: false
        });
        break;
      }
      case "conflict.claim": {
        const feature = String(msg.feature ?? "");
        const strategy = msg.strategy;
        const winner = String(msg.peerId ?? msg.fromPeerId ?? "");
        if (feature && strategy && winner) {
          this.conflicts.noteRemote(feature, strategy, winner);
          this.emitter.emit("conflict", {
            name: feature,
            strategy,
            winnerPeerId: winner
          });
        }
        break;
      }
      case "conflict.release": {
        const feature = String(msg.feature ?? "");
        const strategy = msg.strategy;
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
  async createAndActivate(opts) {
    const mode = opts?.mode ?? this.config.defaultMode;
    if (!this.config.allowedModes.includes(mode)) {
      throw new VccClientError("MODE_NOT_ALLOWED", `mode not allowed: ${mode}`);
    }
    const res = await this.request("session.create", {
      mode
    });
    this._id = String(res.sessionId);
    this._sessionCode = String(res.sessionCode);
    this._mode = mode;
    this._role = "observer";
    if (typeof res.resumeToken === "string") this.resumeToken = res.resumeToken;
    if (typeof res.peerId === "string") this._peerId = res.peerId;
    this.setStatus("active");
    this.persistResumeState();
    this.topology = {
      sessionId: this._id,
      mode,
      peers: this._peerId ? [{ id: this._peerId, role: "observer", groups: [] }] : [],
      groups: [],
      links: []
    };
    this.emitter.emit("topology", this.topology);
    return { sessionId: this._id, sessionCode: this._sessionCode };
  }
  async listSessions() {
    const res = await this.request(
      "session.list",
      {}
    );
    return Array.isArray(res.sessions) ? res.sessions : [];
  }
  async setMode(mode) {
    if (!this.config.allowedModes.includes(mode)) {
      throw new VccClientError("MODE_NOT_ALLOWED", `mode not allowed: ${mode}`);
    }
    await this.request("session.setMode", {
      sessionId: this._id,
      mode
    });
    this._mode = mode;
  }
  async defineGroup(groupId, memberViewIds) {
    await this.request("group.define", {
      sessionId: this._id,
      groupId,
      memberIds: memberViewIds
    });
  }
  async deactivate() {
    if (!this._id) return;
    const res = await this.request(
      "session.deactivate",
      { sessionId: this._id }
    );
    if (res.topology) {
      this.topology = res.topology;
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
  async joinWithCode(code, role) {
    const res = await this.request("session.join", {
      code: code.trim().toUpperCase(),
      role
    });
    this._id = String(res.sessionId);
    this._role = role;
    this._mode = res.mode;
    this._sessionCode = code.trim().toUpperCase();
    if (typeof res.resumeToken === "string") this.resumeToken = res.resumeToken;
    if (typeof res.peerId === "string") this._peerId = res.peerId;
    if (res.topology) {
      this.topology = res.topology;
      this.emitter.emit("topology", this.topology);
    }
    this.setStatus("active");
    this.persistResumeState();
    this.ensureMesh()?.syncTopology(this.topology);
  }
  async joinWithPairToken(tokenPayload) {
    const res = await this.request("session.join", {
      pairToken: tokenPayload.pairToken,
      role: "controller",
      target: tokenPayload.target
    });
    this._id = String(res.sessionId);
    this._role = "controller";
    this._mode = res.mode ?? tokenPayload.mode;
    if (typeof res.resumeToken === "string") this.resumeToken = res.resumeToken;
    if (typeof res.peerId === "string") this._peerId = res.peerId;
    if (res.topology) {
      this.topology = res.topology;
      this.emitter.emit("topology", this.topology);
    }
    this.setStatus("active");
    this.persistResumeState();
    this.ensureMesh()?.syncTopology(this.topology);
  }
  async pair(tokenPayload) {
    if (this._role !== "controller" || !this._id) {
      throw new VccClientError(
        "POLICY_DENIED",
        "pair() requires an active controller session"
      );
    }
    await this.request("session.pair", {
      sessionId: this._id,
      pairToken: tokenPayload.pairToken,
      target: tokenPayload.target
    });
    this.ensureMesh()?.syncTopology(this.topology);
  }
  async leave() {
    try {
      await this.request("peer.leave", {});
    } catch {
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
  async kick(peerId, reason) {
    denyUnlessKickAllowed(this.config.disconnectPolicy, this._role);
    await this.request("peer.kick", { peerId, reason });
  }
  getTopology() {
    return this.topology;
  }
  getPairingPayload(_target) {
    if (!this._id || !this._mode) {
      throw new VccClientError("SESSION_NOT_FOUND", "no active session");
    }
    throw new VccClientError(
      "NOT_IMPLEMENTED",
      "use showPairingQr() and listen for pairingQr (async mint)"
    );
  }
  showPairingQr(target) {
    void this.request("pairing.mint", {
      sessionId: this._id,
      target
    }).then((res) => {
      const payload = res.payload;
      this.emitter.emit("pairingQr", {
        target,
        payload,
        visible: true
      });
    }).catch((e) => this.emitError(e));
  }
  hidePairingQr(target) {
    this.emitter.emit("pairingQr", {
      target,
      payload: {
        v: 1,
        sessionId: this._id ?? "",
        target,
        pairToken: "",
        signalingUrl: this.config.signaling.url,
        mode: this._mode ?? this.config.defaultMode,
        uri: ""
      },
      visible: false
    });
  }
  async send(msg) {
    const entry = this.config.catalog.find((c) => c.name === msg.name);
    if (!entry) {
      throw new VccClientError(
        "NAME_NOT_IN_CATALOG",
        `unknown message name: ${msg.name}`
      );
    }
    const strategy = this.config.featureConflict?.[msg.name];
    if (strategy && this._peerId) {
      const claim = this.conflicts.tryClaim(msg.name, strategy, this._peerId);
      if (!claim.ok) {
        this.emitter.emit("conflict", {
          name: msg.name,
          strategy,
          winnerPeerId: claim.winnerPeerId
        });
        throw new VccClientError(
          "POLICY_DENIED",
          `feature ${msg.name} locked by ${claim.winnerPeerId} (${strategy})`
        );
      }
      if (strategy === "last-write-wins") {
        this.emitter.emit("conflict", {
          name: msg.name,
          strategy,
          winnerPeerId: this._peerId
        });
      }
      if (strategy === "active-lock") {
        this.broadcastConflict(
          "conflict.claim",
          msg.name,
          strategy,
          this._peerId
        );
      }
    }
    const envelope = {
      v: 1,
      id: `m${++this.msgSeq}_${Date.now()}`,
      name: msg.name,
      type: entry.type,
      ts: Date.now(),
      to: msg.to ?? "*",
      payload: msg.payload ?? null,
      delivery: msg.delivery ?? entry.delivery ?? "reliable"
    };
    const mesh = this.ensureMesh();
    if (mesh) {
      try {
        await mesh.sendJson(msg.to ?? "*", envelope);
        return;
      } catch (e) {
        if (!this.config.signaling.dataRelayFallback) throw e;
      }
    } else if (!this.config.signaling.dataRelayFallback) {
      throw new VccClientError(
        "ICE_FAILED",
        "no PeerMesh (Observer cannot send over DataChannel; use View/Controller or enable dataRelayFallback)"
      );
    }
    await this.request("data.relay", {
      sessionId: this._id,
      name: msg.name,
      type: entry.type,
      payload: msg.payload ?? null,
      to: msg.to ?? "*",
      delivery: msg.delivery ?? entry.delivery ?? "reliable"
    });
  }
  ensureMesh() {
    if (this._role !== "view" && this._role !== "controller") return null;
    if (!this._peerId) return null;
    if (this.mesh) return this.mesh;
    const iceServers = this.config.media?.iceServers !== void 0 ? this.config.media.iceServers : DEFAULT_ICE;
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
            payload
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
              `auto-heal gave up \u2194 ${peerId}`,
              { retryable: false }
            )
          );
        }
        void this.refreshHealth();
      },
      onMessage: (m) => {
        if (m.name === "vcc.media.ended" && m.payload) {
          const publicationId = String(
            m.payload.publicationId ?? ""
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
          const p = m.payload;
          this.conflicts.noteRemote(p.feature, p.strategy, p.peerId);
          this.emitter.emit("conflict", {
            name: p.feature,
            strategy: p.strategy,
            winnerPeerId: p.peerId
          });
          return;
        }
        if (m.name === "vcc.conflict.release" && m.payload) {
          const p = m.payload;
          this.conflicts.release(p.feature, p.peerId, p.strategy);
          return;
        }
        const strategy = this.config.featureConflict?.[m.name];
        if (strategy === "last-write-wins") {
          this.conflicts.noteRemote(m.name, strategy, m.from);
          this.emitter.emit("conflict", {
            name: m.name,
            strategy,
            winnerPeerId: m.from
          });
        } else if (strategy === "active-lock") {
          this.conflicts.noteRemote(m.name, strategy, m.from);
        }
        this.emitter.emit("message", m);
      },
      onTrack: (e) => {
        this.remoteTracks.set(e.publicationId, {
          track: e.track,
          stream: e.stream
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
            retryable: true
          })
        );
      }
    });
    return this.mesh;
  }
  async publishMedia(opts) {
    const mesh = this.ensureMesh();
    if (!mesh) {
      throw new VccClientError(
        "POLICY_DENIED",
        "publishMedia requires View or Controller role with PeerMesh"
      );
    }
    const featureName = opts.kind === "camera" || opts.kind === "screen" ? "camera.live" : opts.label ? `media.${opts.label}` : void 0;
    const strategy = featureName ? this.config.featureConflict?.[featureName] : void 0;
    if (strategy === "media-exclusive" && featureName && this._peerId) {
      const claim = this.conflicts.tryClaim(
        featureName,
        strategy,
        this._peerId
      );
      if (!claim.ok) {
        this.emitter.emit("conflict", {
          name: featureName,
          strategy,
          winnerPeerId: claim.winnerPeerId
        });
        throw new VccClientError(
          "POLICY_DENIED",
          `media-exclusive: ${featureName} held by ${claim.winnerPeerId}`
        );
      }
    }
    let track = opts.track;
    let stream = opts.stream;
    if (!track) {
      const devices = typeof navigator !== "undefined" ? navigator.mediaDevices : void 0;
      if (!devices?.getUserMedia) {
        throw new VccClientError(
          "MEDIA_DENIED",
          "Kamera nem el\xE9rhet\u0151: a b\xF6ng\xE9sz\u0151 csak HTTPS (vagy localhost) alatt engedi. Nyisd a dem\xF3t https://\u2026 c\xEDmen."
        );
      }
      try {
        if (opts.kind === "screen") {
          if (!devices.getDisplayMedia) {
            throw new VccClientError(
              "MEDIA_DENIED",
              "getDisplayMedia nem t\xE1mogatott ebben a b\xF6ng\xE9sz\u0151ben"
            );
          }
          stream = await devices.getDisplayMedia({
            video: true,
            audio: false
          });
        } else if (opts.kind === "microphone") {
          stream = await devices.getUserMedia({ audio: true });
        } else if (opts.kind === "camera") {
          try {
            stream = await devices.getUserMedia({
              video: {
                facingMode: { ideal: "environment" },
                width: { ideal: 1280 },
                height: { ideal: 720 }
              },
              audio: false
            });
          } catch {
            stream = await devices.getUserMedia({
              video: true,
              audio: false
            });
          }
        } else {
          throw new VccClientError(
            "CONFIG_INVALID",
            "custom publishMedia requires track or stream"
          );
        }
        track = stream.getTracks()[0];
      } catch (e) {
        if (e instanceof VccClientError) throw e;
        throw new VccClientError(
          "MEDIA_DENIED",
          e instanceof Error ? e.message : "getUserMedia denied",
          { cause: e }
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
      label: opts.label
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
      }
    };
  }
  broadcastConflict(type, feature, strategy, peerId) {
    try {
      this.ensureSignal().send({
        type,
        feature,
        strategy,
        peerId
      });
    } catch {
    }
  }
  async unpublishMedia(publicationId) {
    const mesh = this.mesh;
    if (!mesh) return;
    await mesh.unpublish(publicationId);
  }
  async startLocalRecording(opts) {
    const rotate = opts?.rotateQuarterTurns ?? 0;
    const windowSeconds = Math.max(opts?.windowSeconds ?? 1800, 60);
    if (opts?.videos?.length && typeof document !== "undefined") {
      if (!this.multiRecorder) {
        this.multiRecorder = new MultiCamRecorder({
          maxWindowSeconds: windowSeconds,
          rotateQuarterTurns: rotate,
          onActiveChange: (active) => this.emitter.emit("recording", { active }),
          onError: (e) => this.emitError(e)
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
        onError: (e) => this.emitError(e)
      });
    }
    if (this.recordMixer) {
      await this.recordMixer.waitForFrame(3e3);
    } else {
      await new Promise((r) => setTimeout(r, 200));
    }
    this.recorder.start(stream, opts);
  }
  async stopLocalRecording() {
    await this.multiRecorder?.stop();
    await this.recorder?.stop();
    this.recordMixer?.stop();
    this.recordMixer = null;
  }
  async openReplay(query) {
    if (this.multiRecorder && this.multiRecorder.laneCount > 0) {
      return this.multiRecorder.openReplay({
        lastSeconds: query.lastSeconds,
        fromTs: query.fromTs,
        toTs: query.toTs,
        trackIds: query.trackIds
      });
    }
    if (!this.recorder) {
      throw new VccClientError("RECORDING_FAILED", "recording was never started");
    }
    return this.recorder.openReplay({
      lastSeconds: query.lastSeconds,
      fromTs: query.fromTs,
      toTs: query.toTs,
      trackIds: query.trackIds
    });
  }
  composeRecordStream(opts) {
    if (opts?.stream && opts.stream.getTracks().length) {
      this.recordMixer?.stop();
      this.recordMixer = null;
      return opts.stream;
    }
    const rotate = opts?.rotateQuarterTurns ?? 0;
    const ids = opts?.trackIds;
    const entries = [...this.remoteTracks.entries()];
    const picked = ids?.length ? entries.filter(([id]) => ids.includes(id)) : entries;
    if (!picked.length) {
      throw new VccClientError(
        "RECORDING_FAILED",
        "no remote tracks to record \u2014 wait for incoming media"
      );
    }
    const tracks = picked.map(([, { track }]) => track);
    if (typeof document !== "undefined") {
      try {
        this.recordMixer?.stop();
        this.recordMixer = new CanvasRecordMixer({
          rotateQuarterTurns: rotate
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
  async destroy() {
    this.setStatus("closing");
    try {
      await this.stopLocalRecording();
    } catch {
    }
    this.multiRecorder = null;
    this.recorder = null;
    this.recordMixer?.stop();
    this.recordMixer = null;
    this.mesh?.close();
    this.mesh = null;
    this.remoteTracks.clear();
    this.stopHealthLoop();
    this.signaling?.close();
    this.signaling = null;
    this.emitter.clear();
    this.pending.clear();
    this.setStatus("closed");
  }
};

// src/pairing.ts
function shouldHideQrAfterPair(mode) {
  return mode === "1-1" || mode === "1-n";
}
function allowsPersistentQr(mode) {
  return mode === "n-1" || mode === "n-n";
}
function parsePairUri(uri) {
  try {
    const u = new URL(uri.replace(/^vcc:/i, "https:"));
    const sessionId = u.searchParams.get("s");
    const targetRaw = u.searchParams.get("target");
    const pairToken = u.searchParams.get("t");
    const signalingUrl = u.searchParams.get("sig");
    const mode = u.searchParams.get("mode");
    if (!sessionId || !targetRaw || !pairToken || !signalingUrl || !mode) {
      return null;
    }
    let target;
    if (targetRaw.startsWith("group:")) {
      target = { type: "group", groupId: targetRaw.slice("group:".length) };
    } else if (targetRaw.startsWith("view:")) {
      target = { type: "view", viewId: targetRaw.slice("view:".length) };
    } else {
      return null;
    }
    return {
      v: 1,
      sessionId,
      target,
      pairToken,
      signalingUrl,
      mode,
      uri
    };
  } catch {
    return null;
  }
}
export {
  BACKPRESSURE_MAX_STEP,
  Backoff,
  ConflictBoard,
  DC_BUFFER_WARN_BYTES,
  VccClientError,
  allowsPersistentQr,
  applyEncoderBackpressure,
  buildDiagnostics,
  canKick,
  createSession,
  encoderTargetsForStep,
  evaluateLicence,
  localBackpressureTrigger,
  nextBackpressureStep,
  parseLicenceFile,
  parsePairUri,
  peerHealthLevel,
  probeOutboundCongestion,
  resolveLicence,
  shouldHideQrAfterPair,
  summarizeHealth,
  toVccError,
  warnLicenceStatus,
  worstLevel
};
