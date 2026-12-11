import type { ConnectionMode, Session, TopologySnapshot } from "@vcc/core";
import { clearQrCanvas, renderQrCanvas } from "./qr.js";

export type Unmount = () => void;

export interface ObserverUiOpts {
  title?: string;
  /**
   * Relative page name for Controller deep-link QR (default: controller.html
   * beside the current observer.html). D3 may pass controller-score.html.
   */
  controllerJoinPath?: string;
}

/** Session-join QR for phones — not pairing.mint (that needs a View first). */
function buildControllerJoinQr(
  sessionCode: string,
  controllerJoinPath?: string,
): { uri: string; code: string } {
  const code = sessionCode.trim().toUpperCase();
  try {
    const u = new URL(location.href);
    const leaf = controllerJoinPath?.trim() || "controller.html";
    if (/[^/]+\.html$/i.test(u.pathname)) {
      u.pathname = u.pathname.replace(/[^/]+$/i, leaf);
    } else {
      const base = u.pathname.endsWith("/") ? u.pathname : `${u.pathname}/`;
      u.pathname = `${base}${leaf}`;
    }
    u.search = "";
    u.hash = "";
    u.searchParams.set("code", code);
    return { uri: u.toString(), code };
  } catch {
    return { uri: code, code };
  }
}

