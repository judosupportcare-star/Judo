import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { readAdminDashboard, type AdminDashboardDatabase } from "../src/admin/dashboard.ts";
import { createWorker } from "../src/index.ts";
import {
  FirebaseAdminAuthenticationError,
  type FirebaseAdminIdentity,
} from "../src/auth/firebase-admin.ts";

class DashboardSqliteDatabase implements AdminDashboardDatabase {
  private readonly sqlite = new DatabaseSync(":memory:");

  constructor() {
    const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
    for (const migration of [
      "0001_baseline.sql",
      "0002_customer_entitlements.sql",
      "0003_server_managed_payment_recovery.sql",
      "0005_processed_payment_refunds.sql",
      "0006_customer_reviews.sql",
      "0008_admin_management.sql",
    ]) {
      this.sqlite.exec(readFileSync(join(root, "migrations", migration), "utf8"));
    }
  }

  prepare(query: string) {
    return {
      bind: (...values: (string | number)[]) => ({
        all: async <T>() => ({ results: this.sqlite.prepare(query).all(...values) as T[] }),
      }),
    };
  }

  exec(query: string, ...values: (string | number)[]) {
    this.sqlite.prepare(query).run(...values);
  }

  close() {
    this.sqlite.close();
  }
}

function dashboardUrl() {
  const url = new URL("https://judo.invalid/v1/admin/dashboard");
  url.searchParams.set("startAt", "2026-04-15T00:00:00.000Z");
  url.searchParams.set("endAt", "2026-04-16T00:00:00.000Z");
  url.searchParams.set("previousStartAt", "2026-04-14T00:00:00.000Z");
  url.searchParams.set("previousEndAt", "2026-04-15T00:00:00.000Z");
  url.searchParams.set("timezoneOffsetMinutes", "0");
  return url;
}

test("dashboard report uses captured payments, processed refunds, real order states and entitlements", async () => {
  const database = new DashboardSqliteDatabase();
  try {
    database.exec(`
      INSERT INTO payment_orders (id, idempotency_key, uid, plan_id, amount_paise, status, payment_status, created_at, updated_at)
      VALUES
        ('current-verified', 'key-current-verified', 'user-1', 'monthly', 8900, 'captured', 'verified', '2026-04-15 09:00:00', '2026-04-15 09:00:00'),
        ('current-pending', 'key-current-pending', 'user-2', 'quarterly', 19900, 'created', 'payment_pending', '2026-04-15 10:00:00', '2026-04-15 10:00:00'),
        ('previous-failed', 'key-previous-failed', 'user-3', 'yearly', 49900, 'failed', 'failed', '2026-04-14 08:00:00', '2026-04-14 08:00:00')
    `);
    database.exec(`
      INSERT INTO payment_records (id, razorpay_payment_id, razorpay_order_id, uid, plan_id, amount_paise, currency, status, verified_at)
      VALUES
        ('payment-1', 'pay-1', 'order-1', 'user-1', 'monthly', 8900, 'INR', 'captured', '2026-04-15 09:00:00'),
        ('payment-pending', 'pay-pending', 'order-pending', 'user-2', 'quarterly', 19900, 'INR', 'pending', '2026-04-15 10:00:00')
    `);
    database.exec(`
      INSERT INTO payment_refunds (razorpay_refund_id, razorpay_payment_id, razorpay_order_id, uid, plan_id, amount_paise, currency, processed_at)
      VALUES ('refund-1', 'pay-1', 'order-1', 'user-1', 'monthly', 1000, 'INR', '2026-04-15 11:00:00')
    `);
    database.exec(`
      INSERT INTO customer_entitlements (id, uid, plan_id, status, starts_at_ms, expires_at_ms, source)
      VALUES
        ('active-1', 'user-1', 'monthly', 'active', 1, 1800000000000, 'test'),
        ('expired-1', 'user-2', 'quarterly', 'active', 1, 1700000000000, 'test'),
        ('revoked-1', 'user-3', 'yearly', 'revoked', 1, 1800000000000, 'test')
    `);
    database.exec(`
      INSERT INTO customer_reviews (id, uid, customer_email, reviewer_name, rating, comment, created_at)
      VALUES ('review-1', 'user-1', 'user@example.invalid', 'Reviewer', 5, 'Great game', '2026-04-15 12:00:00')
    `);

    const result = await readAdminDashboard(database, dashboardUrl(), new Date("2026-04-15T12:30:00.000Z"));

    assert.ok(result);
    assert.deepEqual(result.revenue.current, {
      grossPaise: 8900,
      refundsPaise: 1000,
      netRevenuePaise: 7900,
      paymentCount: 1,
      refundCount: 1,
    });
    assert.equal(result.revenue.previous.paymentCount, 0);
    assert.equal(result.revenue.byDate[0].date, "2026-04-15");
    assert.deepEqual(result.orders.current, {
      total: 2,
      pending: 1,
      confirmed: 1,
      failed: 0,
      refunded: 0,
      other: 0,
    });
    assert.equal(result.orders.previous.failed, 1);
    assert.equal(result.orders.recent[0].planName, "Quarterly");
    assert.equal(result.orders.recent[1].planName, "Monthly");
    assert.equal(result.subscriptions.active, 1);
    assert.equal(result.subscriptions.expired, 1);
    assert.equal(result.subscriptions.expiringSoon.length, 0);
    assert.equal(result.recentPayments[0].uid, "user-1");
    assert.equal(result.recentReviews[0].rating, 5);
  } finally {
    database.close();
  }
});

