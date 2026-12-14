# A1 — Release polish backlog

Autopilot **runtime scaffold** and `pnpm autopilot:pack:smoke` exist. This doc tracks remaining packaging / ops exit items.

## Done

| Item | Notes |
|------|-------|
| Portable pack | `pnpm autopilot:pack` → zip/folder layout |
| Pack smoke | `pnpm autopilot:pack:smoke` — layout/files gate |
| Admin Kick | `POST /_autopilot/kick` → signaling `/vcc/admin/kick` |
| Diagnostics API | Core `session.exportDiagnostics()` (A2) |

## Remaining

### Signed MSI / exe

- WiX or electron-builder / advanced-installer wrapping the portable pack
- Code-signing cert (EV preferred for SmartScreen)
- Quiet install: signaling + STUN + HTTPS gateway as Windows services **or** tray-managed child processes
- Uninstall cleans certs volume only with explicit flag

### Tray Kick

- Tray menu: **Kick peer** → paste peerId / pick from status.json session list (when list enabled for admin)
- Reuse `POST /_autopilot/kick` body `{ peerId }` or session-scoped admin API
- Fail closed if Autopilot not local / TLS pin mismatch

### Diagnostics zip

- Tray / admin: **Export diagnostics**
- Bundle: `exportDiagnostics()` JSON, last N signaling logs, cert fingerprint, `status.json`, OS/Node versions
- No RTSP passwords / pair tokens in zip (mask like bridge logs)
- Default filename: `vcc-autopilot-diag-YYYYMMDD-HHMM.zip`

### Smoke on clean host

1. Fresh Windows VM, no prior Node global tools beyond pack-bundled runtime
2. `pnpm autopilot:pack` → copy zip → unpack → start
3. Phone + PC join D1; Kick one peer; export diagnostics zip opens in notepad/JSON viewer

## PASS (A1 polish exit)

| Check | Pass |
|-------|------|
| Install | MSI/exe installs without admin elevation *or* documents why admin needed |
| Start | Tray shows healthy; `https://<lan>:8443/_autopilot/status.json` OK |
| Kick | Peer leaves Observer topology |
| Diag | Zip contains diagnostics JSON, no secrets |
| Smoke | Pack smoke + one clean-host join |
