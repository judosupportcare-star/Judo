import assert from "node:assert/strict";
import { test } from "node:test";
import {
  exportJWK,
  generateKeyPair,
  SignJWT,
} from "jose";
import { createWorker } from "../src/index.ts";
import { createFirebaseAdminAuthenticator } from "../src/auth/firebase-admin.ts";
import type { FirebaseAdminIdentity } from "../src/auth/firebase-admin.ts";

const projectId = "judo-20058";
const issuer = `https://securetoken.google.com/${projectId}`;
const currentTimeSeconds = Math.floor(Date.now() / 1_000);
const currentTimeMs = currentTimeSeconds * 1_000;
const keyPair = await generateKeyPair("RS256", { modulusLength: 2_048 });
const otherKeyPair = await generateKeyPair("RS256", { modulusLength: 2_048 });
const publicJwk = {
  ...await exportJWK(keyPair.publicKey),
  alg: "RS256",
  kid: "admin-test-key",
  use: "sig",
};
const providerSecret = "unit-test-only-secret";

async function makeToken(overrides: Record<string, unknown> = {}, key = keyPair.privateKey): Promise<string> {
  const payload = {
    iss: issuer,
    aud: projectId,
    sub: "admin-uid",
    email: "admin@example.invalid",
    email_verified: true,
    iat: currentTimeSeconds,
    exp: currentTimeSeconds + 300,
    ...overrides,
  };
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "RS256", kid: "admin-test-key" })
    .sign(key);
}

function adminAuthenticator() {
  return createFirebaseAdminAuthenticator({
    fetchJwks: async () => new Response(JSON.stringify({ keys: [publicJwk] }), {
      headers: { "cache-control": "public, max-age=3600", "content-type": "application/json" },
    }),
    now: () => currentTimeMs,
  });
}

function workerWithAdminAuth() {
  return createWorker(async () => {
    throw new Error("Customer authentication must not authorize admin payments.");
  }, {
    authenticateAdmin: adminAuthenticator().authenticateRequest,
  });
}

function emptyDatabase() {
  return {
    prepare() {
      return {
        bind() {
          return { async all() { return { results: [] }; } };
        },
      };
    },
  };
}

interface StoredOrder {
  id: string;
  uid: string;
  plan_id: string;
  razorpay_order_id: string | null;
  amount_paise: number;
  currency: string;
  status: string;
  created_at: string;
  updated_at: string;
  idempotency_key: string;
}

interface StoredRecord {
  id: string;
  razorpay_payment_id: string;
  razorpay_order_id: string;
  uid: string;
  plan_id: string;
  amount_paise: number;
  currency: string;
  status: string;
  verified_at: string;
}

class AdminReadDatabase {
  queries: Array<{ sql: string; values: (string | number)[] }> = [];
  writeAttempts = 0;
  orders: StoredOrder[] = [];
  records: StoredRecord[] = [];

  prepare(sql: string) {
    return {
      bind: (...values: (string | number)[]) => ({
        all: async () => {
          this.queries.push({ sql, values });
          assert.equal(/\b(INSERT|UPDATE|DELETE|DROP|ALTER)\b/i.test(sql), false);
          assert.match(sql, /^SELECT /);
          for (const value of values) {
            if (typeof value === "string") {
              assert.equal(sql.includes(value), false);
            }
          }
          const limit = Number(values.at(-2));
          const offset = Number(values.at(-1));
          const filterValues = values.slice(0, -2);
          const filters = [...sql.matchAll(/\b(uid|plan_id|status|payment_status) = \?/g)].map((match) => match[1]);
          assert.equal(filters.length, filterValues.length);
          const selected = sql.match(/SELECT (.+) FROM/)?.[1].split(",").map((column) => column.trim()) ?? [];
          const source = sql.includes("FROM payment_orders") ? this.orders : this.records;
          const sortKey = sql.includes("FROM payment_orders") ? "created_at" : "verified_at";
          const matched = source
            .filter((row) => filters.every((column, index) => (
              (column === "payment_status" ? row.status : row[column as keyof typeof row]) === filterValues[index]
            )))
            .sort((left, right) => {
              const leftKey = String(left[sortKey as keyof typeof left]);
              const rightKey = String(right[sortKey as keyof typeof right]);
              if (leftKey === rightKey) {
                return left.id < right.id ? 1 : -1;
              }
              return leftKey < rightKey ? 1 : -1;
            })
            .slice(offset, offset + limit)
            .map((row) => Object.fromEntries(selected.map((column) => [column, row[column as keyof typeof row]])));
          return { results: matched };
        },
        run: async () => {
          this.writeAttempts += 1;
          throw new Error("Admin payments must not write.");
        },
      }),
    };
  }
}

