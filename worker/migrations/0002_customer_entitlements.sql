CREATE TABLE IF NOT EXISTS customer_entitlements (
  id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  plan_id TEXT NOT NULL CHECK (plan_id IN ('monthly', 'quarterly', 'yearly')),
  status TEXT NOT NULL CHECK (status IN ('active', 'revoked')),
  starts_at_ms INTEGER NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  source TEXT NOT NULL,
  source_reference TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (expires_at_ms > starts_at_ms),
  UNIQUE (source, source_reference)
);

CREATE INDEX IF NOT EXISTS idx_customer_entitlements_uid_active
  ON customer_entitlements(uid, status, starts_at_ms, expires_at_ms);
