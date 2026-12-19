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
  return createWorker(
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
        return { uid: `${role}-1`, email: `${role}@example.test`, role };
      },
    },
  );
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

function makeCards(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `card-${index + 1}`,
    setNumber: index + 1,
    order: index,
    truth: `Truth question ${index + 1}`,
    dare: `Dare prompt ${index + 1}`,
  }));
}

async function publishDefaultDeck(db: SqliteD1, worker: ReturnType<typeof createTestWorker>) {
  const cards = makeCards(12);
  const syncResponse = await worker.fetch(
    request("/v1/admin/game-card-catalog", "PUT", "admin", cards),
    { DB: db },
  );
  assert.equal(syncResponse.status, 200);
  assert.deepEqual(await syncResponse.json(), {
    ok: true,
    cardCount: 12,
    seededDefaultSelection: true,
    changed: true,
  });
  const publishResponse = await worker.fetch(
    request("/v1/admin/trial-game-cards/publish", "POST", "admin"),
    { DB: db },
  );
  assert.equal(publishResponse.status, 200);
  return cards;
}

test("owner/admin catalog sync seeds a ten-card draft and publishes an audited selection", async () => {
  const db = new SqliteD1();
  try {
    const worker = createTestWorker();
    const cards = makeCards(12);
    const supportResponse = await worker.fetch(
      request("/v1/admin/game-card-catalog", "PUT", "support", cards),
      { DB: db },
    );
    assert.equal(supportResponse.status, 403);

    const syncResponse = await worker.fetch(
      request("/v1/admin/game-card-catalog", "PUT", "admin", cards),
      { DB: db },
    );
    assert.equal(syncResponse.status, 200);
    assert.deepEqual(await syncResponse.json(), {
      ok: true,
      cardCount: 12,
      seededDefaultSelection: true,
      changed: true,
    });

    const stateResponse = await worker.fetch(
      request("/v1/admin/trial-game-cards", "GET", "admin"),
      { DB: db },
    );
    const state = await stateResponse.json() as {
      cards: Array<{ id: string }>;
      draft: { selectedCardIds: string[]; cardLimit: number };
    };
    assert.equal(state.cards.length, 12);
    assert.equal(state.draft.cardLimit, 10);
    assert.deepEqual(state.draft.selectedCardIds, cards.slice(0, 10).map((card) => card.id));

    const published = await worker.fetch(
      request("/v1/admin/trial-game-cards/publish", "POST", "admin"),
      { DB: db },
    );
    assert.equal(published.status, 200);

    const { results: audit } = await db.prepare(`
      SELECT action, operator_uid, operator_role
      FROM admin_audit_log
      WHERE action IN ('game_card_catalog_synced', 'trial_game_cards_published')
      ORDER BY action
    `).all<{ action: string; operator_uid: string; operator_role: string }>();
    assert.equal(audit.length, 2);
    assert.ok(audit.every((row) => row.operator_uid === "admin-1" && row.operator_role === "admin"));
  } finally {
    db.close();
  }
});

test("built-in game cards are returned only to owner and admin accounts", async () => {
  const worker = createTestWorker();
  const unauthorized = await worker.fetch(request("/v1/admin/built-in-game-cards"), {});
  assert.equal(unauthorized.status, 401);

  const support = await worker.fetch(
    request("/v1/admin/built-in-game-cards", "GET", "support"),
    {},
  );
  assert.equal(support.status, 403);

  const admin = await worker.fetch(
    request("/v1/admin/built-in-game-cards", "GET", "admin"),
    {},
  );
  assert.equal(admin.status, 200);
  const body = await admin.json() as { cards: Array<{ id: number | string; truth: string; dare: string }> };
  assert.ok(body.cards.length > 0);
  assert.ok(body.cards.every((card) => card.truth && card.dare));
});