function paymentsRequest(path: string, token?: string | null, method = "GET"): Request {
  const headers = new Headers();
  if (token) {
    headers.set("authorization", `Bearer ${token}`);
  }
  return new Request(`https://worker.local${path}`, { method, headers });
}

test("missing admin token receives 401 and does not query D1", async () => {
  let queries = 0;
  const response = await workerWithAdminAuth().fetch(paymentsRequest("/v1/admin/payments", null), {
    DB: { prepare() { queries += 1; throw new Error("D1 must not be queried"); } },
  });

  assert.equal(response.status, 401);
  assert.equal(queries, 0);
});

test("invalid admin token receives 401 and does not query D1", async () => {
  const token = await makeToken({ admin: true, role: "owner" }, otherKeyPair.privateKey);
  let queries = 0;
  const response = await workerWithAdminAuth().fetch(paymentsRequest("/v1/admin/payments", token), {
    DB: { prepare() { queries += 1; throw new Error("D1 must not be queried"); } },
  });

  assert.equal(response.status, 401);
  assert.equal(queries, 0);
});

test("customer token receives 403 and does not query D1", async () => {
  const token = await makeToken({ sub: "customer-uid", email: "customer@example.invalid" });
  let queries = 0;
  const response = await workerWithAdminAuth().fetch(paymentsRequest("/v1/admin/payments", token), {
    DB: { prepare() { queries += 1; throw new Error("D1 must not be queried"); } },
    RAZORPAY_KEY_SECRET: providerSecret,
  });
  const body = await response.json();

  assert.equal(response.status, 403);
  assert.equal(queries, 0);
  assert.equal(JSON.stringify(body).includes(providerSecret), false);
});

test("owner, admin, and support tokens can read separated payment collections", async () => {
  for (const role of ["owner", "admin", "support"] as const) {
    const token = await makeToken({ admin: true, role, sub: `${role}-uid` });
    const response = await workerWithAdminAuth().fetch(paymentsRequest("/v1/admin/payments", token), {
      DB: emptyDatabase(),
      RAZORPAY_KEY_ID: "rzp_test_unit_key",
      RAZORPAY_KEY_SECRET: providerSecret,
    });
    const body = await response.json() as {
      paymentOrders: { records: unknown[] };
      paymentRecords: { records: unknown[] };
    };

    assert.equal(response.status, 200);
    assert.deepEqual(body.paymentOrders.records, []);
    assert.deepEqual(body.paymentRecords.records, []);
    assert.equal(JSON.stringify(body).includes(providerSecret), false);
    assert.equal(JSON.stringify(body).includes("rzp_test_unit_key"), false);
  }
});

test("admin tokens with unverified email or omitted role compatibility claim succeed, unknown roles fail", async () => {
  const compatToken = await makeToken({
    admin: true,
    email_verified: false,
    role: undefined,
    sub: "legacy-admin-uid",
  });
  const compatResponse = await workerWithAdminAuth().fetch(
    paymentsRequest("/v1/admin/payments", compatToken),
    { DB: emptyDatabase() },
  );
  assert.equal(compatResponse.status, 200);

  const unknownRoleToken = await makeToken({
    admin: true,
    role: "guest",
    sub: "unknown-role-uid",
  });
  const unknownRoleResponse = await workerWithAdminAuth().fetch(
    paymentsRequest("/v1/admin/payments", unknownRoleToken),
    { DB: emptyDatabase() },
  );
  assert.equal(unknownRoleResponse.status, 403);
});

