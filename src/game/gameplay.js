const CHOICES = new Set(["TRUTH", "DARE"]);

function shuffleChallengeCards(cards) {
  const shuffledCards = [...cards];
  for (let index = shuffledCards.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [shuffledCards[index], shuffledCards[swapIndex]] = [shuffledCards[swapIndex], shuffledCards[index]];
  }
  return shuffledCards;
}

export function createGameState(players, cardLimit = null, availableCards, shuffleCards = true) {
  if (!Array.isArray(players) || players.length < 2 || players.length > 20
    || players.some((player) => typeof player !== "string" || !player.trim())) {
    throw new Error("A game requires between 2 and 20 named players.");
  }
  if (cardLimit !== null
    && (!Number.isSafeInteger(cardLimit) || cardLimit < 1 || cardLimit > 1_000)) {
    throw new Error("The game card limit is invalid.");
  }
  if (!Array.isArray(availableCards)) {
    throw new Error("Published game cards could not be loaded.");
  }
  if (typeof shuffleCards !== "boolean") {
    throw new Error("The game card order is invalid.");
  }

  const validCards = availableCards.filter((card) => (
    card
    && typeof card === "object"
    && (typeof card.id === "string" || Number.isSafeInteger(card.id))
    && typeof card.truth === "string"
    && typeof card.dare === "string"
  ));
  const deckCards = shuffleCards ? shuffleChallengeCards(validCards) : validCards;
  const challengeDeck = cardLimit === null ? deckCards : deckCards.slice(0, cardLimit);
  if (challengeDeck.length === 0) {
    throw new Error("No active game cards are published. Ask an admin to activate and publish a card.");
  }

  return {
    players: players.map((player) => player.trim()),
    currentPlayerIndex: 0,
    round: 1,
    isComplete: false,
    playerHistories: players.map(() => []),
    playerChoiceCounts: players.map(() => ({ truth: 0, dare: 0 })),
    pendingChoice: null,
    challengeDeck,
    challengeIndex: 0,
    usedChallengeIds: [],
  };
}

export function chooseGameCategory(state, category) {
  if (!state || !CHOICES.has(category)) {
    throw new Error("Choose either Truth or Dare.");
  }

  if (state.isComplete) {
    return { allowed: false, message: "This game is complete. Start a new game to play again." };
  }

  if (state.pendingChoice) {
    return { allowed: false, message: "Confirm or change your current choice first." };
  }

  const history = state.playerHistories[state.currentPlayerIndex];
  const previousChoices = history.slice(-2);
  if (previousChoices.length === 2 && previousChoices.every((choice) => choice === category)) {
    const requiredChoice = category === "TRUTH" ? "DARE" : "TRUTH";
    return {
      allowed: false,
      message: category === "TRUTH"
        ? "YOU CHOSE TRUTH TWICE!\n\nYou've had Truth on your last two turns. This time, you have to choose Dare!"
        : "YOU CHOSE DARE TWICE!\n\nYou've had Dare on your last two turns. This time, you have to choose Truth!",
      requiredChoice,
    };
  }

  state.pendingChoice = category;
  return { allowed: true, choice: category };
}

function completeCurrentChallenge(state, currentChallenge) {
  const playerIndex = state.currentPlayerIndex;
  state.usedChallengeIds.push(currentChallenge.id);
  state.challengeIndex += 1;

  if (state.challengeIndex >= state.challengeDeck.length) {
    state.pendingChoice = null;
    state.isComplete = true;
    return { ok: true, isComplete: true, currentPlayerIndex: playerIndex, round: state.round };
  }

  state.currentPlayerIndex += 1;
  if (state.currentPlayerIndex === state.players.length) {
    state.currentPlayerIndex = 0;
    state.round += 1;
  }
  state.pendingChoice = null;

  return { ok: true, isComplete: false, currentPlayerIndex: state.currentPlayerIndex, round: state.round };
}

export function confirmGameTurn(state) {
  if (state?.isComplete) {
    return { ok: false, message: "This game is complete. Start a new game to play again." };
  }

  if (!state || !state.pendingChoice) {
    return { ok: false, message: "Choose Truth or Dare before confirming your turn." };
  }

  const currentChallenge = state.challengeDeck[state.challengeIndex];
  if (!currentChallenge) {
    return { ok: false, message: "No unused challenge cards remain for this game." };
  }

  const playerIndex = state.currentPlayerIndex;
  const history = state.playerHistories[playerIndex];
  history.push(state.pendingChoice);
  state.playerHistories[playerIndex] = history.slice(-2);
  state.playerChoiceCounts[playerIndex][state.pendingChoice.toLowerCase()] += 1;
  return completeCurrentChallenge(state, currentChallenge);
}

export function confirmPenaltyTurn(state) {
  if (state?.isComplete) {
    return { ok: false, message: "This game is complete. Start a new game to play again." };
  }

  if (!state) {
    return { ok: false, message: "This game is not active." };
  }

  const currentChallenge = state.challengeDeck[state.challengeIndex];
  if (!currentChallenge) {
    return { ok: false, message: "No unused challenge cards remain for this game." };
  }

  return completeCurrentChallenge(state, currentChallenge);
}