test("trial selection validation prevents duplicates, unknown cards, and silent limit reduction", async () => {
  const db = new SqliteD1();
  try {
    const worker = createTestWorker();
    const cards = makeCards(12);
    await publishDefaultDeck(db, worker);

    const duplicate = await worker.fetch(
      request("/v1/admin/trial-game-cards", "PUT", "admin", {
        enabled: true,
        cardLimit: 10,
        selectedCardIds: [...cards.slice(0, 9).map((card) => card.id), cards[0].id],
      }),
      { DB: db },
    );
    assert.equal(duplicate.status, 400);

    const reducedLimit = await worker.fetch(
      request("/v1/admin/trial-game-cards", "PUT", "admin", {
        enabled: true,
        cardLimit: 5,
        selectedCardIds: cards.slice(0, 10).map((card) => card.id),
      }),
      { DB: db },
    );
    assert.equal(reducedLimit.status, 400);
    assert.match(String((await reducedLimit.json()).error), /Remove selected cards/);

    const unknown = await worker.fetch(
      request("/v1/admin/trial-game-cards", "PUT", "admin", {
        enabled: true,
        cardLimit: 1,
        selectedCardIds: ["not-in-active-catalog"],
      }),
      { DB: db },
    );
    assert.equal(unknown.status, 409);

    const selectedIds = cards.slice(3, 6).map((card) => card.id).reverse();
    const draft = await worker.fetch(
      request("/v1/admin/trial-game-cards", "PUT", "admin", {
        enabled: true,
        cardLimit: 3,
        selectedCardIds: selectedIds,
      }),
      { DB: db },
    );
    assert.equal(draft.status, 200);
    const published = await worker.fetch(
      request("/v1/admin/trial-game-cards/publish", "POST", "admin"),
      { DB: db },
    );
    assert.equal(published.status, 200);
    const { results: audit } = await db.prepare(`
      SELECT operator_uid, operator_role, metadata_json
      FROM admin_audit_log
      WHERE action = 'trial_game_cards_saved'
    `).all<{ operator_uid: string; operator_role: string; metadata_json: string }>();
    assert.equal(audit.length, 1);
    assert.equal(audit[0].operator_uid, "admin-1");
    assert.equal(audit[0].operator_role, "admin");
    assert.deepEqual(JSON.parse(audit[0].metadata_json).selectedCardIds, selectedIds);
    const customerCards = await worker.fetch(
      request("/v1/customer/game-cards", "GET", "customer-token"),
      { DB: db },
    );
    const customerDeck = await customerCards.json() as { cards: Array<{ id: string }> };
    assert.deepEqual(customerDeck.cards.map((card) => card.id), selectedIds);
  } finally {
    db.close();
  }
});

test("trial plan copy saves as a draft and reaches customers only after publishing", async () => {
  const db = new SqliteD1();
  try {
    const worker = createTestWorker();
    const cards = await publishDefaultDeck(db, worker);
    const name = "JUDO Starter Trial";
    const description = "Try a curated selection before choosing a subscription.";
    const features = [
      "Unlimited free trial games.",
      "Up to {cardLimit} cards in each game.",
      "Requires a verified customer account.",
      "A curated selection of JUDO cards.",
    ];
    const invalidFeatures = await worker.fetch(
      request("/v1/admin/trial-game-cards", "PUT", "admin", {
        enabled: true,
        cardLimit: 10,
        selectedCardIds: cards.slice(0, 10).map((card) => card.id),
        name,
        description,
        features: ["Unlimited games", " unlimited games "],
      }),
      { DB: db },
    );
    assert.equal(invalidFeatures.status, 400);

    const saved = await worker.fetch(
      request("/v1/admin/trial-game-cards", "PUT", "admin", {
        enabled: true,
        cardLimit: 10,
        maxPlayers: 6,
        selectedCardIds: cards.slice(0, 10).map((card) => card.id),
        name,
        description,
        features,
      }),
      { DB: db },
    );
    assert.equal(saved.status, 200);
    const savedBody = await saved.json() as {
      draft: { name: string; description: string; features: string[]; maxPlayers: number };
    };
    assert.equal(savedBody.draft.name, name);
    assert.equal(savedBody.draft.description, description);
    assert.deepEqual(savedBody.draft.features, features);
    assert.equal(savedBody.draft.maxPlayers, 6);

    const publicBeforePublish = await worker.fetch(request("/v1/free-trial"), { DB: db });
    const beforeSettings = await publicBeforePublish.json() as {
      name: string;
      description: string;
      features: string[];
      maxPlayers: number;
    };
    assert.equal(beforeSettings.name, "Free Trial");
    assert.equal(beforeSettings.maxPlayers, 8);
    assert.deepEqual(beforeSettings.features, [
      "Unlimited free trial games.",
      "Up to {cardLimit} cards in each game.",
      "Requires a verified customer account.",
    ]);

    const published = await worker.fetch(
      request("/v1/admin/trial-game-cards/publish", "POST", "admin"),
      { DB: db },
    );
    assert.equal(published.status, 200);
    const publicAfterPublish = await worker.fetch(request("/v1/free-trial"), { DB: db });
    const afterSettings = await publicAfterPublish.json() as {
      name: string;
      description: string;
      features: string[];
      maxPlayers: number;
    };
    assert.equal(afterSettings.name, name);
    assert.equal(afterSettings.description, description);
    assert.deepEqual(afterSettings.features, features);
    assert.equal(afterSettings.maxPlayers, 6);
  } finally {
    db.close();
  }
});

