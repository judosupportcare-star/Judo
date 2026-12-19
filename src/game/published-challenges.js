import { normalizeQuestionRecord, sortQuestionSets } from "../admin/question-utils.js";

export function normalizePublishedChallengeCards(documents) {
  if (!Array.isArray(documents)) {
    throw new TypeError("Published game cards must be an array.");
  }

  return sortQuestionSets(documents
    .map(({ id, data }) => normalizeQuestionRecord(id, data, { published: true }))
    .filter((record) => record?.truth.active && record?.dare.active))
    .map((record) => ({
      id: record.id,
      truth: record.truth.text,
      dare: record.dare.text,
    }));
}
