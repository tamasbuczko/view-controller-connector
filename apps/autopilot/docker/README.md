# Autopilot Docker (A5) + RTSP Path B (A6)

Linux parity for the one-machine runtime (signaling + STUN + HTTPS).

```bash
# repo root — set LAN IP phones will use
set VCC_LAN_IP=192.168.1.10
set VCC_ALLOWED_ORIGINS=https://192.168.1.10:8443
docker compose -f apps/autopilot/docker/docker-compose.yml up --build
```

Admin: `https://<VCC_LAN_IP>:8443/`

## A6 Path B (ffmpeg in container — not on host)

`rtsp://127.0.0.1/nope` is **unsuitable**. Compose uses MediaMTX + ffmpeg `testsrc`:

```powershell
docker compose -f apps/autopilot/docker/docker-compose.rtsp.yml up --build
# HTTP/HLS/token smoke (after bridge healthy):
node apps/autopilot/docker/verify-rtsp-pathb.mjs
```

- Test RTSP: `rtsp://mediamtx:8554/test`
- Bridge HLS/controller: `http://127.0.0.1:8791/<BRIDGE_ACCESS_TOKEN>/`
- Default token: `dockertesttoken01`
- `VCC_SESSION_CODE=TEST01` only works after an Observer **creates** that code (or replace with a real minted code)

Controller publishMedia still needs a browser on the host opening the token URL (loopback publish of container port 8791).

## Checklist vs Windows

| Feature | Windows `pnpm autopilot` | Docker |
|---------|--------------------------|--------|
| HTTPS/WSS :8443 | yes | yes |
| STUN :3478/udp | yes | yes (publish UDP) |
| Session list OFF | yes | yes |
| Kick / maxPeers | yes | yes |
| ffmpeg RTSP bridge | host ffmpeg or refuse | `Dockerfile.bridge` |
| PHP demó proxy | needs host PHP | optional later |

**Exit (A5):** ugyanaz a smoke mint Windowson — status.json zöld, join kóddal.
