import assert from "node:assert/strict";
import { test } from "node:test";
import { createGameState } from "./gameplay.js";
import { normalizePublishedChallengeCards } from "./published-challenges.js";

function publishedDocument(id, setNumber, active = true) {
  const timestamp = { toDate: () => new Date("2026-01-01T00:00:00.000Z") };
  return {
    id,
    data: {
      setNumber,
      truth: { text: `Truth ${setNumber}`, category: "", active },
      dare: { text: `Dare ${setNumber}`, category: "", active },
      order: setNumber,
      version: 1,
      updatedAt: timestamp,
      updatedBy: "admin-1",
      publishedAt: timestamp,
    },
  };
}

test("published active cards drive gameplay and respect a configured free-trial limit above ten", () => {
  const cards = normalizePublishedChallengeCards(
    Array.from({ length: 25 }, (_, index) => publishedDocument(`card-${index + 1}`, index + 1)),
  );
  const game = createGameState(["Player one", "Player two"], 20, cards);

  assert.equal(cards.length, 25);
  assert.equal(game.challengeDeck.length, 20);
  assert.ok(game.challengeDeck.every((card) => card.id.startsWith("card-")));
});

test("published inactive cards are excluded without restoring the built-in deck", () => {
  const cards = normalizePublishedChallengeCards([
    publishedDocument("inactive-card", 1, false),
  ]);

  assert.deepEqual(cards, []);
  assert.throws(
    () => createGameState(["Player one", "Player two"], 10, cards),
    /No active game cards are published/,
  );
});

test("an empty published collection remains empty rather than restoring built-in cards", () => {
  assert.deepEqual(normalizePublishedChallengeCards([]), []);
  assert.throws(
    () => createGameState(["Player one", "Player two"], null, []),
    /No active game cards are published/,
  );
});
