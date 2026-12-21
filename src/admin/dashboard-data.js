import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  where,
} from "firebase/firestore";

const asDate = (value) => {
  if (value instanceof Date) return value;
  if (value && typeof value.toDate === "function") return value.toDate();
  if (typeof value === "number" || typeof value === "string") {
    const timestamp = typeof value === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
      ? `${value.replace(" ", "T")}Z`
      : value;
    const date = new Date(timestamp);
    if (Number.isFinite(date.getTime())) return date;
  }
  return null;
};

const formatDate = (value) => {
  const date = asDate(value);
  return date ? date.toISOString() : null;
};

function validateRange(startAt, endAt) {
  const start = asDate(startAt);
  const end = asDate(endAt);
  return start && end && end > start ? { start, end } : null;
}

function normalizeDashboardRequest(data) {
  const current = validateRange(data?.startAt, data?.endAt);
  const previous = validateRange(data?.previousStartAt, data?.previousEndAt);
  const buckets = Array.isArray(data?.buckets) ? data.buckets : [];
  if (!current || !previous || buckets.length > 366) {
    throw new Error("Dashboard date filters are invalid.");
  }

  const normalizedBuckets = buckets.map((bucket) => {
    const range = validateRange(bucket?.startAt, bucket?.endAt);
    if (!range) throw new Error("A dashboard chart interval is invalid.");
    return {
      label: String(bucket.label ?? ""),
      start: range.start,
      end: range.end,
    };
  });

  return { current, previous, buckets: normalizedBuckets };
}

async function countCustomers(api, users, range) {
  const customerQuery = api.query(
    users,
    api.where("createdAt", ">=", range.start),
    api.where("createdAt", "<", range.end),
  );
  const result = await api.getCountFromServer(customerQuery);
  return Number(result.data().count ?? 0);
}

async function getCustomerProfile(api, db, uid) {
  if (!uid) return null;
  const snapshot = await api.getDoc(api.doc(db, "users", uid));
  return snapshot.exists() ? snapshot.data() : null;
}

async function getCustomerProfiles(api, db, uids) {
  const uniqueIds = [...new Set(uids.filter((uid) => typeof uid === "string" && uid.length > 0))];
  const entries = await Promise.all(uniqueIds.map(async (uid) => [uid, await getCustomerProfile(api, db, uid)]));
  return new Map(entries);
}

function customerName(profile, fallback = "Customer") {
  if (!profile || typeof profile !== "object") return fallback;
  const name = [profile.firstName, profile.lastName].filter((part) => typeof part === "string" && part.trim()).join(" ");
  return name || (typeof profile.name === "string" && profile.name.trim()) || fallback;
}

function activityDate(value) {
  const date = asDate(value);
  return date ? date.getTime() : 0;
}

