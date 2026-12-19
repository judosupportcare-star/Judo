import assert from "node:assert/strict";
import test from "node:test";
import {
  AdminPaymentsError,
  buildAdminPaymentsUrl,
  fetchAdminPayments,
  getAdminPaymentsEndpoint,
  normalizeAdminPaymentsPage,
} from "../src/admin/payments-data.js";

const adminToken = "admin-id-token-should-never-leak";
const endpoint = "https://worker.example.invalid/v1/admin/payments";
const user = { uid: "owner-uid", email: "owner@example.invalid" };

function orderPage(overrides = {}) {
  return {
    records: [{
      id: "order-1",
      uid: "customer-1",
      planId: "monthly",
      razorpayOrderId: "provider_order_1",
      amountPaise: 8_900,
      currency: "INR",
      status: "created",
      createdAt: "2026-01-02 00:00:00",
      updatedAt: "2026-01-02 00:00:00",
    }],
    limit: 20,
    offset: 0,
    hasMore: false,
    ...overrides,
  };
}

function recordPage(overrides = {}) {
  return {
    records: [{
      id: "record-1",
      razorpayPaymentId: "pay_1",
      razorpayOrderId: "provider_order_1",
      uid: "customer-1",
      planId: "monthly",
      amountPaise: 8_900,
      currency: "INR",
      status: "captured",
      verifiedAt: "2026-01-02 00:00:10",
    }],
    limit: 20,
    offset: 0,
    hasMore: false,
    ...overrides,
  };
}

function expectAdminError(code) {
  return (error) => error instanceof AdminPaymentsError && error.code === code;
}

test("authenticated admin loads payments with a bearer token", async () => {
  let requestUrl = "";
  let requestOptions;
  let tokenUser;
  let tokenForceRefresh;
  const page = await fetchAdminPayments({
    user,
    getToken: async (requestedUser, forceRefresh) => {
      tokenUser = requestedUser;
      tokenForceRefresh = forceRefresh;
      return adminToken;
    },
    resolvePaymentsEndpoint: () => endpoint,
    fetchImpl: async (url, options) => {
      requestUrl = url;
      requestOptions = options;
      return Response.json({ paymentOrders: orderPage(), paymentRecords: recordPage() });
    },
  });

  assert.equal(tokenUser, user);
  assert.equal(tokenForceRefresh, true);
  assert.match(requestUrl, /^https:\/\/worker\.example\.invalid\/v1\/admin\/payments\?/);
  assert.equal(requestOptions.method, "GET");
  assert.equal(requestOptions.headers.authorization, `Bearer ${adminToken}`);
  assert.equal(requestOptions.credentials, "omit");
  assert.equal(requestOptions.cache, "no-store");
  assert.equal(requestOptions.redirect, "error");
  assert.equal(page.paymentOrders.records[0].id, "order-1");
  assert.equal(page.paymentRecords.records[0].id, "record-1");
});

test("default query carries pagination parameters", async () => {
  let requestUrl = "";
  await fetchAdminPayments({
    user,
    getToken: async () => adminToken,
    resolvePaymentsEndpoint: () => endpoint,
    fetchImpl: async (url) => {
      requestUrl = url;
      return Response.json({ paymentOrders: orderPage(), paymentRecords: recordPage() });
    },
  });

  const params = new URL(requestUrl).searchParams;
  assert.equal(params.get("limit"), "20");
  assert.equal(params.get("orderOffset"), "0");
  assert.equal(params.get("recordOffset"), "0");
  assert.equal(params.get("uid"), null);
  assert.equal(params.get("planId"), null);
  assert.equal(params.get("orderStatus"), null);
});

test("pagination parameters are forwarded to the Worker", async () => {
  let requestUrl = "";
  await fetchAdminPayments({
    user,
    getToken: async () => adminToken,
    resolvePaymentsEndpoint: () => endpoint,
    filters: { limit: 50, orderOffset: 40, recordOffset: 20 },
    fetchImpl: async (url) => {
      requestUrl = url;
      return Response.json({ paymentOrders: orderPage(), paymentRecords: recordPage() });
    },
  });

  const params = new URL(requestUrl).searchParams;
  assert.equal(params.get("limit"), "50");
  assert.equal(params.get("orderOffset"), "40");
  assert.equal(params.get("recordOffset"), "20");
});

test("filters are sent as bound query parameters and injection is encoded", async () => {
  let requestUrl = "";
  await fetchAdminPayments({
    user,
    getToken: async () => adminToken,
    resolvePaymentsEndpoint: () => endpoint,
    filters: { uid: "customer-1", planId: "monthly", status: "created" },
    fetchImpl: async (url) => {
      requestUrl = url;
      return Response.json({ paymentOrders: orderPage(), paymentRecords: recordPage() });
    },
  });

  const params = new URL(requestUrl).searchParams;
  assert.equal(params.get("uid"), "customer-1");
  assert.equal(params.get("planId"), "monthly");
  assert.equal(params.get("orderStatus"), "created");
  assert.equal(requestUrl.includes("customer-1"), true);

  const injected = buildAdminPaymentsUrl(endpoint, { uid: "' OR 1=1 --" });
  assert.equal(injected.includes("' OR 1=1 --"), false);
  assert.equal(new URL(injected).searchParams.get("uid"), "' OR 1=1 --");
});

