import assert from "node:assert/strict";
import test from "node:test";
import {
  customerErrorMessage,
  customerNameRange,
  isCustomerEmailSearch,
  looksLikeCustomerUid,
  normalizeCustomerRecord,
  normalizeCustomerSearch,
  sortCustomersByJoined,
} from "../src/admin/customer-utils.js";

function stamp(milliseconds) {
  return { toDate: () => new Date(milliseconds) };
}

test("normalizeCustomerSearch trims input and caps the length", () => {
  assert.equal(normalizeCustomerSearch("  hello  "), "hello");
  assert.equal(normalizeCustomerSearch("x".repeat(200)).length, 120);
  assert.equal(normalizeCustomerSearch(42), "");
  assert.equal(normalizeCustomerSearch(null), "");
});

test("search helpers distinguish email, uid, and name terms", () => {
  assert.equal(isCustomerEmailSearch("user@example.com"), true);
  assert.equal(isCustomerEmailSearch("Jane Doe"), false);
  assert.equal(looksLikeCustomerUid("AbCdEf0123456789AbCdEf0123"), true);
  assert.equal(looksLikeCustomerUid("Jane Doe"), false);
  assert.equal(looksLikeCustomerUid("short"), false);
  assert.deepEqual(customerNameRange("Jane"), { start: "Jane", end: "Jane\uf8ff" });
  assert.deepEqual(customerNameRange("  "), { start: "", end: "" });
});

test("normalizeCustomerRecord fills safe defaults and rejects missing ids", () => {
  const joined = stamp(Date.UTC(2026, 0, 1));
  const record = normalizeCustomerRecord("uid-1", {
    name: "  Jane Doe  ",
    email: "  jane@example.com  ",
    createdAt: joined,
  });
  assert.equal(record.id, "uid-1");
  assert.equal(record.name, "Jane Doe");
  assert.equal(record.email, "jane@example.com");
  assert.equal(record.createdAt, joined);

  const sparse = normalizeCustomerRecord("uid-2", {});
  assert.equal(sparse.name, "Name unavailable");
  assert.equal(sparse.email, "Email unavailable");
  assert.equal(sparse.createdAt, null);

  assert.equal(normalizeCustomerRecord("", {}), null);
  assert.equal(normalizeCustomerRecord(null, {}), null);
  assert.equal(normalizeCustomerRecord("uid-3", { createdAt: "yesterday" }).createdAt, null);
});

test("sortCustomersByJoined orders newest first with unknown dates last", () => {
  const sorted = sortCustomersByJoined([
    { id: "a", createdAt: stamp(Date.UTC(2026, 0, 1)) },
    { id: "b", createdAt: null },
    { id: "c", createdAt: stamp(Date.UTC(2026, 5, 1)) },
    { id: "d", createdAt: stamp(Date.UTC(2026, 0, 1)) },
  ]);
  assert.deepEqual(sorted.map((record) => record.id), ["c", "a", "d", "b"]);
});

test("customerErrorMessage maps permission, index, and connectivity failures", () => {
  assert.match(customerErrorMessage({ code: "permission-denied" }), /permission/);
  assert.match(customerErrorMessage({ code: "failed-precondition" }), /index/);
  assert.match(customerErrorMessage({ code: "unavailable" }), /unavailable/);
  assert.match(customerErrorMessage({}), /Could not load/);
});
