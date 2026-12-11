import { existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import selfsigned from "selfsigned";

function normalizeIpList(lanIps) {
  const list = Array.isArray(lanIps) ? lanIps : [lanIps];
  return [
    ...new Set(
      list
        .flatMap((x) => String(x || "").split(","))
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ].sort();
}

/**
 * Ensure LAN TLS material covers all current LAN IPs (SAN).
 * Regenerates when IP set changes or force=true.
 */
export function ensureLanCerts(certsDir, lanIps, { force = false } = {}) {
  mkdirSync(certsDir, { recursive: true });
  const certPath = join(certsDir, "lan-cert.pem");
  const keyPath = join(certsDir, "lan-key.pem");
  const metaPath = join(certsDir, "lan-san.json");
  const ips = normalizeIpList(lanIps);
  if (!ips.length) ips.push("127.0.0.1");

  let prev = null;
  if (existsSync(metaPath)) {
    try {
      prev = JSON.parse(readFileSync(metaPath, "utf8"));
    } catch {
      prev = null;
    }
  }
  const same =
    prev &&
    Array.isArray(prev.ips) &&
    prev.ips.length === ips.length &&
    prev.ips.every((v, i) => v === ips[i]);

  if (
    !force &&
    same &&
    existsSync(certPath) &&
    existsSync(keyPath)
  ) {
    return { certPath, keyPath, generated: false, ips };
  }

  const primary = ips[0];
  const attrs = [{ name: "commonName", value: primary }];
  const altNames = [
    { type: 2, value: "localhost" },
    { type: 7, ip: "127.0.0.1" },
  ];
  // DNS SAN for every entry; IP SAN (type 7) only for real IPv4/IPv6 — hostnames
  // like "autopilot" must not be passed as type-7 or selfsigned throws.
  const isIp = (v) => {
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v)) return true;
    if (v.includes(":") && /^[0-9a-fA-F:.]+$/.test(v)) return true;
    return false;
  };
  for (const entry of ips) {
    altNames.push({ type: 2, value: entry });
    if (isIp(entry)) altNames.push({ type: 7, ip: entry });
  }
  // Common Windows hotspot AP even if not up yet
  if (!ips.includes("192.168.137.1")) {
    altNames.push({ type: 2, value: "192.168.137.1" });
    altNames.push({ type: 7, ip: "192.168.137.1" });
  }

  const pems = selfsigned.generate(attrs, {
    days: 365,
    keySize: 2048,
    algorithm: "sha256",
    extensions: [{ name: "subjectAltName", altNames }],
  });
  writeFileSync(keyPath, pems.private, "utf8");
  writeFileSync(certPath, pems.cert, "utf8");
  writeFileSync(metaPath, JSON.stringify({ ips, primary, at: new Date().toISOString() }, null, 2));
  return { certPath, keyPath, generated: true, ips };
}

export function readCertPair(certPath, keyPath) {
  return {
    cert: readFileSync(certPath),
    key: readFileSync(keyPath),
  };
}