test("customers receive only the published trial deck, while entitled users receive the active deck", async () => {
  const db = new SqliteD1();
  try {
    const worker = createTestWorker();
    const cards = await publishDefaultDeck(db, worker);
    const savedTrialLimit = await worker.fetch(
      request("/v1/admin/trial-game-cards", "PUT", "admin", {
        enabled: true,
        cardLimit: 10,
        maxPlayers: 4,
        selectedCardIds: cards.slice(0, 10).map((card) => card.id),
        name: "Free Trial",
        description: "Play unlimited free trial games before choosing a subscription.",
        features: [
          "Unlimited free trial games.",
          "Up to {cardLimit} cards in each game.",
          "Requires a verified customer account.",
        ],
      }),
      { DB: db },
    );
    assert.equal(savedTrialLimit.status, 200);
    const publishedTrialLimit = await worker.fetch(
      request("/v1/admin/trial-game-cards/publish", "POST", "admin"),
      { DB: db },
    );
    assert.equal(publishedTrialLimit.status, 200);
    const unauthenticated = await worker.fetch(
      request("/v1/customer/game-cards"),
      { DB: db },
    );
    assert.equal(unauthenticated.status, 401);

    const trialResponse = await worker.fetch(
      request("/v1/customer/game-cards", "GET", "customer-token"),
      { DB: db },
    );
    assert.equal(trialResponse.status, 200);
    const trial = await trialResponse.json() as {
      cards: Array<{ id: string }>;
      accessType: string;
      planId: string;
      cardLimit: number;
      maxPlayers: number;
    };
    assert.equal(trial.accessType, "trial");
    assert.equal(trial.planId, "free-trial");
    assert.equal(trial.cardLimit, 10);
    assert.equal(trial.maxPlayers, 4);
    assert.deepEqual(trial.cards.map((card) => card.id), cards.slice(0, 10).map((card) => card.id));

    await db.prepare(`
      UPDATE subscription_plans SET max_players = 3 WHERE id = 'monthly'
    `).run();
    await db.prepare(`
      INSERT INTO customer_entitlements
        (id, uid, plan_id, status, starts_at_ms, expires_at_ms, source, source_reference)
      VALUES ('entitlement-paid', 'customer-1', 'monthly', 'active', 1, 9999999999999, 'razorpay', 'payment-1')
    `).run();
    const paidResponse = await worker.fetch(
      request("/v1/customer/game-cards", "GET", "customer-token"),
      { DB: db },
    );
    assert.equal(paidResponse.status, 200);
    const paid = await paidResponse.json() as {
      cards: Array<{ id: string }>;
      accessType: string;
      planId: string;
      cardLimit: number | null;
      maxPlayers: number;
    };
    assert.equal(paid.accessType, "subscription");
    assert.equal(paid.planId, "monthly");
    assert.equal(paid.cardLimit, null);
    assert.equal(paid.maxPlayers, 3);
    assert.deepEqual(paid.cards.map((card) => card.id), cards.map((card) => card.id));

    const paidCustomerTrialResponse = await worker.fetch(
      request("/v1/customer/game-cards?accessType=trial", "GET", "customer-token"),
      { DB: db },
    );
    assert.equal(paidCustomerTrialResponse.status, 200);
    const paidCustomerTrial = await paidCustomerTrialResponse.json() as {
      cards: Array<{ id: string }>;
      accessType: string;
      planId: string;
      cardLimit: number;
      maxPlayers: number;
    };
    assert.equal(paidCustomerTrial.accessType, "trial");
    assert.equal(paidCustomerTrial.planId, "free-trial");
    assert.equal(paidCustomerTrial.cardLimit, 10);
    assert.equal(paidCustomerTrial.maxPlayers, 4);
    assert.deepEqual(
      paidCustomerTrial.cards.map((card) => card.id),
      cards.slice(0, 10).map((card) => card.id),
    );

    await db.prepare(`
      INSERT INTO customer_account_status (uid, status, reason, operator_uid)
      VALUES ('customer-1', 'suspended', 'test suspension', 'admin-1')
    `).run();
    const suspendedResponse = await worker.fetch(
      request("/v1/customer/game-cards", "GET", "customer-token"),
      { DB: db },
    );
    assert.equal(suspendedResponse.status, 403);
  } finally {
    db.close();
  }
});

