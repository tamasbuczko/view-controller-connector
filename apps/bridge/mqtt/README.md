# VCC Bridge — MQTT / HTTP → catalog `sensor.updated` (A6 v0.1 scaffold)

Scaffold for **`vcc-bridge-mqtt`**: turn **sensor JSON** (MQTT topic or HTTP webhook) into VCC **catalog** messages.

## Target architecture

```text
  [ sensor / MQTT broker ] --> [ bridge agent ] --> catalog sensor.updated
                              |
                              +-- @vcc/core Controller session.send (reliable)
                              OR
                              +-- HTTP POST to host ingest (below)
```

Catalog shape: [docs/catalog-cookbook.md](../../../docs/catalog-cookbook.md) § Sensor.

```json
{
  "name": "sensor.updated",
  "to": "*",
  "payload": {
    "sensorId": "tatami-1-temp",
    "unit": "C",
    "value": 23.4,
    "ts": 1730000000000
  }
}
```

### Ingest options (planned)

| Source | Bridge behavior |
|--------|-----------------|
| **MQTT** | Subscribe `sensors/#`; map topic + JSON body → `sensor.updated` |
| **HTTP POST** | `POST /ingest/sensor` with JSON body → forward to VCC session |
| **WebSocket** | Optional: persistent WS from bridge to signaling-side relay (not in v0.1) |

This repo stub does **not** open MQTT sockets yet. It prints a sample message and optionally `POST`s to `BRIDGE_INGEST_URL` if set (for wiring tests against a future ingest endpoint).

## Run

```bash
# repo root — dry run (sample payload only)
pnpm bridge:mqtt

# optional HTTP forward test
set BRIDGE_INGEST_URL=http://127.0.0.1:8790/ingest/sensor
set SENSOR_ID=demo-temp
pnpm bridge:mqtt
```

## Env

| Variable | Purpose |
|----------|---------|
| `MQTT_URL` | Planned: `mqtt://127.0.0.1:1883` |
| `MQTT_TOPIC` | Planned: `sensors/+/state` |
| `BRIDGE_INGEST_URL` | Optional HTTP POST target for scaffold |
| `SENSOR_ID` | Default `bridge-demo-sensor` |
| `SENSOR_UNIT` | Default `C` |
| `SENSOR_VALUE` | Default random-ish demo value |

## Exit criteria (A6)

One temperature (or generic) reading appears on Views via `sensor.updated` while phone/cam traffic continues. See [docs/autopilot-master-plan.md](../../../docs/autopilot-master-plan.md) § A6.