import assert from "node:assert/strict";
import { test } from "node:test";
import { getAllowedPlayerCounts } from "./room-player-count.js";

test("player choices stop at the configured maximum", () => {
  assert.deepEqual(getAllowedPlayerCounts(8), [2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(getAllowedPlayerCounts(10), [2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

test("player choices reject a missing or invalid maximum", () => {
  assert.throws(() => getAllowedPlayerCounts(1), /maximum player setting is invalid/i);
  assert.throws(() => getAllowedPlayerCounts(Number.NaN), /maximum player setting is invalid/i);
});
