import assert from "node:assert/strict";
import { test } from "node:test";
import { Backoff } from "./backoff.js";
import { peerHealthLevel, summarizeHealth, worstLevel } from "./connection-health.js";

test("Backoff grows then caps", () => {
  const b = new Backoff({ baseMs: 100, maxMs: 500, factor: 2, jitter: 0 });
  const a = b.next();
  const c = b.next();
  const d = b.next();
  const e = b.next();
  assert.equal(a, 100);
  assert.equal(c, 200);
  assert.equal(d, 400);
  assert.equal(e, 500);
  b.reset();
  assert.equal(b.attempts, 0);
  assert.equal(b.next(), 100);
});

test("peerHealthLevel flags failed / black cam", () => {
  assert.equal(
    peerHealthLevel({
      ice: "connected",
      connection: "connected",
      dcState: "open",
      blackCam: false,
      dcBuffered: 0,
    }),
    "ok",
  );
  assert.equal(
    peerHealthLevel({
      ice: "failed",
      connection: "failed",
      dcState: "closed",
      blackCam: false,
      dcBuffered: 0,
    }),
    "bad",
  );
  assert.equal(
    peerHealthLevel({
      ice: "connected",
      connection: "connected",
      dcState: "open",
      blackCam: true,
      dcBuffered: 0,
    }),
    "warn",
  );
});

test("summarizeHealth takes worst peer", () => {
  const h = summarizeHealth("ok", [
    {
      peerId: "p1",
      ice: "connected",
      connection: "connected",
      dcState: "open",
      dcBuffered: 0,
      framesDelta: 10,
      blackCam: false,
      outboundCongested: false,
      backpressureStep: 0,
      lastRttMs: 20,
      level: "ok",
    },
    {
      peerId: "p2",
      ice: "failed",
      connection: "failed",
      dcState: "closed",
      dcBuffered: 0,
      framesDelta: null,
      blackCam: true,
      outboundCongested: false,
      backpressureStep: 0,
      lastRttMs: null,
      level: "bad",
    },
  ]);
  assert.equal(h.level, "bad");
  assert.equal(worstLevel("ok", "warn"), "warn");
});
