# A5 — Linux / Docker Compose parity

Windows Autopilot remains primary. Linux parity = same signaling + STUN + HTTPS gateway via Compose on a NUC / stick.

## Files

| Path | Role |
|------|------|
| `apps/autopilot/docker/docker-compose.yml` | Autopilot service + certs volume |
| `apps/autopilot/docker/Dockerfile` | node:22-bookworm-slim build |
| `scripts/a5-compose-check.mjs` | Offline structural smoke (no Docker required) |

## Preflight (any OS)

```powershell
node scripts/a5-compose-check.mjs
# exit 0 = compose + Dockerfile + required ports/env keys present
```

## Run on Linux NUC

```bash
cd /path/to/view_controller-connector
export VCC_LAN_IP=$(hostname -I | awk '{print $1}')
export VCC_ALLOWED_ORIGINS="https://${VCC_LAN_IP}:8443"
docker compose -f apps/autopilot/docker/docker-compose.yml up --build -d
curl -k "https://127.0.0.1:8443/_autopilot/status.json"
```

Open `https://<VCC_LAN_IP>:8443/showcase/` (accept self-signed), mint session, join View + Controller (same A1 checklist as Windows).

## Feature-parity checklist

| Feature | Windows portable | Compose |
|---------|------------------|---------|
| HTTPS gateway :8443 | ✓ | ✓ ports |
| WSS signaling | ✓ | ✓ via gateway |
| LAN STUN :3478/udp | ✓ | ✓ ports |
| Showcase `/showcase/` | ✓ | copied into image |
| Session list default OFF | ✓ | `VCC_ALLOW_SESSION_LIST=0` |
| Kick admin | ✓ | same gateway route |
| Tray UI | ✓ | N/A (use curl / browser admin) |

## PASS (A5 exit)

| Check | Pass |
|-------|------|
| Compose check | `a5-compose-check.mjs` exit 0 |
| Up | `docker compose … up --build` healthy |
| Status | `status.json` phpOk/signaling fields OK |
| A1 join | View + Controller on LAN; media or catalog message OK |
| Tear-down | `docker compose … down` cleans; volume optional |

## Still open (live)

- Signed/hardened appliance image
- NUC soak equal to Windows A2 gate (user/device)
