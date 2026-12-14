# A6 — Path A (native Node RTSP → WebRTC)

**Path B** (done): ffmpeg → HLS → browser Controller → `publishMedia`.  
**Path A** (this doc): **no browser** — Node process joins as Controller and publishes a WebRTC track from RTSP.

## Why it is hard

`@vcc/core` PeerMesh expects `RTCPeerConnection` + `MediaStreamTrack`. In Node that requires a native WebRTC stack (e.g. `wrtc` / `@roamhq/wrtc`), plus an RTSP demux/decode pipeline into a track (GStreamer, ffmpeg → raw frames → custom track, or mediasoup-worker). Windows binary support is fragile; Autopilot remains **Windows-first**, so Path B stays the supported demó path.

## Target architecture

```text
  [ IP cam RTSP ]
        |
     ffmpeg / GStreamer
        |
  [ Node Path A agent ]
     createSession → joinWithCode(controller)
     RTCPeerConnection (wrtc) → publishMedia(track)
        |
  [ Autopilot Views ]
```

## Scaffold in repo

| Piece | Status |
|-------|--------|
| `apps/bridge/rtsp/src/path-a.mjs` | Stub CLI — probes RTSP/ffmpeg, **refuses** until `VCC_PATH_A=1` and a WebRTC native module resolve |
| Path B | Production demó path |
| This doc | Design + enablement checklist |

## Enablement checklist (future)

1. `pnpm add wrtc` (or `@roamhq/wrtc`) under `apps/bridge/rtsp` — verify Windows + Linux builds.
2. Implement RTSP → `MediaStreamTrack` adapter (spike separately).
3. Reuse Path B fail-closed env: `VCC_SESSION_CODE`, `VCC_SIGNALING_URL` (wss), masked RTSP logs.
4. Gate: View sees IP cam **without** opening `controller.html`.
5. Keep Path B as fallback when native module missing.

## Run stub today

```powershell
$env:RTSP_URL = "rtsp://…"
$env:VCC_SESSION_CODE = "ABC123"
$env:VCC_SIGNALING_URL = "wss://192.168.1.10:8443"
node apps/bridge/rtsp/src/path-a.mjs
# Expected: refuse with clear next steps (unless VCC_PATH_A=1 + wrtc installed)
```

## PASS (Path A exit)

| Check | Pass |
|-------|------|
| Join | Controller peer in Observer topology without browser UI |
| Media | View shows IP cam track |
| Fail-closed | No session code → exit ≠ 0 |
| Fallback | Missing wrtc → Path B instructions printed |
