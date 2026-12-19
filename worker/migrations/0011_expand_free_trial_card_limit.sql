ALTER TABLE free_trial_settings RENAME TO free_trial_settings_v1;

CREATE TABLE free_trial_settings (
  id TEXT PRIMARY KEY CHECK (id = 'global'),
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  card_limit INTEGER NOT NULL CHECK (card_limit BETWEEN 1 AND 1000),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO free_trial_settings (id, enabled, card_limit, updated_by, updated_at)
SELECT id, enabled, card_limit, updated_by, updated_at
FROM free_trial_settings_v1;

DROP TABLE free_trial_settings_v1;
