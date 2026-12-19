import { getCustomerIdentityEndpoint } from "./customer-auth.js";

const customerIdentityPath = "/v1/customer/identity";
const customerPaymentOrdersPath = "/v1/customer/payment-orders";
const localCustomerIdentityEndpoint = "/__local-payment-api/v1/customer/identity";
const trustedCustomerIdentityEndpoint =
  "https://damp-morning-0d91judo-payment-api.shaikgraphix.workers.dev/v1/customer/identity";
const razorpayCheckoutScriptUrl = "https://checkout.razorpay.com/v1/checkout.js";
const allowedPlanIds = new Set(["monthly", "quarterly", "yearly"]);
const allowedPaymentStatuses = new Set([
  "created",
  "payment_pending",
  "verified",
  "failed",
  "expired",
  "uncertain",
  "refunded",
]);
const idempotencyKeyPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const orderIdPattern = /^order_[A-Za-z0-9_-]{1,120}$/;
const paymentIdPattern = /^pay_[A-Za-z0-9_-]{1,120}$/;
const signaturePattern = /^[0-9a-f]{64}$/i;
const idempotencyKeys = new Map();

let razorpayScriptPromise;

export class CustomerPaymentError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "CustomerPaymentError";
    this.code = code;
  }
}

export function getCustomerPaymentOrdersEndpoint({
  resolveIdentityEndpoint = getCustomerIdentityEndpoint,
} = {}) {
  const identityEndpoint = resolveIdentityEndpoint();
  if (typeof identityEndpoint !== "string"
    || (identityEndpoint !== localCustomerIdentityEndpoint
      && identityEndpoint !== trustedCustomerIdentityEndpoint)
    || !identityEndpoint.endsWith(customerIdentityPath)) {
    throw new CustomerPaymentError(
      "Secure payment checkout is not configured.",
      "endpoint-not-configured",
    );
  }
  return `${identityEndpoint.slice(0, -customerIdentityPath.length)}${customerPaymentOrdersPath}`;
}

function getCustomerPaymentEndpoint(path, resolveIdentityEndpoint) {
  const identityEndpoint = resolveIdentityEndpoint();
  if (typeof identityEndpoint !== "string"
    || (identityEndpoint !== localCustomerIdentityEndpoint
      && identityEndpoint !== trustedCustomerIdentityEndpoint)
    || !identityEndpoint.endsWith(customerIdentityPath)) {
    throw new CustomerPaymentError(
      "Secure payment checkout is not configured.",
      "endpoint-not-configured",
    );
  }
  return `${identityEndpoint.slice(0, -customerIdentityPath.length)}${path}`;
}

export function generatePaymentIdempotencyKey(cryptoImpl = globalThis.crypto) {
  if (!cryptoImpl || typeof cryptoImpl.randomUUID !== "function") {
    throw new CustomerPaymentError(
      "Secure checkout is unavailable in this browser.",
      "secure-random-unavailable",
    );
  }
  const key = cryptoImpl.randomUUID();
  if (typeof key !== "string" || !idempotencyKeyPattern.test(key)) {
    throw new CustomerPaymentError(
      "Secure checkout is unavailable in this browser.",
      "secure-random-unavailable",
    );
  }
  return key;
}

export function getCustomerPaymentIdempotencyKey(
  uid,
  planId,
  createKeyOrCouponCode = generatePaymentIdempotencyKey,
  couponCode = "",
) {
  if (typeof uid !== "string" || !uid || !allowedPlanIds.has(planId)) {
    throw new CustomerPaymentError(
      "Sign in and select a valid plan before starting checkout.",
      "invalid-attempt-binding",
    );
  }

  const createKey = typeof createKeyOrCouponCode === "function"
    ? createKeyOrCouponCode
    : generatePaymentIdempotencyKey;
  const resolvedCode = typeof createKeyOrCouponCode === "string"
    ? createKeyOrCouponCode
    : couponCode;
  const normalizedCode = typeof resolvedCode === "string" ? resolvedCode.trim().toUpperCase() : "";

  const scope = normalizedCode
    ? JSON.stringify([uid, planId, normalizedCode])
    : JSON.stringify([uid, planId]);
  const existing = idempotencyKeys.get(scope);
  if (existing) {
    return existing;
  }
  const key = createKey();
  if (typeof key !== "string"
    || !idempotencyKeyPattern.test(key)
    || [...idempotencyKeys.values()].includes(key)) {
    throw new CustomerPaymentError(
      "Secure checkout could not create a unique retry key.",
      "invalid-idempotency-key",
    );
  }
  idempotencyKeys.set(scope, key);
  return key;
}

