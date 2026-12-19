import assert from "node:assert/strict";
import test from "node:test";
import {
  clearLegacySubscriptionAccess,
  CustomerEntitlementsError,
  fetchCustomerEntitlements,
  fetchCustomerGameCards,
  fetchCustomerPlans,
  fetchFreeTrialSettings,
  hasActiveCustomerEntitlement,
} from "../src/components/customer-entitlements.js";
import { createCustomerEntitlementMonitor } from "../src/components/customer-entitlement-monitor.js";

const localIdentityEndpoint = "/__local-payment-api/v1/customer/identity";
const plans = [
  {
    id: "monthly",
    name: "MONTHLY",
    priceMinorUnits: 8_900,
    currency: "INR",
    durationMonths: 1,
    maxPlayers: 8,
    billingPeriod: "Per month",
    description: "Monthly plan",
    badge: "",
  },
  {
    id: "quarterly",
    name: "QUARTERLY",
    priceMinorUnits: 19_900,
    currency: "INR",
    durationMonths: 3,
    maxPlayers: 8,
    billingPeriod: "Every 3 months",
    description: "Quarterly plan",
    badge: "POPULAR CHOICE",
  },
  {
    id: "yearly",
    name: "YEARLY",
    priceMinorUnits: 49_900,
    currency: "INR",
    durationMonths: 12,
    maxPlayers: 8,
    billingPeriod: "Every 12 months",
    description: "Yearly plan",
    badge: "BEST VALUE",
  },
];

test("loads plan prices and durations from the local Worker", async () => {
  let requestUrl = "";
  const result = await fetchCustomerPlans({
    resolveIdentityEndpoint: () => localIdentityEndpoint,
    fetchImpl: async (url, options) => {
      requestUrl = url;
      assert.equal(options.credentials, "omit");
      return Response.json({ plans });
    },
  });

  assert.equal(requestUrl, "/__local-payment-api/v1/plans");
  assert.deepEqual(result, plans);
});

test("rejects malformed or empty Worker plan catalogs", async () => {
  await assert.rejects(
    fetchCustomerPlans({
      resolveIdentityEndpoint: () => localIdentityEndpoint,
      fetchImpl: async () => Response.json({ plans: [] }),
    }),
    (error) => error instanceof CustomerEntitlementsError
      && error.code === "invalid-response",
  );
});

test("accepts active plan subsets with live admin-managed details", async () => {
  const activePlans = [{
    ...plans[0],
    name: "Monthly Plus",
    priceMinorUnits: 12_500,
    durationMonths: 2,
    billingPeriod: "Every 2 months",
    description: "Updated plan copy",
    features: ["Updated feature"],
  }];
  const result = await fetchCustomerPlans({
    resolveIdentityEndpoint: () => localIdentityEndpoint,
    fetchImpl: async () => Response.json({ plans: activePlans }),
  });

  assert.deepEqual(result, activePlans);
});

test("validates per-plan Penalty Card access settings from the Worker", async () => {
  const restrictedPlan = {
    ...plans[0],
    penaltyCardsEnabled: false,
    penaltyCardsRestriction: "temporary",
  };
  const result = await fetchCustomerPlans({
    resolveIdentityEndpoint: () => localIdentityEndpoint,
    fetchImpl: async () => Response.json({ plans: [restrictedPlan] }),
  });
  assert.deepEqual(result, [restrictedPlan]);

  await assert.rejects(
    fetchCustomerPlans({
      resolveIdentityEndpoint: () => localIdentityEndpoint,
      fetchImpl: async () => Response.json({
        plans: [{ ...restrictedPlan, penaltyCardsRestriction: "unknown" }],
      }),
    }),
    (error) => error instanceof CustomerEntitlementsError
      && error.code === "invalid-response",
  );
});

