# A6 — Browser exit checklist (Path B `publishMedia`)

Manual **exit gate** after automated Docker E2E (`apps/autopilot/docker/e2e-pathb/verify-full.mjs`, **11/11** gates). Confirms **Path B** on a **real** Observer session: RTSP → ffmpeg HLS → loopback bridge Controller → `publishMedia` → **View** on Autopilot HTTPS.

Related: [apps/bridge/rtsp/README.md](../apps/bridge/rtsp/README.md) · Docker smoke: [apps/autopilot/docker/README.md](../apps/autopilot/docker/README.md) · Prior gate: [a2-stutter-soak.md](./a2-stutter-soak.md).

## What “exit” means

| Check | Pass |
|-------|------|
| Session | Code minted by a live **Observer** on Autopilot (not `TEST01` unless you created it) |
| Bridge | `pnpm bridge:rtsp` healthy; ffmpeg running; HLS playlist 200 on token URL |
| Controller | Bridge page status pill **`live`** + log contains `publishMedia ok` |
| View | Showcase View shows **IP cam** tile (label `ip-cam` or `BRIDGE_CAM_LABEL`) **alongside** at least one phone cam or D1 control state |
| Duration | Picture stays **stable ≥ 2 min** (stretch to **5 min** if pairing with [A4 demó](./a4-demo-script.md)) |
| Fail-closed | Starting bridge **without** `VCC_SESSION_CODE` / `VCC_PAIR_TOKEN` → process **refuses** (exit 2) |

## Prerequisites

1. **Node 20+**, `pnpm --filter @vcc/core build`, **ffmpeg** on `PATH` (or `FFMPEG_PATH`).
2. **IP camera** with a working RTSP URL (TCP; use `RTSP_TRANSPORT=tcp` if UDP is blocked).
3. **Same Windows host** runs: Autopilot, bridge, and the bridge **Controller browser tab** (HLS is **127.0.0.1** only).
4. **Phone or second machine** for View on LAN — accept the self-signed cert once on `https://<LAN>:8443`.
5. **Browser for Controller:** **Chrome** or **Edge** (Chromium needs hls.js + H.264; Safari/Edge native HLS also OK). Avoid relying on Playwright’s bundled Chromium for manual exit — it may lack codecs (see e2e comment in `verify-full.mjs`).

## Checklist (real session)

Replace `<LAN>` with the IP shown in Autopilot status (e.g. `192.168.1.118`).

### 0 — Autopilot + showcase assets

```powershell
# Terminal A (repo root)
pnpm autopilot
```

If showcase pages were not built recently:

```powershell
pnpm --filter @vcc/showcase run build:assets
```

Open admin / health: `https://<LAN>:8443/` — signaling + gateway should be up.

### 1 — Mint an Observer session code

On the **laptop**:

1. Open `https://<LAN>:8443/showcase/d1/observer.html` (D2/D3 Observer works too).
2. **Activate** the session; copy the **session code** from the rail (e.g. `K7M2NP`).
3. Leave Observer **open** (disconnect policy keeps the session alive).

Optional: open **TV View** early with  
`https://<LAN>:8443/showcase/d1/view.html?code=K7M2NP`  
(or D3 mixed: `.../showcase/d3/view.html?code=...` for scoreboard + cams).

### 2 — Start Path B bridge (same machine as Controller browser)

```powershell
# Terminal B
$env:RTSP_URL = "rtsp://user:pass@192.168.1.50:554/stream1"
$env:VCC_SIGNALING_URL = "wss://<LAN>:8443"
$env:VCC_SESSION_CODE = "K7M2NP"   # code from step 1 — must match active session
$env:BRIDGE_OPEN_BROWSER = "1"     # optional; opens loopback Controller URL
pnpm bridge:rtsp
```

Expected console lines: `RTSP reachable`, `HLS playlist ready`, **`Controller http://127.0.0.1:8791/<token>/controller.html?...`**.

### 3 — Confirm loopback gates (quick)

On the **bridge host** only:

| Probe | Expect |
|-------|--------|
| `http://127.0.0.1:8791/` | **403** (no token) |
| `http://127.0.0.1:8791/<token>/hls/stream.m3u8` | **200**, body starts with `#EXTM3U` |
| Bridge Controller tab | Local `<video>` shows live camera (not black) |

### 4 — Confirm `publishMedia` on Controller

In the **bridge Controller** tab (auto-opened or paste URL from Terminal B):

