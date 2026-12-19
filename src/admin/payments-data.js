import { getIdToken } from "firebase/auth";
import { getCustomerIdentityEndpoint } from "../components/customer-auth.js";

const adminPaymentsPath = "/v1/admin/payments";
const customerIdentityPath = "/v1/customer/identity";
const defaultPageLimit = 20;
const maxPageLimit = 50;
const maxPageOffset = 10_000;
const maxFilterLength = 128;

export class AdminPaymentsError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "AdminPaymentsError";
    this.code = code;
  }
}

/**
 * Resolve the Worker payments endpoint from the same trusted Worker base that
 * already serves customer verification, swapping only the request path.
 */
export function getAdminPaymentsEndpoint(options = {}) {
  let identityEndpoint;
  try {
    identityEndpoint = getCustomerIdentityEndpoint(options);
  } catch {
    throw new AdminPaymentsError("Admin payments are not configured.", "endpoint-not-configured");
  }
  if (typeof identityEndpoint !== "string" || !identityEndpoint.endsWith(customerIdentityPath)) {
    throw new AdminPaymentsError("Admin payments are not configured.", "endpoint-not-configured");
  }
  return `${identityEndpoint.slice(0, -customerIdentityPath.length)}${adminPaymentsPath}`;
}

function readBoundedInteger(value, fallback, minimum, maximum) {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  if (!/^\d+$/.test(String(value))) {
    return fallback;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= minimum && parsed <= maximum
    ? parsed
    : fallback;
}

function readOptionalFilter(value) {
  if (typeof value !== "string") {
    return "";
  }
  return value.trim().slice(0, maxFilterLength);
}

export function buildAdminPaymentsUrl(endpoint, filters = {}) {
  const params = new URLSearchParams();
  params.set("limit", String(readBoundedInteger(filters.limit, defaultPageLimit, 1, maxPageLimit)));
  params.set(
    "orderOffset",
    String(readBoundedInteger(filters.orderOffset, 0, 0, maxPageOffset)),
  );
  params.set(
    "recordOffset",
    String(readBoundedInteger(filters.recordOffset, 0, 0, maxPageOffset)),
  );
  const uid = readOptionalFilter(filters.uid);
  const planId = readOptionalFilter(filters.planId);
  const status = readOptionalFilter(filters.status);
  if (uid) {
    params.set("uid", uid);
  }
  if (planId) {
    params.set("planId", planId);
  }
  if (status) {
    params.set("orderStatus", status);
  }
  return `${endpoint}?${params.toString()}`;
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOptionalText(value) {
  return value === null || (typeof value === "string" && value.length > 0 && value.length <= 256);
}

function isRequiredText(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 256;
}

function isAmount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function isPaymentOrder(row) {
  return isRecord(row)
    && isRequiredText(row.id)
    && isRequiredText(row.uid)
    && isRequiredText(row.planId)
    && isOptionalText(row.razorpayOrderId)
    && isAmount(row.amountPaise)
    && isRequiredText(row.currency)
    && isRequiredText(row.status)
    && isRequiredText(row.createdAt)
    && isRequiredText(row.updatedAt);
}

function isPaymentRecord(row) {
  return isRecord(row)
    && isRequiredText(row.id)
    && isRequiredText(row.razorpayPaymentId)
    && isRequiredText(row.razorpayOrderId)
    && isRequiredText(row.uid)
    && isRequiredText(row.planId)
    && isAmount(row.amountPaise)
    && isRequiredText(row.currency)
    && isRequiredText(row.status)
    && isRequiredText(row.verifiedAt);
}

function normalizeCollection(collection, validateRow) {
  if (!isRecord(collection)
    || !Array.isArray(collection.records)
    || !collection.records.every(validateRow)
    || !Number.isSafeInteger(collection.limit)
    || collection.limit < 1
    || !Number.isSafeInteger(collection.offset)
    || collection.offset < 0
    || typeof collection.hasMore !== "boolean") {
    return null;
  }
  return {
    records: collection.records,
    limit: collection.limit,
    offset: collection.offset,
    hasMore: collection.hasMore,
  };
}

export function normalizeAdminPaymentsPage(body) {
  const paymentOrders = isRecord(body)
    ? normalizeCollection(body.paymentOrders, isPaymentOrder)
    : null;
  const paymentRecords = isRecord(body)
    ? normalizeCollection(body.paymentRecords, isPaymentRecord)
    : null;
  if (!paymentOrders || !paymentRecords) {
    throw new AdminPaymentsError("Admin payments returned an unexpected response.", "invalid-response");
  }
  return { paymentOrders, paymentRecords };
}

export async function fetchAdminPayments({
  user,
  getToken = getIdToken,
  fetchImpl = fetch,
  resolvePaymentsEndpoint = getAdminPaymentsEndpoint,
  filters = {},
} = {}) {
  if (!user) {
    throw new AdminPaymentsError("Administrator sign-in is required.", "unauthorized");
  }

  let token;
  try {
    token = await getToken(user, true);
  } catch {
    throw new AdminPaymentsError(
      "Admin access could not be verified right now.",
      "service-unavailable",
    );
  }
  if (typeof token !== "string" || token.length === 0) {
    throw new AdminPaymentsError("Administrator sign-in is required.", "unauthorized");
  }

  let url;
  try {
    url = buildAdminPaymentsUrl(resolvePaymentsEndpoint(), filters);
  } catch (error) {
    if (error instanceof AdminPaymentsError) {
      throw error;
    }
    throw new AdminPaymentsError("Admin payments are not configured.", "endpoint-not-configured");
  }

  let response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      headers: { authorization: `Bearer ${token}` },
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    });
  } catch {
    throw new AdminPaymentsError(
      "Admin payments are temporarily unavailable.",
      "service-unavailable",
    );
  }

  if (!response.ok) {
    if (response.status === 401) {
      throw new AdminPaymentsError(
        "Your admin session has expired. Please sign in again.",
        "unauthorized",
      );
    }
    if (response.status === 403) {
      throw new AdminPaymentsError(
        "Your account is not authorized to view payments.",
        "forbidden",
      );
    }
    if (response.status === 400) {
      throw new AdminPaymentsError(
        "One or more payment filters are not valid.",
        "invalid-request",
      );
    }
    if (response.status === 503) {
      throw new AdminPaymentsError(
        "Admin payments are temporarily unavailable.",
        "service-unavailable",
      );
    }
    throw new AdminPaymentsError("Could not load admin payments.", "request-failed");
  }

  let body;
  try {
    body = await response.json();
  } catch {
    throw new AdminPaymentsError("Admin payments returned an unexpected response.", "invalid-response");
  }
  return normalizeAdminPaymentsPage(body);
}
