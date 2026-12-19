import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createServer } from "node:net";
import { join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const execFileAsync = promisify(execFile);
const workerRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const wranglerScript = join(workerRoot, "node_modules", "wrangler", "bin", "wrangler.js");
const databaseName = "judo-payment-api-concurrency-test";
const localCustomerWebhookSecret = "local-concurrency-webhook-secret";
const localRazorpayKeySecret = "local-concurrency-key-secret";
const paymentAmount = 8_900;
const paymentCurrency = "INR";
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
];

interface D1ExecutionResult {
  results: Array<Record<string, unknown>>;
  success: boolean;
}

interface PaymentFixture {
  orderId: string;
  providerOrderId: string;
  paymentId: string;
  uid: string;
  idempotencyKey: string;
}

interface PaymentState {
  payment_record_count: number;
  payment_status: string | null;
  payment_amount: number | null;
  order_status: string | null;
  order_amount: number | null;
  active_attempt: number | null;
  entitlement_count: number;
  active_entitlement_count: number;
  entitlement_status: string | null;
  refund_count: number;
  refund_total: number;
}

interface LocalWorker {
  baseUrl: string;
  executeSql(sql: string): Promise<D1ExecutionResult[]>;
  stop(): Promise<void>;
}

function testEnvironment(home: string): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
    ...(process.env.ComSpec ? { ComSpec: process.env.ComSpec } : {}),
    HOME: home,
    USERPROFILE: home,
    TMPDIR: home,
    TEMP: home,
    TMP: home,
    XDG_CONFIG_HOME: join(home, "xdg-config"),
    CI: "1",
    NO_COLOR: "1",
    NO_UPDATE_NOTIFIER: "1",
    WRANGLER_SEND_METRICS: "false",
  };
}

function relativeConfigPath(from: string, to: string): string {
  return relative(from, to).split(sep).join("/");
}

async function findAvailablePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolveListen);
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Could not allocate a local Worker test port.");
  }
  await new Promise<void>((resolveClose, reject) => {
    server.close((error) => error ? reject(error) : resolveClose());
  });
  return address.port;
}

async function signWebhookBody(body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(localCustomerWebhookSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)),
  );
  return Array.from(signature, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function signedWebhookRequest(
  baseUrl: string,
  eventId: string,
  payload: Record<string, unknown>,
): Promise<Request> {
  const body = JSON.stringify(payload);
  return new Request(`${baseUrl}/v1/webhooks/razorpay`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-razorpay-event-id": eventId,
      "x-razorpay-signature": await signWebhookBody(body),
    },
    body,
  });
}

function capturePayload(
  payment: PaymentFixture,
  createdAtSeconds = Math.floor(Date.now() / 1_000),
): Record<string, unknown> {
  return {
    event: "payment.captured",
    created_at: createdAtSeconds,
    payload: {
      payment: {
        entity: {
          id: payment.paymentId,
          order_id: payment.providerOrderId,
          amount: paymentAmount,
          currency: paymentCurrency,
          status: "captured",
          captured: true,
        },
      },
    },
  };
}

function refundPayload(
  payment: PaymentFixture,
  refundId: string,
  refundAmount: number,
  totalRefunded: number,
  createdAtSeconds = Math.floor(Date.now() / 1_000),
): Record<string, unknown> {
  const fullyRefunded = totalRefunded === paymentAmount;
  return {
    event: "refund.processed",
    created_at: createdAtSeconds,
    payload: {
      refund: {
        entity: {
          entity: "refund",
          id: refundId,
          payment_id: payment.paymentId,
          amount: refundAmount,
          currency: paymentCurrency,
          status: "processed",
        },
      },
      payment: {
        entity: {
          id: payment.paymentId,
          order_id: payment.providerOrderId,
          amount: paymentAmount,
          currency: paymentCurrency,
          status: fullyRefunded ? "refunded" : "captured",
          captured: true,
          amount_refunded: totalRefunded,
          refund_status: fullyRefunded ? "full" : "partial",
        },
      },
    },
  };
}

