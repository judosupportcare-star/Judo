import assert from "node:assert/strict";
import { test } from "node:test";
import {
  exportJWK,
  generateKeyPair,
  SignJWT,
} from "jose";
import {
  createFirebaseCustomerAuthenticator,
  FirebaseCustomerTokenError,
  FirebaseSigningKeyUnavailableError,
} from "../src/auth/firebase-customer.ts";

const projectId = "judo-20058";
const issuer = `https://securetoken.google.com/${projectId}`;
const currentTimeSeconds = Math.floor(Date.now() / 1_000);
const currentTimeMs = currentTimeSeconds * 1_000;
const primaryKey = await generateKeyPair("RS256", { modulusLength: 2_048 });
const alternateKey = await generateKeyPair("RS256", { modulusLength: 2_048 });

async function publicJwk(
  key: CryptoKey,
  kid: string,
): Promise<Record<string, unknown>> {
  return { ...await exportJWK(key), alg: "RS256", kid, use: "sig" };
}

const primaryPublicJwk = await publicJwk(primaryKey.publicKey, "test-key-1");
const alternatePublicJwk = await publicJwk(alternateKey.publicKey, "test-key-2");

function jwksResponse(
  keys: Record<string, unknown>[],
  cacheControl = "public, max-age=3600",
): Response {
  return new Response(JSON.stringify({ keys }), {
    headers: {
      "cache-control": cacheControl,
      "content-type": "application/json",
    },
  });
}

async function makeToken(
  overrides: Record<string, unknown> = {},
  key = primaryKey.privateKey,
  kid = "test-key-1",
): Promise<string> {
  const payload = {
    iss: issuer,
    aud: projectId,
    sub: "local-test-uid",
    email: "local-test@example.invalid",
    email_verified: true,
    iat: currentTimeSeconds,
    exp: currentTimeSeconds + 300,
    ...overrides,
  };

  return new SignJWT(payload)
    .setProtectedHeader({ alg: "RS256", kid })
    .sign(key);
}

function makeAuthenticator(
  fetchJwks: typeof fetch = async () => jwksResponse([primaryPublicJwk]),
  now: () => number = () => currentTimeMs,
) {
  return createFirebaseCustomerAuthenticator({ fetchJwks, now });
}

test("accepts a valid Firebase customer token and returns verified identity", async () => {
  const token = await makeToken();
  const identity = await makeAuthenticator().verifyIdToken(token);

  assert.deepEqual(identity, {
    uid: "local-test-uid",
    email: "local-test@example.invalid",
    emailVerified: true,
  });
});

test("rejects a token with an invalid signature", async () => {
  const token = await makeToken({}, alternateKey.privateKey);

  await assert.rejects(
    makeAuthenticator().verifyIdToken(token),
    FirebaseCustomerTokenError,
  );
});

test("rejects tokens issued by the Firebase Auth Emulator", async () => {
  const token = await makeToken({
    iss: "http://localhost:9099/securetoken.google.com/judo-20058",
  });

  await assert.rejects(
    makeAuthenticator().verifyIdToken(token),
    FirebaseCustomerTokenError,
  );
});

test("rejects the wrong audience", async () => {
  const token = await makeToken({ aud: "another-project" });

  await assert.rejects(
    makeAuthenticator().verifyIdToken(token),
    FirebaseCustomerTokenError,
  );
});

test("rejects an expired token", async () => {
  const token = await makeToken({
    iat: currentTimeSeconds - 600,
    exp: currentTimeSeconds - 1,
  });

  await assert.rejects(
    makeAuthenticator().verifyIdToken(token),
    FirebaseCustomerTokenError,
  );
});

test("rejects an issued-at time beyond the clock-skew allowance", async () => {
  const token = await makeToken({
    iat: currentTimeSeconds + 61,
    exp: currentTimeSeconds + 300,
  });

  await assert.rejects(
    makeAuthenticator().verifyIdToken(token),
    FirebaseCustomerTokenError,
  );
});

