import assert from "node:assert/strict";
import test from "node:test";
import {
  clearCustomerPaymentIdempotencyKey,
  clearCustomerPaymentIdempotencyKeysForCustomer,
  createCustomerPaymentOrder,
  CustomerPaymentError,
  fetchCustomerPaymentOrderStatus,
  generatePaymentIdempotencyKey,
  getCustomerPaymentIdempotencyKey,
  getCustomerPaymentOrdersEndpoint,
  loadRazorpayCheckout,
  previewCustomerCoupon,
  verifyCustomerPayment,
  withCustomerCheckoutLock,
} from "../src/components/customer-payments.js";

const localIdentityEndpoint = "/__local-payment-api/v1/customer/identity";
const trustedIdentityEndpoint =
  "https://damp-morning-0d91judo-payment-api.shaikgraphix.workers.dev/v1/customer/identity";
const idempotencyKey = "223e4567-e89b-42d3-a456-426614174000";
const paymentSignature = "a".repeat(64);

class SerialLockManager {
  tails = new Map();

  request(name, _options, callback) {
    const previous = this.tails.get(name) ?? Promise.resolve();
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate);
    this.tails.set(name, tail);

    return previous.then(async () => {
      try {
        return await callback({ name });
      } finally {
        release();
        if (this.tails.get(name) === tail) {
          this.tails.delete(name);
        }
      }
    });
  }
}

