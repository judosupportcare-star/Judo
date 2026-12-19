export interface PublishedGameCard {
  id: string;
  setNumber: number;
  order: number;
  truth: string;
  dare: string;
}

interface GameCardsQuery {
  bind(...values: (number | string | null)[]): GameCardsQuery;
  all<T>(): Promise<{ results: T[] }>;
}

export interface GameCardsDatabase {
  prepare(query: string): GameCardsQuery;
  batch?(statements: GameCardsQuery[]): Promise<Array<{ meta?: { changes?: number } }>>;
}

interface CatalogRow {
  cards_json: string;
}

interface SettingsRow {
  enabled: number;
  card_limit: number;
  max_players: number;
  selected_card_ids_json: string;
  name: string;
  description: string;
  features_json: string;
  penalty_cards_enabled: number;
  penalty_cards_restriction: string;
}

interface DraftRow {
  enabled: number;
  card_limit: number;
  max_players: number;
  selected_card_ids_json: string;
  updated_by: string;
  name: string;
  description: string;
  features_json: string;
}

export interface TrialGameCardState {
  cards: PublishedGameCard[];
  published: {
    enabled: boolean;
    cardLimit: number;
    maxPlayers: number;
    selectedCardIds: string[];
    name: string;
    description: string;
    features: string[];
    penaltyCardsEnabled: boolean;
    penaltyCardsRestriction: "upgrade" | "temporary";
  };
  draft: {
    enabled: boolean;
    cardLimit: number;
    maxPlayers: number;
    selectedCardIds: string[];
    updatedBy: string;
    name: string;
    description: string;
    features: string[];
  };
}

export class GameCardsRequestError extends Error {
  readonly status: 400 | 409;

  constructor(message: string, status: 400 | 409) {
    super(message);
    this.name = "GameCardsRequestError";
    this.status = status;
  }
}

const gameCardIdPattern = /^[A-Za-z0-9_-]{1,128}$/;
const maxGameCards = 1_000;
const maxTrialPlanFeatures = 20;
const maxTrialPlanFeatureLength = 160;

export function parseGameCardIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > maxGameCards) {
    return null;
  }
  const ids = value as unknown[];
  if (ids.some((id) => typeof id !== "string" || !gameCardIdPattern.test(id))
    || new Set(ids).size !== ids.length) {
    return null;
  }
  return ids as string[];
}

export function parseTrialPlanFeatures(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > maxTrialPlanFeatures) {
    return null;
  }
  const features: string[] = [];
  const normalized = new Set<string>();
  for (const candidate of value) {
    if (typeof candidate !== "string") return null;
    const feature = candidate.trim();
    const key = feature.toLocaleLowerCase("en");
    if (feature.length < 1
      || feature.length > maxTrialPlanFeatureLength
      || normalized.has(key)) {
      return null;
    }
    features.push(feature);
    normalized.add(key);
  }
  return features;
}

export function parsePublishedGameCards(value: unknown): PublishedGameCard[] | null {
  if (!Array.isArray(value) || value.length > maxGameCards) {
    return null;
  }
  const cards: PublishedGameCard[] = [];
  const ids = new Set<string>();
  for (const candidate of value) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      return null;
    }
    const card = candidate as Record<string, unknown>;
    if (Object.keys(card).length !== 5
      || typeof card.id !== "string"
      || !gameCardIdPattern.test(card.id)
      || ids.has(card.id)
      || !Number.isSafeInteger(card.setNumber)
      || Number(card.setNumber) < 1
      || Number(card.setNumber) > 100_000
      || !Number.isSafeInteger(card.order)
      || Number(card.order) < 0
      || Number(card.order) > 100_000
      || typeof card.truth !== "string"
      || !card.truth.trim()
      || card.truth.length > 280
      || typeof card.dare !== "string"
      || !card.dare.trim()
      || card.dare.length > 280) {
      return null;
    }
    ids.add(card.id);
    cards.push({
      id: card.id,
      setNumber: Number(card.setNumber),
      order: Number(card.order),
      truth: card.truth.trim(),
      dare: card.dare.trim(),
    });
  }
  return cards.sort((first, second) => (
    first.order - second.order
    || first.setNumber - second.setNumber
    || first.id.localeCompare(second.id)
  ));
}

function parseJsonCards(value: unknown): PublishedGameCard[] | null {
  if (typeof value !== "string") return null;
  try {
    return parsePublishedGameCards(JSON.parse(value));
  } catch {
    return null;
  }
}

function parseJsonIds(value: unknown): string[] | null {
  if (typeof value !== "string") return null;
  try {
    return parseGameCardIds(JSON.parse(value));
  } catch {
    return null;
  }
}

