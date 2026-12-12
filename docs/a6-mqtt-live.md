# A6 — MQTT → `sensor.updated` (minimal live)

Advance the MQTT bridge from dry-run stub to a **subscribe → catalog** path.

## Catalog shape

See [catalog-cookbook.md](catalog-cookbook.md) § Sensor.

## Run (subscribe)

```powershell
# Terminal: Autopilot / host ingest listening (optional)
$env:MQTT_URL = "mqtt://127.0.0.1:1883"
$env:MQTT_TOPIC = "sensors/+/state"
$env:BRIDGE_INGEST_URL = "http://127.0.0.1:8790/ingest/sensor"   # optional forward
$env:BRIDGE_MQTT_RUN_MS = "60000"   # stay up 60s; omit = exit after first message if no ingest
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

## PASS

| Check | Pass |
|-------|------|
| Subscribe | Bridge logs `subscribed sensors/+/state` |
| Message | Logs catalog `sensor.updated` with numeric `value` |
| Forward | If `BRIDGE_INGEST_URL` set → HTTP 2xx |
| View (host) | Host maps ingest → `session.send(sensor.updated)`; View shows reading |

## Still open

- Host ingest endpoint that calls `@vcc/core` `session.send` (browser or Node+wrtc)
- Path A native RTSP WebRTC (separate from MQTT)
