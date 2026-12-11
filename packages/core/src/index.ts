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
  probeOutboundCongestion,
  summarizeHealth,
  worstLevel,
} from "./connection-health.js";
export type { DiagnosticsExport } from "./connection-health.js";
export {
  applyEncoderBackpressure,
  BACKPRESSURE_MAX_STEP,
  DC_BUFFER_WARN_BYTES,
  encoderTargetsForStep,
  localBackpressureTrigger,
  nextBackpressureStep,
} from "./media-backpressure.js";
export type {
  BackpressureSignals,
  EncoderBackpressureTargets,
} from "./media-backpressure.js";
export type * from "./types.js";
