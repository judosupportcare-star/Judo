CREATE TABLE customer_marketing_email_preferences (
  uid TEXT PRIMARY KEY,
  email TEXT NOT NULL CHECK (length(trim(email)) BETWEEN 3 AND 254),
  opted_in INTEGER NOT NULL DEFAULT 0 CHECK (opted_in IN (0, 1)),
  email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0, 1)),
  unsubscribe_token TEXT NOT NULL UNIQUE,
  updated_at_ms INTEGER NOT NULL
);

CREATE INDEX idx_customer_marketing_email_eligibility
  ON customer_marketing_email_preferences(opted_in, email_verified, uid);
