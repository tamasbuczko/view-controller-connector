/**
 * Build a portable Autopilot folder (A1 packaging).
 * Output: dist/autopilot-portable/  (+ optional .zip if Compress-Archive available)
 *
 * Usage (repo root): node ./scripts/pack-autopilot.mjs
 */
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const out = join(root, "dist", "autopilot-portable");

function copy(src, dest) {
  cpSync(src, dest, { recursive: true, filter: (p) => !p.includes("node_modules") });
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

copy(join(root, "apps", "autopilot"), join(out, "apps", "autopilot"));
copy(join(root, "packages", "signaling"), join(out, "packages", "signaling"));
copy(join(root, "package.json"), join(out, "package.json"));
copy(join(root, "pnpm-workspace.yaml"), join(out, "pnpm-workspace.yaml"));
if (existsSync(join(root, "pnpm-lock.yaml"))) {
  copy(join(root, "pnpm-lock.yaml"), join(out, "pnpm-lock.yaml"));
}
if (existsSync(join(root, "certs"))) {
  copy(join(root, "certs"), join(out, "certs"));
}

writeFileSync(
  join(out, "START.cmd"),
  `@echo off
cd /d "%~dp0"
where pnpm >nul 2>&1
if errorlevel 1 (
  echo Install Node 20+ and enable pnpm: corepack enable
  pause
  exit /b 1
)
call pnpm install --filter @vcc/autopilot... --filter @vcc/signaling...
call pnpm autopilot
pause
`,
  "utf8",
);

writeFileSync(
  join(out, "README.txt"),
  `VCC Autopilot portable
1. Node 20+ + corepack enable (pnpm)
2. Double-click START.cmd
3. Open https://<LAN-IP>:8443/  (accept self-signed cert)
`,
  "utf8",
);

const zipPath = join(root, "dist", "autopilot-portable.zip");
rmSync(zipPath, { force: true });
const ps = spawnSync(
  "powershell",
  [
    "-NoProfile",
    "-Command",
    `Compress-Archive -Path '${out.replace(/'/g, "''")}\\*' -DestinationPath '${zipPath.replace(/'/g, "''")}' -Force`,
  ],
  { encoding: "utf8" },
);

console.log(`[pack] folder → ${out}`);
if (ps.status === 0) console.log(`[pack] zip    → ${zipPath}`);
else console.log("[pack] zip skipped (Compress-Archive failed)");
