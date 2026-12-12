# VCC Bridge — MQTT / HTTP → catalog `sensor.updated` (A6)

Turn **sensor JSON** (MQTT topic or HTTP webhook) into VCC **catalog** messages.

Full live steps: [docs/a6-mqtt-live.md](../../../docs/a6-mqtt-live.md).

## Architecture

```text
  [ sensor / MQTT broker ] --> [ bridge agent ] --> catalog sensor.updated
                              |
                              +-- print / HTTP POST BRIDGE_INGEST_URL
                              +-- (host) session.send → Views
```

## Run

```powershell
pnpm --filter @vcc/bridge-mqtt install   # once (mqtt dep)

# Dry-run sample
pnpm bridge:mqtt

# Subscribe (minimal live)
$env:MQTT_URL = "mqtt://127.0.0.1:1883"
$env:MQTT_TOPIC = "sensors/+/state"
$env:BRIDGE_INGEST_URL = "http://127.0.0.1:8790/ingest/sensor"  # optional
$env:BRIDGE_MQTT_RUN_MS = "60000"
pnpm bridge:mqtt

# One-shot publish probe
$env:MQTT_URL = "mqtt://127.0.0.1:1883"
$env:MQTT_ONCE = "1"
pnpm bridge:mqtt
```

## Env

| Variable | Purpose |
|----------|---------|
| `MQTT_URL` | `mqtt://…` — subscribe (default) or publish if `MQTT_ONCE=1` |
| `MQTT_TOPIC` | Subscribe filter (default `sensors/+/state`) |
| `MQTT_PUBLISH_TOPIC` | Probe publish topic (default `sensors/demo/state`) |
| `MQTT_ONCE` | `1` = publish one sample then exit |
| `BRIDGE_INGEST_URL` | Optional HTTP POST of catalog JSON |
| `BRIDGE_MQTT_RUN_MS` | Stay subscribed this many ms (0 = exit after first msg if no ingest) |
| `SENSOR_ID` / `UNIT` / `VALUE` | Demo / once payload |

## Exit criteria (A6)

One temperature (or generic) reading appears on Views via `sensor.updated` while phone/cam traffic continues.
