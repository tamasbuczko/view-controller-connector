/** Pure logic for outbound video encoder backpressure (A2 stutter path). */

import type { HealthLevel } from "./connection-health.js";

/** Matches `peerHealthLevel` warn threshold for DataChannel backlog. */
export const DC_BUFFER_WARN_BYTES = 256_000;

/** Hysteresis: ease only when buffered drops below this. */
export const DC_BUFFER_EASE_BYTES = 128_000;

export interface BackpressureSignals {
  dcBuffered: number;
  blackCam: boolean;
  framesDelta: number | null;
  /** Outbound RTP congested (bandwidth/cpu limit or high remote loss). */
  outboundCongested?: boolean;
  level?: HealthLevel;
}

export interface EncoderBackpressureTargets {
  maxBitrate: number;
  scaleResolutionDownBy: number;
}

export const BACKPRESSURE_MAX_STEP = 4;

const STEP_TARGETS: EncoderBackpressureTargets[] = [
  { maxBitrate: 2_500_000, scaleResolutionDownBy: 1 },
  { maxBitrate: 1_500_000, scaleResolutionDownBy: 1.5 },
  { maxBitrate: 900_000, scaleResolutionDownBy: 2 },
  { maxBitrate: 500_000, scaleResolutionDownBy: 2.5 },
  { maxBitrate: 250_000, scaleResolutionDownBy: 3 },
];

export function inboundStutter(signals: BackpressureSignals): boolean {
  return (
    signals.blackCam ||
    (signals.framesDelta !== null && signals.framesDelta === 0)
  );
}

/** Local link pressure (DC backlog, inbound stall, or outbound congestion). */
export function localBackpressureTrigger(signals: BackpressureSignals): boolean {
  return (
    signals.dcBuffered > DC_BUFFER_WARN_BYTES ||
    inboundStutter(signals) ||
    Boolean(signals.outboundCongested)
  );
}

export function meshInboundStutter(peers: BackpressureSignals[]): boolean {
  return peers.some((p) => inboundStutter(p));
}

export function shouldEaseBackpressure(
  peers: BackpressureSignals[],
): boolean {
  return peers.every(
    (p) =>
      p.dcBuffered <= DC_BUFFER_EASE_BYTES &&
      !p.blackCam &&
      !p.outboundCongested &&
      (p.framesDelta === null || p.framesDelta > 0),
  );
}

export function nextBackpressureStep(
  step: number,
  direction: "worse" | "better",
): number {
  if (direction === "worse") {
    return Math.min(step + 1, BACKPRESSURE_MAX_STEP);
  }
  return Math.max(step - 1, 0);
}

export function encoderTargetsForStep(
  step: number,
): EncoderBackpressureTargets {
  const idx = Math.min(Math.max(step, 0), BACKPRESSURE_MAX_STEP);
  return { ...STEP_TARGETS[idx]! };
}

/** Apply encoder targets to an RTCRtpSender (no-op if unsupported). */
export async function applyEncoderBackpressure(
  sender: RTCRtpSender,
  targets: EncoderBackpressureTargets,
): Promise<void> {
  if (sender.track?.kind !== "video") return;
  try {
    const params = sender.getParameters();
    const encodings = params.encodings?.length
      ? params.encodings
      : [{} as RTCRtpEncodingParameters];
    encodings[0] = {
      ...encodings[0],
      maxBitrate: targets.maxBitrate,
      scaleResolutionDownBy: targets.scaleResolutionDownBy,
    };
    params.encodings = encodings;
    await sender.setParameters(params);
  } catch {
    /* setParameters may fail during signaling churn — healing unrelated */
  }
}