import { createReadStream, existsSync, statSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { spawn } from "node:child_process";

const root = dirname(fileURLToPath(import.meta.url));
const examplesRoot = join(root, "..");
const repo = join(examplesRoot, "..");
const port = Number(process.env.VCC_EXAMPLE_PORT ?? 8091);

const copy = join(examplesRoot, "scripts/copy-core.mjs");
spawn("node", [copy], { stdio: "inherit", shell: true }).on("exit", (code) => {
  if (code !== 0) process.exit(code ?? 1);
  listen();
});

const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".json": "application/json",
};

function listen() {
  createServer((req, res) => {
    let path = req.url?.split("?")[0] ?? "/";
    if (path === "/") path = "/index.html";
    let file = join(root, path);
    if (path === "/shared-config.mjs") {
      file = join(examplesRoot, "shared-config.mjs");
    }
    if (!existsSync(file) || statSync(file).isDirectory()) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    res.writeHead(200, { "Content-Type": mime[extname(file)] ?? "text/plain" });
    createReadStream(file).pipe(res);
  }).listen(port, "127.0.0.1", () => {
    console.log(`vanilla example http://127.0.0.1:${port}/`);
    console.log(`with autopilot use wss on :8443 (see docs/quickstart.md)`);
    console.log(`repo: ${repo}`);
  });
}