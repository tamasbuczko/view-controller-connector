/**
 * Verify A6 Path B pieces against a running docker-compose.rtsp stack.
 * Usage: node apps/autopilot/docker/verify-rtsp-pathb.mjs
 *
 * Checks:
 *  1) Bridge token gate (403 without token)
 *  2) HLS playlist with token (200 + #EXTM3U)
 *  3) Controller HTML with token
 * Does NOT claim WebRTC publishMedia E2E without a browser + real session code.
 */
const BRIDGE = process.env.BRIDGE_BASE ?? "http://127.0.0.1:8791";
const TOKEN = process.env.BRIDGE_ACCESS_TOKEN ?? "dockertesttoken01";

let failed = 0;
function pass(msg) {
  console.log(`PASS  ${msg}`);
}
function fail(msg) {
  failed += 1;
  console.error(`FAIL  ${msg}`);
}

async function main() {
  // 1) unauthorized
  try {
    const r = await fetch(`${BRIDGE}/`);
    if (r.status === 403) pass("token gate rejects bare /");
    else fail(`expected 403 on /, got ${r.status}`);
  } catch (e) {
    fail(`bridge unreachable: ${e.message}`);
    process.exit(1);
  }

  // 2) HLS
  const hls = await fetch(`${BRIDGE}/${TOKEN}/hls/stream.m3u8`);
  const hlsBody = await hls.text();
  if (hls.status === 200 && hlsBody.includes("#EXTM3U")) {
    pass("HLS playlist served with token");
  } else {
    fail(`HLS status=${hls.status} body=${hlsBody.slice(0, 120)}`);
  }

  // 3) controller
  const page = await fetch(`${BRIDGE}/${TOKEN}/controller.html`);
  const html = await page.text();
  if (page.status === 200 && /createSession|publishMedia|RTSP/i.test(html)) {
    pass("controller HTML served with token");
  } else {
    fail(`controller status=${page.status}`);
  }

  // 4) config inject
  const cfg = await fetch(`${BRIDGE}/${TOKEN}/bridge-config.js`);
  const js = await cfg.text();
  if (cfg.status === 200 && js.includes("__BRIDGE_CFG__")) {
    pass("bridge-config.js injected");
  } else {
    fail("bridge-config.js missing");
  }

  console.log("");
  if (failed) {
    console.error(
      `Path B HTTP checks: ${failed} failed. publishMedia still needs browser + valid Observer session code (TEST01 is not auto-created).`,
    );
    process.exit(1);
  }
  console.log(
    "Path B HTTP/HLS/token OK. Remaining: mint real session code, open controller in browser, confirm View track (publishMedia).",
  );
}

main();
