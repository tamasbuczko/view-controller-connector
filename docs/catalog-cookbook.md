# Catalog cookbook — 5 példa üzenet

A VCC **fail-closed**: minden `session.send({ name })` előtt a `name` szerepeljen a host `VccConfig.catalog`-ban.  
Wire forma: [message-protocol.md](message-protocol.md).

Ajánlott minimális catalog blokk (másold a host configba):

```js
catalog: [
  { name: "score.updated", type: "state", delivery: "reliable" },
  { name: "match.clock", type: "state", delivery: "reliable" },
  { name: "cue.updated", type: "event", delivery: "reliable" },
  { name: "sensor.updated", type: "state", delivery: "reliable" },
  { name: "media.control", type: "event", delivery: "reliable" },
],
featureConflict: {
  "score.updated": "last-write-wins",
  "match.clock": "last-write-wins",
  "cue.updated": "last-write-wins",
  "sensor.updated": "last-write-wins",
  "media.control": "last-write-wins",
},
```

A beépített karate demó `match.clock` / `bout.state` neveket használ; ez a lap az **embed** SKU-hoz egységes neveket ad.

---

## 1. Score — `score.updated`

**Ki küldi:** Controller · **Ki kapja:** párosított View(ök) · **delivery:** reliable  

```ts
await session.send({
  name: "score.updated",
  to: "*",
  payload: { aka: 2, ao: 1, boutId: "b-12" },
});
```

---

## 2. Clock — `match.clock`

**Állapot:** visszaszámláló / fut-e. A scoreboard View ezt rendereli.

```ts
await session.send({
  name: "match.clock",
  to: "*",
  payload: {
    durationSec: 90,
    remainingMs: 88_500,
    running: true,
    endsAt: Date.now() + 88_500,
  },
});
```

---

## 3. Cue — `cue.updated`

**Esemény:** felvonó / fény / hang jel (nem tartós állapot).

```ts
await session.send({
  name: "cue.updated",
  to: "view-scoreboard-id", // vagy "*"
  payload: { cue: "lights-dim", intensity: 0.7, label: "Walk-on" },
});
```

---

## 4. Sensor — `sensor.updated`

**Bridge / IoT** (A6): MQTT/HTTP → Controller vagy közvetlenül host → `send`.

```ts
await session.send({
  name: "sensor.updated",
  to: "*",
  payload: {
    sensorId: "tatami-1-temp",
    unit: "C",
    value: 23.4,
    ts: Date.now(),
  },
});
```

---

## 5. Media control — `media.control`

**Parancs** View vagy recorder felé (nem maga a WebRTC track — az `camera.live` + `publishMedia`).

```ts
await session.send({
  name: "media.control",
  to: "*",
  payload: { action: "record.start", target: "video-ref", reason: "clock-started" },
});
```

```ts
await session.send({
  name: "media.control",
  to: "*",
  payload: { action: "record.stop" },
});
```

---

## View oldali fogadás

```ts
session.on("message", (m) => {
  switch (m.name) {
    case "score.updated":
      /* UI */
      break;
    case "match.clock":
      /* countdown */
      break;
    // …
  }
});
```

Ismeretlen név a küldő oldalon **el sem indul** (catalog). Fogadáskor csak a catalogban deklarált nevek érkezhetnek a mesh-ről.