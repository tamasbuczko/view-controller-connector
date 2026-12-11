import { clearObserverSession } from "./demo-reset.mjs";

function findObserverStatusEl() {
  const root = document.querySelector(".vcc-observer");
  if (!root) return null;
  for (const el of root.querySelectorAll("div")) {
    const t = (el.textContent || "").trim();
    if (
      /^(status:|Aktív|Visszacsatlakoz|Reset|Kinull|error:)/i.test(t) ||
      t.startsWith("activate:") ||
      t.startsWith("restore:")
    ) {
      return el;
    }
  }
  return null;
}

/** Mirror session code into kiosk rail + wire Reset (no new session). */
export function wireObserverShell(session, opts = {}) {
  const codeBox = document.querySelector("[data-showcase-code]");
  const resetBtn = document.querySelector("[data-demo-reset]");

  const syncCode = () => {
    const fromUi = document.querySelector(".vcc-code[data-code]")?.textContent;
    const code = session.sessionCode || (fromUi && fromUi !== "—" ? fromUi : "");
    if (codeBox) codeBox.textContent = code || "—";
  };

  const paintEmpty = () => {
    const codeNode = document.querySelector(".vcc-code[data-code]");
    if (codeNode) codeNode.textContent = "—";
    if (codeBox) codeBox.textContent = "—";
    // Match mount-observer initial markup: line list empty + pre "—",
    // not a JSON dump of an empty TopologySnapshot.
    const topoPre = document.querySelector("[data-topo]");
    if (topoPre) topoPre.textContent = "—";
    const topoList = document.querySelector("[data-topo-list]");
    if (topoList) topoList.innerHTML = "";
    const qr = document.querySelector("[data-inline-qr]");
    if (qr) {
      qr.hidden = true;
      qr.style.display = "none";
    }
    const rail = document.getElementById("qr-hint");
    if (rail) {
      rail.textContent =
        "Controller join QR / pairing QR appears in the VCC Observer panel →";
    }
    const statusEl = findObserverStatusEl();
    if (statusEl) statusEl.textContent = "Reset · kész Aktiválásra";
    document.querySelector("[data-live-line]")?.classList.remove("is-live");
  };

  session.on("status", syncCode);
  session.on("topology", () => {
    syncCode();
  });
  syncCode();

  resetBtn?.addEventListener("click", () => {
    void (async () => {
      resetBtn.disabled = true;
      try {
        await clearObserverSession(session);
        paintEmpty();
      } catch (e) {
        console.error(e);
        const statusEl = findObserverStatusEl();
        if (statusEl) {
          statusEl.textContent = `Reset: ${e instanceof Error ? e.message : String(e)}`;
        }
      } finally {
        resetBtn.disabled = false;
      }
    })();
  });
}
