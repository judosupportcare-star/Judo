import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createWorker } from "../src/index.ts";
import {
  deleteAdminNotificationEvents,
  deletePlannerItems,
  listAdminNotificationEvents,
  markAdminNotificationEventsRead,
  parsePlannerItemInput,
  runScheduledAdminNotifications,
  savePlannerItem,
  type PlannerDatabase,
  type PlannerItemInput,
} from "../src/admin/planner.ts";

type BoundStatement = {
  bind(...values: (string | number | null)[]): BoundStatement;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
};

class PlannerSqliteDatabase implements PlannerDatabase {
  private readonly sqlite = new DatabaseSync(":memory:");

  constructor() {
    this.sqlite.exec("PRAGMA foreign_keys = ON");
    const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
    for (const migration of [
      "0001_baseline.sql",
      "0008_admin_management.sql",
      "0015_admin_planner_notifications.sql",
      "0018_customer_support_and_notifications.sql",
    ]) {
      this.sqlite.exec(readFileSync(join(root, "migrations", migration), "utf8"));
    }
  }

  prepare(query: string) {
    const makeStatement = (values: (string | number | null)[] = []): BoundStatement => ({
      bind: (...nextValues) => makeStatement(nextValues),
      all: async <T>() => ({
        results: this.sqlite.prepare(query).all(...values) as T[],
      }),
      run: async () => ({
        meta: { changes: Number(this.sqlite.prepare(query).run(...values).changes) },
      }),
    });
    return makeStatement();
  }

  async batch(statements: Parameters<NonNullable<PlannerDatabase["batch"]>>[0]) {
    this.sqlite.exec("BEGIN IMMEDIATE");
    try {
      const results = [];
      for (const statement of statements) {
        if (!statement.run) throw new Error("Planner statement is not writable.");
        results.push(await statement.run());
      }
      this.sqlite.exec("COMMIT");
      return results;
    } catch (error) {
      this.sqlite.exec("ROLLBACK");
      throw error;
    }
  }

  close() {
    this.sqlite.close();
  }
}

test("Planner input validation trims text and rejects invalid time or reminder values", () => {
  const valid = {
    title: "  Team meeting  ",
    notes: "  Review launch plan  ",
    startsAtMs: Date.UTC(2026, 0, 2, 12),
    reminderLeadMinutes: 15,
  };
  assert.deepEqual(parsePlannerItemInput(valid), {
    ...valid,
    title: "Team meeting",
    notes: "Review launch plan",
  });
  assert.equal(parsePlannerItemInput({ ...valid, reminderLeadMinutes: 30 }), null);
  assert.equal(parsePlannerItemInput({ ...valid, startsAtMs: Number.NaN }), null);
  assert.equal(parsePlannerItemInput({ ...valid, title: " ".repeat(121) }), null);
});

