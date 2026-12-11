# VCC Autopilot Showcase (A4)

Lightweight sales / PoC demos: **D1 Control**, **D2 Media**, **D3 Mixed**. Kiosk-friendly dark UI, Hungarian + English labels, `createSession` + `@vcc/ui` mounts (same patterns as `apps/demo-php`).

**5-minute live script:** [docs/a4-demo-script.md](../../docs/a4-demo-script.md) (timed D1→D3 · HU+EN). Background: [autopilot-master-plan.md §4.1](../../docs/autopilot-master-plan.md).

## Prepare assets

From repo root:

```powershell
pnpm --filter @vcc/core build
pnpm --filter @vcc/ui build
pnpm --filter @vcc/showcase run build:assets
```

(`build:assets` copies `packages/core` + `packages/ui` into `public/assets/`.)

## Open demos

### Via Autopilot gateway (recommended on LAN)

```powershell
pnpm autopilot
```

On the laptop (accept the self-signed cert), open:

| Demo | URL (replace host with your LAN IP) |
|------|-------------------------------------|
| Hub | `https://<LAN>:8443/showcase/` |
| D1 desk | `https://<LAN>:8443/showcase/d1/observer.html` |
| D1 TV | `.../showcase/d1/view.html?code=<SESSION>` |
| D1 phones | `.../showcase/d1/controller.html` (×2) |
| D2 desk | `.../showcase/d2/observer.html` |
| D2 view / cam | `.../showcase/d2/view.html` · `.../controller.html` |
| D3 desk | `.../showcase/d3/observer.html` |
| D3 view / roles | `.../showcase/d3/view.html` · `controller-score.html` · `controller-camera.html` |

WSS is **same-origin** through the gateway (`wss://<LAN>:8443`). Override signaling with `?wss=wss://192.168.x.x:8443` on any page if needed.

### Standalone static server (no Autopilot)

```powershell
pnpm --filter @vcc/showcase start
```

Then `http://127.0.0.1:8090/` — set signaling explicitly, e.g. `?wss=ws://127.0.0.1:8787` while signaling runs locally.

## Demo reset

- **Observer** pages: **Demo reset · Új session** → `leave` + `deactivate` + new `createAndActivate`.
- **View / Controller**: **Demo reset** → `leave` + `destroy`, page reload.

## Files

```
apps/showcase/
  README.md
  package.json
  scripts/copy-assets.mjs
  public/
    index.html
    showcase.css
    js/config.mjs, demo-reset.mjs, observer-shell.mjs
    assets/          (generated: core + ui)
    d1/ observer.html, view.html, controller.html
    d2/ observer.html, view.html, controller.html
    d3/ observer.html, view.html, controller-score.html, controller-camera.html
```