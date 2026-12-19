import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { test } from "node:test";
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

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const migrationFiles = [
  "0001_baseline.sql",
  "0002_customer_entitlements.sql",
  "0003_server_managed_payment_recovery.sql",
  "0004_audited_payment_order_resolution.sql",
  "0005_processed_payment_refunds.sql",
  "0006_customer_reviews.sql",
  "0007_promo_coupons.sql",
  "0008_admin_management.sql",
  "0009_finance_records.sql",
  "0010_free_trial_settings.sql",
  "0011_expand_free_trial_card_limit.sql",
  "0012_trial_game_cards.sql",
  "0013_archive_subscription_plans.sql",
  "0014_free_trial_plan_copy.sql",
  "0015_admin_planner_notifications.sql",
  "0016_trial_plan_features.sql",
  "0017_payment_order_plan_duration.sql",
  "0018_customer_support_and_notifications.sql",
  "0019_first_game_review_lifecycle.sql",
  "0020_guest_customer_support.sql",
  "0021_first_game_review_game_id.sql",
  "0022_subscription_plan_max_players.sql",
  "0023_trial_game_max_players.sql",
  "0024_expand_player_cap_to_20.sql",
  "0025_penalty_card_plan_access.sql",
  "0026_free_trial_penalty_card_access.sql",
  "0027_customer_consent_and_support_workflow.sql",
  "0028_current_customer_policy_consent.sql",
];

interface SqliteStatement {
  query: string;
  values: (string | number | null)[];
  bind(...values: (string | number | null)[]): SqliteStatement;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean; meta: { changes: number } }>;
}

class SqliteD1 {
  private readonly sqlite = new DatabaseSync(":memory:");

