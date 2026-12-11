import type { WebSocket } from "ws";
import { peerId, sessionCode, sessionId, token } from "./crypto-util.js";

export type Role = "observer" | "view" | "controller";
export type ConnectionMode = "1-1" | "1-n" | "n-1" | "n-n";

/** Soft-disconnect window for session.resume (Wi‑Fi toggle). */
export const RESUME_GRACE_MS = 20_000;

export interface Peer {
  id: string;
  role: Role;
  ws: WebSocket | null;
  sessionId: string | null;
  label?: string;
  /** Controller joined by session code → auto-link new Views. */
  openMesh?: boolean;
  /** Secret for session.resume — never logged. */
  resumeToken: string;
  /** Set when WS dropped but peer kept for grace resume. */
  detachedAt: number | null;
  /** Last app/protocol pong (or connect) — half-open detection. */
  lastPongAt: number;
}

export interface Link {
  controllerId: string;
  viewId: string;
  state: "pairing" | "connected" | "failed";
}

export type PairTarget = {
  type: string;
  viewId?: string;
  groupId?: string;
};

export interface PairTokenEntry {
  target: PairTarget;
  expiresAt: number;
  consumed: boolean;
  singleUse: boolean;
}

export interface SessionRoom {
  id: string;
  code: string;
  mode: ConnectionMode;
  active: boolean;
  createdAt: number;
  groups: Map<string, string[]>;
  links: Link[];
  pairTokens: Map<string, PairTokenEntry>;
}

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

export function isSingleUseMode(mode: ConnectionMode): boolean {
  return mode === "1-1" || mode === "1-n";
}

export class Store {
  peers = new Map<string, Peer>();
  sessions = new Map<string, SessionRoom>();
  codeIndex = new Map<string, string>();

  addPeer(ws: WebSocket): Peer {
    const p: Peer = {
      id: peerId(),
      role: "observer",
      ws,
      sessionId: null,
      resumeToken: token(),
      detachedAt: null,
      lastPongAt: Date.now(),
    };
    this.peers.set(p.id, p);
    return p;
  }

  /**
   * Keep peer + links during grace; do not broadcast leave yet.
   * Does not close the socket — callers that need to drop a stale live WS
   * should close it after softDetach (see resumePeer force path).
   */
  softDetach(id: string): Peer | null {
    const peer = this.peers.get(id);
    if (!peer) return null;
    peer.ws = null;
    peer.detachedAt = Date.now();
    return peer;
  }

  /**
   * Rebind a fresh WS peer object to a session identity.
   * Mutates `live` in place so the connection closure keeps working.
   *
   * Wi‑Fi race: the phone often opens a new socket + session.resume before
   * the old WS close arrives. If the orphan still looks "attached" but the
   * resumeToken matches, force soft-detach then resume (A2 ≤15 s).
   */
  resumePeer(
    live: Peer,
    orphanId: string,
    resumeToken: string,
    graceMs = RESUME_GRACE_MS,
  ):
    | { ok: true; peer: Peer; forcedDetach: boolean }
    | { ok: false; code: "TOKEN_INVALID" | "SESSION_NOT_FOUND" } {
    const orphan = this.peers.get(orphanId);
    if (!orphan || !orphan.sessionId) {
      return { ok: false, code: "SESSION_NOT_FOUND" };
    }
    if (orphan.resumeToken !== resumeToken) {
      return { ok: false, code: "TOKEN_INVALID" };
    }

    let forcedDetach = false;
    if (orphan.detachedAt == null) {
      // Stale live socket still mapped — detach so resume can claim identity.
      const staleWs = orphan.ws;
      this.softDetach(orphanId);
      forcedDetach = true;
      if (staleWs && staleWs !== live.ws) {
        try {
          staleWs.close(4001, "replaced-by-resume");
        } catch {
          /* ignore */
        }
      }
    }

    if (!orphan.detachedAt) {
      return { ok: false, code: "SESSION_NOT_FOUND" };
    }
    if (Date.now() - orphan.detachedAt > graceMs) {
      return { ok: false, code: "SESSION_NOT_FOUND" };
    }
    const newWs = live.ws;
    if (!newWs) return { ok: false, code: "SESSION_NOT_FOUND" };

    this.peers.delete(live.id);
    this.peers.delete(orphan.id);

    live.id = orphan.id;
    live.role = orphan.role;
    live.sessionId = orphan.sessionId;
    live.openMesh = orphan.openMesh;
    live.label = orphan.label;
    live.resumeToken = orphan.resumeToken;
    live.detachedAt = null;
    live.lastPongAt = Date.now();
    live.ws = newWs;

    this.peers.set(live.id, live);
    return { ok: true, peer: live, forcedDetach };
  }

