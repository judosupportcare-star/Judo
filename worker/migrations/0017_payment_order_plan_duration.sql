ALTER TABLE payment_orders
  ADD COLUMN plan_duration_months INTEGER NOT NULL DEFAULT 0
  CHECK (plan_duration_months BETWEEN 0 AND 120);

UPDATE payment_orders
SET plan_duration_months = CASE plan_id
  WHEN 'monthly' THEN 1
  WHEN 'quarterly' THEN 3
  WHEN 'yearly' THEN 12
  ELSE 0
END
WHERE plan_duration_months = 0;
