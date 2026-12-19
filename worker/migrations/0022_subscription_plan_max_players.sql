ALTER TABLE subscription_plans
  ADD COLUMN max_players INTEGER NOT NULL DEFAULT 8
  CHECK (max_players BETWEEN 2 AND 8);
