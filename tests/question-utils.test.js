import assert from "node:assert/strict";
import test from "node:test";
import {
  buildExistingQuestionSets,
  isLegacyQuestionRecord,
  isQuestionType,
  normalizeQuestionCategory,
  normalizeQuestionRecord,
  normalizeQuestionText,
  planLegacyQuestionMigration,
  questionErrorMessage,
  questionSetContent,
  questionTypeLabel,
  sameQuestionSetContent,
  sortQuestionSets,
  validateQuestionPair,
} from "../src/admin/question-utils.js";

function stamp(milliseconds) {
  return { toDate: () => new Date(milliseconds) };
}

const now = stamp(Date.UTC(2026, 0, 1));

function validRecord(overrides = {}) {
  return {
    setNumber: 1,
    truth: { text: "Who is your crush?", category: "Relationship", active: true },
    dare: { text: "Text your crush.", category: "Party", active: true },
    order: 0,
    version: 1,
    updatedAt: now,
    updatedBy: "user-admin",
    ...overrides,
  };
}

test("question types and labels are restricted to truth and dare", () => {
  assert.equal(isQuestionType("truth"), true);
  assert.equal(isQuestionType("dare"), true);
  assert.equal(isQuestionType("challenge"), false);
  assert.equal(questionTypeLabel("truth"), "Truth");
  assert.equal(questionTypeLabel("dare"), "Dare");
  assert.equal(questionTypeLabel("nonsense"), "");
});

test("text and category normalizers trim and collapse whitespace", () => {
  assert.equal(normalizeQuestionText("  Who   is your crush?  "), "Who is your crush?");
  assert.equal(normalizeQuestionText(null), "");
  assert.equal(normalizeQuestionCategory("  Deep   talk "), "Deep talk");
  assert.equal(normalizeQuestionCategory(undefined), "");
});

test("validateQuestionPair accepts a complete set and normalizes both sides", () => {
  const set = validateQuestionPair({
    truth: { text: "  Who   is your crush?  ", category: " Relationship ", active: true },
    dare: { text: "Text your crush.", category: "", active: false },
    setNumber: "2",
    order: "3",
  });
  assert.deepEqual(set, {
    truth: { text: "Who is your crush?", category: "Relationship", active: true },
    dare: { text: "Text your crush.", category: "", active: false },
    setNumber: 2,
    order: 3,
  });
});

test("validateQuestionPair refuses an incomplete or invalid set", () => {
  const base = {
    truth: { text: "Valid truth", category: "", active: true },
    dare: { text: "Valid dare", category: "", active: true },
    setNumber: 1,
    order: 0,
  };
  assert.throws(
    () => validateQuestionPair({ ...base, truth: { text: "   ", category: "", active: true } }),
    /1 to 280 characters/,
  );
  assert.throws(
    () => validateQuestionPair({ ...base, dare: { text: "", category: "", active: true } }),
    /1 to 280 characters/,
  );
  assert.throws(() => validateQuestionPair({ ...base, dare: undefined }), /1 to 280 characters/);
  assert.throws(() => validateQuestionPair({ ...base, truth: undefined }), /1 to 280 characters/);
  assert.throws(
    () => validateQuestionPair({ ...base, truth: { text: "x".repeat(281), category: "", active: true } }),
    /1 to 280 characters/,
  );
  assert.throws(
    () => validateQuestionPair({ ...base, dare: { text: "ok", category: "x".repeat(61), active: true } }),
    /Category/,
  );
  assert.throws(
    () => validateQuestionPair({ ...base, truth: { text: "ok", category: "", active: "yes" } }),
    /Active status/,
  );
  assert.throws(() => validateQuestionPair({ ...base, setNumber: 0 }), /Set number/);
  assert.throws(() => validateQuestionPair({ ...base, setNumber: "abc" }), /Set number/);
  assert.throws(() => validateQuestionPair({ ...base, order: -1 }), /Display order/);
  assert.throws(() => validateQuestionPair({ ...base, order: "abc" }), /Display order/);
});

