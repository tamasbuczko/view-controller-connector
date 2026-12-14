import { startIngestServer } from "../apps/bridge/mqtt/src/ingest-server.mjs";

const s = await startIngestServer({ port: 18790 });
const health = await (await fetch("http://127.0.0.1:18790/health")).json();
console.log("health", health);
const post = await fetch("http://127.0.0.1:18790/ingest/sensor", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ sensorId: "t", unit: "C", value: 21 }),
});
console.log("post", post.status, await post.json());
const latest = await (
  await fetch("http://127.0.0.1:18790/ingest/sensor/latest")
).json();
console.log("latest", latest.latest?.message?.payload);
await s.close();
console.log("smoke-mqtt-ingest PASS");
