CREATE TABLE customer_support_messages (
  id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  subject TEXT NOT NULL CHECK (length(trim(subject)) BETWEEN 1 AND 120),
  message TEXT NOT NULL CHECK (length(trim(message)) BETWEEN 1 AND 4000),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_customer_support_messages_created
  ON customer_support_messages(created_at DESC, id DESC);

CREATE INDEX idx_customer_support_messages_customer
  ON customer_support_messages(uid, created_at DESC);

CREATE TABLE admin_notification_events_v2 (
  id TEXT PRIMARY KEY,
  dedupe_key TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL CHECK (type IN (
    'new_order',
    'planner_reminder',
    'new_review',
    'new_message'
  )),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  target_page TEXT NOT NULL CHECK (target_page IN (
    'orders',
    'planner',
    'reviews',
    'messages'
  )),
  target_id TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO admin_notification_events_v2
  (id, dedupe_key, type, title, message, target_page, target_id, created_at_ms, created_at)
SELECT id, dedupe_key, type, title, message, target_page, target_id, created_at_ms, created_at
FROM admin_notification_events;

CREATE TABLE admin_notification_reads_v2 (
  event_id TEXT NOT NULL REFERENCES admin_notification_events_v2(id) ON DELETE CASCADE,
  admin_uid TEXT NOT NULL,
  read_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (event_id, admin_uid)
);

INSERT INTO admin_notification_reads_v2 (event_id, admin_uid, read_at)
SELECT event_id, admin_uid, read_at
FROM admin_notification_reads;

CREATE TABLE admin_notification_push_deliveries_v2 (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES admin_notification_events_v2(id) ON DELETE CASCADE,
  subscription_id TEXT NOT NULL REFERENCES admin_push_subscriptions(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 1,
  error_message TEXT NOT NULL DEFAULT '',
  updated_at_ms INTEGER NOT NULL,
  UNIQUE (event_id, subscription_id)
);

INSERT INTO admin_notification_push_deliveries_v2
  (id, event_id, subscription_id, status, attempts, error_message, updated_at_ms)
SELECT id, event_id, subscription_id, status, attempts, error_message, updated_at_ms
FROM admin_notification_push_deliveries;

DROP TABLE admin_notification_reads;
DROP TABLE admin_notification_push_deliveries;
DROP TABLE admin_notification_events;

ALTER TABLE admin_notification_events_v2 RENAME TO admin_notification_events;
ALTER TABLE admin_notification_reads_v2 RENAME TO admin_notification_reads;
ALTER TABLE admin_notification_push_deliveries_v2 RENAME TO admin_notification_push_deliveries;

CREATE INDEX idx_admin_notification_events_created
  ON admin_notification_events(created_at_ms DESC);