test("pagination returns separate pages and hasMore without write queries", async () => {
  const database = new AdminReadDatabase();
  database.orders = [1, 2, 3].map((index) => ({
    id: `order-${index}`,
    uid: "customer-1",
    plan_id: "monthly",
    razorpay_order_id: `provider-order-${index}`,
    amount_paise: 8_900,
    currency: "INR",
    status: "created",
    created_at: `2026-01-0${index} 00:00:00`,
    updated_at: `2026-01-0${index} 00:00:00`,
    idempotency_key: `key-${index}`,
  }));
  database.records = [1, 2].map((index) => ({
    id: `record-${index}`,
    razorpay_payment_id: `pay_${index}`,
    razorpay_order_id: `provider-order-${index}`,
    uid: "customer-1",
    plan_id: "monthly",
    amount_paise: 8_900,
    currency: "INR",
    status: "captured",
    verified_at: `2026-02-0${index} 00:00:00`,
  }));
  const admin: FirebaseAdminIdentity = {
    uid: "owner-uid",
    email: "owner@example.invalid",
    role: "owner",
  };
  const worker = createWorker(async () => {
    throw new Error("Customer authentication must not authorize admin payments.");
  }, {
    authenticateAdmin: async () => admin,
  });
  const response = await worker.fetch(
    paymentsRequest("/v1/admin/payments?limit=1&orderOffset=1&recordOffset=0"),
    { DB: database, RAZORPAY_KEY_SECRET: providerSecret },
  );
  const body = await response.json() as {
    paymentOrders: { records: Array<{ id: string }>; limit: number; offset: number; hasMore: boolean };
    paymentRecords: { records: Array<{ id: string }>; offset: number; hasMore: boolean };
  };

  assert.equal(response.status, 200);
  assert.deepEqual(body.paymentOrders.records.map((record) => record.id), ["order-2"]);
  assert.equal(body.paymentOrders.limit, 1);
  assert.equal(body.paymentOrders.offset, 1);
  assert.equal(body.paymentOrders.hasMore, true);
  assert.deepEqual(body.paymentRecords.records.map((record) => record.id), ["record-2"]);
  assert.equal(body.paymentRecords.offset, 0);
  assert.equal(body.paymentRecords.hasMore, true);
  assert.equal(database.writeAttempts, 0);
  assert.equal(JSON.stringify(body).includes("key-1"), false);
  assert.equal(JSON.stringify(body).includes(providerSecret), false);
  assert.equal(database.queries.every((query) => query.sql.startsWith("SELECT")), true);
});

test("payment filters are bound parameters and unsafe filters are rejected", async () => {
  const database = new AdminReadDatabase();
  database.orders = [
    {
      id: "order-kept",
      uid: "customer-1",
      plan_id: "monthly",
      razorpay_order_id: null,
      amount_paise: 8_900,
      currency: "INR",
      status: "failed",
      created_at: "2026-01-02 00:00:00",
      updated_at: "2026-01-02 00:00:00",
      idempotency_key: "kept-key",
    },
    {
      id: "order-other",
      uid: "customer-2",
      plan_id: "yearly",
      razorpay_order_id: "provider-order",
      amount_paise: 49_900,
      currency: "INR",
      status: "created",
      created_at: "2026-01-03 00:00:00",
      updated_at: "2026-01-03 00:00:00",
      idempotency_key: "other-key",
    },
  ];
  const worker = createWorker(async () => {
    throw new Error("Customer authentication must not authorize admin payments.");
  }, {
    authenticateAdmin: async () => ({
      uid: "support-uid",
      email: "support@example.invalid",
      role: "support" as const,
    }),
  });
  const injected = await worker.fetch(
    paymentsRequest("/v1/admin/payments?uid=' OR 1=1 --"),
    { DB: database },
  );

  assert.equal(injected.status, 400);
  assert.equal(database.queries.length, 0);
  assert.equal(database.writeAttempts, 0);

  const filtered = await worker.fetch(
    paymentsRequest("/v1/admin/payments?uid=customer-1&planId=monthly&orderStatus=failed"),
    { DB: database },
  );
  const body = await filtered.json() as { paymentOrders: { records: Array<{ id: string }> } };
  const orderQuery = database.queries.find((query) => query.sql.includes("FROM payment_orders"));

  assert.equal(filtered.status, 200);
  assert.deepEqual(body.paymentOrders.records.map((record) => record.id), ["order-kept"]);
  assert.match(orderQuery?.sql ?? "", /uid = \?/);
  assert.match(orderQuery?.sql ?? "", /plan_id = \?/);
  assert.match(orderQuery?.sql ?? "", /status = \?/);
  assert.deepEqual(orderQuery?.values.slice(0, 3), ["customer-1", "monthly", "failed"]);
  assert.equal(orderQuery?.sql.includes("customer-1"), false);
  assert.equal(orderQuery?.sql.includes("' OR 1=1 --"), false);
});

test("admin payment reads reject write methods before touching D1", async () => {
  let queries = 0;
  const worker = createWorker(async () => {
    throw new Error("Customer authentication must not authorize admin payments.");
  }, {
    authenticateAdmin: async () => {
      throw new Error("Write methods must be rejected before authorization.");
    },
  });

  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    const response = await worker.fetch(paymentsRequest("/v1/admin/payments", "ignored", method), {
      DB: { prepare() { queries += 1; throw new Error("D1 must not be queried"); } },
    });
    assert.equal(response.status, 405);
  }
  assert.equal(queries, 0);
});
