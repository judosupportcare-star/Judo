import assert from "node:assert/strict";
import test from "node:test";
import {
  clearCustomerCheckoutIntent,
  createCustomerCheckoutIntent,
  customerAuthenticationMarkup,
  CustomerIdentityVerificationError,
  getAuthErrorMessage,
  getCustomerDeletionReauthOptions,
  getCustomerIdentityEndpoint,
  normalizeCustomerDisplayName,
  readCustomerCheckoutIntent,
  storeCustomerCheckoutIntent,
  verifyCurrentCustomerWithLocalWorker,
} from "../src/components/customer-auth.js";
import { legalPoliciesMarkup } from "../src/components/legal-policies.js";
import { siteNav } from "../src/components/site-nav.js";
import {
  setFreeTrialSettings,
  setSubscriptionPlans,
  subscriptionPricingMarkup,
} from "../src/components/subscription-pricing.js";

class MemorySessionStorage {
  values = new Map();

  getItem(key) {
    return this.values.get(key) ?? null;
  }

  setItem(key, value) {
    this.values.set(key, String(value));
  }

  removeItem(key) {
    this.values.delete(key);
  }
}

const validPlanIds = ["monthly", "quarterly", "yearly"];

const trustedCustomerIdentityEndpoint =
  "https://damp-morning-0d91judo-payment-api.shaikgraphix.workers.dev/v1/customer/identity";

test("Firebase Auth verification failures explain rate limits and invalid continue URLs", () => {
  assert.match(getAuthErrorMessage({ code: "auth/quota-exceeded" }, "verification"), /email limit/i);
  assert.match(
    getAuthErrorMessage({ code: "auth/unauthorized-continue-uri" }, "verification"),
    /not configured for this website/i,
  );
  assert.match(
    getAuthErrorMessage({ code: "auth/too-many-requests" }, "verification"),
    /wait a while/i,
  );
});

test("customer auth keeps verification, password visibility, guest access, and responsive cover artwork", () => {
  const markup = customerAuthenticationMarkup();

  assert.match(markup, /data-customer-auth-google/);
  assert.match(markup, /data-customer-auth-password-toggle="customer-auth-password"/);
  assert.match(markup, /data-password-eye>/);
  assert.match(markup, /data-password-eye-off>/);
  assert.match(markup, /aria-pressed="false"/);
  assert.match(markup, /data-customer-auth-guest/);
  assert.match(markup, /data-customer-auth-resend/);
  assert.match(markup, /data-customer-auth-reauth-google/);
  assert.match(markup, /data-customer-auth-reauth-unsupported/);
  assert.match(markup, /data-customer-auth-guest>Continue as a guest/);
  assert.match(markup, /data-customer-auth-profile-form/);
  assert.match(markup, /data-customer-auth-name-edit/);
  const marketingSignupOption = markup.match(/<input type="checkbox" name="marketingEmailOptIn"[^>]*>/)?.[0];
  assert.ok(marketingSignupOption);
  assert.doesNotMatch(marketingSignupOption, /\bchecked\b/);
  assert.match(markup, /data-customer-marketing-opt-in/);
  assert.match(markup, /data-customer-marketing-save/);
  assert.match(markup, /Change name/);
  assert.match(markup, /id="customer-auth-name"[^>]*autocomplete="name"/);
  assert.match(markup, /name="confirmPassword"/);
  assert.match(markup, /src="\/images\/judo-login-laptop\.jpg\?v=4"/);
  assert.match(markup, /media="\(max-width: 640px\)" srcset="\/images\/judo-login-phone\.jpg\?v=4"/);
  assert.doesNotMatch(markup, /customer-auth-watermark/);
  assert.doesNotMatch(markup, /data-customer-auth-verified|data-customer-auth-change-email/);
  assert.doesNotMatch(markup, /data-customer-auth-otp|SIX-DIGIT EMAIL CODE/);
  assert.doesNotMatch(markup, /data-customer-auth-cancel>Cancel/);
  assert.doesNotMatch(markup, /customer-auth-support-messages|Contact JUDO Support/);
});

test("account deletion offers only reauthentication methods linked to the Firebase account", () => {
  assert.deepEqual(getCustomerDeletionReauthOptions({
    email: "player@example.com",
    providerData: [{ providerId: "password" }],
  }), { password: true, google: false });
  assert.deepEqual(getCustomerDeletionReauthOptions({
    email: "player@example.com",
    providerData: [{ providerId: "google.com" }],
  }), { password: false, google: true });
  assert.deepEqual(getCustomerDeletionReauthOptions({
    email: "player@example.com",
    providerData: [{ providerId: "password" }, { providerId: "google.com" }],
  }), { password: true, google: true });
  assert.deepEqual(getCustomerDeletionReauthOptions({
    email: "player@example.com",
    providerData: [{ providerId: "microsoft.com" }],
  }), { password: false, google: false });
});

