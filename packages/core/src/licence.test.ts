import assert from "node:assert/strict";
import { test } from "node:test";
import {
  evaluateLicence,
  parseLicenceFile,
  resolveLicence,
} from "./licence.js";

const valid = {
  schemaVersion: 1 as const,
  sku: "site" as const,
  siteKey: "SITE-DEMO-0001",
  expiresAt: "2099-01-01T00:00:00.000Z",
};

test("parseLicenceFile accepts dummy site key", () => {
  const { licence, errors } = parseLicenceFile(valid);
  assert.equal(errors.length, 0);
  assert.ok(licence);
  assert.equal(licence!.siteKey, "SITE-DEMO-0001");
});

test("resolveLicence soft-fails invalid file", () => {
  const s = resolveLicence({ schemaVersion: 2 });
  assert.equal(s.mode, "demo");
  assert.equal(s.valid, false);
  assert.ok(s.warnings.length > 0);
});

test("evaluateLicence expires to demo", () => {
  const s = evaluateLicence(
    { ...valid, expiresAt: "2020-01-01T00:00:00.000Z" },
    { now: Date.parse("2025-01-01") },
  );
  assert.equal(s.mode, "demo");
  assert.match(s.warnings.join(" "), /expired/i);
});

test("evaluateLicence active site is licensed", () => {
  const s = evaluateLicence(valid, { now: Date.now() });
  assert.equal(s.mode, "licensed");
  assert.equal(s.valid, true);
});