import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createWorker,
} from "../src/index.ts";
import {
  FirebaseCustomerTokenError,
  FirebaseSigningKeyUnavailableError,
  type FirebaseCustomerIdentity,
} from "../src/auth/firebase-customer.ts";

const customer: FirebaseCustomerIdentity = {
  uid: "verified-customer-uid",
  email: "customer@example.invalid",
};

function jsonResponse(response: Response): Promise<any> {
  return response.json();
}

function makeRequest(path: string, method = "GET"): Request {
  return new Request(`https://worker.local${path}`, { method });
}

test("public plan catalog reflects active supported plans from D1", async () => {
  const rows = [
    {
      id: "monthly",
      name: "Monthly Plus",
      price_paise: 12_500,
      duration_months: 2,
      max_players: 4,
      penalty_cards_enabled: 0,
      penalty_cards_restriction: "temporary",
      description: "Updated monthly plan.",
      features_json: '["Updated feature"]',
      badge: "NEW",
    },
    {
      id: "yearly",
      name: "Yearly",
      price_paise: 49_900,
      duration_months: 12,
      max_players: 8,
      penalty_cards_enabled: 1,
      penalty_cards_restriction: "upgrade",
      description: "Yearly plan.",
      features_json: "[]",
      badge: "",
    },
  ];
  let planQuery = "";
  const worker = createWorker(async () => {
    throw new Error("plan catalog must not authenticate");
  });
  const response = await worker.fetch(makeRequest("/v1/plans"), {
    DB: {
      prepare(query: string) {
        planQuery = query;
        return {
          bind() {
            return { all: async () => ({ results: rows }) };
          },
        };
      },
    },
  });
  const body = await jsonResponse(response);

  assert.equal(response.status, 200);
  assert.match(planQuery, /active = 1 AND archived_at IS NULL/);
  assert.deepEqual(body.plans, [
    {
      id: "monthly",
      name: "Monthly Plus",
      priceMinorUnits: 12_500,
      currency: "INR",
      durationMonths: 2,
      billingPeriod: "Every 2 months",
      description: "Updated monthly plan.",
      badge: "NEW",
      features: ["Updated feature"],
      maxPlayers: 4,
      penaltyCardsEnabled: false,
      penaltyCardsRestriction: "temporary",
    },
    {
      id: "yearly",
      name: "Yearly",
      priceMinorUnits: 49_900,
      currency: "INR",
      durationMonths: 12,
      billingPeriod: "Every 12 months",
      description: "Yearly plan.",
      badge: "",
      features: [],
      maxPlayers: 8,
      penaltyCardsEnabled: true,
      penaltyCardsRestriction: "upgrade",
    },
  ]);
});

test("public plans fail closed without D1", async () => {
  const worker = createWorker(async () => {
    throw new Error("plan catalog must not authenticate");
  });
  const response = await worker.fetch(makeRequest("/v1/plans"), {});

  assert.equal(response.status, 503);
});

test("customer entitlement reads are isolated to the verified token UID and exclude expired rows", async () => {
  const now = Date.now();
  const boundValues: (number | string)[] = [];
  let query = "";
  const records = [
    { uid: customer.uid, plan_id: "monthly", source: "razorpay", status: "active", starts_at_ms: now - 1_000, expires_at_ms: now + 60_000 },
    { uid: customer.uid, plan_id: "yearly", source: "razorpay", status: "active", starts_at_ms: now - 20_000, expires_at_ms: now - 1_000 },
    { uid: "another-customer", plan_id: "quarterly", source: "razorpay", status: "active", starts_at_ms: now - 1_000, expires_at_ms: now + 60_000 },
    { uid: customer.uid, plan_id: "lifetime", source: "admin_granted", status: "active", starts_at_ms: now - 1_000, expires_at_ms: null },
  ];
  const DB = {
    prepare(statement: string) {
      query = statement;
      return {
        bind(...values: (number | string)[]) {
          boundValues.push(...values);
          return {
            async all() {
              const [uid, currentTime, expiresAfter] = values;
              return {
                results: records.filter((row) => (
                  row.uid === uid
                  && ["razorpay", "private_free_code"].includes(row.source)
                  && row.status === "active"
                  && row.starts_at_ms <= currentTime
                  && (row.expires_at_ms === null || row.expires_at_ms > expiresAfter)
                )),
              };
            },
          };
        },
      };
    },
  };
  const worker = createWorker(async () => customer);
  const response = await worker.fetch(makeRequest("/v1/customer/entitlements"), { DB });
  const body = await jsonResponse(response);

  assert.equal(response.status, 200);
  assert.deepEqual(body.entitlements, [{
    planId: "monthly",
    startsAt: records[0].starts_at_ms,
    expiresAt: records[0].expires_at_ms,
  }]);
  assert.equal(boundValues[0], customer.uid);
  assert.equal(typeof boundValues[1], "number");
  assert.equal(boundValues[1], boundValues[2]);
  assert.ok(boundValues[1] >= now);
  assert.match(query, /WHERE entitlement\.uid = \?/);
  assert.match(query, /starts_at_ms <= \?/);
  assert.match(query, /expires_at_ms > \?/);
  assert.match(query, /source IN \('razorpay', 'private_free_code'\)/);
});

test("unauthenticated entitlement reads fail closed without querying D1", async () => {
  let queryCount = 0;
  const worker = createWorker(async () => {
    throw new FirebaseCustomerTokenError();
  });
  const response = await worker.fetch(makeRequest("/v1/customer/entitlements"), {
    DB: {
      prepare() {
        queryCount += 1;
        throw new Error("D1 must not be queried");
      },
    },
  });

  assert.equal(response.status, 401);
  assert.equal(queryCount, 0);
});

test("removed Free Access provisioning endpoints fall through to the generic Worker response", async () => {
  const worker = createWorker();
  const adminEndpoint = await worker.fetch(makeRequest("/v1/admin/free-access"), {});
  const passwordEndpoint = await worker.fetch(
    makeRequest("/v1/customer/provisioned-password-changed", "POST"),
    {},
  );

  assert.equal(await adminEndpoint.text(), "JUDO local Worker scaffold");
  assert.equal(await passwordEndpoint.text(), "JUDO local Worker scaffold");
});

test("unavailable Firebase signing keys fail closed", async () => {
  const worker = createWorker(async () => {
    throw new FirebaseSigningKeyUnavailableError();
  });
  const response = await worker.fetch(makeRequest("/v1/customer/entitlements"), {
    DB: { prepare() { throw new Error("D1 must not be queried"); } },
  });

  assert.equal(response.status, 503);
});

test("missing D1 binding and database errors fail closed", async () => {
  const worker = createWorker(async () => customer);
  const missingBinding = await worker.fetch(makeRequest("/v1/customer/entitlements"), {});
  assert.equal(missingBinding.status, 503);

  const databaseFailure = await worker.fetch(makeRequest("/v1/customer/entitlements"), {
    DB: {
      prepare() {
        throw new Error("database failure");
      },
    },
  });
  assert.equal(databaseFailure.status, 503);
  assert.equal((await jsonResponse(databaseFailure)).error.includes("database failure"), false);
});
