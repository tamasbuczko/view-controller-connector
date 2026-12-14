import { createServer } from "node:https";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { join, dirname, extname, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import httpProxy from "http-proxy";

const __dirname = dirname(fileURLToPath(import.meta.url));
const adminHtml = readFileSync(join(__dirname, "admin.html"), "utf8");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
};

function serveShowcaseFile(url, res, showcaseRoot) {
  if (!showcaseRoot) return false;
  let pathOnly = url.split("?")[0];
  if (pathOnly === "/showcase" || pathOnly === "/showcase/") {
    pathOnly = "/showcase/index.html";
  }
  if (!pathOnly.startsWith("/showcase/")) return false;

  const rel = pathOnly.slice("/showcase/".length) || "index.html";
  const safe = normalize(rel).replace(/^(\.\.(\/|\\|$))+/, "");
  const rootAbs = resolve(showcaseRoot);
  const fileAbs = resolve(join(showcaseRoot, safe));
  if (!fileAbs.startsWith(rootAbs)) {
    res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return true;
  }
  if (!existsSync(fileAbs) || statSync(fileAbs).isDirectory()) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not found");
    return true;
  }
  const ext = extname(fileAbs).toLowerCase();
  res.writeHead(200, {
    "content-type": MIME[ext] || "application/octet-stream",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "x-frame-options": "SAMEORIGIN",
  });
  createReadStream(fileAbs).pipe(res);
  return true;
}

/**
 * HTTPS entry: admin + optional PHP proxy + WSS → local signaling.
 * Autopilot mode: TLS required (no HTTP listener).
 */
export function startGateway(opts) {
  const {
    port,
    host = "0.0.0.0",
    cert,
    key,
    phpTarget,
    sigTarget,
    getStatus,
    signalingPort,
    showcaseRoot,
  } = opts;

  const proxy = httpProxy.createProxyServer({ xfwd: true, ws: true });
  proxy.on("proxyReq", (proxyReq, req) => {
    const originalHost = req.headers.host;
    if (originalHost) {
      proxyReq.setHeader("Host", originalHost);
      proxyReq.setHeader("X-Forwarded-Host", originalHost);
    }
    proxyReq.setHeader("X-Forwarded-Proto", "https");
    proxyReq.setHeader("X-Forwarded-Port", String(port));
  });
  proxy.on("error", (err, _req, res) => {
    console.error("[autopilot:gateway]", err.message);
    if (res && typeof res.writeHead === "function" && !res.headersSent) {
      res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
      res.end("Bad gateway");
    }
  });

  async function readBody(req) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    return Buffer.concat(chunks);
  }

  const server = createServer({ cert, key }, async (req, res) => {
    const url = req.url || "/";

    if (url.startsWith("/_autopilot/status.json")) {
      const body = JSON.stringify(await getStatus());
      res.writeHead(200, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      });
      res.end(body);
      return;
    }

    if (url.startsWith("/_autopilot/kick") && req.method === "POST") {
      try {
        const raw = await readBody(req);
        const upstream = await fetch(
          `http://127.0.0.1:${signalingPort}/vcc/admin/kick`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: raw,
          },
        );
        const text = await upstream.text();
        res.writeHead(upstream.status, {
          "content-type": "application/json; charset=utf-8",
        });
        res.end(text);
      } catch (e) {
        res.writeHead(502, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: String(e.message || e) }));
      }
      return;
    }

    if (
      url === "/" ||
      url === "/_autopilot" ||
      url === "/_autopilot/" ||
      url.startsWith("/_autopilot/admin")
    ) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(adminHtml);
      return;
    }

    if (serveShowcaseFile(url, res, showcaseRoot)) return;

    const phpOk = await getStatus().then((s) => s.phpOk).catch(() => false);
    if (phpOk) {
      proxy.web(req, res, { target: phpTarget, changeOrigin: false });
      return;
    }

    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(adminHtml);
  });

  server.on("upgrade", (req, socket, head) => {
    proxy.ws(req, socket, head, { target: sigTarget, changeOrigin: false });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.removeListener("error", reject);
      resolve({
        server,
        close: () =>
          new Promise((res) => {
            server.close(() => res());
          }),
      });
    });
  });
}
