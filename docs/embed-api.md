# Embed útmutató (hostoknak)

A **teljes típusos szerződés:** [api-surface.md](api-surface.md).  
Ez a lap a PHP / bármely host **bekötési mintája**.

**Új fejlesztőknek:** [quickstart.md](quickstart.md) (`pnpm autopilot` vagy lokál signaling).  
**Üzenet minták:** [catalog-cookbook.md](catalog-cookbook.md).  
**Példák:** [`examples/vanilla`](../examples/vanilla), [`examples/php`](../examples/php), [`examples/react`](../examples/react).  
**Release checklist:** [a3-release.md](a3-release.md).

**Licence (Site key, offline):** másold [`licence.example.json`](../licence.example.json) → `licence.json`. Hiányzó / érvénytelen → **demo mód** (console warn, session fut). Opcionálisan: `licence: { … }` a `createSession` configban.

## Runtime URL-ek

| Környezet | Signaling | Showcase |
|-----------|-----------|----------|
| Autopilot LAN | `wss://<LAN-IP>:8443` | `https://<LAN-IP>:8443/showcase/` |
| Lokál demó | `ws://127.0.0.1:8787` | `pnpm showcase` / demo-php |

Telefonon fogadd el a self-signed certet, mielőtt WSS/join megy.

## Minimális PHP minta

```php
<?php
$config = [
  'signaling' => ['adapter' => 'websocket', 'url' => 'wss://192.168.1.10:8443'],
  'media' => [
    'transport' => 'p2p',
    'iceServers' => [['urls' => 'stun:192.168.1.10:3478']],
  ],
  'allowedModes' => ['1-1', '1-n', 'n-1', 'n-n'],
  'defaultMode' => 'n-n',
  'disconnectPolicy' => 'observer+view+self-leave',
  'groupTemplates' => [
    ['id' => 'cameras', 'maxMembers' => 4],
    ['id' => 'scoreboard', 'maxMembers' => 1],
  ],
  'catalog' => [
    ['name' => 'score.updated', 'type' => 'state', 'delivery' => 'reliable'],
    ['name' => 'match.competitors', 'type' => 'state'],
    ['name' => 'camera.live', 'type' => 'event'],
    ['name' => 'sensor.updated', 'type' => 'state', 'delivery' => 'reliable'],
  ],
  'featureConflict' => [
    'camera.live' => 'media-exclusive',
    'score.updated' => 'last-write-wins',
    'sensor.updated' => 'last-write-wins',
  ],
];
?>
<script>window.__VCC_CONFIG__ = <?= json_encode($config, JSON_UNESCAPED_UNICODE) ?>;</script>
<script type="module">
  import { createSession } from '/assets/vcc-core.js';
  import { mountObserver } from '/assets/vcc-ui.js';
  const session = createSession(window.__VCC_CONFIG__);
  await session.prepare();
  mountObserver(document.querySelector('#app'), session);
</script>
```

Vanilla / npm:

```js
import { createSession } from "@vcc/core";
const session = createSession(window.__VCC_CONFIG__);
await session.prepare();
const { sessionCode } = await session.createAndActivate({ mode: "1-n" });
```

## Szerep oldalak

| Route (demó / showcase) | Mount |
|-------------------------|--------|
| Observer | `mountObserver` |
| View scoreboard / video-ref | `mountView` + `variant` |
| Controller score / camera | `mountController` + `variant` |
| Showcase D1–D3 | `apps/showcase/public/d1…d3/` Autopilot `/showcase/` alatt |

Saját UI: ne mountolj; `session.on(...)` + Session API.

## Session lifecycle (A2)

| Esemény | Teendő |
|---------|--------|
| Wi‑Fi / tab drop | Soft-detach + `session.resume` (persistált resume token) |
| Hard refresh (Observer/Controller) | `tryRestoreSession` / auto-join stored code |
| Szándékos kilépés | `leave()` / Observer `deactivate` / showcase Reset |
| Health | `session.on("health", …)` — ICE, black-cam, `backpressureStep` |
| Diagnosztika | `session.exportDiagnostics()` — token nélkül |

## Média

```js
await session.publishMedia({
  kind: "camera",
  track,
  stream,
  label: "phone",
  to: "*",
});
session.on("track", (e) => { /* attach e.track to <video> */ });
```

IP cam: [a6-browser-exit.md](a6-browser-exit.md) (Path B). Sensor bridge: [a6-mqtt-live.md](a6-mqtt-live.md).

## Fail-closed

- `send({ name })` nincs a `catalog`-ban → `NAME_NOT_IN_CATALOG`
- Új domain üzenet = catalog bővítés a **host configban**, nem core fork
- Session list Autopiloton alapból **ki** (`VCC_ALLOW_SESSION_LIST=0`) — join kóddal / QR-rel
