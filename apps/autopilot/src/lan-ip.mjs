import os from "node:os";

/** Prefer private IPv4; hotspot AP often 192.168.137.1 on Windows. */
export function detectLanIps() {
  const out = [];
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const net of ifaces[name] ?? []) {
      if (net.family !== "IPv4" || net.internal) continue;
      out.push({ name, address: net.address });
    }
  }
  return out;
}

export function pickPrimaryLanIp(preferred = "") {
  if (preferred && preferred.trim()) return preferred.trim();
  const ips = detectLanIps();
  // Prefer Windows mobile hotspot AP, then home Wi‑Fi (192.168), then other RFC1918.
  const rank = (a) => {
    if (a.startsWith("192.168.137.")) return 0;
    if (a.startsWith("192.168.")) return 1;
    if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(a)) return 2;
    if (a.startsWith("10.")) return 3;
    return 9;
  };
  const sorted = [...ips].sort((x, y) => rank(x.address) - rank(y.address));
  return sorted[0]?.address ?? "127.0.0.1";
}
