CREATE TABLE subscription_plans_v20 (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  price_paise INTEGER NOT NULL CHECK (price_paise >= 0),
  duration_months INTEGER NOT NULL CHECK (duration_months > 0),
  max_players INTEGER NOT NULL DEFAULT 8 CHECK (max_players BETWEEN 2 AND 20),
  description TEXT NOT NULL DEFAULT '',
  features_json TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  display_order INTEGER NOT NULL DEFAULT 0,
  badge TEXT NOT NULL DEFAULT '',
  purchase_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at TEXT
);

INSERT INTO subscription_plans_v20
  (id, name, price_paise, duration_months, max_players, description, features_json, active, display_order, badge, purchase_count, created_at, updated_at, archived_at)
SELECT id, name, price_paise, duration_months, max_players, description, features_json, active, display_order, badge, purchase_count, created_at, updated_at, archived_at
FROM subscription_plans;

DROP TABLE subscription_plans;
ALTER TABLE subscription_plans_v20 RENAME TO subscription_plans;

CREATE TABLE free_trial_settings_v20 (
  id TEXT PRIMARY KEY CHECK (id = 'global'),
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  card_limit INTEGER NOT NULL CHECK (card_limit BETWEEN 1 AND 1000),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  selected_card_ids_json TEXT NOT NULL DEFAULT '[]',
  published_by TEXT NOT NULL DEFAULT 'system',
  published_at TEXT,
  name TEXT NOT NULL DEFAULT 'Free Trial' CHECK (length(trim(name)) BETWEEN 1 AND 60),
  description TEXT NOT NULL DEFAULT 'Play unlimited free trial games before choosing a subscription.' CHECK (length(description) <= 280),
  features_json TEXT NOT NULL DEFAULT '["Unlimited free trial games.","Up to {cardLimit} cards in each game.","Requires a verified customer account."]' CHECK (json_valid(features_json)),
  max_players INTEGER NOT NULL DEFAULT 8 CHECK (max_players BETWEEN 2 AND 20)
);

INSERT INTO free_trial_settings_v20
  (id, enabled, card_limit, updated_by, updated_at, selected_card_ids_json, published_by, published_at, name, description, features_json, max_players)
SELECT id, enabled, card_limit, updated_by, updated_at, selected_card_ids_json, published_by, published_at, name, description, features_json, max_players
FROM free_trial_settings;

DROP TABLE free_trial_settings;
ALTER TABLE free_trial_settings_v20 RENAME TO free_trial_settings;

CREATE TABLE trial_game_card_drafts_v20 (
  id TEXT PRIMARY KEY CHECK (id = 'global'),
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  card_limit INTEGER NOT NULL CHECK (card_limit BETWEEN 1 AND 1000),
  selected_card_ids_json TEXT NOT NULL DEFAULT '[]',
  updated_by TEXT NOT NULL DEFAULT 'system',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  name TEXT NOT NULL DEFAULT 'Free Trial' CHECK (length(trim(name)) BETWEEN 1 AND 60),
  description TEXT NOT NULL DEFAULT 'Play unlimited free trial games before choosing a subscription.' CHECK (length(description) <= 280),
  features_json TEXT NOT NULL DEFAULT '["Unlimited free trial games.","Up to {cardLimit} cards in each game.","Requires a verified customer account."]' CHECK (json_valid(features_json)),
  max_players INTEGER NOT NULL DEFAULT 8 CHECK (max_players BETWEEN 2 AND 20)
);

INSERT INTO trial_game_card_drafts_v20
  (id, enabled, card_limit, selected_card_ids_json, updated_by, updated_at, name, description, features_json, max_players)
SELECT id, enabled, card_limit, selected_card_ids_json, updated_by, updated_at, name, description, features_json, max_players
FROM trial_game_card_drafts;

DROP TABLE trial_game_card_drafts;
ALTER TABLE trial_game_card_drafts_v20 RENAME TO trial_game_card_drafts;

CREATE TABLE customer_reviews_v20 (
  id TEXT PRIMARY KEY,
  uid TEXT NOT NULL UNIQUE,
  customer_email TEXT NOT NULL,
  reviewer_name TEXT NOT NULL DEFAULT '',
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '',
  players_count INTEGER NOT NULL DEFAULT 2 CHECK (players_count BETWEEN 2 AND 20),
  rounds_played INTEGER NOT NULL DEFAULT 1 CHECK (rounds_played >= 1),
  cards_completed INTEGER NOT NULL DEFAULT 1 CHECK (cards_completed >= 1),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  access_type TEXT NOT NULL DEFAULT 'unknown',
  plan_id TEXT NOT NULL DEFAULT 'unknown'
);

INSERT INTO customer_reviews_v20
  (id, uid, customer_email, reviewer_name, rating, comment, players_count, rounds_played, cards_completed, created_at, access_type, plan_id)
SELECT id, uid, customer_email, reviewer_name, rating, comment, players_count, rounds_played, cards_completed, created_at, access_type, plan_id
FROM customer_reviews;

DROP TABLE customer_reviews;
ALTER TABLE customer_reviews_v20 RENAME TO customer_reviews;

CREATE INDEX idx_customer_reviews_created_at
  ON customer_reviews(created_at DESC, id DESC);
CREATE INDEX idx_customer_reviews_rating
  ON customer_reviews(rating, created_at DESC);

CREATE TABLE customer_first_game_reviews_v20 (
  uid TEXT PRIMARY KEY,
  customer_email TEXT NOT NULL,
  reviewer_name TEXT NOT NULL DEFAULT '',
  access_type TEXT NOT NULL CHECK (access_type IN ('trial', 'subscription')),
  plan_id TEXT NOT NULL,
  players_count INTEGER NOT NULL CHECK (players_count BETWEEN 2 AND 20),
  rounds_played INTEGER NOT NULL CHECK (rounds_played >= 1),
  cards_completed INTEGER NOT NULL CHECK (cards_completed >= 1),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'dismissed', 'submitted')),
  first_game_completed_at TEXT NOT NULL DEFAULT (datetime('now')),
  dismissed_at TEXT,
  review_submitted_at TEXT,
  game_id TEXT
);

INSERT INTO customer_first_game_reviews_v20
  (uid, customer_email, reviewer_name, access_type, plan_id, players_count, rounds_played, cards_completed, status, first_game_completed_at, dismissed_at, review_submitted_at, game_id)
SELECT uid, customer_email, reviewer_name, access_type, plan_id, players_count, rounds_played, cards_completed, status, first_game_completed_at, dismissed_at, review_submitted_at, game_id
FROM customer_first_game_reviews;

DROP TABLE customer_first_game_reviews;
ALTER TABLE customer_first_game_reviews_v20 RENAME TO customer_first_game_reviews;

CREATE INDEX idx_customer_first_game_reviews_status
  ON customer_first_game_reviews(status, first_game_completed_at DESC);
