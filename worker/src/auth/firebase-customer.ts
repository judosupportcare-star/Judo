import {
  createLocalJWKSet,
  errors,
  jwtVerify,
  type JSONWebKeySet,
  type JWTPayload,
  type JWTVerifyGetKey,
} from "jose";

const FIREBASE_PROJECT_ID = "judo-20058";
const FIREBASE_ISSUER = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
const FIREBASE_JWKS_URL = new URL(
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com",
);
const MAX_TOKEN_LENGTH = 8_192;
const CLOCK_SKEW_SECONDS = 60;
const ROTATION_REFRESH_COOLDOWN_MS = 30_000;

export interface FirebaseCustomerIdentity {
  uid: string;
  email: string;
  emailVerified?: boolean;
}

export class FirebaseCustomerTokenError extends Error {
  constructor() {
    super("Firebase customer authentication failed.");
    this.name = "FirebaseCustomerTokenError";
  }
}

export class FirebaseSigningKeyUnavailableError extends Error {
  constructor() {
    super("Firebase signing keys are unavailable.");
    this.name = "FirebaseSigningKeyUnavailableError";
  }
}

export interface FirebaseCustomerAuthenticatorOptions {
  fetchJwks?: typeof fetch;
  now?: () => number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRsaJwkSet(value: unknown): value is JSONWebKeySet {
  if (!isRecord(value) || !Array.isArray(value.keys) || value.keys.length === 0) {
    return false;
  }

  const keys = value.keys.filter(isRecord);
  return keys.length === value.keys.length && keys.every((key) => (
    key.kty === "RSA"
    && typeof key.kid === "string"
    && typeof key.n === "string"
    && typeof key.e === "string"
  ));
}

function getCacheLifetimeMs(headers: Headers, nowMs: number): number {
  const cacheControl = headers.get("cache-control");
  if (cacheControl) {
    const directives = new Map<string, string | true>();
    for (const directive of cacheControl.split(",")) {
      const [rawName, ...rawValue] = directive.trim().split("=");
      const name = rawName.toLowerCase();
      const value = rawValue.join("=").trim().replace(/^"|"$/g, "");
      directives.set(name, rawValue.length === 0 ? true : value);
    }

    if (directives.has("no-store") || directives.has("no-cache")) {
      return 0;
    }

    const maxAge = directives.get("max-age") ?? directives.get("s-maxage");
    if (typeof maxAge === "string" && /^\d+$/.test(maxAge)) {
      const seconds = Number(maxAge);
      if (!Number.isSafeInteger(seconds)) {
        return 0;
      }
      const ageSeconds = Number(headers.get("age") ?? 0);
      const ageMs = Number.isFinite(ageSeconds) && ageSeconds > 0 ? ageSeconds * 1_000 : 0;
      return Math.max(0, seconds * 1_000 - ageMs);
    }
  } else if (headers.get("pragma")?.toLowerCase().includes("no-cache")) {
    return 0;
  }

  const expiresAt = Date.parse(headers.get("expires") ?? "");
  if (!Number.isFinite(expiresAt)) {
    return 0;
  }
  const ageSeconds = Number(headers.get("age") ?? 0);
  const ageMs = Number.isFinite(ageSeconds) && ageSeconds > 0 ? ageSeconds * 1_000 : 0;
  return Math.max(0, expiresAt - nowMs - ageMs);
}

function isMissingJwk(error: unknown): boolean {
  return error instanceof errors.JWKSNoMatchingKey;
}

export function createFirebaseCustomerAuthenticator(
  options: FirebaseCustomerAuthenticatorOptions = {},
) {
  const fetchJwks = options.fetchJwks ?? fetch;
  const now = options.now ?? Date.now;
  type LocalJwkResolver = ReturnType<typeof createLocalJWKSet>;

  let cachedResolver: { resolver: LocalJwkResolver; expiresAt: number } | undefined;
  let lastResolver: LocalJwkResolver | undefined;
  let lastRotationRefreshAt = Number.NEGATIVE_INFINITY;
  let pendingFetch: Promise<LocalJwkResolver> | undefined;

  async function fetchResolver(): Promise<LocalJwkResolver> {
    let response: Response;
    try {
      response = await fetchJwks(FIREBASE_JWKS_URL, {
        headers: { accept: "application/json" },
      });
    } catch {
      throw new FirebaseSigningKeyUnavailableError();
    }

    if (!response.ok) {
      throw new FirebaseSigningKeyUnavailableError();
    }

    let jwks: unknown;
    try {
      jwks = await response.json();
    } catch {
      throw new FirebaseSigningKeyUnavailableError();
    }

    if (!isRsaJwkSet(jwks)) {
      throw new FirebaseSigningKeyUnavailableError();
    }

    let resolver: LocalJwkResolver;
    try {
      resolver = createLocalJWKSet(jwks);
    } catch {
      throw new FirebaseSigningKeyUnavailableError();
    }

    const fetchedAt = now();
    const lifetimeMs = getCacheLifetimeMs(response.headers, fetchedAt);
    lastResolver = resolver;
    cachedResolver = lifetimeMs > 0
      ? { resolver, expiresAt: fetchedAt + lifetimeMs }
      : undefined;
    return resolver;
  }

  async function loadResolver(forceRefresh = false): Promise<LocalJwkResolver> {
    if (pendingFetch) {
      return pendingFetch;
    }

    const currentTime = now();
    if (!forceRefresh && cachedResolver && currentTime < cachedResolver.expiresAt) {
      return cachedResolver.resolver;
    }

    if (forceRefresh && currentTime - lastRotationRefreshAt < ROTATION_REFRESH_COOLDOWN_MS) {
      if (lastResolver) {
        return lastResolver;
      }
    } else if (forceRefresh) {
      lastRotationRefreshAt = currentTime;
    }

    const pending = fetchResolver();
    pendingFetch = pending;
    try {
      return await pending;
    } finally {
      if (pendingFetch === pending) {
        pendingFetch = undefined;
      }
    }
  }

  const getSigningKey: JWTVerifyGetKey = async (protectedHeader, token) => {
    const resolver = await loadResolver();
    try {
      return await resolver(protectedHeader, token);
    } catch (error) {
      if (!isMissingJwk(error)) {
        throw error;
      }

      const refreshedResolver = await loadResolver(true);
      if (refreshedResolver === resolver) {
        throw error;
      }
      return refreshedResolver(protectedHeader, token);
    }
  };

  async function verifyIdTokenPayload(
    token: string,
    verifyOptions: { requireEmailVerified?: boolean } = {},
  ): Promise<JWTPayload> {
    const requireEmailVerified = verifyOptions.requireEmailVerified ?? true;
    if (typeof token !== "string" || token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
      throw new FirebaseCustomerTokenError();
    }

    let payload;
    try {
      ({ payload } = await jwtVerify(token, getSigningKey, {
        algorithms: ["RS256"],
        issuer: FIREBASE_ISSUER,
        audience: FIREBASE_PROJECT_ID,
        currentDate: new Date(now()),
      }));
    } catch (error) {
      if (error instanceof FirebaseSigningKeyUnavailableError) {
        throw error;
      }
      throw new FirebaseCustomerTokenError();
    }

    const nowSeconds = Math.floor(now() / 1_000);
    if (
      payload.iss !== FIREBASE_ISSUER
      || payload.aud !== FIREBASE_PROJECT_ID
      || !Number.isSafeInteger(payload.exp)
      || payload.exp! <= nowSeconds
      || !Number.isSafeInteger(payload.iat)
      || payload.iat! > nowSeconds + CLOCK_SKEW_SECONDS
      || payload.iat! < 0
      || typeof payload.sub !== "string"
      || payload.sub.trim().length === 0
      || payload.sub.length > 128
      || (requireEmailVerified && payload.email_verified !== true)
      || typeof payload.email !== "string"
      || payload.email.trim().length === 0
    ) {
      throw new FirebaseCustomerTokenError();
    }

    return payload;
  }

  async function verifyIdToken(
    token: string,
    verifyOptions: { requireEmailVerified?: boolean } = {},
  ): Promise<FirebaseCustomerIdentity> {
    const payload = await verifyIdTokenPayload(token, verifyOptions);
    return {
      uid: payload.sub as string,
      email: payload.email as string,
      emailVerified: payload.email_verified === true,
    };
  }

  async function authenticateRequest(
    request: Request,
    verifyOptions: { requireEmailVerified?: boolean } = {},
  ): Promise<FirebaseCustomerIdentity> {
    const authorization = request.headers.get("authorization") ?? "";
    const match = /^Bearer\s+(\S+)$/i.exec(authorization);
    if (!match) {
      throw new FirebaseCustomerTokenError();
    }
    return verifyIdToken(match[1], verifyOptions);
  }

  return { verifyIdToken, verifyIdTokenPayload, authenticateRequest };
}

const firebaseCustomerAuthenticator = createFirebaseCustomerAuthenticator();

export const verifyFirebaseCustomerIdToken = firebaseCustomerAuthenticator.verifyIdToken;
export const authenticateFirebaseCustomerRequest =
  firebaseCustomerAuthenticator.authenticateRequest;
export const authenticateFirebaseCustomerRequestAllowUnverified = (request: Request) =>
  firebaseCustomerAuthenticator.authenticateRequest(request, { requireEmailVerified: false });
