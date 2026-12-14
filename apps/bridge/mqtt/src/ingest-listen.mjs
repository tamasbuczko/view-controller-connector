/** Convenience entry: force host ingest listen mode. */
process.env.BRIDGE_INGEST_LISTEN = process.env.BRIDGE_INGEST_LISTEN || "1";
await import("./index.mjs");
