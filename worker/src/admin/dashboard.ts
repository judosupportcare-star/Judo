const maxDashboardRangeMs = 366 * 24 * 60 * 60 * 1_000;
const maxTimezoneOffsetMinutes = 14 * 60;

interface DashboardQuery {
  bind(...values: (string | number)[]): {
    all<T>(): Promise<{ results: T[] }>;
  };
}

export interface AdminDashboardDatabase {
  prepare(query: string): DashboardQuery;
}

interface DashboardRange {
  startAt: string;
  endAt: string;
}

interface DashboardRequest {
  current: DashboardRange;
  previous: DashboardRange;
  timezoneModifier: string;
}

interface CountRow {
  status: string;
  count: number;
}

interface AmountRow {
  amount_paise: number | null;
  count: number;
}

interface RevenueDayRow {
  date: string;
  amount_paise: number;
  count: number;
}

interface EntitlementPlanRow {
  plan_id: string;
  plan_name: string | null;
  active_count: number;
  expired_count: number;
}

interface DashboardOrderRow {
  id: string;
  uid: string;
  plan_id: string;
  plan_name: string | null;
  amount_paise: number;
  payment_status: string;
  created_at: string;
}

interface DashboardActivityRow {
  id: string;
  uid: string;
  plan_id: string;
  amount_paise?: number;
  created_at: string;
  name?: string;
  rating?: number;
}

function isValidIsoDate(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) {
    return false;
  }
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 19) === value.slice(0, 19);
}

function readRange(url: URL, prefix = ""): DashboardRange | null {
  const startAt = url.searchParams.get(prefix ? `${prefix}StartAt` : "startAt");
  const endAt = url.searchParams.get(prefix ? `${prefix}EndAt` : "endAt");
  if (!isValidIsoDate(startAt) || !isValidIsoDate(endAt)) return null;
  const startMs = Date.parse(startAt);
  const endMs = Date.parse(endAt);
  if (endMs <= startMs || endMs - startMs > maxDashboardRangeMs) return null;
  return { startAt, endAt };
}

function readDashboardRequest(url: URL): DashboardRequest | null {
  const current = readRange(url);
  const previous = readRange(url, "previous");
  const timezoneOffsetMinutes = Number(url.searchParams.get("timezoneOffsetMinutes"));
  if (!current
    || !previous
    || !Number.isInteger(timezoneOffsetMinutes)
    || Math.abs(timezoneOffsetMinutes) > maxTimezoneOffsetMinutes) {
    return null;
  }
  return {
    current,
    previous,
    timezoneModifier: `${timezoneOffsetMinutes <= 0 ? "+" : "-"}${Math.abs(timezoneOffsetMinutes)} minutes`,
  };
}

function sqlTimestamp(value: string, roundUp = false): string {
  const date = new Date(value);
  if (roundUp && date.getMilliseconds() > 0) {
    date.setMilliseconds(0);
    date.setSeconds(date.getSeconds() + 1);
  }
  return date.toISOString().slice(0, 19).replace("T", " ");
}

function rangeBindings(range: DashboardRange): [string, string] {
  return [sqlTimestamp(range.startAt), sqlTimestamp(range.endAt, true)];
}

function validAmount(value: unknown): number {
  const amount = Number(value ?? 0);
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new Error("Dashboard payment data contains an invalid amount.");
  }
  return amount;
}

function validCount(value: unknown): number {
  const count = Number(value ?? 0);
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new Error("Dashboard data contains an invalid count.");
  }
  return count;
}

async function first<T>(database: AdminDashboardDatabase, query: string, values: (string | number)[]): Promise<T | null> {
  const result = await database.prepare(query).bind(...values).all<T>();
  return result.results[0] ?? null;
}

