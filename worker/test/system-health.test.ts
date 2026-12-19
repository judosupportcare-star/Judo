import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorker } from "../src/index.ts";
import { pruneExpiredAdminActivityLogs } from "../src/admin/activity-retention.ts";
import type { FirebaseAdminIdentity } from "../src/auth/firebase-admin.ts";

const adminIdentity: FirebaseAdminIdentity = {
  uid: "admin-1",
  email: "admin@example.com",
  role: "admin",
};

function createHealthWorker(
  fetchImpl: typeof fetch = async () => new Response(null, { status: 200 }),
  role: FirebaseAdminIdentity["role"] = "admin",
) {
  return createWorker(
    async () => { throw new Error("Customer authentication must not be used by admin routes."); },
    {
      authenticateAdmin: async () => ({ ...adminIdentity, role }),
      fetchImpl,
      now: () => Date.parse("2026-12-04T12:00:00.000Z"),
    },
  );
}

test("system-health probes HTTPS and exposes only payment configuration booleans", async () => {
  const calls: Array<{ url: string; method: string | undefined }> = [];
  const worker = createHealthWorker(async (input, init) => {
    calls.push({ url: String(input), method: init?.method });
    return new Response(null, { status: 200 });
  });
  const response = await worker.fetch(new Request("https://worker.test/v1/admin/system-health"), {
    RAZORPAY_KEY_ID: "private-key-id",
    RAZORPAY_KEY_SECRET: "private-key-secret",
    RAZORPAY_WEBHOOK_SECRET: "private-webhook-secret",
  });
  const body = await response.json() as {
    website: { status: string; https: boolean; responseTimeMs: number | null };
    paymentGateway: Record<string, unknown>;
  };

  assert.equal(response.status, 200);
  assert.deepEqual(calls, [{ url: "https://judo-20058.web.app/", method: "HEAD" }]);
  assert.equal(body.website.status, "operational");
  assert.equal(body.website.https, true);
  assert.equal(body.website.responseTimeMs, 0);
  assert.deepEqual(body.paymentGateway, {
    name: "Razorpay",
    configured: true,
    webhookConfigured: true,
    connectionTested: false,
  });
  assert.equal(JSON.stringify(body).includes("private-key"), false);
  assert.equal(JSON.stringify(body).includes("private-webhook"), false);
});

test("activity-log endpoint returns only allowlisted audit columns and caps results", async () => {
  const executedSql: string[] = [];
  const worker = createHealthWorker();
  const response = await worker.fetch(new Request("https://worker.test/v1/admin/activity-logs"), {
    DB: {
      prepare(sql: string) {
        executedSql.push(sql);
        return {
          bind() { return this; },
          async all<T>() {
            return {
              results: [{
                id: "event-1",
                action: "plan_updated",
                uid: "customer-1",
                operator_uid: "admin-1",
                operator_role: "admin",
                created_at: "2026-12-04 11:00:00",
                metadata_json: '{"secret":"never return"}',
              }] as T[],
            };
          },
          async first<T>() {
            return { oldest_created_at: "2026-10-10 10:00:00" } as T;
          },
        };
      },
    },
  });
  const body = await response.json() as {
    records: Array<Record<string, unknown>>;
    retentionDays: number;
    oldestAvailableAt: string | null;
  };

  assert.equal(response.status, 200);
  assert.match(executedSql[0], /created_at >= datetime\('now', '-60 days'\)/);
  assert.match(executedSql[0], /LIMIT 200/);
  assert.match(executedSql[1], /MIN\(created_at\)/);
  assert.doesNotMatch(executedSql.join(" "), /metadata_json/);
  assert.equal(body.retentionDays, 60);
  assert.equal(body.oldestAvailableAt, "2026-10-10 10:00:00");
  assert.deepEqual(body.records, [{
    id: "event-1",
    action: "plan_updated",
    affectedRecord: "customer-1",
    adminUid: "admin-1",
    adminRole: "admin",
    createdAt: "2026-12-04 11:00:00",
  }]);
  assert.equal(JSON.stringify(body).includes("never return"), false);
});

