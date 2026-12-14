/**
 * A6 sensor bridge — MQTT/HTTP → catalog `sensor.updated`.
 *
 * Modes:
 *  0) BRIDGE_INGEST_LISTEN=1 → loopback ingest HTTP (+ optional MQTT subscribe)
 *  1) MQTT_URL set → subscribe MQTT_TOPIC; each message → catalog shape
 *     then POST BRIDGE_INGEST_URL (if set) or print (minimal live path)
 *  2) MQTT_URL + MQTT_ONCE=1 → one publish to MQTT_PUBLISH_TOPIC (probe)
 *  3) BRIDGE_INGEST_URL only → one HTTP POST of a demo sample
 *  4) neither → print sample + next-step hints, exit 0
 */
import { createRequire } from "node:module";
import { startIngestServer } from "./ingest-server.mjs";

const SENSOR_ID = process.env.SENSOR_ID ?? "bridge-demo-sensor";
const SENSOR_UNIT = process.env.SENSOR_UNIT ?? "C";
const SENSOR_VALUE = Number(
  process.env.SENSOR_VALUE ?? (20 + Math.random() * 5).toFixed(1),
);
const MQTT_URL = process.env.MQTT_URL ?? "";
const MQTT_TOPIC = process.env.MQTT_TOPIC ?? "sensors/+/state";
const MQTT_PUBLISH_TOPIC =
  process.env.MQTT_PUBLISH_TOPIC ?? "sensors/demo/state";
const MQTT_ONCE = process.env.MQTT_ONCE === "1" || process.env.MQTT_ONCE === "true";
const INGEST_URL = process.env.BRIDGE_INGEST_URL ?? "";
const INGEST_LISTEN =
  process.env.BRIDGE_INGEST_LISTEN === "1" ||
  process.env.BRIDGE_INGEST_LISTEN === "true";
const INGEST_HOST = process.env.BRIDGE_INGEST_HOST ?? "127.0.0.1";
const INGEST_PORT = Number(process.env.BRIDGE_INGEST_PORT ?? 8790);
const INGEST_TOKEN = process.env.BRIDGE_INGEST_TOKEN ?? "";
const RUN_MS = Number(process.env.BRIDGE_MQTT_RUN_MS ?? 0);

function sampleMessage() {
  return {
    name: "sensor.updated",
    to: "*",
    payload: {
      sensorId: SENSOR_ID,
      unit: SENSOR_UNIT,
      value: SENSOR_VALUE,
      ts: Date.now(),
    },
  };
}