test("empty payment_records are represented explicitly without failing", async () => {
  const page = await fetchAdminPayments({
    user,
    getToken: async () => adminToken,
    resolvePaymentsEndpoint: () => endpoint,
    fetchImpl: async () => Response.json({
      paymentOrders: orderPage(),
      paymentRecords: recordPage({ records: [], hasMore: false }),
    }),
  });

  assert.deepEqual(page.paymentRecords.records, []);
  assert.equal(page.paymentRecords.hasMore, false);
  assert.equal(page.paymentOrders.records.length, 1);
});

test("a customer token (403) is rejected as forbidden", async () => {
  await assert.rejects(
    fetchAdminPayments({
      user,
      getToken: async () => adminToken,
      resolvePaymentsEndpoint: () => endpoint,
      fetchImpl: async () => Response.json({ error: "Administrator access is required." }, { status: 403 }),
    }),
    expectAdminError("forbidden"),
  );
});

test("missing and expired sessions (401) are rejected as unauthorized", async () => {
  await assert.rejects(
    fetchAdminPayments({
      user,
      getToken: async () => adminToken,
      resolvePaymentsEndpoint: () => endpoint,
      fetchImpl: async () => Response.json({ error: "unauthenticated" }, { status: 401 }),
    }),
    expectAdminError("unauthorized"),
  );

  await assert.rejects(
    fetchAdminPayments({
      user: null,
      getToken: async () => adminToken,
      resolvePaymentsEndpoint: () => endpoint,
      fetchImpl: async () => Response.json({}, { status: 200 }),
    }),
    expectAdminError("unauthorized"),
  );
});

test("service-unavailable responses (503) and network failures fail closed", async () => {
  await assert.rejects(
    fetchAdminPayments({
      user,
      getToken: async () => adminToken,
      resolvePaymentsEndpoint: () => endpoint,
      fetchImpl: async () => Response.json({ error: "unavailable" }, { status: 503 }),
    }),
    expectAdminError("service-unavailable"),
  );

  await assert.rejects(
    fetchAdminPayments({
      user,
      getToken: async () => adminToken,
      resolvePaymentsEndpoint: () => endpoint,
      fetchImpl: async () => {
        throw new Error("network down");
      },
    }),
    expectAdminError("service-unavailable"),
  );
});

test("a missing user never requests a token or contacts the Worker", async () => {
  let tokenCalls = 0;
  let fetchCalls = 0;
  await assert.rejects(
    fetchAdminPayments({
      user: null,
      getToken: async () => {
        tokenCalls += 1;
        return adminToken;
      },
      resolvePaymentsEndpoint: () => endpoint,
      fetchImpl: async () => {
        fetchCalls += 1;
        return Response.json({});
      },
    }),
    expectAdminError("unauthorized"),
  );
  assert.equal(tokenCalls, 0);
  assert.equal(fetchCalls, 0);
});

test("malformed Worker responses are rejected without exposing the token", async () => {
  await assert.rejects(
    fetchAdminPayments({
      user,
      getToken: async () => adminToken,
      resolvePaymentsEndpoint: () => endpoint,
      fetchImpl: async () => Response.json({ paymentOrders: { records: [{}] }, paymentRecords: recordPage() }),
    }),
    expectAdminError("invalid-response"),
  );
});

test("error messages and URLs never contain the Firebase token", async () => {
  let error;
  try {
    await fetchAdminPayments({
      user,
      getToken: async () => adminToken,
      resolvePaymentsEndpoint: () => endpoint,
      fetchImpl: async () => Response.json({ error: "forbidden" }, { status: 403 }),
    });
  } catch (caught) {
    error = caught;
  }

  assert.equal(error.message.includes(adminToken), false);
  assert.equal(JSON.stringify(endpoint).includes(adminToken), false);
});

test("the payments endpoint is derived from the trusted Worker base", () => {
  const resolved = getAdminPaymentsEndpoint({
    isDevelopment: true,
    configuredEndpoint: "",
  });
  assert.equal(resolved, "/__local-payment-api/v1/admin/payments");

  const production = getAdminPaymentsEndpoint({
    isDevelopment: false,
    configuredEndpoint:
      "https://damp-morning-0d91judo-payment-api.shaikgraphix.workers.dev/v1/customer/identity",
  });
  assert.equal(
    production,
    "https://damp-morning-0d91judo-payment-api.shaikgraphix.workers.dev/v1/admin/payments",
  );
});

test("normalizes a valid page and rejects a page missing a collection", () => {
  const normalized = normalizeAdminPaymentsPage({
    paymentOrders: orderPage(),
    paymentRecords: recordPage(),
  });
  assert.equal(normalized.paymentOrders.records.length, 1);

  assert.throws(
    () => normalizeAdminPaymentsPage({ paymentOrders: orderPage() }),
    expectAdminError("invalid-response"),
  );
});
