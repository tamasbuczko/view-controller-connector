import { cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const examplesRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(examplesRoot, "..");
const coreDist = join(repo, "packages/core/dist");
const targets = [
  join(examplesRoot, "vanilla", "vendor", "core"),
  join(examplesRoot, "php", "assets", "core"),
];

if (!existsSync(join(coreDist, "index.js"))) {
  console.error("Run: pnpm --filter @vcc/core build");
  process.exit(1);
}

for (const dest of targets) {
  mkdirSync(dest, { recursive: true });
  cpSync(coreDist, dest, { recursive: true });
}
console.log("Copied @vcc/core dist to example vendors");