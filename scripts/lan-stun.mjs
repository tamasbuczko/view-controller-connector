/**
 * Minimal STUN Binding server for LAN / laptop-hotspot demos.
 * Chrome hides host IPs behind mDNS (.local); a reachable LAN STUN yields
 * srflx candidates with real 192.168.137.x addresses so phone↔laptop WebRTC works.
 *
 * Usage: VCC_LAN_IP=192.168.137.1 node ./scripts/lan-stun.mjs
 */
import dgram from "node:dgram";

const PORT = Number(process.env.VCC_STUN_PORT ?? 3478);
const HOST = process.env.VCC_STUN_HOST ?? "0.0.0.0";

const MAGIC = 0x2112a442;
const BINDING_REQUEST = 0x0001;
const BINDING_SUCCESS = 0x0101;
const ATTR_XOR_MAPPED = 0x0020;
const ATTR_MAPPED = 0x0001;

function readMsgType(buf) {
  return buf.readUInt16BE(0);
}

function writeHeader(type, length, txnId) {
  const out = Buffer.alloc(20 + length);
  out.writeUInt16BE(type, 0);
  out.writeUInt16BE(length, 2);
  out.writeUInt32BE(MAGIC, 4);
  txnId.copy(out, 8);
  return out;
}

function appendXorMappedIpv4(msg, ip, port, txnId) {
  // XOR-MAPPED-ADDRESS: family IPv4, x-port, x-addr
  const attr = Buffer.alloc(12);
  attr.writeUInt16BE(ATTR_XOR_MAPPED, 0);
  attr.writeUInt16BE(8, 2); // value length
  attr.writeUInt8(0, 4);
  attr.writeUInt8(0x01, 5); // IPv4
  const xPort = port ^ (MAGIC >>> 16);
  attr.writeUInt16BE(xPort, 6);
  const parts = ip.split(".").map((x) => Number(x));
  const magicBuf = Buffer.alloc(4);
  magicBuf.writeUInt32BE(MAGIC, 0);
  for (let i = 0; i < 4; i++) {
    attr.writeUInt8(parts[i] ^ magicBuf[i], 8 + i);
  }
  return Buffer.concat([msg, attr]);
}

function appendMappedIpv4(msg, ip, port) {
  const attr = Buffer.alloc(12);
  attr.writeUInt16BE(ATTR_MAPPED, 0);
  attr.writeUInt16BE(8, 2);
  attr.writeUInt8(0, 4);
  attr.writeUInt8(0x01, 5);
  attr.writeUInt16BE(port, 6);
  const parts = ip.split(".").map((x) => Number(x));
  for (let i = 0; i < 4; i++) attr.writeUInt8(parts[i], 8 + i);
  return Buffer.concat([msg, attr]);
}

const sock = dgram.createSocket("udp4");

sock.on("message", (msg, rinfo) => {
  if (msg.length < 20) return;
  if (readMsgType(msg) !== BINDING_REQUEST) return;
  const txnId = msg.subarray(8, 20);
  let body = Buffer.alloc(0);
  let pkt = writeHeader(BINDING_SUCCESS, 0, txnId);
  // Rebuild with attributes
  body = Buffer.alloc(0);
  const withXor = appendXorMappedIpv4(body, rinfo.address, rinfo.port, txnId);
  const withBoth = appendMappedIpv4(withXor, rinfo.address, rinfo.port);
  pkt = writeHeader(BINDING_SUCCESS, withBoth.length, txnId);
  withBoth.copy(pkt, 20);
  sock.send(pkt, rinfo.port, rinfo.address);
});

sock.on("listening", () => {
  const a = sock.address();
  console.log(`LAN STUN listening udp://${a.address}:${a.port}`);
  console.log(`  iceServers: [{ urls: "stun:${process.env.VCC_LAN_IP ?? "192.168.137.1"}:${PORT}" }]`);
});

sock.on("error", (err) => {
  console.error("[stun]", err.message);
  process.exit(1);
});

sock.bind(PORT, HOST);