test("Google account deletion reauthentication reports cancellation and popup errors clearly", () => {
  assert.match(
    getAuthErrorMessage({ code: "auth/popup-closed-by-user" }, "reauth-google"),
    /Google account confirmation was cancelled/i,
  );
  assert.match(
    getAuthErrorMessage({ code: "auth/popup-blocked" }, "reauth-google"),
    /allow pop-ups/i,
  );
  assert.match(
    getAuthErrorMessage({ code: "auth/invalid-credential" }, "reauth"),
    /could not verify this password/i,
  );
  assert.match(
    getAuthErrorMessage({ code: "auth/wrong-password" }, "reauth"),
    /current password is incorrect/i,
  );
});

test("customer display names are trimmed and limited to 120 characters", () => {
  assert.equal(normalizeCustomerDisplayName("  JUDO Player  "), "JUDO Player");
  assert.equal(normalizeCustomerDisplayName(""), null);
  assert.equal(normalizeCustomerDisplayName("   "), null);
  assert.equal(normalizeCustomerDisplayName("x".repeat(121)), null);
});

test("Customer Care appears only in the support policy and includes email, subject, and note fields", () => {
  const markup = legalPoliciesMarkup();

  assert.match(markup, /data-customer-care-form-section hidden/);
  assert.match(markup, /data-customer-support-form/);
  assert.match(markup, /name="customerEmail" type="email"/);
  assert.match(markup, /name="subject" type="text"/);
  assert.match(markup, /name="message" rows="3" maxlength="1000"/);
});

test("subscription pricing labels the guest account action and reflects the configured player cap", () => {
  const previousDocument = globalThis.document;
  globalThis.document = { querySelector: () => null };
  try {
    setSubscriptionPlans([{
      id: "monthly",
      name: "Monthly",
      priceMinorUnits: 8900,
      currency: "INR",
      durationMonths: 1,
      maxPlayers: 20,
      billingPeriod: "Per month",
      description: "Monthly JUDO access",
      features: ["Unlimited games.", "Up to 8 players per game."],
    }]);

    const markup = subscriptionPricingMarkup();
    const monthlyCard = markup
      .split("</article>")
      .find((card) => card.includes('subscription-plan-name">Monthly'));
    assert.ok(monthlyCard);
    assert.match(monthlyCard, /Up to 20 players per game\./);
    assert.doesNotMatch(monthlyCard, /Up to 8 players per game\./);
    assert.match(markup, /data-customer-account-plan-cta>Create an account/);
  } finally {
    setSubscriptionPlans([]);
    if (previousDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = previousDocument;
    }
  }
});

test("subscription pricing applies the disabled Penalty Card message to the Free Trial plan", () => {
  const previousDocument = globalThis.document;
  globalThis.document = { querySelector: () => null };
  try {
    setFreeTrialSettings({
      enabled: true,
      cardLimit: 10,
      maxPlayers: 8,
      name: "Free Trial",
      description: "Trial access",
      features: ["Free games"],
      penaltyCardsEnabled: false,
      penaltyCardsRestriction: "temporary",
    });

    const trialCard = subscriptionPricingMarkup()
      .split("</article>")
      .find((card) => card.includes('subscription-plan-name">Free Trial'));
    assert.ok(trialCard);
    assert.match(trialCard, /Penalty Cards are temporarily unavailable\./);
  } finally {
    setFreeTrialSettings(null);
    setSubscriptionPlans([]);
    if (previousDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = previousDocument;
    }
  }
});

test("customer navigation includes the account actions and theme choices", () => {
  const markup = siteNav();

  assert.match(markup, /data-account-menu hidden/);
  assert.match(markup, /data-account-menu-plans/);
  assert.match(markup, /data-account-menu-install/);
  assert.match(markup, /Install JUDO app/);
  assert.match(markup, /data-legal-policy="community"/);
  assert.match(markup, /data-legal-policy="support"/);
  assert.match(markup, /Community Guidelines/);
  assert.match(markup, /<span>Support<\/span>/);
  assert.match(markup, /data-account-theme="system"/);
  assert.match(markup, /data-account-theme="light"/);
  assert.match(markup, /data-account-theme="dark"/);
  assert.match(markup, /data-account-menu-delete/);
  assert.match(markup, /data-account-menu-signout/);
});

