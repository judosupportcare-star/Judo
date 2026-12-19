import { AggregateField } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";

const MAX_BUCKETS = 53;
const MAX_RANGE_MS = 366 * 24 * 60 * 60 * 1000;
const PAGE_SIZE = 500;
const MAX_SCANNED_DOCUMENTS = 10000;
const INSIGHT_ORDER_LIMIT = 500;

function parseDate(value, fieldName) {
  if (typeof value !== "string") {
    throw new HttpsError("invalid-argument", `${fieldName} must be an ISO date string.`);
  }

  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) {
    throw new HttpsError("invalid-argument", `${fieldName} is not a valid date.`);
  }
  return parsed;
}

export function normalizeDashboardRequest(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new HttpsError("invalid-argument", "Dashboard filters are required.");
  }

  const todayStartAt = parseDate(data.todayStartAt, "todayStartAt");
  const monthStartAt = parseDate(data.monthStartAt, "monthStartAt");
  if (!Array.isArray(data.buckets) || data.buckets.length === 0 || data.buckets.length > MAX_BUCKETS) {
    throw new HttpsError("invalid-argument", `Choose between 1 and ${MAX_BUCKETS} chart buckets.`);
  }

  let previousEndAt = null;
  const buckets = data.buckets.map((bucket, index) => {
    const startAt = parseDate(bucket?.startAt, `buckets[${index}].startAt`);
    const endAt = parseDate(bucket?.endAt, `buckets[${index}].endAt`);
    if (endAt <= startAt || (previousEndAt && startAt < previousEndAt)) {
      throw new HttpsError("invalid-argument", "Chart date ranges must be ordered and non-overlapping.");
    }

    if (typeof bucket.label !== "string" || bucket.label.length > 40) {
      throw new HttpsError("invalid-argument", `buckets[${index}].label is invalid.`);
    }

    previousEndAt = endAt;
    return { label: bucket.label, startAt, endAt };
  });

  if (buckets.at(-1).endAt.getTime() - buckets[0].startAt.getTime() > MAX_RANGE_MS) {
    throw new HttpsError("invalid-argument", "Dashboard date ranges cannot exceed 366 days.");
  }

  return { todayStartAt, monthStartAt, buckets };
}

function timestampToIso(value) {
  if (!value || typeof value.toDate !== "function") {
    return null;
  }
  const date = value.toDate();
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

async function count(query) {
  const snapshot = await query.count().get();
  return snapshot.data().count;
}

async function sumPaise(query) {
  const snapshot = await query.aggregate({
    amountPaidPaise: AggregateField.sum("amountPaidPaise"),
  }).get();
  const amount = snapshot.data().amountPaidPaise ?? 0;
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new HttpsError("failed-precondition", "An order contains an invalid payment amount.");
  }
  return amount;
}

async function collectDocuments(query, collectionName) {
  const documents = [];
  let cursor = null;

  while (documents.length <= MAX_SCANNED_DOCUMENTS) {
    const remaining = MAX_SCANNED_DOCUMENTS + 1 - documents.length;
    let pageQuery = query.limit(Math.min(PAGE_SIZE, remaining));
    if (cursor) {
      pageQuery = pageQuery.startAfter(cursor);
    }

    const snapshot = await pageQuery.get();
    if (snapshot.empty) {
      break;
    }
    documents.push(...snapshot.docs);
    cursor = snapshot.docs.at(-1);
    if (documents.length > MAX_SCANNED_DOCUMENTS) {
      throw new HttpsError(
        "resource-exhausted",
        `Too many ${collectionName} records for this dashboard query. Narrow the date range.`,
      );
    }
    if (snapshot.size < Math.min(PAGE_SIZE, remaining)) {
      break;
    }
  }
  return documents;
}

function getOrderPackage(order) {
  return order.get("packageSnapshot")?.name || order.get("packageId") || "Unspecified package";
}

