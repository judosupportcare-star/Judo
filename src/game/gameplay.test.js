import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chooseGameCategory,
  confirmGameTurn,
  confirmPenaltyTurn,
  createGameState,
} from "./gameplay.js";

function makeCards(count) {
  return Array.from({ length: count }, (_, index) => ({
    id: `card-${index + 1}`,
    truth: `Truth ${index + 1}`,
    dare: `Dare ${index + 1}`,
  }));
}

test("free-trial games use the configured card limit and finish at that limit", () => {
  const game = createGameState(["Player one", "Player two"], 10, makeCards(51));
  assert.equal(game.challengeDeck.length, 10);

  for (let index = 0; index < 10; index += 1) {
    const category = Math.floor(index / 2) % 2 === 0 ? "TRUTH" : "DARE";
    assert.equal(chooseGameCategory(game, category).allowed, true);
    const result = confirmGameTurn(game);
    assert.equal(result.ok, true);
    assert.equal(result.isComplete, index === 9);
  }
  assert.equal(game.usedChallengeIds.length, 10);
  assert.equal(game.isComplete, true);
});

test("unlimited subscription games retain the full challenge deck", () => {
  assert.equal(createGameState(["Player one", "Player two"], null, makeCards(51)).challengeDeck.length, 51);
});

test("trial deck cards retain the admin-selected order", () => {
  const cards = makeCards(3);
  const game = createGameState(["Player one", "Player two"], 3, cards, false);

  assert.deepEqual(game.challengeDeck.map((card) => card.id), cards.map((card) => card.id));
});

test("a turn cannot be confirmed before Truth or Dare is selected", () => {
  const game = createGameState(["Player one", "Player two"], 1, makeCards(1));

  assert.deepEqual(confirmGameTurn(game), {
    ok: false,
    message: "Choose Truth or Dare before confirming your turn.",
  });
  assert.equal(game.challengeIndex, 0);
});

test("a completed penalty consumes the current card and advances without counting Truth or Dare", () => {
  const game = createGameState(["Player one", "Player two"], 2, makeCards(2), false);
  assert.equal(chooseGameCategory(game, "TRUTH").allowed, true);

  const result = confirmPenaltyTurn(game);

  assert.deepEqual(result, {
    ok: true,
    isComplete: false,
    currentPlayerIndex: 1,
    round: 1,
  });
  assert.equal(game.challengeIndex, 1);
  assert.deepEqual(game.usedChallengeIds, ["card-1"]);
  assert.equal(game.pendingChoice, null);
  assert.deepEqual(game.playerHistories[0], []);
  assert.deepEqual(game.playerChoiceCounts[0], { truth: 0, dare: 0 });

  assert.equal(chooseGameCategory(game, "DARE").allowed, true);
  assert.equal(confirmPenaltyTurn(game).isComplete, true);
  assert.deepEqual(game.usedChallengeIds, ["card-1", "card-2"]);
  assert.equal(game.isComplete, true);
});

test("a penalty can complete the turn when neither Truth nor Dare was selected", () => {
  const game = createGameState(["Player one", "Player two"], 1, makeCards(1));

  const result = confirmPenaltyTurn(game);

  assert.deepEqual(result, {
    ok: true,
    isComplete: true,
    currentPlayerIndex: 0,
    round: 1,
  });
  assert.equal(game.challengeIndex, 1);
  assert.deepEqual(game.usedChallengeIds, ["card-1"]);
  assert.deepEqual(game.playerHistories[0], []);
  assert.deepEqual(game.playerChoiceCounts[0], { truth: 0, dare: 0 });
});
