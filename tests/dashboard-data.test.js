import assert from "node:assert/strict";
import test from "node:test";
import { getDashboardFilters } from "../src/admin/dashboard-date-range.js";
import { getDashboardOverview } from "../src/admin/dashboard-data.js";

function createFakeFirestoreApi(collections) {
  const normalize = (value) => value instanceof Date ? value.getTime() : value;
  const applyQuery = (queryRef) => {
    let rows = [...(collections[queryRef.name] ?? [])];
    for (const filter of queryRef.filters) {
      rows = rows.filter((entry) => {
        const value = normalize(entry.data[filter.field]);
        const target = normalize(filter.value);
        if (filter.op === "==") return value === target;
        if (filter.op === ">=") return value >= target;
        if (filter.op === "<") return value < target;
        return false;
      });
    }
    for (const order of queryRef.orders) {
      rows.sort((a, b) => {
        const left = normalize(a.data[order.field]) ?? 0;
        const right = normalize(b.data[order.field]) ?? 0;
        return order.direction === "desc" ? right - left : left - right;
      });
    }
    return typeof queryRef.limitCount === "number" ? rows.slice(0, queryRef.limitCount) : rows;
  };
  const snapshot = (rows) => ({
    docs: rows.map((row) => ({ id: row.id, data: () => row.data })),
  });

  return {
    collection: (_db, name) => ({ name, filters: [], orders: [], limitCount: null }),
    doc: (_db, name, id) => ({ name, id }),
    where: (field, op, value) => ({ kind: "where", field, op, value }),
    orderBy: (field, direction = "asc") => ({ kind: "orderBy", field, direction }),
    limit: (count) => ({ kind: "limit", count }),
    query: (base, ...constraints) => {
      const next = { ...base, filters: [...base.filters], orders: [...base.orders] };
      for (const constraint of constraints) {
        if (constraint.kind === "where") next.filters.push(constraint);
        if (constraint.kind === "orderBy") next.orders.push(constraint);
        if (constraint.kind === "limit") next.limitCount = constraint.count;
      }
      return next;
    },
    getCountFromServer: async (queryRef) => ({
      data: () => ({ count: applyQuery(queryRef).length }),
    }),
    getDocs: async (queryRef) => snapshot(applyQuery(queryRef)),
    getDoc: async (ref) => {
      const row = (collections[ref.name] ?? []).find((entry) => entry.id === ref.id);
      return { exists: () => Boolean(row), data: () => row?.data };
    },
  };
}

test("dashboard uses actual Firestore customer/report records and verified Worker metrics", async () => {
  const now = new Date("2026-04-15T12:00:00.000Z");
  const filters = getDashboardFilters("today", "", "", now);
  const collections = {
    users: [
      { id: "u1", data: { firstName: "Asha", lastName: "Rao", createdAt: new Date("2026-04-15T08:00:00.000Z") } },
      { id: "u2", data: { name: "Vikram", createdAt: new Date("2026-04-14T08:00:00.000Z") } },
    ],
    cardReports: [
      { id: "report-1", data: { customerId: "u1", status: "new", submittedAt: new Date("2026-04-15T09:00:00.000Z") } },
      { id: "report-2", data: { customerId: "u2", status: "reviewing", submittedAt: new Date("2026-04-14T09:00:00.000Z") } },
      { id: "report-3", data: { customerId: "u2", status: "resolved", submittedAt: new Date("2026-04-13T09:00:00.000Z") } },
    ],
  };
  const report = {
    generatedAt: "2026-04-15T12:00:00.000Z",
    revenue: {
      current: { grossPaise: 8900, refundsPaise: 0, netRevenuePaise: 8900, paymentCount: 1, refundCount: 0 },
      previous: { grossPaise: 5000, refundsPaise: 0, netRevenuePaise: 5000, paymentCount: 1, refundCount: 0 },
      byDate: [{ date: "2026-04-15", grossPaise: 8900, refundsPaise: 0, netRevenuePaise: 8900, paymentCount: 1 }],
    },
    orders: {
      current: { total: 2, pending: 1, confirmed: 1, failed: 0, refunded: 0, other: 0 },
      previous: { total: 1, pending: 0, confirmed: 0, failed: 1, refunded: 0, other: 0 },
      recent: [{ id: "order-1", uid: "u1", planName: "Monthly", amountPaise: 8900, status: "verified", createdAt: "2026-04-15 10:00:00" }],
    },
    subscriptions: {
      active: 1,
      expired: 1,
      byPlan: [{ planId: "monthly", active: 1, expired: 1 }],
      expiringSoon: [{ uid: "u1", planId: "monthly", expiresAt: Date.parse("2026-04-20T00:00:00.000Z") }],
      recent: [{ id: "entitlement-1", uid: "u1", planId: "monthly", createdAt: "2026-04-15 09:30:00" }],
    },
    recentPayments: [{ id: "payment-1", uid: "u1", planId: "monthly", amountPaise: 8900, createdAt: "2026-04-15 10:00:00" }],
    recentReviews: [{ id: "review-1", uid: "u1", reviewerName: "Asha", rating: 5, createdAt: "2026-04-15 11:00:00" }],
  };

  const result = await getDashboardOverview({}, filters, report, createFakeFirestoreApi(collections));

  assert.equal(result.generatedAt, report.generatedAt);
  assert.equal(result.customers.total, 2);
  assert.equal(result.customers.new, 1);
  assert.equal(result.customers.previousNew, 1);
  assert.equal(result.customers.growth[0].count, 1);
  assert.equal(result.cardReports.unresolved, 2);
  assert.equal(result.report.revenue.current.netRevenuePaise, 8900);
  assert.equal(result.report.orders.current.pending, 1);
  assert.equal(result.report.subscriptions.active, 1);
  assert.equal(result.recentActivity[0].title, "New customer review");
  assert.equal(result.recentActivity.some((activity) => activity.title === "Verified payment received"), true);
  assert.equal(result.recentActivity.find((activity) => activity.kind === "order").detail, "Asha Rao · Monthly");
});

test("dashboard date filters return the selected range and equivalent previous range", () => {
  const now = new Date("2026-04-15T12:00:00.000Z");
  const filters = getDashboardFilters("yesterday", "", "", now);
  assert.equal(new Date(filters.startAt).getDate(), 14);
  assert.equal(new Date(filters.endAt).getDate(), 15);
  assert.equal(new Date(filters.previousStartAt).getDate(), 13);
  assert.equal(filters.previousEndAt, filters.startAt);
  assert.equal(filters.buckets.length, 1);

  assert.equal(getDashboardFilters("last7", "", "", now).buckets.length, 7);
  const lastMonth = getDashboardFilters("lastMonth", "", "", now, "monthly");
  assert.equal(new Date(lastMonth.startAt).getMonth(), 2);
  assert.equal(new Date(lastMonth.endAt).getMonth(), 3);
  assert.equal(getDashboardFilters("thisYear", "", "", now, "yearly").buckets.length, 1);
  assert.throws(
    () => getDashboardFilters("custom", "2024-01-01", "2025-01-02", now),
    /limited to 366 days/,
  );
});