function summarizeTopValues(orders, fieldReader) {
  const counts = new Map();
  for (const order of orders) {
    const value = fieldReader(order);
    if (typeof value === "string" && value.trim()) {
      const cleanValue = value.trim().slice(0, 80);
      counts.set(cleanValue, (counts.get(cleanValue) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((left, right) => right.count - left.count || left.name.localeCompare(right.name))
    .slice(0, 5);
}

async function getRecentOrders(db) {
  const orders = await db.collection("orders").orderBy("createdAt", "desc").limit(10).get();
  const userIds = [...new Set(orders.docs
    .map((order) => order.get("uid"))
    .filter((uid) => typeof uid === "string" && uid.length > 0))];
  const userSnapshots = await Promise.all(userIds.map((uid) => db.collection("users").doc(uid).get()));
  const usersById = new Map(userSnapshots.map((user) => [user.id, user]));

  return orders.docs.map((order) => {
    const uid = order.get("uid");
    const customer = usersById.get(uid);
    const amountPaidPaise = order.get("amountPaidPaise");
    return {
      id: order.id,
      customerName: customer?.get("name") || "Customer name unavailable",
      customerEmail: customer?.get("email") || "Customer email unavailable",
      packageName: getOrderPackage(order),
      amountPaidPaise: Number.isSafeInteger(amountPaidPaise) && amountPaidPaise >= 0
        ? amountPaidPaise
        : null,
      paymentStatus: order.get("paymentStatus") || "unknown",
      createdAt: timestampToIso(order.get("createdAt")),
    };
  });
}

async function getRecentCustomers(db) {
  const snapshot = await db.collection("users").orderBy("createdAt", "desc").limit(6).get();
  return snapshot.docs.map((user) => ({
    uid: user.id,
    name: user.get("name") || "Name unavailable",
    email: user.get("email") || "Email unavailable",
    createdAt: timestampToIso(user.get("createdAt")),
  }));
}

async function getRecentAdminSessions(db) {
  const snapshot = await db.collection("adminLoginEvents").orderBy("createdAt", "desc").limit(6).get();
  return snapshot.docs.map((event) => ({
    adminUid: event.get("adminUid") || "Unknown admin",
    role: event.get("role") || "Unknown role",
    createdAt: timestampToIso(event.get("createdAt")),
  }));
}

async function getSubscriptionCounts(db, now) {
  const subscriptions = db.collection("subscriptions");
  const [unexpired, expired] = await Promise.all([
    collectDocuments(subscriptions.where("expiresAt", ">", now), "subscription"),
    collectDocuments(subscriptions.where("expiresAt", "<=", now), "subscription"),
  ]);

  return {
    active: unexpired.filter((subscription) => subscription.get("status") === "active").length,
    expired: expired.filter((subscription) => {
      const status = subscription.get("status");
      return status === "active" || status === "expired";
    }).length,
  };
}

async function getActiveCouponCount(db, now) {
  const coupons = await db.collection("coupons").where("enabled", "==", true).get();
  return coupons.docs.filter((coupon) => {
    const startsAt = coupon.get("startsAt")?.toDate?.();
    const expiresAt = coupon.get("expiresAt")?.toDate?.();
    return startsAt instanceof Date && expiresAt instanceof Date && startsAt <= now && now < expiresAt;
  }).length;
}

async function getExpiringSubscriptions(db, now) {
  const soon = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  const snapshot = await db.collection("subscriptions")
    .where("expiresAt", ">=", now)
    .where("expiresAt", "<=", soon)
    .orderBy("expiresAt", "asc")
    .limit(10)
    .get();
  const active = snapshot.docs.filter((subscription) => subscription.get("status") === "active");
  const userIds = [...new Set(active.map((subscription) => subscription.get("uid"))
    .filter((uid) => typeof uid === "string" && uid.length > 0))];
  const users = await Promise.all(userIds.map((uid) => db.collection("users").doc(uid).get()));
  const usersById = new Map(users.map((user) => [user.id, user]));

  return active.map((subscription) => {
    const customer = usersById.get(subscription.get("uid"));
    return {
      id: subscription.id,
      customerName: customer?.get("name") || "Customer name unavailable",
      packageName: getOrderPackage(subscription),
      expiresAt: timestampToIso(subscription.get("expiresAt")),
    };
  });
}

async function getSelectedRangeInsights(db, buckets) {
  const orders = db.collection("orders");
  const rangeStartAt = buckets[0].startAt;
  const rangeEndAt = buckets.at(-1).endAt;
  const recentOrdersQuery = orders
    .where("paymentStatus", "==", "successful")
    .where("paidAt", ">=", rangeStartAt)
    .where("paidAt", "<", rangeEndAt)
    .orderBy("paidAt", "desc")
    .limit(INSIGHT_ORDER_LIMIT + 1);
  const snapshot = await recentOrdersQuery.get();
  const truncated = snapshot.size > INSIGHT_ORDER_LIMIT;
  const includedOrders = snapshot.docs.slice(0, INSIGHT_ORDER_LIMIT);

  return {
    packages: summarizeTopValues(includedOrders, getOrderPackage),
    coupons: summarizeTopValues(includedOrders, (order) => order.get("couponCode")),
    sampleSize: includedOrders.length,
    truncated,
  };
}

export async function getDashboardOverview(db, data, now = new Date()) {
  const filters = normalizeDashboardRequest(data);
  const orders = db.collection("orders");
  const users = db.collection("users");
  const nowTimestamp = now;
  const successfulOrders = orders.where("paymentStatus", "==", "successful");
  const pendingOrders = orders.where("paymentStatus", "==", "pending");
  const failedOrders = orders.where("paymentStatus", "==", "failed");
  const refundedOrders = orders.where("paymentStatus", "==", "refunded");

  const chartPromises = filters.buckets.map(async (bucket) => {
    const paidOrders = orders
      .where("paymentStatus", "==", "successful")
      .where("paidAt", ">=", bucket.startAt)
      .where("paidAt", "<", bucket.endAt);
    const [revenuePaise, orderCount] = await Promise.all([
      sumPaise(paidOrders),
      count(paidOrders),
    ]);
    return {
      label: bucket.label,
      startAt: bucket.startAt.toISOString(),
      endAt: bucket.endAt.toISOString(),
      revenuePaise,
      orderCount,
    };
  });

  const [
    totalCustomers,
    newCustomersToday,
    totalOrders,
    successfulPayments,
    pendingPayments,
    failedPayments,
    refundedPayments,
    totalRevenuePaise,
    todayRevenuePaise,
    monthRevenuePaise,
    subscriptionCounts,
    activeCoupons,
    chart,
    recentOrders,
    recentCustomers,
    recentAdminSessions,
    expiringSubscriptions,
    selectedRangeInsights,
  ] = await Promise.all([
    count(users),
    count(users.where("createdAt", ">=", filters.todayStartAt).where("createdAt", "<", nowTimestamp)),
    count(orders),
    count(successfulOrders),
    count(pendingOrders),
    count(failedOrders),
    count(refundedOrders),
    sumPaise(successfulOrders),
    sumPaise(successfulOrders
      .where("paidAt", ">=", filters.todayStartAt)
      .where("paidAt", "<", nowTimestamp)),
    sumPaise(successfulOrders
      .where("paidAt", ">=", filters.monthStartAt)
      .where("paidAt", "<", nowTimestamp)),
    getSubscriptionCounts(db, now),
    getActiveCouponCount(db, now),
    Promise.all(chartPromises),
    getRecentOrders(db),
    getRecentCustomers(db),
    getRecentAdminSessions(db),
    getExpiringSubscriptions(db, now),
    getSelectedRangeInsights(db, filters.buckets),
  ]);

  return {
    generatedAt: now.toISOString(),
    summary: {
      totalCustomers,
      newCustomersToday,
      totalOrders,
      successfulPayments,
      pendingPayments,
      failedPayments,
      refundedPayments,
      totalRevenuePaise,
      todayRevenuePaise,
      monthRevenuePaise,
      activeSubscriptions: subscriptionCounts.active,
      expiredSubscriptions: subscriptionCounts.expired,
      activeCoupons,
    },
    revenue: chart,
    recentOrders,
    recentCustomers,
    recentAdminSessions,
    expiringSubscriptions,
    selectedRangeInsights,
  };
}