test("loads published Free Trial Penalty Card access settings from the Worker", async () => {
  const result = await fetchFreeTrialSettings({
    resolveIdentityEndpoint: () => localIdentityEndpoint,
    fetchImpl: async (url) => {
      assert.equal(url, "/__local-payment-api/v1/free-trial");
      return Response.json({
        enabled: true,
        cardLimit: 10,
        maxPlayers: 8,
        name: "Free Trial",
        description: "Trial access",
        features: ["Free games"],
        penaltyCardsEnabled: false,
        penaltyCardsRestriction: "temporary",
      });
    },
  });

  assert.equal(result.penaltyCardsEnabled, false);
  assert.equal(result.penaltyCardsRestriction, "temporary");
});

test("rejects Free Trial settings with an invalid Penalty Card restriction", async () => {
  await assert.rejects(
    fetchFreeTrialSettings({
      resolveIdentityEndpoint: () => localIdentityEndpoint,
      fetchImpl: async () => Response.json({
        enabled: true,
        cardLimit: 10,
        maxPlayers: 8,
        name: "Free Trial",
        description: "Trial access",
        features: ["Free games"],
        penaltyCardsEnabled: false,
        penaltyCardsRestriction: "unknown",
      }),
    }),
    CustomerEntitlementsError,
  );
});

test("loads entitlements using the verified Firebase customer's bearer token", async () => {
  const user = { uid: "customer-uid", emailVerified: true };
  const auth = { currentUser: user };
  let requestUrl = "";
  let requestOptions;
  const entitlements = [{
    planId: "quarterly",
    startsAt: 1_000,
    expiresAt: 10_000,
  }];
  const result = await fetchCustomerEntitlements({
    auth,
    getToken: async (requestedUser, forceRefresh) => {
      assert.equal(requestedUser, user);
      assert.equal(forceRefresh, true);
      return "customer-token";
    },
    resolveIdentityEndpoint: () => localIdentityEndpoint,
    fetchImpl: async (url, options) => {
      requestUrl = url;
      requestOptions = options;
      return Response.json({ entitlements });
    },
  });

  assert.equal(requestUrl, "/__local-payment-api/v1/customer/entitlements");
  assert.equal(requestOptions.headers.authorization, "Bearer customer-token");
  assert.equal(requestOptions.body, undefined);
  assert.deepEqual(result, entitlements);
});

test("signed-out and unverified customers cannot request entitlements", async () => {
  let tokenRequests = 0;
  let fetchRequests = 0;
  const options = {
    getToken: async () => {
      tokenRequests += 1;
      return "token";
    },
    fetchImpl: async () => {
      fetchRequests += 1;
      return Response.json({ entitlements: [] });
    },
    resolveIdentityEndpoint: () => localIdentityEndpoint,
  };

  await assert.rejects(
    fetchCustomerEntitlements({ ...options, auth: { currentUser: null } }),
    (error) => error instanceof CustomerEntitlementsError && error.code === "unauthorized",
  );
  await assert.rejects(
    fetchCustomerEntitlements({
      ...options,
      auth: { currentUser: { uid: "customer-uid", emailVerified: false } },
    }),
    (error) => error instanceof CustomerEntitlementsError && error.code === "unauthorized",
  );
  assert.equal(tokenRequests, 0);
  assert.equal(fetchRequests, 0);
});

test("unauthorized and failed entitlement requests do not create access", async () => {
  const user = { uid: "customer-uid", emailVerified: true };
  for (const response of [
    new Response("{}", { status: 401 }),
    new Response("{}", { status: 503 }),
  ]) {
    await assert.rejects(
      fetchCustomerEntitlements({
        auth: { currentUser: user },
        getToken: async () => "customer-token",
        fetchImpl: async () => response,
        resolveIdentityEndpoint: () => localIdentityEndpoint,
      }),
      CustomerEntitlementsError,
    );
  }
  assert.equal(hasActiveCustomerEntitlement([], ["monthly"], Date.now()), false);
});

