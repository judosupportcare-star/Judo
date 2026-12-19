import assert from "node:assert/strict";
import test from "node:test";
import { normalizeDashboardRequest } from "../src/dashboard-data.js";

const validRequest = {
  todayStartAt: "2026-11-27T00:00:00.000Z",
  monthStartAt: "2026-11-01T00:00:00.000Z",
  buckets: [
    {
      label: "Nov 27",
      startAt: "2026-11-27T00:00:00.000Z",
      endAt: "2026-11-28T00:00:00.000Z",
    },
  ],
};

test("normalizes valid dashboard date filters", () => {
  const result = normalizeDashboardRequest(validRequest);

  assert.equal(result.buckets.length, 1);
  assert.equal(result.buckets[0].label, "Nov 27");
  assert.equal(result.buckets[0].startAt.toISOString(), validRequest.buckets[0].startAt);
});

test("rejects overlapping or reversed chart buckets", () => {
  assert.throws(
    () => normalizeDashboardRequest({
      ...validRequest,
      buckets: [
        validRequest.buckets[0],
        {
          label: "Nov 27 again",
          startAt: "2026-11-27T12:00:00.000Z",
          endAt: "2026-11-28T00:00:00.000Z",
        },
      ],
    }),
    (error) => error.code === "invalid-argument",
  );
});

test("rejects dashboard ranges longer than one year", () => {
  assert.throws(
    () => normalizeDashboardRequest({
      ...validRequest,
      buckets: [{
        label: "Long range",
        startAt: "2025-01-01T00:00:00.000Z",
        endAt: "2026-11-27T00:00:00.000Z",
      }],
    }),
    (error) => error.code === "invalid-argument",
  );
});

test("rejects excessive chart bucket counts", () => {
  assert.throws(
    () => normalizeDashboardRequest({
      ...validRequest,
      buckets: Array.from({ length: 54 }, (_, index) => ({
        label: `Bucket ${index}`,
        startAt: `2026-11-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`,
        endAt: `2026-11-${String(index + 2).padStart(2, "0")}T00:00:00.000Z`,
      })),
    }),
    (error) => error.code === "invalid-argument",
  );
});
