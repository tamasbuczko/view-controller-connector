import type { MediaPublication, PairPayload, Session } from "@vcc/core";
import { parsePairUri } from "./parse-pair-uri.js";
import type { QrScanHandle } from "./qr-scan.js";

export type Unmount = () => void;

/** Persist last Controller session code across refresh (phone Wi‑Fi / reload). */
const SESSION_CODE_KEY = "vcc.controller.lastSessionCode";

/** Per-session match board (score + clock) — signaling does not store app state. */
function scoreStateKey(sessionCode: string): string {
  return `vcc.controller.match.${sessionCode.trim().toUpperCase()}`;
}

type StoredMatchState = {
  aka: number;
  ao: number;
  durationSec: number;
  remainingMs: number;
  running: boolean;
  endsAt: number;
  updatedAt: number;
};

function readStoredSessionCode(): string {
  try {
    return (localStorage.getItem(SESSION_CODE_KEY) ?? "").trim().toUpperCase();
  } catch {
    return "";
  }
}

function writeStoredSessionCode(code: string): void {
  const trimmed = code.trim().toUpperCase();
  if (!trimmed) return;
  try {
    localStorage.setItem(SESSION_CODE_KEY, trimmed);
  } catch {
    /* private mode / quota */
  }
  try {
    const url = new URL(location.href);
    if (url.searchParams.get("code")?.toUpperCase() !== trimmed) {
      url.searchParams.set("code", trimmed);
      history.replaceState(null, "", url);
    }
  } catch {
    /* non-browser */
  }
}

function clearStoredSessionCode(): void {
  try {
    localStorage.removeItem(SESSION_CODE_KEY);
  } catch {
    /* ignore */
  }
  try {
    const url = new URL(location.href);
    if (url.searchParams.has("code")) {
      url.searchParams.delete("code");
      history.replaceState(null, "", url);
    }
  } catch {
    /* non-browser */
  }
}

function clearStoredMatchState(sessionCode: string): void {
  const code = sessionCode.trim().toUpperCase();
  if (!code) return;
  try {
    localStorage.removeItem(scoreStateKey(code));
  } catch {
    /* ignore */
  }
}

function readStoredMatchState(sessionCode: string): StoredMatchState | null {
  const code = sessionCode.trim().toUpperCase();
  if (!code) return null;
  try {
    const raw = localStorage.getItem(scoreStateKey(code));
    if (!raw) return null;
    const j = JSON.parse(raw) as Partial<StoredMatchState>;
    const aka = Number(j.aka);
    const ao = Number(j.ao);
    if (!Number.isFinite(aka) || !Number.isFinite(ao)) return null;
    return {
      aka: Math.max(0, Math.floor(aka)),
      ao: Math.max(0, Math.floor(ao)),
      durationSec: Number(j.durationSec) === 60 ? 60 : 90,
      remainingMs: Math.max(0, Number(j.remainingMs) || 90_000),
      running: Boolean(j.running),
      endsAt: Math.max(0, Number(j.endsAt) || 0),
      updatedAt: Number(j.updatedAt) || 0,
    };
  } catch {
    return null;
  }
}

function writeStoredMatchState(
  sessionCode: string,
  match: Omit<StoredMatchState, "updatedAt">,
): void {
  const code = sessionCode.trim().toUpperCase();
  if (!code) return;
  try {
    const payload: StoredMatchState = { ...match, updatedAt: Date.now() };
    localStorage.setItem(scoreStateKey(code), JSON.stringify(payload));
  } catch {
    /* private mode / quota */
  }
}