export function mountObserver(
  el: HTMLElement,
  session: Session,
  opts?: ObserverUiOpts,
): Unmount {
  el.innerHTML = "";
  el.dataset.theme = "vcc-demo";

  const root = document.createElement("div");
  root.className = "vcc-observer vcc-observer-layout";

  const header = document.createElement("header");
  header.innerHTML = `<div class="vcc-brand" style="font-size:2rem">VCC</div>
    <div style="opacity:.75">${opts?.title ?? "Observer"}</div>`;

  const statusWrap = document.createElement("div");
  statusWrap.className = "vcc-status-wrap";
  statusWrap.innerHTML = `<div class="vcc-status-line" data-live-line></div>`;

  const modeEl = document.createElement("div");
  modeEl.className = "vcc-panel";
  modeEl.innerHTML = `<div class="vcc-live">MODE</div>
    <select data-mode style="font:inherit;padding:.5rem;margin-top:.5rem;width:100%;max-width:220px">
      <option value="1-1">1-1</option>
      <option value="1-n">1-n</option>
      <option value="n-1">n-1</option>
      <option value="n-n" selected>n-n</option>
    </select>`;

  const codeEl = document.createElement("div");
  codeEl.className = "vcc-panel";
  codeEl.innerHTML = `<div class="vcc-live">SESSION</div><div class="vcc-code" data-code>—</div>
    <div data-inline-qr class="vcc-panel" hidden style="margin-top:.75rem;padding:.75rem">
      <div class="vcc-live" data-qr-title>CONTROLLER JOIN QR</div>
      <div data-qr-host style="min-height:1px"></div>
      <pre data-uri style="white-space:pre-wrap;word-break:break-all;font-family:var(--font-mono);font-size:.75rem;margin:.5rem 0 0"></pre>
      <button type="button" class="vcc-btn secondary" data-act="copy-uri" style="margin-top:.5rem">URI másolása</button>
      <p style="opacity:.65;font-size:.85rem;margin:.5rem 0 0" data-qr-hint>Telefon kamera: nyisd a Controller oldalt.</p>
    </div>
    <button type="button" class="vcc-btn" data-act="activate" style="margin-top:1rem">Aktiválás</button>
    <button type="button" class="vcc-btn secondary" data-act="copy" style="margin-top:1rem;margin-left:.5rem">Kód másolása</button>
    <button type="button" class="vcc-btn secondary" data-act="mint-controller" style="margin-top:1rem;margin-left:.5rem">QR (Controller)</button>
    <button type="button" class="vcc-btn secondary" data-act="mint-view" style="margin-top:1rem;margin-left:.5rem">QR (első View)</button>
    <button type="button" class="vcc-btn secondary" data-act="mint-group" style="margin-top:1rem;margin-left:.5rem">QR (cameras group)</button>
    <button type="button" class="vcc-btn secondary" data-act="hide-qr" style="margin-top:1rem;margin-left:.5rem">QR elrejt</button>`;

  const qrEl = codeEl.querySelector("[data-inline-qr]") as HTMLElement;

  const left = document.createElement("div");
  left.style.cssText = "display:grid;gap:1.25rem";

  const topoEl = document.createElement("div");
  topoEl.className = "vcc-panel";
  topoEl.innerHTML = `<div class="vcc-live">TOPOLOGY</div><div data-topo-list style="display:grid;gap:.5rem;margin-top:.75rem"></div><pre data-topo style="white-space:pre-wrap;font-family:var(--font-mono);font-size:.75rem;opacity:.65;margin-top:.75rem">—</pre>`;

  const statusEl = document.createElement("div");
  statusEl.style.opacity = "0.7";
  statusEl.textContent = `status: ${session.status}`;
  statusWrap.append(statusEl);

  left.append(modeEl, codeEl);
  root.append(header, statusWrap, left, topoEl);
  el.append(root);

  let lastTarget: { type: "view"; viewId: string } | { type: "group"; groupId: string } | null =
    null;
  /** Local Controller join QR (session code / deep link) — not pairing.mint. */
  let controllerJoinQr = false;

  function resolveSessionCode(): string {
    const candidates = [
      session.sessionCode ?? "",
      codeEl.querySelector("[data-code]")?.textContent ?? "",
      document.querySelector("[data-showcase-code]")?.textContent ?? "",
    ];
    for (const raw of candidates) {
      const t = raw.trim().toUpperCase();
      if (t && t !== "—" && t !== "-" && /^[A-Z0-9]{4,8}$/.test(t)) return t;
    }
    return "";
  }

  function setQrChrome(
    title: string,
    hint: string,
  ): void {
    const titleEl = qrEl.querySelector("[data-qr-title]");
    const hintEl = qrEl.querySelector("[data-qr-hint]");
    if (titleEl) titleEl.textContent = title;
    if (hintEl) hintEl.textContent = hint;
  }

  function revealQrPanel(): void {
    qrEl.hidden = false;
    qrEl.removeAttribute("hidden");
    qrEl.style.display = "block";
    try {
      qrEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
    } catch {
      /* ignore */
    }
  }

  function mirrorQrToRail(uri: string, sourceHost: HTMLElement): void {
    const rail = document.getElementById("qr-hint");
    if (!rail) return;
    rail.replaceChildren();
    const title = document.createElement("div");
    title.textContent = "Controller join QR";
    title.style.cssText =
      "font-size:.72rem;letter-spacing:.06em;text-transform:uppercase;opacity:.7;margin-bottom:.35rem";
    rail.append(title);
    const src = sourceHost.querySelector(
      "canvas[data-vcc-qr]",
    ) as HTMLCanvasElement | null;
    if (src) {
      const clone = document.createElement("canvas");
      clone.width = src.width;
      clone.height = src.height;
      clone.getContext("2d")?.drawImage(src, 0, 0);
      clone.style.cssText =
        "display:block;width:min(100%,220px);background:#fff;border-radius:2px";
      rail.append(clone);
    }
    const pre = document.createElement("pre");
    pre.textContent = uri;
    pre.style.cssText =
      "white-space:pre-wrap;word-break:break-all;font-size:.65rem;opacity:.75;margin:.5rem 0 0;font-family:var(--showcase-mono,monospace)";
    rail.append(pre);
  }

  async function paintQr(host: HTMLElement, uri: string): Promise<void> {
    try {
      await renderQrCanvas(host, uri, { size: 240 });
    } catch (err) {
      statusEl.textContent = `QR render: ${err instanceof Error ? err.message : String(err)}`;
      // Fallback: still show scannable text / link even if canvas fails.
      const fallback = document.createElement("div");
      fallback.style.cssText =
        "margin-top:.75rem;padding:.75rem;background:#fff;color:#12140f;font-family:var(--font-mono);font-size:.9rem;word-break:break-all";
      fallback.textContent = uri;
      host.replaceChildren(fallback);
    }
  }

  function showLocalQr(uri: string, title: string, hint: string): void {
    const host = qrEl.querySelector("[data-qr-host]") as HTMLElement;
    controllerJoinQr = true;
    lastTarget = null;
    setQrChrome(title, hint);
    revealQrPanel();
    const uriNode = qrEl.querySelector("[data-uri]");
    if (uriNode) uriNode.textContent = uri;
    void paintQr(host, uri).then(() => mirrorQrToRail(uri, host));
  }

  const unsubs = [
    session.on("status", (s) => {
      statusEl.textContent = `status: ${s}`;
      const line = statusWrap.querySelector("[data-live-line]");
      line?.classList.toggle("is-live", s === "active");
    }),
    session.on("topology", (t) => renderTopo(t)),
    session.on("peerJoined", () => {
      /* topology refresh animates peers */
    }),
    session.on("pairingQr", (e) => {
      const host = qrEl.querySelector("[data-qr-host]") as HTMLElement;
      if (!e.visible) {
        if (!controllerJoinQr) {
          qrEl.hidden = true;
          qrEl.style.display = "none";
          clearQrCanvas(host);
        }
        return;
      }
      controllerJoinQr = false;
      setQrChrome(
        "PAIRING QR",
        "Olvasd be Controllerrel, vagy másold a pair URI mezőbe.",
      );
      revealQrPanel();
      const uriNode = qrEl.querySelector("[data-uri]");
      if (uriNode) uriNode.textContent = e.payload.uri;
      if (e.payload.uri) {
        void paintQr(host, e.payload.uri);
      }
    }),
    session.on("error", (e) => {
      statusEl.textContent = `error: ${e.code} — ${e.message}`;
    }),
  ];

  function renderTopo(t: TopologySnapshot): void {
    const list = topoEl.querySelector("[data-topo-list]");
    if (list) {
      list.innerHTML = "";
      for (const p of t.peers) {
        const row = document.createElement("div");
        row.className = "vcc-peer";
        row.style.cssText =
          "display:flex;justify-content:space-between;gap:.5rem;border-bottom:1px solid var(--vcc-line);padding:.35rem 0";
        row.innerHTML = `<span>${p.role}</span><span style="font-family:var(--font-mono);font-size:.8rem;color:var(--vcc-signal)">${p.id.slice(0, 8)}</span>`;
        list.append(row);
      }
    }
    const pre = topoEl.querySelector("[data-topo]");
    if (!pre) return;
    // Idle / post-reset: same placeholder as initial mount (not empty JSON).
    if (!t.peers.length) {
      pre.textContent = "—";
      return;
    }
    pre.textContent = JSON.stringify(t, null, 2);
  }

  qrEl.querySelector("[data-act=copy-uri]")?.addEventListener("click", () => {
    const uri = qrEl.querySelector("[data-uri]")?.textContent ?? "";
    if (uri) void navigator.clipboard.writeText(uri);
  });

  function paintActiveSession(sessionCode: string, label: string): void {
    const codeNode = codeEl.querySelector("[data-code]");
    if (codeNode) codeNode.textContent = sessionCode;
    const rail = document.querySelector("[data-showcase-code]");
    if (rail) rail.textContent = sessionCode;
    renderTopo(session.getTopology());
    statusEl.textContent = `${label} · ${session.peerId ?? ""}`;
    const line = statusWrap.querySelector("[data-live-line]");
    line?.classList.toggle("is-live", session.status === "active");
  }

  codeEl.querySelector("[data-act=activate]")?.addEventListener("click", () => {
    void (async () => {
      const mode = (modeEl.querySelector("[data-mode]") as HTMLSelectElement)
        .value as ConnectionMode;
      await session.prepare();
      const { sessionCode } = await session.createAndActivate({ mode });
      paintActiveSession(sessionCode, "Aktív");
    })().catch((e) => {
      statusEl.textContent = `activate: ${e instanceof Error ? e.message : String(e)}`;
    });
  });

  // Refresh / tab restore: soft-detached Observer must session.resume so
  // topology (observer + controllers) repaints. Without this, mount starts
  // empty while the phone Controller stays on the old session.
  void (async () => {
    try {
      await session.prepare();
      if (await session.tryRestoreSession({ role: "observer" })) {
        const code = (session.sessionCode ?? "").trim().toUpperCase();
        paintActiveSession(code || "—", "Visszacsatlakozva");
        return;
      }
    } catch (e) {
      statusEl.textContent = `restore: ${e instanceof Error ? e.message : String(e)}`;
    }
  })();

  codeEl.querySelector("[data-act=copy]")?.addEventListener("click", () => {
    const code = codeEl.querySelector("[data-code]")?.textContent ?? "";
    if (code && code !== "—") void navigator.clipboard.writeText(code);
  });

  codeEl
    .querySelector("[data-act=mint-controller]")
    ?.addEventListener("click", () => {
      const code = resolveSessionCode();
      if (!code) {
        statusEl.textContent = "Nincs session kód — előbb Aktiválás.";
        setQrChrome("CONTROLLER JOIN QR", "Előbb Aktiválás — majd QR (Controller).");
        revealQrPanel();
        const uriNode = qrEl.querySelector("[data-uri]");
        if (uriNode) uriNode.textContent = "(nincs aktív session kód)";
        clearQrCanvas(qrEl.querySelector("[data-qr-host]") as HTMLElement);
        return;
      }
      const { uri } = buildControllerJoinQr(code, opts?.controllerJoinPath);
      showLocalQr(
        uri,
        "CONTROLLER JOIN QR",
        "Telefon kamera: nyisd a Controller oldalt. Vagy Controller QR scan / gépeld a kódot.",
      );
      statusEl.textContent = `Controller QR · ${code}`;
    });

  codeEl.querySelector("[data-act=mint-view]")?.addEventListener("click", () => {
    const topo = session.getTopology();
    const view = topo.peers.find((p) => p.role === "view");
    if (!view) {
      statusEl.textContent = "Nincs View a sessionben — előbb joinoljon egy View.";
      return;
    }
    controllerJoinQr = false;
    lastTarget = { type: "view", viewId: view.id };
    session.showPairingQr(lastTarget);
  });

  codeEl
    .querySelector("[data-act=mint-group]")
    ?.addEventListener("click", () => {
      void (async () => {
        const topo = session.getTopology();
        const views = topo.peers.filter((p) => p.role === "view").map((p) => p.id);
        if (views.length < 1) {
          statusEl.textContent = "Legalább 1 View kell a grouphoz.";
          return;
        }
        await session.defineGroup("cameras", views);
        controllerJoinQr = false;
        lastTarget = { type: "group", groupId: "cameras" };
        session.showPairingQr(lastTarget);
      })();
    });

  codeEl.querySelector("[data-act=hide-qr]")?.addEventListener("click", () => {
    if (lastTarget) session.hidePairingQr(lastTarget);
    controllerJoinQr = false;
    qrEl.hidden = true;
    qrEl.style.display = "none";
    clearQrCanvas(qrEl.querySelector("[data-qr-host]") as HTMLElement);
    const rail = document.getElementById("qr-hint");
    if (rail) {
      rail.textContent =
        "Controller join QR / pairing QR appears in the VCC Observer panel →";
    }
  });

  return () => {
    for (const off of unsubs) off();
    el.innerHTML = "";
  };
}
