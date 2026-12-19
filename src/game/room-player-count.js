export function getAllowedPlayerCounts(maxPlayers) {
  if (!Number.isSafeInteger(maxPlayers) || maxPlayers < 2) {
    throw new Error("The maximum player setting is invalid.");
  }

  return Array.from({ length: maxPlayers - 1 }, (_, index) => index + 2);
}
