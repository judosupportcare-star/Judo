import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createMarketingEmailCampaignResend, runDueMarketingEmailCampaigns } from "../src/admin/marketing-email-campaigns.ts";
import type { CustomerNotificationDatabase } from "../src/admin/customer-notifications.ts";
import { countEligibleMarketingEmailRecipients } from "../src/admin/customer-marketing-preferences.ts";
import { createWorker } from "../src/index.ts";
import type { FirebaseAdminIdentity } from "../src/auth/firebase-admin.ts";
import type { FirebaseCustomerIdentity } from "../src/auth/firebase-customer.ts";

type BoundStatement = {
  bind(...values: (string | number | null)[]): BoundStatement;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
};

class MarketingSqliteDatabase implements CustomerNotificationDatabase {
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
      for (const statement of statements) results.push(await statement.run!());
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

  async select<T>(sql: string, ...values: (string | number | null)[]) {
    return this.sqlite.prepare(sql).all(...values) as T[];
  }

  close() {
    this.sqlite.close();
  }
}

const nowMs = Date.parse("2026-12-10T12:00:00.000Z");
const gatewayUrl = "https://script.google.com/macros/s/test-deployment/exec";
const gatewaySecret = "a-private-gateway-secret-of-at-least-32-characters";
const adminIdentity: FirebaseAdminIdentity = {
  uid: "admin-1",
  email: "admin@example.com",
  role: "admin",
};
const profiles = ["customer-a", "customer-b"].map((uid, index) => ({
  uid,
  createdAtMs: nowMs - (index + 2) * 86_400_000,
}));

