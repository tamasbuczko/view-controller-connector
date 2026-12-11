# VCC Autopilot (A1 + A2 heal)

Egygépes helyszíni runtime: **STUN + signaling + HTTPS/WSS gateway**.

**A2:** kliens oldalon WS reconnect + `session.resume` (20 s grace), PeerMesh ICE restart, `session.on("health")` / `exportDiagnostics()`.

## Indítás

```bash
# repo gyökér
pnpm install
pnpm autopilot
```

Vagy Windows: `apps/autopilot/start.cmd` (dupla katt).

Admin: `https://<LAN-IP>:8443/` — peerek listája + **Kick**, health, RTT.

Opcionális demó oldalak (PHP):

```bash
pnpm --filter @vcc/demo-php start:lan
```

`VCC_LAN_IP=192.168.137.1` hotspothoz. Cert újragenerálás minden LAN IP-re: `VCC_REGEN_CERTS=1`.

## Biztonság (A1 baseline)

- TLS kötelező (nincs HTTP cam path az Autopilot kapun)
- `VCC_ENV=production` a signalingon
- `VCC_ALLOW_SESSION_LIST=0`
- Origin allowlist a HTTPS URL-ekre
- Signaling rate limit (meglévő szerver)

## Config

Másold: `autopilot.example.json` → `autopilot.json` (gitignore ajánlott lokális override-hoz).

Opcionális Site licence: `apps/autopilot/licence.json` (séma: gyökér `licence.example.json`). Hiány / hiba → demo mód, indulás nem áll meg.

## Stop

`Ctrl+C` — gateway + STUN + signaling leáll.
