/**
 * A5 offline Compose structural smoke — no Docker daemon required.
 * Exit 0 if Autopilot compose + Dockerfile look deployable.
 */
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const composePath = join(root, "apps/autopilot/docker/docker-compose.yml");
const dockerPath = join(root, "apps/autopilot/docker/Dockerfile");
const turnPath = join(root, "apps/autopilot/docker/docker-compose.turn.yml");

const errors = [];

function mustExist(p, label) {
  if (!existsSync(p)) errors.push(`missing ${label}: ${p}`);
}

mustExist(composePath, "compose");
mustExist(dockerPath, "Dockerfile");

if (existsSync(composePath)) {
  const y = readFileSync(composePath, "utf8");
  for (const needle of [
    "services:",
    "autopilot:",
    "8443:8443",
    "3478:3478/udp",
    "VCC_HTTPS_PORT",
    "VCC_STUN_PORT",
    "dockerfile: apps/autopilot/docker/Dockerfile",
  ]) {
    if (!y.includes(needle)) errors.push(`compose missing “${needle}”`);
  }
}

if (existsSync(dockerPath)) {
  const d = readFileSync(dockerPath, "utf8");
  for (const needle of [
    "FROM node:",
    "apps/showcase/public",
    "EXPOSE 8443",
    "3478",
  ]) {
    if (!d.includes(needle)) errors.push(`Dockerfile missing “${needle}”`);
  }
}

if (existsSync(turnPath)) {
  const t = readFileSync(turnPath, "utf8");
  if (!t.includes("coturn")) errors.push("turn overlay missing coturn service");
} else {
  console.warn("[a5-compose-check] warn: docker-compose.turn.yml absent (A7 optional)");
}

if (errors.length) {
  console.error("[a5-compose-check] FAIL");
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log("[a5-compose-check] PASS");
console.log(`  compose  ${composePath}`);
console.log(`  docker   ${dockerPath}`);
if (existsSync(turnPath)) console.log(`  turn     ${turnPath}`);
console.log("  Next: docker compose -f apps/autopilot/docker/docker-compose.yml up --build");
process.exit(0);