test("dashboard report rejects invalid and oversized ranges", async () => {
  const database = new DashboardSqliteDatabase();
  try {
    const invalid = dashboardUrl();
    invalid.searchParams.set("startAt", "2026-04-16T00:00:00.000Z");
    assert.equal(await readAdminDashboard(database, invalid), null);

    const oversized = dashboardUrl();
    oversized.searchParams.set("startAt", "2025-01-01T00:00:00.000Z");
    assert.equal(await readAdminDashboard(database, oversized), null);
  } finally {
    database.close();
  }
});

test("dashboard report endpoint rejects unauthenticated requests", async () => {
  const worker = createWorker(async () => { throw new Error("Customer auth must not authorize admin dashboard reads."); }, {
    authenticateAdmin: async () => { throw new FirebaseAdminAuthenticationError(); },
  });
  const database = new DashboardSqliteDatabase();
  try {
    const response = await worker.fetch(new Request(dashboardUrl()), { DB: database });
    assert.equal(response.status, 401);
  } finally {
    database.close();
  }
});

test("dashboard report endpoint returns configuration state for an authenticated admin", async () => {
  const identity: FirebaseAdminIdentity = { uid: "admin-1", email: "admin@example.invalid", role: "admin" };
  const worker = createWorker(async () => { throw new Error("Customer auth must not authorize admin dashboard reads."); }, {
    authenticateAdmin: async () => identity,
    now: () => Date.parse("2026-04-15T12:30:00.000Z"),
  });
  const database = new DashboardSqliteDatabase();
  try {
    const response = await worker.fetch(new Request(dashboardUrl()), { DB: database });
    const body = await response.json() as { paymentGatewayConfigured: boolean };
    assert.equal(response.status, 200);
    assert.equal(body.paymentGatewayConfigured, false);
  } finally {
    database.close();
  }
});

test("customer account endpoint returns real account and subscription statuses to an authenticated admin", async () => {
  const identity: FirebaseAdminIdentity = { uid: "admin-1", email: "admin@example.invalid", role: "admin" };
  const worker = createWorker(async () => { throw new Error("Customer auth must not authorize admin customer reads."); }, {
    authenticateAdmin: async () => identity,
    now: () => Date.parse("2026-04-15T12:30:00.000Z"),
  });
  const database = new DashboardSqliteDatabase();
  try {
    database.exec(`
      INSERT INTO customer_account_status (uid, status, reason, operator_uid)
      VALUES ('suspended-1', 'suspended', 'test reason', 'admin-1')
    `);
    database.exec(`
      INSERT INTO customer_entitlements (id, uid, plan_id, status, starts_at_ms, expires_at_ms, source)
      VALUES
        ('active-1', 'suspended-1', 'quarterly', 'active', 1, 1800000000000, 'razorpay'),
        ('expired-1', 'customer,2', 'monthly', 'active', 1, 1700000000000, 'razorpay'),
        ('admin-grant-1', 'customer,2', 'yearly', 'active', 1, 1800000000000, 'admin_granted')
    `);
    const url = new URL("https://judo.invalid/v1/admin/customer-actions");
    url.searchParams.append("uid", "suspended-1");
    url.searchParams.append("uid", "customer,2");
    const response = await worker.fetch(new Request(url), { DB: database });
    const body = await response.json() as {
      suspendedCount: number;
      customers: Array<{
        uid: string;
        accountStatus: string;
        subscription: { status: string; planName?: string };
      }>;
    };

    assert.equal(response.status, 200);
    assert.equal(body.suspendedCount, 1);
    assert.deepEqual(
      body.customers.map(({ uid, accountStatus, subscription }) => ({ uid, accountStatus, subscription })),
      [
        {
          uid: "suspended-1",
          accountStatus: "suspended",
          subscription: {
            status: "active",
            planId: "quarterly",
            planName: "Quarterly",
            expiresAtMs: 1800000000000,
          },
        },
        {
          uid: "customer,2",
          accountStatus: "active",
          subscription: {
            status: "expired",
            planId: "monthly",
            planName: "Monthly",
            expiresAtMs: 1700000000000,
          },
        },
      ],
    );
    assert.ok(body.customers[0].accountStatusUpdatedAt);
    assert.equal(body.customers[1].accountStatusUpdatedAt, null);
  } finally {
    database.close();
  }
});

test("customer account endpoint rejects unauthenticated requests", async () => {
  const worker = createWorker(async () => { throw new Error("Customer auth must not authorize admin customer reads."); }, {
    authenticateAdmin: async () => { throw new FirebaseAdminAuthenticationError(); },
  });
  const database = new DashboardSqliteDatabase();
  try {
    const response = await worker.fetch(
      new Request("https://judo.invalid/v1/admin/customer-actions?uid=customer-1"),
      { DB: database },
    );
    assert.equal(response.status, 401);
  } finally {
    database.close();
  }
});
