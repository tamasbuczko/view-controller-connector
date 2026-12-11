/**
 * Ensure public/vendor/hls.min.js exists for Chromium MSE playback.
 * Prefer local hls.js package; fall back to jsDelivr if unresolved.
 * Run: node ./scripts/vendor-hls.mjs
 */
import { createRequire } from "node:module";
import { copyFileSync, mkdirSync, existsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const destDir = join(__dirname, "../src/public/vendor");
const dest = join(destDir, "hls.min.js");
mkdirSync(destDir, { recursive: true });

if (existsSync(dest) && process.env.FORCE_VENDOR_HLS !== "1") {
  console.log(`[vendor-hls] already present: ${dest}`);
  process.exit(0);
}

const require = createRequire(import.meta.url);
let src = null;
try {
  src = require.resolve("hls.js/dist/hls.min.js");
} catch {
  src = null;
}

if (src) {
  copyFileSync(src, dest);
  console.log(`[vendor-hls] copied ${src} -> ${dest}`);
  process.exit(0);
}

const url = "https://cdn.jsdelivr.net/npm/hls.js@1.5.20/dist/hls.min.js";
console.log(`[vendor-hls] hls.js package missing — downloading ${url}`);
const res = await fetch(url);
if (!res.ok) {
  console.error(`[vendor-hls] download failed: HTTP ${res.status}`);
  process.exit(1);
}
const buf = Buffer.from(await res.arrayBuffer());
writeFileSync(dest, buf);
console.log(`[vendor-hls] wrote ${dest} (${buf.length} bytes)`);