function parseJsonFeatures(value: unknown): string[] | null {
  if (typeof value !== "string") return null;
  try {
    return parseTrialPlanFeatures(JSON.parse(value));
  } catch {
    return null;
  }
}

export function isValidTrialCardSelection(
  cards: PublishedGameCard[],
  ids: string[],
  cardLimit: number,
  requireExactCount = false,
) {
  const availableIds = new Set(cards.map((card) => card.id));
  return Number.isSafeInteger(cardLimit)
    && cardLimit >= 1
    && cardLimit <= maxGameCards
    && ids.length <= cardLimit
    && (!requireExactCount || ids.length === cardLimit)
    && new Set(ids).size === ids.length
    && ids.every((id) => availableIds.has(id));
}

export function isPublishedTrialSelectionReady(state: TrialGameCardState) {
  return isValidTrialCardSelection(
    state.cards,
    state.published.selectedCardIds,
    state.published.cardLimit,
    true,
  );
}

export async function readTrialGameCardState(
  database: GameCardsDatabase,
): Promise<TrialGameCardState | null> {
  const [catalogResult, settingsResult, draftResult] = await Promise.all([
    database.prepare(`
      SELECT cards_json
      FROM game_card_catalog
      WHERE id = 'global'
    `).all<CatalogRow>(),
    database.prepare(`
      SELECT enabled, card_limit, max_players, selected_card_ids_json, name, description, features_json,
             penalty_cards_enabled, penalty_cards_restriction
      FROM free_trial_settings
      WHERE id = 'global'
    `).all<SettingsRow>(),
    database.prepare(`
      SELECT enabled, card_limit, max_players, selected_card_ids_json, updated_by, name, description, features_json
      FROM trial_game_card_drafts
      WHERE id = 'global'
    `).all<DraftRow>(),
  ]);
  const catalog = catalogResult.results[0];
  const settings = settingsResult.results[0];
  const draft = draftResult.results[0];
  if (!catalog || !settings || !draft) return null;

  const cards = parseJsonCards(catalog.cards_json);
  const selectedCardIds = parseJsonIds(settings.selected_card_ids_json);
  const draftCardIds = parseJsonIds(draft.selected_card_ids_json);
  const publishedFeatures = parseJsonFeatures(settings.features_json);
  const draftFeatures = parseJsonFeatures(draft.features_json);
  if (!cards
    || !selectedCardIds
    || !draftCardIds
    || !publishedFeatures
    || !draftFeatures
    || typeof draft.updated_by !== "string"
    || typeof settings.name !== "string"
    || settings.name.trim().length < 1
    || settings.name.length > 60
    || typeof settings.description !== "string"
    || settings.description.length > 280
    || (settings.penalty_cards_enabled !== 0 && settings.penalty_cards_enabled !== 1)
    || (settings.penalty_cards_restriction !== "upgrade" && settings.penalty_cards_restriction !== "temporary")
    || typeof draft.name !== "string"
    || draft.name.trim().length < 1
    || draft.name.length > 60
    || typeof draft.description !== "string"
    || draft.description.length > 280
    || (settings.enabled !== 0 && settings.enabled !== 1)
    || (draft.enabled !== 0 && draft.enabled !== 1)
    || !Number.isSafeInteger(settings.card_limit)
    || settings.card_limit < 1
    || settings.card_limit > maxGameCards
    || !Number.isSafeInteger(settings.max_players)
    || settings.max_players < 2
    || settings.max_players > 20
    || !Number.isSafeInteger(draft.card_limit)
    || draft.card_limit < 1
    || draft.card_limit > maxGameCards
    || !Number.isSafeInteger(draft.max_players)
    || draft.max_players < 2
    || draft.max_players > 20) {
    return null;
  }

  return {
    cards,
    published: {
      enabled: settings.enabled === 1,
      cardLimit: settings.card_limit,
      maxPlayers: settings.max_players,
      selectedCardIds,
      name: settings.name,
      description: settings.description,
      features: publishedFeatures,
      penaltyCardsEnabled: settings.penalty_cards_enabled === 1,
      penaltyCardsRestriction: settings.penalty_cards_restriction,
    },
    draft: {
      enabled: draft.enabled === 1,
      cardLimit: draft.card_limit,
      maxPlayers: draft.max_players,
      selectedCardIds: draftCardIds,
      updatedBy: draft.updated_by,
      name: draft.name,
      description: draft.description,
      features: draftFeatures,
    },
  };
}

