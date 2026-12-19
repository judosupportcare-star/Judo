CREATE TABLE admin_planner_items (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 120),
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 4000),
  starts_at_ms INTEGER NOT NULL,
  reminder_lead_minutes INTEGER NOT NULL DEFAULT 0
    CHECK (reminder_lead_minutes IN (0, 15, 60)),
  reminder_at_ms INTEGER NOT NULL,
  reminder_processed_at_ms INTEGER,
  created_by TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_admin_planner_items_starts_at
  ON admin_planner_items(starts_at_ms);

CREATE TABLE admin_notification_events (
  id TEXT PRIMARY KEY,
  dedupe_key TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL CHECK (type IN ('new_order', 'planner_reminder')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  target_page TEXT NOT NULL CHECK (target_page IN ('orders', 'planner')),
  target_id TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_admin_notification_events_created
  ON admin_notification_events(created_at_ms DESC);

CREATE TABLE admin_notification_reads (
  event_id TEXT NOT NULL REFERENCES admin_notification_events(id) ON DELETE CASCADE,
  admin_uid TEXT NOT NULL,
  read_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (event_id, admin_uid)
);

CREATE TABLE admin_push_subscriptions (
  id TEXT PRIMARY KEY,
  admin_uid TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE admin_notification_push_deliveries (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES admin_notification_events(id) ON DELETE CASCADE,
  subscription_id TEXT NOT NULL REFERENCES admin_push_subscriptions(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 1,
  error_message TEXT NOT NULL DEFAULT '',
  updated_at_ms INTEGER NOT NULL,
  UNIQUE (event_id, subscription_id)
);

CREATE TABLE admin_notification_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

INSERT INTO admin_notification_state (key, value)
VALUES ('orders_scanned_after', datetime('now'));
