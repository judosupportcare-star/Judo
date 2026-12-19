const defaultPageLimit = 20;
const maxPageLimit = 50;
const maxPageOffset = 10_000;
const maxTextLength = 128;
const filterTextPattern = /^[A-Za-z0-9_-]{1,128}$/;
const statusPattern = /^[a-z][a-z0-9_-]{0,31}$/;

interface BoundQuery {
  bind(...values: (number | string)[]): {
    all<T>(): Promise<{ results: T[] }>;
  };
}

export interface AdminPaymentsDatabase {
  prepare(query: string): BoundQuery;
}

interface PaymentOrderRow {
  id: string;
  uid: string;
  plan_id: string;
  razorpay_order_id: string | null;
  amount_paise: number;
  currency: string;
  status: string;
  payment_status?: string;
  created_at: string;
  updated_at: string;
}

interface PaymentRecordRow {
  id: string;
  razorpay_payment_id: string;
  razorpay_order_id: string;
  uid: string;
  plan_id: string;
  amount_paise: number;
  currency: string;
  status: string;
  verified_at: string;
}

export interface AdminPaymentOrder {
  id: string;
  uid: string;
  planId: string;
  razorpayOrderId: string | null;
  amountPaise: number;
  currency: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminPaymentRecord {
  id: string;
  razorpayPaymentId: string;
  razorpayOrderId: string;
  uid: string;
  planId: string;
  amountPaise: number;
  currency: string;
  status: string;
  verifiedAt: string;
}

export interface AdminPaymentsPage {
  paymentOrders: {
    records: AdminPaymentOrder[];
    limit: number;
    offset: number;
    hasMore: boolean;
  };
  paymentRecords: {
    records: AdminPaymentRecord[];
    limit: number;
    offset: number;
    hasMore: boolean;
  };
}

interface PageQuery {
  limit: number;
  orderOffset: number;
  recordOffset: number;
  uid: string | null;
  planId: string | null;
  orderStatus: string | null;
  recordStatus: string | null;
}

function readBoundedInteger(
  value: string | null,
  fallback: number,
  minimum: number,
  maximum: number,
): number | null {
  if (value === null) {
    return fallback;
  }
  if (!/^\d+$/.test(value)) {
    return null;
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    return null;
  }
  return parsed;
}

function readOptionalFilter(
  value: string | null,
  pattern: RegExp,
): string | null | undefined {
  if (value === null) {
    return null;
  }
  if (!pattern.test(value)) {
    return undefined;
  }
  return value;
}

function readPageQuery(url: URL): PageQuery | null {
  const limit = readBoundedInteger(
    url.searchParams.get("limit"),
    defaultPageLimit,
    1,
    maxPageLimit,
  );
  const orderOffset = readBoundedInteger(
    url.searchParams.get("orderOffset"),
    0,
    0,
    maxPageOffset,
  );
  const recordOffset = readBoundedInteger(
    url.searchParams.get("recordOffset"),
    0,
    0,
    maxPageOffset,
  );
  const uid = readOptionalFilter(url.searchParams.get("uid"), filterTextPattern);
  const planId = readOptionalFilter(url.searchParams.get("planId"), filterTextPattern);
  const orderStatus = readOptionalFilter(url.searchParams.get("orderStatus"), statusPattern);
  const recordStatus = readOptionalFilter(url.searchParams.get("recordStatus"), statusPattern);
  if (
    limit === null
    || orderOffset === null
    || recordOffset === null
    || uid === undefined
    || planId === undefined
    || orderStatus === undefined
    || recordStatus === undefined
  ) {
    return null;
  }
  return { limit, orderOffset, recordOffset, uid, planId, orderStatus, recordStatus };
}

function selectPage(
  table: "payment_orders" | "payment_records",
  columns: string,
  orderColumn: "created_at" | "verified_at",
  filters: Array<[string, string]>,
  limit: number,
  offset: number,
): { query: string; values: (number | string)[] } {
  const clauses = filters.map(([column]) => `${column} = ?`);
  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  return {
    query: `
      SELECT ${columns}
      FROM ${table}
      ${where}
      ORDER BY ${orderColumn} DESC, id DESC
      LIMIT ? OFFSET ?
    `.replace(/\s+/g, " ").trim(),
    values: [...filters.map(([, value]) => value), limit, offset],
  };
}

function requireText(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.length > maxTextLength) {
    throw new Error("Payment row contains an unexpected field.");
  }
  return value;
}

