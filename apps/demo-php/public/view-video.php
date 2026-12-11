<?php
declare(strict_types=1);
$config = require __DIR__ . '/config.php';
$code = isset($_GET['code']) ? strtoupper(trim((string) $_GET['code'])) : '';
$tatami = isset($_GET['tatami']) ? (string) $_GET['tatami'] : '';
?><!DOCTYPE html>
<html lang="hu">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>VCC Video Ref</title>
  <?php require __DIR__ . '/partials/fonts.php'; ?>
  <link rel="stylesheet" href="/assets/ui/theme.css" />
  <style>
    body { margin: 0; }
    .ref-layout {
      margin-top: .35rem;
      display: flex;
      flex-direction: column;
      gap: .45rem;
      min-height: 0;
    }
    .cam-board {
      display: grid;
      grid-template-columns: 1fr 1fr;
      grid-template-rows: 1fr 1fr;
      gap: .35rem;
      width: 100%;
      max-height: min(62vh, 720px);
      aspect-ratio: 16 / 9;
      background: #0a0b09;
      border: 1px solid color-mix(in srgb, var(--vcc-ink) 18%, transparent);
    }
    .cam-board.is-focus {
      grid-template-columns: 1fr;
      grid-template-rows: 1fr;
    }
    .cam-board.is-focus .cam-slot:not(.is-zoomed) { display: none; }
    .cam-slot {
      position: relative;
      min-height: 0;
      background: #12140f;
      overflow: hidden;
      cursor: pointer;
    }
    .cam-slot .cam-label {
      position: absolute;
      left: .4rem;
      top: .3rem;
      z-index: 1;
      font-family: var(--font-mono);
      font-size: .65rem;
      opacity: .55;
      color: #fff;
      pointer-events: none;
    }
    .cam-slot video {
      width: 100%;
      height: 100%;
      /* portrait phones letterbox inside the tile — no page scroll */
      object-fit: contain;
      display: block;
      background: #12140f;
    }
    .transport {
      display: none;
      flex-wrap: wrap;
      gap: .5rem;
      align-items: center;
      padding: .5rem .6rem;
      background: color-mix(in srgb, var(--vcc-ink) 6%, transparent);
      border: 1px solid color-mix(in srgb, var(--vcc-ink) 16%, transparent);
    }
    .transport.is-on { display: flex; }
    .transport input[type="range"] {
      flex: 1 1 12rem;
      min-width: 8rem;
      accent-color: var(--vcc-live, #c43c22);
    }
    .transport .t-time {
      font-family: var(--font-mono);
      font-size: .8rem;
      opacity: .85;
      min-width: 7.5rem;
    }
    .bar { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
    .rec { color: var(--vcc-live); font-family: var(--font-mono); font-size: .85rem; }
    .rec[data-on="1"]::before { content: "● "; animation: vcc-pulse 1.2s ease-in-out infinite; }
    @media (prefers-reduced-motion: reduce) {
      .rec[data-on="1"]::before { animation: none; }
    }
    @keyframes vcc-pulse { 50% { opacity: .35; } }
    #live-host {
      position: fixed;
      left: -9999px;
      top: 0;
      width: 4px;
      height: 4px;
      overflow: hidden;
      opacity: 0;
      pointer-events: none;
    }
  </style>
</head>
<body>
  <div id="app"></div>
  <?php require __DIR__ . '/partials/importmap.php'; ?>
  <script>
    window.__VCC_CONFIG__ = <?= json_encode($config, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) ?>;
    window.__VCC_AUTO_CODE__ = <?= json_encode($code, JSON_UNESCAPED_UNICODE) ?>;
    window.__VCC_TATAMI__ = <?= json_encode($tatami, JSON_UNESCAPED_UNICODE) ?>;
  </script>
  <script type="module">
    import { createSession } from "/assets/core/index.js";
    import { mountView } from "/assets/ui/index.js";

    const content = document.createElement("div");
    content.innerHTML = `<div class="vcc-live" style="text-align:center">VIDEO REF · 4 CAM</div>
      <div class="rec" id="rec" data-on="0">REC off</div>
      <div class="vcc-status" id="rec-status" style="font-size:.85rem;opacity:.85;min-height:1.2em"></div>
      <div class="ref-layout" id="layout">
        <div class="cam-board" id="tiles"></div>
        <div class="transport" id="transport" aria-label="Visszajátszás">
          <button type="button" class="vcc-btn" id="tr-play">Play</button>
          <button type="button" class="vcc-btn secondary" id="tr-pause">Pause</button>
          <input type="range" id="tr-seek" min="0" max="1000" value="0" step="1" />
          <span class="t-time" id="tr-time">0:00 / 0:00</span>
          <button type="button" class="vcc-btn secondary" id="tr-slow">0.5×</button>
          <button type="button" class="vcc-btn secondary" id="tr-1x">1×</button>
          <button type="button" class="vcc-btn secondary" id="tr-grid">4 cam</button>
          <button type="button" class="vcc-btn secondary" id="tr-live">Élő nézet</button>
        </div>
      </div>
      <div id="live-host" aria-hidden="true"></div>
      <div class="bar" role="toolbar">
        <button type="button" class="vcc-btn" id="rec-start">REC start (meccs)</button>
        <button type="button" class="vcc-btn" id="btn-review">Visszajátszás</button>
        <button type="button" class="vcc-btn secondary" id="btn-archive">Meccs vége · archív</button>
        <button type="button" class="vcc-btn secondary" id="rec-stop">REC stop</button>
      </div>
      <p class="vcc-status" style="font-size:.75rem;opacity:.65;margin-top:.35rem">
        Visszajátszás = REC szünet · Élő nézet = REC folytatás · álló cam letterbox · Meccs vége = archív
      </p>`;

    const session = createSession(window.__VCC_CONFIG__);
    mountView(document.getElementById("app"), session, {
      title: "Video Ref View",
      contentEl: content,
      autoJoinCode: window.__VCC_AUTO_CODE__ || undefined,
      kiosk: Boolean(window.__VCC_AUTO_CODE__),
    });

    const tiles = content.querySelector("#tiles");
    const liveHost = content.querySelector("#live-host");
    const transport = content.querySelector("#transport");
    const recEl = content.querySelector("#rec");
    const statusEl = content.querySelector("#rec-status");
    const seekEl = content.querySelector("#tr-seek");
    const timeEl = content.querySelector("#tr-time");
    const slotEls = [];
    const videos = new Map();
    let replay = null;
    let recStarted = false;
    let reviewMode = false;
    let seekDragging = false;
    let rafClock = 0;
    let zoomedSlot = -1;
    let liveBoutId = "";

    for (let i = 0; i < 4; i++) {
      const slot = document.createElement("div");
      slot.className = "cam-slot";
      slot.dataset.slot = String(i);
      slot.innerHTML = `<span class="cam-label">CAM ${i + 1}</span>`;
      slot.addEventListener("click", () => toggleZoom(i));
      tiles.append(slot);
      slotEls.push(slot);
    }

    // Poll host for live bout id (archive link)
    async function refreshLiveBout() {
      const tatami = window.__VCC_TATAMI__;
      if (!tatami) return;
      try {
        const res = await fetch(`/comp/api/tatami.php?id=${encodeURIComponent(tatami)}`);
        const data = await res.json();
        liveBoutId = data.liveBout?.id || "";
      } catch {
        /* ignore */
      }
    }
    void refreshLiveBout();
    setInterval(() => void refreshLiveBout(), 5000);

    function setStatus(msg, isError) {
      statusEl.textContent = msg || "";
      statusEl.style.color = isError ? "var(--vcc-danger, #c44)" : "";
    }

    function errMsg(e) {
      return e?.message || e?.code || String(e);
    }

    function fmt(sec) {
      if (!Number.isFinite(sec) || sec < 0) sec = 0;
      const s = Math.floor(sec % 60);
      const m = Math.floor(sec / 60);
      return `${m}:${String(s).padStart(2, "0")}`;
    }

    function previewVideos() {
      return [...videos.values()].filter((v) => v.srcObject);
    }

    function rebindLive(video) {
      const stream = video.srcObject;
      if (stream) {
        video.srcObject = null;
        video.srcObject = stream;
      }
      video.muted = true;
      video.playsInline = true;
      video.setAttribute("playsinline", "");
      void video.play().catch(() => {});
    }

    function clearBoardVideos() {
      for (const slot of slotEls) {
        for (const child of [...slot.children]) {
          if (child.tagName === "VIDEO") child.remove();
        }
        slot.classList.remove("is-zoomed");
      }
      tiles.classList.remove("is-focus");
      zoomedSlot = -1;
    }

    function placeLiveBoard() {
      clearBoardVideos();
      liveHost.replaceChildren();
      const list = previewVideos();
      list.forEach((video, i) => {
        rebindLive(video);
        if (i < 4) slotEls[i].append(video);
      });
    }

    /** Keep live sinks decoding for REC while review shows replay in slots. */
    function parkLiveForReview() {
      liveHost.replaceChildren();
      for (const video of previewVideos()) {
        rebindLive(video);
        liveHost.append(video);
      }
    }

    function toggleZoom(slotIndex) {
      if (zoomedSlot === slotIndex) {
        tiles.classList.remove("is-focus");
        slotEls[slotIndex].classList.remove("is-zoomed");
        zoomedSlot = -1;
        return;
      }
      for (const s of slotEls) s.classList.remove("is-zoomed");
      zoomedSlot = slotIndex;
      slotEls[slotIndex].classList.add("is-zoomed");
      tiles.classList.add("is-focus");
    }

    async function startRecFromPreviews() {
      if (reviewMode) exitReview();
      placeLiveBoard();
      const list = previewVideos();
      if (!list.length) throw new Error("nincs élő preview — telefonon Camera Start");
      for (const v of list) rebindLive(v);
      await new Promise((resolve) => {
        const t0 = Date.now();
        const tick = () => {
          if (list.some((v) => v.readyState >= 2 && v.videoWidth > 0)) {
            resolve();
            return;
          }
          if (Date.now() - t0 > 5000) resolve();
          else requestAnimationFrame(tick);
        };
        tick();
      });
      if (!list.some((v) => v.videoWidth > 0)) {
        throw new Error("nincs képkocka — Camera Stop/Start a telefonon");
      }
      await session.startLocalRecording({
        windowSeconds: 1800,
        videos: previewVideos(),
        rotateQuarterTurns: 0,
      });
      recStarted = true;
      setStatus(`REC meccs · ${previewVideos().length} cam`);
    }

    function stopClock() {
      if (rafClock) cancelAnimationFrame(rafClock);
      rafClock = 0;
    }

    function tickTransport() {
      if (!replay) return;
      if (!seekDragging) {
        const vids = replay.getVideos();
        const v = vids[0];
        const durMs = replay.getDurationMs() || 1;
        const cur = v && Number.isFinite(v.currentTime) ? v.currentTime : 0;
        // Map playlist wall time roughly via first video + index unknown — use currentTime of active
        seekEl.max = String(durMs);
        const approx = Math.min(durMs, Math.floor(cur * 1000));
        if (!seekDragging) seekEl.value = String(approx);
        timeEl.textContent = `${fmt(approx / 1000)} / ${fmt(durMs / 1000)}`;
      }
      rafClock = requestAnimationFrame(tickTransport);
    }

    async function enterReview() {
      try {
        if (replay) {
          replay.close();
          replay = null;
        }
        setStatus("REC leáll, replay betöltése…");
        // Stops REC and opens archives (REC resumes only on Élő nézet)
        replay = await session.openReplay({});
        recStarted = false;
        let vids = replay.getVideos?.() || [];
        if (!vids.length && replay.getElement() instanceof HTMLVideoElement) {
          vids = [replay.getElement()];
        }
        if (!vids.length) {
          setStatus("Replay: üres — várj pár mp-et REC után", true);
          replay.close();
          replay = null;
          return;
        }
        reviewMode = true;
        parkLiveForReview();
        clearBoardVideos();
        vids.forEach((v, i) => {
          if (i < 4) slotEls[i].append(v);
        });
        transport.classList.add("is-on");
        await new Promise((r) => setTimeout(r, 200));
        await replay.seek(0);
        try {
          await replay.play();
        } catch (pe) {
          setStatus("Play hiba: " + errMsg(pe) + " — próbáld a cam controls ▶", true);
        }
        const durMs = Math.max(1, replay.getDurationMs());
        seekEl.max = String(durMs);
        seekEl.value = "0";
        stopClock();
        tickTransport();
        setStatus(`Replay · ${fmt(durMs / 1000)} · REC szünetel`);
      } catch (err) {
        setStatus("Replay: " + errMsg(err), true);
        reviewMode = false;
        transport.classList.remove("is-on");
        placeLiveBoard();
      }
    }

    async function exitReview() {
      stopClock();
      replay?.close();
      replay = null;
      reviewMode = false;
      transport.classList.remove("is-on");
      placeLiveBoard();
      // Continue same bout recording
      try {
        await session.startLocalRecording({
          windowSeconds: 1800,
          videos: previewVideos(),
          rotateQuarterTurns: 0,
          continueBout: true,
        });
        recStarted = true;
        setStatus("Élő nézet · REC folytatódik");
      } catch (err) {
        setStatus("Élő OK, REC: " + errMsg(err) + " — nyomj REC start", true);
      }
    }

    async function archiveBout() {
      try {
        await refreshLiveBout();
        if (!liveBoutId) {
          setStatus("Nincs élő meccs (desk: indíts küzdelmet)", true);
          return;
        }
        if (reviewMode) exitReview();
        setStatus("Archív: felvétel lezárása…");
        await session.stopLocalRecording();
        recStarted = false;

        // Re-open finalize path: stop already archived in LocalRecorder;
        // export via a fresh openReplay then read blobs from object URLs is fragile.
        // Instead download via openReplay videos' src before close.
        const r = await session.openReplay({});
        const vids = r.getVideos?.() || [];
        const fd = new FormData();
        fd.append("tatamiId", window.__VCC_TATAMI__ || "");
        fd.append("boutId", liveBoutId);
        let n = 0;
        for (let i = 0; i < vids.length; i++) {
          const src = vids[i].src;
          if (!src) continue;
          const blob = await fetch(src).then((res) => res.blob());
          if (blob.size < 64) continue;
          fd.append(`cam${i}`, blob, `cam${i + 1}.webm`);
          n++;
        }
        r.close();
        if (!n) {
          setStatus("Archív: nincs menthető cam fájl", true);
          return;
        }
        const res = await fetch("/comp/api/archive-bout.php", {
          method: "POST",
          body: fd,
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "archive failed");
        setStatus(
          `Archív OK · ${data.aka?.name || "AKA"} vs ${data.ao?.name || "AO"} · következő meccshez REC start`,
        );
        placeLiveBoard();
      } catch (err) {
        setStatus("Archív: " + errMsg(err), true);
      }
    }

    session.on("recording", (e) => {
      recEl.dataset.on = e.active ? "1" : "0";
      recEl.textContent = e.active ? "REC" : "REC off";
      if (e.active) setStatus("Felvétel fut (meccs)");
    });

    session.on("error", (e) => setStatus(errMsg(e), true));

    // Score controller clock Start → meccs megy: auto REC (reviewből is kilép)
    session.on("message", (m) => {
      if (m.name !== "match.clock" || !m.payload?.running) return;
      if (recStarted) return;
      void (async () => {
        try {
          if (reviewMode) await exitReview();
          else await startRecFromPreviews();
        } catch (err) {
          setStatus("Óra Start → REC: " + errMsg(err), true);
        }
      })();
    });

    session.on("track", (e) => {
      let video = videos.get(e.publicationId);
      if (!video) {
        video = document.createElement("video");
        video.autoplay = true;
        video.playsInline = true;
        video.muted = true;
        video.setAttribute("playsinline", "");
        video.dataset.pub = e.publicationId;
        videos.set(e.publicationId, video);
      }
      video.srcObject = e.stream;
      void video.play().catch(() => {});
      if (!reviewMode) placeLiveBoard();
      else parkLiveForReview();
      setStatus(`Cam · ${previewVideos().length}/4`);
      if (!recStarted && !reviewMode) {
        void startRecFromPreviews().catch((err) => {
          setStatus("REC start: " + errMsg(err), true);
        });
      }
    });

    session.on("trackEnded", (publicationId) => {
      const video = videos.get(publicationId);
      if (video) {
        video.srcObject = null;
        video.remove();
        videos.delete(publicationId);
      }
      if (!reviewMode) placeLiveBoard();
    });

    content.querySelector("#rec-start").onclick = () => {
      void startRecFromPreviews().catch((err) => {
        setStatus("REC: " + errMsg(err), true);
      });
    };
    content.querySelector("#rec-stop").onclick = () => {
      void session.stopLocalRecording();
      recStarted = false;
    };
    content.querySelector("#btn-review").onclick = () => void enterReview();
    content.querySelector("#btn-archive").onclick = () => void archiveBout();

    content.querySelector("#tr-play").onclick = () => {
      void (async () => {
        if (!replay) return;
        try {
          await replay.seek(Number(seekEl.value) || 0);
          await replay.play();
          setStatus("Lejátszás…");
        } catch (e) {
          setStatus("Play: " + errMsg(e), true);
        }
      })();
    };
    content.querySelector("#tr-pause").onclick = () => replay?.pause();
    content.querySelector("#tr-slow").onclick = () => replay?.setRate(0.5);
    content.querySelector("#tr-1x").onclick = () => replay?.setRate(1);
    content.querySelector("#tr-grid").onclick = () => {
      tiles.classList.remove("is-focus");
      for (const s of slotEls) s.classList.remove("is-zoomed");
      zoomedSlot = -1;
    };
    content.querySelector("#tr-live").onclick = () => void exitReview();

    seekEl.addEventListener("pointerdown", () => {
      seekDragging = true;
      replay?.pause();
    });
    seekEl.addEventListener("pointerup", () => {
      seekDragging = false;
    });
    seekEl.addEventListener("input", () => {
      const ms = Number(seekEl.value) || 0;
      void replay?.seek(ms);
      const dur = (replay?.getDurationMs() || 0) / 1000;
      timeEl.textContent = `${fmt(ms / 1000)} / ${fmt(dur)}`;
    });

    window.addEventListener("keydown", (ev) => {
      const tag = (ev.target && ev.target.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (ev.key === "Escape" && reviewMode) {
        ev.preventDefault();
        if (zoomedSlot >= 0) content.querySelector("#tr-grid").click();
        else exitReview();
      } else if (ev.key === " " && reviewMode) {
        ev.preventDefault();
        const v = replay?.getVideos?.()?.[0];
        if (v && !v.paused) replay.pause();
        else {
          replay?.seek(Number(seekEl.value) || 0);
          replay?.play();
        }
      }
    });
  </script>
</body>
</html>
