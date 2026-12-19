import assert from "node:assert/strict";
import { test } from "node:test";
import { createSelectionModel } from "./selection-mode.js";

test("selection is available only in selection mode and select-all can be narrowed", () => {
  const selection = createSelectionModel();
  selection.set(["report-1"], true);
  assert.deepEqual(selection.getSelectedIds(), []);

  selection.enter();
  selection.set(["report-1", "report-2", "report-2"], true);
  assert.deepEqual(selection.getSelectedIds(), ["report-1", "report-2"]);
  assert.deepEqual(selection.visibleState(["report-1", "report-2"]), {
    checked: true,
    indeterminate: false,
  });

  selection.set(["report-2"], false);
  assert.deepEqual(selection.visibleState(["report-1", "report-2"]), {
    checked: false,
    indeterminate: true,
  });
});

test("cancel exits selection mode and clears every selection", () => {
  const selection = createSelectionModel();
  selection.enter();
  selection.set(["review-1", "review-2"], true);
  selection.cancel();

  assert.equal(selection.active, false);
  assert.deepEqual(selection.getSelectedIds(), []);
  assert.deepEqual(selection.visibleState(["review-1"]), {
    checked: false,
    indeterminate: false,
  });
});

test("selecting a matching result set retains unique valid IDs", () => {
  const selection = createSelectionModel();
  selection.enter();
  selection.select(["review-1", "", "review-1", "review-2"]);

  assert.deepEqual(selection.getSelectedIds(), ["review-1", "review-2"]);
});
