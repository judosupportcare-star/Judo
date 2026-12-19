import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createWorker } from "../src/index.ts";
import type { CustomerNotificationDatabase } from "../src/admin/customer-notifications.ts";
import type { FirebaseAdminIdentity } from "../src/auth/firebase-admin.ts";
import type { FirebaseCustomerIdentity } from "../src/auth/firebase-customer.ts";

type BoundStatement = {
  bind(...values: (string | number | null)[]): BoundStatement;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
};

class NotificationSqliteDatabase implements CustomerNotificationDatabase {
  private readonly sqlite = new DatabaseSync(":memory:");

  constructor() {
    this.sqlite.exec("PRAGMA foreign_keys = ON");
    const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
    for (const migration of [
      "0001_baseline.sql",
      "0002_customer_entitlements.sql",
      "0006_customer_reviews.sql",
      "0008_admin_management.sql",
      "0015_admin_planner_notifications.sql",
      "0018_customer_support_and_notifications.sql",
      "0019_first_game_review_lifecycle.sql",
      "0029_customer_notifications.sql",
      "0031_customer_marketing_email_preferences.sql",
      "0032_marketing_email_campaigns.sql",
    ]) {
      this.sqlite.exec(readFileSync(join(root, "migrations", migration), "utf8"));
    }
  }

  prepare(query: string) {
    const makeStatement = (values: (string | number | null)[] = []): BoundStatement => ({
      bind: (...nextValues) => makeStatement(nextValues),
      all: async <T>() => ({
        results: this.sqlite.prepare(query).all(...values) as T[],
      }),
      run: async () => ({
        meta: { changes: Number(this.sqlite.prepare(query).run(...values).changes) },
      }),
    });
    return makeStatement();
  }

  async batch(statements: Parameters<NonNullable<CustomerNotificationDatabase["batch"]>>[0]) {
    this.sqlite.exec("BEGIN IMMEDIATE");
    try {
      const results = [];
      for (const statement of statements) {
        results.push(await statement.run!());
      }
      this.sqlite.exec("COMMIT");
      return results;
    } catch (error) {
      this.sqlite.exec("ROLLBACK");
      throw error;
    }
  }

  seed(sql: string, ...values: (string | number | null)[]) {
    this.sqlite.prepare(sql).run(...values);
  }

  close() {
    this.sqlite.close();
  }
}

const nowMs = Date.parse("2026-12-04T12:00:00.000Z");
const adminIdentity: FirebaseAdminIdentity = {
  uid: "admin-1",
  email: "admin@example.com",
  role: "admin",
};

const profiles = [
  { uid: "customer-active", createdAtMs: nowMs - 5 * 24 * 60 * 60 * 1_000 },
  { uid: "customer-expired", createdAtMs: nowMs - 60 * 24 * 60 * 60 * 1_000 },
  { uid: "customer-trial", createdAtMs: nowMs - 12 * 24 * 60 * 60 * 1_000 },
  { uid: "customer-suspended", createdAtMs: nowMs - 90 * 24 * 60 * 60 * 1_000 },
];

function createWorkerForTest(
  database: NotificationSqliteDatabase,
  fetchImpl: typeof fetch = async () => new Response(null, { status: 200 }),
) {
  let generatedId = 0;
  const authenticateCustomer = async (request: Request): Promise<FirebaseCustomerIdentity> => ({
    uid: (request.headers.get("authorization") ?? "").replace("Bearer customer-", ""),
    email: "customer@example.com",
  });
  return createWorker(authenticateCustomer, {
    authenticateAdmin: async () => adminIdentity,
    fetchImpl,
    idGenerator: () => `notification-${++generatedId}`,
    now: () => nowMs,
  });
}

function createFirestoreFetch() {
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer admin-token");
    const url = new URL(String(input));
    assert.equal(url.pathname.endsWith("/documents/users"), true);
    const pageDocs = url.searchParams.has("pageToken") ? [] : profiles;
    return Response.json({
      documents: pageDocs.map((profile) => ({
        name: `projects/judo-20058/databases/(default)/documents/users/${profile.uid}`,
        fields: {
          createdAt: { timestampValue: new Date(profile.createdAtMs).toISOString() },
        },
      })),
    });
  };
}