function deferred() {
  let resolve;
  const promise = new Promise((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}

test("payment endpoints follow the local proxy and exact trusted production Worker", async () => {
  assert.equal(getCustomerPaymentOrdersEndpoint({
    resolveIdentityEndpoint: () => localIdentityEndpoint,
  }), "/__local-payment-api/v1/customer/payment-orders");
  assert.equal(getCustomerPaymentOrdersEndpoint({
    resolveIdentityEndpoint: () => trustedIdentityEndpoint,
  }), "https://damp-morning-0d91judo-payment-api.shaikgraphix.workers.dev/v1/customer/payment-orders");

  let requestUrl;
  await fetchCustomerPaymentOrderStatus({
    token: "firebase-id-token",
    resolveIdentityEndpoint: () => localIdentityEndpoint,
    fetchImpl: async (url) => {
      requestUrl = url;
      return Response.json({ attempt: null });
    },
  });
  assert.equal(requestUrl, "/__local-payment-api/v1/customer/payment-orders/status");
});

test("payment status explains missing Razorpay Test Mode configuration", async () => {
  await assert.rejects(
    fetchCustomerPaymentOrderStatus({
      token: "firebase-id-token",
      resolveIdentityEndpoint: () => localIdentityEndpoint,
      fetchImpl: async () => Response.json({
        error: "Razorpay Test Mode credentials are not configured for this Worker.",
        code: "razorpay-test-credentials-missing",
      }, { status: 503 }),
    }),
    (error) => error instanceof CustomerPaymentError
      && error.code === "status-unavailable"
      && error.message.includes("Razorpay Test Mode is not configured"),
  );
});

test("payment endpoints reject untrusted identity endpoints before fetching", async () => {
  let fetchCount = 0;
  const options = {
    planId: "monthly",
    token: "firebase-id-token",
    idempotencyKey,
    resolveIdentityEndpoint: () => "https://untrusted.example/v1/customer/identity",
    fetchImpl: async () => {
      fetchCount += 1;
      return Response.json({});
    },
  };
  await assert.rejects(
    createCustomerPaymentOrder(options),
    (error) => error instanceof CustomerPaymentError && error.code === "endpoint-not-configured",
  );
  await assert.rejects(
    fetchCustomerPaymentOrderStatus(options),
    (error) => error instanceof CustomerPaymentError && error.code === "endpoint-not-configured",
  );
  await assert.rejects(
    verifyCustomerPayment({
      ...options,
      orderId: "order_test123",
      paymentId: "pay_test123",
      signature: paymentSignature,
    }),
    (error) => error instanceof CustomerPaymentError && error.code === "endpoint-not-configured",
  );
  assert.equal(fetchCount, 0);
});

test("payment order request sends only plan, bearer token, and idempotency key", async () => {
  let requestUrl;
  let requestOptions;
  const order = await createCustomerPaymentOrder({
    planId: "quarterly",
    token: "firebase-id-token",
    idempotencyKey,
    resolveIdentityEndpoint: () => localIdentityEndpoint,
    fetchImpl: async (url, options) => {
      requestUrl = url;
      requestOptions = options;
      return Response.json({
        orderId: "order_test123",
        amount: 19_900,
        currency: "INR",
        keyId: "rzp_test_public123",
      });
    },
  });

  assert.equal(requestUrl, "/__local-payment-api/v1/customer/payment-orders");
  assert.equal(requestOptions.method, "POST");
  assert.equal(requestOptions.headers.authorization, "Bearer firebase-id-token");
  assert.equal(requestOptions.headers["idempotency-key"], idempotencyKey);
  assert.deepEqual(JSON.parse(requestOptions.body), { planId: "quarterly" });
  assert.equal(requestOptions.cache, "no-store");
  assert.equal(requestOptions.credentials, "omit");
  assert.equal(requestOptions.redirect, "error");
  assert.deepEqual(order, {
    orderId: "order_test123",
    amount: 19_900,
    currency: "INR",
    keyId: "rzp_test_public123",
  });
  assert.equal(JSON.stringify(order).includes("firebase-id-token"), false);
});

test("payment order request rejects invalid arguments and malformed responses", async () => {
  let fetchCount = 0;
  const options = {
    token: "firebase-id-token",
    idempotencyKey,
    resolveIdentityEndpoint: () => localIdentityEndpoint,
    fetchImpl: async () => {
      fetchCount += 1;
      return Response.json({});
    },
  };
  await assert.rejects(
    createCustomerPaymentOrder({ ...options, planId: "invalid" }),
    (error) => error instanceof CustomerPaymentError && error.code === "invalid-plan",
  );
  await assert.rejects(
    createCustomerPaymentOrder({ ...options, planId: "monthly", token: "" }),
    (error) => error instanceof CustomerPaymentError && error.code === "missing-token",
  );
  await assert.rejects(
    createCustomerPaymentOrder({
      ...options,
      planId: "monthly",
      idempotencyKey: "not-a-uuid",
    }),
    (error) => error instanceof CustomerPaymentError && error.code === "invalid-idempotency-key",
  );

  for (const body of [
    { orderId: "not-an-order", amount: 8_900, currency: "INR", keyId: "rzp_test_key1" },
    { orderId: "order_test123", amount: 0, currency: "INR", keyId: "rzp_test_key1" },
    { orderId: "order_test123", amount: 8_900, currency: "USD", keyId: "rzp_test_key1" },
    { orderId: "order_test123", amount: 8_900, currency: "INR", keyId: "rzp_live_key1" },
  ]) {
    await assert.rejects(
      createCustomerPaymentOrder({
        ...options,
        planId: "monthly",
        fetchImpl: async () => Response.json(body),
      }),
      (error) => error instanceof CustomerPaymentError && error.code === "invalid-response",
    );
  }
  assert.equal(fetchCount, 0);
});

test("order failures are safe and a 409 explains active server recovery", async () => {
  const base = {
    planId: "monthly",
    token: "firebase-id-token",
    idempotencyKey,
    resolveIdentityEndpoint: () => localIdentityEndpoint,
  };
  await assert.rejects(
    createCustomerPaymentOrder({
      ...base,
      fetchImpl: async () => {
        throw new Error("sensitive provider response");
      },
    }),
    (error) => error instanceof CustomerPaymentError
      && error.code === "order-outcome-uncertain"
      && error.message.includes("safely check this checkout attempt")
      && !error.message.includes("sensitive provider response"),
  );
  await assert.rejects(
    createCustomerPaymentOrder({
      ...base,
      fetchImpl: async () => new Response("sensitive details", { status: 409 }),
    }),
    (error) => error instanceof CustomerPaymentError
      && error.code === "attempt-conflict"
      && error.message.includes("No new payment was created")
      && !error.message.includes("sensitive details"),
  );
});

test("idempotency keys are secure, reused only for the same in-memory customer-plan pair", () => {
  assert.equal(
    generatePaymentIdempotencyKey({ randomUUID: () => idempotencyKey }),
    idempotencyKey,
  );
  assert.throws(
    () => generatePaymentIdempotencyKey({}),
    (error) => error instanceof CustomerPaymentError && error.code === "secure-random-unavailable",
  );

  const monthlyKey = getCustomerPaymentIdempotencyKey(
    "payment-test-customer-a",
    "monthly",
    () => idempotencyKey,
  );
  assert.equal(monthlyKey, idempotencyKey);
  assert.equal(
    getCustomerPaymentIdempotencyKey(
      "payment-test-customer-a",
      "monthly",
      () => "323e4567-e89b-42d3-a456-426614174000",
    ),
    idempotencyKey,
  );
  assert.notEqual(
    getCustomerPaymentIdempotencyKey(
      "payment-test-customer-a",
      "yearly",
      () => "423e4567-e89b-42d3-a456-426614174000",
    ),
    idempotencyKey,
  );
  assert.notEqual(
    getCustomerPaymentIdempotencyKey(
      "payment-test-customer-b",
      "monthly",
      () => "523e4567-e89b-42d3-a456-426614174000",
    ),
    idempotencyKey,
  );
  clearCustomerPaymentIdempotencyKey("payment-test-customer-a", "monthly");
});

test("a successful empty server status clears only that customer's stale retry keys", async () => {
  const uid = "payment-test-completed-customer";
  const otherUid = "payment-test-other-customer";
  const oldKeys = new Map([
    ["monthly", "623e4567-e89b-42d3-a456-426614174000"],
    ["yearly", "723e4567-e89b-42d3-a456-426614174000"],
  ]);
  for (const [planId, key] of oldKeys) {
    assert.equal(getCustomerPaymentIdempotencyKey(uid, planId, () => key), key);
  }
  const otherKey = "823e4567-e89b-42d3-a456-426614174000";
  getCustomerPaymentIdempotencyKey(otherUid, "monthly", () => otherKey);

  const attempt = await fetchCustomerPaymentOrderStatus({
    token: "firebase-id-token",
    resolveIdentityEndpoint: () => localIdentityEndpoint,
    fetchImpl: async () => Response.json({ attempt: null }),
  });
  assert.equal(attempt, null);
  clearCustomerPaymentIdempotencyKeysForCustomer(uid);

  assert.notEqual(
    getCustomerPaymentIdempotencyKey(
      uid,
      "monthly",
      () => "923e4567-e89b-42d3-a456-426614174000",
    ),
    oldKeys.get("monthly"),
  );
  assert.notEqual(
    getCustomerPaymentIdempotencyKey(
      uid,
      "yearly",
      () => "a23e4567-e89b-42d3-a456-426614174000",
    ),
    oldKeys.get("yearly"),
  );
  assert.equal(
    getCustomerPaymentIdempotencyKey(otherUid, "monthly"),
    otherKey,
  );
  clearCustomerPaymentIdempotencyKeysForCustomer(uid);
  clearCustomerPaymentIdempotencyKeysForCustomer(otherUid);
});

test("payment status requests are authenticated, no-store, and validate server state", async () => {
  let requestUrl;
  let requestOptions;
  const attempt = await fetchCustomerPaymentOrderStatus({
    token: "firebase-id-token",
    resolveIdentityEndpoint: () => localIdentityEndpoint,
    fetchImpl: async (url, options) => {
      requestUrl = url;
      requestOptions = options;
      return Response.json({
        attempt: {
          planId: "quarterly",
          orderId: "order_server_owned",
          amount: 19_900,
          currency: "INR",
          status: "failed",
        },
      });
    },
  });
  assert.equal(requestUrl, "/__local-payment-api/v1/customer/payment-orders/status");
  assert.equal(requestOptions.method, "GET");
  assert.equal(requestOptions.headers.authorization, "Bearer firebase-id-token");
  assert.equal(requestOptions.body, undefined);
  assert.equal(requestOptions.cache, "no-store");
  assert.deepEqual(attempt, {
    planId: "quarterly",
    orderId: "order_server_owned",
    amount: 19_900,
    currency: "INR",
    status: "failed",
  });

  assert.equal(await fetchCustomerPaymentOrderStatus({
    token: "firebase-id-token",
    resolveIdentityEndpoint: () => localIdentityEndpoint,
    fetchImpl: async () => Response.json({ attempt: null }),
  }), null);
  await assert.rejects(
    fetchCustomerPaymentOrderStatus({
      token: "firebase-id-token",
      resolveIdentityEndpoint: () => localIdentityEndpoint,
      fetchImpl: async () => Response.json({
        attempt: {
          planId: "monthly",
          orderId: null,
          amount: 8_900,
          currency: "INR",
          status: "created",
        },
      }),
    }),
    (error) => error instanceof CustomerPaymentError && error.code === "invalid-response",
  );
});

test("payment verification sends only callback candidate fields and trusts Worker result", async () => {
  let requestUrl;
  let requestOptions;
  const status = await verifyCustomerPayment({
    orderId: "order_test123",
    paymentId: "pay_test123",
    signature: paymentSignature,
    token: "firebase-id-token",
    resolveIdentityEndpoint: () => trustedIdentityEndpoint,
    fetchImpl: async (url, options) => {
      requestUrl = url;
      requestOptions = options;
      return Response.json({ status: "verified" });
    },
  });
  assert.equal(
    requestUrl,
    "https://damp-morning-0d91judo-payment-api.shaikgraphix.workers.dev/v1/customer/payment-verifications",
  );
  assert.equal(requestOptions.method, "POST");
  assert.equal(requestOptions.headers.authorization, "Bearer firebase-id-token");
  assert.deepEqual(JSON.parse(requestOptions.body), {
    orderId: "order_test123",
    paymentId: "pay_test123",
    signature: paymentSignature,
  });
  assert.equal(status, "verified");
  assert.equal(JSON.stringify(requestOptions).includes("key_secret"), false);
});

test("payment verification rejects malformed callback values before fetching", async () => {
  let fetchCount = 0;
  await assert.rejects(
    verifyCustomerPayment({
      orderId: "order_test123",
      paymentId: "forged",
      signature: paymentSignature,
      token: "firebase-id-token",
      resolveIdentityEndpoint: () => localIdentityEndpoint,
      fetchImpl: async () => {
        fetchCount += 1;
        return Response.json({});
      },
    }),
    (error) => error instanceof CustomerPaymentError && error.code === "invalid-payment-response",
  );
  assert.equal(fetchCount, 0);
});

test("checkout locks serialize tabs by customer identity", async () => {
  const lockManager = new SerialLockManager();
  const firstHasLock = deferred();
  const letFirstFinish = deferred();
  let secondEntered = false;
  const first = withCustomerCheckoutLock("customer-a", async () => {
    firstHasLock.resolve();
    await letFirstFinish.promise;
  }, lockManager);
  await firstHasLock.promise;
  const second = withCustomerCheckoutLock("customer-a", async () => {
    secondEntered = true;
  }, lockManager);
  await Promise.resolve();
  assert.equal(secondEntered, false);
  letFirstFinish.resolve();
  await Promise.all([first, second]);
  assert.equal(secondEntered, true);
  await assert.rejects(
    withCustomerCheckoutLock("customer-a", async () => {}, null),
    (error) => error instanceof CustomerPaymentError && error.code === "checkout-lock-unavailable",
  );
});

test("Checkout.js loads only from Razorpay's HTTPS origin", async () => {
  let script;
  const checkoutConstructor = function Checkout() {};
  const windowRef = {};
  const documentRef = {
    createElement(tagName) {
      assert.equal(tagName, "script");
      script = {};
      return script;
    },
    head: {
      append(addedScript) {
        assert.equal(addedScript.src, "https://checkout.razorpay.com/v1/checkout.js");
        assert.equal(addedScript.async, true);
        assert.equal(addedScript.referrerPolicy, "no-referrer");
        windowRef.Razorpay = checkoutConstructor;
        addedScript.onload();
      },
    },
  };
  assert.equal(await loadRazorpayCheckout({ windowRef, documentRef }), checkoutConstructor);
});

test("previewCustomerCoupon and discounted payment order creation validate and forward coupon codes", async () => {
  const preview = await previewCustomerCoupon({
    planId: "quarterly",
    couponCode: " judo20 ",
    resolveIdentityEndpoint: () => localIdentityEndpoint,
    fetchImpl: async (url, options) => {
      assert.equal(url, "/__local-payment-api/v1/customer/coupon-preview");
      assert.deepEqual(JSON.parse(options.body), { planId: "quarterly", couponCode: "JUDO20" });
      return Response.json({
        valid: true,
        code: "JUDO20",
        name: "20% Off",
        discountType: "percentage",
        discountValue: 20,
        originalAmount: 19_900,
        discountAmount: 3_980,
        finalAmount: 15_920,
        currency: "INR",
      });
    },
  });
  assert.equal(preview.finalAmount, 15_920);

  let postedBody = null;
  const order = await createCustomerPaymentOrder({
    planId: "quarterly",
    couponCode: "judo20",
    token: "firebase-id-token",
    idempotencyKey,
    resolveIdentityEndpoint: () => localIdentityEndpoint,
    fetchImpl: async (_url, options) => {
      postedBody = JSON.parse(options.body);
      return Response.json({
        orderId: "order_test_coupon",
        amount: 15_920,
        currency: "INR",
        keyId: "rzp_test_public123",
      });
    },
  });
  assert.deepEqual(postedBody, { planId: "quarterly", couponCode: "JUDO20" });
  assert.equal(order.amount, 15_920);
});

test("private free access previews at zero and the payment order response skips Razorpay", async () => {
  const accessCode = "FREE-ACCESS-TEST-CODE-0123456789AB";
  const preview = await previewCustomerCoupon({
    planId: "yearly",
    couponCode: accessCode.toLowerCase(),
    token: "firebase-id-token",
    resolveIdentityEndpoint: () => localIdentityEndpoint,
    fetchImpl: async (_url, options) => {
      assert.deepEqual(JSON.parse(options.body), {
        planId: "yearly",
        couponCode: accessCode,
      });
      return Response.json({
        valid: true,
        freeAccess: true,
        code: accessCode,
        name: "Free subscription access",
        discountType: "percentage",
        discountValue: 100,
        originalAmount: 49_900,
        discountAmount: 49_900,
        finalAmount: 0,
        currency: "INR",
      });
    },
  });
  assert.equal(preview.freeAccess, true);
  assert.equal(preview.finalAmount, 0);

  const grant = await createCustomerPaymentOrder({
    planId: "yearly",
    couponCode: accessCode,
    token: "firebase-id-token",
    idempotencyKey,
    resolveIdentityEndpoint: () => localIdentityEndpoint,
    fetchImpl: async (_url, options) => {
      assert.deepEqual(JSON.parse(options.body), { planId: "yearly", couponCode: accessCode });
      return Response.json({
        freeAccess: true,
        planId: "yearly",
        startsAt: 1_800_000_000_000,
        expiresAt: 1_831_536_000_000,
      });
    },
  });
  assert.deepEqual(grant, {
    freeAccess: true,
    planId: "yearly",
    startsAt: 1_800_000_000_000,
    expiresAt: 1_831_536_000_000,
  });
});
