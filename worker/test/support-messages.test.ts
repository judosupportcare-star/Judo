import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createWorker } from "../src/index.ts";
import {
  FirebaseAdminAuthenticationError,
  FirebaseAdminForbiddenError,
} from "../src/auth/firebase-admin.ts";
import { FirebaseCustomerTokenError } from "../src/auth/firebase-customer.ts";

const workerRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

function createSqliteD1() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const migration of [
    "0001_baseline.sql",
    "0002_customer_entitlements.sql",
    "0003_server_managed_payment_recovery.sql",
    "0004_audited_payment_order_resolution.sql",
    "0005_processed_payment_refunds.sql",
    "0006_customer_reviews.sql",
    "0007_promo_coupons.sql",
    "0008_admin_management.sql",
    "0015_admin_planner_notifications.sql",
  ]) {
    sqlite.exec(readFileSync(join(workerRoot, "migrations", migration), "utf8"));
  }
  sqlite.exec(`
    INSERT INTO admin_notification_events
      (id, dedupe_key, type, title, message, target_page, target_id, created_at_ms)
    VALUES (
      '00000000-0000-4000-8000-000000000001',
      'order:existing',
      'new_order',
      'Existing order',
      'Existing notification',
      'orders',
      'order-1',
      1
    );
    INSERT INTO admin_notification_reads (event_id, admin_uid)
    VALUES ('00000000-0000-4000-8000-000000000001', 'admin-1');
    INSERT INTO admin_push_subscriptions (id, admin_uid, endpoint, p256dh, auth)
    VALUES ('subscription-1', 'admin-1', 'https://fcm.googleapis.com/fcm/send/test', 'key', 'auth');
    INSERT INTO admin_notification_push_deliveries
      (id, event_id, subscription_id, status, attempts, error_message, updated_at_ms)
    VALUES (
      'delivery-1',
      '00000000-0000-4000-8000-000000000001',
      'subscription-1',
      'sent',
      1,
      '',
      1
    );
  `);
  sqlite.exec(readFileSync(join(workerRoot, "migrations", "0018_customer_support_and_notifications.sql"), "utf8"));
  sqlite.exec(`
    INSERT INTO customer_support_messages
      (id, uid, customer_email, subject, message, created_at)
    VALUES ('legacy-message', 'legacy-customer', 'legacy@example.com', 'Legacy', 'Existing support request.', '2026-11-29 12:00:00');
  `);
  sqlite.exec(readFileSync(join(workerRoot, "migrations", "0020_guest_customer_support.sql"), "utf8"));
  sqlite.exec(readFileSync(join(workerRoot, "migrations", "0027_customer_consent_and_support_workflow.sql"), "utf8"));
  sqlite.exec(readFileSync(join(workerRoot, "migrations", "0028_current_customer_policy_consent.sql"), "utf8"));

  const wrapPrepared = (sql: string, values: (string | number | null)[] = []) => ({
    bind(...nextValues: (string | number | null)[]) {
      return wrapPrepared(sql, nextValues);
    },
    async all<T>() {
      return { results: sqlite.prepare(sql).all(...values) as T[] };
    },
    async run() {
      const result = sqlite.prepare(sql).run(...values);
      return { meta: { changes: Number(result.changes) } };
    },
  });

  return {
    sqlite,
    prepare(query: string) {
      return wrapPrepared(query);
    },
    async batch(statements: ReturnType<typeof wrapPrepared>[]) {
      sqlite.exec("BEGIN IMMEDIATE");
      try {
        const results = [];
        for (const statement of statements) {
          results.push(await statement.run());
        }
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function createTestWorker() {
  return createWorker(
    async (request) => {
      if (request.headers.get("authorization") !== "Bearer customer-token") {
        throw new FirebaseCustomerTokenError();
      }
      return { uid: "customer-1", email: "customer@example.com" };
    },
    {
      authenticateAdmin: async (request) => {
        if (request.headers.get("authorization") === "Bearer admin-token") {
          return { uid: "admin-1", email: "admin@example.com", role: "admin" };
        }
        if (request.headers.has("authorization")) {
          throw new FirebaseAdminForbiddenError();
        }
        throw new FirebaseAdminAuthenticationError();
      },
    },
  );
}

test("verified customers can submit support messages and admins retain read notifications", async () => {
  const db = createSqliteD1();
  const worker = createTestWorker();
  const endpoint = "https://worker.test/v1/customer/support-messages";
  const headers = {
    "content-type": "application/json",
    "cf-connecting-ip": "203.0.113.12",
  };

  try {
    const invalidEmail = await worker.fetch(new Request(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        customerName: "Judo Customer",
        customerEmail: "not-an-email",
        category: "account",
        subject: "Help",
        message: "I need help with my account.",
      }),
    }), { DB: db });
    assert.equal(invalidEmail.status, 400);

    const invalid = await worker.fetch(new Request(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        customerName: "Judo Customer",
        customerEmail: "customer@example.com",
        category: "account",
        subject: " ",
        message: "Missing a valid subject.",
      }),
    }), { DB: db });
    assert.equal(invalid.status, 400);

    const submitted = await worker.fetch(new Request(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        customerName: "Judo Customer",
        customerEmail: "customer@example.com",
        category: "account",
        subject: "Account help",
        message: "I need help with my account.",
      }),
    }), { DB: db });
    assert.equal(submitted.status, 201);
    const submittedBody = await submitted.json() as { id: string };
    assert.match(submittedBody.id, /^[0-9a-f-]{36}$/i);

    const details = await worker.fetch(new Request(
      `https://worker.test/v1/admin/support-messages/${submittedBody.id}`,
      { headers: { authorization: "Bearer admin-token" } },
    ), { DB: db });
    assert.equal(details.status, 200);
    const detailsBody = await details.json() as {
      ticket: { customerName: string; category: string; status: string };
      conversation: Array<{ visibility: string; body: string }>;
    };
    assert.equal(detailsBody.ticket.customerName, "Judo Customer");
    assert.equal(detailsBody.ticket.category, "account");
    assert.equal(detailsBody.ticket.status, "open");
    assert.equal(detailsBody.conversation.length, 0);

    const updateTicket = await worker.fetch(new Request(
      `https://worker.test/v1/admin/support-messages/${submittedBody.id}`,
      {
        method: "PATCH",
        headers: {
          authorization: "Bearer admin-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          status: "in_progress",
          priority: "urgent",
          assignedTo: "admin@example.com",
        }),
      },
    ), { DB: db });
    assert.equal(updateTicket.status, 200);

    const internalNote = await worker.fetch(new Request(
      `https://worker.test/v1/admin/support-messages/${submittedBody.id}/conversation`,
      {
        method: "POST",
        headers: {
          authorization: "Bearer admin-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({ visibility: "internal", body: "Check the account history first." }),
      },
    ), { DB: db });
    assert.equal(internalNote.status, 201);

    const publicReply = await worker.fetch(new Request(
      `https://worker.test/v1/admin/support-messages/${submittedBody.id}/conversation`,
      {
        method: "POST",
        headers: {
          authorization: "Bearer admin-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({ visibility: "public", body: "We are looking into this for you." }),
      },
    ), { DB: db });
    assert.equal(publicReply.status, 201);
    const publicReplyBody = await publicReply.json() as {
      entry: { id: string; deliveryStatus: string };
    };
    assert.equal(publicReplyBody.entry.deliveryStatus, "pending");

    const deliveryUpdate = await worker.fetch(new Request(
      `https://worker.test/v1/admin/support-messages/${submittedBody.id}`,
      {
        method: "PATCH",
        headers: {
          authorization: "Bearer admin-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          replyId: publicReplyBody.entry.id,
          deliveryStatus: "sent",
        }),
      },
    ), { DB: db });
    assert.equal(deliveryUpdate.status, 200);

    const filteredInbox = await worker.fetch(new Request(
      `https://worker.test/v1/admin/support-messages?status=waiting_for_customer&category=account&priority=urgent&search=${encodeURIComponent("Judo Customer")}`,
      { headers: { authorization: "Bearer admin-token" } },
    ), { DB: db });
    assert.equal(filteredInbox.status, 200);
    const filteredBody = await filteredInbox.json() as {
      messages: Array<{ id: string; status: string; priority: string; assignedTo: string | null }>;
    };
    assert.deepEqual(filteredBody.messages, [{
      id: submittedBody.id,
      uid: null,
      customerName: "Judo Customer",
      customerEmail: "customer@example.com",
      category: "account",
      subject: "Account help",
      message: "I need help with my account.",
      priority: "urgent",
      status: "waiting_for_customer",
      assignedTo: "admin@example.com",
      createdAt: filteredBody.messages[0]?.createdAt,
      updatedAt: filteredBody.messages[0]?.updatedAt,
    }]);

    const conversationDetails = await worker.fetch(new Request(
      `https://worker.test/v1/admin/support-messages/${submittedBody.id}`,
      { headers: { authorization: "Bearer admin-token" } },
    ), { DB: db });
    const conversationDetailsBody = await conversationDetails.json() as {
      conversation: Array<{ visibility: string; body: string; deliveryStatus: string | null }>;
    };
    assert.deepEqual(conversationDetailsBody.conversation.map((entry) => ({
      visibility: entry.visibility,
      body: entry.body,
      deliveryStatus: entry.deliveryStatus,
    })), [
      { visibility: "internal", body: "Check the account history first.", deliveryStatus: null },
      { visibility: "public", body: "We are looking into this for you.", deliveryStatus: "sent" },
    ]);

    const customerInbox = await worker.fetch(new Request(
      "https://worker.test/v1/admin/support-messages",
      { headers: { authorization: "Bearer customer-token" } },
    ), { DB: db });
    assert.equal(customerInbox.status, 403);

    const adminInbox = await worker.fetch(new Request(
      "https://worker.test/v1/admin/support-messages",
      { headers: { authorization: "Bearer admin-token" } },
    ), { DB: db });
    assert.equal(adminInbox.status, 200);
    const inboxBody = await adminInbox.json() as {
      messages: Array<{ id: string; customerEmail: string; subject: string; message: string }>;
    };
    assert.deepEqual(inboxBody.messages.filter(({ id }) => id === submittedBody.id).map(({ id, customerEmail, subject, message }) => ({
      id,
      customerEmail,
      subject,
      message,
    })), [{
      id: submittedBody.id,
      customerEmail: "customer@example.com",
      subject: "Account help",
      message: "I need help with my account.",
    }]);
    assert.ok(inboxBody.messages.some((message) => message.id === "legacy-message"));

    const notificationsResponse = await worker.fetch(new Request(
      "https://worker.test/v1/admin/notifications",
      { headers: { authorization: "Bearer admin-token" } },
    ), { DB: db });
    assert.equal(notificationsResponse.status, 200);
    const notificationsBody = await notificationsResponse.json() as {
      notifications: Array<{ id: string; type: string; targetPage: string; read: boolean }>;
    };
    assert.equal(notificationsBody.notifications.length, 2);
    const notification = notificationsBody.notifications.find((event) => event.type === "new_message");
    const previousNotification = notificationsBody.notifications.find((event) => event.type === "new_order");
    assert.ok(notification);
    assert.ok(previousNotification);
    assert.equal(notification.type, "new_message");
    assert.equal(notification.targetPage, "messages");
    assert.equal(notification.read, false);
    assert.equal(previousNotification.read, true);
    assert.equal(db.sqlite.prepare(`
      SELECT COUNT(*) AS count FROM admin_notification_push_deliveries
      WHERE id = 'delivery-1' AND status = 'sent'
    `).get()?.count, 1);

    const markRead = await worker.fetch(new Request(
      "https://worker.test/v1/admin/notifications/read",
      {
        method: "POST",
        headers: {
          authorization: "Bearer admin-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({ ids: [notification.id] }),
      },
    ), { DB: db });
    assert.equal(markRead.status, 200);

    const notificationsAfterRead = await worker.fetch(new Request(
      "https://worker.test/v1/admin/notifications",
      { headers: { authorization: "Bearer admin-token" } },
    ), { DB: db });
    const notificationsAfterReadBody = await notificationsAfterRead.json() as {
      notifications: Array<{ id: string; read: boolean }>;
    };
    assert.equal(notificationsAfterReadBody.notifications.length, 2);
    assert.equal(
      notificationsAfterReadBody.notifications.find((event) => event.id === notification.id)?.read,
      true,
    );
    assert.equal(
      notificationsAfterReadBody.notifications.find((event) => event.id === previousNotification.id)?.read,
      true,
    );

    const customerDeleteDenied = await worker.fetch(new Request(
      "https://worker.test/v1/admin/support-messages",
      {
        method: "DELETE",
        headers: {
          authorization: "Bearer customer-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({ ids: [submittedBody.id] }),
      },
    ), { DB: db });
    assert.equal(customerDeleteDenied.status, 403);
    const deleteMessage = await worker.fetch(new Request(
      "https://worker.test/v1/admin/support-messages",
      {
        method: "DELETE",
        headers: {
          authorization: "Bearer admin-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({ ids: [submittedBody.id] }),
      },
    ), { DB: db });
    assert.equal(deleteMessage.status, 200);
    assert.deepEqual(await deleteMessage.json(), { ok: true, deleted: 1 });
    assert.equal(db.sqlite.prepare(`
      SELECT COUNT(*) AS count FROM customer_support_messages WHERE id = ?
    `).get(submittedBody.id)?.count, 0);
    assert.equal(db.sqlite.prepare(`
      SELECT COUNT(*) AS count FROM admin_notification_events WHERE target_id = ?
    `).get(submittedBody.id)?.count, 0);

    for (let count = 1; count < 5; count += 1) {
      const withinLimit = await worker.fetch(new Request(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({
          customerName: "Judo Customer",
          customerEmail: "customer@example.com",
          category: "account",
          subject: "More help",
          message: `Follow-up ${count}.`,
        }),
      }), { DB: db });
      assert.equal(withinLimit.status, 201);
    }
    const rateLimited = await worker.fetch(new Request(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        customerName: "Judo Customer",
        customerEmail: "customer@example.com",
        category: "account",
        subject: "Too many",
        message: "Please let me send another message.",
      }),
    }), { DB: db });
    assert.equal(rateLimited.status, 429);

    for (let count = 0; count < 5; count += 1) {
      const withinIpLimit = await worker.fetch(new Request(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({
          customerName: `Visitor ${count}`,
          customerEmail: `visitor-${count}@example.com`,
          category: "other",
          subject: "Visitor help",
          message: `Visitor request ${count}.`,
        }),
      }), { DB: db });
      assert.equal(withinIpLimit.status, 201);
    }
    const ipRateLimited = await worker.fetch(new Request(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        customerName: "Another visitor",
        customerEmail: "another-visitor@example.com",
        category: "other",
        subject: "Too many",
        message: "This request should hit the address limit.",
      }),
    }), { DB: db });
    assert.equal(ipRateLimited.status, 429);
  } finally {
    db.sqlite.close();
  }
});