| UI | Pass |
|----|------|
| Status pill | **`live`** (green) |
| Detail | `publishing ip-cam` (or your `BRIDGE_CAM_LABEL`) |
| Log | `joined as controller`, `publishMedia ok — Views should see IP cam` |

If stuck on **`hls`** / **`join`** / **`publish`**, see [Common failures](#common-failures) below.

### 5 — Confirm View receives the track

On **TV / phone View** (already joined with the same code):

1. Observer topology (or View debug) shows an extra **Controller** peer for the bridge.
2. **Video tile** for the IP cam label appears; frames update (not frozen >2 s).
3. Optional: phone opens `.../showcase/d1/controller.html`, scan QR — **buttons still drive View** while IP cam tile remains (**coexist** with phone cams; bridge catalog allows this).

### 6 — Soak spot-check (2–5 min)

- Controller stays **`live`**; ffmpeg log on Terminal B shows no crash loop.
- View: no continuous black >2 s; optional A2 panel:  
  `.../showcase/d1/view.html?code=...&soak=1&minutes=5` while bridge + phone cams run.

### 7 — Record exit

When all [pass criteria](#what-exit-means) are met:

1. Note LAN IP, browser, RTSP transport, and soak duration in your run log.
2. Update **ROADMAP** A6 browser exit (or master plan §7) — **Path B browser confirm** done; Path A / MQTT remain open.

Docker-only teams: after compose smoke (`verify-rtsp-pathb.mjs`), you still must run this checklist once with **host Chrome/Edge** + **real minted code** — compose cannot replace loopback publish on the operator laptop.

## PASS summary (copy for PR / run log)

```text
A6 Path B browser exit PASS
  session: <CODE> minted showcase/d1 observer
  bridge: pnpm bridge:rtsp + ffmpeg OK
  controller: status=live, publishMedia ok
  view: https://<LAN>:8443/showcase/d1/view.html?code=<CODE> — ip-cam tile + phone control OK
  soak: >= 2 min stable video
```

## Common failures

| Symptom | Likely cause | Fix |
|---------|----------------|-----|
| Bridge exits immediately `VCC_SESSION_CODE or VCC_PAIR_TOKEN required` | No join credential | Set `VCC_SESSION_CODE` to the **active** Observer code |
| `refuse: RTSP probe failed` | Wrong URL, cam offline, UDP blocked | Fix URL; set `RTSP_TRANSPORT=tcp`; ping cam |
| `refuse: ffmpeg not found` | ffmpeg missing | Install ffmpeg or set `FFMPEG_PATH` |
| `refuse: @vcc/core not built` | Stale packages | `pnpm --filter @vcc/core build` |
| Controller **`join`** + `SESSION_NOT_FOUND` / invalid code | Code typo, session not activated, or Observer closed | Re-activate; copy code again; keep Observer tab open |
| Controller **`hls`** / black video | Playlist slow; wrong token; cam not encoding | Wait for Terminal B `HLS playlist ready`; open token URL from bridge log only |
| **`captureStream unsupported`** | Old / embedded browser | Use Chrome or Edge on the bridge host |
| **`live`** on Controller, **no tile on View** | View wrong code; WSS blocked; cert not trusted | Same `code=`; accept HTTPS cert on View device; `VCC_SIGNALING_URL=wss://<LAN>:8443` |
| `ws://` to LAN host rejected | Non-loopback insecure WS | Always **`wss://<LAN>:8443`** through Autopilot (bridge sets this via env) |
| `http://127.0.0.1:8791` from phone | HLS is localhost-only by design | Controller browser must run on **bridge host**; View only needs Autopilot HTTPS |
| Works in Docker E2E, fails on Windows | Session code `TEST01` without minting | Mint a real code in showcase Observer |
| Frequent ffmpeg restart in log | Network jitter to cam | Check cable/Wi‑Fi; reduce cam bitrate if configurable |

## Automated reference (not a substitute for this checklist)

```powershell
docker compose -f apps/autopilot/docker/docker-compose.rtsp.yml up --build
node apps/autopilot/docker/verify-rtsp-pathb.mjs
```

Full gated soak + `publishMedia_to_viewer`: `e2e-pathb` service in the same compose file (`verify-full.mjs`).

## After PASS

- **A6 remaining:** Path A (native Node WebRTC ingest), MQTT `sensor.updated` live path — see [ROADMAP.md](../ROADMAP.md).
- **A4:** Rehearse [5‑minute demó](./a4-demo-script.md) with IP cam tile visible for the media segment.