test("activity-log POST records only authenticated admin login/logout with D1 server time", async () => {
  const queries: string[] = [];
  const worker = createHealthWorker();
  const invalidResponse = await worker.fetch(new Request("https://worker.test/v1/admin/activity-logs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "admin_login", adminUid: "spoofed-uid" }),
  }), {
    DB: {
      prepare() {
        throw new Error("Invalid activity payload must not touch the database.");
      },
    },
  });
  assert.equal(invalidResponse.status, 400);

  const response = await worker.fetch(new Request("https://worker.test/v1/admin/activity-logs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "admin_login" }),
  }), {
    DB: {
      prepare(sql: string) {
        queries.push(sql);
        return {
          bind() { return this; },
          async run() { return { meta: { changes: 1 } }; },
          async first<T>() {
            return {
              id: "server-event",
              action: "admin_login",
              uid: null,
              operator_uid: "admin-1",
              operator_role: "admin",
              created_at: "2026-12-04 12:00:00",
            } as T;
          },
        };
      },
    },
  });
  const body = await response.json() as { record: Record<string, unknown> };

  assert.equal(response.status, 201);
  assert.match(queries[0], /datetime\('now'\)/);
  assert.equal(body.record.adminUid, "admin-1");
  assert.equal(body.record.createdAt, "2026-12-04 12:00:00");
  assert.equal(queries.length, 2);
});

test("support can record only its own login/logout events", async () => {
  const worker = createHealthWorker(async () => new Response(null, { status: 200 }), "support");
  let insertedValues: unknown[] = [];
  const env = {
    DB: {
      prepare(sql: string) {
        return {
          bind(...values: unknown[]) {
            if (/INSERT INTO admin_audit_log/.test(sql)) insertedValues = values;
            return this;
          },
          async run() { return { meta: { changes: 1 } }; },
          async first<T>() {
            return {
              id: "support-event",
              action: "admin_logout",
              uid: null,
              operator_uid: "admin-1",
              operator_role: "support",
              created_at: "2026-12-04 12:00:00",
            } as T;
          },
        };
      },
    },
  };
  const response = await worker.fetch(new Request("https://worker.test/v1/admin/activity-logs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "admin_logout" }),
  }), env);

  assert.equal(response.status, 201);
  assert.match(String(insertedValues[0]), /^[0-9a-f-]{36}$/i);
  assert.deepEqual(insertedValues.slice(1), ["admin_logout", "admin-1", "support"]);
});

test("automatic pruning deletes only audit records older than 60 days", async () => {
  const executed: string[] = [];
  const deleted = await pruneExpiredAdminActivityLogs({
    prepare(sql) {
      executed.push(sql);
      return { async run() { return { meta: { changes: 4 } }; } };
    },
  });

  assert.equal(deleted, 4);
  assert.equal(executed.length, 1);
  assert.match(executed[0], /DELETE FROM admin_audit_log/);
  assert.match(executed[0], /created_at < datetime\('now', '-60 days'\)/);
  assert.doesNotMatch(executed[0], /orders|payments|subscriptions|systemHealthErrors/i);
});

test("Worker scheduled event automatically invokes the 60-day audit pruning query", async () => {
  const worker = createHealthWorker();
  const executed: string[] = [];
  const pending: Promise<unknown>[] = [];
  worker.scheduled(
    { scheduledTime: Date.parse("2026-12-04T12:00:00Z") },
    {
      DB: {
        prepare(sql: string) {
          executed.push(sql);
          return {
            bind() { return this; },
            async run() { return { meta: { changes: 0 } }; },
            async all<T>() { return { results: [] as T[] }; },
            async first<T>() { return null as T | null; },
          };
        },
      },
    },
    { waitUntil: (promise) => pending.push(promise) },
  );
  await Promise.all(pending);

  assert.ok(executed.some((sql) => /DELETE FROM admin_audit_log/.test(sql)
    && /created_at < datetime\('now', '-60 days'\)/.test(sql)));
});

test("system-health endpoint reports failed website probes without claiming HTTPS success", async () => {
  const worker = createHealthWorker(async () => { throw new Error("private network failure details"); });
  const response = await worker.fetch(new Request("https://worker.test/v1/admin/system-health"), {});
  const body = await response.json() as { website: { status: string; https: boolean | null; error: string | null } };

  assert.equal(response.status, 200);
  assert.equal(body.website.status, "critical");
  assert.equal(body.website.https, null);
  assert.equal(body.website.error, "The website probe could not connect.");
  assert.equal(JSON.stringify(body).includes("private network"), false);
});

test("support cannot access system-health endpoints", async () => {
  let probeCount = 0;
  const worker = createHealthWorker(async () => {
    probeCount += 1;
    return new Response(null, { status: 200 });
  }, "support");
  const response = await worker.fetch(new Request("https://worker.test/v1/admin/system-health"), {});

  assert.equal(response.status, 403);
  assert.equal(probeCount, 0);
});
