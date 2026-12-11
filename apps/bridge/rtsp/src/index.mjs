/**
 * A6 RTSP bridge — connect + serve path (Path B: ffmpeg HLS → loopback Controller → VCC).
 *
 * Security:
 *  - Session join only with VCC_SESSION_CODE or VCC_PAIR_TOKEN (fail-closed)
 *  - HLS + controller bound to 127.0.0.1 with random access token
 *  - Non-loopback ws:// rejected; RTSP credentials masked in logs
 * Stability:
 *  - Probe RTSP before publish path
 *  - Wait for HLS playlist; ffmpeg auto-restart (capped)
 *  - Controller refuses publish until video has frames (no black cam)
 */
import { mkdirSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { loadBridgeConfig, maskRtspUrl } from "./config.mjs";
import { findFfmpegSync, probeRtsp, startHlsPipeline } from "./ffmpeg.mjs";
import { startLocalServer } from "./local-server.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "../../../..");
const coreDistDir = join(repoRoot, "packages/core/dist");

const cfg = loadBridgeConfig();
console.log("[vcc-bridge-rtsp] bridge starting");
console.log(`[vcc-bridge-rtsp] RTSP_URL=${maskRtspUrl(cfg.RTSP_URL)}`);
console.log(`[vcc-bridge-rtsp] signaling=${cfg.SIGNALING_URL}`);

if (!cfg.ok) {
  for (const e of cfg.errors) console.error(`[vcc-bridge-rtsp] refuse: ${e}`);
  process.exit(2);
}

if (!existsSync(join(coreDistDir, "index.js"))) {
  console.error(
    "[vcc-bridge-rtsp] refuse: @vcc/core not built — run: pnpm --filter @vcc/core build",
  );
  process.exit(2);
}

const ffmpegBin = findFfmpegSync();
if (!ffmpegBin) {
  console.error(
    "[vcc-bridge-rtsp] refuse: ffmpeg not found (set FFMPEG_PATH or install ffmpeg on PATH)",
  );
  console.error(
    "[vcc-bridge-rtsp] RTSP ingest requires ffmpeg for the HLS serve path (master plan Path B).",
  );
  process.exit(2);
}
console.log(`[vcc-bridge-rtsp] ffmpeg=${ffmpegBin}`);

// Wait for publisher (e.g. compose rtsp-source) — probe retries before fail-closed.
const RTSP_WAIT_MS = Number(process.env.BRIDGE_RTSP_WAIT_MS ?? 90_000);
const RTSP_RETRY_MS = Number(process.env.BRIDGE_RTSP_RETRY_MS ?? 2_000);
console.log(
  `[vcc-bridge-rtsp] probing RTSP (wait up to ${RTSP_WAIT_MS}ms)…`,
);
{
  const t0 = Date.now();
  let lastDetail = "";
  let ok = false;
  while (Date.now() - t0 < RTSP_WAIT_MS) {
    const probe = probeRtsp(ffmpegBin, cfg.RTSP_URL, cfg.RTSP_TRANSPORT);
    if (probe.ok) {
      ok = true;
      break;
    }
    lastDetail = probe.detail;
    console.warn(`[vcc-bridge-rtsp] RTSP not ready yet — ${probe.detail}`);
    await new Promise((r) => setTimeout(r, RTSP_RETRY_MS));
  }
  if (!ok) {
    console.error(
      `[vcc-bridge-rtsp] refuse: RTSP probe failed after ${RTSP_WAIT_MS}ms — ${lastDetail}`,
    );
    process.exit(2);
  }
}
console.log("[vcc-bridge-rtsp] RTSP reachable");

const hlsDir = join(
  tmpdir(),
  `vcc-rtsp-hls-${process.pid}-${cfg.accessToken.slice(0, 8)}`,
);
rmSync(hlsDir, { recursive: true, force: true });
mkdirSync(hlsDir, { recursive: true });

let ffmpegChild = null;
let restarts = 0;
const MAX_RESTARTS = 5;
let shuttingDown = false;

function startPipeline() {
  const { child } = startHlsPipeline(ffmpegBin, {
    rtspUrl: cfg.RTSP_URL,
    transport: cfg.RTSP_TRANSPORT,
    outDir: hlsDir,
    onLog: (line) => console.warn(`[ffmpeg] ${line}`),
    onExit: (code, signal) => {
      ffmpegChild = null;
      if (shuttingDown) return;
      console.warn(
        `[vcc-bridge-rtsp] ffmpeg exited code=${code} signal=${signal}`,
      );
      if (restarts >= MAX_RESTARTS) {
        console.error("[vcc-bridge-rtsp] ffmpeg restart budget exhausted — stopping");
        void shutdown(1);
        return;
      }
      restarts += 1;
      console.log(
        `[vcc-bridge-rtsp] restarting ffmpeg (${restarts}/${MAX_RESTARTS})…`,
      );
      setTimeout(() => {
        if (!shuttingDown) startPipeline();
      }, 1_000);
    },
  });
  ffmpegChild = child;
}

startPipeline();

let http = null;

try {
  await waitForFile(join(hlsDir, "stream.m3u8"), 20_000);
  console.log("[vcc-bridge-rtsp] HLS playlist ready");

  const clientConfig = {
    signalingUrl: cfg.SIGNALING_URL,
    allowedHosts: String(process.env.BRIDGE_ALLOWED_HOSTS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    sessionCode: cfg.SESSION_CODE,
    pairToken: cfg.PAIR_TOKEN || undefined,
    pairPayload: cfg.PAIR_TOKEN
      ? {
          v: 1,
          sessionId: process.env.VCC_SESSION_ID || "",
          target: {
            type: "view",
            viewId: process.env.VCC_TARGET_VIEW || "",
          },
          pairToken: cfg.PAIR_TOKEN,
          signalingUrl: cfg.SIGNALING_URL,
          mode: "1-n",
          uri: "",
        }
      : undefined,
    hlsUrl: "",
    stunUrl: cfg.STUN_URL,
    iceHostFilter: cfg.ICE_HOST_FILTER || undefined,
    label: cfg.LABEL,
  };

  http = await startLocalServer({
    host: cfg.bindHost,
    port: cfg.HLS_PORT,
    accessToken: cfg.accessToken,
    hlsDir,
    coreDistDir,
    clientConfig,
  });
  clientConfig.hlsUrl = http.hlsUrl;

  const controllerUrl = new URL(http.controllerUrl);
  controllerUrl.searchParams.set("wss", cfg.SIGNALING_URL);
  if (cfg.SESSION_CODE) {
    controllerUrl.searchParams.set("code", cfg.SESSION_CODE);
  }
  controllerUrl.searchParams.set("hls", http.hlsUrl);
  controllerUrl.searchParams.set("stun", cfg.STUN_URL);
  controllerUrl.searchParams.set("label", cfg.LABEL);
  if (cfg.ICE_HOST_FILTER) {
    controllerUrl.searchParams.set("ice", cfg.ICE_HOST_FILTER);
  }

  console.log("");
  console.log("═══════════════════════════════════════════");
  console.log("  VCC RTSP Bridge  ·  loopback HLS → Controller");
  console.log("═══════════════════════════════════════════");
  console.log(`  HLS (loopback)  ${http.hlsUrl}`);
  console.log(`  Controller      ${controllerUrl.href}`);
  console.log("  Bind            127.0.0.1 only (token path)");
  console.log("  Join            code/token required");
  console.log("═══════════════════════════════════════════");
  console.log("  Open the Controller URL on THIS machine (Edge/Safari best for HLS).");
  console.log("  Views on Autopilot receive the cam after publishMedia.");
  console.log("  Prefer VCC_SESSION_CODE over raw pair token for demos.");
  console.log("  Stop: Ctrl+C");
  console.log("");

  if (cfg.OPEN_BROWSER) {
    openBrowser(controllerUrl.href);
  }
} catch (e) {
  console.error(`[vcc-bridge-rtsp] fatal: ${e?.message ?? e}`);
  await shutdown(1);
}

async function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("[vcc-bridge-rtsp] shutting down…");
  try {
    ffmpegChild?.kill("SIGTERM");
  } catch {
    /* ignore */
  }
  try {
    await http?.close();
  } catch {
    /* ignore */
  }
  rmSync(hlsDir, { recursive: true, force: true });
  process.exit(code);
}

process.on("SIGINT", () => void shutdown(0));
process.on("SIGTERM", () => void shutdown(0));

function waitForFile(path, ms) {
  const t0 = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (existsSync(path)) return resolve();
      if (Date.now() - t0 > ms) {
        return reject(new Error(`timeout waiting for ${path}`));
      }
      setTimeout(tick, 200);
    };
    tick();
  });
}

function openBrowser(url) {
  try {
    if (process.platform === "win32") {
      spawn("cmd", ["/c", "start", "", url], {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      }).unref();
    } else if (process.platform === "darwin") {
      spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
    } else {
      spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
    }
  } catch (e) {
    console.warn("[vcc-bridge-rtsp] could not open browser:", e.message || e);
  }
}