test("rejects a token without a subject", async () => {
  const token = await makeToken({ sub: undefined });

  await assert.rejects(
    makeAuthenticator().verifyIdToken(token),
    FirebaseCustomerTokenError,
  );
});

test("rejects an unverified email", async () => {
  const token = await makeToken({ email_verified: false });

  await assert.rejects(
    makeAuthenticator().verifyIdToken(token),
    FirebaseCustomerTokenError,
  );
});

test("rejects a missing bearer token", async () => {
  const authenticator = makeAuthenticator();

  await assert.rejects(
    authenticator.authenticateRequest(new Request("https://worker.local/v1/customer")),
    FirebaseCustomerTokenError,
  );
});

test("authenticates a bearer token without trusting request-body identity", async () => {
  const authenticator = makeAuthenticator();
  const token = await makeToken();
  const request = new Request("https://worker.local/v1/customer", {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({ uid: "untrusted-body-uid", email: "attacker@example.invalid" }),
  });

  const identity = await authenticator.authenticateRequest(request);

  assert.deepEqual(identity, {
    uid: "local-test-uid",
    email: "local-test@example.invalid",
    emailVerified: true,
  });
});

test("refreshes the JWKS when a signing key rotates", async () => {
  let fetchCount = 0;
  const fetchJwks: typeof fetch = async () => {
    fetchCount += 1;
    const keys = fetchCount === 1
      ? [primaryPublicJwk]
      : [primaryPublicJwk, alternatePublicJwk];
    return jwksResponse(keys);
  };
  const authenticator = makeAuthenticator(fetchJwks);
  const primaryToken = await makeToken();
  const rotatedToken = await makeToken({}, alternateKey.privateKey, "test-key-2");

  await authenticator.verifyIdToken(primaryToken);
  const identity = await authenticator.verifyIdToken(rotatedToken);

  assert.equal(identity.uid, "local-test-uid");
  assert.equal(fetchCount, 2);
});

test("honors JWKS cache-control max-age and no-store", async () => {
  let nowMs = currentTimeMs;
  let fetchCount = 0;
  const fetchJwks: typeof fetch = async () => {
    fetchCount += 1;
    return jwksResponse([primaryPublicJwk], "public, max-age=2");
  };
  const authenticator = makeAuthenticator(fetchJwks, () => nowMs);
  const token = await makeToken();

  await authenticator.verifyIdToken(token);
  await authenticator.verifyIdToken(token);
  assert.equal(fetchCount, 1);

  nowMs += 2_001;
  await authenticator.verifyIdToken(token);
  assert.equal(fetchCount, 2);

  let noStoreFetchCount = 0;
  const noStoreAuthenticator = makeAuthenticator(async () => {
    noStoreFetchCount += 1;
    return jwksResponse([primaryPublicJwk], "no-store");
  });
  await noStoreAuthenticator.verifyIdToken(token);
  await noStoreAuthenticator.verifyIdToken(token);
  assert.equal(noStoreFetchCount, 2);
});

test("fails closed when Firebase signing keys cannot be fetched", async () => {
  const authenticator = makeAuthenticator(async () => {
    throw new Error("local test network failure");
  });

  await assert.rejects(
    authenticator.verifyIdToken(await makeToken()),
    FirebaseSigningKeyUnavailableError,
  );
});

test("rejects an unsigned token even when its claims are otherwise valid", async () => {
  const payload = {
    iss: issuer,
    aud: projectId,
    sub: "local-test-uid",
    email: "local-test@example.invalid",
    email_verified: true,
    iat: currentTimeSeconds,
    exp: currentTimeSeconds + 300,
  };
  const encodeBase64Url = (value: string) => btoa(value)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  const unsignedToken = `${encodeBase64Url(JSON.stringify({ alg: "none", typ: "JWT" }))}.${encodeBase64Url(JSON.stringify(payload))}.`;

  await assert.rejects(
    makeAuthenticator().verifyIdToken(unsignedToken),
    FirebaseCustomerTokenError,
  );
});