/** Accept raw code, or Controller deep-link URL with ?code=. */
function extractSessionCode(text: string): string | null {
  const raw = text.trim();
  if (/^[A-Z0-9]{4,8}$/i.test(raw)) return raw.toUpperCase();
  try {
    const u = new URL(raw);
    const code = (u.searchParams.get("code") ?? "").trim().toUpperCase();
    if (/^[A-Z0-9]{4,8}$/.test(code)) return code;
  } catch {
    /* not a URL */
  }
  const m = raw.match(/[?&#]code=([A-Za-z0-9]{4,8})\b/);
  return m ? m[1].toUpperCase() : null;
}

export interface ControllerUiOpts {
  title?: string;
  mode?: "score" | "camera";
  /** If set, join as Controller after mount (competition deep link). */
  autoJoinCode?: string;
  /** Competition host tatami id — next-match advances fixture queue. */
  tatamiId?: string;
  /** After join, collapse join panel for cleaner phone UX. */
  compact?: boolean;
}

export function mountController(
  el: HTMLElement,
  session: Session,
  opts?: ControllerUiOpts,
): Unmount {
  el.innerHTML = "";
  el.dataset.theme = "vcc-demo";
  const mode = opts?.mode ?? "score";

  const root = document.createElement("div");
  root.className = "vcc-controller";
  root.style.cssText =
    "display:grid;gap:1rem;padding:1.5rem;max-width:420px;margin:0 auto;";

  root.innerHTML = `
    <header>
      <div class="vcc-brand" style="font-size:1.75rem">VCC</div>
      <div style="opacity:.75">${opts?.title ?? (mode === "score" ? "Score Controller" : "Camera Controller")}</div>
    </header>
    <div style="opacity:.7" data-status>status: ${session.status}</div>
    <div class="vcc-panel" data-session-strip hidden>
      <div class="vcc-live">SESSION</div>
      <div class="vcc-code" data-live-code style="font-size:1.35rem;margin-top:.35rem">—</div>
      <pre data-live-url style="white-space:pre-wrap;word-break:break-all;font-family:var(--font-mono);font-size:.7rem;opacity:.8;margin:.5rem 0 0"></pre>
      <button type="button" class="vcc-btn secondary" data-act="leave-session" style="margin-top:.75rem;width:100%">Kilépés · Leave session</button>
    </div>
    <div class="vcc-panel" data-join-panel>
      <div class="vcc-live">JOIN</div>
      <select data-sessions style="font:inherit;padding:.5rem;margin-top:.5rem;width:100%;box-sizing:border-box">
        <option value="">— aktív sessionök —</option>
      </select>
      <button type="button" class="vcc-btn secondary" data-act="refresh-sessions" style="margin-top:.5rem">Lista frissítés</button>
      <input data-code placeholder="SESSION KÓD" maxlength="8"
        style="text-transform:uppercase;font:inherit;padding:.6rem;margin-top:.5rem;width:100%;box-sizing:border-box;font-family:var(--font-mono)" />
      <textarea data-uri placeholder="vcc://pair?... (opcionális)" rows="3"
        style="margin-top:.5rem;width:100%;box-sizing:border-box;font-family:var(--font-mono);font-size:.75rem"></textarea>
      <button type="button" class="vcc-btn" data-act="join-code" style="margin-top:.75rem">Kóddal</button>
      <button type="button" class="vcc-btn secondary" data-act="join-uri" style="margin-top:.5rem;margin-left:.35rem">Pair URI</button>
      <button type="button" class="vcc-btn secondary" data-act="scan-qr" style="margin-top:.5rem;margin-left:.35rem">QR scan</button>
      <button type="button" class="vcc-btn secondary" data-act="stop-scan" hidden style="margin-top:.5rem;margin-left:.35rem">Scan stop</button>
      <div data-scan-host style="margin-top:.5rem"></div>
    </div>
    <div data-body></div>
  `;

  const body = root.querySelector("[data-body]") as HTMLElement;
  const statusEl = root.querySelector("[data-status]") as HTMLElement;
  const scanHost = root.querySelector("[data-scan-host]") as HTMLElement;
  const codeInput = root.querySelector("[data-code]") as HTMLInputElement;
  const uriInput = root.querySelector("[data-uri]") as HTMLTextAreaElement;
  const sessionSelect = root.querySelector(
    "[data-sessions]",
  ) as HTMLSelectElement;
  let scanHandle: QrScanHandle | null = null;

  if (mode === "score") {
    body.innerHTML = `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:.75rem">
        <button type="button" data-side="aka" style="background:#c43c22;color:#fff;border:0;padding:1.5rem;font-size:1.15rem;border-radius:2px">AKA +1</button>
        <button type="button" data-side="ao" style="background:#1d4f91;color:#fff;border:0;padding:1.5rem;font-size:1.15rem;border-radius:2px">AO +1</button>
      </div>
      <div data-score style="font-family:var(--font-display);font-size:2rem;margin-top:.75rem">0 — 0</div>
      <div class="vcc-panel" style="margin-top:.85rem;padding:.85rem">
        <div class="vcc-live" style="margin-bottom:.5rem">ÓRA</div>
        <div data-clock style="font-family:var(--font-mono);font-size:2.4rem;letter-spacing:.04em;text-align:center">1:30</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:.5rem;margin-top:.65rem">
          <button type="button" class="vcc-btn secondary" data-act="clock-dur" data-sec="90" disabled>90 mp</button>
          <button type="button" class="vcc-btn secondary" data-act="clock-dur" data-sec="60" disabled>60 mp</button>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:.5rem;margin-top:.5rem">
          <button type="button" class="vcc-btn" data-act="clock-toggle" disabled>Start</button>
          <button type="button" class="vcc-btn secondary" data-act="clock-reset" disabled>Reset</button>
        </div>
      </div>
      <button type="button" class="vcc-btn secondary" data-act="next-match" style="margin-top:.75rem;width:100%" disabled>Következő meccs (0–0)</button>
    `;
  } else {
    body.innerHTML = `
      <button type="button" class="vcc-btn" data-act="cam-start" disabled>Kamera start</button>
      <button type="button" class="vcc-btn secondary" data-act="cam-stop" disabled style="margin-left:.35rem">Stop</button>
      <video data-preview autoplay playsinline muted style="width:100%;margin-top:.75rem;background:#12140f;aspect-ratio:16/9;object-fit:cover"></video>
    `;
  }

  el.append(root);

  const state = { aka: 0, ao: 0 };
  let publication: MediaPublication | null = null;

  /** Match countdown — controller is authority; views tick from endsAt. */
  const clock = {
    durationSec: 90 as 60 | 90,
    remainingMs: 90_000,
    running: false,
    endsAt: 0,
  };
  let clockRaf = 0;
  /** Active session code used as localStorage key for score/clock. */
  let matchCode = "";

  function resolveMatchCode(): string {
    const fromSession = (session.sessionCode ?? "").trim().toUpperCase();
    const fromInput = extractSessionCode(codeInput.value) ?? "";
    const code =
      matchCode ||
      fromSession ||
      readStoredSessionCode() ||
      fromInput ||
      "";
    if (code) matchCode = code;
    return code;
  }

  function persistMatch(): void {
    const code = resolveMatchCode();
    if (!code) return;
    writeStoredMatchState(code, {
      aka: state.aka,
      ao: state.ao,
      durationSec: clock.durationSec,
      remainingMs: remainingNow(),
      running: clock.running,
      endsAt: clock.endsAt,
    });
  }

  function controllerJoinUrl(code: string): string {
    try {
      const u = new URL(location.href);
      u.search = "";
      u.hash = "";
      u.searchParams.set("code", code.trim().toUpperCase());
      return u.toString();
    } catch {
      return code;
    }
  }

  function paintSessionChrome(code: string): void {
    const trimmed = code.trim().toUpperCase();
    if (!trimmed) return;
    writeStoredSessionCode(trimmed);
    const joinUrl = controllerJoinUrl(trimmed);
    const codeNode = root.querySelector("[data-live-code]");
    if (codeNode) codeNode.textContent = trimmed;
    const urlNode = root.querySelector("[data-live-url]");
    if (urlNode) urlNode.textContent = joinUrl;
    const strip = root.querySelector("[data-session-strip]") as HTMLElement | null;
    if (strip) strip.hidden = false;
    // Join form fields — restore the same way as the SESSION strip.
    if (!codeInput.value) codeInput.value = trimmed;
    // Keep an existing pair URI (vcc://pair?…) if user scanned one; otherwise
    // re-derive the controller deep-link under the form.
    const uriRaw = uriInput.value.trim();
    if (!uriRaw || !parsePairUri(uriRaw)) {
      uriInput.value = joinUrl;
    }
  }

  function applyStoredMatch(saved: StoredMatchState): void {
    state.aka = saved.aka;
    state.ao = saved.ao;
    clock.durationSec = saved.durationSec === 60 ? 60 : 90;
    if (saved.running && saved.endsAt > Date.now()) {
      clock.running = true;
      clock.endsAt = saved.endsAt;
      clock.remainingMs = Math.max(0, saved.endsAt - Date.now());
    } else {
      clock.running = false;
      clock.endsAt = 0;
      clock.remainingMs =
        saved.running && saved.endsAt > 0
          ? 0
          : Math.max(0, saved.remainingMs || saved.durationSec * 1000);
    }
  }

  function restoreMatchForCode(code: string): boolean {
    const saved = readStoredMatchState(code);
    if (!saved) return false;
    applyStoredMatch(saved);
    const scoreEl = body.querySelector("[data-score]");
    if (scoreEl) scoreEl.textContent = `${state.aka} — ${state.ao}`;
    paintClock();
    if (clock.running) startClockTick();
    else stopClockTick();
    return true;
  }

  function afterJoined(code: string): void {
    matchCode = code.trim().toUpperCase();
    paintSessionChrome(matchCode);
    restoreMatchForCode(matchCode);
    // Re-broadcast so Views recover score/clock after Controller reload.
    if (mode === "score") {
      pushScore();
      pushClock();
    }
  }

  const unsubs = [
    session.on("status", (s) => {
      statusEl.textContent = `status: ${s}`;
    }),
    session.on("error", (e) => {
      if (e.code === "SIGNALING_DISCONNECT" && e.retryable) {
        statusEl.textContent = "Wi‑Fi / signaling — újracsatlakozás…";
        return;
      }
      statusEl.textContent = `error: ${e.code} — ${e.message}`;
    }),
  ];

  function fmtClock(ms: number): string {
    const s = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${r.toString().padStart(2, "0")}`;
  }

  function remainingNow(): number {
    if (clock.running && clock.endsAt) {
      return Math.max(0, clock.endsAt - Date.now());
    }
    return Math.max(0, clock.remainingMs);
  }

  function paintClock(): void {
    const el = body.querySelector("[data-clock]");
    if (el) el.textContent = fmtClock(remainingNow());
    const toggle = body.querySelector(
      "[data-act=clock-toggle]",
    ) as HTMLButtonElement | null;
    if (toggle) toggle.textContent = clock.running ? "Stop" : "Start";
    body.querySelectorAll("[data-act=clock-dur]").forEach((n) => {
      const btn = n as HTMLButtonElement;
      const selected = Number(btn.dataset.sec) === clock.durationSec;
      btn.classList.toggle("secondary", !selected);
    });
  }

  function pushClock(): void {
    paintClock();
    persistMatch();
    void session.send({
      name: "match.clock",
      to: "*",
      payload: {
        durationSec: clock.durationSec,
        remainingMs: remainingNow(),
        running: clock.running,
        endsAt: clock.running ? clock.endsAt : undefined,
      },
    });
  }

  function stopClockTick(): void {
    if (clockRaf) cancelAnimationFrame(clockRaf);
    clockRaf = 0;
  }

  function tickClock(): void {
    const left = remainingNow();
    paintClock();
    if (clock.running && left <= 0) {
      clock.running = false;
      clock.remainingMs = 0;
      clock.endsAt = 0;
      stopClockTick();
      pushClock();
      statusEl.textContent = "Idő lejárt";
      return;
    }
    if (clock.running) {
      clockRaf = requestAnimationFrame(tickClock);
    }
  }

  function startClockTick(): void {
    stopClockTick();
    if (clock.running) clockRaf = requestAnimationFrame(tickClock);
  }

  async function refreshSessions(): Promise<void> {
    try {
      await session.prepare();
      const list = await session.listSessions();
      const prev = sessionSelect.value;
      sessionSelect.innerHTML =
        '<option value="">— aktív sessionök —</option>';
      for (const s of list) {
        const opt = document.createElement("option");
        opt.value = s.code;
        const peers = s.peerCounts;
        opt.textContent = `${s.code} · ${s.mode} · v${peers.view}/c${peers.controller}/o${peers.observer}`;
        sessionSelect.append(opt);
      }
      if (prev) sessionSelect.value = prev;
    } catch (e) {
      statusEl.textContent = `session list: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  sessionSelect.addEventListener("change", () => {
    if (sessionSelect.value) codeInput.value = sessionSelect.value;
  });

  root
    .querySelector("[data-act=refresh-sessions]")
    ?.addEventListener("click", () => {
      void refreshSessions();
    });

  function hideJoinIfCompact(force = false): void {
    if (opts?.compact || opts?.autoJoinCode || remembered || force) {
      const joinPanel = root.querySelector(
        "[data-join-panel]",
      ) as HTMLElement | null;
      if (joinPanel) joinPanel.hidden = true;
    }
  }

  async function joinController(code: string): Promise<void> {
    const trimmed = extractSessionCode(code) ?? code.trim().toUpperCase();
    if (!trimmed) throw new Error("üres session kód");
    codeInput.value = trimmed;
    // Persist before await so refresh keeps the Join field even if join fails.
    writeStoredSessionCode(trimmed);
    await session.prepare();
    // Prefer silent session.resume after Wi‑Fi / refresh when credentials exist.
    // Failed resume (grace expired) returns false — fall through to joinWithCode
    // so Observer topology gets a live controller again without re-typing the code.
    try {
      if (
        await session.tryRestoreSession({
          sessionCode: trimmed,
          role: "controller",
        })
      ) {
        afterJoined(trimmed);
        statusEl.textContent = `Visszacsatlakozva · ${session.peerId}`;
        enableActions();
        hideJoinIfCompact(true);
        return;
      }
    } catch (e) {
      statusEl.textContent = `resume retry → join: ${e instanceof Error ? e.message : String(e)}`;
    }
    await session.joinWithCode(trimmed, "controller");
    afterJoined(trimmed);
    statusEl.textContent = `Kapcsolódva · ${session.peerId}`;
    enableActions();
    hideJoinIfCompact(true);
  }

  root.querySelector("[data-act=join-code]")?.addEventListener("click", () => {
    void joinController(codeInput.value).catch((e) => {
      statusEl.textContent = `error: ${e instanceof Error ? e.message : String(e)}`;
    });
  });

  root
    .querySelector("[data-act=leave-session]")
    ?.addEventListener("click", () => {
      void leaveSession().catch((e) => {
        statusEl.textContent = `leave: ${e instanceof Error ? e.message : String(e)}`;
      });
    });

  codeInput.addEventListener("change", () => {
    const extracted = extractSessionCode(codeInput.value);
    if (extracted) {
      codeInput.value = extracted;
      writeStoredSessionCode(extracted);
    }
  });

  const remembered = readStoredSessionCode();
  const bootstrapCode = (opts?.autoJoinCode ?? remembered).trim().toUpperCase();
  if (remembered && !codeInput.value) codeInput.value = remembered;

  // Like Observer: await prepare, then resume/join before session.list so a
  // hard refresh does not race prepare() and miss session.resume.
  void (async () => {
    try {
      await session.prepare();
      if (bootstrapCode) {
        if (!codeInput.value) codeInput.value = bootstrapCode;
        matchCode = bootstrapCode;
        paintSessionChrome(bootstrapCode);
        restoreMatchForCode(bootstrapCode);
        await joinController(bootstrapCode);
      } else if (await session.tryRestoreSession({ role: "controller" })) {
        const code = (session.sessionCode ?? "").trim().toUpperCase();
        if (code) {
          codeInput.value = code;
          writeStoredSessionCode(code);
          afterJoined(code);
        }
        statusEl.textContent = `Visszacsatlakozva · ${session.peerId}`;
        enableActions();
        hideJoinIfCompact(true);
      }
    } catch (e) {
      statusEl.textContent = `auto-join: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      void refreshSessions();
    }
  })();

  root.querySelector("[data-act=join-uri]")?.addEventListener("click", () => {
    void (async () => {
      const raw = uriInput.value.trim();
      const payload = parsePairUri(raw) as PairPayload | null;
      if (!payload) {
        statusEl.textContent = "Érvénytelen pair URI";
        return;
      }
      await session.prepare();
      await session.joinWithPairToken(payload);
      const code =
        (session.sessionCode ?? "").trim().toUpperCase() ||
        readStoredSessionCode();
      if (code) afterJoined(code);
      statusEl.textContent = `Kapcsolódva (pair) · ${session.peerId}`;
      enableActions();
    })().catch((e) => {
      statusEl.textContent = `error: ${e instanceof Error ? e.message : String(e)}`;
    });
  });

  root.querySelector("[data-act=scan-qr]")?.addEventListener("click", () => {
    void (async () => {
      try {
        await scanHandle?.stop();
        scanHandle = await import("./qr-scan.js").then((m) =>
          m.startQrScan(scanHost, (text) => {
            uriInput.value = text;
            const payload = parsePairUri(text) as PairPayload | null;
            const code = payload ? null : extractSessionCode(text);
            if (payload) {
              statusEl.textContent = "QR OK — csatlakozás pair URI-val…";
            } else if (code) {
              codeInput.value = code;
              writeStoredSessionCode(code);
              statusEl.textContent = `QR OK — csatlakozás · ${code}`;
            } else {
              statusEl.textContent = "QR beolvasva (nem pair URI / kód)";
            }
            void (async () => {
              try {
                await scanHandle?.stop();
              } catch {
                /* ignore */
              }
              scanHandle = null;
              (
                root.querySelector("[data-act=stop-scan]") as HTMLButtonElement
              ).hidden = true;
              if (!payload && !code) return;
              try {
                if (payload) {
                  await session.prepare();
                  await session.joinWithPairToken(payload);
                  const joinedCode =
                    (session.sessionCode ?? "").trim().toUpperCase() ||
                    readStoredSessionCode();
                  if (joinedCode) afterJoined(joinedCode);
                  statusEl.textContent = `Kapcsolódva (pair) · ${session.peerId}`;
                  enableActions();
                  hideJoinIfCompact(true);
                } else if (code) {
                  await joinController(code);
                }
              } catch (e) {
                statusEl.textContent = `QR join: ${e instanceof Error ? e.message : String(e)}`;
              }
            })();
          }),
        );
        (
          root.querySelector("[data-act=stop-scan]") as HTMLButtonElement
        ).hidden = false;
        statusEl.textContent = "QR scanner aktív";
      } catch (e) {
        statusEl.textContent = `QR scan: ${e instanceof Error ? e.message : String(e)} (HTTPS / permission?)`;
      }
    })();
  });

  root.querySelector("[data-act=stop-scan]")?.addEventListener("click", () => {
    void (async () => {
      await scanHandle?.stop();
      scanHandle = null;
      (
        root.querySelector("[data-act=stop-scan]") as HTMLButtonElement
      ).hidden = true;
      statusEl.textContent = "Scan stopped";
    })();
  });

  function enableActions(): void {
    body
      .querySelectorAll(
        "[data-act=cam-start], [data-side], [data-act=next-match], [data-act=clock-toggle], [data-act=clock-reset], [data-act=clock-dur]",
      )
      .forEach((n) => ((n as HTMLButtonElement).disabled = false));
    paintClock();
  }

  function disableActions(): void {
    body
      .querySelectorAll(
        "[data-act=cam-start], [data-side], [data-act=next-match], [data-act=clock-toggle], [data-act=clock-reset], [data-act=clock-dur], [data-act=cam-stop]",
      )
      .forEach((n) => ((n as HTMLButtonElement).disabled = true));
  }

  async function leaveSession(): Promise<void> {
    const code = resolveMatchCode();
    stopClockTick();
    try {
      await publication?.stop();
    } catch {
      /* ignore */
    }
    publication = null;
    try {
      await session.leave();
    } catch {
      /* best effort */
    }
    if (code) clearStoredMatchState(code);
    clearStoredSessionCode();
    matchCode = "";
    state.aka = 0;
    state.ao = 0;
    clock.running = false;
    clock.endsAt = 0;
    clock.remainingMs = clock.durationSec * 1000;
    const scoreEl = body.querySelector("[data-score]");
    if (scoreEl) scoreEl.textContent = "0 — 0";
    paintClock();
    disableActions();
    codeInput.value = "";
    uriInput.value = "";
    const strip = root.querySelector("[data-session-strip]") as HTMLElement | null;
    if (strip) strip.hidden = true;
    const joinPanel = root.querySelector(
      "[data-join-panel]",
    ) as HTMLElement | null;
    if (joinPanel) joinPanel.hidden = false;
    statusEl.textContent = "Kilépve · Join újra session kóddal";
  }

  function pushScore(): void {
    const score = body.querySelector("[data-score]");
    if (score) score.textContent = `${state.aka} — ${state.ao}`;
    persistMatch();
    void session.send({
      name: "score.updated",
      to: "*",
      payload: { ...state },
    });
    if (opts?.tatamiId) {
      void fetch("/comp/api/bout-action.php", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "score",
          tatamiId: opts.tatamiId,
          aka: state.aka,
          ao: state.ao,
        }),
      }).catch(() => {
        /* host sync best-effort */
      });
    }
  }

  body.querySelectorAll("[data-side]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const side = btn.getAttribute("data-side") as "aka" | "ao";
      state[side] += 1;
      // Resolve/persist immediately on tap — don't wait for send/join side effects.
      resolveMatchCode();
      persistMatch();
      pushScore();
    });
  });

  body.querySelectorAll("[data-act=clock-dur]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (clock.running) return;
      const sec = Number((btn as HTMLElement).dataset.sec) === 60 ? 60 : 90;
      clock.durationSec = sec;
      clock.remainingMs = sec * 1000;
      clock.endsAt = 0;
      pushClock();
      statusEl.textContent = `Óra · ${sec} mp`;
    });
  });

  body.querySelector("[data-act=clock-toggle]")?.addEventListener("click", () => {
    if (clock.running) {
      clock.remainingMs = remainingNow();
      clock.running = false;
      clock.endsAt = 0;
      stopClockTick();
      pushClock();
      statusEl.textContent = `Óra stop · ${fmtClock(clock.remainingMs)}`;
      return;
    }
    const left = remainingNow();
    if (left <= 0) {
      clock.remainingMs = clock.durationSec * 1000;
    }
    clock.endsAt = Date.now() + remainingNow();
    clock.running = true;
    pushClock();
    startClockTick();
    statusEl.textContent = "Óra fut · REC indul a video-refen";
  });

  body.querySelector("[data-act=clock-reset]")?.addEventListener("click", () => {
    clock.running = false;
    clock.remainingMs = clock.durationSec * 1000;
    clock.endsAt = 0;
    stopClockTick();
    pushClock();
    statusEl.textContent = `Óra reset · ${fmtClock(clock.remainingMs)}`;
  });

  body.querySelector("[data-act=next-match]")?.addEventListener("click", () => {
    void (async () => {
      const prevAka = state.aka;
      const prevAo = state.ao;
      const resetClockForNext = () => {
        clock.running = false;
        clock.remainingMs = clock.durationSec * 1000;
        clock.endsAt = 0;
        stopClockTick();
        pushClock();
      };
      if (opts?.tatamiId) {
        try {
          const res = await fetch("/comp/api/bout-action.php", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "next",
              tatamiId: opts.tatamiId,
              aka: prevAka,
              ao: prevAo,
            }),
          });
          const data = (await res.json()) as {
            error?: string;
            done?: boolean;
            competitors?: {
              aka?: { name?: string };
              ao?: { name?: string };
            };
            message?: string;
          };
          if (!res.ok) {
            statusEl.textContent = data.error || "next failed";
            return;
          }
          state.aka = 0;
          state.ao = 0;
          pushScore();
          resetClockForNext();
          if (data.competitors) {
            void session.send({
              name: "match.competitors",
              to: "*",
              payload: data.competitors,
            });
            statusEl.textContent = `Következő: ${data.competitors.aka?.name ?? "AKA"} vs ${data.competitors.ao?.name ?? "AO"}`;
          } else {
            statusEl.textContent = data.message || "Nincs több meccs";
          }
          return;
        } catch (e) {
          statusEl.textContent = `host next: ${e instanceof Error ? e.message : String(e)}`;
          return;
        }
      }
      state.aka = 0;
      state.ao = 0;
      pushScore();
      resetClockForNext();
      statusEl.textContent = "Következő meccs — 0–0";
    })();
  });

  body.querySelector("[data-act=cam-start]")?.addEventListener("click", () => {
    void (async () => {
      try {
        const label = `cam-${session.peerId ?? crypto.randomUUID().slice(0, 8)}`;
        publication = await session.publishMedia({
          kind: "camera",
          label,
        });
        const preview = body.querySelector(
          "[data-preview]",
        ) as HTMLVideoElement | null;
        if (preview && publication.stream) {
          preview.setAttribute("playsinline", "");
          preview.muted = true;
          preview.srcObject = publication.stream;
          await preview.play().catch(() => undefined);
        }
        (
          body.querySelector("[data-act=cam-stop]") as HTMLButtonElement
        ).disabled = false;
        (
          body.querySelector("[data-act=cam-start]") as HTMLButtonElement
        ).disabled = true;
        const live = publication.stream
          ?.getVideoTracks()
          .some((t) => t.readyState === "live");
        statusEl.textContent = live
          ? `LIVE · ${publication.id}`
          : `camera track not live · ${publication.id}`;
      } catch (e) {
        statusEl.textContent = `camera: ${e instanceof Error ? e.message : String(e)}`;
      }
    })();
  });

  body.querySelector("[data-act=cam-stop]")?.addEventListener("click", () => {
    void (async () => {
      await publication?.stop();
      publication = null;
      const preview = body.querySelector(
        "[data-preview]",
      ) as HTMLVideoElement | null;
      if (preview) preview.srcObject = null;
      (body.querySelector("[data-act=cam-start]") as HTMLButtonElement).disabled =
        false;
      (body.querySelector("[data-act=cam-stop]") as HTMLButtonElement).disabled =
        true;
      statusEl.textContent = "Stopped";
    })();
  });

  paintClock();

  return () => {
    stopClockTick();
    void scanHandle?.stop();
    for (const off of unsubs) off();
    el.innerHTML = "";
  };
}
