import type { CustomerPlan } from "./plans.ts";

export interface PromoCouponRow {
  id: string;
  code: string;
  name: string;
  discount_type: "percentage" | "fixed";
  discount_value: number;
  starts_at_ms: number;
  expires_at_ms: number | null;
  enabled: number;
  eligible_plan_ids_json: string;
  minimum_purchase_paise: number;
  maximum_total_uses: number | null;
  maximum_uses_per_customer: number | null;
  updated_at?: string;
}

export interface PromoCouponSyncInput {
  id: string;
  code: string;
  name: string;
  discountType: "percentage" | "fixed";
  discountValue: number;
  startsAtMs: number;
  expiresAtMs: number | null;
  enabled: boolean;
  eligiblePlanIds: string[];
  minimumPurchasePaise: number;
  maximumTotalUses: number | null;
  maximumUsesPerCustomer: number | null;
}

export interface EvaluatedCouponDiscount {
  couponId: string;
  code: string;
  name: string;
  discountType: "percentage" | "fixed";
  discountValue: number;
  originalAmountPaise: number;
  discountAmountPaise: number;
  finalAmountPaise: number;
}

export type CouponEvaluationResult =
  | { kind: "valid"; discount: EvaluatedCouponDiscount }
  | { kind: "invalid"; reason: string };

const couponCodePattern = /^[A-Z0-9_-]{2,50}$/;
const recordIdPattern = /^[A-Za-z0-9_-]{1,128}$/;
const planIdPattern = /^[A-Za-z0-9_-]{1,64}$/;
export const minimumRazorpayOrderPaise = 100;

export function normalizeCouponCode(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.trim().toUpperCase();
  return couponCodePattern.test(normalized) ? normalized : null;
}

export function parseEligiblePlanIds(rawJson: string): string[] {
  try {
    const parsed = JSON.parse(rawJson);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string" && planIdPattern.test(item))
      : [];
  } catch {
    return [];
  }
}

export function computeCouponDiscountPaise(
  planPricePaise: number,
  discountType: "percentage" | "fixed",
  discountValue: number,
): number {
  if (!Number.isSafeInteger(planPricePaise) || planPricePaise <= 0) {
    return 0;
  }
  if (discountType === "percentage") {
    const clampedPct = Math.min(100, Math.max(0, discountValue));
    return Math.round((planPricePaise * clampedPct) / 100);
  }
  return Math.min(planPricePaise, Math.max(0, discountValue));
}

export function evaluateCouponForPlan(
  row: PromoCouponRow,
  plan: CustomerPlan,
  nowMs: number,
  usage?: { totalUses: number; customerUses: number },
): CouponEvaluationResult {
  if (row.enabled !== 1) {
    return { kind: "invalid", reason: "This coupon code is not currently active." };
  }
  if (nowMs < row.starts_at_ms) {
    return { kind: "invalid", reason: "This coupon code is not active yet." };
  }
  if (row.expires_at_ms !== null && nowMs >= row.expires_at_ms) {
    return { kind: "invalid", reason: "This coupon code has expired." };
  }

  const eligiblePlanIds = parseEligiblePlanIds(row.eligible_plan_ids_json);
  if (eligiblePlanIds.length > 0 && !eligiblePlanIds.includes(plan.id)) {
    return { kind: "invalid", reason: `This coupon does not apply to the ${plan.name} plan.` };
  }
  if (plan.priceMinorUnits < row.minimum_purchase_paise) {
    const minInr = Math.ceil(row.minimum_purchase_paise / 100);
    return { kind: "invalid", reason: `This coupon requires a minimum plan amount of ₹${minInr}.` };
  }
  if (row.maximum_total_uses !== null && usage && usage.totalUses >= row.maximum_total_uses) {
    return { kind: "invalid", reason: "This coupon code has reached its usage limit." };
  }
  if (row.maximum_uses_per_customer !== null && usage && usage.customerUses >= row.maximum_uses_per_customer) {
    return { kind: "invalid", reason: "You have already reached the usage limit for this coupon." };
  }

  const discountAmountPaise = computeCouponDiscountPaise(
    plan.priceMinorUnits,
    row.discount_type,
    row.discount_value,
  );
  if (discountAmountPaise <= 0) {
    return { kind: "invalid", reason: "This coupon provides no discount for the selected plan." };
  }
  const finalAmountPaise = plan.priceMinorUnits - discountAmountPaise;
  if (finalAmountPaise < minimumRazorpayOrderPaise) {
    return { kind: "invalid", reason: "Discount exceeds Razorpay's ₹1 minimum checkout charge." };
  }

  return {
    kind: "valid",
    discount: {
      couponId: row.id,
      code: row.code,
      name: row.name || row.code,
      discountType: row.discount_type,
      discountValue: row.discount_value,
      originalAmountPaise: plan.priceMinorUnits,
      discountAmountPaise,
      finalAmountPaise,
    },
  };
}

