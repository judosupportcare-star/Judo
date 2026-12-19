ALTER TABLE customer_reviews
  ADD COLUMN access_type TEXT NOT NULL DEFAULT 'unknown';

ALTER TABLE customer_reviews
  ADD COLUMN plan_id TEXT NOT NULL DEFAULT 'unknown';

CREATE TABLE customer_first_game_reviews (
  uid TEXT PRIMARY KEY,
  customer_email TEXT NOT NULL,
  reviewer_name TEXT NOT NULL DEFAULT '',
  access_type TEXT NOT NULL CHECK (access_type IN ('trial', 'subscription')),
  plan_id TEXT NOT NULL,
  players_count INTEGER NOT NULL CHECK (players_count BETWEEN 2 AND 8),
  rounds_played INTEGER NOT NULL CHECK (rounds_played >= 1),
  cards_completed INTEGER NOT NULL CHECK (cards_completed >= 1),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'dismissed', 'submitted')),
  first_game_completed_at TEXT NOT NULL DEFAULT (datetime('now')),
  dismissed_at TEXT,
  review_submitted_at TEXT
);

CREATE INDEX idx_customer_first_game_reviews_status
  ON customer_first_game_reviews(status, first_game_completed_at DESC);