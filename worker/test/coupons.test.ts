import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createWorker } from "../src/index.ts";
import {
  FirebaseAdminAuthenticationError,
  FirebaseAdminForbiddenError,
  type FirebaseAdminIdentity,
} from "../src/auth/firebase-admin.ts";
import {
  FirebaseCustomerTokenError,
  type FirebaseCustomerIdentity,
} from "../src/auth/firebase-customer.ts";

const workerRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const migrationFiles = [
  "0001_baseline.sql",
  "0002_customer_entitlements.sql",
  "0003_server_managed_payment_recovery.sql",
  "0004_audited_payment_order_resolution.sql",
  "0005_processed_payment_refunds.sql",
  "0006_customer_reviews.sql",
  "0007_promo_coupons.sql",
  "0008_admin_management.sql",
  "0010_free_trial_settings.sql",
  "0013_archive_subscription_plans.sql",
  "0017_payment_order_plan_duration.sql",
  "0022_subscription_plan_max_players.sql",
  "0025_penalty_card_plan_access.sql",
  "0026_free_trial_penalty_card_access.sql",
  "0033_private_free_subscription_grants.sql",
];

function createSqliteD1() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of migrationFiles) {
    sqlite.exec(readFileSync(join(workerRoot, "migrations", file), "utf8"));
  }
  sqlite.exec(`
    CREATE TABLE customer_policy_consents (
      id TEXT PRIMARY KEY,
      uid TEXT NOT NULL,
      policy_digest TEXT NOT NULL
    );
    CREATE TABLE customer_policy_current (
      id INTEGER PRIMARY KEY,
      policy_digest TEXT NOT NULL,
      policy_versions_json TEXT NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );
    INSERT INTO customer_policy_consents (id, uid, policy_digest)
    VALUES ('test-consent', 'cust_coupon_1', '${"a".repeat(64)}');
    INSERT INTO customer_policy_current
      (id, policy_digest, policy_versions_json, updated_at_ms)
    VALUES (1, '${"a".repeat(64)}', '{"terms":0,"privacy":0,"community":0,"refund":0}', 1);
  `);

  const wrapPrepared = (sql: string, boundValues: (string | number | null)[] = []) => ({
    bind(...values: (string | number | null)[]) {
      return wrapPrepared(sql, values);
    },
    async all<T>() {
      const statement = sqlite.prepare(sql);
      return { results: statement.all(...boundValues) as T[] };
    },
    async first<T>() {
      const statement = sqlite.prepare(sql);
      return (statement.get(...boundValues) as T | undefined) ?? null;
    },
    async run() {
      const statement = sqlite.prepare(sql);
      const result = statement.run(...boundValues);
      return {
        success: true,
        meta: { changes: Number(result.changes) },
      };
    },
  });

  return {
    sqlite,
    prepare(query: string) {
      return wrapPrepared(query);
    },
    async batch(statements: ReturnType<typeof wrapPrepared>[]) {
      sqlite.exec("BEGIN");
      try {
        const results = [];
        for (const statement of statements) {
          results.push(await statement.run());
        }
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

test("admin coupon sync, customer coupon preview, discounted order creation, and order replacement", async () => {
  const db = createSqliteD1();
  const createdProviderOrders: Array<{ receipt: string; amount: number; currency: string }> = [];
  let nextOrderNum = 0;
  let nextUuid = 0;

  const nowMs = Date.UTC(2026, 10, 30, 12, 0, 0);
  const customer: FirebaseCustomerIdentity = { uid: "cust_coupon_1", email: "buyer@example.com" };
  const admin: FirebaseAdminIdentity = { uid: "admin_1", email: "admin@judo.test", role: "admin" };

  const worker = createWorker(
    async (request) => {
      const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
      if (token !== "customer-token") {
        throw new FirebaseCustomerTokenError();
      }
      return customer;
    },
    {
      now: () => nowMs,
      idGenerator: () => `uuid-${++nextUuid}`,
      authenticateAdmin: async (request) => {
        const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
        if (!token) {
          throw new FirebaseAdminAuthenticationError();
        }
        if (token !== "admin-token") {
          throw new FirebaseAdminForbiddenError();
        }
        return admin;
      },
      fetchImpl: async (input, options) => {
        const url = String(input);
        if (url === "https://api.razorpay.com/v1/orders" && options?.method === "POST") {
          const payload = JSON.parse(String(options.body)) as { receipt: string; amount: number; currency: string };
          createdProviderOrders.push(payload);
          nextOrderNum += 1;
          return Response.json({
            id: `order_coupon_${nextOrderNum}`,
            receipt: payload.receipt,
            amount: payload.amount,
            currency: payload.currency,
            status: "created",
          });
        }
        if (url.includes("/orders/") && url.includes("/payments")) {
          return Response.json({ count: 0, items: [] });
        }
        throw new Error(`Unexpected provider call: ${url}`);
      },
    },
  );

  const env = {
    DB: db,
    RAZORPAY_KEY_ID: "rzp_test_unit_key",
    RAZORPAY_KEY_SECRET: "unit-test-only-secret",
  };
  await db.prepare(`
    UPDATE subscription_plans
    SET name = 'Quarterly Plus', price_paise = 24900, duration_months = 6,
        description = 'Updated quarterly plan.', features_json = '["Updated feature"]',
        badge = 'NEW'
    WHERE id = 'quarterly'
  `).run();

  // Non-admin cannot sync coupons.
  const forbiddenSync = await worker.fetch(new Request("https://worker.test/v1/admin/coupons", {
    method: "PUT",
    headers: { authorization: "Bearer customer-token", "content-type": "application/json" },
    body: JSON.stringify({ coupons: [] }),
  }), env);
  assert.equal(forbiddenSync.status, 403);

  // Sync a 20% off coupon (JUDO20) for quarterly/yearly and an expired coupon.
  const syncResp = await worker.fetch(new Request("https://worker.test/v1/admin/coupons", {
    method: "PUT",
    headers: { authorization: "Bearer admin-token", "content-type": "application/json" },
    body: JSON.stringify({
      coupons: [
        {
          id: "coupon-judo20",
          code: "judo20",
          name: "20% Off Launch",
          discountType: "percentage",
          discountValue: 20,
          startsAtMs: nowMs - 60_000,
          expiresAtMs: nowMs + 86_400_000,
          enabled: true,
          eligiblePlanIds: ["quarterly", "yearly"],
          minimumPurchasePaise: 0,
          maximumTotalUses: 100,
          maximumUsesPerCustomer: 1,
        },
        {
          id: "coupon-old",
          code: "OLD50",
          name: "Expired Coupon",
          discountType: "percentage",
          discountValue: 50,
          startsAtMs: nowMs - 200_000,
          expiresAtMs: nowMs - 10_000,
          enabled: true,
          eligiblePlanIds: [],
          minimumPurchasePaise: 0,
          maximumTotalUses: null,
          maximumUsesPerCustomer: null,
        },
      ],
    }),
  }), env);
  assert.equal(syncResp.status, 200);

  // Preview uses the admin-managed price: 24900 - 20% = 19920.
  const previewQuarterly = await worker.fetch(new Request("https://worker.test/v1/customer/coupon-preview", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ planId: "quarterly", couponCode: " judo20 " }),
  }), env);
  assert.equal(previewQuarterly.status, 200);
  assert.deepEqual(await previewQuarterly.json(), {
    valid: true,
    code: "JUDO20",
    name: "20% Off Launch",
    discountType: "percentage",
    discountValue: 20,
    originalAmount: 24_900,
    discountAmount: 4_980,
    finalAmount: 19_920,
    currency: "INR",
  });

  // Ineligible plan and expired coupon return 400.
  const previewMonthly = await worker.fetch(new Request("https://worker.test/v1/customer/coupon-preview", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ planId: "monthly", couponCode: "JUDO20" }),
  }), env);
  assert.equal(previewMonthly.status, 400);

  const previewExpired = await worker.fetch(new Request("https://worker.test/v1/customer/coupon-preview", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ planId: "quarterly", couponCode: "OLD50" }),
  }), env);
  assert.equal(previewExpired.status, 400);

  // A new order uses the live price and snapshots its duration.
  const fullOrder = await worker.fetch(new Request("https://worker.test/v1/customer/payment-orders", {
    method: "POST",
    headers: {
      authorization: "Bearer customer-token",
      "content-type": "application/json",
      "idempotency-key": "11111111-1111-4111-8111-111111111111",
    },
    body: JSON.stringify({ planId: "quarterly" }),
  }), env);
  assert.equal(fullOrder.status, 200);
  const fullOrderBody = await fullOrder.json() as { orderId: string; amount: number };
  assert.equal(fullOrderBody.amount, 24_900);
  const savedFullOrder = await db.prepare(`
    SELECT plan_duration_months FROM payment_orders WHERE idempotency_key = ?
  `).bind("11111111-1111-4111-8111-111111111111").all<{ plan_duration_months: number }>();
  assert.equal(savedFullOrder.results[0]?.plan_duration_months, 6);

  await db.prepare(`
    UPDATE subscription_plans
    SET price_paise = 29900, duration_months = 12
    WHERE id = 'quarterly'
  `).run();
  const retriedFullOrder = await worker.fetch(new Request("https://worker.test/v1/customer/payment-orders", {
    method: "POST",
    headers: {
      authorization: "Bearer customer-token",
      "content-type": "application/json",
      "idempotency-key": "11111111-1111-4111-8111-111111111111",
    },
    body: JSON.stringify({ planId: "quarterly" }),
  }), env);
  assert.equal(retriedFullOrder.status, 200);
  const retriedFullOrderBody = await retriedFullOrder.json() as { orderId: string; amount: number };
  assert.equal(retriedFullOrderBody.orderId, fullOrderBody.orderId);
  assert.equal(retriedFullOrderBody.amount, 24_900);
  assert.equal(createdProviderOrders.length, 1);

  const discountedOrder = await worker.fetch(new Request("https://worker.test/v1/customer/payment-orders", {
    method: "POST",
    headers: {
      authorization: "Bearer customer-token",
      "content-type": "application/json",
      "idempotency-key": "22222222-2222-4222-8222-222222222222",
    },
    body: JSON.stringify({ planId: "quarterly", couponCode: "judo20" }),
  }), env);
  assert.equal(discountedOrder.status, 200);
  const discountedOrderBody = await discountedOrder.json() as { orderId: string; amount: number; currency: string };
  assert.equal(discountedOrderBody.amount, 23_920);
  assert.equal(discountedOrderBody.currency, "INR");
  assert.equal(createdProviderOrders[1]?.amount, 23_920);
  const savedDiscountedOrder = await db.prepare(`
    SELECT plan_duration_months FROM payment_orders WHERE idempotency_key = ?
  `).bind("22222222-2222-4222-8222-222222222222").all<{ plan_duration_months: number }>();
  assert.equal(savedDiscountedOrder.results[0]?.plan_duration_months, 12);

  // Delete coupon and verify preview now returns 404.
  const deleted = await worker.fetch(new Request("https://worker.test/v1/admin/coupons/coupon-judo20", {
    method: "DELETE",
    headers: { authorization: "Bearer admin-token" },
  }), env);
  assert.equal(deleted.status, 200);

  const afterDelete = await worker.fetch(new Request("https://worker.test/v1/customer/coupon-preview", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ planId: "quarterly", couponCode: "JUDO20" }),
  }), env);
  assert.equal(afterDelete.status, 404);

  db.sqlite.close();
});

