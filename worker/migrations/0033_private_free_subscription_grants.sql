CREATE TABLE IF NOT EXISTS customer_free_subscription_grants (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  uid TEXT NOT NULL,
  plan_id TEXT NOT NULL CHECK (plan_id IN ('monthly', 'quarterly', 'yearly')),
  duration_months INTEGER NOT NULL CHECK (duration_months BETWEEN 1 AND 120),
  starts_at_ms INTEGER NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (expires_at_ms > starts_at_ms)
);

CREATE INDEX IF NOT EXISTS idx_customer_free_subscription_grants_uid_created
  ON customer_free_subscription_grants(uid, created_at);
