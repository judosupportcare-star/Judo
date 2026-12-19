CREATE TABLE marketing_email_campaigns (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 100),
  subject TEXT NOT NULL CHECK (length(trim(subject)) BETWEEN 1 AND 180),
  message TEXT NOT NULL CHECK (length(trim(message)) BETWEEN 1 AND 10000),
  image_url TEXT,
  sender_name TEXT NOT NULL CHECK (length(trim(sender_name)) BETWEEN 1 AND 100),
  audience TEXT NOT NULL,
  plan_id TEXT,
  channels TEXT NOT NULL CHECK (channels IN ('email', 'in_app', 'both')),
  planned_at_ms INTEGER NOT NULL,
  repeat_every_days INTEGER CHECK (repeat_every_days IS NULL OR repeat_every_days BETWEEN 1 AND 365),
  next_send_at_ms INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN (
    'scheduled', 'active', 'sending', 'paused', 'paused_quota',
    'paused_error', 'completed', 'failed'
  )),
  created_by TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  claimed_until_ms INTEGER NOT NULL DEFAULT 0,
  run_number INTEGER NOT NULL DEFAULT 0,
  current_run_id TEXT,
  pause_requested INTEGER NOT NULL DEFAULT 0 CHECK (pause_requested IN (0, 1))
);

CREATE INDEX idx_marketing_email_campaign_due
  ON marketing_email_campaigns(status, next_send_at_ms, claimed_until_ms);

CREATE INDEX idx_marketing_email_campaign_history
  ON marketing_email_campaigns(created_at_ms DESC);

CREATE TABLE marketing_email_campaign_recipients (
  campaign_id TEXT NOT NULL REFERENCES marketing_email_campaigns(id) ON DELETE CASCADE,
  uid TEXT NOT NULL,
  PRIMARY KEY (campaign_id, uid)
);

CREATE TABLE marketing_email_campaign_runs (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES marketing_email_campaigns(id) ON DELETE CASCADE,
  idempotency_key TEXT UNIQUE,
  run_number INTEGER NOT NULL,
  run_type TEXT NOT NULL CHECK (run_type IN ('scheduled', 'resend_all', 'resend_failed')),
  channels TEXT NOT NULL CHECK (channels IN ('email', 'in_app', 'both')),
  scheduled_at_ms INTEGER NOT NULL,
  started_at_ms INTEGER NOT NULL,
  completed_at_ms INTEGER,
  status TEXT NOT NULL CHECK (status IN (
    'sending', 'paused', 'paused_quota', 'paused_error',
    'sent', 'partially_sent', 'failed'
  )),
  in_app_job_id TEXT,
  in_app_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (in_app_status IN ('pending', 'sent', 'partially_sent', 'failed', 'skipped'))
);

CREATE UNIQUE INDEX idx_marketing_email_campaign_run_number
  ON marketing_email_campaign_runs(campaign_id, run_number);

CREATE TABLE marketing_email_campaign_deliveries (
  run_id TEXT NOT NULL REFERENCES marketing_email_campaign_runs(id) ON DELETE CASCADE,
  uid TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'skipped', 'uncertain')),
  attempts INTEGER NOT NULL DEFAULT 0,
  claimed_until_ms INTEGER NOT NULL DEFAULT 0,
  last_error_code TEXT,
  sent_at_ms INTEGER,
  PRIMARY KEY (run_id, uid)
);

CREATE INDEX idx_marketing_email_delivery_work
  ON marketing_email_campaign_deliveries(run_id, status, claimed_until_ms);
