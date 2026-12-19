import assert from "node:assert/strict";
import { exportPKCS8, generateKeyPair, jwtVerify } from "jose";
import { test } from "node:test";
import {
  CustomerPasswordResetConfigurationError,
  CustomerPasswordResetServiceError,
  generateCustomerPasswordResetLink,
} from "../src/admin/customer-password-reset.ts";
import { createWorker } from "../src/index.ts";
import type { FirebaseAdminIdentity } from "../src/auth/firebase-admin.ts";

const serviceAccountEmail = "judo-reset-links@judo-20058.iam.gserviceaccount.com";
const resetUrl =
  "https://judo-20058.firebaseapp.com/__/auth/action?mode=resetPassword&oobCode=one-time-code";
const adminIdentity: FirebaseAdminIdentity = {
  uid: "admin-1",
  email: "admin@example.test",
  role: "admin",
};

function createRequest(uid = "customer-1") {
  return new Request("https://worker.test/v1/admin/customer-password-reset-link", {
    method: "POST",
    headers: {
      authorization: "Bearer admin-id-token",
      "content-type": "application/json",
    },
    body: JSON.stringify({ uid }),
  });
}

test("generates a reset link from the target customer's stored email", async () => {
  const { privateKey, publicKey } = await generateKeyPair("RS256", { extractable: true });
  const serviceAccount = JSON.stringify({
    project_id: "judo-20058",
    client_email: serviceAccountEmail,
    private_key: await exportPKCS8(privateKey),
  });
  const nowMs = Date.parse("2026-12-05T12:00:00Z");
  let requestCount = 0;
  const fetchImpl: typeof fetch = async (input, init) => {
    requestCount += 1;
    const url = new URL(String(input));
    if (url.hostname === "firestore.googleapis.com") {
      assert.equal(url.pathname.endsWith("/documents/users/customer-1"), true);
      assert.equal(new Headers(init?.headers).get("authorization"), "Bearer admin-id-token");
      return Response.json({ fields: { email: { stringValue: "customer@example.test" } } });
    }
    if (url.hostname === "oauth2.googleapis.com") {
      assert.equal(init?.method, "POST");
      const form = new URLSearchParams(String(init?.body));
      const { payload } = await jwtVerify(form.get("assertion") ?? "", publicKey, {
        audience: "https://oauth2.googleapis.com/token",
        issuer: serviceAccountEmail,
        currentDate: new Date(nowMs),
      });
      assert.equal(payload.scope, "https://www.googleapis.com/auth/identitytoolkit");
      return Response.json({ access_token: "google-access-token" });
    }
    assert.equal(url.hostname, "identitytoolkit.googleapis.com");
    assert.equal(url.searchParams.get("key"), "AIzaSyCR9AyiTs2iCs2MEmf1inbG0O673dw1SlU");
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer google-access-token");
    assert.deepEqual(JSON.parse(String(init?.body)), {
      requestType: "PASSWORD_RESET",
      email: "customer@example.test",
      returnOobLink: true,
    });
    return Response.json({ oobLink: resetUrl });
  };

  const result = await generateCustomerPasswordResetLink(
    "customer-1",
    createRequest(),
    serviceAccount,
    fetchImpl,
    nowMs,
  );
  assert.deepEqual(result, { email: "customer@example.test", link: resetUrl });
  assert.equal(requestCount, 3);
});

test("fails closed when the Firebase service-account secret is missing", async () => {
  let requestCount = 0;
  await assert.rejects(
    generateCustomerPasswordResetLink(
      "customer-1",
      createRequest(),
      undefined,
      async () => {
        requestCount += 1;
        return Response.json({});
      },
    ),
    CustomerPasswordResetConfigurationError,
  );
  assert.equal(requestCount, 0);
});

test("does not return a link when Firebase rejects the reset-link request", async () => {
  const { privateKey } = await generateKeyPair("RS256", { extractable: true });
  const serviceAccount = JSON.stringify({
    project_id: "judo-20058",
    client_email: serviceAccountEmail,
    private_key: await exportPKCS8(privateKey),
  });
  let requestCount = 0;
  const fetchImpl: typeof fetch = async (input) => {
    requestCount += 1;
    const url = new URL(String(input));
    if (url.hostname === "firestore.googleapis.com") {
      return Response.json({ fields: { email: { stringValue: "customer@example.test" } } });
    }
    if (url.hostname === "oauth2.googleapis.com") {
      return Response.json({ access_token: "google-access-token" });
    }
    return Response.json({ error: "permission denied" }, { status: 403 });
  };

  await assert.rejects(
    generateCustomerPasswordResetLink(
      "customer-1",
      createRequest(),
      serviceAccount,
      fetchImpl,
    ),
    CustomerPasswordResetServiceError,
  );
  assert.equal(requestCount, 3);
});

test("admin reset-link endpoint reports missing configuration without exposing credentials", async () => {
  let boundValues: (string | number | null)[] = [];
  const database = {
    prepare: () => ({
      bind(...values: (string | number | null)[]) {
        boundValues = values;
        return this;
      },
      all: async () => ({ results: [] }),
      run: async () => ({ meta: { changes: 1 } }),
    }),
  };
  const worker = createWorker(async () => {
    throw new Error("Customer authentication must not authorize this endpoint.");
  }, {
    authenticateAdmin: async () => adminIdentity,
  });
  const response = await worker.fetch(createRequest(), { DB: database });
  const result = await response.json() as { error: string };

  assert.equal(response.status, 503);
  assert.match(result.error, /FIREBASE_AUTH_SERVICE_ACCOUNT_JSON/);
  assert.deepEqual(boundValues, []);
});

test("admin reset-link endpoint returns the link only after recording an audit event", async () => {
  const { privateKey } = await generateKeyPair("RS256", { extractable: true });
  const serviceAccount = JSON.stringify({
    project_id: "judo-20058",
    client_email: serviceAccountEmail,
    private_key: await exportPKCS8(privateKey),
  });
  let auditQuery = "";
  let auditValues: (string | number | null)[] = [];
  const database = {
    prepare(query: string) {
      auditQuery = query;
      return {
        bind(...values: (string | number | null)[]) {
          auditValues = values;
          return this;
        },
        all: async () => ({ results: [] }),
        run: async () => ({ meta: { changes: 1 } }),
      };
    },
  };
  const fetchImpl: typeof fetch = async (input) => {
    const url = new URL(String(input));
    if (url.hostname === "firestore.googleapis.com") {
      return Response.json({ fields: { email: { stringValue: "customer@example.test" } } });
    }
    if (url.hostname === "oauth2.googleapis.com") {
      return Response.json({ access_token: "google-access-token" });
    }
    return Response.json({ oobLink: resetUrl });
  };
  const worker = createWorker(async () => {
    throw new Error("Customer authentication must not authorize this endpoint.");
  }, {
    authenticateAdmin: async () => adminIdentity,
    fetchImpl,
    idGenerator: () => "audit-event-1",
  });
  const response = await worker.fetch(createRequest(), {
    DB: database,
    FIREBASE_AUTH_SERVICE_ACCOUNT_JSON: serviceAccount,
  });
  const result = await response.json() as { email: string; link: string };

  assert.equal(response.status, 200);
  assert.deepEqual(result, { email: "customer@example.test", link: resetUrl });
  assert.match(auditQuery, /customer_password_reset_link_generated/);
  assert.deepEqual(auditValues, ["audit-event-1", "customer-1", "admin-1", "admin"]);
  assert.equal(auditValues.includes(resetUrl), false);
});
