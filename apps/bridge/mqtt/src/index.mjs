/**
 * A6 sensor bridge — catalog-shaped sensor.updated.
 * - If MQTT_URL is set: publish JSON to MQTT_PUBLISH_TOPIC (default sensors/demo/state)
 * - Else if BRIDGE_INGEST_URL: HTTP POST
 * - Else: print sample and exit 0 (scaffold)
 */
import { createRequire } from "node:module";

const SENSOR_ID = process.env.SENSOR_ID ?? "bridge-demo-sensor";
const SENSOR_UNIT = process.env.SENSOR_UNIT ?? "C";
const SENSOR_VALUE = Number(
  process.env.SENSOR_VALUE ?? (20 + Math.random() * 5).toFixed(1),
);
const MQTT_URL = process.env.MQTT_URL ?? "";
const MQTT_TOPIC = process.env.MQTT_TOPIC ?? "sensors/+/state";
const MQTT_PUBLISH_TOPIC =
  process.env.MQTT_PUBLISH_TOPIC ?? "sensors/demo/state";
const INGEST_URL = process.env.BRIDGE_INGEST_URL ?? "";

const catalogMessage = {
  name: "sensor.updated",
  to: "*",
  payload: {
    sensorId: SENSOR_ID,
    unit: SENSOR_UNIT,
    value: SENSOR_VALUE,
    ts: Date.now(),
  },
};

console.log("[vcc-bridge-mqtt] bridge starting");
console.log(
  `[vcc-bridge-mqtt] MQTT: url=${MQTT_URL || "(unset)"} subscribe=${MQTT_TOPIC} publish=${MQTT_PUBLISH_TOPIC}`,
);
console.log("[vcc-bridge-mqtt] catalog message:");
console.log(JSON.stringify(catalogMessage, null, 2));

if (MQTT_URL) {
  try {
    let mqtt;
    try {
      mqtt = await import("mqtt");
    } catch {
      // Optional dep from apps/bridge/a6-live or hoist — try createRequire paths
      const require = createRequire(import.meta.url);
      try {
        mqtt = await import(
          createRequire(import.meta.url).resolve("mqtt")
        );
      } catch {
        mqtt = null;
      }
      void require;
    }
    if (!mqtt?.connect) {
      console.error(
        "[vcc-bridge-mqtt] mqtt package not installed — run: npm install mqtt --prefix apps/bridge/a6-live",
      );
      process.exitCode = 1;
    } else {
      await new Promise((resolve, reject) => {
        const client = mqtt.connect(MQTT_URL);
        const timer = setTimeout(() => {
          client.end(true);
          reject(new Error("MQTT connect/publish timeout"));
        }, 10_000);
        client.on("error", reject);
        client.on("connect", () => {
          client.publish(
            MQTT_PUBLISH_TOPIC,
            JSON.stringify(catalogMessage),
            { qos: 1 },
            (err) => {
              clearTimeout(timer);
              client.end(true);
              if (err) reject(err);
              else {
                console.log(
                  `[vcc-bridge-mqtt] published → ${MQTT_PUBLISH_TOPIC}`,
                );
                resolve();
              }
            },
          );
        });
      });
      process.exitCode = 0;
    }
  } catch (err) {
    console.error(`[vcc-bridge-mqtt] MQTT failed: ${err?.message ?? err}`);
    process.exitCode = 1;
  }
} else if (INGEST_URL) {
  try {
    const res = await fetch(INGEST_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(catalogMessage),
    });
    console.log(`[vcc-bridge-mqtt] POST ${INGEST_URL} → HTTP ${res.status}`);
    process.exitCode = res.ok ? 0 : 1;
  } catch (err) {
    console.error(`[vcc-bridge-mqtt] POST failed: ${err?.message ?? err}`);
    process.exitCode = 1;
  }
} else {
  console.log("");
  console.log("Next steps:");
  console.log("  set MQTT_URL=mqtt://127.0.0.1:1883  (publishes sensor.updated JSON)");
  console.log("  or BRIDGE_INGEST_URL for HTTP relay");
  process.exitCode = 0;
}