test("scheduled order and Planner reminders are deduplicated and have per-admin read state", async () => {
  const database = new PlannerSqliteDatabase();
  try {
    const nowMs = Date.UTC(2026, 0, 2, 12);
    await database.prepare(`
      UPDATE admin_notification_state
      SET value = '2026-01-01 00:00:00'
      WHERE key = 'orders_scanned_after'
    `).bind().run();
    await database.prepare(`
      INSERT INTO payment_orders (id, idempotency_key, uid, plan_id, amount_paise, created_at)
      VALUES ('order-1', 'idempotency-1', 'customer-1', 'monthly', 8900, '2026-01-02 11:30:00')
    `).bind().run();
    const plannerItem: PlannerItemInput = {
      title: "Check new order",
      notes: "Shared reminder",
      startsAtMs: nowMs + 30 * 60_000,
      reminderLeadMinutes: 60,
    };
    await savePlannerItem(database, plannerItem, { uid: "admin-1", role: "admin" });

    const firstRun = await runScheduledAdminNotifications(database, nowMs, {});
    assert.equal(firstRun.orderEventsCreated, 1);
    assert.equal(firstRun.plannerEventsCreated, 1);
    assert.equal(firstRun.pushConfigured, false);

    const secondRun = await runScheduledAdminNotifications(database, nowMs, {});
    assert.equal(secondRun.orderEventsCreated, 0);
    assert.equal(secondRun.plannerEventsCreated, 0);

    const unreadForAdmin = await listAdminNotificationEvents(database, "admin-1");
    assert.equal(unreadForAdmin.length, 2);
    assert.ok(unreadForAdmin.every((event) => !event.read));
    assert.equal(await markAdminNotificationEventsRead(
      database,
      "admin-1",
      [unreadForAdmin[0].id],
    ), true);
    const readForAdmin = await listAdminNotificationEvents(database, "admin-1");
    const readForAnotherAdmin = await listAdminNotificationEvents(database, "admin-2");
    assert.equal(readForAdmin.filter((event) => event.read).length, 1);
    assert.ok(readForAnotherAdmin.every((event) => !event.read));

    const ownerWorker = createWorker(async () => {
      throw new Error("Customer authentication should not be used for admin notifications.");
    }, {
      authenticateAdmin: async () => ({
        uid: "owner-1",
        email: "owner@example.invalid",
        role: "owner",
      }),
    });

    test("bulk Planner and notification deletion is manager-audited and cascades read/push state", async () => {
      const database = new PlannerSqliteDatabase();
      try {
        const firstItem = await savePlannerItem(database, {
          title: "First reminder",
          notes: "",
          startsAtMs: Date.UTC(2026, 0, 3, 12),
          reminderLeadMinutes: 0,
        }, { uid: "admin-1", role: "admin" });
        const secondItem = await savePlannerItem(database, {
          title: "Second reminder",
          notes: "",
          startsAtMs: Date.UTC(2026, 0, 4, 12),
          reminderLeadMinutes: 0,
        }, { uid: "admin-1", role: "admin" });
        assert.equal(await deletePlannerItems(
          database,
          [firstItem.id, secondItem.id],
          { uid: "admin-1", role: "admin" },
        ), 2);
        assert.equal(await deletePlannerItems(
          database,
          [firstItem.id],
          { uid: "admin-1", role: "admin" },
        ), false);

        const eventId = "00000000-0000-4000-8000-000000000001";
        await database.prepare(`
          INSERT INTO admin_notification_events
            (id, dedupe_key, type, title, message, target_page, target_id, created_at_ms)
          VALUES (?, ?, 'new_order', 'Order', 'Order needs review.', 'orders', 'order-1', 1)
        `).bind(eventId, "delete-order-1").run();
        await database.prepare(`
          INSERT INTO admin_notification_reads (event_id, admin_uid) VALUES (?, ?)
        `).bind(eventId, "admin-1").run();
        await database.prepare(`
          INSERT INTO admin_push_subscriptions (id, admin_uid, endpoint, p256dh, auth)
          VALUES (?, ?, ?, ?, ?)
        `).bind("subscription-delete", "admin-1", "https://fcm.googleapis.com/fcm/send/delete", "key", "auth").run();
        await database.prepare(`
          INSERT INTO admin_notification_push_deliveries
            (id, event_id, subscription_id, status, updated_at_ms)
          VALUES (?, ?, ?, 'sent', 1)
        `).bind("delivery-delete", eventId, "subscription-delete").run();
        assert.equal(await deleteAdminNotificationEvents(
          database,
          [eventId],
          { uid: "admin-1", role: "admin" },
        ), 1);
        assert.equal(await database.prepare(`
          SELECT COUNT(*) AS count FROM admin_notification_reads WHERE event_id = ?
        `).bind(eventId).all<{ count: number }>().then((result) => result.results[0].count), 0);
        assert.equal(await database.prepare(`
          SELECT COUNT(*) AS count FROM admin_notification_push_deliveries WHERE event_id = ?
        `).bind(eventId).all<{ count: number }>().then((result) => result.results[0].count), 0);
        assert.equal(await database.prepare(`
          SELECT COUNT(*) AS count FROM admin_audit_log
          WHERE action IN ('planner_items_deleted', 'admin_notifications_deleted')
        `).bind().all<{ count: number }>().then((result) => result.results[0].count), 2);
      } finally {
        database.close();
      }
    });
    const response = await ownerWorker.fetch(
      new Request("https://worker.local/v1/admin/notifications"),
      { DB: database },
    );
    assert.equal(response.status, 200);
    const body = await response.json() as { notifications: Array<{ read: boolean }> };
    assert.equal(body.notifications.length, 2);
    assert.ok(body.notifications.every((event) => !event.read));

    const supportWorker = createWorker(async () => {
      throw new Error("Customer authentication should not be used for admin notifications.");
    }, {
      authenticateAdmin: async () => ({
        uid: "support-1",
        email: "support@example.invalid",
        role: "support",
      }),
    });
    const denied = await supportWorker.fetch(
      new Request("https://worker.local/v1/admin/notifications"),
      { DB: database },
    );
    assert.equal(denied.status, 403);
  } finally {
    database.close();
  }
});
