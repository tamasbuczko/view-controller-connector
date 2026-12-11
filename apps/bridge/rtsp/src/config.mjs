/**
 * Fail-closed config for RTSP → VCC bridge.
 * No open LAN binds; credentials required for session join.
 */
import { randomBytes } from "node:crypto";

export function maskRtspUrl(url) {
  if (!url) return "(empty)";
  return String(url).replace(/:\/\/([^@/]+)@/, "://***@");
}

export function loadBridgeConfig(env = process.env) {
  const errors = [];
  const RTSP_URL = String(env.RTSP_URL ?? "").trim();
  const SIGNALING_URL = String(
    env.VCC_SIGNALING_URL ?? "wss://127.0.0.1:8443",
  ).trim();
  const SESSION_CODE = String(env.VCC_SESSION_CODE ?? "")
    .trim()
    .toUpperCase();
  const PAIR_TOKEN = String(env.VCC_PAIR_TOKEN ?? "").trim();
  const RTSP_TRANSPORT = String(env.RTSP_TRANSPORT ?? "tcp").trim() || "tcp";
  const HLS_PORT = Number(env.BRIDGE_HLS_PORT ?? 8791);
  const STUN_URL = String(
    env.VCC_STUN_URL ?? deriveStun(SIGNALING_URL),
  ).trim();
  const ICE_HOST_FILTER = String(env.VCC_ICE_HOST_FILTER ?? "").trim();
  const OPEN_BROWSER = env.BRIDGE_OPEN_BROWSER !== "0";
  const LABEL = String(env.BRIDGE_CAM_LABEL ?? "ip-cam").trim() || "ip-cam";
  const accessToken =
    String(env.BRIDGE_ACCESS_TOKEN ?? "").trim() ||
    randomBytes(18).toString("base64url");
  // Default loopback. Docker may set 0.0.0.0 — still gated by access token path.
  const bindHost = String(env.BRIDGE_BIND_HOST ?? "127.0.0.1").trim() || "127.0.0.1";

  if (!RTSP_URL) {
    errors.push("RTSP_URL is required (e.g. rtsp://192.168.1.50:554/stream1)");
  }
  if (!SESSION_CODE && !PAIR_TOKEN) {
    errors.push(
      "VCC_SESSION_CODE or VCC_PAIR_TOKEN required — refuse unauthorized join",
    );
  }
  if (!SIGNALING_URL.startsWith("ws://") && !SIGNALING_URL.startsWith("wss://")) {
    errors.push("VCC_SIGNALING_URL must be ws:// or wss://");
  }
  // Non-loopback cleartext WS rejected (security gate).
  if (SIGNALING_URL.startsWith("ws://") && !isLoopbackUrl(SIGNALING_URL)) {
    errors.push(
      "ws:// only allowed for loopback; use Autopilot wss:// on LAN",
    );
  }
  if (!Number.isFinite(HLS_PORT) || HLS_PORT < 1 || HLS_PORT > 65535) {
    errors.push("BRIDGE_HLS_PORT invalid");
  }
  if (bindHost !== "127.0.0.1" && bindHost !== "0.0.0.0" && bindHost !== "::") {
    errors.push("BRIDGE_BIND_HOST must be 127.0.0.1 or 0.0.0.0");
  }

  return {
    ok: errors.length === 0,
    errors,
    RTSP_URL,
    SIGNALING_URL,
    SESSION_CODE,
    PAIR_TOKEN,
    RTSP_TRANSPORT,
    HLS_PORT,
    STUN_URL,
    ICE_HOST_FILTER,
    OPEN_BROWSER,
    LABEL,
    accessToken,
    bindHost,
  };
}

function isLoopbackUrl(url) {
  try {
    const u = new URL(url);
    return (
      u.hostname === "127.0.0.1" ||
      u.hostname === "localhost" ||
      u.hostname === "::1"
    );
  } catch {
    return false;
  }
}

function deriveStun(signalingUrl) {
  try {
    const u = new URL(signalingUrl);
    if (u.hostname === "127.0.0.1" || u.hostname === "localhost") {
      return "stun:127.0.0.1:3478";
    }
    return `stun:${u.hostname}:3478`;
  } catch {
    return "stun:127.0.0.1:3478";
  }
}