export async function syncPublishedGameCards(
  database: GameCardsDatabase,
  value: unknown,
  operator: { uid: string; role: "owner" | "admin" },
) {
  const cards = parsePublishedGameCards(value);
  if (!cards) {
    throw new GameCardsRequestError("Published game cards are invalid or exceed the 1,000-card limit.", 400);
  }
  if (!database.batch) {
    throw new Error("Game-card catalog sync is unavailable.");
  }
  const state = await readTrialGameCardState(database);
  if (!state) {
    throw new Error("Game-card settings are unavailable.");
  }

  const shouldSeedDraft = state.draft.updatedBy === "system"
    && state.published.selectedCardIds.length === 0
    && state.draft.selectedCardIds.length === 0
    && cards.length >= 10;
  const unchanged = JSON.stringify(state.cards) === JSON.stringify(cards);
  if (unchanged && !shouldSeedDraft) {
    return { cardCount: cards.length, seededDefaultSelection: false, changed: false };
  }

  const serializedCards = JSON.stringify(cards);
  const statements = [
    database.prepare(`
      UPDATE game_card_catalog
      SET cards_json = ?, updated_by = ?, updated_at = datetime('now')
      WHERE id = 'global'
    `).bind(serializedCards, operator.uid),
  ];
  if (shouldSeedDraft) {
    statements.push(database.prepare(`
      UPDATE trial_game_card_drafts
      SET enabled = ?, card_limit = 10, selected_card_ids_json = ?, updated_at = datetime('now')
      WHERE id = 'global'
    `).bind(state.draft.enabled ? 1 : 0, JSON.stringify(cards.slice(0, 10).map((card) => card.id))));
  }
  statements.push(database.prepare(`
    INSERT INTO admin_audit_log
      (id, action, uid, operator_uid, operator_role, reason, metadata_json, created_at)
    VALUES (?, 'game_card_catalog_synced', NULL, ?, ?, '', ?, datetime('now'))
  `).bind(
    crypto.randomUUID(),
    operator.uid,
    operator.role,
    JSON.stringify({ cardCount: cards.length, seededDefaultSelection: shouldSeedDraft }),
  ));
  const results = await database.batch(statements);
  if (results.some((result) => result.meta?.changes !== 1)) {
    throw new Error("Game-card catalog sync did not update all records.");
  }
  return { cardCount: cards.length, seededDefaultSelection: shouldSeedDraft, changed: true };
}

export async function saveTrialGameCardDraft(
  database: GameCardsDatabase,
  value: unknown,
  operator: { uid: string; role: "owner" | "admin" },
) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new GameCardsRequestError("Trial game-card settings are invalid.", 400);
  }
  const input = value as Record<string, unknown>;
  const selectedCardIds = parseGameCardIds(input.selectedCardIds);
  const cardLimit = input.cardLimit;
  const hasName = Object.hasOwn(input, "name");
  const hasDescription = Object.hasOwn(input, "description");
  const hasFeatures = Object.hasOwn(input, "features");
  const hasMaxPlayers = Object.hasOwn(input, "maxPlayers");
  const allowedKeys = new Set([
    "enabled",
    "cardLimit",
    "selectedCardIds",
    ...(hasName ? ["name"] : []),
    ...(hasDescription ? ["description"] : []),
    ...(hasFeatures ? ["features"] : []),
    ...(hasMaxPlayers ? ["maxPlayers"] : []),
  ]);
  if (Object.keys(input).length !== allowedKeys.size
    || Object.keys(input).some((key) => !allowedKeys.has(key))
    || hasName !== hasDescription
    || (hasFeatures && (!hasName || !hasDescription))
    || (hasMaxPlayers && (!Number.isSafeInteger(input.maxPlayers)
      || Number(input.maxPlayers) < 2
      || Number(input.maxPlayers) > 20))
    || typeof input.enabled !== "boolean"
    || !Number.isSafeInteger(cardLimit)
    || Number(cardLimit) < 1
    || Number(cardLimit) > maxGameCards
    || !selectedCardIds) {
    throw new GameCardsRequestError("Trial game-card settings are invalid.", 400);
  }
  if (!database.batch) {
    throw new Error("Trial game-card settings cannot be saved.");
  }
  const state = await readTrialGameCardState(database);
  if (!state) {
    throw new Error("Trial game-card settings are unavailable.");
  }
  const name = hasName && typeof input.name === "string" ? input.name.trim() : state.draft.name;
  const description = hasDescription && typeof input.description === "string"
    ? input.description.trim()
    : state.draft.description;
  const features = hasFeatures ? parseTrialPlanFeatures(input.features) : state.draft.features;
  const maxPlayers = hasMaxPlayers ? Number(input.maxPlayers) : state.draft.maxPlayers;
  if ((hasName && typeof input.name !== "string")
    || (hasDescription && typeof input.description !== "string")
    || name.length < 1
    || name.length > 60
    || description.length > 280
    || !features) {
    throw new GameCardsRequestError("Enter valid trial plan copy and between 1 and 20 unique features of up to 160 characters each.", 400);
  }
  if (selectedCardIds.length > Number(cardLimit)) {
    throw new GameCardsRequestError("Remove selected cards before reducing the card limit.", 400);
  }
  if (!isValidTrialCardSelection(state.cards, selectedCardIds, Number(cardLimit))) {
    throw new GameCardsRequestError("A selected card is no longer active. Remove it and select an available card.", 409);
  }

  const results = await database.batch([
    database.prepare(`
      UPDATE trial_game_card_drafts
        SET enabled = ?, card_limit = ?, max_players = ?, selected_card_ids_json = ?, name = ?, description = ?, features_json = ?,
          updated_by = ?, updated_at = datetime('now')
      WHERE id = 'global'
    `).bind(
      input.enabled ? 1 : 0,
      Number(cardLimit),
      maxPlayers,
      JSON.stringify(selectedCardIds),
      name,
      description,
      JSON.stringify(features),
      operator.uid,
    ),
    database.prepare(`
      INSERT INTO admin_audit_log
        (id, action, uid, operator_uid, operator_role, reason, metadata_json, created_at)
      VALUES (?, 'trial_game_cards_saved', NULL, ?, ?, '', ?, datetime('now'))
    `).bind(
      crypto.randomUUID(),
      operator.uid,
      operator.role,
      JSON.stringify({ enabled: input.enabled, cardLimit, maxPlayers, selectedCardIds, name, description, features }),
    ),
  ]);
  if (results.some((result) => result.meta?.changes !== 1)) {
    throw new Error("Trial game-card settings could not be saved.");
  }
  return { enabled: input.enabled, cardLimit: Number(cardLimit), maxPlayers, selectedCardIds, name, description, features };
}

