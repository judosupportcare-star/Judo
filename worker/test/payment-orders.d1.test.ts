import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createWorker } from "../src/index.ts";

const execFileAsync = promisify(execFile);
const workerRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const wranglerScript = join(workerRoot, "node_modules", "wrangler", "bin", "wrangler.js");
const paymentOrderIdempotencyKey = "123e4567-e89b-42d3-a456-426614174000";
const localOrderId = "local-worker-payment-order";
const localProviderOrderId = "order_local_worker_payment";
const localPaymentId = "pay_local_worker_payment";
const localCustomerUid = "local-worker-customer";
const localWebhookSecret = "local-only-webhook-secret";

class SqliteD1Database {
  private readonly database = new DatabaseSync(":memory:");

  exec(statement: string): void {
    this.database.exec(statement);
  }

  prepare(query: string) {
    return {
      bind: (...values: (string | number | null)[]) => ({
        query,
        values,
        first: async <T>() => {
          const row = this.database.prepare(query).get(...values);
          return (row ? { ...row } : null) as T | null;
        },
        all: async <T>() => ({
          results: this.database.prepare(query).all(...values)
            .map((row) => ({ ...row })) as unknown as T[],
        }),
        run: async () => {
          const result = this.database.prepare(query).run(...values);
          return { success: true, meta: { changes: Number(result.changes) } };
        },
      }),
    };
  }

  async batch(statements: Array<{
    query: string;
    values: (string | number | null)[];
  }>) {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const results = statements.map(({ query, values }) => {
        const result = this.database.prepare(query).run(...values);
        return { success: true, meta: { changes: Number(result.changes) } };
      });
      this.database.exec("COMMIT");
      return results;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  close(): void {
    this.database.close();
  }
}

function makeSqliteD1Database(): SqliteD1Database {
  const database = new SqliteD1Database();
  for (const migration of [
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
  ]) {
    database.exec(readFileSync(join(workerRoot, "migrations", migration), "utf8"));
  }
  return database;
}

function makeWorkerEnvironment(database: SqliteD1Database) {
  return {
    DB: database,
    RAZORPAY_KEY_ID: "rzp_test_local_worker",
    RAZORPAY_KEY_SECRET: "local-only-test-key-secret",
    RAZORPAY_WEBHOOK_SECRET: localWebhookSecret,
  };
}

function seedWorkerPaymentOrder(database: SqliteD1Database, durationMonths = 1): void {
  database.prepare(`
    INSERT INTO payment_orders (
      id, idempotency_key, uid, plan_id, razorpay_order_id,
      amount_paise, currency, status, payment_status, active_attempt, plan_duration_months
    ) VALUES (?, ?, ?, 'monthly', ?, 8900, 'INR', 'created', 'created', 1, ?)
  `).bind(
    localOrderId,
    paymentOrderIdempotencyKey,
    localCustomerUid,
    localProviderOrderId,
    durationMonths,
  ).run();
}

async function signLocalWebhookBody(body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(localWebhookSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)),
  );
  return Array.from(signature, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function signLocalCheckoutSignature(value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode("local-only-test-key-secret"),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)),
  );
  return Array.from(signature, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function makeWorkerWebhookRequest(
  eventId: string,
  event: "payment.captured" | "refund.processed" | "refund.created" | "refund.failed",
  refundAmount = 8_900,
  amountRefunded = refundAmount,
  refundId = `rfnd_${eventId}`,
  eventCreatedAtSeconds: unknown = Date.UTC(2026, 0, 15) / 1_000,
): Promise<Request> {
  const isRefundEvent = event.startsWith("refund.");
  const isProcessedRefund = event === "refund.processed";
  const body = JSON.stringify({
    event,
    created_at: eventCreatedAtSeconds,
    payload: {
      ...(isRefundEvent ? {
        refund: {
          entity: {
            entity: "refund",
            id: refundId,
            payment_id: localPaymentId,
            amount: refundAmount,
            currency: "INR",
            status: isProcessedRefund ? "processed" : event === "refund.failed" ? "failed" : "pending",
          },
        },
      } : {}),
      payment: {
        entity: {
          id: localPaymentId,
          order_id: localProviderOrderId,
          amount: 8_900,
          currency: "INR",
          status: isRefundEvent && amountRefunded === 8_900 ? "refunded" : "captured",
          captured: true,
          ...(isRefundEvent ? {
            amount_refunded: amountRefunded,
            refund_status: amountRefunded === 0
              ? null
              : amountRefunded === 8_900 ? "full" : "partial",
          } : {}),
        },
      },
    },
  });
  return new Request("https://worker.local/v1/webhooks/razorpay", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-razorpay-event-id": eventId,
      "x-razorpay-signature": await signLocalWebhookBody(body),
    },
    body,
  });
}

