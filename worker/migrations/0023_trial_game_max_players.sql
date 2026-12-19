ALTER TABLE free_trial_settings
  ADD COLUMN max_players INTEGER NOT NULL DEFAULT 8
  CHECK (max_players BETWEEN 2 AND 8);

ALTER TABLE trial_game_card_drafts
  ADD COLUMN max_players INTEGER NOT NULL DEFAULT 8
  CHECK (max_players BETWEEN 2 AND 8);
