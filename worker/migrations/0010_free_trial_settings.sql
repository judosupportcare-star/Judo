CREATE TABLE IF NOT EXISTS free_trial_settings (
  id TEXT PRIMARY KEY CHECK (id = 'global'),
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  card_limit INTEGER NOT NULL CHECK (card_limit BETWEEN 1 AND 51),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO free_trial_settings (id, enabled, card_limit, updated_by)
VALUES ('global', 1, 10, 'system');