function makeWorkerVerificationRequest(signature: string): Request {
  return new Request("https://worker.local/v1/customer/payment-verifications", {
    method: "POST",
    headers: {
      authorization: `Bearer ${localCustomerUid}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      orderId: localProviderOrderId,
      paymentId: localPaymentId,
      signature,
    }),
  });
}

test("Worker capture and refund batches handle concurrent events without duplicate records", async () => {
  const database = makeSqliteD1Database();
  seedWorkerPaymentOrder(database);
  const worker = createWorker(async () => ({
    uid: localCustomerUid,
    email: "local-customer@example.invalid",
  }), {
    now: () => Date.UTC(2026, 1, 1),
    idGenerator: (() => {
      let next = 0;
      return () => `local-worker-record-${++next}`;
    })(),
  });
  const environment = makeWorkerEnvironment(database);

  try {
    const captureResponses = await Promise.all([
      worker.fetch(await makeWorkerWebhookRequest("evt_local_capture_a", "payment.captured"), environment),
      worker.fetch(await makeWorkerWebhookRequest("evt_local_capture_b", "payment.captured"), environment),
    ]);
    assert.deepEqual(captureResponses.map((response) => response.status), [200, 200]);
    const capturedRecords = await database.prepare(`
      SELECT razorpay_payment_id, status FROM payment_records
      WHERE razorpay_payment_id = ?
    `).bind(localPaymentId).all<{ razorpay_payment_id: string; status: string }>();
    const activeEntitlements = await database.prepare(`
      SELECT status, starts_at_ms, expires_at_ms
      FROM customer_entitlements
      WHERE source = 'razorpay' AND source_reference = ?
    `).bind(localPaymentId).all<{
      status: string;
      starts_at_ms: number;
      expires_at_ms: number;
    }>();
    assert.deepEqual(capturedRecords.results, [{
      razorpay_payment_id: localPaymentId,
      status: "captured",
    }]);
    assert.deepEqual(activeEntitlements.results, [{
      status: "active",
      starts_at_ms: Date.UTC(2026, 0, 15),
      expires_at_ms: Date.UTC(2026, 1, 15),
    }]);

    const refundEvents = [
      { id: "evt_local_refund_a", amount: 3_000, total: 3_000 },
      { id: "evt_local_refund_b", amount: 5_900, total: 8_900 },
    ];
    const refundRequests = await Promise.all(refundEvents.map(({ id, amount, total }) =>
      makeWorkerWebhookRequest(id, "refund.processed", amount, total)));
    const refundResponses = await Promise.all(refundRequests.map((request) =>
      worker.fetch(request, environment)));
    for (let index = 0; index < refundResponses.length; index += 1) {
      if (refundResponses[index].status !== 200) {
        assert.equal(refundResponses[index].status, 409);
        const event = refundEvents[index];
        refundResponses[index] = await worker.fetch(
          await makeWorkerWebhookRequest(event.id, "refund.processed", event.amount, event.total),
          environment,
        );
      }
    }
    assert.deepEqual(refundResponses.map((response) => response.status), [200, 200]);
    const refundedRecord = await database.prepare(`
      SELECT razorpay_payment_id, status FROM payment_records
      WHERE razorpay_payment_id = ?
    `).bind(localPaymentId).all<{ razorpay_payment_id: string; status: string }>();
    const revokedEntitlement = await database.prepare(`
      SELECT status FROM customer_entitlements
      WHERE source = 'razorpay' AND source_reference = ?
    `).bind(localPaymentId).all<{ status: string }>();
    const refundedOrder = await database.prepare(`
      SELECT payment_status, active_attempt FROM payment_orders WHERE id = ?
    `).bind(localOrderId).all<{ payment_status: string; active_attempt: number }>();
    const webhookCount = await database.prepare(`
      SELECT COUNT(*) AS count FROM webhook_events
    `).bind().first<{ count: number }>();
    assert.deepEqual(refundedRecord.results, [{
      razorpay_payment_id: localPaymentId,
      status: "refunded",
    }]);
    assert.deepEqual(revokedEntitlement.results, [{ status: "revoked" }]);
    assert.deepEqual(refundedOrder.results, [{ payment_status: "refunded", active_attempt: 0 }]);
    assert.equal((await database.prepare(`
      SELECT COUNT(*) AS count FROM payment_refunds WHERE razorpay_payment_id = ?
    `).bind(localPaymentId).first<{ count: number }>())?.count, 2);
    assert.equal(webhookCount?.count, 4);
  } finally {
    database.close();
  }
});

test("delayed capture events persist entitlement dates from the signed provider timestamp", async () => {
  const database = makeSqliteD1Database();
  seedWorkerPaymentOrder(database);
  const worker = createWorker(async () => ({
    uid: localCustomerUid,
    email: "local-customer@example.invalid",
  }), {
    now: () => Date.UTC(2026, 2, 10),
  });

  try {
    const response = await worker.fetch(
      await makeWorkerWebhookRequest(
        "evt_delayed_capture",
        "payment.captured",
        8_900,
        8_900,
        "rfnd_evt_delayed_capture",
        Date.UTC(2026, 0, 15) / 1_000,
      ),
      makeWorkerEnvironment(database),
    );
    assert.equal(response.status, 200);
    assert.deepEqual(
      await database.prepare(`
        SELECT starts_at_ms, expires_at_ms
        FROM customer_entitlements WHERE source_reference = ?
      `).bind(localPaymentId).all<{ starts_at_ms: number; expires_at_ms: number }>(),
      {
        results: [{
          starts_at_ms: Date.UTC(2026, 0, 15),
          expires_at_ms: Date.UTC(2026, 1, 15),
        }],
      },
    );
  } finally {
    database.close();
  }
});

test("captured payments use the duration saved on the original order", async () => {
  const database = makeSqliteD1Database();
  seedWorkerPaymentOrder(database, 2);
  await database.prepare(`
    UPDATE subscription_plans SET duration_months = 12 WHERE id = 'monthly'
  `).bind().run();
  const worker = createWorker(async () => ({
    uid: localCustomerUid,
    email: "local-customer@example.invalid",
  }));

  try {
    const response = await worker.fetch(
      await makeWorkerWebhookRequest("evt_snapshot_duration", "payment.captured"),
      makeWorkerEnvironment(database),
    );
    assert.equal(response.status, 200);
    assert.deepEqual(
      await database.prepare(`
        SELECT starts_at_ms, expires_at_ms
        FROM customer_entitlements WHERE source_reference = ?
      `).bind(localPaymentId).all<{ starts_at_ms: number; expires_at_ms: number }>(),
      {
        results: [{
          starts_at_ms: Date.UTC(2026, 0, 15),
          expires_at_ms: Date.UTC(2026, 2, 15),
        }],
      },
    );
  } finally {
    database.close();
  }
});

test("duplicate capture events reconcile incomplete state and reject mismatched entitlement dates", async () => {
  const database = makeSqliteD1Database();
  seedWorkerPaymentOrder(database);
  const worker = createWorker(async () => ({
    uid: localCustomerUid,
    email: "local-customer@example.invalid",
  }));
  const environment = makeWorkerEnvironment(database);

  try {
    database.prepare(`
      INSERT INTO webhook_events (event_id, event_type)
      VALUES (?, 'payment.captured')
    `).bind("evt_capture_retry").run();
    database.exec(`
      CREATE TRIGGER skip_capture_entitlement
      BEFORE INSERT ON customer_entitlements
      WHEN NEW.source_reference = '${localPaymentId}'
      BEGIN SELECT RAISE(IGNORE); END;
    `);

    const incomplete = await worker.fetch(
      await makeWorkerWebhookRequest("evt_capture_retry", "payment.captured"),
      environment,
    );
    assert.equal(incomplete.status, 409);
    assert.equal((await database.prepare(`
      SELECT COUNT(*) AS count FROM customer_entitlements WHERE source_reference = ?
    `).bind(localPaymentId).first<{ count: number }>())?.count, 0);

    database.exec("DROP TRIGGER skip_capture_entitlement");
    const recovered = await worker.fetch(
      await makeWorkerWebhookRequest("evt_capture_retry", "payment.captured"),
      environment,
    );
    assert.equal(recovered.status, 200);
    assert.deepEqual(await recovered.json(), { received: true, duplicate: true });

    database.prepare(`
      UPDATE customer_entitlements
      SET starts_at_ms = ?, expires_at_ms = ?
      WHERE source_reference = ?
    `).bind(
      Date.UTC(2026, 0, 14),
      Date.UTC(2026, 1, 14),
      localPaymentId,
    ).run();
    const mismatchedReplay = await worker.fetch(
      await makeWorkerWebhookRequest("evt_capture_retry", "payment.captured"),
      environment,
    );
    assert.equal(mismatchedReplay.status, 409);
    assert.deepEqual(await database.prepare(`
      SELECT starts_at_ms, expires_at_ms
      FROM customer_entitlements WHERE source_reference = ?
    `).bind(localPaymentId).all<{ starts_at_ms: number; expires_at_ms: number }>(), {
      results: [{
        starts_at_ms: Date.UTC(2026, 0, 14),
        expires_at_ms: Date.UTC(2026, 1, 14),
      }],
    });
  } finally {
    database.close();
  }
});

test("processed partial refunds accumulate idempotently and revoke only at the full charge", async () => {
  const database = makeSqliteD1Database();
  seedWorkerPaymentOrder(database);
  const worker = createWorker(async () => ({
    uid: localCustomerUid,
    email: "local-customer@example.invalid",
  }), {
    now: () => Date.UTC(2026, 1, 1),
    idGenerator: (() => {
      let next = 0;
      return () => `local-worker-refund-${++next}`;
    })(),
  });
  const environment = makeWorkerEnvironment(database);

  try {
    assert.equal((await worker.fetch(
      await makeWorkerWebhookRequest("evt_partial_capture", "payment.captured"),
      environment,
    )).status, 200);

    const firstPartial = await worker.fetch(
      await makeWorkerWebhookRequest("evt_partial_refund_a", "refund.processed", 3_000, 3_000),
      environment,
    );
    assert.equal(firstPartial.status, 200);
    assert.deepEqual(
      await database.prepare(`
        SELECT status FROM customer_entitlements WHERE source_reference = ?
      `).bind(localPaymentId).first<{ status: string }>(),
      { status: "active" },
    );
    assert.deepEqual(
      await database.prepare(`
        SELECT status FROM payment_records WHERE razorpay_payment_id = ?
      `).bind(localPaymentId).first<{ status: string }>(),
      { status: "captured" },
    );

    const duplicateRefundId = await worker.fetch(
      await makeWorkerWebhookRequest(
        "evt_partial_refund_a_duplicate",
        "refund.processed",
        3_000,
        3_000,
        "rfnd_evt_partial_refund_a",
      ),
      environment,
    );
    assert.equal(duplicateRefundId.status, 200);
    assert.equal((await database.prepare(`
      SELECT COUNT(*) AS count FROM payment_refunds WHERE razorpay_payment_id = ?
    `).bind(localPaymentId).first<{ count: number }>())?.count, 1);
    assert.equal((await database.prepare(`
      SELECT SUM(amount_paise) AS total FROM payment_refunds WHERE razorpay_payment_id = ?
    `).bind(localPaymentId).first<{ total: number }>())?.total, 3_000);

    const conflictingRefundId = await worker.fetch(
      await makeWorkerWebhookRequest(
        "evt_partial_refund_a_conflict",
        "refund.processed",
        4_000,
        4_000,
        "rfnd_evt_partial_refund_a",
      ),
      environment,
    );
    assert.equal(conflictingRefundId.status, 409);
    assert.equal((await database.prepare(`
      SELECT SUM(amount_paise) AS total FROM payment_refunds WHERE razorpay_payment_id = ?
    `).bind(localPaymentId).first<{ total: number }>())?.total, 3_000);

    const finalPartial = await worker.fetch(
      await makeWorkerWebhookRequest("evt_partial_refund_b", "refund.processed", 5_900, 8_900),
      environment,
    );
    assert.equal(finalPartial.status, 200);
    assert.equal((await database.prepare(`
      SELECT SUM(amount_paise) AS total FROM payment_refunds WHERE razorpay_payment_id = ?
    `).bind(localPaymentId).first<{ total: number }>())?.total, 8_900);
    assert.deepEqual(
      await database.prepare(`
        SELECT status FROM customer_entitlements WHERE source_reference = ?
      `).bind(localPaymentId).first<{ status: string }>(),
      { status: "revoked" },
    );
    assert.deepEqual(
      await database.prepare(`
        SELECT status FROM payment_records WHERE razorpay_payment_id = ?
      `).bind(localPaymentId).first<{ status: string }>(),
      { status: "refunded" },
    );
    assert.deepEqual(
      await database.prepare(`
        SELECT payment_status FROM payment_orders WHERE id = ?
      `).bind(localOrderId).first<{ payment_status: string }>(),
      { payment_status: "refunded" },
    );
  } finally {
    database.close();
  }
});

test("pending and failed refunds never count toward revocation", async () => {
  const database = makeSqliteD1Database();
  seedWorkerPaymentOrder(database);
  const worker = createWorker(async () => ({
    uid: localCustomerUid,
    email: "local-customer@example.invalid",
  }));
  const environment = makeWorkerEnvironment(database);

  try {
    assert.equal((await worker.fetch(
      await makeWorkerWebhookRequest("evt_nonprocessed_capture", "payment.captured"),
      environment,
    )).status, 200);
    for (const [event, eventId] of [
      ["refund.created", "evt_pending_refund"],
      ["refund.failed", "evt_failed_refund"],
    ] as const) {
      const response = await worker.fetch(
        await makeWorkerWebhookRequest(eventId, event, 8_900, 0),
        environment,
      );
      assert.equal(response.status, 200);
    }

    assert.equal((await database.prepare(`
      SELECT COUNT(*) AS count FROM payment_refunds WHERE razorpay_payment_id = ?
    `).bind(localPaymentId).first<{ count: number }>())?.count, 0);
    assert.deepEqual(
      await database.prepare(`
        SELECT status FROM customer_entitlements WHERE source_reference = ?
      `).bind(localPaymentId).first<{ status: string }>(),
      { status: "active" },
    );
    assert.deepEqual(
      await database.prepare(`
        SELECT payment_status FROM payment_orders WHERE id = ?
      `).bind(localOrderId).first<{ payment_status: string }>(),
      { payment_status: "verified" },
    );
  } finally {
    database.close();
  }
});

test("refund events with missing cumulative data stay unresolved until the set is complete", async () => {
  const database = makeSqliteD1Database();
  seedWorkerPaymentOrder(database);
  const worker = createWorker(async () => ({
    uid: localCustomerUid,
    email: "local-customer@example.invalid",
  }));
  const environment = makeWorkerEnvironment(database);

  try {
    assert.equal((await worker.fetch(
      await makeWorkerWebhookRequest("evt_over_refund_capture", "payment.captured"),
      environment,
    )).status, 200);
    const unresolvedResponse = await worker.fetch(
      await makeWorkerWebhookRequest("evt_missing_refund_a", "refund.processed", 3_000, 5_000),
      environment,
    );
    assert.equal(unresolvedResponse.status, 409);
    assert.equal((await database.prepare(`
      SELECT COUNT(*) AS count FROM payment_refunds WHERE razorpay_payment_id = ?
    `).bind(localPaymentId).first<{ count: number }>())?.count, 1);
    assert.deepEqual(
      await database.prepare(`
        SELECT status FROM customer_entitlements WHERE source_reference = ?
      `).bind(localPaymentId).first<{ status: string }>(),
      { status: "active" },
    );

    const completedResponse = await worker.fetch(
      await makeWorkerWebhookRequest("evt_missing_refund_b", "refund.processed", 2_000, 5_000),
      environment,
    );
    assert.equal(completedResponse.status, 200);
    const retriedResponse = await worker.fetch(
      await makeWorkerWebhookRequest("evt_missing_refund_a", "refund.processed", 3_000, 5_000),
      environment,
    );
    assert.equal(retriedResponse.status, 200);
    assert.equal((await database.prepare(`
      SELECT SUM(amount_paise) AS total FROM payment_refunds WHERE razorpay_payment_id = ?
    `).bind(localPaymentId).first<{ total: number }>())?.total, 5_000);
    assert.equal((await database.prepare(`
      SELECT COUNT(*) AS count FROM webhook_events WHERE event_id = ?
    `).bind("evt_missing_refund_a").first<{ count: number }>())?.count, 1);
  } finally {
    database.close();
  }
});

test("a refund total exceeding the original charge cannot be persisted or acknowledged", async () => {
  const database = makeSqliteD1Database();
  seedWorkerPaymentOrder(database);
  const worker = createWorker(async () => ({
    uid: localCustomerUid,
    email: "local-customer@example.invalid",
  }));
  const environment = makeWorkerEnvironment(database);

  try {
    assert.equal((await worker.fetch(
      await makeWorkerWebhookRequest("evt_over_total_capture", "payment.captured"),
      environment,
    )).status, 200);
    assert.equal((await worker.fetch(
      await makeWorkerWebhookRequest("evt_over_total_refund_a", "refund.processed", 5_000, 5_000),
      environment,
    )).status, 200);
    const response = await worker.fetch(
      await makeWorkerWebhookRequest("evt_over_total_refund_b", "refund.processed", 5_000, 8_900),
      environment,
    );
    assert.equal(response.status, 409);
    assert.equal((await database.prepare(`
      SELECT COUNT(*) AS count FROM payment_refunds WHERE razorpay_payment_id = ?
    `).bind(localPaymentId).first<{ count: number }>())?.count, 1);
    assert.equal((await database.prepare(`
      SELECT SUM(amount_paise) AS total FROM payment_refunds WHERE razorpay_payment_id = ?
    `).bind(localPaymentId).first<{ total: number }>())?.total, 5_000);
    assert.deepEqual(
      await database.prepare(`
        SELECT status FROM customer_entitlements WHERE source_reference = ?
      `).bind(localPaymentId).first<{ status: string }>(),
      { status: "active" },
    );
    assert.equal((await database.prepare(`
      SELECT COUNT(*) AS count FROM webhook_events WHERE event_id = ?
    `).bind("evt_over_total_refund_b").first<{ count: number }>())?.count, 0);
  } finally {
    database.close();
  }
});

test("a previously recorded refund event is reconciled before duplicate success is returned", async () => {
  const database = makeSqliteD1Database();
  seedWorkerPaymentOrder(database);
  const worker = createWorker(async () => ({
    uid: localCustomerUid,
    email: "local-customer@example.invalid",
  }));
  const environment = makeWorkerEnvironment(database);

  try {
    assert.equal((await worker.fetch(
      await makeWorkerWebhookRequest("evt_recorded_refund_capture", "payment.captured"),
      environment,
    )).status, 200);
    database.prepare(`
      INSERT INTO webhook_events (event_id, event_type) VALUES (?, ?)
    `).bind("evt_preexisting_refund", "refund.processed").run();

    const response = await worker.fetch(
      await makeWorkerWebhookRequest("evt_preexisting_refund", "refund.processed"),
      environment,
    );
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { received: true, duplicate: true });
    assert.deepEqual(
      await database.prepare(`
        SELECT status FROM customer_entitlements WHERE source_reference = ?
      `).bind(localPaymentId).first<{ status: string }>(),
      { status: "revoked" },
    );
    assert.deepEqual(
      await database.prepare(`
        SELECT status FROM payment_records WHERE razorpay_payment_id = ?
      `).bind(localPaymentId).first<{ status: string }>(),
      { status: "refunded" },
    );
    assert.deepEqual(
      await database.prepare(`
        SELECT payment_status FROM payment_orders WHERE id = ?
      `).bind(localOrderId).first<{ payment_status: string }>(),
      { payment_status: "refunded" },
    );
  } finally {
    database.close();
  }
});

test("a full refund cannot complete when its entitlement row is missing", async () => {
  const database = makeSqliteD1Database();
  seedWorkerPaymentOrder(database);
  const worker = createWorker(async () => ({
    uid: localCustomerUid,
    email: "local-customer@example.invalid",
  }));
  const environment = makeWorkerEnvironment(database);

  try {
    assert.equal((await worker.fetch(
      await makeWorkerWebhookRequest("evt_missing_entitlement_capture", "payment.captured"),
      environment,
    )).status, 200);
    database.prepare(`
      DELETE FROM customer_entitlements WHERE source_reference = ?
    `).bind(localPaymentId).run();

    const unresolvedResponse = await worker.fetch(
      await makeWorkerWebhookRequest("evt_missing_entitlement_refund", "refund.processed"),
      environment,
    );
    assert.equal(unresolvedResponse.status, 409);
    assert.deepEqual(
      await database.prepare(`
        SELECT status FROM payment_records WHERE razorpay_payment_id = ?
      `).bind(localPaymentId).first<{ status: string }>(),
      { status: "captured" },
    );
    assert.deepEqual(
      await database.prepare(`
        SELECT payment_status FROM payment_orders WHERE id = ?
      `).bind(localOrderId).first<{ payment_status: string }>(),
      { payment_status: "verified" },
    );
    assert.equal((await database.prepare(`
      SELECT COUNT(*) AS count FROM webhook_events WHERE event_id = ?
    `).bind("evt_missing_entitlement_refund").first<{ count: number }>())?.count, 0);

    database.prepare(`
      INSERT INTO customer_entitlements (
        id, uid, plan_id, status, starts_at_ms, expires_at_ms,
        source, source_reference
      ) VALUES (?, ?, 'monthly', 'active', ?, ?, 'razorpay', ?)
    `).bind(
      "restored-local-refund-entitlement",
      localCustomerUid,
      Date.UTC(2026, 0, 15),
      Date.UTC(2026, 1, 15),
      localPaymentId,
    ).run();
    const retryResponse = await worker.fetch(
      await makeWorkerWebhookRequest("evt_missing_entitlement_refund", "refund.processed"),
      environment,
    );
    assert.equal(retryResponse.status, 200);
    assert.deepEqual(
      await database.prepare(`
        SELECT status FROM customer_entitlements WHERE source_reference = ?
      `).bind(localPaymentId).first<{ status: string }>(),
      { status: "revoked" },
    );
  } finally {
    database.close();
  }
});

test("silently skipped refund writes are not acknowledged and succeed after retry", async () => {
  const skippedWrites = [
    {
      name: "entitlement revocation",
      amount: 8_900,
      providerTotal: 8_900,
      expectedEntitlementStatus: "revoked",
      expectedRecordStatus: "refunded",
      expectedOrderStatus: "refunded",
      trigger: `
        CREATE TRIGGER skip_refund_entitlement_update
        BEFORE UPDATE OF status ON customer_entitlements
        WHEN NEW.status = 'revoked'
        BEGIN SELECT RAISE(IGNORE); END;
      `,
      drop: "DROP TRIGGER skip_refund_entitlement_update",
    },
    {
      name: "payment record update",
      amount: 8_900,
      providerTotal: 8_900,
      expectedEntitlementStatus: "revoked",
      expectedRecordStatus: "refunded",
      expectedOrderStatus: "refunded",
      trigger: `
        CREATE TRIGGER skip_refund_record_update
        BEFORE UPDATE OF status ON payment_records
        WHEN NEW.status = 'refunded'
        BEGIN SELECT RAISE(IGNORE); END;
      `,
      drop: "DROP TRIGGER skip_refund_record_update",
    },
    {
      name: "payment order update",
      amount: 8_900,
      providerTotal: 8_900,
      expectedEntitlementStatus: "revoked",
      expectedRecordStatus: "refunded",
      expectedOrderStatus: "refunded",
      trigger: `
        CREATE TRIGGER skip_refund_order_update
        BEFORE UPDATE OF payment_status ON payment_orders
        WHEN NEW.payment_status = 'refunded'
        BEGIN SELECT RAISE(IGNORE); END;
      `,
      drop: "DROP TRIGGER skip_refund_order_update",
    },
    {
      name: "webhook event insert",
      amount: 8_900,
      providerTotal: 8_900,
      expectedEntitlementStatus: "revoked",
      expectedRecordStatus: "refunded",
      expectedOrderStatus: "refunded",
      trigger: `
        CREATE TRIGGER skip_refund_webhook_insert
        BEFORE INSERT ON webhook_events
        WHEN NEW.event_type = 'refund.processed'
        BEGIN SELECT RAISE(IGNORE); END;
      `,
      drop: "DROP TRIGGER skip_refund_webhook_insert",
    },
    {
      name: "partial webhook event insert",
      amount: 3_000,
      providerTotal: 3_000,
      expectedEntitlementStatus: "active",
      expectedRecordStatus: "captured",
      expectedOrderStatus: "verified",
      trigger: `
        CREATE TRIGGER skip_partial_refund_webhook_insert
        BEFORE INSERT ON webhook_events
        WHEN NEW.event_type = 'refund.processed'
        BEGIN SELECT RAISE(IGNORE); END;
      `,
      drop: "DROP TRIGGER skip_partial_refund_webhook_insert",
    },
  ];

  for (const [index, skippedWrite] of skippedWrites.entries()) {
    const database = makeSqliteD1Database();
    seedWorkerPaymentOrder(database);
    const worker = createWorker(async () => ({
      uid: localCustomerUid,
      email: "local-customer@example.invalid",
    }));
    const environment = makeWorkerEnvironment(database);
    const eventId = `evt_skipped_refund_write_${index}`;

    try {
      assert.equal((await worker.fetch(
        await makeWorkerWebhookRequest(`evt_skipped_capture_${index}`, "payment.captured"),
        environment,
      )).status, 200);
      database.exec(skippedWrite.trigger);
      const failedResponse = await worker.fetch(
        await makeWorkerWebhookRequest(
          eventId,
          "refund.processed",
          skippedWrite.amount,
          skippedWrite.providerTotal,
        ),
        environment,
      );
      assert.equal(
        failedResponse.status,
        409,
        `${skippedWrite.name} must not be reported complete`,
      );
      assert.equal((await database.prepare(`
        SELECT COUNT(*) AS count FROM webhook_events WHERE event_id = ?
      `).bind(eventId).first<{ count: number }>())?.count, 0);

      database.exec(skippedWrite.drop);
      const retryResponse = await worker.fetch(
        await makeWorkerWebhookRequest(
          eventId,
          "refund.processed",
          skippedWrite.amount,
          skippedWrite.providerTotal,
        ),
        environment,
      );
      assert.equal(retryResponse.status, 200, `${skippedWrite.name} retry`);
      assert.deepEqual(
        await database.prepare(`
          SELECT status FROM customer_entitlements WHERE source_reference = ?
        `).bind(localPaymentId).first<{ status: string }>(),
        { status: skippedWrite.expectedEntitlementStatus },
      );
      assert.deepEqual(
        await database.prepare(`
          SELECT status FROM payment_records WHERE razorpay_payment_id = ?
        `).bind(localPaymentId).first<{ status: string }>(),
        { status: skippedWrite.expectedRecordStatus },
      );
      assert.deepEqual(
        await database.prepare(`
          SELECT payment_status FROM payment_orders WHERE id = ?
        `).bind(localOrderId).first<{ payment_status: string }>(),
        { payment_status: skippedWrite.expectedOrderStatus },
      );
      assert.equal((await database.prepare(`
        SELECT event_type FROM webhook_events WHERE event_id = ?
      `).bind(eventId).first<{ event_type: string }>())?.event_type, "refund.processed");
    } finally {
      database.close();
    }
  }
});

test("payment verification reconciles processed partial and full refunds from the provider list", async () => {
  const database = makeSqliteD1Database();
  seedWorkerPaymentOrder(database);
  let fullyRefunded = false;
  const worker = createWorker(async () => ({
    uid: localCustomerUid,
    email: "local-customer@example.invalid",
  }), {
    fetchImpl: async (input) => {
      const url = new URL(String(input));
      if (url.pathname === `/v1/payments/${localPaymentId}`) {
        return Response.json({
          id: localPaymentId,
          order_id: localProviderOrderId,
          amount: 8_900,
          currency: "INR",
          status: fullyRefunded ? "refunded" : "captured",
          captured: true,
          amount_refunded: fullyRefunded ? 8_900 : 3_000,
          refund_status: fullyRefunded ? "full" : "partial",
        });
      }
      if (url.pathname === `/v1/payments/${localPaymentId}/refunds`) {
        return Response.json({
          entity: "collection",
          count: 2,
          items: [
            {
              entity: "refund",
              id: "rfnd_provider_first",
              payment_id: localPaymentId,
              amount: 3_000,
              currency: "INR",
              status: "processed",
            },
            fullyRefunded
              ? {
                entity: "refund",
                id: "rfnd_provider_second",
                payment_id: localPaymentId,
                amount: 5_900,
                currency: "INR",
                status: "processed",
              }
              : {
                entity: "refund",
                id: "rfnd_provider_pending",
                payment_id: localPaymentId,
                amount: 5_900,
                currency: "INR",
                status: "pending",
              },
          ],
        });
      }
      throw new Error(`Unexpected provider URL: ${url.pathname}`);
    },
  });
  const environment = makeWorkerEnvironment(database);
  const signature = await signLocalCheckoutSignature(
    `${localProviderOrderId}|${localPaymentId}`,
  );

  try {
    assert.equal((await worker.fetch(
      await makeWorkerWebhookRequest("evt_provider_reconcile_capture", "payment.captured"),
      environment,
    )).status, 200);

    const partialResponse = await worker.fetch(
      makeWorkerVerificationRequest(signature),
      environment,
    );
    assert.equal(partialResponse.status, 200);
    assert.deepEqual(await partialResponse.json(), { status: "partially_refunded" });
    assert.deepEqual(
      await database.prepare(`
        SELECT status FROM customer_entitlements WHERE source_reference = ?
      `).bind(localPaymentId).first<{ status: string }>(),
      { status: "active" },
    );
    assert.equal((await database.prepare(`
      SELECT COUNT(*) AS count FROM payment_refunds WHERE razorpay_payment_id = ?
    `).bind(localPaymentId).first<{ count: number }>())?.count, 1);

    fullyRefunded = true;
    const fullResponse = await worker.fetch(
      makeWorkerVerificationRequest(signature),
      environment,
    );
    assert.equal(fullResponse.status, 200);
    assert.deepEqual(await fullResponse.json(), { status: "refunded" });
    assert.equal((await database.prepare(`
      SELECT SUM(amount_paise) AS total FROM payment_refunds WHERE razorpay_payment_id = ?
    `).bind(localPaymentId).first<{ total: number }>())?.total, 8_900);
    assert.deepEqual(
      await database.prepare(`
        SELECT status FROM customer_entitlements WHERE source_reference = ?
      `).bind(localPaymentId).first<{ status: string }>(),
      { status: "revoked" },
    );
  } finally {
    database.close();
  }
});

test("refund-list failures fail closed without leaking provider details or changing access", async () => {
  const database = makeSqliteD1Database();
  seedWorkerPaymentOrder(database);
  const worker = createWorker(async () => ({
    uid: localCustomerUid,
    email: "local-customer@example.invalid",
  }), {
    fetchImpl: async (input) => {
      const url = new URL(String(input));
      if (url.pathname === `/v1/payments/${localPaymentId}`) {
        return Response.json({
          id: localPaymentId,
          order_id: localProviderOrderId,
          amount: 8_900,
          currency: "INR",
          status: "captured",
          captured: true,
          amount_refunded: 3_000,
          refund_status: "partial",
        });
      }
      return Response.json({
        error: { description: "provider internal diagnostic" },
      }, { status: 503 });
    },
  });
  const environment = makeWorkerEnvironment(database);
  const signature = await signLocalCheckoutSignature(
    `${localProviderOrderId}|${localPaymentId}`,
  );

  try {
    assert.equal((await worker.fetch(
      await makeWorkerWebhookRequest("evt_refund_list_failure_capture", "payment.captured"),
      environment,
    )).status, 200);
    const response = await worker.fetch(
      makeWorkerVerificationRequest(signature),
      environment,
    );
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      error: "Refund status is temporarily unavailable.",
    });
    assert.equal((await database.prepare(`
      SELECT COUNT(*) AS count FROM payment_refunds WHERE razorpay_payment_id = ?
    `).bind(localPaymentId).first<{ count: number }>())?.count, 0);
    assert.deepEqual(
      await database.prepare(`
        SELECT status FROM customer_entitlements WHERE source_reference = ?
      `).bind(localPaymentId).first<{ status: string }>(),
      { status: "active" },
    );
  } finally {
    database.close();
  }
});

test("Worker capture and refund batches roll back SQL failures and succeed on retry", async () => {
  const database = makeSqliteD1Database();
  seedWorkerPaymentOrder(database);
  const worker = createWorker(async () => ({
    uid: localCustomerUid,
    email: "local-customer@example.invalid",
  }), {
    now: () => Date.UTC(2026, 1, 1),
    idGenerator: (() => {
      let next = 0;
      return () => `local-worker-retry-${++next}`;
    })(),
  });
  const environment = makeWorkerEnvironment(database);

  try {
    database.exec(`
      CREATE TRIGGER fail_local_capture_order_update
      BEFORE UPDATE OF payment_status ON payment_orders
      WHEN NEW.payment_status = 'verified'
      BEGIN
        SELECT RAISE(ABORT, 'injected capture persistence failure');
      END;
    `);
    const captureFailure = await worker.fetch(
      await makeWorkerWebhookRequest("evt_local_capture_retry", "payment.captured"),
      environment,
    );
    assert.equal(captureFailure.status, 503);
    assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM payment_records")
      .bind().first<{ count: number }>())?.count, 0);
    assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM customer_entitlements")
      .bind().first<{ count: number }>())?.count, 0);
    assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM webhook_events")
      .bind().first<{ count: number }>())?.count, 0);
    assert.deepEqual(
      await database.prepare("SELECT payment_status, active_attempt FROM payment_orders WHERE id = ?")
        .bind(localOrderId).first<{ payment_status: string; active_attempt: number }>(),
      { payment_status: "created", active_attempt: 1 },
    );

    database.exec("DROP TRIGGER fail_local_capture_order_update");
    const captureRetry = await worker.fetch(
      await makeWorkerWebhookRequest("evt_local_capture_retry", "payment.captured"),
      environment,
    );
    assert.equal(captureRetry.status, 200);

    database.exec(`
      CREATE TRIGGER fail_local_refund_entitlement_update
      BEFORE UPDATE OF status ON customer_entitlements
      WHEN NEW.status = 'revoked'
      BEGIN
        SELECT RAISE(ABORT, 'injected refund persistence failure');
      END;
    `);
    const refundFailure = await worker.fetch(
      await makeWorkerWebhookRequest("evt_local_refund_retry", "refund.processed"),
      environment,
    );
    assert.equal(refundFailure.status, 503);
    assert.deepEqual(
      await database.prepare("SELECT status FROM payment_records WHERE razorpay_payment_id = ?")
        .bind(localPaymentId).first<{ status: string }>(),
      { status: "captured" },
    );
    assert.deepEqual(
      await database.prepare("SELECT status FROM customer_entitlements WHERE source_reference = ?")
        .bind(localPaymentId).first<{ status: string }>(),
      { status: "active" },
    );
    assert.deepEqual(
      await database.prepare("SELECT payment_status, active_attempt FROM payment_orders WHERE id = ?")
        .bind(localOrderId).first<{ payment_status: string; active_attempt: number }>(),
      { payment_status: "verified", active_attempt: 0 },
    );
    assert.equal((await database.prepare(`
      SELECT COUNT(*) AS count FROM webhook_events WHERE event_id = ?
    `).bind("evt_local_refund_retry").first<{ count: number }>())?.count, 0);

    database.exec("DROP TRIGGER fail_local_refund_entitlement_update");
    const refundRetry = await worker.fetch(
      await makeWorkerWebhookRequest("evt_local_refund_retry", "refund.processed"),
      environment,
    );
    assert.equal(refundRetry.status, 200);
    assert.deepEqual(
      await database.prepare("SELECT status FROM payment_records WHERE razorpay_payment_id = ?")
        .bind(localPaymentId).first<{ status: string }>(),
      { status: "refunded" },
    );
    assert.deepEqual(
      await database.prepare("SELECT status FROM customer_entitlements WHERE source_reference = ?")
        .bind(localPaymentId).first<{ status: string }>(),
      { status: "revoked" },
    );
    assert.equal((await database.prepare(`
      SELECT COUNT(*) AS count FROM webhook_events WHERE event_id = ?
    `).bind("evt_local_refund_retry").first<{ count: number }>())?.count, 1);
  } finally {
    database.close();
  }
});

interface D1ExecutionResult {
  results: Array<Record<string, unknown>>;
  success: boolean;
  meta: { changes?: number };
}

async function executeLocalD1(
  persistPath: string,
  statement: string,
  inputType: "--command" | "--file" = "--command",
): Promise<D1ExecutionResult[]> {
  const { stdout } = await execFileAsync(process.execPath, [
    wranglerScript,
    "d1",
    "execute",
    "judo-payment-api-local",
    "--local",
    "--persist-to",
    persistPath,
    "--json",
    inputType,
    statement,
  ], {
    cwd: workerRoot,
    maxBuffer: 2 * 1024 * 1024,
  });
  return JSON.parse(stdout) as D1ExecutionResult[];
}

test("local D1 enforces idempotency uniqueness, stale claims, and captured-payment persistence", {
  skip: !existsSync(wranglerScript),
}, async () => {
  const persistPath = mkdtempSync(join(tmpdir(), "judo-payment-orders-d1-"));
  const idempotencyKey = "123e4567-e89b-42d3-a456-426614174000";

  try {
    await executeLocalD1(
      persistPath,
      join(workerRoot, "migrations", "0001_baseline.sql"),
      "--file",
    );
    await executeLocalD1(
      persistPath,
      join(workerRoot, "migrations", "0002_customer_entitlements.sql"),
      "--file",
    );
    await executeLocalD1(
      persistPath,
      join(workerRoot, "migrations", "0003_server_managed_payment_recovery.sql"),
      "--file",
    );
    await executeLocalD1(
      persistPath,
      join(workerRoot, "migrations", "0004_audited_payment_order_resolution.sql"),
      "--file",
    );
    await executeLocalD1(
      persistPath,
      join(workerRoot, "migrations", "0005_processed_payment_refunds.sql"),
      "--file",
    );
    const staleClaim = (status: string) => `
      UPDATE payment_orders
      SET status = 'reconciling', updated_at = datetime('now')
      WHERE id = 'local-d1-stale-order'
        AND uid = 'local-d1-customer'
        AND plan_id = 'monthly'
        AND amount_paise = 8900
        AND currency = 'INR'
        AND status = '${status}'
        AND updated_at <= datetime('now', '-30 seconds')
    `;
    const d1Behavior = await executeLocalD1(persistPath, `
      INSERT INTO payment_orders (
        id, idempotency_key, uid, plan_id, amount_paise, currency, status,
        payment_status, active_attempt, updated_at
      ) VALUES (
        'local-d1-stale-order', '${idempotencyKey}', 'local-d1-customer',
        'monthly', 8900, 'INR', 'creating', 'uncertain', 1, datetime('now', '-90 seconds')
      );
      ${staleClaim("creating")};
      SELECT changes() AS changes;
      ${staleClaim("reconciling")};
      SELECT changes() AS changes;
      SELECT id, status FROM payment_orders WHERE id = 'local-d1-stale-order'
    `);
    assert.equal(d1Behavior.at(-4)?.results[0]?.changes, 1);
    assert.equal(d1Behavior.at(-2)?.results[0]?.changes, 0);
    assert.deepEqual(d1Behavior.at(-1)?.results, [{
      id: "local-d1-stale-order",
      status: "reconciling",
    }]);

    const capturedLifecycle = await executeLocalD1(persistPath, `
      INSERT INTO payment_orders (
        id, idempotency_key, uid, plan_id, razorpay_order_id, amount_paise,
        currency, status, payment_status, active_attempt
      ) VALUES (
        'local-d1-captured-order', '323e4567-e89b-42d3-a456-426614174000',
        'local-d1-captured-customer', 'monthly', 'order_local_d1_captured', 8900,
        'INR', 'created', 'created', 1
      );
      INSERT INTO payment_records (
        id, razorpay_payment_id, razorpay_order_id, uid, plan_id,
        amount_paise, currency, status
      )
      SELECT
        'local-d1-record', 'pay_local_d1_captured', 'order_local_d1_captured',
        'local-d1-captured-customer', 'monthly', 8900, 'INR', 'captured'
      WHERE EXISTS (
        SELECT 1 FROM payment_orders
        WHERE id = 'local-d1-captured-order'
          AND idempotency_key = '323e4567-e89b-42d3-a456-426614174000'
          AND uid = 'local-d1-captured-customer' AND plan_id = 'monthly'
          AND amount_paise = 8900 AND currency = 'INR'
          AND razorpay_order_id = 'order_local_d1_captured'
          AND active_attempt = 1
          AND payment_status NOT IN ('refunded', 'expired')
      )
      ON CONFLICT(razorpay_payment_id) DO NOTHING;
      INSERT INTO customer_entitlements (
        id, uid, plan_id, status, starts_at_ms, expires_at_ms,
        source, source_reference
      )
      SELECT
        'local-d1-entitlement', 'local-d1-captured-customer', 'monthly', 'active',
        1768435200000, 1771113600000, 'razorpay', 'pay_local_d1_captured'
      WHERE EXISTS (
        SELECT 1 FROM payment_records
        WHERE razorpay_payment_id = 'pay_local_d1_captured'
          AND razorpay_order_id = 'order_local_d1_captured'
          AND uid = 'local-d1-captured-customer' AND plan_id = 'monthly'
          AND amount_paise = 8900 AND currency = 'INR' AND status = 'captured'
      )
      AND EXISTS (
        SELECT 1 FROM payment_orders
        WHERE id = 'local-d1-captured-order'
          AND idempotency_key = '323e4567-e89b-42d3-a456-426614174000'
          AND uid = 'local-d1-captured-customer' AND plan_id = 'monthly'
          AND amount_paise = 8900 AND currency = 'INR'
          AND razorpay_order_id = 'order_local_d1_captured'
          AND active_attempt = 1
          AND payment_status NOT IN ('refunded', 'expired')
      )
      ON CONFLICT(source, source_reference) DO NOTHING;
      UPDATE payment_orders
      SET payment_status = 'verified', active_attempt = 0, updated_at = datetime('now')
      WHERE id = 'local-d1-captured-order'
        AND idempotency_key = '323e4567-e89b-42d3-a456-426614174000'
        AND uid = 'local-d1-captured-customer' AND plan_id = 'monthly'
        AND amount_paise = 8900 AND currency = 'INR'
        AND razorpay_order_id = 'order_local_d1_captured'
        AND active_attempt = 1
        AND payment_status NOT IN ('refunded', 'expired')
        AND EXISTS (
          SELECT 1 FROM payment_records
          WHERE razorpay_payment_id = 'pay_local_d1_captured'
            AND razorpay_order_id = 'order_local_d1_captured'
            AND uid = 'local-d1-captured-customer' AND plan_id = 'monthly'
            AND amount_paise = 8900 AND currency = 'INR' AND status = 'captured'
        )
        AND EXISTS (
          SELECT 1 FROM customer_entitlements
          WHERE source = 'razorpay' AND source_reference = 'pay_local_d1_captured'
            AND uid = 'local-d1-captured-customer' AND plan_id = 'monthly' AND status = 'active'
        );
      INSERT INTO webhook_events (event_id, event_type)
      SELECT 'evt_local_d1_capture', 'payment.captured'
      WHERE EXISTS (
        SELECT 1 FROM payment_orders
        WHERE id = 'local-d1-captured-order'
            AND idempotency_key = '323e4567-e89b-42d3-a456-426614174000'
            AND uid = 'local-d1-captured-customer' AND plan_id = 'monthly'
            AND amount_paise = 8900 AND currency = 'INR'
            AND razorpay_order_id = 'order_local_d1_captured'
            AND payment_status = 'verified' AND active_attempt = 0
      )
      AND EXISTS (
        SELECT 1 FROM payment_records
        WHERE razorpay_payment_id = 'pay_local_d1_captured'
            AND razorpay_order_id = 'order_local_d1_captured'
            AND uid = 'local-d1-captured-customer' AND plan_id = 'monthly'
            AND amount_paise = 8900 AND currency = 'INR' AND status = 'captured'
      )
      AND EXISTS (
        SELECT 1 FROM customer_entitlements
        WHERE source = 'razorpay' AND source_reference = 'pay_local_d1_captured'
            AND uid = 'local-d1-captured-customer' AND plan_id = 'monthly' AND status = 'active'
      )
      ON CONFLICT(event_id) DO NOTHING;
      SELECT id, uid, plan_id, razorpay_order_id, amount_paise, currency,
        payment_status, active_attempt
      FROM payment_orders WHERE id = 'local-d1-captured-order';
      SELECT razorpay_payment_id, razorpay_order_id, uid, plan_id,
        amount_paise, currency, status
      FROM payment_records WHERE razorpay_payment_id = 'pay_local_d1_captured';
      SELECT uid, plan_id, status, source, source_reference
      FROM customer_entitlements WHERE source_reference = 'pay_local_d1_captured';
      SELECT event_id, event_type FROM webhook_events WHERE event_id = 'evt_local_d1_capture';
    `);
    assert.deepEqual(capturedLifecycle.at(-4)?.results, [{
      id: "local-d1-captured-order",
      uid: "local-d1-captured-customer",
      plan_id: "monthly",
      razorpay_order_id: "order_local_d1_captured",
      amount_paise: 8900,
      currency: "INR",
      payment_status: "verified",
      active_attempt: 0,
    }]);
    assert.deepEqual(capturedLifecycle.at(-3)?.results, [{
      razorpay_payment_id: "pay_local_d1_captured",
      razorpay_order_id: "order_local_d1_captured",
      uid: "local-d1-captured-customer",
      plan_id: "monthly",
      amount_paise: 8900,
      currency: "INR",
      status: "captured",
    }]);
    assert.deepEqual(capturedLifecycle.at(-2)?.results, [{
      uid: "local-d1-captured-customer",
      plan_id: "monthly",
      status: "active",
      source: "razorpay",
      source_reference: "pay_local_d1_captured",
    }]);
    assert.deepEqual(capturedLifecycle.at(-1)?.results, [{
      event_id: "evt_local_d1_capture",
      event_type: "payment.captured",
    }]);

    const operatorResolution = await executeLocalD1(persistPath, `
      INSERT INTO payment_orders (
        id, idempotency_key, uid, plan_id, razorpay_order_id, amount_paise,
        currency, status, payment_status, active_attempt
      ) VALUES (
        'local-d1-review-order', '423e4567-e89b-42d3-a456-426614174000',
        'local-d1-review-customer', 'monthly', 'order_local_d1_review', 8900,
        'INR', 'created', 'uncertain', 1
      );
      INSERT INTO payment_order_resolutions (
        id, payment_order_id, idempotency_key, razorpay_order_id, uid, plan_id,
        amount_paise, currency, provider_terminal_state,
        provider_evidence_reference, operator_uid, operator_role
      )
      SELECT
        'local-d1-resolution', 'local-d1-review-order',
        '423e4567-e89b-42d3-a456-426614174000', 'order_local_d1_review',
        'local-d1-review-customer', 'monthly', 8900, 'INR', 'expired',
        'provider-case-2026-456', 'local-d1-operator', 'admin'
      WHERE EXISTS (
        SELECT 1 FROM payment_orders
        WHERE id = 'local-d1-review-order'
          AND idempotency_key = '423e4567-e89b-42d3-a456-426614174000'
          AND razorpay_order_id = 'order_local_d1_review'
          AND uid = 'local-d1-review-customer' AND plan_id = 'monthly'
          AND amount_paise = 8900 AND currency = 'INR'
          AND active_attempt = 1
          AND payment_status IN ('created', 'payment_pending', 'failed', 'uncertain')
      )
      AND NOT EXISTS (
        SELECT 1 FROM payment_records WHERE razorpay_order_id = 'order_local_d1_review'
      )
      ON CONFLICT(payment_order_id) DO NOTHING;
      UPDATE payment_orders
      SET status = 'expired', payment_status = 'expired',
        active_attempt = 0, updated_at = datetime('now')
      WHERE id = 'local-d1-review-order'
        AND idempotency_key = '423e4567-e89b-42d3-a456-426614174000'
        AND razorpay_order_id = 'order_local_d1_review'
        AND uid = 'local-d1-review-customer' AND plan_id = 'monthly'
        AND amount_paise = 8900 AND currency = 'INR'
        AND active_attempt = 1
        AND payment_status IN ('created', 'payment_pending', 'failed', 'uncertain')
        AND NOT EXISTS (
          SELECT 1 FROM payment_records WHERE razorpay_order_id = 'order_local_d1_review'
        )
        AND EXISTS (
          SELECT 1 FROM payment_order_resolutions
          WHERE id = 'local-d1-resolution'
            AND payment_order_id = 'local-d1-review-order'
            AND idempotency_key = '423e4567-e89b-42d3-a456-426614174000'
            AND razorpay_order_id = 'order_local_d1_review'
            AND uid = 'local-d1-review-customer' AND plan_id = 'monthly'
            AND amount_paise = 8900 AND currency = 'INR'
            AND provider_terminal_state = 'expired'
            AND provider_evidence_reference = 'provider-case-2026-456'
            AND operator_uid = 'local-d1-operator' AND operator_role = 'admin'
        );
      SELECT id, status, payment_status, active_attempt
      FROM payment_orders WHERE id = 'local-d1-review-order';
      SELECT payment_order_id, razorpay_order_id, provider_terminal_state,
        provider_evidence_reference, operator_uid, operator_role
      FROM payment_order_resolutions WHERE id = 'local-d1-resolution';
    `);
    assert.deepEqual(operatorResolution.at(-2)?.results, [{
      id: "local-d1-review-order",
      status: "expired",
      payment_status: "expired",
      active_attempt: 0,
    }]);
    assert.deepEqual(operatorResolution.at(-1)?.results, [{
      payment_order_id: "local-d1-review-order",
      razorpay_order_id: "order_local_d1_review",
      provider_terminal_state: "expired",
      provider_evidence_reference: "provider-case-2026-456",
      operator_uid: "local-d1-operator",
      operator_role: "admin",
    }]);

    const capturedOrderBlock = await executeLocalD1(persistPath, `
      INSERT INTO payment_orders (
        id, idempotency_key, uid, plan_id, razorpay_order_id, amount_paise,
        currency, status, payment_status, active_attempt
      ) VALUES (
        'local-d1-blocked-order', '523e4567-e89b-42d3-a456-426614174000',
        'local-d1-blocked-customer', 'monthly', 'order_local_d1_blocked', 8900,
        'INR', 'created', 'uncertain', 1
      );
      INSERT INTO payment_records (
        id, razorpay_payment_id, razorpay_order_id, uid, plan_id,
        amount_paise, currency, status
      ) VALUES (
        'local-d1-blocked-record', 'pay_local_d1_blocked',
        'order_local_d1_blocked', 'local-d1-blocked-customer',
        'monthly', 8900, 'INR', 'captured'
      );
      INSERT INTO payment_order_resolutions (
        id, payment_order_id, idempotency_key, razorpay_order_id, uid, plan_id,
        amount_paise, currency, provider_terminal_state,
        provider_evidence_reference, operator_uid, operator_role
      )
      SELECT
        'local-d1-blocked-resolution', 'local-d1-blocked-order',
        '523e4567-e89b-42d3-a456-426614174000', 'order_local_d1_blocked',
        'local-d1-blocked-customer', 'monthly', 8900, 'INR', 'expired',
        'provider-case-2026-789', 'local-d1-operator', 'admin'
      WHERE EXISTS (
        SELECT 1 FROM payment_orders
        WHERE id = 'local-d1-blocked-order'
          AND idempotency_key = '523e4567-e89b-42d3-a456-426614174000'
          AND razorpay_order_id = 'order_local_d1_blocked'
          AND uid = 'local-d1-blocked-customer' AND plan_id = 'monthly'
          AND amount_paise = 8900 AND currency = 'INR'
          AND active_attempt = 1
          AND payment_status IN ('created', 'payment_pending', 'failed', 'uncertain')
      )
      AND NOT EXISTS (
        SELECT 1 FROM payment_records WHERE razorpay_order_id = 'order_local_d1_blocked'
      )
      ON CONFLICT(payment_order_id) DO NOTHING;
      UPDATE payment_orders
      SET status = 'expired', payment_status = 'expired',
        active_attempt = 0, updated_at = datetime('now')
      WHERE id = 'local-d1-blocked-order'
        AND active_attempt = 1
        AND NOT EXISTS (
          SELECT 1 FROM payment_records WHERE razorpay_order_id = 'order_local_d1_blocked'
        )
        AND EXISTS (
          SELECT 1 FROM payment_order_resolutions
          WHERE payment_order_id = 'local-d1-blocked-order'
        );
      SELECT id, status, payment_status, active_attempt
      FROM payment_orders WHERE id = 'local-d1-blocked-order';
      SELECT COUNT(*) AS resolutions
      FROM payment_order_resolutions
      WHERE payment_order_id = 'local-d1-blocked-order';
    `);
    assert.deepEqual(capturedOrderBlock.at(-2)?.results, [{
      id: "local-d1-blocked-order",
      status: "created",
      payment_status: "uncertain",
      active_attempt: 1,
    }]);
    assert.deepEqual(capturedOrderBlock.at(-1)?.results, [{ resolutions: 0 }]);

    await assert.rejects(
      executeLocalD1(persistPath, `
        INSERT INTO payment_orders (
          id, idempotency_key, uid, plan_id, amount_paise, currency,
          status, payment_status, active_attempt
        ) VALUES (
          'local-d1-second-active-order', '223e4567-e89b-42d3-a456-426614174000',
          'local-d1-customer', 'yearly', 49900, 'INR', 'creating', 'uncertain', 1
        )
      `),
      (error: Error & { stdout?: string; stderr?: string }) => {
        assert.match(
          `${error.message}\n${error.stdout ?? ""}\n${error.stderr ?? ""}`,
          /UNIQUE constraint failed/i,
        );
        return true;
      },
    );

    await assert.rejects(
      executeLocalD1(persistPath, `
        INSERT INTO payment_orders (
          id, idempotency_key, uid, plan_id, amount_paise, currency, status
        ) VALUES (
          'local-d1-duplicate-order', '${idempotencyKey}', 'local-d1-customer',
          'monthly', 8900, 'INR', 'creating'
        )
      `),
      (error: Error & { stdout?: string; stderr?: string }) => {
        assert.match(
          `${error.message}\n${error.stdout ?? ""}\n${error.stderr ?? ""}`,
          /UNIQUE constraint failed/i,
        );
        return true;
      },
    );
  } finally {
    rmSync(persistPath, { recursive: true, force: true });
  }
});