test("loads customer game cards only with the verified Firebase token", async () => {
  const user = { uid: "customer-uid", emailVerified: true };
  const cards = [{ id: "card-1", setNumber: 1, truth: "Truth question", dare: "Dare prompt" }];
  let requestUrl = "";
  let requestOptions;
  let tokenRefreshOption = true;
  const result = await fetchCustomerGameCards({
    auth: { currentUser: user },
    getToken: async (_requestedUser, forceRefresh) => {
      tokenRefreshOption = forceRefresh;
      return "customer-token";
    },
    resolveIdentityEndpoint: () => localIdentityEndpoint,
    fetchImpl: async (url, options) => {
      requestUrl = url;
      requestOptions = options;
      return Response.json({ cards, accessType: "trial", planId: "free-trial", cardLimit: 1, maxPlayers: 8 });
    },
  });

  assert.equal(requestUrl, "/__local-payment-api/v1/customer/game-cards");
  assert.equal(requestOptions.headers.authorization, "Bearer customer-token");
  assert.equal(tokenRefreshOption, undefined);
  assert.deepEqual(result, { cards, isFreeTrial: true, planId: "free-trial", cardLimit: 1, maxPlayers: 8 });
});

test("requests the selected free-trial deck explicitly when requested", async () => {
  const cards = [{ id: "card-1", setNumber: 1, truth: "Truth question", dare: "Dare prompt" }];
  let requestUrl = "";
  const result = await fetchCustomerGameCards({
    accessType: "trial",
    auth: { currentUser: { uid: "customer-uid", emailVerified: true } },
    getToken: async () => "customer-token",
    resolveIdentityEndpoint: () => localIdentityEndpoint,
    fetchImpl: async (url) => {
      requestUrl = url;
      return Response.json({
        cards,
        accessType: "trial",
        planId: "free-trial",
        cardLimit: 1,
        maxPlayers: 8,
      });
    },
  });

  assert.equal(requestUrl, "/__local-payment-api/v1/customer/game-cards?accessType=trial");
  assert.equal(result.isFreeTrial, true);
  assert.equal(result.cardLimit, 1);
});

test("preserves safe HTTP status for game-card request failures", async () => {
  const errorResponse = Response.json({ error: "Game cards are temporarily unavailable." }, {
    status: 503,
  });

  await assert.rejects(
    fetchCustomerGameCards({
      auth: { currentUser: { uid: "customer-uid", emailVerified: true } },
      getToken: async () => "customer-token",
      resolveIdentityEndpoint: () => localIdentityEndpoint,
      fetchImpl: async () => errorResponse,
    }),
    (error) => error instanceof CustomerEntitlementsError
      && error.code === "service-unavailable"
      && error.status === 503,
  );
});

test("accepts a trial card cap smaller than the available published deck", async () => {
  const cards = [
    { id: "card-1", setNumber: 1, truth: "Truth 1", dare: "Dare 1" },
    { id: "card-2", setNumber: 2, truth: "Truth 2", dare: "Dare 2" },
  ];
  const result = await fetchCustomerGameCards({
    auth: { currentUser: { uid: "customer-uid", emailVerified: true } },
    getToken: async () => "customer-token",
    resolveIdentityEndpoint: () => localIdentityEndpoint,
    fetchImpl: async () => Response.json({
      cards,
      accessType: "trial",
      planId: "free-trial",
      cardLimit: 1,
      maxPlayers: 4,
    }),
  });

  assert.equal(result.cardLimit, 1);
  assert.equal(result.maxPlayers, 4);
  assert.deepEqual(result.cards, cards);
});

test("infers the free-trial plan for legacy game-card responses", async () => {
  const cards = [{ id: "card-1", setNumber: 1, truth: "Truth", dare: "Dare" }];
  const result = await fetchCustomerGameCards({
    auth: { currentUser: { uid: "customer-uid", emailVerified: true } },
    getToken: async () => "customer-token",
    resolveIdentityEndpoint: () => localIdentityEndpoint,
    fetchImpl: async () => Response.json({
      cards,
      accessType: "trial",
      cardLimit: 10,
      maxPlayers: 8,
    }),
  });

  assert.equal(result.planId, "free-trial");
  assert.equal(result.isFreeTrial, true);
});