async function readRangeOrders(database: AdminDashboardDatabase, range: DashboardRange) {
  const [counts, recentOrders] = await Promise.all([
    database.prepare(`
      SELECT payment_status AS status, COUNT(*) AS count
      FROM payment_orders
      WHERE datetime(created_at) >= datetime(?) AND datetime(created_at) < datetime(?)
      GROUP BY payment_status
    `).bind(...rangeBindings(range)).all<CountRow>(),
    database.prepare(`
      SELECT payment_orders.id, payment_orders.uid, payment_orders.plan_id,
             subscription_plans.name AS plan_name, payment_orders.amount_paise,
             payment_orders.payment_status, payment_orders.created_at
      FROM payment_orders
      LEFT JOIN subscription_plans ON subscription_plans.id = payment_orders.plan_id
      WHERE datetime(payment_orders.created_at) >= datetime(?)
        AND datetime(payment_orders.created_at) < datetime(?)
      ORDER BY payment_orders.created_at DESC, payment_orders.id DESC
      LIMIT 10
    `).bind(...rangeBindings(range)).all<DashboardOrderRow>(),
  ]);
  const statusCounts = new Map(counts.results.map((row) => [row.status, validCount(row.count)]));
  const total = [...statusCounts.values()].reduce((sum, count) => sum + count, 0);
  const pending = ["created", "payment_pending", "uncertain"]
    .reduce((sum, status) => sum + (statusCounts.get(status) ?? 0), 0);
  const confirmed = statusCounts.get("verified") ?? 0;
  const failed = statusCounts.get("failed") ?? 0;
  const refunded = statusCounts.get("refunded") ?? 0;

  return {
    summary: {
      total,
      pending,
      confirmed,
      failed,
      refunded,
      other: Math.max(0, total - pending - confirmed - failed - refunded),
    },
    recent: recentOrders.results.map((row) => ({
      id: row.id,
      uid: row.uid,
      planId: row.plan_id,
      planName: row.plan_name || row.plan_id,
      amountPaise: validAmount(row.amount_paise),
      status: row.payment_status,
      createdAt: row.created_at,
    })),
  };
}

async function readRangeRevenue(
  database: AdminDashboardDatabase,
  range: DashboardRange,
  timezoneModifier: string,
) {
  const [captured, refunds, capturedByDate, refundsByDate] = await Promise.all([
    first<AmountRow>(database, `
      SELECT COALESCE(SUM(amount_paise), 0) AS amount_paise, COUNT(*) AS count
      FROM payment_records
      WHERE status = 'captured'
        AND datetime(verified_at) >= datetime(?) AND datetime(verified_at) < datetime(?)
    `, rangeBindings(range)),
    first<AmountRow>(database, `
      SELECT COALESCE(SUM(amount_paise), 0) AS amount_paise, COUNT(*) AS count
      FROM payment_refunds
      WHERE datetime(processed_at) >= datetime(?) AND datetime(processed_at) < datetime(?)
    `, rangeBindings(range)),
    database.prepare(`
      SELECT date(verified_at, ?) AS date, SUM(amount_paise) AS amount_paise, COUNT(*) AS count
      FROM payment_records
      WHERE status = 'captured'
        AND datetime(verified_at) >= datetime(?) AND datetime(verified_at) < datetime(?)
      GROUP BY date(verified_at, ?)
      ORDER BY date
    `).bind(timezoneModifier, ...rangeBindings(range), timezoneModifier).all<RevenueDayRow>(),
    database.prepare(`
      SELECT date(processed_at, ?) AS date, SUM(amount_paise) AS amount_paise, COUNT(*) AS count
      FROM payment_refunds
      WHERE datetime(processed_at) >= datetime(?) AND datetime(processed_at) < datetime(?)
      GROUP BY date(processed_at, ?)
      ORDER BY date
    `).bind(timezoneModifier, ...rangeBindings(range), timezoneModifier).all<RevenueDayRow>(),
  ]);
  const days = new Map<string, { grossPaise: number; refundsPaise: number; paymentCount: number }>();
  for (const row of capturedByDate.results) {
    days.set(row.date, {
      grossPaise: validAmount(row.amount_paise),
      refundsPaise: 0,
      paymentCount: validCount(row.count),
    });
  }
  for (const row of refundsByDate.results) {
    const current = days.get(row.date) ?? { grossPaise: 0, refundsPaise: 0, paymentCount: 0 };
    current.refundsPaise = validAmount(row.amount_paise);
    days.set(row.date, current);
  }
  const grossPaise = validAmount(captured?.amount_paise);
  const refundsPaise = validAmount(refunds?.amount_paise);
  return {
    summary: {
      grossPaise,
      refundsPaise,
      netRevenuePaise: grossPaise - refundsPaise,
      paymentCount: validCount(captured?.count),
      refundCount: validCount(refunds?.count),
    },
    byDate: [...days.entries()].map(([date, value]) => ({
      date,
      ...value,
      netRevenuePaise: value.grossPaise - value.refundsPaise,
    })),
  };
}

