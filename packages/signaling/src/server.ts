import { createServer as createHttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { existsSync, readFileSync } from "node:fs";
import { WebSocketServer, type WebSocket } from "ws";
import { summarizeMsg } from "./log.js";
import { RateLimiter } from "./rate-limit.js";
import {
  RESUME_GRACE_MS,
  Store,
  type ConnectionMode,
  type Peer,
  type Role,
} from "./store.js";

const PORT = Number(process.env.VCC_SIGNALING_PORT ?? 8787);
const HOST = process.env.VCC_SIGNALING_HOST ?? "127.0.0.1";
const TLS_CERT = process.env.VCC_TLS_CERT ?? "";
const TLS_KEY = process.env.VCC_TLS_KEY ?? "";
const useTls =
  Boolean(TLS_CERT && TLS_KEY && existsSync(TLS_CERT) && existsSync(TLS_KEY));
/** Advertised WS URL in pair payloads (must be reachable by clients). */
const PUBLIC_WS =
  process.env.VCC_PUBLIC_WS_URL ??
  (HOST === "0.0.0.0" || HOST === "::"
    ? `${useTls ? "wss" : "ws"}://127.0.0.1:${PORT}`
    : `${useTls ? "wss" : "ws"}://${HOST}:${PORT}`);
const VCC_ENV = process.env.VCC_ENV ?? "development";
/** A2 Wi‑Fi gate: log soft-detach / resume / timeout with ISO timestamps. */
const SIG_VERBOSE =
  process.env.VCC_SIG_VERBOSE === "1" ||
  process.env.VCC_SIG_VERBOSE === "true" ||
  VCC_ENV !== "production";
/** Comma-separated; empty = allow all (local demó only). */
const ALLOWED_ORIGINS = (process.env.VCC_ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

function sigEvent(event: string, detail: Record<string, string | number> = {}): void {
  if (!SIG_VERBOSE) return;
  const parts = Object.entries(detail).map(([k, v]) => `${k}=${v}`);
  console.log(
    `[sig] ${new Date().toISOString()} event=${event}${parts.length ? ` ${parts.join(" ")}` : ""}`,
  );
}

const isLocalHost =
  HOST === "127.0.0.1" || HOST === "localhost" || HOST === "::1";
if (VCC_ENV === "production" && ALLOWED_ORIGINS.length === 0) {
  console.error(
    "[security] VCC_ENV=production requires VCC_ALLOWED_ORIGINS — refusing to start",
  );
  process.exit(1);
}
if (!isLocalHost && ALLOWED_ORIGINS.length === 0) {
  console.error(
    "[security] non-local bind requires VCC_ALLOWED_ORIGINS — refusing to start",
  );
  process.exit(1);
}

const store = new Store();
/** Per-peer message rate (ICE bursts allowed via higher ceiling). */
const rateLimit = new RateLimiter(120, 10_000);
const MAX_FRAME = 256_000;
/** Soft cap per session (Autopilot stability). 0 = unlimited. */
const MAX_PEERS = Number(process.env.VCC_MAX_PEERS ?? 0);
/** App-level WS heartbeat — detect half-open sockets after phone Wi‑Fi drop. */
const WS_PING_MS = Number(process.env.VCC_WS_PING_MS ?? 5_000);
const WS_PONG_TIMEOUT_MS = Number(process.env.VCC_WS_PONG_TIMEOUT_MS ?? 10_000);

function send(ws: WebSocket | null | undefined, msg: Record<string, unknown>): void {
  if (!ws || ws.readyState !== ws.OPEN) return;
  ws.send(JSON.stringify(msg));
}

function broadcastTopology(sessionId: string): void {
  const topology = store.topology(sessionId);
  if (!topology) return;
  for (const p of store.peersInSession(sessionId)) {
    send(p.ws, { type: "topology", topology });
  }
}

function broadcastPairingClosed(
  sessionId: string,
  target: { type: string; viewId?: string; groupId?: string },
): void {
  for (const p of store.peersInSession(sessionId)) {
    send(p.ws, {
      type: "pairing.closed",
      target,
      reason: "consumed",
    });
  }
}

/** Grace timers for soft-detached peers awaiting session.resume. */
const detachTimers = new Map<string, ReturnType<typeof setTimeout>>();

function clearDetachTimer(id: string): void {
  const t = detachTimers.get(id);
  if (t) clearTimeout(t);
  detachTimers.delete(id);
}

function armDetachTimer(id: string, role: string): void {
  clearDetachTimer(id);
  detachTimers.set(
    id,
    setTimeout(() => {
      sigEvent("resume-timeout", { peer: id.slice(0, 8), role });
      hardRemovePeer(id, "resume-timeout");
    }, RESUME_GRACE_MS),
  );
}

/**
 * Soft-detach a live session peer (WS close or heartbeat miss).
 * Broadcasts topology without the peer so Observer updates immediately;
 * peer identity remains for session.resume during grace.
 */
function softDetachConnectedPeer(
  peer: Peer,
  reason: "disconnect" | "heartbeat-timeout",
): void {
  if (!peer.sessionId || peer.detachedAt != null) return;
  const id = peer.id;
  const role = peer.role ?? "?";
  const sid = peer.sessionId;
  const sock = peer.ws;
  store.softDetach(id);
  sigEvent("ws.disconnect", {
    peer: id.slice(0, 8),
    role,
    action: "soft-detach",
    graceMs: RESUME_GRACE_MS,
    reason,
  });
  armDetachTimer(id, role);
  if (role === "observer") {
    pauseDetachTimersForSession(sid, id, "observer-soft-detach");
  }
  broadcastTopology(sid);
  if (reason === "heartbeat-timeout" && sock) {
    try {
      sock.close(4002, "heartbeat-timeout");
    } catch {
      /* ignore */
    }
  }
}

/**
 * Observer page refresh soft-detaches briefly. Controllers already mid-grace
 * must not be hard-removed in that window (topology flash then empty).
 * Pause their timers while Observer is detached; re-arm on Observer resume.
 */
function pauseDetachTimersForSession(
  sessionId: string,
  exceptPeerId: string,
  reason: string,
): void {
  for (const p of store.peersInSession(sessionId)) {
    if (p.id === exceptPeerId) continue;
    if (p.detachedAt == null) continue;
    if (!detachTimers.has(p.id)) continue;
    clearDetachTimer(p.id);
    sigEvent("resume-grace-pause", {
      peer: p.id.slice(0, 8),
      role: p.role ?? "?",
      reason,
    });
  }
}

/** Fresh grace for every soft-detached peer still in the session. */
function bumpSessionResumeGrace(sessionId: string, reason: string): void {
  for (const p of store.peersInSession(sessionId)) {
    if (p.detachedAt == null) continue;
    p.detachedAt = Date.now();
    armDetachTimer(p.id, p.role ?? "?");
    sigEvent("resume-grace-extend", {
      peer: p.id.slice(0, 8),
      role: p.role ?? "?",
      reason,
      graceMs: RESUME_GRACE_MS,
    });
  }
}

function hardRemovePeer(peerId: string, reason = "disconnect"): void {
  clearDetachTimer(peerId);
  const peer = store.peers.get(peerId);
  if (!peer) return;
  const sid = peer.sessionId;
  const role = peer.role ?? "?";
  sigEvent("peer.hard-remove", {
    peer: peerId.slice(0, 8),
    role,
    reason,
  });
  store.removePeer(peerId);
  rateLimit.clear(peerId);
  if (sid) {
    for (const p of store.peersInSession(sid)) {
      send(p.ws, { type: "peer.left", peerId, reason });
    }
    broadcastTopology(sid);
    // Observer never resumed — resume pruning of remaining soft-detached peers.
    if (role === "observer") {
      for (const p of store.peersInSession(sid)) {
        if (p.detachedAt == null) continue;
        if (detachTimers.has(p.id)) continue;
        armDetachTimer(p.id, p.role ?? "?");
        sigEvent("resume-grace-extend", {
          peer: p.id.slice(0, 8),
          role: p.role ?? "?",
          reason: "observer-hard-remove",
          graceMs: RESUME_GRACE_MS,
        });
      }
    }
  }
}

function reply(
  ws: WebSocket,
  reqId: unknown,
  msg: Record<string, unknown>,
): void {
  send(ws, reqId ? { ...msg, reqId } : msg);
}

function fail(
  ws: WebSocket,
  reqId: unknown,
  code: string,
  message: string,
): void {
  reply(ws, reqId, { type: "error", code, message });
}

function originOk(origin: string | undefined): boolean {
  if (ALLOWED_ORIGINS.length === 0) return true; // local demó
  // Native WS clients (tests, local tools) often omit Origin — allow only on loopback bind.
  if (!origin) return isLocalHost;
  return ALLOWED_ORIGINS.includes(origin);
}

function isLoopbackAddr(addr: string | undefined): boolean {
  if (!addr) return false;
  return (
    addr === "127.0.0.1" ||
    addr === "::1" ||
    addr === ":ffff:127.0.0.1" ||
    addr.endsWith("127.0.0.1")
  );
}

function readJsonBody(
  req: import("node:http").IncomingMessage,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let n = 0;
    req.on("data", (c: Buffer) => {
      n += c.length;
      if (n > 64_000) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8") || "{}";
        resolve(JSON.parse(raw) as Record<string, unknown>);
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
}

function json(
  res: import("node:http").ServerResponse,
  status: number,
  body: unknown,
): void {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(body));
}

/** Localhost-only admin + health. Never expose on 0.0.0.0 without Autopilot proxy gate. */
const requestHandler = (
  req: import("node:http").IncomingMessage,
  res: import("node:http").ServerResponse,
): void => {
  const url = req.url ?? "/";
  const path = url.split("?")[0] ?? "/";

  if (path === "/" || path === "/health") {
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    res.end("VCC signaling OK\n");
    return;
  }

  // Autopilot / ops admin — loopback only (security)
  if (path.startsWith("/vcc/admin/")) {
    if (!isLoopbackAddr(req.socket.remoteAddress)) {
      json(res, 403, { error: "admin only on loopback" });
      return;
    }

    if (path === "/vcc/admin/peers" && req.method === "GET") {
      const sessions = [];
      for (const room of store.sessions.values()) {
        if (!room.active) continue;
        sessions.push({
          id: room.id,
          code: room.code,
          mode: room.mode,
          peers: store.peersInSession(room.id).map((p) => ({
            id: p.id,
            role: p.role,
            label: p.label ?? null,
          })),
        });
      }
      json(res, 200, { sessions, maxPeers: MAX_PEERS || null });
      return;
    }

    if (path === "/vcc/admin/kick" && req.method === "POST") {
      void readJsonBody(req)
        .then((body) => {
          const peerId = String(body.peerId ?? "");
          const target = store.peers.get(peerId);
          if (!target || !target.sessionId) {
            json(res, 404, { error: "peer not found" });
            return;
          }
          const tid = target.id;
          const sock = target.ws;
          send(sock, {
            type: "peer.left",
            peerId: tid,
            reason: "kicked-admin",
          });
          hardRemovePeer(tid, "kicked-admin");
          try {
            sock?.close(4000, "kicked-admin");
          } catch {
            /* ignore */
          }
          json(res, 200, { ok: true, peerId });
        })
        .catch(() => json(res, 400, { error: "bad json" }));
      return;
    }

    json(res, 404, { error: "unknown admin route" });
    return;
  }

  res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
  res.end("not found\n");
};

const httpServer = useTls
  ? createHttpsServer(
      {
        cert: readFileSync(TLS_CERT),
        key: readFileSync(TLS_KEY),
      },
      requestHandler,
    )
  : createHttpServer(requestHandler);

const wss = new WebSocketServer({ server: httpServer });

wss.on("connection", (ws, req) => {
  const origin = req.headers.origin;
  if (!originOk(typeof origin === "string" ? origin : undefined)) {
    ws.close(1008, "origin denied");
    return;
  }

  const peer = store.addPeer(ws);
  send(ws, { type: "welcome", peerId: peer.id, protocol: 1 });

  // Protocol-level pong (browsers auto-reply to ws.ping).
  ws.on("pong", () => {
    peer.lastPongAt = Date.now();
  });

  ws.on("message", (raw) => {
    const bytes = Buffer.byteLength(raw as Buffer | string);
    if (bytes > MAX_FRAME) {
      ws.close(1009, "frame too large");
      return;
    }
    if (!rateLimit.allow(peer.id)) {
      fail(ws, undefined, "POLICY_DENIED", "rate limit exceeded");
      ws.close(1008, "rate limit");
      return;
    }
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(String(raw)) as Record<string, unknown>;
    } catch {
      return;
    }
    // App-level heartbeat reply — keep half-open detection quiet in logs.
    if (msg.type === "pong") {
      peer.lastPongAt = Date.now();
      return;
    }
    if (msg.type === "ping") {
      peer.lastPongAt = Date.now();
      send(ws, { type: "pong", t: msg.t });
      return;
    }
    if (SIG_VERBOSE) {
      console.log(
        `[sig] ${new Date().toISOString()} peer=${peer.id.slice(0, 8)} ${summarizeMsg(msg)}`,
      );
    } else if (msg.type === "session.join" || msg.type === "pairing.mint") {
      console.log(`[sig] ${peer.id.slice(0, 8)} ${summarizeMsg(msg)}`);
    }
    void handle(peer, ws, msg);
  });

  ws.on("close", () => {
    // Kick / leave / resume may have already removed or rebound this peer.
    if (!store.peers.has(peer.id) || store.peers.get(peer.id) !== peer) {
      rateLimit.clear(peer.id);
      return;
    }
    rateLimit.clear(peer.id);
    // Already soft-detached (or force-detached for resume race) — keep grace.
    if (peer.sessionId && peer.detachedAt != null) {
      return;
    }
    // Soft-detach when in a session so client can session.resume (A2).
    if (peer.sessionId && peer.detachedAt == null) {
      softDetachConnectedPeer(peer, "disconnect");
      return;
    }
    hardRemovePeer(peer.id);
  });
});

/** Detect half-open TCP after phone Wi‑Fi drop (no WS close until timeout). */
setInterval(() => {
  if (!(WS_PING_MS > 0 && WS_PONG_TIMEOUT_MS > 0)) return;
  const now = Date.now();
  for (const p of store.peers.values()) {
    if (p.detachedAt != null || !p.ws) continue;
    if (p.ws.readyState !== p.ws.OPEN) continue;
    if (now - p.lastPongAt > WS_PONG_TIMEOUT_MS) {
      softDetachConnectedPeer(p, "heartbeat-timeout");
      continue;
    }
    try {
      send(p.ws, { type: "ping", t: now });
      p.ws.ping();
    } catch {
      softDetachConnectedPeer(p, "heartbeat-timeout");
    }
  }
}, Math.max(1_000, WS_PING_MS));

async function handle(
  peer: Peer,
  ws: WebSocket,
  msg: Record<string, unknown>,
): Promise<void> {
  const type = String(msg.type ?? "");
  const reqId = msg.reqId;

  switch (type) {
    case "hello":
      return;

    case "session.resume": {
      const orphanId = String(msg.peerId ?? "");
      const resumeToken = String(msg.resumeToken ?? "");
      const result = store.resumePeer(peer, orphanId, resumeToken);
      if (!result.ok) {
        sigEvent("ws.reconnect", {
          peer: orphanId.slice(0, 8) || "?",
          action: "session.resume",
          ok: 0,
          code: result.code,
        });
        return fail(
          ws,
          reqId,
          result.code,
          result.code === "TOKEN_INVALID"
            ? "invalid resume token"
            : "resume expired or unknown peer",
        );
      }
      if (result.forcedDetach) {
        sigEvent("ws.disconnect", {
          peer: result.peer.id.slice(0, 8),
          role: result.peer.role ?? "?",
          action: "soft-detach-forced",
          reason: "resume-before-close",
        });
      }
      clearDetachTimer(result.peer.id);
      rateLimit.clear(orphanId);
      sigEvent("ws.reconnect", {
        peer: result.peer.id.slice(0, 8),
        role: result.peer.role ?? "?",
        action: "session.resume",
        ok: 1,
      });
      reply(ws, reqId, {
        type: "session.resumed",
        peerId: result.peer.id,
        sessionId: result.peer.sessionId,
        role: result.peer.role,
        mode: result.peer.sessionId
          ? store.sessions.get(result.peer.sessionId)?.mode
          : undefined,
        resumeToken: result.peer.resumeToken,
        topology: result.peer.sessionId
          ? store.topology(result.peer.sessionId)
          : null,
      });
      // Re-announce identity after reconnect (same peerId).
      send(ws, { type: "welcome", peerId: result.peer.id, protocol: 1 });
      if (result.peer.sessionId) {
        if (result.peer.role === "observer") {
          bumpSessionResumeGrace(result.peer.sessionId, "observer-resume");
        }
        broadcastTopology(result.peer.sessionId);
      }
      return;
    }

    case "session.create": {
      const mode = String(msg.mode ?? "1-1") as ConnectionMode;
      const room = store.createSession(mode, peer);
      reply(ws, reqId, {
        type: "session.created",
        sessionId: room.id,
        sessionCode: room.code,
        mode: room.mode,
        resumeToken: peer.resumeToken,
        peerId: peer.id,
      });
      broadcastTopology(room.id);
      return;
    }

    case "session.list": {
      // Demo UX only — not a public directory (docs/security.md).
      const allowList =
        process.env.VCC_ALLOW_SESSION_LIST === "1" ||
        process.env.VCC_ALLOW_SESSION_LIST === "true" ||
        (VCC_ENV !== "production" && isLocalHost);
      if (!allowList) {
        return fail(
          ws,
          reqId,
          "POLICY_DENIED",
          "session list disabled (set VCC_ALLOW_SESSION_LIST=1 for demos)",
        );
      }
      reply(ws, reqId, {
        type: "session.listed",
        sessions: store.listActiveSessions(),
      });
      return;
    }

    case "session.setMode": {
      const room = store.sessions.get(String(msg.sessionId));
      if (!room || peer.sessionId !== room.id || peer.role !== "observer") {
        return fail(ws, reqId, "POLICY_DENIED", "only observer can set mode");
      }
      room.mode = String(msg.mode) as ConnectionMode;
      reply(ws, reqId, { type: "session.modeSet", mode: room.mode });
      broadcastTopology(room.id);
      return;
    }

    case "group.define": {
      const room = store.sessions.get(String(msg.sessionId));
      if (!room || peer.role !== "observer") {
        return fail(ws, reqId, "POLICY_DENIED", "only observer can define groups");
      }
      const groupId = String(msg.groupId);
      const memberIds = (msg.memberIds as string[]) ?? [];
      room.groups.set(groupId, memberIds);
      reply(ws, reqId, { type: "group.defined", groupId });
      broadcastTopology(room.id);
      return;
    }

    case "session.deactivate": {
      const room = store.sessions.get(String(msg.sessionId));
      if (!room || peer.role !== "observer" || peer.sessionId !== room.id) {
        return fail(ws, reqId, "POLICY_DENIED", "only observer can deactivate");
      }
      // Wipe room: kick every other peer, clear links/groups/tokens, drop code.
      const others = store
        .peersInSession(room.id)
        .filter((p) => p.id !== peer.id);
      for (const p of others) {
        const sock = p.ws;
        send(sock, {
          type: "peer.left",
          peerId: p.id,
          reason: "session-reset",
        });
        hardRemovePeer(p.id, "session-reset");
        try {
          sock?.close(4000, "session-reset");
        } catch {
          /* ignore */
        }
      }
      room.links = [];
      room.groups.clear();
      room.pairTokens.clear();
      room.active = false;
      store.codeIndex.delete(room.code);
      peer.sessionId = null;
      peer.role = "observer";
      peer.detachedAt = null;
      clearDetachTimer(peer.id);
      reply(ws, reqId, {
        type: "session.deactivated",
        topology: {
          sessionId: "",
          mode: room.mode,
          peers: [],
          groups: [],
          links: [],
        },
      });
      return;
    }

    case "session.join": {
      let room = msg.code
        ? store.findByCode(String(msg.code))
        : undefined;
      let target = msg.target as
        | { type: string; viewId?: string; groupId?: string }
        | undefined;
      let closedPairing = false;

      if (msg.pairToken) {
        const found = store.findPairToken(String(msg.pairToken));
        if (!found) {
          return fail(ws, reqId, "TOKEN_INVALID", "unknown pair token");
        }
        const consumed = store.consumePairToken(
          found.room,
          String(msg.pairToken),
        );
        if (!consumed.ok) {
          return fail(
            ws,
            reqId,
            consumed.code,
            consumed.code === "TOKEN_CONSUMED"
              ? "pair token already used"
              : "invalid pair token",
          );
        }
        room = found.room;
        target = consumed.entry.target;
        closedPairing = consumed.closedPairing;
      }

      if (!room || !room.active) {
        return fail(ws, reqId, "SESSION_NOT_FOUND", "session not found");
      }

      const role = String(msg.role ?? "view") as Role;
      if (role !== "view" && role !== "controller") {
        return fail(ws, reqId, "CONFIG_INVALID", "invalid role");
      }

      if (MAX_PEERS > 0) {
        const n = store.peersInSession(room.id).filter((p) => p.id !== peer.id)
          .length;
        if (n >= MAX_PEERS) {
          return fail(
            ws,
            reqId,
            "POLICY_DENIED",
            `session peer limit (${MAX_PEERS}) — refuse join for stability`,
          );
        }
      }

      peer.role = role;
      peer.sessionId = room.id;

      // Reload/join while a soft-detached same-role peer is still in grace:
      // drop the ghost so Observer topology shows the live peer immediately
      // (instead of waiting for resume-timeout hard-remove).
      for (const stale of store.peersInSession(room.id)) {
        if (
          stale.id === peer.id ||
          stale.role !== role ||
          stale.detachedAt == null
        ) {
          continue;
        }
        clearDetachTimer(stale.id);
        store.removePeer(stale.id);
        rateLimit.clear(stale.id);
        sigEvent("peer.hard-remove", {
          peer: stale.id.slice(0, 8),
          role: role,
          reason: "replaced-by-join",
        });
      }

      if (role === "controller" && target) {
        peer.openMesh = false;
        linkController(room, peer, target);
      } else if (role === "controller" && !msg.pairToken) {
        // Code-join convenience: link to every current View; stay open for late Views.
        peer.openMesh = true;
        const views = store
          .peersInSession(room.id)
          .filter((p) => p.role === "view" && p.id !== peer.id);
        for (const v of views) {
          linkController(room, peer, { type: "view", viewId: v.id });
        }
      } else if (role === "view") {
        for (const c of store.peersInSession(room.id)) {
          if (c.role === "controller" && c.openMesh) {
            linkController(room, c, { type: "view", viewId: peer.id });
          }
        }
      }

      for (const p of store.peersInSession(room.id)) {
        if (p.id !== peer.id) {
          send(p.ws, { type: "peer.joined", peerId: peer.id, role });
        }
      }

      reply(ws, reqId, {
        type: "session.joined",
        sessionId: room.id,
        role,
        mode: room.mode,
        resumeToken: peer.resumeToken,
        peerId: peer.id,
        topology: store.topology(room.id),
      });
      broadcastTopology(room.id);
      if (closedPairing && target) {
        broadcastPairingClosed(room.id, target);
      }
      return;
    }

    case "session.pair": {
      const room = store.sessions.get(String(msg.sessionId));
      if (!room || peer.role !== "controller") {
        return fail(ws, reqId, "POLICY_DENIED", "controller pair only");
      }
      const consumed = store.consumePairToken(room, String(msg.pairToken));
      if (!consumed.ok) {
        return fail(
          ws,
          reqId,
          consumed.code,
          consumed.code === "TOKEN_CONSUMED"
            ? "pair token already used"
            : "invalid pair token",
        );
      }
      linkController(room, peer, consumed.entry.target);
      reply(ws, reqId, { type: "session.paired" });
      broadcastTopology(room.id);
      if (consumed.closedPairing) {
        broadcastPairingClosed(room.id, consumed.entry.target);
      }
      return;
    }

    case "pairing.mint": {
      const room = store.sessions.get(String(msg.sessionId));
      if (!room) {
        return fail(ws, reqId, "SESSION_NOT_FOUND", "no session");
      }
      if (peer.role !== "observer" && peer.role !== "view") {
        return fail(ws, reqId, "POLICY_DENIED", "cannot mint pairing");
      }
      const target = msg.target as {
        type: string;
        viewId?: string;
        groupId?: string;
      };
      const pairToken = store.mintPairToken(room, target);
      const signalingUrl = PUBLIC_WS;
      const targetKey =
        target.type === "group"
          ? `group:${target.groupId}`
          : `view:${target.viewId ?? peer.id}`;
      const uri = `vcc://pair?s=${encodeURIComponent(room.id)}&target=${encodeURIComponent(targetKey)}&t=${encodeURIComponent(pairToken)}&sig=${encodeURIComponent(signalingUrl)}&mode=${room.mode}`;
      const payload = {
        v: 1 as const,
        sessionId: room.id,
        target:
          target.type === "group"
            ? { type: "group" as const, groupId: String(target.groupId) }
            : {
                type: "view" as const,
                viewId: String(target.viewId ?? peer.id),
              },
        pairToken,
        signalingUrl,
        mode: room.mode,
        uri,
      };
      reply(ws, reqId, { type: "pairing.token", payload });
      return;
    }

    case "data.relay": {
      // Temporary bootstrap until DataChannel — relay JSON to targets in session.
      const room = store.sessions.get(String(msg.sessionId));
      if (!room || peer.sessionId !== room.id) {
        return fail(ws, reqId, "SESSION_NOT_FOUND", "not in session");
      }
      const envelope = {
        type: "data",
        v: 1,
        id: `m_${Date.now()}`,
        name: msg.name,
        msgType: msg.type,
        ts: Date.now(),
        from: peer.id,
        to: msg.to,
        payload: msg.payload,
        delivery: msg.delivery ?? "reliable",
      };
      const to = msg.to;
      for (const p of store.peersInSession(room.id)) {
        if (p.id === peer.id) continue;
        if (to === "*" || to == null) {
          send(p.ws, envelope);
          continue;
        }
        if (typeof to === "string" && to === p.id) send(p.ws, envelope);
        if (Array.isArray(to) && to.includes(p.id)) send(p.ws, envelope);
      }
      reply(ws, reqId, { type: "data.sent" });
      return;
    }

    case "peer.leave": {
      const sid = peer.sessionId;
      const leavingId = peer.id;
      peer.sessionId = null;
      peer.detachedAt = null;
      clearDetachTimer(leavingId);
      reply(ws, reqId, { type: "peer.left.self" });
      store.removePeer(leavingId);
      if (sid) {
        for (const p of store.peersInSession(sid)) {
          send(p.ws, { type: "peer.left", peerId: leavingId });
        }
        broadcastTopology(sid);
      }
      return;
    }

    case "peer.kick": {
      if (peer.role !== "observer" && peer.role !== "view") {
        return fail(ws, reqId, "POLICY_DENIED", "cannot kick");
      }
      const target = store.peers.get(String(msg.peerId));
      if (!target || target.sessionId !== peer.sessionId) {
        return fail(ws, reqId, "SESSION_NOT_FOUND", "peer not in session");
      }
      const tid = target.id;
      const sock = target.ws;
      send(sock, {
        type: "peer.left",
        peerId: tid,
        reason: msg.reason ?? "kicked",
      });
      hardRemovePeer(tid, String(msg.reason ?? "kicked"));
      try {
        sock?.close(4000, "kicked");
      } catch {
        /* ignore */
      }
      reply(ws, reqId, { type: "peer.kicked", peerId: tid });
      return;
    }

    case "signal.relay": {
      const dest = store.peers.get(String(msg.toPeerId));
      if (!dest) {
        return fail(ws, reqId, "SESSION_NOT_FOUND", "peer missing");
      }
      if (!peer.sessionId || dest.sessionId !== peer.sessionId) {
        return fail(
          ws,
          reqId,
          "POLICY_DENIED",
          "signal.relay only within same session",
        );
      }
      send(dest.ws, {
        type: "signal.relay",
        fromPeerId: peer.id,
        payload: msg.payload,
      });
      reply(ws, reqId, { type: "signal.relayed" });
      return;
    }

    case "conflict.claim":
    case "conflict.release": {
      const sid = peer.sessionId;
      if (!sid) {
        return fail(ws, reqId, "SESSION_NOT_FOUND", "not in session");
      }
      for (const p of store.peersInSession(sid)) {
        if (p.id === peer.id) continue;
        send(p.ws, {
          type: msg.type,
          fromPeerId: peer.id,
          feature: msg.feature,
          strategy: msg.strategy,
          peerId: msg.peerId ?? peer.id,
        });
      }
      reply(ws, reqId, { type: `${String(msg.type)}.ok` });
      return;
    }

    default:
      fail(ws, reqId, "CONFIG_INVALID", `unknown type: ${type}`);
  }
}

function linkController(
  room: ReturnType<Store["createSession"]>,
  controller: Peer,
  target: { type: string; viewId?: string; groupId?: string },
): void {
  const viewIds: string[] = [];
  if (target.type === "view" && target.viewId) {
    viewIds.push(target.viewId);
  } else if (target.type === "group" && target.groupId) {
    viewIds.push(...(room.groups.get(target.groupId) ?? []));
  }
  for (const viewId of viewIds) {
    if (
      !room.links.some(
        (l) => l.controllerId === controller.id && l.viewId === viewId,
      )
    ) {
      room.links.push({
        controllerId: controller.id,
        viewId,
        state: "connected",
      });
    }
  }
}

httpServer.listen(PORT, HOST, () => {
  const scheme = useTls ? "wss" : "ws";
  console.log(`VCC signaling listening on ${scheme}://${HOST}:${PORT}`);
  console.log(`Public pair URL base: ${PUBLIC_WS}`);
  if (SIG_VERBOSE) {
    console.log(
      `[sig] ${new Date().toISOString()} event=verbose-on env=${VCC_ENV} a2-disconnect-reconnect=1 ws-pingMs=${WS_PING_MS} ws-pongTimeoutMs=${WS_PONG_TIMEOUT_MS}`,
    );
  }
  if (ALLOWED_ORIGINS.length === 0) {
    console.warn(
      "[security] VCC_ALLOWED_ORIGINS empty — all origins allowed (local demó only)",
    );
  }
});
