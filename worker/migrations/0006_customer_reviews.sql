CREATE TABLE IF NOT EXISTS customer_reviews (
  id TEXT PRIMARY KEY,
  uid TEXT NOT NULL UNIQUE,
  customer_email TEXT NOT NULL,
  reviewer_name TEXT NOT NULL DEFAULT '',
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '',
  players_count INTEGER NOT NULL DEFAULT 2 CHECK (players_count BETWEEN 2 AND 8),
  rounds_played INTEGER NOT NULL DEFAULT 1 CHECK (rounds_played >= 1),
  cards_completed INTEGER NOT NULL DEFAULT 1 CHECK (cards_completed >= 1),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_customer_reviews_created_at
  ON customer_reviews(created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_customer_reviews_rating
  ON customer_reviews(rating, created_at DESC);