  removePeer(id: string): void {
    const peer = this.peers.get(id);
    if (!peer) return;
    if (peer.sessionId) {
      const room = this.sessions.get(peer.sessionId);
      if (room) {
        room.links = room.links.filter(
          (l) => l.controllerId !== id && l.viewId !== id,
        );
      }
    }
    this.peers.delete(id);
  }

  createSession(mode: ConnectionMode, observer: Peer): SessionRoom {
    let code = sessionCode();
    while (this.codeIndex.has(code)) code = sessionCode();
    const room: SessionRoom = {
      id: sessionId(),
      code,
      mode,
      active: true,
      createdAt: Date.now(),
      groups: new Map(),
      links: [],
      pairTokens: new Map(),
    };
    this.sessions.set(room.id, room);
    this.codeIndex.set(code, room.id);
    observer.role = "observer";
    observer.sessionId = room.id;
    return room;
  }

  findByCode(code: string): SessionRoom | undefined {
    const id = this.codeIndex.get(code.toUpperCase());
    return id ? this.sessions.get(id) : undefined;
  }

  listActiveSessions(): SessionListItem[] {
    const out: SessionListItem[] = [];
    for (const room of this.sessions.values()) {
      if (!room.active) continue;
      const counts = { observer: 0, view: 0, controller: 0 };
      for (const p of this.peersInSession(room.id)) {
        if (p.role === "observer") counts.observer += 1;
        else if (p.role === "view") counts.view += 1;
        else if (p.role === "controller") counts.controller += 1;
      }
      out.push({
        id: room.id,
        code: room.code,
        mode: room.mode,
        peerCounts: counts,
        createdAt: room.createdAt,
      });
    }
    out.sort((a, b) => b.createdAt - a.createdAt);
    return out;
  }

  peersInSession(sessionId: string): Peer[] {
    return [...this.peers.values()].filter((p) => p.sessionId === sessionId);
  }

  topology(sessionId: string) {
    const room = this.sessions.get(sessionId);
    if (!room) return null;
    // Soft-detached peers stay in the store for session.resume but drop out of
    // the live topology so Observer updates on Wi‑Fi off (heartbeat/close).
    const livePeers = this.peersInSession(sessionId).filter(
      (p) => p.detachedAt == null,
    );
    const liveIds = new Set(livePeers.map((p) => p.id));
    const peers = livePeers.map((p) => ({
      id: p.id,
      role: p.role,
      label: p.label,
      groups: [...room.groups.entries()]
        .filter(([, members]) => members.includes(p.id))
        .map(([gid]) => gid),
    }));
    return {
      sessionId,
      mode: room.mode,
      peers,
      groups: [...room.groups.entries()].map(([id, members]) => ({
        id,
        members: members.filter((m) => liveIds.has(m)),
      })),
      links: room.links.filter(
        (l) => liveIds.has(l.controllerId) && liveIds.has(l.viewId),
      ),
    };
  }

  mintPairToken(room: SessionRoom, target: PairTarget): string {
    const t = token();
    room.pairTokens.set(t, {
      target,
      expiresAt: Date.now() + 15 * 60_000,
      consumed: false,
      singleUse: isSingleUseMode(room.mode),
    });
    return t;
  }

  findPairToken(
    pairToken: string,
  ): { room: SessionRoom; entry: PairTokenEntry } | null {
    for (const room of this.sessions.values()) {
      const entry = room.pairTokens.get(pairToken);
      if (entry) return { room, entry };
    }
    return null;
  }

  /**
   * Consume a pair token according to ConnectionMode.
   * 1-1 / 1-n: single-use → second call TOKEN_CONSUMED
   * n-1 / n-n: reusable until expiry
   */
  consumePairToken(
    room: SessionRoom,
    pairToken: string,
  ):
    | { ok: true; entry: PairTokenEntry; closedPairing: boolean }
    | { ok: false; code: "TOKEN_INVALID" | "TOKEN_CONSUMED" } {
    const entry = room.pairTokens.get(pairToken);
    if (!entry) return { ok: false, code: "TOKEN_INVALID" };
    if (entry.expiresAt < Date.now()) {
      room.pairTokens.delete(pairToken);
      return { ok: false, code: "TOKEN_INVALID" };
    }
    if (entry.singleUse && entry.consumed) {
      return { ok: false, code: "TOKEN_CONSUMED" };
    }
    const closedPairing = entry.singleUse && !entry.consumed;
    entry.consumed = true;
    return { ok: true, entry, closedPairing };
  }
}
