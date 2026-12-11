/**
 * VCC Autopilot — one-machine LAN runtime.
 * Starts: STUN + signaling (localhost) + HTTPS/WSS gateway.
 * Security: TLS required, session list OFF, production origins, rate limits via signaling.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ensureLanCerts, readCertPair } from "./certs.mjs";
import { startGateway } from "./gateway.mjs";
import { detectLanIps, pickPrimaryLanIp } from "./lan-ip.mjs";
import { startStunServer } from "./stun.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const appRoot = join(__dirname, "..");
const repoRoot = join(appRoot, "../..");
const startedAt = Date.now();

function loadConfig() {
  const path = join(appRoot, "autopilot.json");
  const example = join(appRoot, "autopilot.example.json");
  let file = {};
  if (existsSync(path)) {
    file = JSON.parse(readFileSync(path, "utf8"));
  } else if (existsSync(example)) {
    file = JSON.parse(readFileSync(example, "utf8"));
  }
  return {
    httpsPort: Number(process.env.VCC_HTTPS_PORT ?? file.httpsPort ?? 8443),
    signalingPort: Number(
      process.env.VCC_SIGNALING_PORT ?? file.signalingPort ?? 8787,
    ),
    stunPort: Number(process.env.VCC_STUN_PORT ?? file.stunPort ?? 3478),
    phpTarget: process.env.VCC_PHP_TARGET ?? file.phpTarget ?? "http://127.0.0.1:8080",
    maxPeers: Number(process.env.VCC_MAX_PEERS ?? file.maxPeers ?? 24),
    lanIp: process.env.VCC_LAN_IP ?? file.lanIp ?? "",
  };
}

async function probeHttp(url, timeoutMs = 800) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  const t0 = Date.now();
  try {
    const res = await fetch(url, { signal: ac.signal });
    return {
      ok: res.ok || res.status === 200,
      ms: Date.now() - t0,
      json: null,
      res,
    };
  } catch {
    return { ok: false, ms: Date.now() - t0, json: null, res: null };
  } finally {
    clearTimeout(t);
  }
}

async function warnLicenceFile(appRoot) {
  const licencePath = join(appRoot, "licence.json");
  const examplePath = join(appRoot, "..", "..", "licence.example.json");
  const target = existsSync(licencePath) ? licencePath : null;
  if (!target) {
    console.warn(
      "[autopilot/licence:demo] no licence.json — demo mode (see licence.example.json)",
    );
    return;
  }
  try {
    const { resolveLicence, warnLicenceStatus } = await import(
      join(repoRoot, "packages/core/dist/index.js")
    );
    const body = JSON.parse(readFileSync(target, "utf8"));
    warnLicenceStatus(resolveLicence(body));
  } catch (err) {
    console.warn(
      `[autopilot/licence:demo] licence check skipped (${err?.message ?? err}); template: ${examplePath}`,
    );
  }
}

async function main() {
  const cfg = loadConfig();
  await warnLicenceFile(appRoot);
  const lanIp = pickPrimaryLanIp(cfg.lanIp);
  const ips = detectLanIps();
  const allIps = [
    ...new Set([lanIp, ...ips.map((i) => i.address)].filter(Boolean)),
  ];

  const certsDir = join(repoRoot, "certs");
  const { certPath, keyPath, generated } = ensureLanCerts(certsDir, allIps, {
    force: process.env.VCC_REGEN_CERTS === "1",
  });
  if (generated) {
    console.log(
      `[autopilot] TLS cert SAN for: ${allIps.join(", ")} → certs/`,
    );
  }

  const httpsUrl = `https://${lanIp}:${cfg.httpsPort}`;
  const wssUrl = `wss://${lanIp}:${cfg.httpsPort}`;
  // Merge compose/env allowlist (e.g. http://bridge-rtsp:8791 for Path B) —
  // do not wipe VCC_ALLOWED_ORIGINS or browser Origin checks deny join.
  const fromEnv = String(process.env.VCC_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const origins = [
    ...new Set([
      httpsUrl,
      `https://127.0.0.1:${cfg.httpsPort}`,
      `https://localhost:${cfg.httpsPort}`,
      ...allIps.map((ip) => `https://${ip}:${cfg.httpsPort}`),
      ...fromEnv,
    ]),
  ];

  // --- STUN ---
  const stun = await startStunServer({
    host: "0.0.0.0",
    port: cfg.stunPort,
  });
  console.log(`[autopilot] STUN udp://0.0.0.0:${cfg.stunPort}`);

  // --- Signaling (child): localhost only, session list OFF ---
  // Keep VCC_ENV=production for origin/security gates unless explicitly overridden.
  // VCC_SIG_VERBOSE=1 enables ISO-timestamped A2 disconnect/resume lines in the run log.
  const rawVerbose = String(process.env.VCC_SIG_VERBOSE ?? "").trim();
  const sigVerbose = rawVerbose === "1" || rawVerbose.toLowerCase() === "true";
  console.log(
    `[autopilot] VCC_SIG_VERBOSE raw=${JSON.stringify(rawVerbose)} enabled=${sigVerbose}`,
  );
  const sigEnv = {
    ...process.env,
    VCC_ENV: process.env.VCC_ENV || "production",
    VCC_SIG_VERBOSE: sigVerbose ? "1" : "0",
    VCC_SIGNALING_HOST: "127.0.0.1",
    VCC_SIGNALING_PORT: String(cfg.signalingPort),
    VCC_PUBLIC_WS_URL: wssUrl,
    VCC_ALLOWED_ORIGINS: origins.join(","),
    VCC_ALLOW_SESSION_LIST: "0",
    VCC_MAX_PEERS: String(cfg.maxPeers),
    VCC_TLS_CERT: "",
    VCC_TLS_KEY: "",
  };
  if (sigVerbose) {
    console.log(
      "[autopilot] VCC_SIG_VERBOSE=1 — A2 disconnect/resume logged with ISO timestamps",
    );
  }
  const sigEntry = join(repoRoot, "packages/signaling/src/server.ts");
  const signaling = spawn("pnpm", ["exec", "tsx", sigEntry], {
    cwd: join(repoRoot, "packages/signaling"),
    env: sigEnv,
    stdio: ["ignore", "pipe", "pipe"],
    shell: true,
  });
  signaling.stdout?.on("data", (d) => process.stdout.write(`[sig] ${d}`));
  signaling.stderr?.on("data", (d) => process.stderr.write(`[sig] ${d}`));
  signaling.on("exit", (code) => {
    console.error(`[autopilot] signaling exited (${code})`);
  });

  // Wait until signaling HTTP answers (Docker / cold start) — do not race gateway.
  {
    let ready = false;
    for (let i = 0; i < 60; i++) {
      if (signaling.exitCode != null) break;
      const p = await probeHttp(`http://127.0.0.1:${cfg.signalingPort}/`, 400);
      if (p.ok) {
        ready = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    if (!ready) {
      console.error(
        "[autopilot] fatal: signaling did not become ready on",
        cfg.signalingPort,
      );
      try {
        signaling.kill("SIGTERM");
      } catch {
        /* ignore */
      }
      process.exit(1);
    }
    console.log(`[autopilot] signaling ready on :${cfg.signalingPort}`);
  }

  const { cert, key } = readCertPair(certPath, keyPath);
  const sigTarget = `http://127.0.0.1:${cfg.signalingPort}`;

  async function getStatus() {
    const sig = await probeHttp(`http://127.0.0.1:${cfg.signalingPort}/`);
    const php = await probeHttp(cfg.phpTarget + "/");
    let sessions = [];
    try {
      const pr = await fetch(
        `http://127.0.0.1:${cfg.signalingPort}/vcc/admin/peers`,
      );
      if (pr.ok) {
        const body = await pr.json();
        sessions = body.sessions ?? [];
      }
    } catch {
      /* ignore */
    }
    const signalingMs = sig.ms;
    const stabilityOk = sig.ok && signalingMs < 200;
    return {
      ok: sig.ok,
      tls: true,
      stunOk: true,
      signalingOk: sig.ok,
      phpOk: php.ok,
      phpTarget: cfg.phpTarget,
      lanIp,
      lanInterfaces: ips,
      httpsUrl,
      wssUrl,
      stunPort: cfg.stunPort,
      httpsPort: cfg.httpsPort,
      signalingPort: cfg.signalingPort,
      sessionListEnabled: false,
      maxPeers: cfg.maxPeers,
      uptimeSec: (Date.now() - startedAt) / 1000,
      sessions,
      stability: {
        ok: stabilityOk,
        signalingMs,
        gateMs: 200,
      },
      security: {
        tlsRequired: true,
        sessionList: false,
        env: "production",
        allowedOrigins: origins,
      },
    };
  }

  const showcaseRoot = join(repoRoot, "apps/showcase/public");

  const gateway = await startGateway({
    port: cfg.httpsPort,
    host: "0.0.0.0",
    cert,
    key,
    phpTarget: cfg.phpTarget,
    sigTarget,
    getStatus,
    signalingPort: cfg.signalingPort,
    showcaseRoot,
  });

  console.log("");
  console.log("═══════════════════════════════════════════");
  console.log("  VCC Autopilot  ·  stability + security first");
  console.log("═══════════════════════════════════════════");
  console.log(`  Admin     ${httpsUrl}/`);
  console.log(`  Showcase  ${httpsUrl}/showcase/`);
  console.log(`  WSS       ${wssUrl}`);
  console.log(`  STUN      stun:${lanIp}:${cfg.stunPort}`);
  console.log(`  Session list  OFF`);
  console.log(`  TLS           required`);
  console.log(`  Interfaces:`);
  for (const i of ips) console.log(`    ${i.name}  ${i.address}`);
  console.log("═══════════════════════════════════════════");
  console.log("  Telefon: nyisd a HTTPS URL-t, fogadd el a certet.");
  console.log("  Demó PHP (opc.): pnpm --filter @vcc/demo-php start:lan");
  console.log("  Stop: Ctrl+C");
  console.log("");

  const shutdown = async () => {
    console.log("\n[autopilot] shutting down…");
    try {
      await gateway.close();
    } catch {
      /* ignore */
    }
    try {
      await stun.close();
    } catch {
      /* ignore */
    }
    if (!signaling.killed) signaling.kill("SIGTERM");
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

main().catch((err) => {
  console.error("[autopilot] fatal:", err);
  process.exit(1);
});
