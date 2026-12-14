/**
 * A6 Path A stub — native Node RTSP → WebRTC (no browser).
 *
 * Refuses until VCC_PATH_A=1 and a WebRTC native module resolves.
 * Always probes ffmpeg + RTSP when env is present (same fail-closed as Path B).
 *
 * See docs/a6-path-a.md
 */
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { loadBridgeConfig, maskRtspUrl } from "./config.mjs";
import { findFfmpegSync, probeRtsp } from "./ffmpeg.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "../../../..");
const PATH_A = process.env.VCC_PATH_A === "1" || process.env.VCC_PATH_A === "true";

console.log("[vcc-bridge-rtsp:path-a] Path A stub starting");
console.log(`[vcc-bridge-rtsp:path-a] VCC_PATH_A=${PATH_A ? 1 : 0}`);

const cfg = loadBridgeConfig();
console.log(`[vcc-bridge-rtsp:path-a] RTSP_URL=${maskRtspUrl(cfg.RTSP_URL)}`);
console.log(`[vcc-bridge-rtsp:path-a] signaling=${cfg.SIGNALING_URL}`);

if (!cfg.ok) {
  for (const e of cfg.errors) console.error(`[vcc-bridge-rtsp:path-a] refuse: ${e}`);
  process.exit(2);
}

const ffmpegBin = findFfmpegSync();
if (!ffmpegBin) {
  console.error(
    "[vcc-bridge-rtsp:path-a] refuse: ffmpeg not found (set FFMPEG_PATH or PATH)",
  );
  process.exit(2);
}

const probe = probeRtsp(ffmpegBin, cfg.RTSP_URL, cfg.RTSP_TRANSPORT);
if (!probe.ok) {
  console.error(
    `[vcc-bridge-rtsp:path-a] refuse: RTSP probe failed — ${probe.detail ?? "unreachable"}`,
  );
  process.exit(2);
}
console.log("[vcc-bridge-rtsp:path-a] RTSP probe OK");

function resolveWrtc() {
  const require = createRequire(import.meta.url);
  for (const name of ["wrtc", "@roamhq/wrtc"]) {
    try {
      require.resolve(name);
      return name;
    } catch {
      /* try next */
    }
  }
  return null;
}

const wrtcName = resolveWrtc();
if (!PATH_A) {
  console.error("[vcc-bridge-rtsp:path-a] refuse: Path A not enabled");
  console.error("  set VCC_PATH_A=1 after installing a Node WebRTC native module");
  console.error("  Supported demó path today: Path B — pnpm bridge:rtsp");
  console.error("  Design: docs/a6-path-a.md");
  process.exit(2);
}

if (!wrtcName) {
  console.error(
    "[vcc-bridge-rtsp:path-a] refuse: no WebRTC native module (wrtc / @roamhq/wrtc)",
  );
  console.error("  Install under apps/bridge/rtsp, then re-run with VCC_PATH_A=1");
  console.error("  Fallback: Path B (browser HLS Controller) — pnpm bridge:rtsp");
  process.exit(2);
}

const coreDist = join(repoRoot, "packages/core/dist/index.js");
if (!existsSync(coreDist)) {
  console.error(
    "[vcc-bridge-rtsp:path-a] refuse: @vcc/core not built — pnpm --filter @vcc/core build",
  );
  process.exit(2);
}

console.error(
  `[vcc-bridge-rtsp:path-a] refuse: ${wrtcName} resolved, but RTSP→MediaStreamTrack adapter is not implemented yet`,
);
console.error("  Next: wire track adapter + createSession(controller) + publishMedia");
console.error("  See docs/a6-path-a.md enablement checklist");
process.exit(3);
