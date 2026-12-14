# Changelog

All notable changes to this monorepo follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added (A6 — Path A scaffold + MQTT host ingest)

- Path A stub: `apps/bridge/rtsp/src/path-a.mjs`, `docs/a6-path-a.md`, `pnpm bridge:rtsp:path-a`
- MQTT host ingest listen: `BRIDGE_INGEST_LISTEN=1` (`ingest-server.mjs`)
- Showcase `d1/sensor-relay.html` → `session.send`; D1 View shows `sensor.updated`

### Added (A1 / A5 / A7 docs + smoke)

- `docs/a1-release-polish.md` — MSI / tray Kick / diagnostics zip backlog
- `docs/a5-linux-compose.md` + `pnpm a5:compose-check`
- `docs/a7-turn.md` + `docker-compose.turn.yml` Coturn overlay
- Showcase gateway hardening headers (`nosniff`, `SAMEORIGIN`)

### Added (A2 — Wi‑Fi gate + backpressure)

- Signaling heartbeat (5 s ping / 10 s pong) + soft-detach on half-open sockets
- Controller hard-refresh resume (`prepare` wait + mount restore)
- Encoder backpressure: outbound congestion, DC buffer wait, HLS trim (Path B)
- §0.1 soak harness: `docs/a2-stutter-soak.md`, `view.html?soak=1`

### Added (A6 — bridges)

- Path B RTSP: ffmpeg HLS → loopback Controller → `publishMedia` + Docker E2E 11/11
- MQTT bridge: subscribe → catalog `sensor.updated` (+ optional HTTP ingest)
- Checklists: `docs/a6-browser-exit.md`, `docs/a6-mqtt-live.md`

### Added (A3 / A4 docs)

- `docs/embed-api.md` polish, `docs/a3-release.md` cold-dev / publish checklist
- `docs/a4-demo-script.md` — 5‑minute M4 showcase rehearsal
- Host samples: `examples/vanilla`, `examples/php`, `examples/react`
- Offline licence soft-fail: `packages/core/src/licence.ts`, `licence.example.json`

### Added (A1)

- `scripts/pack-autopilot-smoke.mjs` — portable pack layout smoke

## [0.1.0] — 2026-11

### Added (A1 — Autopilot Runtime v0.1)

- `pnpm autopilot` — LAN STUN + signaling + HTTPS/WSS gateway
- Tray/admin health, session list OFF, TLS, `maxPeers`, Kick

### Added (A2 — Connection Autopilot)

- Signaling reconnect + `session.resume`
- Peer mesh ICE restart, `health` events, `exportDiagnostics()`
- Connection health probes (ICE, DataChannel, black-cam)

### Added (core v0.1)

- `@vcc/core` Session SDK — Observer / View / Controller, fail-closed catalog, WebRTC P2P
- `@vcc/ui` demó mountok, `@vcc/signaling`, `apps/demo-php` referencia host

[Unreleased]: https://github.com/example/view-controller-connector/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/example/view-controller-connector/releases/tag/v0.1.0