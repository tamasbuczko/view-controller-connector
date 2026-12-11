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

## Remaining (open)

| ID | Item | Notes |
|----|------|--------|
| **A2** | **Bitrate / stutter backpressure (soak)** | Core encoder steps + outbound congestion + DC/HLS trim wired; soak harness: `docs/a2-stutter-soak.md` + `view.html?soak=1` — run **5→30 min** live |
| **A3** | **Embed docs package** | Semver npm release, changelog discipline, cold-dev &lt;4 h exit test; polish [embed-api.md](docs/embed-api.md) |
| **A4** | **Showcase demos to “exit”** | Rehearse [docs/a4-demo-script.md](docs/a4-demo-script.md) (M4, 5 min D1–D3); kiosk polish; gateway `/showcase/` hardening |
| **A6** | **Bridge RTSP scaffold → exit** | [docs/a6-browser-exit.md](docs/a6-browser-exit.md) — real Observer code + View track; then **Path A** native ingest; MQTT `sensor.updated` stub → minimal live |
| **A1** | **Release polish** | Signed Windows MSI, tray peer Kick, diagnosztika zip export |
| **A5** | **Linux parity** | NUC PoC: A1 test PASS on Compose |
| **A7–A8** | TURN option, v1.0 tag | Optional Coturn; acceptance + security CVE scan |

## Suggested next priorities

1. **Close A2** — run `d1/view.html?code=…&soak=1&minutes=30` (§0.1); commit backpressure+soak if PASS; update §7.
2. **A6 browser exit** — follow [docs/a6-browser-exit.md](docs/a6-browser-exit.md) (mint code + Path B `publishMedia` on View).
3. **A4 demó script** — rehearse [docs/a4-demo-script.md](docs/a4-demo-script.md) 3× hideg közönség előtt.
4. **A3 release** — publish `@vcc/core` + versioned artifacts; run cold quickstart timer.
5. **A1 packaging** — `pnpm autopilot:pack` smoke on clean Windows host; MSI/signed backlog.