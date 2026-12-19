import {
  isPublishedTrialSelectionReady,
  readTrialGameCardState,
  type GameCardsDatabase,
} from "../game-cards.ts";

export interface FreeTrialSettings {
  enabled: boolean;
  cardLimit: number;
  maxPlayers: number;
  name: string;
  description: string;
  features: string[];
  penaltyCardsEnabled: boolean;
  penaltyCardsRestriction: "upgrade" | "temporary";
}

export type FreeTrialDatabase = GameCardsDatabase;

export async function readFreeTrialSettings(database: FreeTrialDatabase): Promise<FreeTrialSettings | null> {
  const state = await readTrialGameCardState(database);
  if (!state) return null;
  return {
    enabled: state.published.enabled && isPublishedTrialSelectionReady(state),
    cardLimit: state.published.cardLimit,
    maxPlayers: state.published.maxPlayers,
    name: state.published.name,
    description: state.published.description,
    features: state.published.features,
    penaltyCardsEnabled: state.published.penaltyCardsEnabled,
    penaltyCardsRestriction: state.published.penaltyCardsRestriction,
  };
}
