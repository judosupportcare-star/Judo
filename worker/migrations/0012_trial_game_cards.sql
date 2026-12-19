CREATE TABLE game_card_catalog (
  id TEXT PRIMARY KEY CHECK (id = 'global'),
  cards_json TEXT NOT NULL DEFAULT '[]',
  updated_by TEXT NOT NULL DEFAULT 'system',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO game_card_catalog (id, cards_json)
VALUES ('global', '[]');

ALTER TABLE free_trial_settings
  ADD COLUMN selected_card_ids_json TEXT NOT NULL DEFAULT '[]';

ALTER TABLE free_trial_settings
  ADD COLUMN published_by TEXT NOT NULL DEFAULT 'system';

ALTER TABLE free_trial_settings
  ADD COLUMN published_at TEXT;

CREATE TABLE trial_game_card_drafts (
  id TEXT PRIMARY KEY CHECK (id = 'global'),
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  card_limit INTEGER NOT NULL CHECK (card_limit BETWEEN 1 AND 1000),
  selected_card_ids_json TEXT NOT NULL DEFAULT '[]',
  updated_by TEXT NOT NULL DEFAULT 'system',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO trial_game_card_drafts
  (id, enabled, card_limit, selected_card_ids_json, updated_by, updated_at)
SELECT 'global', enabled, card_limit, '[]', 'system', updated_at
FROM free_trial_settings
WHERE id = 'global';
