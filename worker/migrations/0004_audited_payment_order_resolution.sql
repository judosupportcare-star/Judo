CREATE TABLE IF NOT EXISTS payment_order_resolutions (
  id TEXT PRIMARY KEY,
  payment_order_id TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  razorpay_order_id TEXT NOT NULL UNIQUE,
  uid TEXT NOT NULL,
  plan_id TEXT NOT NULL CHECK (plan_id IN ('monthly', 'quarterly', 'yearly')),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  currency TEXT NOT NULL CHECK (currency = 'INR'),
  provider_terminal_state TEXT NOT NULL
    CHECK (provider_terminal_state IN ('cancelled', 'expired')),
  provider_evidence_reference TEXT NOT NULL
    CHECK (length(provider_evidence_reference) BETWEEN 1 AND 160),
  operator_uid TEXT NOT NULL,
  operator_role TEXT NOT NULL CHECK (operator_role IN ('owner', 'admin')),
  resolved_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_payment_order_resolutions_resolved_at
  ON payment_order_resolutions(resolved_at);
