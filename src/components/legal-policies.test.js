import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getCustomerPolicyContentSnapshot,
  isValidSupportEmail,
  setPublishedPolicies,
} from "./legal-policies.js";

test("Support content accepts only one bounded email address", () => {
  assert.equal(isValidSupportEmail("help@example.com"), true);
  assert.equal(isValidSupportEmail(" help@example.com "), true);
  assert.equal(isValidSupportEmail("Contact JUDO at help@example.com"), false);
  assert.equal(isValidSupportEmail("help@example"), false);
  assert.equal(isValidSupportEmail(""), false);
});

test("customer consent content follows the current published Footer policies", () => {
  const keys = ["terms", "privacy", "community", "refund"];
  const published = Object.fromEntries(keys.map((key, index) => [key, {
    title: `Updated ${key}`,
    introduction: `Introduction ${key}`,
    body: `## Updated content ${key}`,
    version: index + 1,
  }]));
  setPublishedPolicies(published);

  const snapshot = getCustomerPolicyContentSnapshot();
  for (const key of keys) {
    assert.equal(snapshot[key].title, published[key].title);
    assert.equal(snapshot[key].introduction, published[key].introduction);
    assert.equal(snapshot[key].body, published[key].body);
    assert.equal(snapshot[key].version, published[key].version);
  }

  setPublishedPolicies({});
});