function adminRequest(path: string, method = "GET", body?: unknown, idempotencyKey?: string) {
  const headers = new Headers({ authorization: "Bearer admin-token" });
  if (body) headers.set("content-type", "application/json");
  if (idempotencyKey) headers.set("idempotency-key", idempotencyKey);
  return new Request(`https://worker.test${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
}

function seedAudienceData(database: NotificationSqliteDatabase) {
  database.seed(
    "INSERT INTO customer_account_status (uid, status) VALUES (?, ?)",
    "customer-suspended",
    "suspended",
  );
  database.seed(
    `INSERT INTO customer_entitlements
      (id, uid, plan_id, status, starts_at_ms, expires_at_ms, source)
      VALUES (?, ?, ?, 'active', ?, ?, 'test')`,
    "active-entitlement",
    "customer-active",
    "monthly",
    nowMs - 10_000,
    nowMs + 86_400_000,
  );
  database.seed(
    `INSERT INTO customer_entitlements
      (id, uid, plan_id, status, starts_at_ms, expires_at_ms, source)
      VALUES (?, ?, ?, 'active', ?, ?, 'test')`,
    "expired-entitlement",
    "customer-expired",
    "quarterly",
    nowMs - 90 * 86_400_000,
    nowMs - 1_000,
  );
  database.seed(
    `INSERT INTO customer_first_game_reviews
      (uid, customer_email, access_type, plan_id, players_count, rounds_played, cards_completed)
      VALUES (?, ?, 'trial', 'free-trial', 2, 1, 1)`,
    "customer-trial",
    "trial@example.com",
  );
}

test("notification audience estimates use registered profiles and recorded subscription/account data", async () => {
  const database = new NotificationSqliteDatabase();
  try {
    seedAudienceData(database);
    const worker = createWorkerForTest(database, createFirestoreFetch());
    const expectedCounts = new Map([
      ["all_customers", 4],
      ["new_customers", 2],
      ["active_customers", 3],
      ["inactive_customers", 1],
      ["trial_users", 1],
      ["active_subscribers", 1],
      ["expired_subscribers", 1],
      ["subscription_plan&planId=monthly", 1],
    ]);

    for (const [selection, expected] of expectedCounts) {
      const response = await worker.fetch(adminRequest(
        `/v1/admin/customer-notifications/audience?audience=${selection}`,
      ), { DB: database });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { recipientCount: expected });
    }
  } finally {
    database.close();
  }
});

test("immediate notifications are private to each customer, idempotent, and mark as read", async () => {
  const database = new NotificationSqliteDatabase();
  try {
    seedAudienceData(database);
    const worker = createWorkerForTest(database, createFirestoreFetch());
    const body = {
      title: "JUDO update",
      message: "A private notification message.",
      audience: "all_customers",
      planId: null,
      plannedAtMs: null,
      type: "general_announcement",
    };
    const key = "123e4567-e89b-42d3-a456-426614174000";
    const send = () => worker.fetch(adminRequest(
      "/v1/admin/customer-notifications",
      "POST",
      body,
      key,
    ), { DB: database });
    const first = await send();
    assert.equal(first.status, 201);
    const firstBody = await first.json() as {
      job: { status: string; total_recipients: number; sent_count: number; failed_count: number };
      duplicate: boolean;
    };
    assert.equal(firstBody.job.status, "sent");
    assert.equal(firstBody.job.total_recipients, profiles.length);
    assert.equal(firstBody.job.sent_count, profiles.length);
    assert.equal(firstBody.job.failed_count, 0);

    const duplicate = await send();
    assert.equal(duplicate.status, 200);
    assert.equal((await duplicate.json() as { duplicate: boolean }).duplicate, true);
    const history = await database.prepare(
      "SELECT COUNT(*) AS count FROM customer_notification_jobs",
    ).bind().all<{ count: number }>();
    assert.equal(history.results[0].count, 1);

    const customerInbox = await worker.fetch(new Request(
      "https://worker.test/v1/customer/notifications",
      { headers: { authorization: "Bearer customer-customer-active" } },
    ), { DB: database });
    const inboxBody = await customerInbox.json() as { notifications: Array<{ id: string; read_at_ms: number | null }> };
    assert.equal(inboxBody.notifications.length, 1);
    assert.equal(inboxBody.notifications[0].read_at_ms, null);

    const markedRead = await worker.fetch(new Request(
      "https://worker.test/v1/customer/notifications",
      {
        method: "POST",
        headers: { authorization: "Bearer customer-customer-active", "content-type": "application/json" },
        body: JSON.stringify({ notificationIds: [inboxBody.notifications[0].id] }),
      },
    ), { DB: database });
    assert.deepEqual(await markedRead.json(), { markedRead: 1 });

    const otherCustomerInbox = await worker.fetch(new Request(
      "https://worker.test/v1/customer/notifications",
      { headers: { authorization: "Bearer customer-customer-expired" } },
    ), { DB: database });
    const otherBody = await otherCustomerInbox.json() as { notifications: Array<{ read_at_ms: number | null }> };
    assert.equal(otherBody.notifications[0].read_at_ms, null);

    const activeAudienceResponse = await worker.fetch(adminRequest(
      "/v1/admin/customer-notifications",
      "POST",
      { ...body, audience: "active_subscribers" },
      "123e4567-e89b-42d3-a456-426614174002",
    ), { DB: database });
    assert.equal(activeAudienceResponse.status, 201);
    const activeInbox = await worker.fetch(new Request(
      "https://worker.test/v1/customer/notifications",
      { headers: { authorization: "Bearer customer-customer-active" } },
    ), { DB: database });
    const activeInboxBody = await activeInbox.json() as { notifications: unknown[] };
    assert.equal(activeInboxBody.notifications.length, 2);
    const expiredInbox = await worker.fetch(new Request(
      "https://worker.test/v1/customer/notifications",
      { headers: { authorization: "Bearer customer-customer-expired" } },
    ), { DB: database });
    const expiredInboxBody = await expiredInbox.json() as { notifications: unknown[] };
    assert.equal(expiredInboxBody.notifications.length, 1);
  } finally {
    database.close();
  }
});

test("notification scheduling rejects past times without recording a job", async () => {
  const database = new NotificationSqliteDatabase();
  try {
    const worker = createWorkerForTest(database, createFirestoreFetch());
    const response = await worker.fetch(adminRequest(
      "/v1/admin/customer-notifications",
      "POST",
      {
        title: "Past notification",
        message: "This must not be scheduled.",
        audience: "all_customers",
        planId: null,
        plannedAtMs: nowMs - 1,
        type: "important_alert",
      },
      "123e4567-e89b-42d3-a456-426614174003",
    ), { DB: database });
    assert.equal(response.status, 400);
    const jobs = await database.prepare(
      "SELECT COUNT(*) AS count FROM customer_notification_jobs",
    ).bind().all<{ count: number }>();
    assert.equal(jobs.results[0].count, 0);
  } finally {
    database.close();
  }
});

test("future notifications remain scheduled until the Worker cron runs", async () => {
  const database = new NotificationSqliteDatabase();
  try {
    const worker = createWorkerForTest(database, createFirestoreFetch());
    const body = {
      title: "Scheduled JUDO update",
      message: "This appears after the planned time.",
      audience: "all_customers",
      planId: null,
      plannedAtMs: nowMs + 60_000,
      type: "game_update",
    };
    const created = await worker.fetch(adminRequest(
      "/v1/admin/customer-notifications",
      "POST",
      body,
      "123e4567-e89b-42d3-a456-426614174001",
    ), { DB: database });
    assert.equal(created.status, 201);
    assert.equal((await created.json() as { job: { status: string } }).job.status, "scheduled");

    let scheduledTask: Promise<unknown> | undefined;
    worker.scheduled(
      { scheduledTime: nowMs + 60_000 },
      { DB: database },
      { waitUntil(task) { scheduledTask = task; } },
    );
    await scheduledTask;
    const job = await database.prepare(
      "SELECT status, sent_count, total_recipients FROM customer_notification_jobs",
    ).bind().all<{ status: string; sent_count: number; total_recipients: number }>();
    assert.deepEqual({ ...job.results[0] }, {
      status: "sent",
      sent_count: profiles.length,
      total_recipients: profiles.length,
    });

  } finally {
    database.close();
  }
});

test("notification resends are separate and idempotent for a chosen recipient scope", async () => {
  const database = new NotificationSqliteDatabase();
  try {
    seedAudienceData(database);
    const worker = createWorkerForTest(database, createFirestoreFetch());
    const response = await worker.fetch(adminRequest(
      "/v1/admin/customer-notifications",
      "POST",
      {
        title: "Game update",
        message: "A new update is available.",
        audience: "all_customers",
        planId: null,
        plannedAtMs: null,
        type: "general_announcement",
      },
      "60000000-0000-4000-8000-000000000001",
    ), { DB: database });
    assert.equal(response.status, 201);
    const { job } = await response.json() as { job: { id: string } };
    database.seed(
      "UPDATE customer_notification_recipients SET status = 'failed' WHERE job_id = ? AND uid = ?",
      job.id,
      "customer-active",
    );

    const resendKey = "70000000-0000-4000-8000-000000000001";
    const resendPath = `/v1/admin/customer-notifications/${job.id}/resend`;
    const first = await worker.fetch(adminRequest(resendPath, "POST", { scope: "failed_only" }, resendKey), {
      DB: database,
    });
    assert.equal(first.status, 201);
    const firstResult = await first.json() as { job: { id: string; total_recipients: number }; duplicate: boolean };
    assert.equal(firstResult.duplicate, false);
    assert.equal(firstResult.job.total_recipients, 1);

    const duplicate = await worker.fetch(adminRequest(resendPath, "POST", { scope: "failed_only" }, resendKey), {
      DB: database,
    });
    assert.equal(duplicate.status, 200);
    const duplicateResult = await duplicate.json() as { job: { id: string }; duplicate: boolean };
    assert.equal(duplicateResult.duplicate, true);
    assert.equal(duplicateResult.job.id, firstResult.job.id);
    const { results } = await database.prepare(
      "SELECT COUNT(*) AS count FROM customer_notification_jobs",
    ).bind().all<{ count: number }>();
    assert.equal(results[0].count, 2);
  } finally {
    database.close();
  }
});