export function validatePromoCouponSyncInput(value: unknown): PromoCouponSyncInput | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const id = typeof record.id === "string" && recordIdPattern.test(record.id) ? record.id : null;
  const code = normalizeCouponCode(record.code);
  const name = typeof record.name === "string" ? record.name.trim().slice(0, 80) : code ?? "";
  const discountType = record.discountType === "percentage" || record.discountType === "fixed"
    ? record.discountType
    : null;
  const discountValue = typeof record.discountValue === "number" && Number.isSafeInteger(record.discountValue)
    ? record.discountValue
    : 0;
  const startsAtMs = typeof record.startsAtMs === "number" && Number.isSafeInteger(record.startsAtMs)
    ? record.startsAtMs
    : 0;
  const expiresAtMs = record.expiresAtMs === null || record.expiresAtMs === undefined
    ? null
    : typeof record.expiresAtMs === "number" && Number.isSafeInteger(record.expiresAtMs)
      ? record.expiresAtMs
      : NaN;
  const enabled = typeof record.enabled === "boolean" ? record.enabled : null;
  const eligiblePlanIds = Array.isArray(record.eligiblePlanIds)
    && record.eligiblePlanIds.length <= 12
    && record.eligiblePlanIds.every((item): item is string => typeof item === "string" && planIdPattern.test(item))
    ? [...new Set(record.eligiblePlanIds)]
    : null;
  const minimumPurchasePaise = record.minimumPurchasePaise === undefined || record.minimumPurchasePaise === null
    ? 0
    : typeof record.minimumPurchasePaise === "number" && Number.isSafeInteger(record.minimumPurchasePaise)
      ? record.minimumPurchasePaise
      : -1;
  const maximumTotalUses = record.maximumTotalUses === undefined || record.maximumTotalUses === null
    ? null
    : typeof record.maximumTotalUses === "number" && Number.isSafeInteger(record.maximumTotalUses) && record.maximumTotalUses >= 1
      ? record.maximumTotalUses
      : -1;
  const maximumUsesPerCustomer = record.maximumUsesPerCustomer === undefined || record.maximumUsesPerCustomer === null
    ? null
    : typeof record.maximumUsesPerCustomer === "number" && Number.isSafeInteger(record.maximumUsesPerCustomer) && record.maximumUsesPerCustomer >= 1
      ? record.maximumUsesPerCustomer
      : -1;

  if (
    !id
    || !code
    || !discountType
    || discountValue < 1
    || (discountType === "percentage" && discountValue > 100)
    || (discountType === "fixed" && discountValue > 100_000)
    || startsAtMs <= 0
    || (expiresAtMs !== null && (!Number.isSafeInteger(expiresAtMs) || expiresAtMs <= startsAtMs))
    || enabled === null
    || !eligiblePlanIds
    || minimumPurchasePaise < 0
    || maximumTotalUses === -1
    || maximumUsesPerCustomer === -1
  ) {
    return null;
  }

  return {
    id,
    code,
    name,
    discountType,
    discountValue,
    startsAtMs,
    expiresAtMs,
    enabled,
    eligiblePlanIds,
    minimumPurchasePaise,
    maximumTotalUses,
    maximumUsesPerCustomer,
  };
}
