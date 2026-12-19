import assert from "node:assert/strict";
import test from "node:test";
import { authorizeAdmin } from "../src/authz.js";

test("requires an authenticated Firebase user", () => {
  assert.throws(
    () => authorizeAdmin(null),
    (error) => error.code === "unauthenticated",
  );
});

test("rejects authenticated users without the admin claim", () => {
  assert.throws(
    () => authorizeAdmin({ auth: { uid: "customer-1", token: {} } }),
    (error) => error.code === "permission-denied",
  );
});

test("allows a legacy admin claim without an explicit role as the limited admin role", () => {
  assert.deepEqual(
    authorizeAdmin({ auth: { uid: "legacy-admin-1", token: { admin: true } } }),
    { uid: "legacy-admin-1", role: "admin" },
  );
});

test("limits support role to its assigned permissions", () => {
  const request = {
    auth: { uid: "support-1", token: { admin: true, role: "support" } },
  };

  assert.deepEqual(authorizeAdmin(request, "customers:read"), {
    uid: "support-1",
    role: "support",
  });
  assert.throws(
    () => authorizeAdmin(request, "packages:manage"),
    (error) => error.code === "permission-denied",
  );
  assert.throws(
    () => authorizeAdmin(request, "reviews:reply"),
    (error) => error.code === "permission-denied",
  );
  assert.throws(
    () => authorizeAdmin(request, "support:reply"),
    (error) => error.code === "permission-denied",
  );
});

test("allows admins to send review replies", () => {
  assert.deepEqual(
    authorizeAdmin({
      auth: { uid: "admin-1", token: { admin: true, role: "admin" } },
    }, "reviews:reply"),
    { uid: "admin-1", role: "admin" },
  );
});

test("allows admins to send customer support replies", () => {
  assert.deepEqual(
    authorizeAdmin({
      auth: { uid: "admin-1", token: { admin: true, role: "admin" } },
    }, "support:reply"),
    { uid: "admin-1", role: "admin" },
  );
});

test("rejects unknown administrator roles", () => {
  assert.throws(
    () => authorizeAdmin({
      auth: { uid: "unknown-role-1", token: { admin: true, role: "unknown" } },
    }),
    (error) => error.code === "permission-denied",
  );
});
