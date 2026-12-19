CREATE TABLE IF NOT EXISTS subscription_plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  price_paise INTEGER NOT NULL CHECK (price_paise >= 0),
  duration_months INTEGER NOT NULL CHECK (duration_months > 0),
  description TEXT NOT NULL DEFAULT '',
  features_json TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  display_order INTEGER NOT NULL DEFAULT 0,
  badge TEXT NOT NULL DEFAULT '',
  purchase_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO subscription_plans
  (id, name, price_paise, duration_months, description, features_json, active, display_order, badge)
VALUES
  ('monthly', 'Monthly', 8900, 1, 'Flexible access for people who want to try JUDO.', '["Full JUDO access","Unlimited games","Standard support"]', 1, 1, ''),
  ('quarterly', 'Quarterly', 19900, 3, 'Better value for regular players.', '["Full JUDO access","Unlimited games","Priority support","3 months of access"]', 1, 2, 'Popular'),
  ('yearly', 'Yearly', 49900, 12, 'Long-term access at the lowest monthly equivalent.', '["Full JUDO access","Unlimited games","Priority support","12 months of access","Best annual value"]', 1, 3, 'Best value')
ON CONFLICT(id) DO NOTHING;

CREATE TABLE IF NOT EXISTS customer_account_actions (
  id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('suspend', 'restore', 'delete_requested')),
  reason TEXT NOT NULL,
  operator_uid TEXT NOT NULL,
  operator_role TEXT NOT NULL CHECK (operator_role IN ('owner', 'admin', 'support')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS customer_account_status (
  uid TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('active', 'suspended', 'delete_requested')),
  reason TEXT NOT NULL DEFAULT '',
  operator_uid TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_customer_account_actions_uid
  ON customer_account_actions(uid, created_at DESC);

CREATE TABLE IF NOT EXISTS notification_settings (
  notification_type TEXT PRIMARY KEY CHECK (notification_type IN (
    'payment_success',
    'subscription_expiring',
    'subscription_expired',
    'post_expiry'
  )),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  email_subject TEXT NOT NULL,
  email_message TEXT NOT NULL,
  in_app_message TEXT NOT NULL,
  timing_days INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS notification_deliveries (
  id TEXT PRIMARY KEY,
  dedupe_key TEXT NOT NULL DEFAULT '',
  notification_type TEXT NOT NULL,
  uid TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('email', 'in_app')),
  status TEXT NOT NULL CHECK (status IN ('queued', 'sent', 'failed')),
  provider_reference TEXT NOT NULL DEFAULT '',
  error_message TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  delivered_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_notification_delivery_unique
  ON notification_deliveries(dedupe_key)
  WHERE dedupe_key <> '';

CREATE TABLE IF NOT EXISTS admin_audit_log (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  uid TEXT,
  operator_uid TEXT NOT NULL,
  operator_role TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_log_created
  ON admin_audit_log(created_at DESC);
