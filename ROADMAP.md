# VCC Autopilot — ROADMAP

Concise status snapshot. Detail: [docs/autopilot-master-plan.md](docs/autopilot-master-plan.md) · [docs/README.md](docs/README.md).

## Completed

| Area | Status |
|------|--------|
| **A2 — Wi‑Fi toggle gate** | **10/10** reconnect passes (≤15 s target); session resume without re-pairing |
| **A2 — Signaling heartbeat** | Server **5 s** WebSocket ping, **10 s** pong timeout (half-open disconnect detection) |
| **A2 — Controller resume** | Hard refresh / transport drop: `ctrlresume1` path — prepare waits for socket; mount restores session |
| **A2 — UX fixes** | Observer empty topology after Reset; showcase **Demo reset** button |
| **A1 — Runtime scaffold** | Windows portable runtime (signaling + LAN STUN + HTTPS gateway), pack script, Docker Compose (A5 scaffold) |
| **A3 — Embed scaffold** | `quickstart.md`, catalog cookbook, `examples/` (vanilla, PHP, React), offline licence soft-fail |
| **A4 — Showcase scaffold** | `apps/showcase/` D1–D3 static HU+EN + vendored `@vcc/core` / UI assets |
| **A6 — RTSP Path B** | ffmpeg HLS → loopback Controller (`publishMedia`) → Autopilot; fail-closed join + localhost token |
| **A6 — Path B gates** | **11/11** automated Docker E2E gates (`docker-compose.rtsp.yml`, `e2e-pathb/verify-full.mjs`) |

v0.1 core (S0–S12) remains DONE per [docs/README.md](docs/README.md).

## Scaffolded (agent-side; live device still open)

| ID | Item | Notes |
|----|------|--------|
| **A6 Path A** | Stub + design | [docs/a6-path-a.md](docs/a6-path-a.md), `pnpm bridge:rtsp:path-a` — refuses until `VCC_PATH_A=1` + wrtc + track adapter |
| **A6 MQTT ingest** | Host → `session.send` | `BRIDGE_INGEST_LISTEN=1` + [d1/sensor-relay.html](apps/showcase/public/d1/sensor-relay.html); View shows `sensor.updated` |
| **A1 polish docs** | MSI / Kick / diag zip | [docs/a1-release-polish.md](docs/a1-release-polish.md) |
| **A5 Compose check** | Offline smoke | `pnpm a5:compose-check` + [docs/a5-linux-compose.md](docs/a5-linux-compose.md) |
| **A7 TURN overlay** | Coturn compose | [docs/a7-turn.md](docs/a7-turn.md), `docker-compose.turn.yml` |
| **A4 gateway** | Showcase headers | `nosniff` / `SAMEORIGIN` on `/showcase/` |

## Remaining (open — mostly live / release)

| ID | Item | Notes |
|----|------|--------|
| **A2** | **Bitrate / stutter soak** | Wired; run **5→30 min** live (`docs/a2-stutter-soak.md`) |
| **A3** | **Embed npm publish** | Registry publish + cold-dev &lt;4 h timer |
| **A4** | **Showcase demó exit** | Rehearse [a4-demo-script.md](docs/a4-demo-script.md) |
| **A6** | **Live bridge confirm** | Path B browser exit; MQTT POST→View on LAN; Path A full impl |
| **A1** | **Signed MSI + tray** | Implement backlog in a1-release-polish |
| **A5** | **Linux NUC PASS** | Compose up + A1 join on device |
| **A7–A8** | TURN live + v1.0 | Wire ICE; acceptance + CVE scan |

## Suggested next priorities (user / device)

1. **A2 soak** — `d1/view.html?code=…&soak=1&minutes=30`
2. **A6 MQTT** — `BRIDGE_INGEST_LISTEN=1` + sensor-relay + View
3. **A6 Path B** — [a6-browser-exit.md](docs/a6-browser-exit.md)
4. **A4 demó** — [a4-demo-script.md](docs/a4-demo-script.md)
5. **A5 NUC** — Compose up after `pnpm a5:compose-check`
6. **A3 publish** — npm + cold quickstart timer