function uuidGenerator() {
  let counter = 0;
  return () => `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;
}

function createWorkerForTest(
  database: MarketingSqliteDatabase,
  options: {
    fetchImpl?: typeof fetch;
    identities?: Map<string, FirebaseCustomerIdentity>;
  } = {},
) {
  const identities = options.identities ?? new Map<string, FirebaseCustomerIdentity>();
  const authenticateCustomer = async (request: Request): Promise<FirebaseCustomerIdentity> => {
    const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/, "");
    const identity = identities.get(token);
    if (!identity) throw new Error("Unknown customer fixture.");
    return identity;
  };
  return createWorker(authenticateCustomer, {
    authenticateAdmin: async () => adminIdentity,
    authenticateCustomerUnverified: authenticateCustomer,
    fetchImpl: options.fetchImpl ?? createFetcher(),
    idGenerator: uuidGenerator(),
    now: () => nowMs,
  });
}

function createFetcher(
  onGatewayRequest: (body: Record<string, unknown>) => Response = () => Response.json({ status: "sent" }),
) {
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/documents/users")) {
      assert.equal(new Headers(init?.headers).get("authorization"), "Bearer admin-token");
      return Response.json({
        documents: profiles.map((profile) => ({
          name: `projects/judo-20058/databases/(default)/documents/users/${profile.uid}`,
          fields: {
            createdAt: { timestampValue: new Date(profile.createdAtMs).toISOString() },
          },
        })),
      });
    }
    if (url.hostname === "script.google.com") {
      assert.equal(init?.method, "POST");
      const envelope = JSON.parse(String(init?.body)) as { payload: string };
      return onGatewayRequest(JSON.parse(envelope.payload) as Record<string, unknown>);
    }
    throw new Error(`Unexpected test fetch: ${url.href}`);
  };
}

function customerRequest(token: string, method: string, body?: unknown) {
  return new Request("https://worker.test/v1/customer/marketing-email-preferences", {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function adminRequest(path: string, method = "GET", body?: unknown, requestKey?: string) {
  return new Request(`https://worker.test${path}`, {
    method,
    headers: {
      authorization: "Bearer admin-token",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(requestKey ? { "idempotency-key": requestKey } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function campaignInput(overrides: Record<string, unknown> = {}) {
  return {
    name: "December campaign",
    subject: "A JUDO update",
    message: "There is a new JUDO update.",
    imageUrl: null,
    senderName: "JUDO",
    senderEmail: "judo.supportcare@gmail.com",
    audience: "all_customers",
    planId: null,
    channels: "email",
    plannedAtMs: null,
    repeatEveryDays: null,
    ...overrides,
  };
}

async function setPreference(
  worker: ReturnType<typeof createWorker>,
  database: MarketingSqliteDatabase,
  token: string,
  optedIn: boolean,
) {
  const response = await worker.fetch(customerRequest(token, "POST", { optedIn }), { DB: database });
  assert.equal(response.status, 200);
  return response.json();
}

async function createCampaign(
  worker: ReturnType<typeof createWorker>,
  database: MarketingSqliteDatabase,
  body = campaignInput(),
  requestKey = "10000000-0000-4000-8000-000000000001",
) {
  const response = await worker.fetch(
    adminRequest("/v1/admin/marketing-email-campaigns", "POST", body, requestKey),
    {
      DB: database,
      EMAIL_GATEWAY_URL: gatewayUrl,
      EMAIL_GATEWAY_SECRET: gatewaySecret,
    },
  );
  return { response, result: await response.json() as Record<string, any> };
}

test("marketing consent persists by UID, requires verification for eligibility, and unsubscribe turns it off", async () => {
  const database = new MarketingSqliteDatabase();
  try {
    const identities = new Map<string, FirebaseCustomerIdentity>([
      ["unverified-token", { uid: "customer-a", email: "player@example.com", emailVerified: false }],
      ["verified-token", { uid: "customer-a", email: "player@example.com", emailVerified: true }],
    ]);
    const worker = createWorkerForTest(database, { identities });
    const saved = await setPreference(worker, database, "unverified-token", true) as {
      optedIn: boolean;
      emailVerified: boolean;
    };
    assert.deepEqual(saved, { optedIn: true, emailVerified: false, updatedAtMs: nowMs });
    assert.equal(await countEligibleMarketingEmailRecipients(database, ["customer-a"]), 0);

    const refreshed = await worker.fetch(customerRequest("verified-token", "GET"), { DB: database });
    assert.equal(refreshed.status, 200);
    assert.deepEqual(await refreshed.json(), {
      optedIn: true,
      emailVerified: true,
      updatedAtMs: nowMs,
    });
    assert.equal(await countEligibleMarketingEmailRecipients(database, ["customer-a"]), 1);

    const [row] = await database.select<{ unsubscribe_token: string }>(
      "SELECT unsubscribe_token FROM customer_marketing_email_preferences WHERE uid = ?",
      "customer-a",
    );
    const unsubscribed = await worker.fetch(new Request(
      `https://worker.test/v1/customer/marketing-email-unsubscribe?token=${row.unsubscribe_token}`,
    ), { DB: database });
    assert.equal(unsubscribed.status, 200);
    assert.match(await unsubscribed.text(), /You’re unsubscribed/);
    assert.equal(await countEligibleMarketingEmailRecipients(database, ["customer-a"]), 0);
  } finally {
    database.close();
  }
});

test("campaign snapshots and idempotency prevent duplicate campaign creation; current opt-out is rechecked before Gmail", async () => {
  const database = new MarketingSqliteDatabase();
  try {
    const identities = new Map<string, FirebaseCustomerIdentity>([
      ["token-a", { uid: "customer-a", email: "a@example.com", emailVerified: true }],
      ["token-b", { uid: "customer-b", email: "b@example.com", emailVerified: true }],
    ]);
    const gatewayPayloads: Record<string, unknown>[] = [];
    const worker = createWorkerForTest(database, {
      identities,
      fetchImpl: createFetcher((payload) => {
        gatewayPayloads.push(payload);
        return Response.json({ status: "sent" });
      }),
    });
    await setPreference(worker, database, "token-a", true);
    await setPreference(worker, database, "token-b", true);
    const requestKey = "20000000-0000-4000-8000-000000000001";
    const { response, result } = await createCampaign(worker, database, campaignInput(), requestKey);
    assert.equal(response.status, 201);
    assert.equal(result.recipientCount, 2);

    const duplicate = await createCampaign(worker, database, campaignInput(), requestKey);
    assert.equal(duplicate.response.status, 200);
    assert.equal(duplicate.result.duplicate, true);
    assert.equal(duplicate.result.campaign.id, result.campaign.id);

    await setPreference(worker, database, "token-b", false);
    const fetchImpl = createFetcher((payload) => {
      gatewayPayloads.push(payload);
      return Response.json({ status: "sent" });
    });
    const ids = uuidGenerator();
    const runs = await Promise.all([
      runDueMarketingEmailCampaigns(database, nowMs, gatewayUrl, gatewaySecret, fetchImpl, ids),
      runDueMarketingEmailCampaigns(database, nowMs, gatewayUrl, gatewaySecret, fetchImpl, ids),
    ]);
    assert.equal(runs.reduce((sum, count) => sum + count, 0), 1);
    assert.equal(gatewayPayloads.length, 1);
    assert.equal(gatewayPayloads[0].to, "a@example.com");
    const [deliveries] = await database.select<{ sent: number; skipped: number }>(`
      SELECT SUM(status = 'sent') AS sent, SUM(status = 'skipped') AS skipped
      FROM marketing_email_campaign_deliveries
    `);
    assert.equal(deliveries.sent, 1);
    assert.equal(deliveries.skipped, 1);
  } finally {
    database.close();
  }
});

test("campaign pauses at Gmail quota, resumes pending deliveries, and schedules recurring runs", async () => {
  const database = new MarketingSqliteDatabase();
  try {
    const identities = new Map<string, FirebaseCustomerIdentity>([
      ["token-a", { uid: "customer-a", email: "a@example.com", emailVerified: true }],
      ["token-b", { uid: "customer-b", email: "b@example.com", emailVerified: true }],
    ]);
    const worker = createWorkerForTest(database, { identities });
    await setPreference(worker, database, "token-a", true);
    await setPreference(worker, database, "token-b", true);
    const { result } = await createCampaign(
      worker,
      database,
      campaignInput({ repeatEveryDays: 1 }),
      "30000000-0000-4000-8000-000000000001",
    );
    const campaignId = result.campaign.id as string;
    const ids = uuidGenerator();
    let quotaCalls = 0;
    await runDueMarketingEmailCampaigns(
      database,
      nowMs,
      gatewayUrl,
      gatewaySecret,
      createFetcher(() => {
        quotaCalls += 1;
        return Response.json({ status: "quota_exceeded" });
      }),
      ids,
    );
    assert.equal(quotaCalls, 1);
    const [paused] = await database.select<{ status: string }>(
      "SELECT status FROM marketing_email_campaigns WHERE id = ?",
      campaignId,
    );
    assert.equal(paused.status, "paused_quota");

    const resumed = await worker.fetch(adminRequest(
      `/v1/admin/marketing-email-campaigns/${campaignId}/resume`,
      "POST",
      {},
    ), { DB: database });
    assert.equal(resumed.status, 200);
    let successfulCalls = 0;
    const nextRunTime = nowMs + 1_000;
    await runDueMarketingEmailCampaigns(
      database,
      nextRunTime,
      gatewayUrl,
      gatewaySecret,
      createFetcher(() => {
        successfulCalls += 1;
        return Response.json({ status: "sent" });
      }),
      ids,
    );
    assert.equal(successfulCalls, 2);
    const [afterRun] = await database.select<{ status: string; next_send_at_ms: number }>(
      "SELECT status, next_send_at_ms FROM marketing_email_campaigns WHERE id = ?",
      campaignId,
    );
    assert.equal(afterRun.status, "active");
    assert.equal(afterRun.next_send_at_ms, nowMs + 24 * 60 * 60 * 1_000);

    await runDueMarketingEmailCampaigns(
      database,
      afterRun.next_send_at_ms,
      gatewayUrl,
      gatewaySecret,
      createFetcher(),
      ids,
    );
    const runs = await database.select<{ run_number: number }>(
      "SELECT run_number FROM marketing_email_campaign_runs WHERE campaign_id = ? ORDER BY run_number",
      campaignId,
    );
    assert.deepEqual(runs.map(({ run_number }) => run_number), [1, 2]);
  } finally {
    database.close();
  }
});

test("failed-only resends create a separate idempotent run", async () => {
  const database = new MarketingSqliteDatabase();
  try {
    const identities = new Map<string, FirebaseCustomerIdentity>([
      ["token-a", { uid: "customer-a", email: "a@example.com", emailVerified: true }],
      ["token-b", { uid: "customer-b", email: "b@example.com", emailVerified: true }],
    ]);
    const worker = createWorkerForTest(database, { identities });
    await setPreference(worker, database, "token-a", true);
    await setPreference(worker, database, "token-b", true);
    const { result } = await createCampaign(
      worker,
      database,
      campaignInput(),
      "40000000-0000-4000-8000-000000000001",
    );
    const campaignId = result.campaign.id as string;
    const originalRunTime = nowMs;
    const ids = uuidGenerator();
    await runDueMarketingEmailCampaigns(
      database,
      originalRunTime,
      gatewayUrl,
      gatewaySecret,
      createFetcher((payload) => Response.json({
        status: payload.to === "a@example.com" ? "failed" : "sent",
      })),
      ids,
    );
    const resendKey = "50000000-0000-4000-8000-000000000001";
    const resend = await createMarketingEmailCampaignResend(
      database,
      campaignId,
      "failed_only",
      resendKey,
      nowMs + 1_000,
      ids,
    );
    assert.equal(resend.recipientCount, 1);
    const duplicate = await createMarketingEmailCampaignResend(
      database,
      campaignId,
      "failed_only",
      resendKey,
      nowMs + 2_000,
      ids,
    );
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.runId, resend.runId);

    await runDueMarketingEmailCampaigns(
      database,
      nowMs + 2_000,
      gatewayUrl,
      gatewaySecret,
      createFetcher(),
      ids,
    );
    const runs = await database.select<{ run_type: string; status: string; count: number }>(`
      SELECT run.run_type, run.status, COUNT(delivery.uid) AS count
      FROM marketing_email_campaign_runs AS run
      JOIN marketing_email_campaign_deliveries AS delivery ON delivery.run_id = run.id
      WHERE run.campaign_id = ?
      GROUP BY run.id
      ORDER BY run.run_number
    `, campaignId);
    assert.deepEqual(runs.map((run) => [run.run_type, run.status, run.count]), [
      ["scheduled", "partially_sent", 2],
      ["resend_failed", "sent", 1],
    ]);
  } finally {
    database.close();
  }
});