export function clearCustomerPaymentIdempotencyKey(uid, planId, couponCode = "") {
  const normalizedCode = typeof couponCode === "string" ? couponCode.trim().toUpperCase() : "";
  idempotencyKeys.delete(normalizedCode
    ? JSON.stringify([uid, planId, normalizedCode])
    : JSON.stringify([uid, planId]));
}

export function clearCustomerPaymentIdempotencyKeysForCustomer(uid) {
  if (typeof uid !== "string" || !uid) {
    return;
  }
  const scopePrefix = `[${JSON.stringify(uid)},`;
  for (const scope of idempotencyKeys.keys()) {
    if (scope.startsWith(scopePrefix)) {
      idempotencyKeys.delete(scope);
    }
  }
}

export function withCustomerCheckoutLock(
  uid,
  callback,
  lockManager = globalThis.navigator?.locks,
) {
  if (typeof uid !== "string" || !uid || !lockManager
    || typeof lockManager.request !== "function") {
    return Promise.reject(new CustomerPaymentError(
      "Cross-tab checkout protection is unavailable in this browser.",
      "checkout-lock-unavailable",
    ));
  }
  return lockManager.request(
    `judo.customer.checkout.v1:${uid}`,
    { mode: "exclusive" },
    callback,
  );
}

function requireBearerToken(token) {
  if (typeof token !== "string" || !token.trim()) {
    throw new CustomerPaymentError("Please sign in again to continue.", "missing-token");
  }
}

async function readJsonResponse(response, invalidMessage) {
  try {
    return await response.json();
  } catch {
    throw new CustomerPaymentError(invalidMessage, "invalid-response");
  }
}

async function getCustomerPaymentStatusMessage(response) {
  if (response.status === 401) {
    return "Your sign-in could not be verified. Please sign in again.";
  }
  if (response.status === 409) {
    return "An earlier payment attempt still needs reconciliation. No new payment was created; retry the same plan later.";
  }
  if (response.status === 503) {
    let body;
    try {
      body = await response.clone().json();
    } catch {
      body = null;
    }
    if (body?.code === "razorpay-test-credentials-missing") {
      return "Razorpay Test Mode is not configured for this Worker. Ask the administrator to configure its Test Mode key ID and secret.";
    }
  }
  return "Payment status could not be confirmed right now. Retry the same plan to recover this attempt.";
}

export async function fetchCustomerPaymentOrderStatus({
  token,
  fetchImpl = fetch,
  resolveIdentityEndpoint = getCustomerIdentityEndpoint,
} = {}) {
  requireBearerToken(token);
  const endpoint = getCustomerPaymentEndpoint(
    "/v1/customer/payment-orders/status",
    resolveIdentityEndpoint,
  );
  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: "GET",
      headers: { authorization: `Bearer ${token}` },
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    });
  } catch {
    throw new CustomerPaymentError(
      "Payment status could not be confirmed right now. Retry the same plan to recover this attempt.",
      "status-unavailable",
    );
  }
  if (!response.ok) {
    throw new CustomerPaymentError(
      await getCustomerPaymentStatusMessage(response),
      response.status === 401 ? "unauthorized" : "status-unavailable",
    );
  }

  const body = await readJsonResponse(
    response,
    "Payment status could not be confirmed right now. Retry the same plan to recover this attempt.",
  );
  if (!body || typeof body !== "object"
    || !Object.hasOwn(body, "attempt")
    || Object.keys(body).some((key) => key !== "attempt")) {
    throw new CustomerPaymentError(
      "Payment status could not be confirmed right now.",
      "invalid-response",
    );
  }
  if (body.attempt === null) {
    return null;
  }
  const attempt = body.attempt;
  if (!attempt || typeof attempt !== "object"
    || !allowedPlanIds.has(attempt.planId)
    || (attempt.orderId !== null
      && (typeof attempt.orderId !== "string" || !orderIdPattern.test(attempt.orderId)))
    || !Number.isSafeInteger(attempt.amount)
    || attempt.amount <= 0
    || attempt.currency !== "INR"
    || !allowedPaymentStatuses.has(attempt.status)
    || (["created", "failed"].includes(attempt.status) && !attempt.orderId)) {
    throw new CustomerPaymentError(
      "Payment status could not be confirmed right now.",
      "invalid-response",
    );
  }
  return {
    planId: attempt.planId,
    orderId: attempt.orderId,
    amount: attempt.amount,
    currency: attempt.currency,
    status: attempt.status,
  };
}

