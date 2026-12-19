import { HttpsError } from "firebase-functions/v2/https";

const rolePermissions = Object.freeze({
  owner: new Set(["*"]),
  admin: new Set([
    "auth:session",
    "dashboard:read",
    "customers:read",
    "customers:manage",
    "orders:read",
    "packages:manage",
    "coupons:manage",
    "policies:manage",
    "reviews:reply",
    "support:reply",
  ]),
  support: new Set([
    "auth:session",
    "dashboard:read",
    "customers:read",
    "orders:read",
  ]),
});

export function authorizeAdmin(request, permission = "auth:session") {
  if (!request?.auth) {
    throw new HttpsError("unauthenticated", "Sign-in is required.");
  }

  const { token } = request.auth;
  if (token?.admin !== true) {
    throw new HttpsError("permission-denied", "Administrator access is required.");
  }

  const role = typeof token.role === "string" ? token.role : "admin";
  const permissions = rolePermissions[role];
  if (!permissions || (!permissions.has("*") && !permissions.has(permission))) {
    throw new HttpsError("permission-denied", "This administrator role cannot perform that action.");
  }

  return { uid: request.auth.uid, role };
}
