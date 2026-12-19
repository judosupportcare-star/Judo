import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createWorker } from "../src/index.ts";
import {
  isFinanceDate,
  mutateAdminFinance,
  readAdminFinance,
  type AdminFinanceDatabase,
} from "../src/admin/finance.ts";

class FinanceSqliteDatabase implements AdminFinanceDatabase {
  private readonly sqlite = new DatabaseSync(":memory:");

  constructor() {
    const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
    for (const migration of [
      "0001_baseline.sql",
      "0002_customer_entitlements.sql",
      "0003_server_managed_payment_recovery.sql",
      "0004_audited_payment_order_resolution.sql",
      "0005_processed_payment_refunds.sql",
      "0008_admin_management.sql",
      "0009_finance_records.sql",
    ]) {
      this.sqlite.exec(readFileSync(join(root, "migrations", migration), "utf8"));
    }
  }

  prepare(query: string) {
    return {
      bind: (...values: (string | number | null)[]) => ({
        first: async <T>() => (this.sqlite.prepare(query).get(...values) as T | undefined) ?? null,
        all: async <T>() => ({ results: this.sqlite.prepare(query).all(...values) as T[] }),
        run: () => this.sqlite.prepare(query).run(...values),
        query,
        values,
      }),
    };
  }

  async batch(statements: Array<{
    query: string;
    values: (string | number | null)[];
  }>) {
    this.sqlite.exec("BEGIN IMMEDIATE");
    try {
      const results = statements.map(({ query, values }) => {
        const result = this.sqlite.prepare(query).run(...values);
        return { meta: { changes: Number(result.changes) } };
      });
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

function financeDatabase() {
  const queries: string[] = [];
  return {
    queries,
    prepare(sql: string) {
      return {
        bind() {
          return {
            async all<T>() {
              queries.push(sql);
              let result: object[] = [];
              if (/FROM payment_records/.test(sql) && /SUM\(amount_paise\)/.test(sql)) {
                if (/GROUP BY plan_id/.test(sql)) {
                  result = [{ plan_id: "monthly", sales_count: 1, gross_paise: 10_000 }];
                } else if (/GROUP BY date\(verified_at\)/.test(sql)) {
                  result = [{ date: "2026-01-03", sales_count: 1, gross_paise: 10_000 }];
                } else {
                  result = [{ gross_paise: 10_000, sales_count: 1 }];
                }
              } else if (/FROM payment_refunds/.test(sql) && /SUM\(amount_paise\)/.test(sql)) {
                result = [{ refunded_paise: 2_500 }];
              } else if (/FROM finance_expenses/.test(sql) && /SUM\(amount_paise\)/.test(sql)) {
                result = [{ total_paise: 2_000, count: 1 }];
              } else if (/FROM finance_investments/.test(sql) && /SUM\(amount_paise\)/.test(sql)) {
                if (/GROUP BY investor_name/.test(sql)) {
                  result = [{ investor_name: "Test investor", amount_paise: 5_000, count: 1 }];
                } else {
                  result = [{ total_paise: 5_000, count: 1 }];
                }
              }
              return { results: result as T[] };
            },
          };
        },
      };
    },
  };
}

test("Finance dates reject invalid calendar dates and accept leap days", () => {
  assert.equal(isFinanceDate("2024-02-29"), true);
  assert.equal(isFinanceDate("2025-02-29"), false);
  assert.equal(isFinanceDate("2026-13-01"), false);
});

test("Finance read uses captures and processed refunds without reading payment orders", async () => {
  const database = financeDatabase();
  const result = await readAdminFinance(database, new URL("https://judo.invalid/v1/admin/finance?from=2026-01-01&to=2026-01-31"));

  assert.ok(result);
  const summary = result.summary as Record<string, number>;
  assert.equal(summary.grossPaise, 10_000);
  assert.equal(summary.refundedPaise, 2_500);
  assert.equal(summary.netRevenuePaise, 7_500);
  assert.equal(summary.expenseTotalPaise, 2_000);
  assert.equal(summary.netProfitPaise, 5_500);
  assert.equal(summary.investmentTotalPaise, 5_000);
  assert.equal(database.queries.some((sql) => /FROM payment_orders/.test(sql)), false);
  assert.ok(database.queries.filter((sql) => /FROM payment_records/.test(sql))
    .every((sql) => /status = 'captured'/.test(sql)));
});

test("Finance migration, calculations, CRUD, and audit history work with SQLite", async () => {
  const database = new FinanceSqliteDatabase();
  try {
    database.prepare(`
      INSERT INTO payment_records
        (id, razorpay_payment_id, razorpay_order_id, uid, plan_id, amount_paise, currency, status, verified_at)
      VALUES ('capture-1', 'pay-capture-1', 'order-1', 'customer-1', 'monthly', 10000, 'INR', 'captured', '2026-01-03')
    `).bind().run();
    database.prepare(`
      INSERT INTO payment_records
        (id, razorpay_payment_id, razorpay_order_id, uid, plan_id, amount_paise, currency, status, verified_at)
      VALUES ('failed-1', 'pay-failed-1', 'order-2', 'customer-1', 'monthly', 5000, 'INR', 'failed', '2026-01-03')
    `).bind().run();
    database.prepare(`
      INSERT INTO payment_refunds
        (razorpay_refund_id, razorpay_payment_id, razorpay_order_id, uid, plan_id, amount_paise, currency, processed_at)
      VALUES ('rfnd-1', 'pay-capture-1', 'order-1', 'customer-1', 'monthly', 2500, 'INR', '2026-01-04')
    `).bind().run();

    const invalidExpense = await mutateAdminFinance(database, "expenses", "create", null, {
      name: "Hosting",
      category: "website_hosting",
      amountPaise: 0,
      occurredOn: "2026-01-04",
      description: "",
      attachmentReference: null,
    }, { uid: "owner-1", role: "owner" });
    assert.equal(invalidExpense.ok, false);

    const createdExpense = await mutateAdminFinance(database, "expenses", "create", null, {
      name: "Hosting",
      category: "website_hosting",
      amountPaise: 2000,
      occurredOn: "2026-01-04",
      description: "Monthly hosting",
      attachmentReference: null,
    }, { uid: "owner-1", role: "owner" });
    assert.equal(createdExpense.ok, true);
    const expenseId = createdExpense.id!;
    const createdInvestment = await mutateAdminFinance(database, "investments", "create", null, {
      name: "Seed capital",
      investorName: "Investor A",
      amountPaise: 50000,
      investedOn: "2026-01-04",
      description: "",
      investmentType: "equity",
      attachmentReference: null,
    }, { uid: "owner-1", role: "owner" });
    assert.equal(createdInvestment.ok, true);

    const summary = await readAdminFinance(database, new URL("https://judo.invalid/v1/admin/finance?from=2026-01-01&to=2026-01-31"));
    assert.ok(summary);
    assert.equal((summary.summary as Record<string, number>).grossPaise, 10000);
    assert.equal((summary.summary as Record<string, number>).refundedPaise, 2500);
    assert.equal((summary.summary as Record<string, number>).netProfitPaise, 5500);
    assert.equal((summary.summary as Record<string, number>).investmentTotalPaise, 50000);

    const updateResult = await mutateAdminFinance(database, "expenses", "update", expenseId, {
      name: "Hosting",
      category: "website_hosting",
      amountPaise: 3000,
      occurredOn: "2026-01-04",
      description: "Updated hosting",
      attachmentReference: null,
    }, { uid: "admin-1", role: "admin" });
    assert.equal(updateResult.ok, true);
    const deleteResult = await mutateAdminFinance(database, "expenses", "delete", expenseId, null, {
      uid: "owner-1",
      role: "owner",
    });
    assert.equal(deleteResult.ok, true);

    const auditRows = await database.prepare(`
      SELECT action, operator_uid, metadata_json FROM admin_audit_log
      WHERE action LIKE 'finance_%' ORDER BY created_at, rowid
    `).bind().all<{ action: string; operator_uid: string; metadata_json: string }>();
    assert.deepEqual(auditRows.results.map((row) => row.action), [
      "finance_expenses_created",
      "finance_investments_created",
      "finance_expenses_updated",
      "finance_expenses_deleted",
    ]);
    assert.equal(auditRows.results[2].operator_uid, "admin-1");
    assert.equal(JSON.parse(auditRows.results[2].metadata_json).before.amount_paise, 2000);
    assert.equal(JSON.parse(auditRows.results[2].metadata_json).after.amountPaise, 3000);
    assert.equal(JSON.parse(auditRows.results[3].metadata_json).before.amount_paise, 3000);
  } finally {
    database.close();
  }
});

test("Finance endpoints deny support and allow owner access", async () => {
  const db = financeDatabase();
  const customerAuth = async () => {
    throw new Error("Customer authentication should not be used by admin Finance.");
  };
  const supportWorker = createWorker(customerAuth, {
    authenticateAdmin: async () => ({ uid: "support-uid", email: "support@example.invalid", role: "support" }),
  });
  const ownerWorker = createWorker(customerAuth, {
    authenticateAdmin: async () => ({ uid: "owner-uid", email: "owner@example.invalid", role: "owner" }),
  });
  const request = new Request("https://judo.invalid/v1/admin/finance?from=2026-01-01&to=2026-01-31");

  const denied = await supportWorker.fetch(request, { DB: db });
  assert.equal(denied.status, 403);
  const allowed = await ownerWorker.fetch(request, { DB: db });
  assert.equal(allowed.status, 200);
});