export async function getDashboardOverview(db, data, report = null, firestore = {}) {
  const api = {
    collection: firestore.collection ?? collection,
    doc: firestore.doc ?? doc,
    getCountFromServer: firestore.getCountFromServer ?? getCountFromServer,
    getDoc: firestore.getDoc ?? getDoc,
    getDocs: firestore.getDocs ?? getDocs,
    limit: firestore.limit ?? limit,
    orderBy: firestore.orderBy ?? orderBy,
    query: firestore.query ?? query,
    where: firestore.where ?? where,
  };
  const ranges = normalizeDashboardRequest(data);
  const users = api.collection(db, "users");
  const reports = api.collection(db, "cardReports");
  const loadCustomerGrowth = async () => {
    const result = [];
    for (let offset = 0; offset < ranges.buckets.length; offset += 8) {
      const batch = await Promise.all(ranges.buckets.slice(offset, offset + 8).map(async (bucket) => ({
        label: bucket.label,
        startAt: bucket.start.toISOString(),
        endAt: bucket.end.toISOString(),
        count: await countCustomers(api, users, bucket),
      })));
      result.push(...batch);
    }
    return result;
  };
  const [customerGrowth, totalCustomers, previousNewCustomers, unresolvedNewReports, unresolvedReviewingReports, recentCustomersSnapshot, recentReportsSnapshot] = await Promise.all([
    loadCustomerGrowth(),
    api.getCountFromServer(users),
    countCustomers(api, users, ranges.previous),
    api.getCountFromServer(api.query(reports, api.where("status", "==", "new"))),
    api.getCountFromServer(api.query(reports, api.where("status", "==", "reviewing"))),
    api.getDocs(api.query(
      users,
      api.where("createdAt", ">=", ranges.current.start),
      api.where("createdAt", "<", ranges.current.end),
      api.orderBy("createdAt", "desc"),
      api.limit(5),
    )),
    api.getDocs(api.query(
      reports,
      api.where("submittedAt", ">=", ranges.current.start),
      api.where("submittedAt", "<", ranges.current.end),
      api.orderBy("submittedAt", "desc"),
      api.limit(5),
    )),
  ]);
  const newCustomers = customerGrowth.reduce((total, bucket) => total + bucket.count, 0);
  const recentCustomers = recentCustomersSnapshot.docs.map((snapshot) => ({
    id: snapshot.id,
    ...snapshot.data(),
  }));
  const recentReports = recentReportsSnapshot.docs.map((snapshot) => ({
    id: snapshot.id,
    ...snapshot.data(),
  }));
  const userIds = [
    ...recentCustomers.map((customer) => customer.id),
    ...(report?.orders?.recent ?? []).map((order) => order.uid),
    ...(report?.recentPayments ?? []).map((payment) => payment.uid),
    ...(report?.subscriptions?.recent ?? []).map((subscription) => subscription.uid),
    ...(report?.recentReviews ?? []).map((review) => review.uid),
    ...recentReports.map((cardReport) => cardReport.customerId),
  ];
  const profiles = await getCustomerProfiles(api, db, userIds);

  const activity = [
    ...recentCustomers.map((customer) => ({
      id: `customer-${customer.id}`,
      kind: "customer",
      title: "New customer registered",
      detail: customerName(customer),
      createdAt: formatDate(customer.createdAt),
      href: "customers",
    })),
    ...(report?.orders?.recent ?? []).map((order) => ({
      id: `order-${order.id}`,
      kind: "order",
      title: "New order",
      detail: `${customerName(profiles.get(order.uid))} · ${order.planName}`,
      status: order.status,
      amountPaise: order.amountPaise,
      createdAt: formatDate(order.createdAt),
      href: "orders",
    })),
    ...(report?.recentPayments ?? []).map((payment) => ({
      id: `payment-${payment.id}`,
      kind: "payment",
      title: "Verified payment received",
      detail: `${customerName(profiles.get(payment.uid))} · ${payment.planId}`,
      amountPaise: payment.amountPaise,
      createdAt: formatDate(payment.createdAt),
      href: "payments",
    })),
    ...(report?.subscriptions?.recent ?? []).map((subscription) => ({
      id: `subscription-${subscription.id}`,
      kind: "subscription",
      title: "Subscription started",
      detail: `${customerName(profiles.get(subscription.uid))} · ${subscription.planId}`,
      createdAt: formatDate(subscription.createdAt),
      href: "subscriptions",
    })),
    ...(report?.recentReviews ?? []).map((review) => ({
      id: `review-${review.id}`,
      kind: "review",
      title: "New customer review",
      detail: `${review.reviewerName} · ${review.rating}/5`,
      createdAt: formatDate(review.createdAt),
      href: "reviews",
    })),
    ...recentReports.map((cardReport) => ({
      id: `card-report-${cardReport.id}`,
      kind: "cardReport",
      title: "Card report received",
      detail: customerName(profiles.get(cardReport.customerId)),
      status: cardReport.status,
      createdAt: formatDate(cardReport.submittedAt),
      href: "games",
    })),
  ].sort((a, b) => activityDate(b.createdAt) - activityDate(a.createdAt)).slice(0, 10);

  const enrichedReport = report ? {
    ...report,
    orders: {
      ...report.orders,
      recent: (report.orders?.recent ?? []).map((order) => ({
        ...order,
        customerName: customerName(profiles.get(order.uid)),
      })),
    },
  } : null;

  return {
    generatedAt: report?.generatedAt,
    customers: {
      total: Number(totalCustomers.data().count ?? 0),
      new: newCustomers,
      previousNew: previousNewCustomers,
      growth: customerGrowth,
      recent: recentCustomers.map((customer) => ({
        id: customer.id,
        name: customerName(customer),
        createdAt: formatDate(customer.createdAt),
      })),
    },
    cardReports: {
      unresolved: Number(unresolvedNewReports.data().count ?? 0)
        + Number(unresolvedReviewingReports.data().count ?? 0),
    },
    report: enrichedReport,
    recentActivity: activity,
  };
}
