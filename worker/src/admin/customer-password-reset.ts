import { importPKCS8, SignJWT } from "jose";

const firebaseProjectId = "judo-20058";
const firebaseApiKey = "AIzaSyCR9AyiTs2iCs2MEmf1inbG0O673dw1SlU";
const firestoreProfileUrl =
  `https://firestore.googleapis.com/v1/projects/${firebaseProjectId}/databases/(default)/documents/users`;
const oauthTokenUrl = "https://oauth2.googleapis.com/token";
const identityToolkitUrl = "https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode";
const oauthScope = "https://www.googleapis.com/auth/identitytoolkit";

interface FirebaseServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

interface JsonRecord {
  [key: string]: unknown;
}

export class CustomerPasswordResetConfigurationError extends Error {
  constructor() {
    super("Copyable reset links need a Cloudflare Worker secret named FIREBASE_AUTH_SERVICE_ACCOUNT_JSON. The Firebase service account must have the firebaseauth.users.sendEmail permission.");
    this.name = "CustomerPasswordResetConfigurationError";
  }
}

export class CustomerPasswordResetProfileError extends Error {
  constructor() {
    super("The customer's registered email could not be verified.");
    this.name = "CustomerPasswordResetProfileError";
  }
}

export class CustomerPasswordResetServiceError extends Error {
  constructor() {
    super("Firebase could not generate a password reset link. Check the service-account permission and retry.");
    this.name = "CustomerPasswordResetServiceError";
  }
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readServiceAccount(value: string | undefined): FirebaseServiceAccount {
  if (!value) {
    throw new CustomerPasswordResetConfigurationError();
  }

  let credential: unknown;
  try {
    credential = JSON.parse(value);
  } catch {
    throw new CustomerPasswordResetConfigurationError();
  }

  if (!isRecord(credential)
    || credential.project_id !== firebaseProjectId
    || typeof credential.client_email !== "string"
    || !/^[^@\s]+@[^@\s]+\.iam\.gserviceaccount\.com$/.test(credential.client_email)
    || typeof credential.private_key !== "string"
    || !credential.private_key.includes("-----BEGIN PRIVATE KEY-----")) {
    throw new CustomerPasswordResetConfigurationError();
  }

  return {
    project_id: credential.project_id,
    client_email: credential.client_email,
    private_key: credential.private_key,
  };
}

function readBearerToken(request: Request) {
  return /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1] ?? null;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new CustomerPasswordResetServiceError();
  }
}

async function createGoogleAccessToken(
  serviceAccount: FirebaseServiceAccount,
  nowMs: number,
  fetchImpl: typeof fetch,
) {
  let assertion: string;
  try {
    const privateKey = await importPKCS8(serviceAccount.private_key, "RS256");
    const nowSeconds = Math.floor(nowMs / 1_000);
    assertion = await new SignJWT({ scope: oauthScope })
      .setProtectedHeader({ alg: "RS256", typ: "JWT" })
      .setIssuer(serviceAccount.client_email)
      .setSubject(serviceAccount.client_email)
      .setAudience(oauthTokenUrl)
      .setIssuedAt(nowSeconds)
      .setExpirationTime(nowSeconds + 300)
      .sign(privateKey);
  } catch {
    throw new CustomerPasswordResetConfigurationError();
  }

  let response: Response;
  try {
    response = await fetchImpl(oauthTokenUrl, {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
    });
  } catch {
    throw new CustomerPasswordResetServiceError();
  }

  const tokenResult = await readJson(response);
  if (!response.ok
    || !isRecord(tokenResult)
    || typeof tokenResult.access_token !== "string"
    || !tokenResult.access_token) {
    throw new CustomerPasswordResetServiceError();
  }
  return tokenResult.access_token;
}

export async function generateCustomerPasswordResetLink(
  uid: string,
  request: Request,
  serviceAccountValue: string | undefined,
  fetchImpl: typeof fetch = fetch,
  nowMs = Date.now(),
) {
  const serviceAccount = readServiceAccount(serviceAccountValue);
  const adminToken = readBearerToken(request);
  if (!adminToken) {
    throw new CustomerPasswordResetServiceError();
  }

  let profileResponse: Response;
  try {
    profileResponse = await fetchImpl(`${firestoreProfileUrl}/${encodeURIComponent(uid)}`, {
      redirect: "error",
      headers: {
        authorization: `Bearer ${adminToken}`,
        accept: "application/json",
      },
    });
  } catch {
    throw new CustomerPasswordResetProfileError();
  }
  if (!profileResponse.ok) {
    throw new CustomerPasswordResetProfileError();
  }

  const profile = await readJson(profileResponse);
  const email = isRecord(profile)
    && isRecord(profile.fields)
    && isRecord(profile.fields.email)
    && typeof profile.fields.email.stringValue === "string"
    ? profile.fields.email.stringValue.trim()
    : "";
  if (!email || email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw new CustomerPasswordResetProfileError();
  }

  const accessToken = await createGoogleAccessToken(serviceAccount, nowMs, fetchImpl);
  let resetResponse: Response;
  try {
    resetResponse = await fetchImpl(`${identityToolkitUrl}?key=${firebaseApiKey}`, {
      method: "POST",
      redirect: "error",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        requestType: "PASSWORD_RESET",
        email,
        returnOobLink: true,
      }),
    });
  } catch {
    throw new CustomerPasswordResetServiceError();
  }

  const resetResult = await readJson(resetResponse);
  if (!resetResponse.ok
    || !isRecord(resetResult)
    || typeof resetResult.oobLink !== "string") {
    throw new CustomerPasswordResetServiceError();
  }

  let link: URL;
  try {
    link = new URL(resetResult.oobLink);
  } catch {
    throw new CustomerPasswordResetServiceError();
  }
  if (link.protocol !== "https:"
    || !["judo-20058.firebaseapp.com", "judo-20058.web.app"].includes(link.hostname)
    || link.searchParams.get("mode") !== "resetPassword"
    || !link.searchParams.get("oobCode")) {
    throw new CustomerPasswordResetServiceError();
  }

  return { email, link: link.href };
}
