CREATE TABLE customer_policy_consents (
  id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  policy_digest TEXT NOT NULL CHECK (length(policy_digest) = 64),
  policy_versions_json TEXT NOT NULL,
  accepted_at_ms INTEGER NOT NULL,
  accepted_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (uid, policy_digest)
);

CREATE INDEX idx_customer_policy_consents_latest
  ON customer_policy_consents(uid, accepted_at_ms DESC);

ALTER TABLE customer_support_messages
  ADD COLUMN customer_name TEXT NOT NULL DEFAULT '';
ALTER TABLE customer_support_messages
  ADD COLUMN category TEXT NOT NULL DEFAULT 'other'
  CHECK (category IN ('account', 'subscription', 'payment', 'game', 'technical', 'other'));
ALTER TABLE customer_support_messages
  ADD COLUMN priority TEXT NOT NULL DEFAULT 'medium'
  CHECK (priority IN ('low', 'medium', 'high', 'urgent'));
ALTER TABLE customer_support_messages
  ADD COLUMN status TEXT NOT NULL DEFAULT 'open'
  CHECK (status IN ('open', 'in_progress', 'waiting_for_customer', 'resolved', 'closed'));
ALTER TABLE customer_support_messages
  ADD COLUMN assigned_to TEXT;
ALTER TABLE customer_support_messages
  ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
ALTER TABLE customer_support_messages
  ADD COLUMN updated_at_ms INTEGER NOT NULL DEFAULT 0;

UPDATE customer_support_messages
SET updated_at = created_at, updated_at_ms = 0;

CREATE INDEX idx_customer_support_messages_status
  ON customer_support_messages(status, priority, updated_at_ms DESC);

CREATE TABLE customer_support_conversation (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES customer_support_messages(id) ON DELETE CASCADE,
  author_uid TEXT NOT NULL,
  author_email TEXT NOT NULL DEFAULT '',
  author_role TEXT NOT NULL CHECK (author_role IN ('customer', 'owner', 'admin')),
  visibility TEXT NOT NULL CHECK (visibility IN ('public', 'internal')),
  body TEXT NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 4000),
  delivery_status TEXT CHECK (delivery_status IN ('pending', 'sent', 'failed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at_ms INTEGER NOT NULL
);

CREATE INDEX idx_customer_support_conversation_ticket
  ON customer_support_conversation(ticket_id, created_at_ms, id);
