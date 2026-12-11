# Changelog

All notable changes to this monorepo follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added (A6 — RTSP bridge Path B)

- `apps/bridge/rtsp`: ffmpeg HLS → loopback Controller → `publishMedia`
- Fail-closed join (session code / pair token), `127.0.0.1` + access token
- Config unit tests: `node --test apps/bridge/rtsp/src/config.test.mjs`

### Added (A3 — Embed SDK + docs)

- `docs/quickstart.md`, `docs/catalog-cookbook.md`
- Host samples: `examples/vanilla`, `examples/php`, `examples/react`
- Offline licence soft-fail: `packages/core/src/licence.ts`, `licence.example.json`
- Root scripts: `example:vanilla`, `example:php`, `example:assets`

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