export async function verifyCustomerPayment({
  orderId,
  paymentId,
  signature,
  token,
  fetchImpl = fetch,
  resolveIdentityEndpoint = getCustomerIdentityEndpoint,
} = {}) {
  requireBearerToken(token);
  if (typeof orderId !== "string" || !orderIdPattern.test(orderId)
    || typeof paymentId !== "string" || !paymentIdPattern.test(paymentId)
    || typeof signature !== "string" || !signaturePattern.test(signature)) {
    throw new CustomerPaymentError(
      "Payment details could not be verified.",
      "invalid-payment-response",
    );
  }
  const endpoint = getCustomerPaymentEndpoint(
    "/v1/customer/payment-verifications",
    resolveIdentityEndpoint,
  );
  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ orderId, paymentId, signature }),
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    });
  } catch {
    throw new CustomerPaymentError(
      "Payment details were submitted, but the result is still being reconciled. Your subscription is not active yet.",
      "verification-outcome-uncertain",
    );
  }
  if (!response.ok) {
    throw new CustomerPaymentError(
      await getCustomerPaymentStatusMessage(response),
      response.status === 401 ? "unauthorized" : "verification-unavailable",
    );
  }
  const body = await readJsonResponse(
    response,
    "Payment details were submitted, but the result is still being reconciled. Your subscription is not active yet.",
  );
  if (!body || typeof body !== "object"
    || Object.keys(body).length !== 1
    || !allowedPaymentStatuses.has(body.status)) {
    throw new CustomerPaymentError(
      "Payment details were submitted, but the result is still being reconciled. Your subscription is not active yet.",
      "invalid-response",
    );
  }
  return body.status;
}

export async function previewCustomerCoupon({
  planId,
  couponCode,
  token = "",
  fetchImpl = fetch,
  resolveIdentityEndpoint = getCustomerIdentityEndpoint,
} = {}) {
  if (!allowedPlanIds.has(planId)) {
    throw new CustomerPaymentError("The selected plan is unavailable.", "invalid-plan");
  }
  const normalizedCode = typeof couponCode === "string" ? couponCode.trim().toUpperCase() : "";
  if (!normalizedCode || normalizedCode.length > 50) {
    throw new CustomerPaymentError("Enter a coupon code to apply.", "invalid-coupon");
  }

  const endpoint = getCustomerPaymentEndpoint("/v1/customer/coupon-preview", resolveIdentityEndpoint);
  const headers = { "content-type": "application/json" };
  if (typeof token === "string" && token.trim()) {
    headers.authorization = `Bearer ${token}`;
  }

  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({ planId, couponCode: normalizedCode }),
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    });
  } catch {
    throw new CustomerPaymentError("Could not verify coupon code right now.", "service-unavailable");
  }

  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    throw new CustomerPaymentError(
      body && typeof body.error === "string"
        ? body.error
        : "This coupon code could not be applied.",
      response.status === 400 || response.status === 404 ? "invalid-coupon" : "service-unavailable",
    );
  }

  if (!body
    || typeof body !== "object"
    || body.valid !== true
    || typeof body.code !== "string"
    || !Number.isSafeInteger(body.originalAmount)
    || !Number.isSafeInteger(body.discountAmount)
    || !Number.isSafeInteger(body.finalAmount)
    || body.finalAmount < 0
    || (body.finalAmount === 0 && body.freeAccess !== true)
    || (body.freeAccess === true && body.finalAmount !== 0)
    || body.currency !== "INR") {
    throw new CustomerPaymentError("Coupon verification returned an unexpected response.", "invalid-response");
  }

  return { ...body, freeAccess: body.freeAccess === true };
}

