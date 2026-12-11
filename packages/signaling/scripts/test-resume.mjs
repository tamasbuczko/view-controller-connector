/**
 * A2: soft-detach + session.resume (no new pair code).
 * Spawns a throwaway signaling server on an ephemeral port.
 */
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");

function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
    s.on("error", reject);
  });
}

function waitReady(port, ms = 8_000) {
  const t0 = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}`);
      ws.on("open", () => {
        ws.close();
        resolve();
      });
      ws.on("error", () => {
        if (Date.now() - t0 > ms) reject(new Error("server not ready"));
        else setTimeout(tick, 80);
      });
    };
    tick();
  });
}

class Client {
  constructor() {
    this.ws = null;
    this.peerId = null;
    this.pending = new Map();
    this.seq = 0;
    this.events = [];
  }

  connect(url) {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(url);
      this.ws.on("open", () => resolve());
      this.ws.on("error", reject);
      this.ws.on("message", (raw) => {
        const msg = JSON.parse(String(raw));
        this.events.push(msg);
        if (msg.type === "welcome") this.peerId = msg.peerId;
        if (msg.reqId && this.pending.has(msg.reqId)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.reqId);
          this.pending.delete(msg.reqId);
          if (msg.type === "error") {
            const e = new Error(msg.message ?? msg.code);
            e.code = msg.code;
            rej(e);
          } else res(msg);
        }
      });
    });
  }

  send(type, body = {}) {
    this.ws.send(JSON.stringify({ type, ...body }));
  }

  request(type, body = {}) {
    const reqId = `r${++this.seq}`;
    return new Promise((resolve, reject) => {
      this.pending.set(reqId, { resolve, reject });
      this.ws.send(JSON.stringify({ type, reqId, ...body }));
      setTimeout(() => {
        if (this.pending.has(reqId)) {
          this.pending.delete(reqId);
          reject(new Error(`timeout ${type}`));
        }
      }, 8_000);
    });
  }

  close() {
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
  }
}

async function main() {
  const port = await freePort();
  const child = spawn(
    process.execPath,
    ["--import", "tsx", join(root, "src/server.ts")],
    {
      cwd: root,
      env: {
        ...process.env,
        VCC_SIGNALING_PORT: String(port),
        VCC_SIGNALING_HOST: "127.0.0.1",
        VCC_ENV: "development",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let stderr = "";
  child.stderr?.on("data", (d) => {
    stderr += String(d);
  });

  const url = `ws://127.0.0.1:${port}`;
  try {
    await waitReady(port);

    const obs = new Client();
    await obs.connect(url);
    obs.send("hello", { protocol: 1 });
    const created = await obs.request("session.create", { mode: "1-1" });
    const code = created.sessionCode;
    const resumeObs = created.resumeToken;
    if (!resumeObs) throw new Error("create missing resumeToken");

    const view = new Client();
    await view.connect(url);
    view.send("hello", { protocol: 1 });
    const joined = await view.request("session.join", {
      code,
      role: "view",
    });
    const viewId = joined.peerId || view.peerId;
    const resumeTok = joined.resumeToken;
    if (!resumeTok) throw new Error("join missing resumeToken");

    // Drop View WS → soft-detach
    view.close();
    await new Promise((r) => setTimeout(r, 200));

    // Observer must NOT see peer.left yet (grace window)
    const leftEarly = obs.events.some(
      (e) => e.type === "peer.left" && e.peerId === viewId,
    );
    if (leftEarly) throw new Error("peer.left emitted before resume grace");

    // Bad token while still detached
    const rogue = new Client();
    await rogue.connect(url);
    let rejected = false;
    try {
      await rogue.request("session.resume", {
        peerId: viewId,
        resumeToken: "bogus",
        sessionId: created.sessionId,
      });
    } catch (e) {
      rejected =
        e.code === "TOKEN_INVALID" ||
        e.code === "SESSION_NOT_FOUND" ||
        /invalid resume|expired|unknown/i.test(String(e.message));
    }
    if (!rejected) throw new Error("bad resume token was accepted");
    rogue.close();

    // Reconnect + resume same identity
    const view2 = new Client();
    await view2.connect(url);
    view2.send("hello", { protocol: 1 });
    const resumed = await view2.request("session.resume", {
      peerId: viewId,
      resumeToken: resumeTok,
      sessionId: created.sessionId,
    });
    if (resumed.peerId !== viewId) {
      throw new Error(`resume peerId mismatch ${resumed.peerId} != ${viewId}`);
    }
    if (resumed.type !== "session.resumed") {
      throw new Error(`unexpected resume type ${resumed.type}`);
    }

    console.log("PASS  session.resume keeps peerId");
    console.log("PASS  soft-detach suppresses early peer.left");
    console.log("PASS  bad resumeToken rejected");

    // Wi‑Fi race: resume BEFORE old WS close (still attached)
    const view3 = new Client();
    await view3.connect(url);
    view3.send("hello", { protocol: 1 });
    const joined3 = await view3.request("session.join", {
      code,
      role: "controller",
    });
    const cId = joined3.peerId || view3.peerId;
    const cTok = joined3.resumeToken;
    const view4 = new Client();
    await view4.connect(url);
    view4.send("hello", { protocol: 1 });
    // Do NOT close view3 yet — race condition
    const raced = await view4.request("session.resume", {
      peerId: cId,
      resumeToken: cTok,
      sessionId: created.sessionId,
    });
    if (raced.peerId !== cId) {
      throw new Error(`race resume peerId mismatch ${raced.peerId} != ${cId}`);
    }
    console.log("PASS  session.resume force-detaches still-attached peer");
    process.exitCode = 0;
  } catch (e) {
    console.error("FAIL ", e.message || e);
    if (stderr) console.error(stderr.slice(-800));
    process.exitCode = 1;
  } finally {
    try {
      child.kill("SIGTERM");
    } catch {
      /* ignore */
    }
    // Windows fallback
    setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        /* ignore */
      }
      process.exit(process.exitCode ?? 0);
    }, 500);
  }
}

main();
