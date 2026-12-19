ALTER TABLE customer_support_messages
  RENAME TO customer_support_messages_legacy;

CREATE TABLE customer_support_messages (
  id TEXT PRIMARY KEY,
  uid TEXT,
  customer_email TEXT NOT NULL,
  subject TEXT NOT NULL CHECK (length(trim(subject)) BETWEEN 1 AND 120),
  message TEXT NOT NULL CHECK (length(trim(message)) BETWEEN 1 AND 4000),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO customer_support_messages (id, uid, customer_email, subject, message, created_at)
SELECT id, uid, customer_email, subject, message, created_at
FROM customer_support_messages_legacy;

DROP TABLE customer_support_messages_legacy;

CREATE INDEX idx_customer_support_messages_created
  ON customer_support_messages(created_at DESC, id DESC);

CREATE INDEX idx_customer_support_messages_customer
  ON customer_support_messages(uid, created_at DESC);

CREATE INDEX idx_customer_support_messages_email
  ON customer_support_messages(customer_email, created_at DESC);

CREATE TABLE customer_support_rate_limits (
  rate_key TEXT NOT NULL,
  window_started_at_ms INTEGER NOT NULL,
  request_count INTEGER NOT NULL CHECK (request_count >= 1),
  PRIMARY KEY (rate_key, window_started_at_ms)
);

CREATE INDEX idx_customer_support_rate_limits_window
  ON customer_support_rate_limits(window_started_at_ms);
