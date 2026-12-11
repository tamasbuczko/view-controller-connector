/** Shared embed catalog for vanilla / php / react examples (no secrets). */

export function buildVccConfig(signalingUrl) {
  const catalog = [
    { name: "score.updated", type: "state", delivery: "reliable" },
    { name: "match.clock", type: "state", delivery: "reliable" },
    { name: "cue.updated", type: "event", delivery: "reliable" },
    { name: "sensor.updated", type: "state", delivery: "reliable" },
    { name: "media.control", type: "event", delivery: "reliable" },
  ];
  return {
    signaling: { adapter: "websocket", url: signalingUrl },
    media: { transport: "p2p" },
    allowedModes: ["1-1", "1-n", "n-1", "n-n"],
    defaultMode: "1-n",
    disconnectPolicy: "observer+view+self-leave",
    groupTemplates: [{ id: "main", maxMembers: 8 }],
    catalog,
    featureConflict: Object.fromEntries(
      catalog.map((c) => [c.name, "last-write-wins"]),
    ),
  };
}

export function defaultSignalingUrl() {
  if (typeof location !== "undefined" && location.protocol === "https:") {
    const host = location.hostname;
    return `wss://${host}:8443`;
  }
  return "ws://127.0.0.1:8787";
}