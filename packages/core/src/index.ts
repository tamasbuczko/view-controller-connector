export { createSession } from "./session.js";
export {
  evaluateLicence,
  parseLicenceFile,
  resolveLicence,
  warnLicenceStatus,
} from "./licence.js";
export type {
  LicenceMode,
  LicenceSku,
  LicenceStatus,
  VccLicenceFile,
} from "./licence.js";
export type { Session } from "./session.js";
export { VccClientError, toVccError } from "./errors.js";
export {
  shouldHideQrAfterPair,
  allowsPersistentQr,
  parsePairUri,
} from "./pairing.js";
export { canKick, ConflictBoard } from "./conflict.js";
export { Backoff } from "./backoff.js";
export {
  buildDiagnostics,
  peerHealthLevel,
  summarizeHealth,
  worstLevel,
} from "./connection-health.js";
export type { DiagnosticsExport } from "./connection-health.js";
export type * from "./types.js";
