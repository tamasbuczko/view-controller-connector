# Gyorsindítás — embed (`@vcc/core`)

~50 sor: **Observer** session → **View** csatlakozás → **Controller** üzenet.  
Signaling: `pnpm autopilot` (HTTPS/WSS) vagy helyi `ws://127.0.0.1:8787`.

## 1. Build + runtime

```powershell
pnpm install
pnpm --filter @vcc/core build
pnpm autopilot
# másik terminál (demó host, opcionális):
pnpm --filter @vcc/demo-php start:lan
```

Autopilot admin: `https://<LAN-IP>:8443/`. Telefonon fogadd el a self-signed certet.

## 2. Minimális catalog (minden oldalon ugyanaz!)

```js
const catalog = [
  { name: "score.updated", type: "state", delivery: "reliable" },
];
export const vccConfig = {
  signaling: { adapter: "websocket", url: "wss://192.168.137.1:8443" },
  media: { transport: "p2p" },
  allowedModes: ["1-1", "1-n", "n-1", "n-n"],
  defaultMode: "1-n",
  disconnectPolicy: "observer+view+self-leave",
  groupTemplates: [{ id: "main", maxMembers: 8 }],
  catalog,
  featureConflict: { "score.updated": "last-write-wins" },
};
```

Fail-closed: nincs catalogban a `name` → `NAME_NOT_IN_CATALOG`.

## 3. Observer — session + kód

```js
import { createSession } from "@vcc/core";
const obs = createSession(vccConfig);
await obs.prepare();
const { sessionCode } = await obs.createAndActivate({ mode: "1-n" });
console.log("session code:", sessionCode);
```

## 4. View — kóddal

```js
const view = createSession(vccConfig);
await view.prepare();
await view.joinWithCode(sessionCode, "view");
view.on("message", (m) => {
  if (m.name === "score.updated") console.log("score", m.payload);
});
```

## 5. Controller — küldés

```js
const ctl = createSession(vccConfig);
await ctl.prepare();
await ctl.joinWithCode(sessionCode, "controller");
await ctl.pair({ /* pairToken a View QR-ből vagy Observer UI */ });
await ctl.send({
  name: "score.updated",
  to: "*",
  payload: { aka: 1, ao: 0 },
});
```

## További

- [catalog-cookbook.md](catalog-cookbook.md) — 5 domain üzenet minta  
- [embed-api.md](embed-api.md) — PHP / host  
- `examples/vanilla` · `examples/php` · `examples/react`  
- Licence: másold `licence.example.json` → `licence.json`; hibás fájl → **demo mód** (warn).