import {
  createFirebaseCustomerAuthenticator,
  FirebaseCustomerTokenError,
  FirebaseSigningKeyUnavailableError,
  type FirebaseCustomerAuthenticatorOptions,
} from "./firebase-customer.ts";

const ordersReadRoles = new Set(["owner", "admin", "support"]);

export interface FirebaseAdminIdentity {
  uid: string;
  email: string;
  role: "owner" | "admin" | "support";
}

export class FirebaseAdminAuthenticationError extends Error {
  constructor() {
    super("Firebase admin authentication failed.");
    this.name = "FirebaseAdminAuthenticationError";
  }
}

export class FirebaseAdminForbiddenError extends Error {
  constructor() {
    super("Administrator access is required.");
    this.name = "FirebaseAdminForbiddenError";
  }
}

function isOrdersReadRole(role: string): role is FirebaseAdminIdentity["role"] {
  return ordersReadRoles.has(role);
}

export function createFirebaseAdminAuthenticator(
  options: FirebaseCustomerAuthenticatorOptions = {},
) {
  const verifyIdTokenPayload = createFirebaseCustomerAuthenticator(options).verifyIdTokenPayload;

  async function authenticateRequest(request: Request): Promise<FirebaseAdminIdentity> {
    const authorization = request.headers.get("authorization") ?? "";
    const match = /^Bearer\s+(\S+)$/i.exec(authorization);
    if (!match) {
      throw new FirebaseAdminAuthenticationError();
    }

    let payload;
    try {
      payload = await verifyIdTokenPayload(match[1], { requireEmailVerified: false });
    } catch (error) {
      if (error instanceof FirebaseSigningKeyUnavailableError) {
        throw error;
      }
      if (error instanceof FirebaseCustomerTokenError) {
        throw new FirebaseAdminAuthenticationError();
      }
      throw new FirebaseAdminAuthenticationError();
    }

    const role = payload.role === undefined
      ? "admin"
      : typeof payload.role === "string" ? payload.role : "";
    if (payload.admin !== true || !isOrdersReadRole(role)) {
      throw new FirebaseAdminForbiddenError();
    }

    return {
      uid: payload.sub as string,
      email: payload.email as string,
      role,
    };
  }

  return { authenticateRequest };
}

const firebaseAdminAuthenticator = createFirebaseAdminAuthenticator();

export const authenticateFirebaseAdminRequest = firebaseAdminAuthenticator.authenticateRequest;