test("still requires a plan ID for subscription game-card responses", async () => {
  await assert.rejects(
    fetchCustomerGameCards({
      auth: { currentUser: { uid: "customer-uid", emailVerified: true } },
      getToken: async () => "customer-token",
      resolveIdentityEndpoint: () => localIdentityEndpoint,
      fetchImpl: async () => Response.json({
        cards: [{ id: "card-1", setNumber: 1, truth: "Truth", dare: "Dare" }],
        accessType: "subscription",
        cardLimit: null,
        maxPlayers: 8,
      }),
    }),
    (error) => error instanceof CustomerEntitlementsError
      && error.code === "invalid-response",
  );
});

test("rejects duplicated or incomplete customer game-card responses", async () => {
  const user = { uid: "customer-uid", emailVerified: true };
  await assert.rejects(
    fetchCustomerGameCards({
      auth: { currentUser: user },
      getToken: async () => "customer-token",
      resolveIdentityEndpoint: () => localIdentityEndpoint,
      fetchImpl: async () => Response.json({
        cards: [
          { id: "card-1", setNumber: 1, truth: "Truth", dare: "Dare" },
          { id: "card-1", setNumber: 1, truth: "Truth again", dare: "Dare again" },
        ],
        accessType: "trial",
        cardLimit: 2,
        maxPlayers: 8,
      }),
    }),
    (error) => error instanceof CustomerEntitlementsError && error.code === "invalid-response",
  );
});

test("legacy forged browser storage is cleared and cannot grant access", () => {
  const values = new Map([["judo.online.subscription-access.v1", JSON.stringify({
    offerCode: "OLD-CODE",
    planId: "yearly",
    expiresAt: Date.now() + 60_000,
  })]]);
  const storage = {
    removeItem(key) {
      values.delete(key);
    },
  };

  clearLegacySubscriptionAccess(storage);
  assert.equal(values.has("judo.online.subscription-access.v1"), false);
  assert.equal(hasActiveCustomerEntitlement([], ["yearly"], Date.now()), false);
});

test("missing and expired entitlements remain locked", () => {
  const now = 5_000;
  assert.equal(hasActiveCustomerEntitlement([], ["monthly"], now), false);
  assert.equal(hasActiveCustomerEntitlement([{
    planId: "monthly",
    startsAt: 1_000,
    expiresAt: now,
  }], ["monthly"], now), false);
  assert.equal(hasActiveCustomerEntitlement([{
    planId: "monthly",
    startsAt: now + 1,
    expiresAt: 10_000,
  }], ["monthly"], now), false);
});

test("room access opens only after the Worker returns an active entitlement", async () => {
  let entitlements = [];
  const monitor = createCustomerEntitlementMonitor({
    fetchEntitlements: async () => entitlements,
    planIds: ["monthly"],
    now: () => 5_000,
  });

  assert.equal(await monitor.refresh(), false);
  entitlements = [{
    planId: "monthly",
    startsAt: 1_000,
    expiresAt: 10_000,
  }];
  assert.equal(await monitor.refresh(), true);
  assert.equal(monitor.hasAccess, true);
  monitor.stop();
});

test("room access locks when a periodic entitlement check detects revocation", async () => {
  let entitlements = [{
    planId: "monthly",
    startsAt: 1_000,
    expiresAt: 10_000,
  }];
  let poll;
  const changes = [];
  const monitor = createCustomerEntitlementMonitor({
    fetchEntitlements: async () => entitlements,
    planIds: ["monthly"],
    now: () => 5_000,
    onAccessChange: (hasAccess) => changes.push(hasAccess),
    setIntervalImpl: (callback) => {
      poll = callback;
      return 1;
    },
    clearIntervalImpl: () => {},
    setTimeoutImpl: () => 2,
    clearTimeoutImpl: () => {},
  });

  assert.equal(await monitor.refresh(), true);
  monitor.start();
  entitlements = [];
  poll();
  assert.equal(await monitor.refresh(), false);
  assert.deepEqual(changes, [true, false]);
  monitor.stop();
});

