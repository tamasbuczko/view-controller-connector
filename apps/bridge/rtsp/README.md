# VCC Bridge — RTSP → WebRTC (A6)

Bring an **IP camera (RTSP)** into a VCC session as a **Controller/camera** peer.

## Architecture (Path B — implemented)

```text
  [ IP cam ]
      | RTSP (tcp)
      v
  [ ffmpeg ] --HLS--> [ loopback HTTP 127.0.0.1 + access token ]
                            |
                            v
                   [ Controller page ]
                      createSession → joinWithCode
                      video.captureStream → publishMedia
                            |
                            v
                   [ Autopilot / VCC Views ]
```

**Path A** (native Node WebRTC publish without a browser) remains future work.

## Security gates

| Gate | Behavior |
|------|----------|
| Join | **Refuse** start without `VCC_SESSION_CODE` or `VCC_PAIR_TOKEN` |
| Signaling | `ws://` only on loopback; LAN must use Autopilot `wss://` |
| HLS / UI | Bound to **127.0.0.1** only; random path token; no open listing |
| Logs | RTSP userinfo masked |
| Publish | Controller waits for decoded frames (no black-cam publish) |

## Requirements

- Node 20+
- `pnpm --filter @vcc/core build`
- **ffmpeg** on `PATH` or `FFMPEG_PATH`
- Running Autopilot (`pnpm autopilot`) + an Observer session code
- Browser on the **same machine** (Edge/Safari play HLS most reliably)

## Run

```powershell
# Terminal A
pnpm autopilot

# Terminal B — create Observer session in showcase/demo, copy code
$env:RTSP_URL = "rtsp://user:pass@192.168.1.50:554/stream1"
$env:VCC_SIGNALING_URL = "wss://192.168.1.118:8443"
$env:VCC_SESSION_CODE = "ABC123"
$env:BRIDGE_OPEN_BROWSER = "1"   # optional
pnpm bridge:rtsp
```

Optional env:

| Variable | Default | Meaning |
|----------|---------|---------|
| `RTSP_TRANSPORT` | `tcp` | RTSP transport |
| `BRIDGE_HLS_PORT` | `8791` | Loopback port |
| `VCC_STUN_URL` | derived from signaling host | ICE STUN |
| `VCC_ICE_HOST_FILTER` | empty | LAN ICE prefix filter |
| `BRIDGE_CAM_LABEL` | `ip-cam` | Track label |
| `BRIDGE_ACCESS_TOKEN` | random | Override URL token |
| `FFMPEG_PATH` | auto | ffmpeg binary |
| `BRIDGE_OPEN_BROWSER` | `1` | Open controller URL |

## Tests

```powershell
node --test apps/bridge/rtsp/src/config.test.mjs
```

## Exit criteria (A6)

1 IP cam visible on a View next to phone cams for a 5-minute showcase segment.

- **Manual browser exit (real Observer code):** [docs/a6-browser-exit.md](../../../docs/a6-browser-exit.md) — checklist + PASS/FAIL.
- **MQTT sensors:** [docs/a6-mqtt-live.md](../../../docs/a6-mqtt-live.md).
- **Automated gates:** `apps/autopilot/docker/e2e-pathb/verify-full.mjs` (Docker).
- Background: [docs/autopilot-master-plan.md](../../../docs/autopilot-master-plan.md) § A6.
