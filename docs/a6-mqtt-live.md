# A6 — MQTT → `sensor.updated` (minimal live)

Advance the MQTT bridge from dry-run stub to a **subscribe → catalog → View** path.

## Catalog shape

See [catalog-cookbook.md](catalog-cookbook.md) § Sensor.

## Host ingest (recommended)

Loopback HTTP queue; showcase Controller relays into the session:

```powershell
# Terminal A — ingest (+ optional MQTT subscribe)
$env:BRIDGE_INGEST_LISTEN = "1"
$env:BRIDGE_INGEST_PORT = "8790"
# optional:
# $env:MQTT_URL = "mqtt://127.0.0.1:1883"
# $env:MQTT_TOPIC = "sensors/+/state"
pnpm bridge:mqtt
```

```powershell
# Terminal B — Autopilot + mint code, then:
# View:   https://…/showcase/d1/view.html?code=ABC123
# Relay:  https://…/showcase/d1/sensor-relay.html?code=ABC123
```

Probe without MQTT broker:

```powershell
Invoke-RestMethod -Method POST -Uri http://127.0.0.1:8790/ingest/sensor `
  -ContentType application/json `
  -Body '{"sensorId":"tatami-1-temp","unit":"C","value":23.4}'
```

View should show `tatami-1-temp: 23.4 C` after the relay Controller is joined.

## Run (subscribe → remote ingest URL)

```powershell
$env:MQTT_URL = "mqtt://127.0.0.1:1883"
$env:MQTT_TOPIC = "sensors/+/state"
$env:BRIDGE_INGEST_URL = "http://127.0.0.1:8790/ingest/sensor"
$env:BRIDGE_MQTT_RUN_MS = "60000"
pnpm bridge:mqtt
```

Publish a probe from another shell:

```powershell
$env:MQTT_URL = "mqtt://127.0.0.1:1883"
$env:MQTT_ONCE = "1"
$env:SENSOR_ID = "tatami-1-temp"
$env:SENSOR_VALUE = "23.4"
pnpm bridge:mqtt
```

Payload may be raw `{ "sensorId","unit","value","ts" }` or a full `{ "name":"sensor.updated", "payload":{…} }`.

## Endpoints (listen mode)

| Method | Path | Role |
|--------|------|------|
| POST | `/ingest/sensor` | Push catalog or raw sensor JSON |
| GET | `/ingest/sensor/latest?after=N` | Poll since seq |
| GET | `/ingest/sensor/events` | SSE stream |
| GET | `/health` | `{ ok, seq, buffered }` |

Optional `BRIDGE_INGEST_TOKEN` → require `X-Ingest-Token` or `?token=`.

## PASS

| Check | Pass |
|-------|------|
| Listen | Bridge logs `ingest listen http://127.0.0.1:8790/ingest/sensor` |
| POST | HTTP 202; `/latest` returns message |
| Relay | `sensor-relay.html` logs `send sensor.updated …` |
| View | D1 View `#sensor` shows reading |
| Subscribe | With MQTT_URL — logs `subscribed …` then catalog |

## Related

- Path A (native RTSP): [a6-path-a.md](a6-path-a.md)
- Path B browser exit: [a6-browser-exit.md](a6-browser-exit.md)
