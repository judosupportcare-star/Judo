export const questionTypes = ["truth", "dare"];

export const questionTypeLabels = {
  truth: "Truth",
  dare: "Dare",
};

export const suggestedQuestionCategories = [
  "Funny",
  "Deep",
  "Party",
  "Relationship",
  "Friendship",
  "Spicy",
];

const maxQuestionTextLength = 280;
const maxQuestionCategoryLength = 60;
const maxQuestionOrder = 100000;
const maxSetNumber = 100000;

export function isQuestionType(value) {
  return questionTypes.includes(value);
}

export function questionTypeLabel(value) {
  return questionTypeLabels[value] || "";
}

export function normalizeQuestionText(value) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

export function normalizeQuestionCategory(value) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

function isTimestamp(value) {
  return value && typeof value.toDate === "function" && Number.isFinite(value.toDate().getTime());
}

function validateQuestionSide({ text, category, active }) {
  const normalizedText = normalizeQuestionText(text);
  if (!normalizedText || normalizedText.length > maxQuestionTextLength) {
    throw new Error(`Each question needs text from 1 to ${maxQuestionTextLength} characters.`);
  }
  const normalizedCategory = normalizeQuestionCategory(category);
  if (normalizedCategory.length > maxQuestionCategoryLength) {
    throw new Error(`Category must be no longer than ${maxQuestionCategoryLength} characters.`);
  }
  if (typeof active !== "boolean") {
    throw new Error("Active status must be on or off.");
  }
  return {
    text: normalizedText,
    category: normalizedCategory,
    active,
  };
}

export function validateQuestionPair({ truth, dare, setNumber, order }) {
  const truthSide = validateQuestionSide(truth || {});
  const dareSide = validateQuestionSide(dare || {});
  const numericSetNumber = Number(setNumber);
  if (!Number.isSafeInteger(numericSetNumber) || numericSetNumber < 1 || numericSetNumber > maxSetNumber) {
    throw new Error(`Set number must be a whole number from 1 to ${maxSetNumber.toLocaleString("en-IN")}.`);
  }
  const numericOrder = Number(order);
  if (!Number.isSafeInteger(numericOrder) || numericOrder < 0 || numericOrder > maxQuestionOrder) {
    throw new Error(`Display order must be a whole number from 0 to ${maxQuestionOrder.toLocaleString("en-IN")}.`);
  }
  return {
    truth: truthSide,
    dare: dareSide,
    setNumber: numericSetNumber,
    order: numericOrder,
  };
}

function validSide(data) {
  return data
    && typeof data === "object"
    && !Array.isArray(data)
    && Object.keys(data).length === 3
    && typeof data.text === "string"
    && data.text.length >= 1
    && data.text.length <= maxQuestionTextLength
    && typeof data.category === "string"
    && data.category.length <= maxQuestionCategoryLength
    && typeof data.active === "boolean";
}

export function normalizeQuestionRecord(id, data, { published = false } = {}) {
  const allowedFields = new Set([
    "setNumber",
    "truth",
    "dare",
    "order",
    "version",
    "updatedAt",
    "updatedBy",
    ...(published ? ["publishedAt"] : []),
  ]);
  if (typeof id !== "string"
    || !id
    || !data
    || Object.keys(data).some((key) => !allowedFields.has(key))
    || !Number.isInteger(data.setNumber)
    || data.setNumber < 1
    || data.setNumber > maxSetNumber
    || !validSide(data.truth)
    || !validSide(data.dare)
    || !Number.isInteger(data.order)
    || data.order < 0
    || data.order > maxQuestionOrder
    || !Number.isInteger(data.version)
    || data.version < 1
    || !isTimestamp(data.updatedAt)
    || typeof data.updatedBy !== "string"
    || !data.updatedBy
    || (published && !isTimestamp(data.publishedAt))) {
    return null;
  }
  return {
    id,
    setNumber: data.setNumber,
    truth: { ...data.truth },
    dare: { ...data.dare },
    order: data.order,
    version: data.version,
    updatedAt: data.updatedAt,
    updatedBy: data.updatedBy,
    ...(published ? { publishedAt: data.publishedAt } : {}),
  };
}

export function buildExistingQuestionSets(challenges, { category = "" } = {}) {
  const sets = [];
  if (!Array.isArray(challenges)) return sets;
  challenges.forEach((challenge, index) => {
    const sourceId = String(challenge?.id ?? index + 1);
    const truthText = normalizeQuestionText(challenge?.truth);
    const dareText = normalizeQuestionText(challenge?.dare);
    if (!truthText || !dareText) return;
    let normalized;
    try {
      normalized = validateQuestionPair({
        truth: { text: truthText, category, active: true },
        dare: { text: dareText, category, active: true },
        setNumber: index + 1,
        order: index,
      });
    } catch {
      return;
    }
    sets.push({
      id: `question-set-classic-${sourceId}`,
      ...normalized,
    });
  });
  return sets;
}

