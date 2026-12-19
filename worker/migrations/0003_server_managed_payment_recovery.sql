ALTER TABLE payment_orders
  ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'uncertain'
  CHECK (payment_status IN (
    'created',
    'payment_pending',
    'verified',
    'failed',
    'expired',
    'uncertain',
    'refunded'
  ));

ALTER TABLE payment_orders
  ADD COLUMN active_attempt INTEGER NOT NULL DEFAULT 0
  CHECK (active_attempt IN (0, 1));

CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_orders_one_active_attempt_per_uid
  ON payment_orders(uid)
  WHERE active_attempt = 1;

CREATE INDEX IF NOT EXISTS idx_payment_orders_uid_active_attempt
  ON payment_orders(uid, active_attempt);
