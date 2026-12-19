CREATE TABLE IF NOT EXISTS promo_coupons (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percentage', 'fixed')),
  discount_value INTEGER NOT NULL CHECK (discount_value >= 1),
  starts_at_ms INTEGER NOT NULL,
  expires_at_ms INTEGER,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  eligible_plan_ids_json TEXT NOT NULL DEFAULT '[]',
  minimum_purchase_paise INTEGER NOT NULL DEFAULT 0 CHECK (minimum_purchase_paise >= 0),
  maximum_total_uses INTEGER,
  maximum_uses_per_customer INTEGER,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

ALTER TABLE payment_orders
  ADD COLUMN coupon_code TEXT;

CREATE INDEX IF NOT EXISTS idx_promo_coupons_code
  ON promo_coupons(code);

CREATE INDEX IF NOT EXISTS idx_payment_orders_coupon_code
  ON payment_orders(coupon_code, payment_status);