const legacyQuestionIdPattern = /^question-classic-(\d+)-(truth|dare)$/;

export function isLegacyQuestionRecord(data) {
  return Boolean(data)
    && typeof data === "object"
    && !Array.isArray(data)
    && !("truth" in data)
    && !("dare" in data)
    && typeof data.text === "string"
    && isQuestionType(data.type);
}

export function planLegacyQuestionMigration(records) {
  const groups = new Map();
  const unpaired = [];
  for (const record of Array.isArray(records) ? records : []) {
    const id = record?.id;
    const data = record?.data;
    if (typeof id !== "string" || !id || !isLegacyQuestionRecord(data)) continue;
    const match = legacyQuestionIdPattern.exec(id);
    if (!match) {
      unpaired.push({ id, type: data.type });
      continue;
    }
    const number = Number(match[1]);
    const side = match[2];
    if (!groups.has(number)) groups.set(number, { truth: null, dare: null });
    groups.get(number)[side] = { id, data, published: record.published === true };
  }

  const sets = [];
  const orderedGroups = [...groups.entries()].sort((first, second) => first[0] - second[0]);
  for (const [number, group] of orderedGroups) {
    if (!group.truth || !group.dare) {
      if (group.truth) unpaired.push({ id: group.truth.id, type: "truth" });
      if (group.dare) unpaired.push({ id: group.dare.id, type: "dare" });
      continue;
    }
    const order = Math.min(
      Number.isInteger(group.truth.data.order) ? group.truth.data.order : number - 1,
      Number.isInteger(group.dare.data.order) ? group.dare.data.order : number - 1,
    );
    let content;
    try {
      content = validateQuestionPair({
        truth: {
          text: normalizeQuestionText(group.truth.data.text),
          category: normalizeQuestionCategory(group.truth.data.category),
          active: group.truth.data.active !== false,
        },
        dare: {
          text: normalizeQuestionText(group.dare.data.text),
          category: normalizeQuestionCategory(group.dare.data.category),
          active: group.dare.data.active !== false,
        },
        setNumber: number,
        order,
      });
    } catch {
      unpaired.push({ id: group.truth.id, type: "truth" });
      unpaired.push({ id: group.dare.id, type: "dare" });
      continue;
    }
    sets.push({
      id: `question-set-classic-${number}`,
      ...content,
      published: group.truth.published || group.dare.published,
      sourceIds: { truth: group.truth.id, dare: group.dare.id },
    });
  }
  return { sets, unpaired };
}

export function questionSetContent(record) {
  return record ? {
    truth: {
      text: record.truth.text,
      category: record.truth.category,
      active: record.truth.active,
    },
    dare: {
      text: record.dare.text,
      category: record.dare.category,
      active: record.dare.active,
    },
    setNumber: record.setNumber,
    order: record.order,
  } : null;
}

export function sameQuestionSetContent(first, second) {
  if (!first || !second) return false;
  return first.setNumber === second.setNumber
    && first.order === second.order
    && first.truth.text === second.truth.text
    && first.truth.category === second.truth.category
    && first.truth.active === second.truth.active
    && first.dare.text === second.dare.text
    && first.dare.category === second.dare.category
    && first.dare.active === second.dare.active;
}

// Accepts either a flat question-set record (with setNumber/order) or an editor
// entry that wraps the working set in content/draft/published.
function questionSetKey(item) {
  return item?.content || item?.draft || item?.published || item || {};
}

export function sortQuestionSets(records) {
  return [...records].sort((first, second) => {
    const firstKey = questionSetKey(first);
    const secondKey = questionSetKey(second);
    const firstNumber = Number.isInteger(firstKey.setNumber) ? firstKey.setNumber : Number.MAX_SAFE_INTEGER;
    const secondNumber = Number.isInteger(secondKey.setNumber) ? secondKey.setNumber : Number.MAX_SAFE_INTEGER;
    if (firstNumber !== secondNumber) return firstNumber - secondNumber;
    const firstOrder = Number.isInteger(firstKey.order) ? firstKey.order : Number.MAX_SAFE_INTEGER;
    const secondOrder = Number.isInteger(secondKey.order) ? secondKey.order : Number.MAX_SAFE_INTEGER;
    return firstOrder - secondOrder
      || String(firstKey.id ?? first?.id ?? "").localeCompare(String(secondKey.id ?? second?.id ?? ""));
  });
}

export function questionErrorMessage(error) {
  if (error?.code === "game-card-catalog-sync-failed" && typeof error.message === "string") {
    return error.message;
  }
  if (error?.code === "permission-denied") {
    return "You do not have permission to manage questions.";
  }
  if (error?.code === "unavailable" || error?.code === "deadline-exceeded") {
    return "Firestore is unavailable. Check your connection and try again.";
  }
  return "Could not complete the question request. Check the connection and your access.";
}
