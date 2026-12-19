DROP INDEX IF EXISTS idx_customer_reviews_created_at;
DROP INDEX IF EXISTS idx_customer_reviews_rating;

ALTER TABLE customer_reviews RENAME TO customer_reviews_legacy;

CREATE TABLE customer_reviews (
  id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  submission_number INTEGER NOT NULL CHECK (submission_number IN (1, 2)),
  customer_email TEXT NOT NULL,
  reviewer_name TEXT NOT NULL DEFAULT '',
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '',
  players_count INTEGER NOT NULL DEFAULT 2 CHECK (players_count BETWEEN 2 AND 20),
  rounds_played INTEGER NOT NULL DEFAULT 1 CHECK (rounds_played >= 1),
  cards_completed INTEGER NOT NULL DEFAULT 1 CHECK (cards_completed >= 1),
  access_type TEXT NOT NULL DEFAULT 'unknown',
  plan_id TEXT NOT NULL DEFAULT 'unknown',
  game_id TEXT,
  completed_games_count_at_submission INTEGER NOT NULL DEFAULT 1 CHECK (completed_games_count_at_submission >= 1),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (uid, submission_number)
);

INSERT INTO customer_reviews (
  id, uid, submission_number, customer_email, reviewer_name, rating, comment,
  players_count, rounds_played, cards_completed, access_type, plan_id,
  game_id, completed_games_count_at_submission, created_at
)
SELECT legacy.id, legacy.uid, 1, legacy.customer_email, legacy.reviewer_name,
  legacy.rating, legacy.comment, legacy.players_count, legacy.rounds_played,
  legacy.cards_completed, legacy.access_type, legacy.plan_id, first_game.game_id,
  1, legacy.created_at
FROM customer_reviews_legacy AS legacy
LEFT JOIN customer_first_game_reviews AS first_game ON first_game.uid = legacy.uid;

DROP TABLE customer_reviews_legacy;

CREATE INDEX idx_customer_reviews_created_at
  ON customer_reviews(created_at DESC, id DESC);
CREATE INDEX idx_customer_reviews_rating
  ON customer_reviews(rating, created_at DESC);
CREATE INDEX idx_customer_reviews_submission_number
  ON customer_reviews(uid, submission_number);

ALTER TABLE customer_first_game_reviews
  ADD COLUMN completed_games_count INTEGER NOT NULL DEFAULT 0 CHECK (completed_games_count >= 0);
ALTER TABLE customer_first_game_reviews
  ADD COLUMN review_request_count INTEGER NOT NULL DEFAULT 0 CHECK (review_request_count >= 0);
ALTER TABLE customer_first_game_reviews
  ADD COLUMN review_submission_count INTEGER NOT NULL DEFAULT 0 CHECK (review_submission_count BETWEEN 0 AND 2);
ALTER TABLE customer_first_game_reviews
  ADD COLUMN first_review_rating INTEGER CHECK (first_review_rating BETWEEN 1 AND 5);
ALTER TABLE customer_first_game_reviews
  ADD COLUMN second_review_rating INTEGER CHECK (second_review_rating BETWEEN 1 AND 5);
ALTER TABLE customer_first_game_reviews
  ADD COLUMN first_review_submitted_at TEXT;
ALTER TABLE customer_first_game_reviews
  ADD COLUMN second_review_submitted_at TEXT;
ALTER TABLE customer_first_game_reviews
  ADD COLUMN next_review_eligible_game_count INTEGER CHECK (next_review_eligible_game_count >= 0);
ALTER TABLE customer_first_game_reviews
  ADD COLUMN review_journey_completed INTEGER NOT NULL DEFAULT 0 CHECK (review_journey_completed IN (0, 1));
ALTER TABLE customer_first_game_reviews
  ADD COLUMN last_review_prompt_at TEXT;
ALTER TABLE customer_first_game_reviews
  ADD COLUMN journey_status TEXT NOT NULL DEFAULT 'first_pending'
    CHECK (journey_status IN (
      'first_pending', 'first_dismissed', 'waiting_second',
      'second_pending', 'second_dismissed', 'completed'
    ));
ALTER TABLE customer_first_game_reviews
  ADD COLUMN pending_prompt_game_id TEXT;
