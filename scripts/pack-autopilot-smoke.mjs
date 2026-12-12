/**
 * A1 pack smoke — run pack-autopilot.mjs then verify portable layout.
 * Usage: node ./scripts/pack-autopilot-smoke.mjs
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist", "autopilot-portable");

console.log("[pack-smoke] running pack-autopilot.mjs…");
const pack = spawnSync(process.execPath, [join(root, "scripts", "pack-autopilot.mjs")], {
  cwd: root,
  encoding: "utf8",
  shell: false,
});
process.stdout.write(pack.stdout || "");
process.stderr.write(pack.stderr || "");
if (pack.status !== 0) {
  console.error("[pack-smoke] FAIL: pack exited", pack.status);
  process.exit(1);
}

const required = [
  "START.cmd",
  "README.txt",
  "package.json",
  "pnpm-workspace.yaml",
  "apps/autopilot",
  "packages/signaling",
];

const missing = required.filter((rel) => !existsSync(join(out, rel)));
if (missing.length) {
  console.error("[pack-smoke] FAIL: missing", missing.join(", "));
  process.exit(1);
}

const start = readFileSync(join(out, "START.cmd"), "utf8");
if (!start.includes("pnpm autopilot")) {
  console.error("[pack-smoke] FAIL: START.cmd does not invoke pnpm autopilot");
  process.exit(1);
}

const size = statSync(out).isDirectory();
console.log(`[pack-smoke] PASS → ${out} (dir=${size})`);
process.exit(0);