async function readSubscriptions(database: AdminDashboardDatabase, nowMs: number, range: DashboardRange) {
  const [plans, expiring, recent] = await Promise.all([
    database.prepare(`
      SELECT customer_entitlements.plan_id,
        COALESCE(
          subscription_plans.name,
          CASE WHEN customer_entitlements.plan_id = 'lifetime' THEN 'Lifetime' ELSE customer_entitlements.plan_id END
        ) AS plan_name,
        SUM(CASE WHEN customer_entitlements.status = 'active' AND starts_at_ms <= ? AND (expires_at_ms IS NULL OR expires_at_ms > ?) THEN 1 ELSE 0 END) AS active_count,
        SUM(CASE WHEN customer_entitlements.status = 'active' AND starts_at_ms <= ? AND expires_at_ms IS NOT NULL AND expires_at_ms <= ? THEN 1 ELSE 0 END) AS expired_count
      FROM customer_entitlements
      LEFT JOIN subscription_plans ON subscription_plans.id = customer_entitlements.plan_id
      GROUP BY customer_entitlements.plan_id
      ORDER BY customer_entitlements.plan_id
    `).bind(nowMs, nowMs, nowMs, nowMs).all<EntitlementPlanRow>(),
    database.prepare(`
      SELECT uid, plan_id, expires_at_ms
      FROM customer_entitlements
      WHERE status = 'active' AND starts_at_ms <= ? AND expires_at_ms IS NOT NULL AND expires_at_ms > ? AND expires_at_ms <= ?
      ORDER BY expires_at_ms ASC
      LIMIT 10
    `).bind(nowMs, nowMs, nowMs + 30 * 24 * 60 * 60 * 1_000).all<{
      uid: string;
      plan_id: string;
      expires_at_ms: number;
    }>(),
    database.prepare(`
      SELECT id, uid, plan_id, created_at
      FROM customer_entitlements
      WHERE datetime(created_at) >= datetime(?) AND datetime(created_at) < datetime(?)
      ORDER BY created_at DESC, id DESC
      LIMIT 5
    `).bind(...rangeBindings(range)).all<DashboardActivityRow>(),
  ]);
  const byPlan = plans.results.map((row) => ({
    planId: row.plan_id,
    planName: row.plan_name || row.plan_id,
    active: validCount(row.active_count),
    expired: validCount(row.expired_count),
  }));
  return {
    active: byPlan.reduce((sum, plan) => sum + plan.active, 0),
    expired: byPlan.reduce((sum, plan) => sum + plan.expired, 0),
    byPlan,
    expiringSoon: expiring.results.map((row) => ({
      uid: row.uid,
      planId: row.plan_id,
      expiresAt: row.expires_at_ms,
    })),
    recent: recent.results.map((row) => ({
      id: row.id,
      uid: row.uid,
      planId: row.plan_id,
      createdAt: row.created_at,
    })),
  };
}

async function readRecentPayments(database: AdminDashboardDatabase, range: DashboardRange) {
  const [payments, reviews] = await Promise.all([
    database.prepare(`
      SELECT id, uid, plan_id, amount_paise, verified_at AS created_at
      FROM payment_records
      WHERE status = 'captured'
        AND datetime(verified_at) >= datetime(?) AND datetime(verified_at) < datetime(?)
      ORDER BY verified_at DESC, id DESC
      LIMIT 5
    `).bind(...rangeBindings(range)).all<DashboardActivityRow>(),
    database.prepare(`
      SELECT id, uid, reviewer_name AS name, rating, created_at
      FROM customer_reviews
      WHERE datetime(created_at) >= datetime(?) AND datetime(created_at) < datetime(?)
      ORDER BY created_at DESC, id DESC
      LIMIT 5
    `).bind(...rangeBindings(range)).all<DashboardActivityRow>(),
  ]);
  return {
    payments: payments.results.map((row) => ({
      id: row.id,
      uid: row.uid,
      planId: row.plan_id,
      amountPaise: validAmount(row.amount_paise),
      createdAt: row.created_at,
    })),
    reviews: reviews.results.map((row) => ({
      id: row.id,
      uid: row.uid,
      reviewerName: row.name || "Customer",
      rating: validCount(row.rating),
      createdAt: row.created_at,
    })),
  };
}

export async function readAdminDashboard(
  database: AdminDashboardDatabase,
  url: URL,
  now = new Date(),
) {
  const request = readDashboardRequest(url);
  if (!request) return null;

  const [revenue, previousRevenue, orders, previousOrders, subscriptions, recent] = await Promise.all([
    readRangeRevenue(database, request.current, request.timezoneModifier),
    readRangeRevenue(database, request.previous, request.timezoneModifier),
    readRangeOrders(database, request.current),
    readRangeOrders(database, request.previous),
    readSubscriptions(database, now.getTime(), request.current),
    readRecentPayments(database, request.current),
  ]);

  return {
    generatedAt: now.toISOString(),
    revenue: {
      current: revenue.summary,
      previous: previousRevenue.summary,
      byDate: revenue.byDate,
    },
    orders: {
      current: orders.summary,
      previous: previousOrders.summary,
      recent: orders.recent,
    },
    subscriptions,
    recentPayments: recent.payments,
    recentReviews: recent.reviews,
  };
}
