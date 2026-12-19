ALTER TABLE free_trial_settings
  ADD COLUMN features_json TEXT NOT NULL
  DEFAULT '["Unlimited free trial games.","Up to {cardLimit} cards in each game.","Requires a verified customer account."]'
  CHECK (json_valid(features_json));

ALTER TABLE trial_game_card_drafts
  ADD COLUMN features_json TEXT NOT NULL
  DEFAULT '["Unlimited free trial games.","Up to {cardLimit} cards in each game.","Requires a verified customer account."]'
  CHECK (json_valid(features_json));