test("focus revalidation locks the room after an entitlement is revoked", async () => {
  let entitlements = [{
    planId: "monthly",
    startsAt: 1_000,
    expiresAt: 10_000,
  }];
  const monitor = createCustomerEntitlementMonitor({
    fetchEntitlements: async () => entitlements,
    planIds: ["monthly"],
    now: () => 5_000,
  });

  assert.equal(await monitor.refresh(), true);
  entitlements = [];
  assert.equal(await monitor.refresh(), false);
  assert.equal(monitor.hasAccess, false);
  monitor.stop();
});

test("failed entitlement revalidation fails closed", async () => {
  let shouldFail = false;
  const changes = [];
  const errors = [];
  const monitor = createCustomerEntitlementMonitor({
    fetchEntitlements: async () => {
      if (shouldFail) {
        throw new Error("Worker unavailable");
      }
      return [{
        planId: "monthly",
        startsAt: 1_000,
        expiresAt: 10_000,
      }];
    },
    planIds: ["monthly"],
    now: () => 5_000,
    onAccessChange: (hasAccess) => changes.push(hasAccess),
    onError: (error) => errors.push(error),
  });

  assert.equal(await monitor.refresh(), true);
  shouldFail = true;
  assert.equal(await monitor.refresh(), false);
  assert.deepEqual(changes, [true, false]);
  assert.equal(errors.length, 1);
  monitor.stop();
});

test("room access is rechecked at entitlement expiry", async () => {
  let now = 1_000;
  let entitlements = [{
    planId: "monthly",
    startsAt: 500,
    expiresAt: 2_000,
  }];
  let expiryCallback;
  let expiryDelay;
  const monitor = createCustomerEntitlementMonitor({
    fetchEntitlements: async () => entitlements,
    planIds: ["monthly"],
    now: () => now,
    setIntervalImpl: () => 1,
    clearIntervalImpl: () => {},
    setTimeoutImpl: (callback, delay) => {
      expiryCallback = callback;
      expiryDelay = delay;
      return 2;
    },
    clearTimeoutImpl: () => {},
  });

  assert.equal(await monitor.refresh(), true);
  assert.equal(expiryDelay, 1_001);
  now = 2_001;
  entitlements = [];
  expiryCallback();
  assert.equal(await monitor.refresh(), false);
  monitor.stop();
});

test("sign-out invalidation prevents a stale entitlement response from restoring access", async () => {
  let resolveEntitlements;
  let fetchCount = 0;
  const changes = [];
  const activeEntitlements = [{
    planId: "monthly",
    startsAt: 1_000,
    expiresAt: 10_000,
  }];
  const monitor = createCustomerEntitlementMonitor({
    fetchEntitlements: () => {
      fetchCount += 1;
      return fetchCount === 1
        ? Promise.resolve(activeEntitlements)
        : new Promise((resolve) => {
          resolveEntitlements = resolve;
        });
    },
    planIds: ["monthly"],
    now: () => 5_000,
    onAccessChange: (hasAccess) => changes.push(hasAccess),
  });

  assert.equal(await monitor.refresh(), true);
  const pendingRefresh = monitor.refresh();
  monitor.invalidate();
  assert.deepEqual(changes, [true, false]);
  resolveEntitlements(activeEntitlements);

  assert.equal(await pendingRefresh, false);
  assert.equal(monitor.hasAccess, false);
});

test("malformed entitlement responses cannot grant room access", async () => {
  const monitor = createCustomerEntitlementMonitor({
    fetchEntitlements: async () => [null],
    planIds: ["monthly"],
    now: () => 5_000,
  });

  assert.equal(await monitor.refresh(), false);
  assert.equal(monitor.hasAccess, false);
  monitor.stop();
});
