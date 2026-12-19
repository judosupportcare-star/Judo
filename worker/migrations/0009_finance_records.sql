CREATE TABLE IF NOT EXISTS finance_expenses (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  category TEXT NOT NULL CHECK (category IN (
    'website_hosting',
    'domain_charges',
    'firebase_costs',
    'cloudflare_costs',
    'payment_gateway_fees',
    'marketing_advertising',
    'design_development',
    'product_manufacturing',
    'packaging',
    'delivery',
    'other'
  )),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  occurred_on TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  attachment_reference TEXT,
  added_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_finance_expenses_date
  ON finance_expenses(occurred_on DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS finance_investments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  investor_name TEXT NOT NULL CHECK (length(investor_name) BETWEEN 1 AND 120),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  invested_on TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  investment_type TEXT NOT NULL CHECK (length(investment_type) BETWEEN 1 AND 80),
  attachment_reference TEXT,
  added_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_finance_investments_date
  ON finance_investments(invested_on DESC, created_at DESC);
