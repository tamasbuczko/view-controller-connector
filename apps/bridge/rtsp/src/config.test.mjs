import assert from "node:assert/strict";
import { test } from "node:test";
import { loadBridgeConfig, maskRtspUrl } from "./config.mjs";

test("maskRtspUrl hides userinfo", () => {
  assert.equal(
    maskRtspUrl("rtsp://user:secret@192.168.1.5/stream"),
    "rtsp://***@192.168.1.5/stream",
  );
});

test("loadBridgeConfig fails closed without credentials", () => {
  const r = loadBridgeConfig({
    RTSP_URL: "rtsp://192.168.1.5/s",
    VCC_SIGNALING_URL: "wss://127.0.0.1:8443",
  });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /SESSION_CODE|PAIR_TOKEN/.test(e)));
});

test("loadBridgeConfig rejects non-loopback ws://", () => {
  const r = loadBridgeConfig({
    RTSP_URL: "rtsp://192.168.1.5/s",
    VCC_SESSION_CODE: "ABC123",
    VCC_SIGNALING_URL: "ws://192.168.1.10:8787",
  });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /loopback|wss/.test(e)));
});

test("loadBridgeConfig accepts wss + session code", () => {
  const r = loadBridgeConfig({
    RTSP_URL: "rtsp://192.168.1.5/s",
    VCC_SESSION_CODE: "abc123",
    VCC_SIGNALING_URL: "wss://192.168.1.118:8443",
    BRIDGE_OPEN_BROWSER: "0",
  });
  assert.equal(r.ok, true);
  assert.equal(r.SESSION_CODE, "ABC123");
  assert.equal(r.bindHost, "127.0.0.1");
  assert.ok(r.accessToken.length >= 16);
});

test("loadBridgeConfig allows 0.0.0.0 bind for Docker", () => {
  const r = loadBridgeConfig({
    RTSP_URL: "rtsp://mediamtx:8554/test",
    VCC_SESSION_CODE: "TEST01",
    VCC_SIGNALING_URL: "wss://127.0.0.1:8443",
    BRIDGE_BIND_HOST: "0.0.0.0",
  });
  assert.equal(r.ok, true);
  assert.equal(r.bindHost, "0.0.0.0");
});