test("disabled Google sign-in reports the required Firebase setting", () => {
  assert.match(
    getAuthErrorMessage({ code: "auth/operation-not-allowed" }, "google"),
    /Google sign-in is not enabled/i,
  );
});

test("production customer identity endpoint accepts only the trusted HTTPS endpoint", () => {
  assert.equal(getCustomerIdentityEndpoint({
    isDevelopment: false,
    configuredEndpoint: trustedCustomerIdentityEndpoint,
  }), trustedCustomerIdentityEndpoint);
});

test("production customer identity endpoint rejects untrusted or malformed configuration", () => {
  const invalidEndpoints = [
    "https://untrusted.example/v1/customer/identity",
    "https://damp-morning-0d91judo-payment-api.shaikgraphix.workers.dev/other",
    trustedCustomerIdentityEndpoint.replace("https:", "http:"),
    trustedCustomerIdentityEndpoint.replace(".dev/", ".dev:8443/"),
    `${trustedCustomerIdentityEndpoint}?debug=1`,
    `${trustedCustomerIdentityEndpoint}#fragment`,
    `${trustedCustomerIdentityEndpoint}?`,
    `${trustedCustomerIdentityEndpoint}#`,
  ];

  for (const configuredEndpoint of invalidEndpoints) {
    assert.throws(
      () => getCustomerIdentityEndpoint({ isDevelopment: false, configuredEndpoint }),
      (error) => error instanceof CustomerIdentityVerificationError
        && error.code === "endpoint-not-configured",
      configuredEndpoint,
    );
  }
});

test("missing production customer identity configuration fails closed", () => {
  assert.throws(
    () => getCustomerIdentityEndpoint({ isDevelopment: false, configuredEndpoint: "" }),
    (error) => error instanceof CustomerIdentityVerificationError
      && error.code === "endpoint-not-configured",
  );
});

test("development customer identity endpoint uses the local Vite proxy", () => {
  assert.equal(getCustomerIdentityEndpoint({
    isDevelopment: true,
    configuredEndpoint: trustedCustomerIdentityEndpoint,
  }), "/__local-payment-api/v1/customer/identity");
});

test("checkout intent stores only a valid plan ID and optional code", () => {
  const storage = new MemorySessionStorage();
  const intent = storeCustomerCheckoutIntent({
    planId: "monthly",
    code: "PUBLIC-CODE",
    price: 0,
    uid: "untrusted",
    email: "untrusted@example.com",
  }, validPlanIds, storage);

  assert.deepEqual(intent, { planId: "monthly", code: "PUBLIC-CODE" });
  assert.deepEqual(JSON.parse(storage.getItem("judo.customer.checkout-intent.v1")), {
    planId: "monthly",
    code: "PUBLIC-CODE",
  });
});

test("checkout intent rejects unavailable plans and non-string codes", () => {
  assert.equal(createCustomerCheckoutIntent({ planId: "unknown" }, validPlanIds), null);
  assert.equal(createCustomerCheckoutIntent({ planId: "monthly", code: 26 }, validPlanIds), null);
  assert.throws(
    () => storeCustomerCheckoutIntent({ planId: "unknown" }, validPlanIds, new MemorySessionStorage()),
    TypeError,
  );
});

test("checkout intent restores valid data and invalidates unexpected fields", () => {
  const storage = new MemorySessionStorage();
  storeCustomerCheckoutIntent({ planId: "yearly", code: "SAVE" }, validPlanIds, storage);
  assert.deepEqual(readCustomerCheckoutIntent(validPlanIds, storage), {
    status: "valid",
    intent: { planId: "yearly", code: "SAVE" },
  });

  storage.setItem("judo.customer.checkout-intent.v1", JSON.stringify({
    planId: "yearly",
    code: "SAVE",
    paymentStatus: "successful",
  }));
  assert.deepEqual(readCustomerCheckoutIntent(validPlanIds, storage), {
    status: "invalid",
    intent: null,
  });
  assert.equal(storage.getItem("judo.customer.checkout-intent.v1"), null);
});

test("malformed and stale checkout intents are cleared", () => {
  const storage = new MemorySessionStorage();
  storage.setItem("judo.customer.checkout-intent.v1", "{");
  assert.equal(readCustomerCheckoutIntent(validPlanIds, storage).status, "invalid");

  storeCustomerCheckoutIntent({ planId: "monthly" }, validPlanIds, storage);
  assert.equal(readCustomerCheckoutIntent(["yearly"], storage).status, "invalid");
  clearCustomerCheckoutIntent(storage);
  assert.equal(readCustomerCheckoutIntent(validPlanIds, storage).status, "empty");
});

