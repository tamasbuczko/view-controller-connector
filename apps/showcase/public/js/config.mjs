/** Demo VccConfig — mirrors apps/demo-php/public/config.php (no secrets). */
export function buildVccConfig(searchParams = new URLSearchParams()) {
  const wssOverride = searchParams.get("wss")?.trim();
  const lanIpParam = searchParams.get("lan")?.trim();
  const loc = window.location;

  let signalingUrl;
  if (wssOverride) {
    signalingUrl = wssOverride;
  } else if (loc.protocol === "https:") {
    signalingUrl = `wss://${loc.host}`;
  } else if (loc.hostname === "localhost" || loc.hostname === "127.0.0.1") {
    signalingUrl = "ws://127.0.0.1:8787";
  } else {
    signalingUrl = `ws://${loc.hostname}:8787`;
  }

  const pageHost = loc.host.split(",")[0].trim();
  let stunHost = pageHost.split(":")[0];
  if (!stunHost || stunHost === "localhost" || stunHost === "127.0.0.1") {
    stunHost = lanIpParam || "192.168.137.1";
  }

  const stunPort = searchParams.get("stun")?.trim() || "3478";
  const parts = stunHost.split(".");
  const iceHostFilter =
    parts.length === 4 ? `${parts[0]}.${parts[1]}.${parts[2]}.` : "";

  const iceServers = [{ urls: `stun:${stunHost}:${stunPort}` }];
  if (searchParams.get("iceStun") === "1") {
    iceServers.push({ urls: "stun:stun.l.google.com:19302" });
  }

  const defaultMode = searchParams.get("mode")?.trim() || "n-n";

  return {
    signaling: {
      adapter: "websocket",
      url: signalingUrl,
    },
    media: {
      transport: "p2p",
      iceServers,
      iceHostFilter,
    },
    allowedModes: ["1-1", "1-n", "n-1", "n-n"],
    defaultMode,
    disconnectPolicy: "observer+view+self-leave",
    groupTemplates: [
      { id: "cameras", label: "Cameras", maxMembers: 4 },
      { id: "scoreboard", label: "Scoreboard", maxMembers: 1 },
    ],
    catalog: [
      { name: "score.updated", type: "state", delivery: "reliable" },
      { name: "match.competitors", type: "state", delivery: "reliable" },
      { name: "match.clock", type: "state", delivery: "reliable" },
      { name: "bout.state", type: "state", delivery: "reliable" },
      { name: "camera.live", type: "event", delivery: "reliable" },
      { name: "demo.cue", type: "event", delivery: "reliable" },
    ],
    featureConflict: {
      "camera.live": "last-write-wins",
      "score.updated": "last-write-wins",
      "match.competitors": "last-write-wins",
      "match.clock": "last-write-wins",
      "bout.state": "last-write-wins",
      "demo.cue": "last-write-wins",
    },
  };
}