function optionalText(value: unknown): string | null {
  if (value === null) {
    return null;
  }
  return requireText(value);
}

function requireAmount(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error("Payment row contains an unexpected amount.");
  }
  return value;
}

function toPaymentOrder(row: PaymentOrderRow): AdminPaymentOrder {
  return {
    id: requireText(row.id),
    uid: requireText(row.uid),
    planId: requireText(row.plan_id),
    razorpayOrderId: optionalText(row.razorpay_order_id),
    amountPaise: requireAmount(row.amount_paise),
    currency: requireText(row.currency),
    status: requireText(row.payment_status ?? row.status),
    createdAt: requireText(row.created_at),
    updatedAt: requireText(row.updated_at),
  };
}

function toPaymentRecord(row: PaymentRecordRow): AdminPaymentRecord {
  return {
    id: requireText(row.id),
    razorpayPaymentId: requireText(row.razorpay_payment_id),
    razorpayOrderId: requireText(row.razorpay_order_id),
    uid: requireText(row.uid),
    planId: requireText(row.plan_id),
    amountPaise: requireAmount(row.amount_paise),
    currency: requireText(row.currency),
    status: requireText(row.status),
    verifiedAt: requireText(row.verified_at),
  };
}

async function readPage<T>(
  database: AdminPaymentsDatabase,
  query: string,
  values: (number | string)[],
): Promise<T[]> {
  const result = await database.prepare(query).bind(...values).all<T>();
  return result.results;
}

export async function readAdminPayments(
  database: AdminPaymentsDatabase,
  url: URL,
): Promise<AdminPaymentsPage | null> {
  const page = readPageQuery(url);
  if (!page) {
    return null;
  }

  const sharedFilters: Array<[string, string]> = [];
  if (page.uid) {
    sharedFilters.push(["uid", page.uid]);
  }
  if (page.planId) {
    sharedFilters.push(["plan_id", page.planId]);
  }

  const orderQuery = selectPage(
    "payment_orders",
    "id, uid, plan_id, razorpay_order_id, amount_paise, currency, status, payment_status, created_at, updated_at",
    "created_at",
    page.orderStatus ? [...sharedFilters, ["payment_status", page.orderStatus]] : sharedFilters,
    page.limit + 1,
    page.orderOffset,
  );
  const recordFilters: Array<[string, string]> = page.recordStatus
    ? [...sharedFilters, ["status", page.recordStatus]]
    : sharedFilters;
  const recordQuery = selectPage(
    "payment_records",
    "id, razorpay_payment_id, razorpay_order_id, uid, plan_id, amount_paise, currency, status, verified_at",
    "verified_at",
    recordFilters,
    page.limit + 1,
    page.recordOffset,
  );

  const [orders, records] = await Promise.all([
    readPage<PaymentOrderRow>(database, orderQuery.query, orderQuery.values),
    readPage<PaymentRecordRow>(database, recordQuery.query, recordQuery.values),
  ]);

  return {
    paymentOrders: {
      records: orders.slice(0, page.limit).map(toPaymentOrder),
      limit: page.limit,
      offset: page.orderOffset,
      hasMore: orders.length > page.limit,
    },
    paymentRecords: {
      records: records.slice(0, page.limit).map(toPaymentRecord),
      limit: page.limit,
      offset: page.recordOffset,
      hasMore: records.length > page.limit,
    },
  };
}
