ALTER TABLE free_trial_settings
  ADD COLUMN name TEXT NOT NULL DEFAULT 'Free Trial'
  CHECK (length(trim(name)) BETWEEN 1 AND 60);

ALTER TABLE free_trial_settings
  ADD COLUMN description TEXT NOT NULL DEFAULT 'Play unlimited free trial games before choosing a subscription.'
  CHECK (length(description) <= 280);

ALTER TABLE trial_game_card_drafts
  ADD COLUMN name TEXT NOT NULL DEFAULT 'Free Trial'
  CHECK (length(trim(name)) BETWEEN 1 AND 60);

ALTER TABLE trial_game_card_drafts
  ADD COLUMN description TEXT NOT NULL DEFAULT 'Play unlimited free trial games before choosing a subscription.'
  CHECK (length(description) <= 280);
