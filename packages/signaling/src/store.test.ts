import assert from "node:assert/strict";
import { test } from "node:test";
import { Store } from "./store.js";

function fakeWs() {
  return { readyState: 1, send() {}, close() {} } as never;
}

test("softDetach + resumePeer keeps session identity", () => {
  const store = new Store();
  const obs = store.addPeer(fakeWs());
  const room = store.createSession("1-1", obs);
  const view = store.addPeer(fakeWs());
  view.role = "view";
  view.sessionId = room.id;
  const token = view.resumeToken;
  const viewId = view.id;

  store.softDetach(viewId);
  assert.equal(store.peers.get(viewId)?.detachedAt != null, true);
  assert.equal(store.peers.get(viewId)?.ws, null);

  const live = store.addPeer(fakeWs());
  const liveId = live.id;
  const result = store.resumePeer(live, viewId, token);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.peer.id, viewId);
  assert.equal(result.peer.sessionId, room.id);
  assert.equal(result.peer.detachedAt, null);
  assert.equal(store.peers.has(liveId), false);
  assert.equal(store.peers.get(viewId)?.ws != null, true);
});

test("resumePeer rejects bad token", () => {
  const store = new Store();
  const obs = store.addPeer(fakeWs());
  const room = store.createSession("1-1", obs);
  const view = store.addPeer(fakeWs());
  view.role = "view";
  view.sessionId = room.id;
  store.softDetach(view.id);
  const live = store.addPeer(fakeWs());
  const result = store.resumePeer(live, view.id, "wrong-token");
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, "TOKEN_INVALID");
});

test("resumePeer force-detaches when old WS still attached (Wi‑Fi race)", () => {
  const store = new Store();
  const obs = store.addPeer(fakeWs());
  const room = store.createSession("1-1", obs);
  const view = store.addPeer(fakeWs());
  view.role = "controller";
  view.sessionId = room.id;
  const token = view.resumeToken;
  const viewId = view.id;
  assert.equal(view.detachedAt, null);

  const live = store.addPeer(fakeWs());
  const result = store.resumePeer(live, viewId, token);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.forcedDetach, true);
  assert.equal(result.peer.id, viewId);
  assert.equal(result.peer.role, "controller");
  assert.equal(result.peer.detachedAt, null);
  assert.equal(store.peers.get(viewId)?.ws != null, true);
});

test("single-use pair token TOKEN_CONSUMED on second use", () => {
  const store = new Store();
  const obs = store.addPeer(fakeWs());
  const room = store.createSession("1-1", obs);
  const token = store.mintPairToken(room, { type: "view", viewId: "v1" });
  const first = store.consumePairToken(room, token);
  assert.equal(first.ok, true);
  if (first.ok) assert.equal(first.closedPairing, true);
  const second = store.consumePairToken(room, token);
  assert.equal(second.ok, false);
  if (!second.ok) assert.equal(second.code, "TOKEN_CONSUMED");
});

test("n-n pair token reusable", () => {
  const store = new Store();
  const obs = store.addPeer(fakeWs());
  const room = store.createSession("n-n", obs);
  const token = store.mintPairToken(room, { type: "group", groupId: "cameras" });
  assert.equal(store.consumePairToken(room, token).ok, true);
  assert.equal(store.consumePairToken(room, token).ok, true);
});

test("topology omits soft-detached peers", () => {
  const store = new Store();
  const obs = store.addPeer(fakeWs());
  const room = store.createSession("1-n", obs);
  const ctrl = store.addPeer(fakeWs());
  ctrl.role = "controller";
  ctrl.sessionId = room.id;
  const before = store.topology(room.id);
  assert.equal(before?.peers.length, 2);
  store.softDetach(ctrl.id);
  const after = store.topology(room.id);
  assert.equal(after?.peers.length, 1);
  assert.equal(after?.peers[0]?.id, obs.id);
});
