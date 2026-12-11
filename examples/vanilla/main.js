import { createSession } from "./vendor/core/index.js";
import { buildVccConfig, defaultSignalingUrl } from "/shared-config.mjs";

const sigEl = document.getElementById("sig");
const logEl = document.getElementById("log");
const url = defaultSignalingUrl();
sigEl.textContent = url;

const config = buildVccConfig(url);
const session = createSession(config);
let aka = 0;

function log(line) {
  logEl.textContent += `${line}\n`;
}

session.on("message", (m) => {
  if (m.name === "score.updated") log(`← score ${JSON.stringify(m.payload)}`);
});
session.on("error", (e) => log(`error ${e.code}: ${e.message}`));

document.querySelector("[data-act=go]")?.addEventListener("click", async () => {
  const role = document.getElementById("role").value;
  try {
    await session.prepare();
    if (role === "observer") {
      const { sessionCode } = await session.createAndActivate({ mode: "1-n" });
      document.getElementById("code").value = sessionCode;
      log(`observer · code=${sessionCode}`);
      return;
    }
    const code = document.getElementById("code").value.trim();
    await session.joinWithCode(code, role);
    log(`${role} joined`);
    if (role === "controller") {
      document.querySelector("[data-act=score]").hidden = false;
    }
  } catch (e) {
    log(String(e?.message ?? e));
  }
});

document.querySelector("[data-act=score]")?.addEventListener("click", async () => {
  aka += 1;
  await session.send({ name: "score.updated", to: "*", payload: { aka, ao: 0 } });
  log(`→ score aka=${aka}`);
});