  constructor() {
    for (const migration of migrationFiles) {
      this.sqlite.exec(readFileSync(join(root, "migrations", migration), "utf8"));
    }
    this.sqlite.prepare(`
      INSERT INTO customer_policy_current (id, policy_digest, policy_versions_json, updated_at_ms)
      VALUES (1, ?, ?, ?)
    `).run(
      "a".repeat(64),
      JSON.stringify({ terms: 0, privacy: 0, community: 0, refund: 0 }),
      Date.now(),
    );
    this.sqlite.prepare(`
      INSERT INTO customer_policy_consents
        (id, uid, customer_email, policy_digest, policy_versions_json, accepted_at_ms)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      "test-consent",
      "customer-1",
      "customer@example.test",
      "a".repeat(64),
      JSON.stringify({ terms: 0, privacy: 0, community: 0, refund: 0 }),
      Date.now(),
    );
  }

  private statement(query: string, values: (string | number | null)[] = []): SqliteStatement {
    return {
      query,
      values,
      bind: (...boundValues) => this.statement(query, boundValues),
      all: async <T>() => ({ results: this.sqlite.prepare(query).all(...values) as T[] }),
      run: async () => {
        const result = this.sqlite.prepare(query).run(...values);
        return { success: true, meta: { changes: Number(result.changes) } };
      },
    };
  }

  prepare(query: string): SqliteStatement {
    return this.statement(query);
  }

  async batch(statements: SqliteStatement[]) {
    this.sqlite.exec("BEGIN IMMEDIATE");
    try {
      const results = statements.map(({ query, values }) => {
        const result = this.sqlite.prepare(query).run(...values);
        return { success: true, meta: { changes: Number(result.changes) } };
      });
      this.sqlite.exec("COMMIT");
      return results;
    } catch (error) {
      this.sqlite.exec("ROLLBACK");
      throw error;
    }
  }

  close() {
    this.sqlite.close();
  }
}

function createTestWorker() {
  const customer: FirebaseCustomerIdentity = { uid: "customer-1", email: "customer@example.test" };
  const worker = createWorker(
    async (request) => {
      if (request.headers.get("authorization") !== "Bearer customer-token") {
        throw new FirebaseCustomerTokenError();
      }
      return customer;
    },
    {
      authenticateAdmin: async (request) => {
        const token = request.headers.get("authorization");
        if (!token) throw new FirebaseAdminAuthenticationError();
        const roleByToken: Record<string, FirebaseAdminIdentity["role"]> = {
          "Bearer owner": "owner",
          "Bearer admin": "admin",
          "Bearer support": "support",
        };
        const role = roleByToken[token];
        if (!role) throw new FirebaseAdminForbiddenError();
        return {
          uid: `${role}-1`,
          email: `${role}@example.test`,
          role,
        };
      },
    },
  );
  return worker;
}

function request(path: string, method = "GET", token?: string, body?: unknown) {
  return new Request(`https://worker.test${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

test("Worker CORS permits approved JUDO site origins and supported preflights", async () => {
  const worker = createTestWorker();
  const allowedOrigins = [
    "https://judo-20058.web.app",
    "https://judo-alpha.vercel.app",
  ];
  for (const origin of allowedOrigins) {
    const publicResponse = await worker.fetch(new Request("https://worker.test/v1/plans", {
      headers: { origin },
    }), {});
    assert.equal(publicResponse.headers.get("access-control-allow-origin"), origin);
    assert.match(publicResponse.headers.get("vary") ?? "", /origin/i);

    const preflight = await worker.fetch(new Request("https://worker.test/v1/admin/plans", {
      method: "OPTIONS",
      headers: {
        origin,
        "access-control-request-method": "PUT",
        "access-control-request-headers": "authorization, content-type",
      },
    }), {});
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), origin);

    const unsupportedHeader = await worker.fetch(new Request("https://worker.test/v1/admin/plans", {
      method: "OPTIONS",
      headers: {
        origin,
        "access-control-request-method": "PUT",
        "access-control-request-headers": "x-untrusted-header",
      },
    }), {});
    assert.equal(unsupportedHeader.status, 400);
  }

  const untrustedOrigin = await worker.fetch(new Request("https://worker.test/v1/plans", {
    method: "OPTIONS",
    headers: {
      origin: "https://example.test",
      "access-control-request-method": "GET",
    },
  }), {});
  assert.equal(untrustedOrigin.status, 403);
  assert.equal(untrustedOrigin.headers.get("access-control-allow-origin"), null);
});

test("free trial fails closed until an admin publishes its card selection", async () => {
  const db = new SqliteD1();
  try {
    const worker = createTestWorker();
    const publicResponse = await worker.fetch(request("/v1/free-trial"), { DB: db });
    assert.equal(publicResponse.status, 200);
    assert.deepEqual(await publicResponse.json(), {
      enabled: false,
      cardLimit: 10,
      maxPlayers: 8,
      name: "Free Trial",
      description: "Play unlimited free trial games before choosing a subscription.",
      features: [
        "Unlimited free trial games.",
        "Up to {cardLimit} cards in each game.",
        "Requires a verified customer account.",
      ],
      penaltyCardsEnabled: true,
      penaltyCardsRestriction: "upgrade",
    });

    const unauthenticated = await worker.fetch(request("/v1/customer/free-trial"), { DB: db });
    assert.equal(unauthenticated.status, 401);

    const customerResponse = await worker.fetch(
      request("/v1/customer/free-trial", "GET", "customer-token"),
      { DB: db },
    );
    assert.equal(customerResponse.status, 200);
    assert.deepEqual(await customerResponse.json(), {
      enabled: false,
      cardLimit: 10,
      maxPlayers: 8,
      name: "Free Trial",
      description: "Play unlimited free trial games before choosing a subscription.",
      features: [
        "Unlimited free trial games.",
        "Up to {cardLimit} cards in each game.",
        "Requires a verified customer account.",
      ],
      penaltyCardsEnabled: true,
      penaltyCardsRestriction: "upgrade",
    });

    await db.prepare(`
      INSERT INTO customer_account_status (uid, status, reason, operator_uid)
      VALUES ('customer-1', 'suspended', 'test', 'admin-1')
    `).run();
    const suspendedResponse = await worker.fetch(
      request("/v1/customer/free-trial", "GET", "customer-token"),
      { DB: db },
    );
    assert.equal(suspendedResponse.status, 403);
  } finally {
    db.close();
  }
});

test("admin plan edits update customer plans while custom IDs remain preview-only", async () => {
  const db = new SqliteD1();
  const worker = createTestWorker();
  try {
    const updated = await worker.fetch(request("/v1/admin/plans", "PUT", "admin", {
      id: "monthly",
      name: "Monthly Plus",
      pricePaise: 12_500,
      durationMonths: 2,
      maxPlayers: 5,
      penaltyCardsEnabled: false,
      penaltyCardsRestriction: "temporary",
      description: "Updated monthly plan.",
      features: ["Updated feature"],
      active: true,
      displayOrder: 1,
      badge: "NEW",
    }), { DB: db });
    assert.equal(updated.status, 200);

    const invalidRestriction = await worker.fetch(request("/v1/admin/plans", "PUT", "admin", {
      id: "monthly",
      name: "Monthly Plus",
      pricePaise: 12_500,
      durationMonths: 2,
      maxPlayers: 5,
      penaltyCardsEnabled: false,
      penaltyCardsRestriction: "other",
      description: "Updated monthly plan.",
      features: ["Updated feature"],
      active: true,
      displayOrder: 1,
      badge: "NEW",
    }), { DB: db });
    assert.equal(invalidRestriction.status, 400);

    const custom = await worker.fetch(request("/v1/admin/plans", "PUT", "admin", {
      id: "custom-preview",
      name: "Custom Preview",
      pricePaise: 25_000,
      durationMonths: 6,
      description: "Admin-only preview.",
      features: ["Preview feature"],
      active: true,
      displayOrder: 4,
      badge: "",
    }), { DB: db });
    assert.equal(custom.status, 200);

    const publicResponse = await worker.fetch(request("/v1/plans"), { DB: db });
    assert.equal(publicResponse.status, 200);
    const plans = await publicResponse.json() as { plans: Array<Record<string, unknown>> };
    assert.deepEqual(plans.plans.map((plan) => plan.id), ["monthly", "quarterly", "yearly"]);
    assert.deepEqual(plans.plans[0], {
      id: "monthly",
      name: "Monthly Plus",
      priceMinorUnits: 12_500,
      currency: "INR",
      durationMonths: 2,
      billingPeriod: "Every 2 months",
      description: "Updated monthly plan.",
      badge: "NEW",
      features: ["Updated feature"],
      maxPlayers: 5,
      penaltyCardsEnabled: false,
      penaltyCardsRestriction: "temporary",
    });
    const { results: accessSettings } = await db.prepare(`
      SELECT id, penalty_cards_enabled, penalty_cards_restriction
      FROM subscription_plans
      ORDER BY id
    `).all<{ id: string; penalty_cards_enabled: number; penalty_cards_restriction: string }>();
    assert.deepEqual(accessSettings.map((row) => [
      row.id,
      row.penalty_cards_enabled,
      row.penalty_cards_restriction,
    ]), [
      ["custom-preview", 1, "upgrade"],
      ["monthly", 0, "temporary"],
      ["quarterly", 1, "upgrade"],
      ["yearly", 1, "upgrade"],
    ]);
  } finally {
    db.close();
  }
});

test("Free Trial Penalty Card access can be updated without changing trial-card publication", async () => {
  const db = new SqliteD1();
  try {
    const worker = createTestWorker();
    const supportResponse = await worker.fetch(
      request("/v1/admin/free-trial", "PUT", "support", {
        penaltyCardsEnabled: false,
        penaltyCardsRestriction: "temporary",
      }),
      { DB: db },
    );
    assert.equal(supportResponse.status, 403);

    const invalidResponse = await worker.fetch(
      request("/v1/admin/free-trial", "PUT", "admin", {
        penaltyCardsEnabled: false,
        penaltyCardsRestriction: "invalid",
      }),
      { DB: db },
    );
    assert.equal(invalidResponse.status, 400);

    const updateResponse = await worker.fetch(
      request("/v1/admin/free-trial", "PUT", "admin", {
        penaltyCardsEnabled: false,
        penaltyCardsRestriction: "temporary",
      }),
      { DB: db },
    );
    assert.equal(updateResponse.status, 200);
    assert.deepEqual(await updateResponse.json(), { ok: true });

    const updatedSettingsResponse = await worker.fetch(
      request("/v1/admin/free-trial", "GET", "admin"),
      { DB: db },
    );
    assert.equal(updatedSettingsResponse.status, 200);
    const updatedSettings = await updatedSettingsResponse.json() as Record<string, unknown>;
    assert.equal(updatedSettings.penaltyCardsEnabled, false);
    assert.equal(updatedSettings.penaltyCardsRestriction, "temporary");

    const settings = await worker.fetch(request("/v1/free-trial"), { DB: db });
    assert.deepEqual(await settings.json(), {
      enabled: false,
      cardLimit: 10,
      maxPlayers: 8,
      name: "Free Trial",
      description: "Play unlimited free trial games before choosing a subscription.",
      features: [
        "Unlimited free trial games.",
        "Up to {cardLimit} cards in each game.",
        "Requires a verified customer account.",
      ],
      penaltyCardsEnabled: false,
      penaltyCardsRestriction: "temporary",
    });

    const { results: audit } = await db.prepare(`
      SELECT action, operator_uid, operator_role, metadata_json
      FROM admin_audit_log
      WHERE action = 'free_trial_penalty_access_updated'
    `).all<Record<string, string>>();
    assert.equal(audit.length, 1);
    assert.equal(audit[0].operator_uid, "admin-1");
    assert.equal(audit[0].operator_role, "admin");
    assert.deepEqual(JSON.parse(audit[0].metadata_json), {
      penaltyCardsEnabled: false,
      penaltyCardsRestriction: "temporary",
    });
  } finally {
    db.close();
  }
});

test("unused plans can be archived by owners and administrators only", async () => {
  const db = new SqliteD1();
  try {
    const worker = createTestWorker();
    const denied = await worker.fetch(
      request("/v1/admin/plans", "DELETE", "support", { id: "yearly" }),
      { DB: db },
    );
    assert.equal(denied.status, 403);

    const archived = await worker.fetch(
      request("/v1/admin/plans", "DELETE", "admin", { id: "yearly" }),
      { DB: db },
    );
    assert.equal(archived.status, 200);
    assert.deepEqual(await archived.json(), { ok: true, planId: "yearly", archived: true });

    const { results: archivedPlans } = await db.prepare(
      "SELECT id, active, archived_at FROM subscription_plans WHERE id = 'yearly'",
    ).all<{ id: string; active: number; archived_at: string | null }>();
    assert.equal(archivedPlans.length, 1);
    assert.equal(archivedPlans[0].active, 0);
    assert.ok(archivedPlans[0].archived_at);

    const { results: audit } = await db.prepare(`
      SELECT action, operator_uid, operator_role, metadata_json
      FROM admin_audit_log
      WHERE action = 'plan_archived'
    `).all<Record<string, string>>();
    assert.equal(audit.length, 1);
    assert.equal(audit[0].operator_uid, "admin-1");
    assert.equal(audit[0].operator_role, "admin");
    assert.deepEqual(JSON.parse(audit[0].metadata_json), { planId: "yearly", name: "Yearly" });
  } finally {
    db.close();
  }
});

test("plan listing exposes every history flag used to prevent deletion", async () => {
  const db = new SqliteD1();
  try {
    await db.prepare(
      "INSERT INTO payment_orders (id, idempotency_key, uid, plan_id, amount_paise) VALUES ('history', 'history', 'customer-1', 'monthly', 8900)",
    ).run();
    const response = await createTestWorker().fetch(
      request("/v1/admin/plans", "GET", "admin"),
      { DB: db },
    );
    assert.equal(response.status, 200);
    const result = await response.json() as {
      plans: Array<{
        id: string;
        has_orders: number;
        has_payments: number;
        has_entitlements: number;
        has_refunds: number;
      }>;
    };
    const monthly = result.plans.find((plan) => plan.id === "monthly");
    const yearly = result.plans.find((plan) => plan.id === "yearly");
    assert.deepEqual(monthly && {
      has_orders: monthly.has_orders,
      has_payments: monthly.has_payments,
      has_entitlements: monthly.has_entitlements,
      has_refunds: monthly.has_refunds,
    }, {
      has_orders: 1,
      has_payments: 0,
      has_entitlements: 0,
      has_refunds: 0,
    });
    assert.deepEqual(yearly && {
      has_orders: yearly.has_orders,
      has_payments: yearly.has_payments,
      has_entitlements: yearly.has_entitlements,
      has_refunds: yearly.has_refunds,
    }, {
      has_orders: 0,
      has_payments: 0,
      has_entitlements: 0,
      has_refunds: 0,
    });
  } finally {
    db.close();
  }
});

test("plans with orders, payments, entitlements, or refunds are archived with records retained", async () => {
  const historyCases = [
    {
      label: "order",
      query: "INSERT INTO payment_orders (id, idempotency_key, uid, plan_id, amount_paise) VALUES ('history', 'history', 'customer-1', 'monthly', 8900)",
    },
    {
      label: "payment",
      query: "INSERT INTO payment_records (id, razorpay_payment_id, razorpay_order_id, uid, plan_id, amount_paise, status) VALUES ('history', 'pay-history', 'order-history', 'customer-1', 'monthly', 8900, 'captured')",
    },
    {
      label: "entitlement",
      query: "INSERT INTO customer_entitlements (id, uid, plan_id, status, starts_at_ms, expires_at_ms, source, source_reference) VALUES ('history', 'customer-1', 'monthly', 'active', 1, 2, 'test', 'history')",
    },
    {
      label: "refund",
      query: "INSERT INTO payment_refunds (razorpay_refund_id, razorpay_payment_id, razorpay_order_id, uid, plan_id, amount_paise, currency) VALUES ('refund-history', 'pay-history', 'order-history', 'customer-1', 'monthly', 8900, 'INR')",
    },
  ];

  for (const historyCase of historyCases) {
    const db = new SqliteD1();
    try {
      await db.prepare(historyCase.query).run();
      const response = await createTestWorker().fetch(
        request("/v1/admin/plans", "DELETE", "admin", { id: "monthly" }),
        { DB: db },
      );
      assert.equal(response.status, 200, `${historyCase.label} history should archive the plan`);
      assert.deepEqual(await response.json(), { ok: true, planId: "monthly", archived: true });
      const { results: plans } = await db.prepare(
        "SELECT id, active, archived_at FROM subscription_plans WHERE id = 'monthly'",
      ).all<{ id: string; active: number; archived_at: string | null }>();
      assert.equal(plans.length, 1, `${historyCase.label} history should preserve the plan`);
      assert.equal(plans[0].active, 0);
      assert.ok(plans[0].archived_at);
      const audit = await db.prepare(
        "SELECT COUNT(*) AS count FROM admin_audit_log WHERE action = 'plan_archived'",
      ).all<{ count: number }>();
      assert.equal(audit.results[0].count, 1);
      const table = historyCase.label === "order" ? "payment_orders"
        : historyCase.label === "payment" ? "payment_records"
          : historyCase.label === "entitlement" ? "customer_entitlements" : "payment_refunds";
      const retained = await db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).all<{ count: number }>();
      assert.equal(retained.results[0].count, 1, `${historyCase.label} record should remain`);
    } finally {
      db.close();
    }
  }
});