test("normalizeQuestionRecord validates paired drafts and published records", () => {
  const draft = normalizeQuestionRecord("question-set-1", validRecord(), { published: false });
  assert.equal(draft.id, "question-set-1");
  assert.equal(draft.setNumber, 1);
  assert.deepEqual(draft.truth, { text: "Who is your crush?", category: "Relationship", active: true });
  assert.deepEqual(draft.dare, { text: "Text your crush.", category: "Party", active: true });
  assert.equal(draft.publishedAt, undefined);

  const published = normalizeQuestionRecord("question-set-2", validRecord({ publishedAt: now }), { published: true });
  assert.ok(published);
  assert.equal(published.publishedAt, now);
});

test("normalizeQuestionRecord rejects malformed or one-sided records", () => {
  const { dare, ...withoutDare } = validRecord();
  const { truth, ...withoutTruth } = validRecord();
  assert.equal(normalizeQuestionRecord("question-set-1", { ...validRecord(), surprise: true }, { published: false }), null);
  assert.equal(normalizeQuestionRecord("question-set-1", withoutDare, { published: false }), null);
  assert.equal(normalizeQuestionRecord("question-set-1", withoutTruth, { published: false }), null);
  assert.equal(
    normalizeQuestionRecord(
      "question-set-1",
      validRecord({ truth: { text: "ok", category: "", active: true, extra: 1 } }),
      { published: false },
    ),
    null,
  );
  assert.equal(normalizeQuestionRecord("question-set-1", validRecord({ setNumber: 0 }), { published: false }), null);
  assert.equal(normalizeQuestionRecord("question-set-1", validRecord({ setNumber: 100001 }), { published: false }), null);
  assert.equal(normalizeQuestionRecord("question-set-1", validRecord({ version: 0 }), { published: false }), null);
  assert.equal(normalizeQuestionRecord("question-set-1", validRecord({ version: "1" }), { published: false }), null);
  assert.equal(normalizeQuestionRecord("question-set-1", validRecord({ order: -5 }), { published: false }), null);
  assert.equal(normalizeQuestionRecord("question-set-1", validRecord({ updatedAt: "yesterday" }), { published: false }), null);
  assert.equal(normalizeQuestionRecord("question-set-1", validRecord(), { published: true }), null);
  assert.equal(normalizeQuestionRecord("", validRecord(), { published: false }), null);
});

test("questionSetContent and sameQuestionSetContent compare the editable set fields", () => {
  const content = questionSetContent(validRecord());
  assert.deepEqual(content, {
    truth: { text: "Who is your crush?", category: "Relationship", active: true },
    dare: { text: "Text your crush.", category: "Party", active: true },
    setNumber: 1,
    order: 0,
  });
  assert.equal(questionSetContent(null), null);
  assert.equal(sameQuestionSetContent(content, { ...content }), true);
  assert.equal(sameQuestionSetContent(content, { ...content, dare: { ...content.dare, active: false } }), false);
  assert.equal(sameQuestionSetContent(content, { ...content, order: 9 }), false);
  assert.equal(sameQuestionSetContent(null, content), false);
});

test("sortQuestionSets orders by set number then display order then id", () => {
  const sorted = sortQuestionSets([
    { id: "c", order: 2, setNumber: 3 },
    { id: "a", order: 0, setNumber: 2 },
    { id: "b", order: 0, setNumber: 1 },
  ]);
  assert.deepEqual(sorted.map((entry) => entry.id), ["b", "a", "c"]);
});

test("sortQuestionSets treats a missing set number as last", () => {
  const sorted = sortQuestionSets([
    { id: "missing" },
    { id: "five", order: 0, setNumber: 5 },
    { id: "one", order: 0, setNumber: 1 },
  ]);
  assert.deepEqual(sorted.map((entry) => entry.id), ["one", "five", "missing"]);
});

