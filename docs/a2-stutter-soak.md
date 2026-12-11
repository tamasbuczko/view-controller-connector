# A2 §0.1 stutter soak

Closes ROADMAP priority **Close A2** after Wi‑Fi 10/10 + heartbeat + encoder backpressure.

## Criteria (master plan §0.1)

| Check | Pass |
|-------|------|
| Media stutter | Estimated **p95 frame gap &lt; 200 ms** over the soak window |
| Black cam | **No** continuous black/stall longer than **2 s** |
| Session | Still **active** at end |
| Duration | **5 min** smoke · **30 min** full close |

Backpressure is expected to step up under load and ease when the link recovers; see `health.peers[].backpressureStep` / `outboundCongested`.

## Prerequisites

1. Autopilot running (heartbeat verbose OK).
2. Uncommitted backpressure changes built into showcase `assets/core` (or committed + rebuilt).
3. Observer session active; Controller publishing camera (phone or RTSP Path B).
4. D1 View joined with the session code.

## Run

Open on the View machine (same LAN):

```text
https://<laptop>:8443/showcase/d1/view.html?code=XXXX&soak=1&minutes=5
```

Full close:

```text
…/view.html?code=XXXX&soak=1&minutes=30
```

A floating **A2 STUTTER SOAK** panel shows live p95 / black streak / backpressure step. On completion it logs `RESULT PASS|FAIL` and stores `localStorage["vcc.a2.stutterSoak.last"]`.

Optional: `session.exportDiagnostics()` from the console for an anonymized snapshot mid-soak.

## Pass → next

1. Commit backpressure + soak harness if not already.
2. Mark A2 soak done in `ROADMAP.md` / master plan §7.
3. Proceed to **A6 browser exit** (real Observer code + Path B `publishMedia` confirm).