export async function publishTrialGameCards(
  database: GameCardsDatabase,
  operator: { uid: string; role: "owner" | "admin" },
) {
  if (!database.batch) {
    throw new Error("Trial game cards cannot be published.");
  }
  const state = await readTrialGameCardState(database);
  if (!state) {
    throw new Error("Trial game-card settings are unavailable.");
  }
  if (!isValidTrialCardSelection(
    state.cards,
    state.draft.selectedCardIds,
    state.draft.cardLimit,
    state.draft.enabled,
  )) {
    throw new GameCardsRequestError(
      state.draft.enabled
        ? `Select exactly ${state.draft.cardLimit} active cards before publishing.`
        : "Remove inactive or unavailable cards before publishing.",
      409,
    );
  }

  const results = await database.batch([
    database.prepare(`
      UPDATE free_trial_settings
      SET enabled = ?, card_limit = ?, max_players = ?, selected_card_ids_json = ?, name = ?, description = ?, features_json = ?,
          updated_by = ?, updated_at = datetime('now'),
          published_by = ?, published_at = datetime('now')
      WHERE id = 'global'
    `).bind(
      state.draft.enabled ? 1 : 0,
      state.draft.cardLimit,
      state.draft.maxPlayers,
      JSON.stringify(state.draft.selectedCardIds),
      state.draft.name,
      state.draft.description,
      JSON.stringify(state.draft.features),
      operator.uid,
      operator.uid,
    ),
    database.prepare(`
      INSERT INTO admin_audit_log
        (id, action, uid, operator_uid, operator_role, reason, metadata_json, created_at)
      VALUES (?, 'trial_game_cards_published', NULL, ?, ?, '', ?, datetime('now'))
    `).bind(
      crypto.randomUUID(),
      operator.uid,
      operator.role,
      JSON.stringify({
        enabled: state.draft.enabled,
        cardLimit: state.draft.cardLimit,
        maxPlayers: state.draft.maxPlayers,
        selectedCardIds: state.draft.selectedCardIds,
        name: state.draft.name,
        description: state.draft.description,
        features: state.draft.features,
      }),
    ),
  ]);
  if (results.some((result) => result.meta?.changes !== 1)) {
    throw new Error("Trial game cards could not be published.");
  }
  return {
    enabled: state.draft.enabled,
    cardLimit: state.draft.cardLimit,
    maxPlayers: state.draft.maxPlayers,
    selectedCardIds: state.draft.selectedCardIds,
    name: state.draft.name,
    description: state.draft.description,
    features: state.draft.features,
  };
}