test("sortQuestionSets orders editor entries by their working set content", () => {
  const sorted = sortQuestionSets([
    { id: "third", content: { setNumber: 3, order: 2 } },
    { id: "first", content: { setNumber: 1, order: 0 } },
    { id: "second", draft: { setNumber: 2, order: 1 } },
  ]);
  assert.deepEqual(sorted.map((entry) => entry.id), ["first", "second", "third"]);
});

test("buildExistingQuestionSets builds deterministic paired set ids and skips incomplete pairs", () => {
  const sets = buildExistingQuestionSets([
    { id: 1, truth: "Who is your crush?", dare: "Text your crush." },
    { id: 2, truth: "  Spaced   text  ", dare: "" },
    { id: 3, truth: "", dare: "Do a dance." },
  ]);
  assert.deepEqual(sets.map((set) => set.id), ["question-set-classic-1"]);
  assert.deepEqual(sets[0], {
    id: "question-set-classic-1",
    truth: { text: "Who is your crush?", category: "", active: true },
    dare: { text: "Text your crush.", category: "", active: true },
    setNumber: 1,
    order: 0,
  });

  const categorized = buildExistingQuestionSets(
    [{ id: 1, truth: "A truth", dare: "A dare" }],
    { category: "Funny" },
  );
  assert.equal(categorized[0].truth.category, "Funny");
  assert.equal(categorized[0].dare.category, "Funny");
  assert.deepEqual(buildExistingQuestionSets(null), []);
});

test("isLegacyQuestionRecord recognizes only single per-question records", () => {
  assert.equal(isLegacyQuestionRecord({ text: "Who?", type: "truth" }), true);
  assert.equal(isLegacyQuestionRecord({ text: "Do it", type: "dare" }), true);
  assert.equal(isLegacyQuestionRecord({ text: "Who?", type: "parody" }), false);
  assert.equal(isLegacyQuestionRecord({ text: "Who?", type: "truth", truth: {}, dare: {} }), false);
  assert.equal(isLegacyQuestionRecord(validRecord()), false);
  assert.equal(isLegacyQuestionRecord(null), false);
});

test("planLegacyQuestionMigration pairs classic records and reports the rest", () => {
  const legacy = (text, type, order, extra = {}) => ({
    text,
    type,
    order,
    category: extra.category || "",
    active: extra.active ?? true,
    version: 1,
    updatedAt: now,
    updatedBy: "user-admin",
  });

  const plan = planLegacyQuestionMigration([
    { id: "question-classic-1-truth", data: legacy("Truth one", "truth", 0), published: true },
    { id: "question-classic-1-dare", data: legacy("Dare one", "dare", 0, { category: "Party", active: false }), published: true },
    { id: "question-classic-2-truth", data: legacy("Orphan truth", "truth", 1), published: false },
    { id: "question-abc", data: legacy("Loose dare", "dare", 5), published: false },
    { id: "question-set-classic-9", data: validRecord(), published: true },
  ]);

  assert.equal(plan.sets.length, 1);
  assert.deepEqual(plan.sets[0], {
    id: "question-set-classic-1",
    truth: { text: "Truth one", category: "", active: true },
    dare: { text: "Dare one", category: "Party", active: false },
    setNumber: 1,
    order: 0,
    published: true,
    sourceIds: { truth: "question-classic-1-truth", dare: "question-classic-1-dare" },
  });
  assert.deepEqual(
    plan.unpaired.map((record) => record.id).sort(),
    ["question-abc", "question-classic-2-truth"],
  );

  assert.deepEqual(planLegacyQuestionMigration(null), { sets: [], unpaired: [] });
});

test("questionErrorMessage maps permission and connectivity failures", () => {
  assert.match(questionErrorMessage({ code: "permission-denied" }), /permission/);
  assert.match(questionErrorMessage({ code: "unavailable" }), /unavailable/);
  assert.match(questionErrorMessage({ code: "deadline-exceeded" }), /unavailable/);
  assert.match(questionErrorMessage({
    code: "game-card-catalog-sync-failed",
    message: "The playable card catalog could not be updated. Retry.",
  }), /playable card catalog could not be updated/);
  assert.match(questionErrorMessage({}), /Could not complete/);
});
