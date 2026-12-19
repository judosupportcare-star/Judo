CREATE TABLE IF NOT EXISTS customer_entitlements_v2 (
  id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  plan_id TEXT NOT NULL CHECK (plan_id IN ('monthly', 'quarterly', 'yearly', 'lifetime')),
  status TEXT NOT NULL CHECK (status IN ('active', 'revoked')),
  starts_at_ms INTEGER NOT NULL,
  expires_at_ms INTEGER,
  source TEXT NOT NULL,
  source_reference TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (expires_at_ms IS NULL OR expires_at_ms > starts_at_ms),
  UNIQUE (source, source_reference)
);

INSERT INTO customer_entitlements_v2 (
  id, uid, plan_id, status, starts_at_ms, expires_at_ms, source, source_reference, created_at
)
SELECT
  id, uid, plan_id, status, starts_at_ms, expires_at_ms, source, source_reference, created_at
FROM customer_entitlements;

DROP TABLE customer_entitlements;
ALTER TABLE customer_entitlements_v2 RENAME TO customer_entitlements;

CREATE INDEX IF NOT EXISTS idx_customer_entitlements_uid_active
  ON customer_entitlements(uid, status, starts_at_ms, expires_at_ms);

CREATE TABLE IF NOT EXISTS admin_provisioned_accounts (
  uid TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  player_name TEXT NOT NULL,
  must_change_password INTEGER NOT NULL DEFAULT 1 CHECK (must_change_password IN (0, 1)),
  created_by_uid TEXT NOT NULL,
  created_by_email TEXT NOT NULL,
  password_changed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_admin_provisioned_accounts_email
  ON admin_provisioned_accounts(email);

CREATE TABLE IF NOT EXISTS admin_free_access_grants (
  id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  email TEXT NOT NULL,
  player_name TEXT NOT NULL,
  plan_id TEXT NOT NULL CHECK (plan_id IN ('monthly', 'quarterly', 'yearly', 'lifetime')),
  entitlement_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('active', 'expired', 'revoked')),
  starts_at_ms INTEGER NOT NULL,
  expires_at_ms INTEGER,
  granted_by_uid TEXT NOT NULL,
  granted_by_email TEXT NOT NULL,
  grant_reason TEXT NOT NULL DEFAULT '',
  revoked_by_uid TEXT,
  revoked_by_email TEXT,
  revoke_reason TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (expires_at_ms IS NULL OR expires_at_ms > starts_at_ms)
);

CREATE INDEX IF NOT EXISTS idx_admin_free_access_grants_uid
  ON admin_free_access_grants(uid, created_at);

CREATE INDEX IF NOT EXISTS idx_admin_free_access_grants_status
  ON admin_free_access_grants(status, expires_at_ms);
