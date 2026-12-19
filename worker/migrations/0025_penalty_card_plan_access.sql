ALTER TABLE subscription_plans
  ADD COLUMN penalty_cards_enabled INTEGER NOT NULL DEFAULT 1
  CHECK (penalty_cards_enabled IN (0, 1));

ALTER TABLE subscription_plans
  ADD COLUMN penalty_cards_restriction TEXT NOT NULL DEFAULT 'upgrade'
  CHECK (penalty_cards_restriction IN ('upgrade', 'temporary'));