ALTER TABLE customer_first_game_reviews
  ADD COLUMN prompt_lease_expires_at_ms INTEGER;
ALTER TABLE customer_first_game_reviews
  ADD COLUMN current_prompt_number INTEGER CHECK (current_prompt_number IN (1, 2));

UPDATE customer_first_game_reviews
SET completed_games_count = 1,
  review_request_count = 1,
  review_submission_count = CASE WHEN status = 'submitted' OR EXISTS (
    SELECT 1 FROM customer_reviews WHERE customer_reviews.uid = customer_first_game_reviews.uid
  ) THEN 1 ELSE 0 END,
  first_review_rating = (
    SELECT rating FROM customer_reviews
    WHERE customer_reviews.uid = customer_first_game_reviews.uid
    ORDER BY submission_number LIMIT 1
  ),
  first_review_submitted_at = COALESCE((
    SELECT created_at FROM customer_reviews
    WHERE customer_reviews.uid = customer_first_game_reviews.uid
    ORDER BY submission_number LIMIT 1
  ), review_submitted_at),
  review_journey_completed = CASE WHEN EXISTS (
    SELECT 1 FROM customer_reviews
    WHERE customer_reviews.uid = customer_first_game_reviews.uid AND rating >= 4
  ) OR (status = 'submitted' AND NOT EXISTS (
    SELECT 1 FROM customer_reviews WHERE customer_reviews.uid = customer_first_game_reviews.uid
  )) THEN 1 ELSE 0 END,
  next_review_eligible_game_count = CASE WHEN EXISTS (
    SELECT 1 FROM customer_reviews
    WHERE customer_reviews.uid = customer_first_game_reviews.uid AND rating < 4
  ) THEN 4 ELSE NULL END,
  journey_status = CASE
    WHEN EXISTS (
      SELECT 1 FROM customer_reviews
      WHERE customer_reviews.uid = customer_first_game_reviews.uid AND rating >= 4
    ) OR (status = 'submitted' AND NOT EXISTS (
      SELECT 1 FROM customer_reviews WHERE customer_reviews.uid = customer_first_game_reviews.uid
    )) THEN 'completed'
    WHEN EXISTS (
      SELECT 1 FROM customer_reviews
      WHERE customer_reviews.uid = customer_first_game_reviews.uid
    ) THEN 'waiting_second'
    WHEN status = 'dismissed' THEN 'first_dismissed'
    ELSE 'first_pending'
  END,
  last_review_prompt_at = first_game_completed_at;

CREATE TABLE customer_review_game_completions (
  uid TEXT NOT NULL,
  game_id TEXT NOT NULL,
  access_type TEXT NOT NULL CHECK (access_type IN ('trial', 'subscription')),
  plan_id TEXT NOT NULL,
  reviewer_name TEXT NOT NULL DEFAULT '',
  players_count INTEGER NOT NULL CHECK (players_count BETWEEN 2 AND 20),
  rounds_played INTEGER NOT NULL CHECK (rounds_played >= 1),
  cards_completed INTEGER NOT NULL CHECK (cards_completed >= 1),
  completed_games_count_at_completion INTEGER NOT NULL DEFAULT 0 CHECK (completed_games_count_at_completion >= 0),
  completed_at TEXT NOT NULL DEFAULT (datetime('now')),
  lifecycle_applied INTEGER NOT NULL DEFAULT 0 CHECK (lifecycle_applied IN (0, 1)),
  prompt_evaluated INTEGER NOT NULL DEFAULT 0 CHECK (prompt_evaluated IN (0, 1)),
  PRIMARY KEY (uid, game_id)
);

INSERT OR IGNORE INTO customer_review_game_completions (
  uid, game_id, access_type, plan_id, reviewer_name, players_count,
  rounds_played, cards_completed, completed_games_count_at_completion,
  completed_at, lifecycle_applied, prompt_evaluated
)
SELECT uid, game_id, access_type, plan_id, reviewer_name, players_count,
  rounds_played, cards_completed, 1, first_game_completed_at, 1, 1
FROM customer_first_game_reviews
WHERE game_id IS NOT NULL;

CREATE INDEX idx_customer_review_game_completions_uid_time
  ON customer_review_game_completions(uid, completed_at DESC);
