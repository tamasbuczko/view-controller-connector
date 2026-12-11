import dgram from "node:dgram";

const MAGIC = 0x2112a442;
const BINDING_REQUEST = 0x0001;
const BINDING_SUCCESS = 0x0101;
const ATTR_XOR_MAPPED = 0x0020;
const ATTR_MAPPED = 0x0001;

function writeHeader(type, length, txnId) {
  const out = Buffer.alloc(20 + length);
  out.writeUInt16BE(type, 0);
  out.writeUInt16BE(length, 2);
  out.writeUInt32BE(MAGIC, 4);
  txnId.copy(out, 8);
  return out;
}

function appendXorMappedIpv4(msg, ip, port, txnId) {
  const attr = Buffer.alloc(12);
  attr.writeUInt16BE(ATTR_XOR_MAPPED, 0);
  attr.writeUInt16BE(8, 2);
  attr.writeUInt8(0, 4);
  attr.writeUInt8(0x01, 5);
  attr.writeUInt16BE(port ^ (MAGIC >>> 16), 6);
  const parts = ip.split(".").map(Number);
  const magicBuf = Buffer.alloc(4);
  magicBuf.writeUInt32BE(MAGIC, 0);
  for (let i = 0; i < 4; i++) attr.writeUInt8(parts[i] ^ magicBuf[i], 8 + i);
  return Buffer.concat([msg, attr]);
}

function appendMappedIpv4(msg, ip, port) {
  const attr = Buffer.alloc(12);
  attr.writeUInt16BE(ATTR_MAPPED, 0);
  attr.writeUInt16BE(8, 2);
  attr.writeUInt8(0, 4);
  attr.writeUInt8(0x01, 5);
  attr.writeUInt16BE(port, 6);
  const parts = ip.split(".").map(Number);
  for (let i = 0; i < 4; i++) attr.writeUInt8(parts[i], 8 + i);
  return Buffer.concat([msg, attr]);
}

/** @returns {{ close: () => Promise<void>, port: number }} */
export function startStunServer({ host = "0.0.0.0", port = 3478 } = {}) {
  const sock = dgram.createSocket("udp4");
  sock.on("message", (msg, rinfo) => {
    if (msg.length < 20) return;
    if (msg.readUInt16BE(0) !== BINDING_REQUEST) return;
    const txnId = msg.subarray(8, 20);
    const withXor = appendXorMappedIpv4(
      Buffer.alloc(0),
      rinfo.address,
      rinfo.port,
      txnId,
    );
    const withBoth = appendMappedIpv4(withXor, rinfo.address, rinfo.port);
    const pkt = writeHeader(BINDING_SUCCESS, withBoth.length, txnId);
    withBoth.copy(pkt, 20);
    sock.send(pkt, rinfo.port, rinfo.address);
  });

  return new Promise((resolve, reject) => {
    sock.once("error", reject);
    sock.bind(port, host, () => {
      sock.removeListener("error", reject);
      resolve({
        port,
        close: () =>
          new Promise((res) => {
            sock.close(() => res());
          }),
      });
    });
  });
}
