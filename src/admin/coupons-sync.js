import { getIdToken } from "firebase/auth";
import { getCustomerIdentityEndpoint } from "../components/customer-auth.js";

const customerIdentityPath = "/v1/customer/identity";
const adminCouponsPath = "/v1/admin/coupons";

function getAdminCouponsEndpoint(id = "") {
  const identityEndpoint = getCustomerIdentityEndpoint();
  if (typeof identityEndpoint !== "string" || !identityEndpoint.endsWith(customerIdentityPath)) {
    throw new Error("Admin coupons endpoint is not configured.");
  }
  const base = `${identityEndpoint.slice(0, -customerIdentityPath.length)}${adminCouponsPath}`;
  return id ? `${base}/${encodeURIComponent(id)}` : base;
}

function toTimestampMillis(value) {
  if (value instanceof Date) {
    return value.getTime();
  }
  if (value && typeof value.toDate === "function") {
    return value.toDate().getTime();
  }
  return 0;
}

export function serializeCouponDefinitionForWorker(couponId, coupon) {
  if (!couponId || !coupon || typeof coupon.code !== "string") {
    return null;
  }
  const code = coupon.code.trim().toUpperCase();
  const startsAtMs = toTimestampMillis(coupon.startsAt);
  const expiresAtMs = coupon.expiresAt ? toTimestampMillis(coupon.expiresAt) : null;
  if (!/^[A-Z0-9_-]{2,50}$/.test(code) || !Number.isSafeInteger(startsAtMs) || startsAtMs <= 0) {
    return null;
  }
  if (expiresAtMs !== null && (!Number.isSafeInteger(expiresAtMs) || expiresAtMs <= startsAtMs)) {
    return null;
  }
  return {
    id: couponId,
    code,
    name: typeof coupon.name === "string" && coupon.name.trim() ? coupon.name.trim().slice(0, 80) : code,
    discountType: coupon.discountType === "fixed" ? "fixed" : "percentage",
    discountValue: coupon.discountValue,
    startsAtMs,
    expiresAtMs,
    enabled: coupon.enabled === true,
    eligiblePlanIds: Array.isArray(coupon.eligiblePlanIds) ? coupon.eligiblePlanIds : [],
    minimumPurchasePaise: Number.isSafeInteger(coupon.minimumPurchaseMinorUnits)
      ? coupon.minimumPurchaseMinorUnits
      : 0,
    maximumTotalUses: Number.isSafeInteger(coupon.maximumTotalUses) ? coupon.maximumTotalUses : null,
    maximumUsesPerCustomer: Number.isSafeInteger(coupon.maximumUsesPerCustomer)
      ? coupon.maximumUsesPerCustomer
      : null,
  };
}

export function serializeOfferForWorker(offerId, offer) {
  if (!offerId || !offer || typeof offer.code !== "string" || !Number.isSafeInteger(offer.discountValue)) {
    return null;
  }
  const code = offer.code.trim().toUpperCase();
  const startsAtMs = toTimestampMillis(offer.startsAt);
  const expiresAtMs = offer.expiresAt ? toTimestampMillis(offer.expiresAt) : null;
  if (!/^[A-Z0-9_-]{2,50}$/.test(code)
    || offer.discountValue < 1
    || offer.discountValue > 100
    || !Number.isSafeInteger(startsAtMs)
    || startsAtMs <= 0) {
    return null;
  }
  if (expiresAtMs !== null && (!Number.isSafeInteger(expiresAtMs) || expiresAtMs <= startsAtMs)) {
    return null;
  }
  return {
    id: offerId,
    code,
    name: typeof offer.label === "string" && offer.label.trim() ? offer.label.trim().slice(0, 80) : code,
    discountType: "percentage",
    discountValue: offer.discountValue,
    startsAtMs,
    expiresAtMs,
    enabled: offer.enabled === true,
    eligiblePlanIds: Array.isArray(offer.eligiblePlanIds) ? offer.eligiblePlanIds : [],
    minimumPurchasePaise: 0,
    maximumTotalUses: null,
    maximumUsesPerCustomer: null,
  };
}

export async function syncAdminCouponsBatch({ user, coupons }) {
  if (!user || !Array.isArray(coupons) || coupons.length === 0) {
    return;
  }
  const valid = coupons.filter(Boolean);
  if (valid.length === 0) {
    return;
  }
  try {
    const token = await getIdToken(user);
    await fetch(getAdminCouponsEndpoint(), {
      method: "PUT",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ coupons: valid.slice(0, 100) }),
    });
  } catch (error) {
    console.warn("Could not sync coupons with payment Worker.", error);
  }
}

export async function syncAdminCouponItem({ user, coupon }) {
  if (!user || !coupon?.id) {
    return;
  }
  try {
    const token = await getIdToken(user);
    await fetch(getAdminCouponsEndpoint(coupon.id), {
      method: "PUT",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(coupon),
    });
  } catch (error) {
    console.warn("Could not sync coupon with payment Worker.", error);
  }
}

export async function deleteAdminCouponItem({ user, couponId }) {
  if (!user || !couponId) {
    return;
  }
  try {
    const token = await getIdToken(user);
    await fetch(getAdminCouponsEndpoint(couponId), {
      method: "DELETE",
      headers: {
        authorization: `Bearer ${token}`,
      },
    });
  } catch (error) {
    console.warn("Could not remove coupon from payment Worker.", error);
  }
}