test("customer policy consent is server recorded and required for checkout and gameplay", async () => {
  const db = createSqliteD1();
  const worker = createTestWorker();
  const endpoint = "https://worker.test/v1/customer/policy-consent";
  const customerHeaders = { authorization: "Bearer customer-token" };
  const versions = { terms: 1, privacy: 2, community: 3, refund: 4 };
  const policyDigest = "a".repeat(64);

  try {
    const unauthenticated = await worker.fetch(new Request(endpoint), { DB: db });
    assert.equal(unauthenticated.status, 401);

    const gameWithoutConsent = await worker.fetch(new Request(
      "https://worker.test/v1/customer/game-cards",
      { headers: customerHeaders },
    ), { DB: db });
    assert.equal(gameWithoutConsent.status, 428);

    const paymentWithoutConsent = await worker.fetch(new Request(
      "https://worker.test/v1/customer/payment-orders",
      {
        method: "POST",
        headers: {
          ...customerHeaders,
          "content-type": "application/json",
          "idempotency-key": "00000000-0000-4000-8000-000000000001",
        },
        body: JSON.stringify({ planId: "monthly" }),
      },
    ), { DB: db });
    assert.equal(paymentWithoutConsent.status, 428);

    const invalidConsent = await worker.fetch(new Request(endpoint, {
      method: "POST",
      headers: { ...customerHeaders, "content-type": "application/json" },
      body: JSON.stringify({ policyDigest: "invalid", policyVersions: versions }),
    }), { DB: db });
    assert.equal(invalidConsent.status, 400);

    const unsynchronizedConsent = await worker.fetch(new Request(endpoint, {
      method: "POST",
      headers: { ...customerHeaders, "content-type": "application/json" },
      body: JSON.stringify({ policyDigest, policyVersions: versions }),
    }), { DB: db });
    assert.equal(unsynchronizedConsent.status, 503);

    const unauthorizedSync = await worker.fetch(new Request(
      "https://worker.test/v1/admin/customer-policy-consent/current",
      {
        method: "POST",
        headers: {
          authorization: "Bearer customer-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({ policyDigest, policyVersions: versions }),
      },
    ), { DB: db });
    assert.equal(unauthorizedSync.status, 403);

    const syncCurrentPolicies = await worker.fetch(new Request(
      "https://worker.test/v1/admin/customer-policy-consent/current",
      {
        method: "POST",
        headers: {
          authorization: "Bearer admin-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({ policyDigest, policyVersions: versions }),
      },
    ), { DB: db });
    assert.equal(syncCurrentPolicies.status, 200);

    const recorded = await worker.fetch(new Request(endpoint, {
      method: "POST",
      headers: { ...customerHeaders, "content-type": "application/json" },
      body: JSON.stringify({ policyDigest, policyVersions: versions }),
    }), { DB: db });
    assert.equal(recorded.status, 201);
    const recordedBody = await recorded.json() as {
      acceptance: {
        customerEmail: string;
        policyDigest: string;
        policyVersions: Record<string, number>;
        acceptedAt: string;
      };
    };
    assert.equal(recordedBody.acceptance.customerEmail, "customer@example.com");
    assert.equal(recordedBody.acceptance.policyDigest, policyDigest);
    assert.deepEqual(recordedBody.acceptance.policyVersions, versions);
    assert.equal(typeof recordedBody.acceptance.acceptedAt, "string");
    assert.equal(db.sqlite.prepare(`
      SELECT COUNT(*) AS count FROM customer_policy_consents
      WHERE uid = 'customer-1' AND policy_digest = ?
    `).get(policyDigest)?.count, 1);
    assert.ok(db.sqlite.prepare(`
      SELECT accepted_at_ms FROM customer_policy_consents
      WHERE uid = 'customer-1' AND policy_digest = ?
    `).get(policyDigest)?.accepted_at_ms > 0);

    const currentConsent = await worker.fetch(new Request(endpoint, {
      headers: customerHeaders,
    }), { DB: db });
    assert.equal(currentConsent.status, 200);
    const currentConsentBody = await currentConsent.json() as {
      currentPolicyDigest: string;
      acceptance: { policyDigest: string };
    };
    assert.equal(currentConsentBody.currentPolicyDigest, policyDigest);
    assert.equal(currentConsentBody.acceptance.policyDigest, policyDigest);

    const repeatedConsent = await worker.fetch(new Request(endpoint, {
      method: "POST",
      headers: { ...customerHeaders, "content-type": "application/json" },
      body: JSON.stringify({ policyDigest, policyVersions: versions }),
    }), { DB: db });
    assert.equal(repeatedConsent.status, 201);
    assert.equal(db.sqlite.prepare(`
      SELECT COUNT(*) AS count FROM customer_policy_consents
      WHERE uid = 'customer-1'
    `).get()?.count, 1);

    const updateCurrentPolicies = await worker.fetch(new Request(
      "https://worker.test/v1/admin/customer-policy-consent/current",
      {
        method: "POST",
        headers: {
          authorization: "Bearer admin-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          policyDigest: "b".repeat(64),
          policyVersions: { terms: 2, privacy: 2, community: 3, refund: 4 },
        }),
      },
    ), { DB: db });
    assert.equal(updateCurrentPolicies.status, 200);
    const staleAcceptance = await worker.fetch(new Request(endpoint, {
      method: "POST",
      headers: { ...customerHeaders, "content-type": "application/json" },
      body: JSON.stringify({ policyDigest, policyVersions: versions }),
    }), { DB: db });
    assert.equal(staleAcceptance.status, 409);
    const staleConsent = await worker.fetch(new Request(
      "https://worker.test/v1/customer/game-cards",
      { headers: customerHeaders },
    ), { DB: db });
    assert.equal(staleConsent.status, 428);
  } finally {
    db.sqlite.close();
  }
});
