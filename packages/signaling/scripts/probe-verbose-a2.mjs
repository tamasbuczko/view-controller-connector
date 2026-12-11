/**
 * Synthetic A2 soft-detach + session.resume against live Autopilot signaling (:8787).
 * Does not use phone / showcase Controller.
 */
import WebSocket from "ws";

const URL = process.env.VCC_PROBE_WS || "ws://127.0.0.1:8787";
const ORIGIN = process.env.VCC_PROBE_ORIGIN || "https://192.168.1.118:8443";

class Client {
  constructor() {
    this.ws = null;
    this.peerId = null;
    this.pending = new Map();
    this.seq = 0;
  }

  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(URL, { headers: { Origin: ORIGIN } });
      this.ws.on("open", () => resolve());
      this.ws.on("error", reject);
      this.ws.on("message", (raw) => {
        const msg = JSON.parse(String(raw));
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

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

const obs = new Client();
const view = new Client();
try {
  await obs.connect();
  const created = await obs.request("session.create", { mode: "1-n" });
  const code = created.sessionCode;
  console.log("PROBE_SESSION", code);

  await view.connect();
  const joined = await view.request("session.join", {
    code,
    role: "view",
  });
  const viewId = joined.peerId || view.peerId;
  const resumeTok = joined.resumeToken;
  console.log("PROBE_JOIN", viewId);

  view.close();
  await sleep(500);
  console.log("PROBE_DISCONNECTED");

  const view2 = new Client();
  await view2.connect();
  const resumed = await view2.request("session.resume", {
    peerId: viewId,
    resumeToken: resumeTok,
  });
  console.log("PROBE_RESUMED", resumed.peerId, resumed.type);
  view2.close();
  obs.close();
  console.log("PROBE_OK");
} catch (e) {
  console.error("PROBE_FAIL", e.message || e);
  try {
    obs.close();
  } catch {
    /* ignore */
  }
  try {
    view.close();
  } catch {
    /* ignore */
  }
  process.exit(1);
}
