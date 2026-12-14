/**
 * Host ingest for A6 MQTT bridge — loopback HTTP queue for catalog `sensor.updated`.
 *
 * Browser Controllers (showcase sensor-relay) poll or SSE-subscribe, then `session.send`.
 */
import { createServer } from "node:http";

const MAX_BUFFER = 64;

/**
 * @param {{ host?: string, port?: number, token?: string }} opts
 */
export function startIngestServer(opts = {}) {
  const host = opts.host ?? "127.0.0.1";
  const port = Number(opts.port ?? 8790);
  const token = String(opts.token ?? "").trim();
  /** @type {object[]} */
  const buffer = [];
  /** @type {Set<import('node:http').ServerResponse>} */
  const sseClients = new Set();
  let seq = 0;

  function cors(res) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "content-type, x-ingest-token",
    );
  }

  function authorized(req) {
    if (!token) return true;
    const h = String(req.headers["x-ingest-token"] ?? "").trim();
    const q = new URL(req.url || "/", "http://local").searchParams.get("token");
    return h === token || q === token;
  }

  function push(msg) {
    seq += 1;
    const entry = { seq, at: Date.now(), message: msg };
    buffer.push(entry);
    if (buffer.length > MAX_BUFFER) buffer.shift();
    const payload = `data: ${JSON.stringify(entry)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(payload);
      } catch {
        sseClients.delete(client);
      }
    }
    return entry;
  }

  async function readBody(req) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    return Buffer.concat(chunks).toString("utf8");
  }

  const server = createServer(async (req, res) => {
    cors(res);
    const url = new URL(req.url || "/", `http://${host}:${port}`);
    const path = url.pathname;

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    if (!authorized(req)) {
      res.writeHead(401, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }

    if (path === "/ingest/sensor" && req.method === "POST") {
      try {
        const raw = await readBody(req);
        const body = JSON.parse(raw || "{}");
        const msg =
          body.name === "sensor.updated"
            ? body
            : {
                name: "sensor.updated",
                to: "*",
                payload: body.payload ?? body,
              };
        if (!msg.payload || msg.payload.value == null) {
          res.writeHead(400, {
            "content-type": "application/json; charset=utf-8",
          });
          res.end(JSON.stringify({ error: "payload.value required" }));
          return;
        }
        const entry = push(msg);
        res.writeHead(202, {
          "content-type": "application/json; charset=utf-8",
        });
        res.end(JSON.stringify({ ok: true, seq: entry.seq }));
      } catch (e) {
        res.writeHead(400, {
          "content-type": "application/json; charset=utf-8",
        });
        res.end(JSON.stringify({ error: String(e.message || e) }));
      }
      return;
    }

    if (path === "/ingest/sensor/latest" && req.method === "GET") {
      const after = Number(url.searchParams.get("after") || "0");
      const latest = buffer.length ? buffer[buffer.length - 1] : null;
      const newer = buffer.filter((e) => e.seq > after);
      res.writeHead(200, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      });
      res.end(
        JSON.stringify({
          latest: latest && latest.seq > after ? latest : null,
          newer,
          seq,
        }),
      );
      return;
    }

    if (path === "/ingest/sensor/events" && req.method === "GET") {
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-store",
        connection: "keep-alive",
      });
      res.write(`: connected\n\n`);
      sseClients.add(res);
      req.on("close", () => sseClients.delete(res));
      return;
    }

    if (path === "/health" && req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true, seq, buffered: buffer.length }));
      return;
    }

    res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "not found" }));
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      console.log(
        `[vcc-bridge-mqtt] ingest listen http://${host}:${port}/ingest/sensor`,
      );
      resolve({
        server,
        host,
        port,
        push,
        url: `http://${host}:${port}/ingest/sensor`,
        close: () =>
          new Promise((r) => {
            for (const c of sseClients) {
              try {
                c.end();
              } catch {
                /* ignore */
              }
            }
            sseClients.clear();
            server.close(() => r());
          }),
      });
    });
  });
}
