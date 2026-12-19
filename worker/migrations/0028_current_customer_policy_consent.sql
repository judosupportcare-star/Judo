CREATE TABLE customer_policy_current (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  policy_digest TEXT NOT NULL CHECK (length(policy_digest) = 64),
  policy_versions_json TEXT NOT NULL,
  updated_at_ms INTEGER NOT NULL
);
