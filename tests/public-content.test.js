import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizePublicSettings,
  normalizePublishedPolicies,
} from "../src/components/public-content.js";

function stamp(milliseconds) {
  return { toDate: () => new Date(milliseconds) };
}

const publishedMetadata = {
  updatedAt: stamp(Date.UTC(2026, 0, 1)),
  updatedBy: "user-admin",
};

test("public settings preserve explicitly enabled and paused ticker states", () => {
  assert.deepEqual(
    normalizePublicSettings({ ...publishedMetadata, tickerAnimationEnabled: true }),
    { tickerAnimationEnabled: true },
  );
  assert.deepEqual(
    normalizePublicSettings({ ...publishedMetadata, tickerAnimationEnabled: false }),
    { tickerAnimationEnabled: false },
  );
});

test("public settings preserve a valid editable ticker message only", () => {
  assert.deepEqual(
    normalizePublicSettings({ ...publishedMetadata, tickerText: "JUDO ALL NIGHT" }),
    { tickerText: "JUDO ALL NIGHT" },
  );
  assert.deepEqual(
    normalizePublicSettings({ ...publishedMetadata, tickerText: "x".repeat(81) }),
    {},
  );
  assert.deepEqual(
    normalizePublicSettings({ ...publishedMetadata, tickerText: true }),
    {},
  );
});

test("legacy and invalid ticker settings leave the default animation unchanged", () => {
  assert.deepEqual(normalizePublicSettings(publishedMetadata), {});
  assert.deepEqual(
    normalizePublicSettings({ ...publishedMetadata, tickerAnimationEnabled: "false" }),
    {},
  );
  assert.equal(normalizePublicSettings({ ...publishedMetadata, updatedAt: "not-a-timestamp" }), null);
});

test("published policies normalize into the same customer-facing policy keys", () => {
  const metadata = {
    version: 1,
    publishedAt: stamp(Date.UTC(2026, 0, 1)),
    updatedAt: stamp(Date.UTC(2026, 0, 1)),
    updatedBy: "user-admin",
  };
  const policy = (id, body) => ({
    id,
    data: () => ({
      ...metadata,
      title: id,
      introduction: "",
      body,
    }),
  });

  const policies = normalizePublishedPolicies([
    policy("terms", "## Published terms\nUpdated wording."),
    policy("privacy", "Updated privacy wording."),
    policy("unknown-policy", "Should not be shown."),
  ]);

  assert.equal(policies.terms.body, "## Published terms\nUpdated wording.");
  assert.equal(policies.privacy.body, "Updated privacy wording.");
  assert.equal(policies["unknown-policy"], undefined);
  assert.ok(policies.support);
});

test("published Terms without a section heading are ignored by the website normalizer", () => {
  const stampValue = stamp(Date.UTC(2026, 0, 1));
  const policies = normalizePublishedPolicies([{
    id: "terms",
    data: () => ({
      version: 1,
      publishedAt: stampValue,
      updatedAt: stampValue,
      updatedBy: "user-admin",
      title: "Terms",
      introduction: "",
      body: "Plain text without a section heading.",
    }),
  }]);

  assert.equal(policies.terms, undefined);
});