export async function createCustomerPaymentOrder({
  planId,
  couponCode = "",
  token,
  idempotencyKey,
  fetchImpl = fetch,
  resolveIdentityEndpoint = getCustomerIdentityEndpoint,
} = {}) {
  if (!allowedPlanIds.has(planId)) {
    throw new CustomerPaymentError("The selected plan is unavailable.", "invalid-plan");
  }
  if (typeof token !== "string" || !token.trim()) {
    throw new CustomerPaymentError("Please sign in again to continue.", "missing-token");
  }
  if (typeof idempotencyKey !== "string" || !idempotencyKeyPattern.test(idempotencyKey)) {
    throw new CustomerPaymentError("Secure checkout could not be started.", "invalid-idempotency-key");
  }

  const normalizedCouponCode = typeof couponCode === "string" ? couponCode.trim().toUpperCase() : "";
  const requestBody = normalizedCouponCode
    ? { planId, couponCode: normalizedCouponCode }
    : { planId };

  const endpoint = getCustomerPaymentOrdersEndpoint({ resolveIdentityEndpoint });
  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "idempotency-key": idempotencyKey,
      },
      body: JSON.stringify(requestBody),
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    });
  } catch {
    throw new CustomerPaymentError(
      "The order response could not be confirmed. Retry the same plan to safely check this checkout attempt.",
      "order-outcome-uncertain",
    );
  }

  if (!response.ok) {
    let errorBody = null;
    try {
      errorBody = await response.json();
    } catch {
      errorBody = null;
    }
    throw new CustomerPaymentError(
      response.status === 401
        ? "Your sign-in could not be verified. Please sign in again."
        : response.status === 409
          ? "An earlier payment attempt still needs reconciliation. No new payment was created; retry the same plan later."
          : response.status === 400 && errorBody && typeof errorBody.error === "string"
            ? errorBody.error
            : "A payment order could not be confirmed. Retry the same plan to safely recover this checkout attempt.",
      response.status === 401
        ? "unauthorized"
        : response.status === 409
          ? "attempt-conflict"
          : response.status === 400
            ? "invalid-coupon"
            : "order-unavailable",
    );
  }

  let order;
  try {
    order = await response.json();
  } catch {
    throw new CustomerPaymentError(
      "The payment order response was invalid. Retry the same plan to safely check this checkout attempt.",
      "invalid-response",
    );
  }

  if (order && typeof order === "object"
    && order.freeAccess === true
    && Object.keys(order).length === 4
    && order.planId === planId
    && Number.isSafeInteger(order.startsAt)
    && Number.isSafeInteger(order.expiresAt)
    && order.expiresAt > order.startsAt) {
    return {
      freeAccess: true,
      planId: order.planId,
      startsAt: order.startsAt,
      expiresAt: order.expiresAt,
    };
  }

  if (!order || typeof order !== "object"
    || typeof order.orderId !== "string"
    || !orderIdPattern.test(order.orderId)
    || !Number.isSafeInteger(order.amount)
    || order.amount <= 0
    || order.currency !== "INR"
    || typeof order.keyId !== "string"
    || !/^rzp_test_[A-Za-z0-9]+$/.test(order.keyId)) {
    throw new CustomerPaymentError(
      "The payment order response was invalid. Retry the same plan to safely check this checkout attempt.",
      "invalid-response",
    );
  }

  return {
    orderId: order.orderId,
    amount: order.amount,
    currency: order.currency,
    keyId: order.keyId,
  };
}

export function loadRazorpayCheckout({
  windowRef = window,
  documentRef = document,
} = {}) {
  if (typeof windowRef.Razorpay === "function") {
    return Promise.resolve(windowRef.Razorpay);
  }
  if (razorpayScriptPromise) {
    return razorpayScriptPromise;
  }

  razorpayScriptPromise = new Promise((resolve, reject) => {
    const script = documentRef.createElement("script");
    script.src = razorpayCheckoutScriptUrl;
    script.async = true;
    script.referrerPolicy = "no-referrer";
    script.onload = () => {
      if (typeof windowRef.Razorpay === "function") {
        resolve(windowRef.Razorpay);
      } else {
        reject(new CustomerPaymentError(
          "Razorpay Checkout could not be loaded. Please try again.",
          "checkout-sdk-unavailable",
        ));
      }
    };
    script.onerror = () => reject(new CustomerPaymentError(
      "Razorpay Checkout could not be loaded. Please try again.",
      "checkout-sdk-unavailable",
    ));
    documentRef.head.append(script);
  }).catch((error) => {
    razorpayScriptPromise = null;
    throw error;
  });

  return razorpayScriptPromise;
}
