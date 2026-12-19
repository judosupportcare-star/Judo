export const PENALTY_CARD_TEMPLATE_URL = "/images/penalty-card-template.png";

export function normalizePublishedPenaltyCard(snapshot) {
  const data = snapshot?.data?.();
  if (!data
    || !/^[A-Za-z0-9_-]{1,128}$/.test(snapshot.id)
    || !Number.isInteger(data.cardNumber)
    || data.cardNumber < 1
    || data.cardNumber > 100000
    || !Array.isArray(data.challenges)
    || data.challenges.length !== 3
    || !data.challenges.every((challenge) => (
      typeof challenge === "string" && challenge.trim().length > 0 && challenge.length <= 240
    ))
    || (data.challengeFontScale !== undefined
      && (!Number.isInteger(data.challengeFontScale)
        || data.challengeFontScale < 100
        || data.challengeFontScale > 160))
    || typeof data.active !== "boolean"
    || !Number.isInteger(data.version)
    || data.version < 1
    || !data.publishedAt
    || typeof data.publishedAt.toDate !== "function"
    || !data.updatedAt
    || typeof data.updatedAt.toDate !== "function"
    || typeof data.updatedBy !== "string"
    || !data.updatedBy) {
    return null;
  }

  return {
    id: snapshot.id,
    cardNumber: data.cardNumber,
    challenges: [...data.challenges],
    challengeFontScale: data.challengeFontScale ?? 100,
    active: data.active,
    version: data.version,
  };
}

export function validatePenaltyCardDraft(card, cards, excludeId = null) {
  if (!card || !Number.isInteger(card.cardNumber) || card.cardNumber < 1 || card.cardNumber > 100000) {
    return "Enter a card number between 1 and 100000.";
  }
  if (!Array.isArray(card.challenges)
    || card.challenges.length !== 3
    || card.challenges.some((challenge) => (
      typeof challenge !== "string" || !challenge.trim() || challenge.trim().length > 240
    ))) {
    return "Enter all three challenges. Each challenge must be 1 to 240 characters.";
  }
  if (cards.some((existing) => existing.id !== excludeId && existing.cardNumber === card.cardNumber)) {
    return "That card number is already in use.";
  }
  if (card.challengeFontScale !== undefined
    && (!Number.isInteger(card.challengeFontScale)
      || card.challengeFontScale < 100
      || card.challengeFontScale > 160)) {
    return "Choose a challenge text size between 100% and 160%.";
  }
  return "";
}

export function renderPenaltyCardArtwork(container, card, className = "penalty-card-artwork") {
  if (!container || !card) {
    throw new Error("A penalty card and preview target are required.");
  }

  const figure = document.createElement("figure");
  figure.className = className;
  const challengeFontScale = Number.isInteger(card.challengeFontScale)
    && card.challengeFontScale >= 100
    && card.challengeFontScale <= 160
    ? card.challengeFontScale
    : 100;
  figure.style.setProperty("--penalty-card-challenge-scale", String(challengeFontScale / 100));
  const image = document.createElement("img");
  image.src = PENALTY_CARD_TEMPLATE_URL;
  image.alt = "";
  image.width = 768;
  image.height = 1072;
  const caption = document.createElement("figcaption");
  caption.className = "penalty-card-artwork-copy";
  const challenges = document.createElement("ol");
  for (let index = 0; index < 3; index += 1) {
    const item = document.createElement("li");
    item.textContent = card.challenges?.[index]?.trim() || `Challenge ${index + 1}`;
    challenges.append(item);
  }
  caption.append(challenges);
  figure.append(image, caption);
  container.replaceChildren(figure);
  return figure;
}