test("private free access code grants selected paid plans without Razorpay and is idempotent", async () => {
  const db = createSqliteD1();
  const accessCode = "FREE-ACCESS-TEST-CODE-0123456789AB";
  let nextUuid = 0;
  const nowMs = Date.UTC(2026, 10, 30, 12, 0, 0);
  const worker = createWorker(
    async (request) => {
      if (request.headers.get("authorization") !== "Bearer customer-token") {
        throw new FirebaseCustomerTokenError();
      }
      return { uid: "cust_coupon_1", email: "buyer@example.com" };
    },
    {
      now: () => nowMs,
      idGenerator: () => `free-grant-${++nextUuid}`,
      fetchImpl: async () => {
        throw new Error("Free access must not contact Razorpay.");
      },
    },
  );
  const env = {
    DB: db,
    FREE_SUBSCRIPTION_ACCESS_CODE: accessCode,
  };
  const preview = await worker.fetch(new Request("https://worker.test/v1/customer/coupon-preview", {
    method: "POST",
    headers: {
      authorization: "Bearer customer-token",
      "content-type": "application/json",
    },
    body: JSON.stringify({ planId: "yearly", couponCode: accessCode.toLowerCase() }),
  }), env);
  assert.equal(preview.status, 200);
  const previewBody = await preview.json() as { freeAccess: boolean; finalAmount: number; planId?: string };
  assert.equal(previewBody.freeAccess, true);
  assert.equal(previewBody.finalAmount, 0);

  const idempotencyKey = "33333333-3333-4333-8333-333333333333";
  const request = () => worker.fetch(new Request("https://worker.test/v1/customer/payment-orders", {
    method: "POST",
    headers: {
      authorization: "Bearer customer-token",
      "content-type": "application/json",
      "idempotency-key": idempotencyKey,
    },
    body: JSON.stringify({ planId: "yearly", couponCode: accessCode }),
  }), env);
  const first = await request();
  assert.equal(first.status, 200);
  const firstGrant = await first.json() as {
    freeAccess: boolean;
    planId: string;
    startsAt: number;
    expiresAt: number;
  };
  assert.deepEqual(firstGrant, {
    freeAccess: true,
    planId: "yearly",
    startsAt: nowMs,
    expiresAt: Date.UTC(2027, 10, 30, 12, 0, 0),
  });

  const duplicate = await request();
  assert.equal(duplicate.status, 200);
  assert.deepEqual(await duplicate.json(), firstGrant);
  const newRedemption = await worker.fetch(new Request("https://worker.test/v1/customer/payment-orders", {
    method: "POST",
    headers: {
      authorization: "Bearer customer-token",
      "content-type": "application/json",
      "idempotency-key": "44444444-4444-4444-8444-444444444444",
    },
    body: JSON.stringify({ planId: "quarterly", couponCode: accessCode }),
  }), env);
  assert.equal(newRedemption.status, 200);
  const queuedGrant = await newRedemption.json() as { startsAt: number; expiresAt: number };
  assert.equal(queuedGrant.startsAt, firstGrant.expiresAt);
  assert.equal(queuedGrant.expiresAt, Date.UTC(2028, 1, 29, 12, 0, 0));
  const grants = await db.prepare(
    "SELECT uid, plan_id FROM customer_free_subscription_grants ORDER BY plan_id",
  ).bind().all<{ uid: string; plan_id: string }>();
  assert.deepEqual(grants.results.map((grant) => ({ ...grant })), [
    { uid: "cust_coupon_1", plan_id: "quarterly" },
    { uid: "cust_coupon_1", plan_id: "yearly" },
  ]);
  const entitlementCount = await db.prepare(
    "SELECT COUNT(*) AS count FROM customer_entitlements WHERE source = 'private_free_code'",
  ).bind().all<{ count: number }>();
  assert.equal(entitlementCount.results[0]?.count, 2);
  const paymentOrderCount = await db.prepare(
    "SELECT COUNT(*) AS count FROM payment_orders",
  ).bind().all<{ count: number }>();
  assert.equal(paymentOrderCount.results[0]?.count, 0);
  db.sqlite.close();
});
