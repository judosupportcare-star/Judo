CREATE TABLE customer_notification_jobs (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 120),
  message TEXT NOT NULL CHECK (length(trim(message)) BETWEEN 1 AND 1000),
  notification_type TEXT NOT NULL CHECK (notification_type IN (
    'general_announcement',
    'promotional',
    'subscription',
    'payment',
    'game_update',
    'important_alert'
  )),
  audience TEXT NOT NULL CHECK (audience IN (
    'all_customers',
    'new_customers',
    'active_customers',
    'inactive_customers',
    'trial_users',
    'active_subscribers',
    'expired_subscribers',
    'subscription_plan'
  )),
  plan_id TEXT,
  created_by TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  planned_at_ms INTEGER NOT NULL,
  claimed_until_ms INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN (
    'scheduled',
    'sending',
    'sent',
    'partially_sent',
    'failed'
  )),
  total_recipients INTEGER NOT NULL CHECK (total_recipients >= 0),
  sent_count INTEGER NOT NULL DEFAULT 0 CHECK (sent_count >= 0),
  failed_count INTEGER NOT NULL DEFAULT 0 CHECK (failed_count >= 0)
);

CREATE INDEX idx_customer_notification_jobs_history
  ON customer_notification_jobs(created_at_ms DESC);

CREATE INDEX idx_customer_notification_jobs_due
  ON customer_notification_jobs(status, planned_at_ms, claimed_until_ms);

CREATE TABLE customer_notification_recipients (
  job_id TEXT NOT NULL REFERENCES customer_notification_jobs(id) ON DELETE CASCADE,
  uid TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed')),
  read_at_ms INTEGER,
  error_message TEXT NOT NULL DEFAULT '',
  processed_at_ms INTEGER,
  PRIMARY KEY (job_id, uid)
);

CREATE INDEX idx_customer_notification_recipients_inbox
  ON customer_notification_recipients(uid, status, read_at_ms);
