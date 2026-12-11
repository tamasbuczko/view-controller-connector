import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BACKPRESSURE_MAX_STEP,
  DC_BUFFER_EASE_BYTES,
  DC_BUFFER_WARN_BYTES,
  encoderTargetsForStep,
  inboundStutter,
  localBackpressureTrigger,
  meshInboundStutter,
  nextBackpressureStep,
  shouldEaseBackpressure,
} from "./media-backpressure.js";

test("localBackpressureTrigger respects DC threshold and black cam", () => {
  assert.equal(
    localBackpressureTrigger({
      dcBuffered: DC_BUFFER_WARN_BYTES,
      blackCam: false,
      framesDelta: 5,
    }),
    false,
  );
  assert.equal(
    localBackpressureTrigger({
      dcBuffered: DC_BUFFER_WARN_BYTES + 1,
      blackCam: false,
      framesDelta: 5,
    }),
    true,
  );
  assert.equal(
    localBackpressureTrigger({
      dcBuffered: 0,
      blackCam: true,
      framesDelta: null,
    }),
    true,
  );
  assert.equal(
    localBackpressureTrigger({
      dcBuffered: 0,
      blackCam: false,
      framesDelta: 5,
      outboundCongested: true,
    }),
    true,
  );
});

test("inboundStutter on stalled frames", () => {
  assert.equal(
    inboundStutter({ dcBuffered: 0, blackCam: false, framesDelta: 0 }),
    true,
  );
  assert.equal(
    inboundStutter({ dcBuffered: 0, blackCam: false, framesDelta: 3 }),
    false,
  );
});

test("meshInboundStutter any peer", () => {
  assert.equal(
    meshInboundStutter([
      { dcBuffered: 0, blackCam: false, framesDelta: 10 },
      { dcBuffered: 0, blackCam: true, framesDelta: 0 },
    ]),
    true,
  );
  assert.equal(
    meshInboundStutter([
      { dcBuffered: 0, blackCam: false, framesDelta: 10 },
    ]),
    false,
  );
});

test("nextBackpressureStep clamps", () => {
  assert.equal(nextBackpressureStep(0, "worse"), 1);
  assert.equal(
    nextBackpressureStep(BACKPRESSURE_MAX_STEP, "worse"),
    BACKPRESSURE_MAX_STEP,
  );
  assert.equal(nextBackpressureStep(2, "better"), 1);
  assert.equal(nextBackpressureStep(0, "better"), 0);
});

test("encoderTargetsForStep steps down bitrate and scale", () => {
  const full = encoderTargetsForStep(0);
  const reduced = encoderTargetsForStep(2);
  assert.ok(full.maxBitrate > reduced.maxBitrate);
  assert.ok(full.scaleResolutionDownBy < reduced.scaleResolutionDownBy);
});

test("shouldEaseBackpressure hysteresis", () => {
  assert.equal(
    shouldEaseBackpressure([
      {
        dcBuffered: DC_BUFFER_EASE_BYTES,
        blackCam: false,
        framesDelta: 1,
      },
    ]),
    true,
  );
  assert.equal(
    shouldEaseBackpressure([
      {
        dcBuffered: DC_BUFFER_EASE_BYTES + 1,
        blackCam: false,
        framesDelta: 1,
      },
    ]),
    false,
  );
  assert.equal(
    shouldEaseBackpressure([
      {
        dcBuffered: 0,
        blackCam: false,
        framesDelta: 1,
        outboundCongested: true,
      },
    ]),
    false,
  );
});