/** Accept raw sensor JSON or already-wrapped catalog message. */
function toCatalogMessage(raw, topic = "") {
  let body = raw;
  if (typeof raw === "string") {
    try {
      body = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!body || typeof body !== "object") return null;
  if (body.name === "sensor.updated" && body.payload) {
    return {
      name: "sensor.updated",
      to: body.to ?? "*",
      payload: {
        sensorId: String(body.payload.sensorId ?? SENSOR_ID),
        unit: String(body.payload.unit ?? SENSOR_UNIT),
        value: Number(body.payload.value),
        ts: Number(body.payload.ts ?? Date.now()),
      },
    };
  }
  const sensorId =
    body.sensorId ??
    body.id ??
    (topic ? topic.split("/").filter(Boolean).slice(-2).join("-") : SENSOR_ID);
  const value = body.value ?? body.temp ?? body.temperature;
  if (value == null || Number.isNaN(Number(value))) return null;
  return {
    name: "sensor.updated",
    to: "*",
    payload: {
      sensorId: String(sensorId),
      unit: String(body.unit ?? SENSOR_UNIT),
      value: Number(value),
      ts: Number(body.ts ?? Date.now()),
    },
  };
}

async function loadMqtt() {
  try {
    return await import("mqtt");
  } catch {
    try {
      const require = createRequire(import.meta.url);
      const resolved = require.resolve("mqtt");
      return await import(resolved);
    } catch {
      return null;
    }
  }
}

async function postIngest(msg) {
  if (!INGEST_URL) return false;
  const headers = { "content-type": "application/json" };
  if (INGEST_TOKEN) headers["x-ingest-token"] = INGEST_TOKEN;
  const res = await fetch(INGEST_URL, {
    method: "POST",
    headers,
    body: JSON.stringify(msg),
  });
  console.log(`[vcc-bridge-mqtt] POST ${INGEST_URL} → HTTP ${res.status}`);
  if (!res.ok) throw new Error(`ingest HTTP ${res.status}`);
  return true;
}

/** @type {null | { push: (msg: object) => unknown, close: () => Promise<void>, url: string }} */
let localIngest = null;

function emitCatalog(msg, source) {
  console.log(`[vcc-bridge-mqtt] ${source} → catalog:`);
  console.log(JSON.stringify(msg, null, 2));
  if (localIngest) {
    localIngest.push(msg);
    return Promise.resolve(true);
  }
  return postIngest(msg).catch((err) => {
    console.error(`[vcc-bridge-mqtt] ingest failed: ${err?.message ?? err}`);
    return false;
  });
}

async function startMqttSubscribe() {
  const mqtt = await loadMqtt();
  if (!mqtt?.connect) {
    console.error(
      "[vcc-bridge-mqtt] mqtt package missing — pnpm add mqtt --filter @vcc/bridge-mqtt",
    );
    process.exitCode = 1;
    return;
  }
  if (MQTT_ONCE) {
    const msg = sampleMessage();
    try {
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
            JSON.stringify(msg.payload),
            { qos: 1 },
            (err) => {
              clearTimeout(timer);
              client.end(true);
              if (err) reject(err);
              else {
                console.log(`[vcc-bridge-mqtt] published → ${MQTT_PUBLISH_TOPIC}`);
                resolve();
              }
            },
          );
        });
      });
      await emitCatalog(msg, "mqtt-once");
      process.exitCode = 0;
    } catch (err) {
      console.error(`[vcc-bridge-mqtt] MQTT once failed: ${err?.message ?? err}`);
      process.exitCode = 1;
    }
    return;
  }

  let count = 0;
  const client = mqtt.connect(MQTT_URL);
  const stop = async () => {
    try {
      client.end(true);
    } catch {
      /* ignore */
    }
    if (localIngest) await localIngest.close();
    console.log(`[vcc-bridge-mqtt] stopped after ${count} message(s)`);
    process.exit(process.exitCode ?? 0);
  };
  client.on("error", (err) => {
    console.error(`[vcc-bridge-mqtt] MQTT error: ${err?.message ?? err}`);
    process.exitCode = 1;
    void stop();
  });
  client.on("connect", () => {
    console.log(`[vcc-bridge-mqtt] subscribed ${MQTT_TOPIC}`);
    client.subscribe(MQTT_TOPIC, { qos: 1 }, (err) => {
      if (err) {
        console.error(`[vcc-bridge-mqtt] subscribe failed: ${err.message}`);
        process.exitCode = 1;
        void stop();
      }
    });
  });
  client.on("message", (topic, buf) => {
    const msg = toCatalogMessage(buf.toString("utf8"), topic);
    if (!msg) {
      console.warn(`[vcc-bridge-mqtt] skip non-sensor payload on ${topic}`);
      return;
    }
    count += 1;
    void emitCatalog(msg, `mqtt:${topic}`);
    if (RUN_MS <= 0 && !INGEST_URL && !localIngest) {
      process.exitCode = 0;
      void stop();
    }
  });
  if (RUN_MS > 0) {
    setTimeout(() => {
      process.exitCode = 0;
      void stop();
    }, RUN_MS);
  }
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());
}

console.log("[vcc-bridge-mqtt] bridge starting");
console.log(
  `[vcc-bridge-mqtt] MQTT: url=${MQTT_URL || "(unset)"} topic=${MQTT_TOPIC} once=${MQTT_ONCE ? 1 : 0}`,
);
console.log(
  `[vcc-bridge-mqtt] ingest=${INGEST_URL || "(print only)"} listen=${INGEST_LISTEN ? 1 : 0}`,
);

if (INGEST_LISTEN) {
  localIngest = await startIngestServer({
    host: INGEST_HOST,
    port: INGEST_PORT,
    token: INGEST_TOKEN,
  });
  if (!INGEST_URL) {
    // self-URL for docs / probes
    process.env.BRIDGE_INGEST_URL = localIngest.url;
  }
  console.log(
    "[vcc-bridge-mqtt] host ingest ready — open showcase /d1/sensor-relay.html?code=…",
  );
  if (MQTT_URL) {
    await startMqttSubscribe();
  } else {
    const stop = async () => {
      if (localIngest) await localIngest.close();
      process.exit(0);
    };
    process.on("SIGINT", () => void stop());
    process.on("SIGTERM", () => void stop());
    if (RUN_MS > 0) {
      setTimeout(() => void stop(), RUN_MS);
    }
  }
} else if (!MQTT_URL && !INGEST_URL) {
  const msg = sampleMessage();
  console.log("[vcc-bridge-mqtt] sample (dry-run):");
  console.log(JSON.stringify(msg, null, 2));
  console.log("");
  console.log("Next steps:");
  console.log("  set BRIDGE_INGEST_LISTEN=1          # host ingest on :8790");
  console.log("  set MQTT_URL=mqtt://127.0.0.1:1883   # subscribe sensors/+/state");
  console.log("  set BRIDGE_INGEST_URL=http://host/ingest/sensor");
  console.log("  set MQTT_ONCE=1                      # publish one probe instead");
  console.log("  See docs/a6-mqtt-live.md");
  process.exitCode = 0;
} else if (MQTT_URL) {
  await startMqttSubscribe();
} else {
  try {
    const msg = sampleMessage();
    await emitCatalog(msg, "http-demo");
    process.exitCode = 0;
  } catch (err) {
    console.error(`[vcc-bridge-mqtt] ${err?.message ?? err}`);
    process.exitCode = 1;
  }
}