async function startLocalWorker(tempRoot: string): Promise<LocalWorker> {
  const configPath = join(tempRoot, "wrangler.jsonc");
  const persistPath = join(tempRoot, "d1-state");
  const config = {
    name: databaseName,
    main: relativeConfigPath(tempRoot, join(workerRoot, "src", "index.ts")),
    compatibility_date: "2026-11-29",
    vars: {
      RAZORPAY_KEY_ID: "rzp_test_local_concurrency",
      RAZORPAY_KEY_SECRET: localRazorpayKeySecret,
      RAZORPAY_WEBHOOK_SECRET: localCustomerWebhookSecret,
    },
    d1_databases: [{
      binding: "DB",
      database_name: databaseName,
      database_id: "00000000-0000-0000-0000-000000000001",
      migrations_dir: relativeConfigPath(tempRoot, join(workerRoot, "migrations")),
      remote: false,
    }],
  };
  writeFileSync(configPath, JSON.stringify(config), "utf8");

  const env = testEnvironment(tempRoot);
  const runWrangler = async (args: string[]) => {
    const result = await execFileAsync(process.execPath, [
      wranglerScript,
      "--config",
      configPath,
      ...args,
    ], {
      cwd: tempRoot,
      env,
      maxBuffer: 8 * 1024 * 1024,
      timeout: 60_000,
    });
    return result.stdout.trim();
  };
  const migrationSql = migrationFiles
    .map((migration) => readFileSync(join(workerRoot, "migrations", migration), "utf8"))
    .join("\n");
  await runWrangler([
    "d1",
    "execute",
    databaseName,
    "--local",
    "--persist-to",
    persistPath,
    "--command",
    migrationSql,
  ]);

  const port = await findAvailablePort();
  const child = spawn(process.execPath, [
    wranglerScript,
    "--config",
    configPath,
    "dev",
    "--local",
    "--persist-to",
    persistPath,
    "--ip",
    "127.0.0.1",
    "--port",
    String(port),
    "--inspector-port",
    "0",
    "--log-level",
    "error",
  ], {
    cwd: tempRoot,
    env,
    stdio: ["ignore", "ignore", "pipe"],
  });
  let capturedStderr = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    capturedStderr = `${capturedStderr}${chunk.toString()}`.slice(-8_000);
  });
  const exitPromise = new Promise<void>((resolveExit) => {
    child.once("exit", () => resolveExit());
  });
  const stop = async () => {
    child.stderr?.destroy();
    if (child.exitCode !== null || child.signalCode !== null) {
      return;
    }
    if (process.platform === "win32" && child.pid) {
      await execFileAsync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        timeout: 3_000,
      }).catch(() => {});
      if (child.exitCode === null && child.signalCode === null) {
        child.kill();
      }
      await Promise.race([
        exitPromise,
        new Promise<void>((resolveTimeout) => setTimeout(resolveTimeout, 3_000)),
      ]);
      child.unref();
      return;
    }
    child.kill("SIGTERM");
    await Promise.race([
      exitPromise,
      new Promise<void>((resolveTimeout) => setTimeout(resolveTimeout, 5_000)),
    ]);
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await exitPromise;
    }
  };

  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Local Wrangler Worker stopped during startup: ${capturedStderr}`);
    }
    try {
      await fetch(baseUrl, { signal: AbortSignal.timeout(1_000) });
      return {
        baseUrl,
        executeSql: async (sql) => JSON.parse(await runWrangler([
          "d1",
          "execute",
          databaseName,
          "--local",
          "--persist-to",
          persistPath,
          "--json",
          "--command",
          sql,
        ])) as D1ExecutionResult[],
        stop,
      };
    } catch {
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 150));
    }
  }
  await stop();
  throw new Error(`Local Wrangler Worker did not become ready: ${capturedStderr}`);
}

function sqlText(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function makePaymentFixture(suffix: string): PaymentFixture {
  return {
    orderId: `payment-order-${suffix}`,
    providerOrderId: `order_${suffix}`,
    paymentId: `pay_${suffix}`,
    uid: `customer_${suffix}`,
    idempotencyKey: `idempotency_${suffix}`,
  };
}

function insertPaymentSql(payment: PaymentFixture): string {
  return `
    INSERT INTO payment_orders (
      id, idempotency_key, uid, plan_id, razorpay_order_id, amount_paise,
      currency, status, payment_status, active_attempt
    ) VALUES (
      ${sqlText(payment.orderId)}, ${sqlText(payment.idempotencyKey)},
      ${sqlText(payment.uid)}, 'monthly', ${sqlText(payment.providerOrderId)},
      ${paymentAmount}, '${paymentCurrency}', 'created', 'created', 1
    );
  `;
}

async function seedPayment(worker: LocalWorker, payment: PaymentFixture): Promise<void> {
  await worker.executeSql(insertPaymentSql(payment));
}

async function postEventsConcurrently(
  worker: LocalWorker,
  events: Array<{ eventId: string; payload: Record<string, unknown> }>,
): Promise<Response[]> {
  const requests = await Promise.all(events.map(({ eventId, payload }) =>
    signedWebhookRequest(worker.baseUrl, eventId, payload)));
  return Promise.all(requests.map((request) => fetch(request.url, request)));
}

async function sendEvent(
  worker: LocalWorker,
  eventId: string,
  payload: Record<string, unknown>,
): Promise<Response> {
  const request = await signedWebhookRequest(worker.baseUrl, eventId, payload);
  return fetch(request.url, request);
}

async function retryUntilAcknowledged(
  initialResponse: Response,
  worker: LocalWorker,
  eventId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  let response = initialResponse;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (response.status === 200) {
      return;
    }
    assert.ok(
      response.status === 409 || response.status === 503,
      `unexpected webhook response status ${response.status}`,
    );
    response = await sendEvent(worker, eventId, payload);
  }
  assert.equal(response.status, 200, `event ${eventId} should succeed after retry`);
}

async function readPaymentSnapshot(
  worker: LocalWorker,
  payment: PaymentFixture,
  eventIds: string[],
  afterSnapshotSql = "",
): Promise<{
  state: PaymentState;
  events: Array<{ event_id: string; event_type: string }>;
}> {
  const ids = eventIds.map(sqlText).join(", ");
  const results = await worker.executeSql(`
    SELECT
      (SELECT COUNT(*) FROM payment_records
        WHERE razorpay_payment_id = ${sqlText(payment.paymentId)}) AS payment_record_count,
      (SELECT status FROM payment_records
        WHERE razorpay_payment_id = ${sqlText(payment.paymentId)}) AS payment_status,
      (SELECT amount_paise FROM payment_records
        WHERE razorpay_payment_id = ${sqlText(payment.paymentId)}) AS payment_amount,
      (SELECT payment_status FROM payment_orders
        WHERE id = ${sqlText(payment.orderId)}) AS order_status,
      (SELECT amount_paise FROM payment_orders
        WHERE id = ${sqlText(payment.orderId)}) AS order_amount,
      (SELECT active_attempt FROM payment_orders
        WHERE id = ${sqlText(payment.orderId)}) AS active_attempt,
      (SELECT COUNT(*) FROM customer_entitlements
        WHERE source = 'razorpay' AND source_reference = ${sqlText(payment.paymentId)})
        AS entitlement_count,
      (SELECT COUNT(*) FROM customer_entitlements
        WHERE source = 'razorpay' AND source_reference = ${sqlText(payment.paymentId)}
          AND status = 'active') AS active_entitlement_count,
      (SELECT status FROM customer_entitlements
        WHERE source = 'razorpay' AND source_reference = ${sqlText(payment.paymentId)})
        AS entitlement_status,
      (SELECT COUNT(*) FROM payment_refunds
        WHERE razorpay_payment_id = ${sqlText(payment.paymentId)}) AS refund_count,
      (SELECT COALESCE(SUM(amount_paise), 0) FROM payment_refunds
        WHERE razorpay_payment_id = ${sqlText(payment.paymentId)}) AS refund_total
    ;
    SELECT event_id, event_type FROM webhook_events
    WHERE event_id IN (${ids}) ORDER BY event_id
    ;
    ${afterSnapshotSql}
  `);
  const row = results[0]?.results[0];
  assert.ok(row, "D1 state query should return one row");
  return {
    state: row as unknown as PaymentState,
    events: (results[1]?.results ?? []) as unknown as Array<{
      event_id: string;
      event_type: string;
    }>,
  };
}

async function capturePayment(
  worker: LocalWorker,
  payment: PaymentFixture,
  eventId: string,
): Promise<Response> {
  return sendEvent(worker, eventId, capturePayload(payment));
}

async function refundPayment(
  worker: LocalWorker,
  payment: PaymentFixture,
  eventId: string,
  refundId: string,
  refundAmount: number,
  totalRefunded: number,
): Promise<Response> {
  return sendEvent(
    worker,
    eventId,
    refundPayload(payment, refundId, refundAmount, totalRefunded),
  );
}

test("Worker capture/refund concurrency preserves D1 state and retries", {
  timeout: 180_000,
}, async (t) => {
  const tempRoot = mkdtempSync(join(tmpdir(), "judo-worker-concurrency-"));
  let worker: LocalWorker | undefined;
  try {
    worker = await startLocalWorker(tempRoot);

    await t.test("duplicate capture events create one entitlement", async () => {
      const payment = makePaymentFixture("duplicatecapture");
      const captureEventId = "evt_duplicate_capture";
      await seedPayment(worker!, payment);
      const payload = capturePayload(payment);
      const responses = await postEventsConcurrently(worker!, [
        { eventId: captureEventId, payload },
        { eventId: captureEventId, payload },
      ]);
      await Promise.all(responses.map((response) =>
        retryUntilAcknowledged(response, worker!, captureEventId, payload)));

      const snapshot = await readPaymentSnapshot(worker!, payment, [captureEventId]);
      assert.deepEqual(snapshot.state, {
        payment_record_count: 1,
        payment_status: "captured",
        payment_amount: paymentAmount,
        order_status: "verified",
        order_amount: paymentAmount,
        active_attempt: 0,
        entitlement_count: 1,
        active_entitlement_count: 1,
        entitlement_status: "active",
        refund_count: 0,
        refund_total: 0,
      });
      assert.deepEqual(snapshot.events, [{
        event_id: captureEventId,
        event_type: "payment.captured",
      }]);
    });

    await t.test("duplicate full-refund events count once and revoke access", async () => {
      const payment = makePaymentFixture("duplicaterefund");
      const captureEventId = "evt_duplicate_refund_capture";
      const refundEventId = "evt_duplicate_refund";
      const refundId = "rfnd_duplicaterefund";
      await seedPayment(worker!, payment);
      assert.equal((await capturePayment(worker!, payment, captureEventId)).status, 200);

      const payload = refundPayload(payment, refundId, paymentAmount, paymentAmount);
      const responses = await postEventsConcurrently(worker!, [
        { eventId: refundEventId, payload },
        { eventId: refundEventId, payload },
      ]);
      await Promise.all(responses.map((response) =>
        retryUntilAcknowledged(response, worker!, refundEventId, payload)));

      const snapshot = await readPaymentSnapshot(
        worker!,
        payment,
        [captureEventId, refundEventId],
      );
      assert.deepEqual(snapshot.state, {
        payment_record_count: 1,
        payment_status: "refunded",
        payment_amount: paymentAmount,
        order_status: "refunded",
        order_amount: paymentAmount,
        active_attempt: 0,
        entitlement_count: 1,
        active_entitlement_count: 0,
        entitlement_status: "revoked",
        refund_count: 1,
        refund_total: paymentAmount,
      });
      assert.deepEqual(snapshot.events, [
        { event_id: refundEventId, event_type: "refund.processed" },
        { event_id: captureEventId, event_type: "payment.captured" },
      ]);
    });

    await t.test("capture racing with a full refund retries to a revoked final state", async () => {
      const payment = makePaymentFixture("capturefullrace");
      const captureEventId = "evt_capture_full_race";
      const refundEventId = "evt_full_race_refund";
      const refundId = "rfnd_capturefullrace";
      await seedPayment(worker!, payment);
      const capture = capturePayload(payment);
      const refund = refundPayload(payment, refundId, paymentAmount, paymentAmount);
      const [captureResponse, refundResponse] = await postEventsConcurrently(worker!, [
        { eventId: captureEventId, payload: capture },
        { eventId: refundEventId, payload: refund },
      ]);

      await retryUntilAcknowledged(captureResponse, worker!, captureEventId, capture);
      await retryUntilAcknowledged(refundResponse, worker!, refundEventId, refund);
      const snapshot = await readPaymentSnapshot(
        worker!,
        payment,
        [captureEventId, refundEventId],
      );
      assert.deepEqual(snapshot.state, {
        payment_record_count: 1,
        payment_status: "refunded",
        payment_amount: paymentAmount,
        order_status: "refunded",
        order_amount: paymentAmount,
        active_attempt: 0,
        entitlement_count: 1,
        active_entitlement_count: 0,
        entitlement_status: "revoked",
        refund_count: 1,
        refund_total: paymentAmount,
      });
      assert.deepEqual(snapshot.events, [
        { event_id: captureEventId, event_type: "payment.captured" },
        { event_id: refundEventId, event_type: "refund.processed" },
      ]);
    });

    await t.test("capture racing with a partial refund preserves access and exact totals", async () => {
      const payment = makePaymentFixture("capturepartialrace");
      const captureEventId = "evt_capture_partial_race";
      const refundEventId = "evt_partial_race_refund";
      const refundId = "rfnd_capturepartialrace";
      const partialAmount = 2_500;
      await seedPayment(worker!, payment);
      const capture = capturePayload(payment);
      const refund = refundPayload(payment, refundId, partialAmount, partialAmount);
      const [captureResponse, refundResponse] = await postEventsConcurrently(worker!, [
        { eventId: captureEventId, payload: capture },
        { eventId: refundEventId, payload: refund },
      ]);

      await retryUntilAcknowledged(captureResponse, worker!, captureEventId, capture);
      await retryUntilAcknowledged(refundResponse, worker!, refundEventId, refund);
      const snapshot = await readPaymentSnapshot(
        worker!,
        payment,
        [captureEventId, refundEventId],
      );
      assert.deepEqual(snapshot.state, {
        payment_record_count: 1,
        payment_status: "captured",
        payment_amount: paymentAmount,
        order_status: "verified",
        order_amount: paymentAmount,
        active_attempt: 0,
        entitlement_count: 1,
        active_entitlement_count: 1,
        entitlement_status: "active",
        refund_count: 1,
        refund_total: partialAmount,
      });
      assert.deepEqual(snapshot.events, [
        { event_id: captureEventId, event_type: "payment.captured" },
        { event_id: refundEventId, event_type: "refund.processed" },
      ]);
    });

    await t.test("silently skipped concurrent capture writes are not acknowledged and recover", async () => {
      const payment = makePaymentFixture("skipconcurrentcapture");
      const captureEventId = "evt_skip_concurrent_capture";
      const refundEventId = "evt_skip_concurrent_refund";
      const refundId = "rfnd_skipconcurrentcapture";
      await worker!.executeSql(`
        ${insertPaymentSql(payment)}
        CREATE TRIGGER skip_concurrent_capture_entitlement
        BEFORE INSERT ON customer_entitlements
        WHEN NEW.source_reference = ${sqlText(payment.paymentId)}
        BEGIN SELECT RAISE(IGNORE); END;
      `);

      const capture = capturePayload(payment);
      const refund = refundPayload(payment, refundId, paymentAmount, paymentAmount);
      const [captureResponse, refundResponse] = await postEventsConcurrently(worker!, [
        { eventId: captureEventId, payload: capture },
        { eventId: refundEventId, payload: refund },
      ]);
      assert.ok([409, 503].includes(captureResponse.status));
      assert.ok([409, 503].includes(refundResponse.status));
      const incomplete = await readPaymentSnapshot(
        worker!,
        payment,
        [captureEventId, refundEventId],
        "DROP TRIGGER skip_concurrent_capture_entitlement;",
      );
      assert.equal(incomplete.state.entitlement_count, 0);
      assert.deepEqual(incomplete.events, []);
      await retryUntilAcknowledged(captureResponse, worker!, captureEventId, capture);
      await retryUntilAcknowledged(refundResponse, worker!, refundEventId, refund);
      const snapshot = await readPaymentSnapshot(
        worker!,
        payment,
        [captureEventId, refundEventId],
      );
      assert.deepEqual(snapshot.state, {
        payment_record_count: 1,
        payment_status: "refunded",
        payment_amount: paymentAmount,
        order_status: "refunded",
        order_amount: paymentAmount,
        active_attempt: 0,
        entitlement_count: 1,
        active_entitlement_count: 0,
        entitlement_status: "revoked",
        refund_count: 1,
        refund_total: paymentAmount,
      });
      assert.deepEqual(snapshot.events, [
        { event_id: captureEventId, event_type: "payment.captured" },
        { event_id: refundEventId, event_type: "refund.processed" },
      ]);
    });

    await t.test("concurrent refund database failures roll back and retry safely", async () => {
      const payment = makePaymentFixture("abortconcurrentrefund");
      const captureEventId = "evt_abort_concurrent_capture";
      const refundEventId = "evt_abort_concurrent_refund";
      const refundId = "rfnd_abortconcurrentrefund";
      await seedPayment(worker!, payment);
      assert.equal((await capturePayment(worker!, payment, captureEventId)).status, 200);
      await worker!.executeSql(`
        CREATE TRIGGER abort_concurrent_refund_insert
        BEFORE INSERT ON payment_refunds
        WHEN NEW.razorpay_refund_id = ${sqlText(refundId)}
        BEGIN SELECT RAISE(ABORT, 'local concurrency test failure'); END;
      `);

      const payload = refundPayload(payment, refundId, paymentAmount, paymentAmount);
      const failedResponses = await postEventsConcurrently(worker!, [
        { eventId: refundEventId, payload },
        { eventId: refundEventId, payload },
      ]);
      assert.ok(failedResponses.every((response) =>
        response.status === 409 || response.status === 503));
      const incomplete = await readPaymentSnapshot(
        worker!,
        payment,
        [refundEventId],
        "DROP TRIGGER abort_concurrent_refund_insert;",
      );
      assert.deepEqual(incomplete.state, {
        payment_record_count: 1,
        payment_status: "captured",
        payment_amount: paymentAmount,
        order_status: "verified",
        order_amount: paymentAmount,
        active_attempt: 0,
        entitlement_count: 1,
        active_entitlement_count: 1,
        entitlement_status: "active",
        refund_count: 0,
        refund_total: 0,
      });
      assert.deepEqual(incomplete.events, []);
      await Promise.all(failedResponses.map((response) =>
        retryUntilAcknowledged(response, worker!, refundEventId, payload)));
      const snapshot = await readPaymentSnapshot(worker!, payment, [refundEventId]);
      assert.deepEqual(snapshot.state, {
        payment_record_count: 1,
        payment_status: "refunded",
        payment_amount: paymentAmount,
        order_status: "refunded",
        order_amount: paymentAmount,
        active_attempt: 0,
        entitlement_count: 1,
        active_entitlement_count: 0,
        entitlement_status: "revoked",
        refund_count: 1,
        refund_total: paymentAmount,
      });
      assert.deepEqual(snapshot.events, [{
        event_id: refundEventId,
        event_type: "refund.processed",
      }]);
    });
  } finally {
    if (worker) {
      await worker.stop();
    }
    try {
      rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // Ignore transient Windows file locks on terminated workerd temp files.
    }
  }
});