test("archived plans can be restored without changing their history", async () => {
  const db = new SqliteD1();
  try {
    await db.prepare(
      "INSERT INTO payment_orders (id, idempotency_key, uid, plan_id, amount_paise) VALUES ('history', 'history', 'customer-1', 'monthly', 8900)",
    ).run();
    const worker = createTestWorker();
    const archived = await worker.fetch(
      request("/v1/admin/plans", "DELETE", "admin", { id: "monthly" }),
      { DB: db },
    );
    assert.equal(archived.status, 200);

    const changedWhileArchived = await worker.fetch(
      request("/v1/admin/plans", "PUT", "admin", {
        id: "monthly",
        name: "Changed monthly",
        pricePaise: 8900,
        durationMonths: 1,
        description: "Flexible access for people who want to try JUDO.",
        features: ["Full JUDO access", "Unlimited games", "Standard support"],
        active: true,
        displayOrder: 1,
        badge: "",
      }),
      { DB: db },
    );
    assert.equal(changedWhileArchived.status, 409);

    const restored = await worker.fetch(
      request("/v1/admin/plans", "PUT", "admin", {
        id: "monthly",
        name: "Monthly",
        pricePaise: 8900,
        durationMonths: 1,
        description: "Flexible access for people who want to try JUDO.",
        features: ["Full JUDO access", "Unlimited games", "Standard support"],
        active: true,
        displayOrder: 1,
        badge: "",
      }),
      { DB: db },
    );
    assert.equal(restored.status, 200);

    const plan = await db.prepare(
      "SELECT active, archived_at FROM subscription_plans WHERE id = 'monthly'",
    ).all<{ active: number; archived_at: string | null }>();
    assert.equal(plan.results[0].active, 1);
    assert.equal(plan.results[0].archived_at, null);
    const orders = await db.prepare("SELECT COUNT(*) AS count FROM payment_orders").all<{ count: number }>();
    assert.equal(orders.results[0].count, 1);
    const audit = await db.prepare(
      "SELECT COUNT(*) AS count FROM admin_audit_log WHERE action = 'plan_restored'",
    ).all<{ count: number }>();
    assert.equal(audit.results[0].count, 1);
  } finally {
    db.close();
  }
});