test("local Worker identity request uses a fresh bearer token without returning it", async () => {
  const user = { uid: "customer-uid", emailVerified: true };
  const auth = { currentUser: user };
  const calls = [];
  const identity = await verifyCurrentCustomerWithLocalWorker(auth, {
    getToken: async (currentUser, forceRefresh) => {
      calls.push(["token", currentUser, forceRefresh]);
      return "local-test-token";
    },
    fetchImpl: async (url, options) => {
      calls.push(["fetch", url, options]);
      return new Response(JSON.stringify({ uid: user.uid, email: "customer@example.com" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });

  assert.deepEqual(identity, { uid: user.uid, email: "customer@example.com" });
  assert.deepEqual(calls[0], ["token", user, true]);
  assert.equal(calls[1][1], "/__local-payment-api/v1/customer/identity");
  assert.equal(calls[1][2].method, "GET");
  assert.equal(calls[1][2].headers.authorization, "Bearer local-test-token");
  assert.equal(calls[1][2].cache, "no-store");
  assert.equal(calls[1][2].credentials, "omit");
  assert.equal(calls[1][2].redirect, "error");
  assert.equal(JSON.stringify(identity).includes("local-test-token"), false);
});

test("customer identity verification rejects untrusted endpoints before requesting a token", async () => {
  let tokenRequestCount = 0;
  let fetchCount = 0;

  await assert.rejects(
    verifyCurrentCustomerWithLocalWorker(
      { currentUser: { uid: "customer-uid", emailVerified: true } },
      {
        endpoint: "https://untrusted.example/v1/customer/identity",
        getToken: async () => {
          tokenRequestCount += 1;
          return "must-not-be-requested";
        },
        fetchImpl: async () => {
          fetchCount += 1;
          return new Response("{}");
        },
      },
    ),
    (error) => error instanceof CustomerIdentityVerificationError
      && error.code === "endpoint-not-configured",
  );
  assert.equal(tokenRequestCount, 0);
  assert.equal(fetchCount, 0);
});

test("local Worker identity request rejects signed-out and unverified customers before fetching", async () => {
  let fetchCount = 0;
  const fetchImpl = async () => {
    fetchCount += 1;
    return new Response("{}");
  };

  await assert.rejects(
    verifyCurrentCustomerWithLocalWorker({ currentUser: null }, { fetchImpl }),
    (error) => error instanceof CustomerIdentityVerificationError && error.code === "signed-out",
  );
  await assert.rejects(
    verifyCurrentCustomerWithLocalWorker({
      currentUser: { uid: "customer-uid", emailVerified: false },
    }, { fetchImpl }),
    (error) => error instanceof CustomerIdentityVerificationError
      && error.code === "email-not-verified",
  );
  assert.equal(fetchCount, 0);
});

test("local Worker identity request rejects unauthorized responses without retrying", async () => {
  let fetchCount = 0;
  await assert.rejects(
    verifyCurrentCustomerWithLocalWorker(
      { currentUser: { uid: "customer-uid", emailVerified: true } },
      {
        getToken: async () => "local-test-token",
        fetchImpl: async () => {
          fetchCount += 1;
          return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
        },
      },
    ),
    (error) => error instanceof CustomerIdentityVerificationError
      && error.code === "unauthorized"
      && error.message.includes("Sign out and sign in again"),
  );
  assert.equal(fetchCount, 1);
});

test("local Worker identity request rejects a mismatched UID", async () => {
  await assert.rejects(
    verifyCurrentCustomerWithLocalWorker(
      { currentUser: { uid: "customer-uid", emailVerified: true } },
      {
        getToken: async () => "local-test-token",
        fetchImpl: async () => new Response(JSON.stringify({
          uid: "different-uid",
          email: "customer@example.com",
        })),
      },
    ),
    (error) => error instanceof CustomerIdentityVerificationError
      && error.code === "identity-mismatch",
  );
});

test("local Worker identity request explains suspended or delete-requested accounts", async () => {
  await assert.rejects(
    verifyCurrentCustomerWithLocalWorker(
      { currentUser: { uid: "customer-uid", emailVerified: true } },
      {
        getToken: async () => "local-test-token",
        fetchImpl: async () => new Response(JSON.stringify({
          uid: "customer-uid",
          email: "customer@example.com",
          accountStatus: "delete_requested",
          accountReason: "Requested review",
        }), { status: 403 }),
      },
    ),
    (error) => error instanceof CustomerIdentityVerificationError
      && error.code === "account-restricted"
      && error.message.includes("pending deletion")
      && error.message.includes("Requested review"),
  );
});