test("disabling a published trial blocks trial users without affecting paid access", async () => {
  const db = new SqliteD1();
  try {
    const worker = createTestWorker();
    const cards = await publishDefaultDeck(db, worker);
    const saveDisabledDraft = await worker.fetch(
      request("/v1/admin/trial-game-cards", "PUT", "admin", {
        enabled: false,
        cardLimit: 10,
        selectedCardIds: cards.slice(0, 10).map((card) => card.id),
      }),
      { DB: db },
    );
    assert.equal(saveDisabledDraft.status, 200);
    const publishDisabled = await worker.fetch(
      request("/v1/admin/trial-game-cards/publish", "POST", "admin"),
      { DB: db },
    );
    assert.equal(publishDisabled.status, 200);

    const trialResponse = await worker.fetch(
      request("/v1/customer/game-cards", "GET", "customer-token"),
      { DB: db },
    );
    assert.equal(trialResponse.status, 403);

    await db.prepare(`
      INSERT INTO customer_entitlements
        (id, uid, plan_id, status, starts_at_ms, expires_at_ms, source, source_reference)
      VALUES ('entitlement-admin-grant', 'customer-1', 'monthly', 'active', 1, 9999999999999, 'admin_granted', 'grant-1')
    `).run();
    const adminGrantResponse = await worker.fetch(
      request("/v1/customer/game-cards", "GET", "customer-token"),
      { DB: db },
    );
    assert.equal(adminGrantResponse.status, 403);

    await db.prepare(`
      INSERT INTO customer_entitlements
        (id, uid, plan_id, status, starts_at_ms, expires_at_ms, source, source_reference)
      VALUES ('entitlement-paid', 'customer-1', 'monthly', 'active', 1, 9999999999999, 'razorpay', 'payment-1')
    `).run();
    const paidResponse = await worker.fetch(
      request("/v1/customer/game-cards", "GET", "customer-token"),
      { DB: db },
    );
    assert.equal(paidResponse.status, 200);
    const paid = await paidResponse.json() as { cards: Array<{ id: string }>; accessType: string; planId: string };
    assert.equal(paid.accessType, "subscription");
    assert.equal(paid.planId, "monthly");
    assert.equal(paid.cards.length, cards.length);
  } finally {
    db.close();
  }
});
