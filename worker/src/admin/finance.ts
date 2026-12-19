const financeCategories = new Set([
  "website_hosting",
  "domain_charges",
  "firebase_costs",
  "cloudflare_costs",
  "payment_gateway_fees",
  "marketing_advertising",
  "design_development",
  "product_manufacturing",
  "packaging",
  "delivery",
  "other",
]);

interface FinanceQuery {
  bind(...values: (number | string | null)[]): FinanceQuery;
  all<T>(): Promise<{ results: T[] }>;
  first?<T>(): Promise<T | null>;
}

export interface AdminFinanceDatabase {
  prepare(query: string): FinanceQuery;
  batch?(statements: FinanceQuery[]): Promise<Array<{ meta?: { changes?: number } }>>;
}

export interface FinanceOperator {
  uid: string;
  role: "owner" | "admin";
}

export type FinanceEntity = "expenses" | "investments";
export type FinanceMutation = "create" | "update" | "delete";

interface ExpenseInput {
  name: string;
  category: string;
  amountPaise: number;
  occurredOn: string;
  description: string;
  attachmentReference: string | null;
}

interface InvestmentInput {
  name: string;
  investorName: string;
  amountPaise: number;
  investedOn: string;
  description: string;
  investmentType: string;
  attachmentReference: string | null;
}

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const idPattern = /^[0-9a-f-]{36}$/i;

export function isFinanceDate(value: string): boolean {
  if (!datePattern.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function readRange(url: URL): { from: string; to: string } | null {
  const from = url.searchParams.get("from") ?? "";
  const to = url.searchParams.get("to") ?? "";
  if (!isFinanceDate(from) || !isFinanceDate(to) || from > to) return null;
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  return days <= 3_660 ? { from, to } : null;
}

function boundedText(value: unknown, maximum: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= maximum;
}

function optionalText(value: unknown, maximum: number): value is string | null {
  return value === null || value === undefined || (typeof value === "string" && value.trim().length <= maximum);
}

function isAmount(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) > 0 && Number(value) <= 100_000_000_000;
}

function validateInput(entity: FinanceEntity, body: unknown): ExpenseInput | InvestmentInput | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const input = body as Record<string, unknown>;
  const amountPaise = input.amountPaise;
  const description = typeof input.description === "string" ? input.description.trim() : "";
  const attachmentReference = typeof input.attachmentReference === "string"
    ? input.attachmentReference.trim()
    : null;
  if (!isAmount(amountPaise) || description.length > 2000 || !optionalText(attachmentReference, 1000)) return null;

  if (entity === "expenses") {
    const name = input.name;
    const category = input.category;
    const occurredOn = input.occurredOn;
    if (!boundedText(name, 120)
      || typeof category !== "string"
      || !financeCategories.has(category)
      || typeof occurredOn !== "string"
      || !isFinanceDate(occurredOn)) return null;
    return {
      name: name.trim(),
      category,
      amountPaise,
      occurredOn,
      description,
      attachmentReference: attachmentReference?.trim() || null,
    };
  }

  const name = input.name;
  const investorName = input.investorName;
  const investedOn = input.investedOn;
  const investmentType = input.investmentType;
  if (!boundedText(name, 120)
    || !boundedText(investorName, 120)
    || typeof investedOn !== "string"
    || !isFinanceDate(investedOn)
    || !boundedText(investmentType, 80)) return null;
  return {
    name: name.trim(),
    investorName: investorName.trim(),
    amountPaise,
    investedOn,
    description,
    investmentType: investmentType.trim(),
    attachmentReference: attachmentReference?.trim() || null,
  };
}

export async function readAdminFinance(
  database: AdminFinanceDatabase,
  url: URL,
): Promise<Record<string, unknown> | null> {
  const range = readRange(url);
  if (!range) return null;
  const category = url.searchParams.get("category") ?? "";
  const search = (url.searchParams.get("search") ?? "").trim().slice(0, 120);
  const offsetText = url.searchParams.get("offset") ?? "0";
  const offset = /^\d{1,6}$/.test(offsetText) ? Number(offsetText) : -1;
  if (category && !financeCategories.has(category)) return null;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 500_000) return null;
  const expenseFilters = ["occurred_on >= ?", "occurred_on <= ?"];
  const expenseValues: (number | string)[] = [range.from, range.to];
  if (category) {
    expenseFilters.push("category = ?");
    expenseValues.push(category);
  }
  if (search) {
    expenseFilters.push("(name LIKE ? OR description LIKE ?)");
    expenseValues.push(`%${search}%`, `%${search}%`);
  }

  const [revenue, refunds, revenueByPlan, revenueByDate, trendByDate, expenses, expenseRows, investments, investmentRows, investmentByInvestor, investmentByDate] = await Promise.all([
    database.prepare(`
      SELECT COALESCE(SUM(amount_paise), 0) AS gross_paise, COUNT(*) AS sales_count
      FROM payment_records
      WHERE status = 'captured' AND date(verified_at) >= ? AND date(verified_at) <= ?
    `).bind(range.from, range.to).all<{ gross_paise: number; sales_count: number }>(),
    database.prepare(`
      SELECT COALESCE(SUM(amount_paise), 0) AS refunded_paise
      FROM payment_refunds
      WHERE date(processed_at) >= ? AND date(processed_at) <= ?
    `).bind(range.from, range.to).all<{ refunded_paise: number }>(),
    database.prepare(`
      SELECT plan_id, COUNT(*) AS sales_count, COALESCE(SUM(amount_paise), 0) AS gross_paise
      FROM payment_records
      WHERE status = 'captured' AND date(verified_at) >= ? AND date(verified_at) <= ?
      GROUP BY plan_id ORDER BY gross_paise DESC
    `).bind(range.from, range.to).all<{ plan_id: string; sales_count: number; gross_paise: number }>(),
    database.prepare(`
      SELECT date(verified_at) AS date, COUNT(*) AS sales_count,
             COALESCE(SUM(amount_paise), 0) AS gross_paise
      FROM payment_records
      WHERE status = 'captured' AND date(verified_at) >= ? AND date(verified_at) <= ?
      GROUP BY date(verified_at) ORDER BY date(verified_at)
    `).bind(range.from, range.to).all<{ date: string; sales_count: number; gross_paise: number }>(),
    database.prepare(`
      SELECT date, SUM(gross_paise) AS gross_paise,
             SUM(refunded_paise) AS refunded_paise, SUM(expense_paise) AS expense_paise
      FROM (
        SELECT date(verified_at) AS date, SUM(amount_paise) AS gross_paise,
               0 AS refunded_paise, 0 AS expense_paise
        FROM payment_records
        WHERE status = 'captured' AND date(verified_at) >= ? AND date(verified_at) <= ?
        GROUP BY date(verified_at)
        UNION ALL
        SELECT date(processed_at) AS date, 0 AS gross_paise,
               SUM(amount_paise) AS refunded_paise, 0 AS expense_paise
        FROM payment_refunds
        WHERE date(processed_at) >= ? AND date(processed_at) <= ?
        GROUP BY date(processed_at)
        UNION ALL
        SELECT occurred_on AS date, 0 AS gross_paise, 0 AS refunded_paise,
               SUM(amount_paise) AS expense_paise
        FROM finance_expenses
        WHERE occurred_on >= ? AND occurred_on <= ?
        GROUP BY occurred_on
      )
      GROUP BY date ORDER BY date
    `).bind(range.from, range.to, range.from, range.to, range.from, range.to)
      .all<{ date: string; gross_paise: number; refunded_paise: number; expense_paise: number }>(),
    database.prepare(`
      SELECT COALESCE(SUM(amount_paise), 0) AS total_paise, COUNT(*) AS count
      FROM finance_expenses WHERE occurred_on >= ? AND occurred_on <= ?
    `).bind(range.from, range.to).all<{ total_paise: number; count: number }>(),
    database.prepare(`
      SELECT id, name, category, amount_paise, occurred_on, description,
             attachment_reference, added_by, created_at, updated_at
      FROM finance_expenses WHERE ${expenseFilters.join(" AND ")}
      ORDER BY occurred_on DESC, created_at DESC LIMIT 500 OFFSET ?
    `).bind(...expenseValues, offset).all(),
    database.prepare(`
      SELECT COALESCE(SUM(amount_paise), 0) AS total_paise, COUNT(*) AS count
      FROM finance_investments WHERE invested_on >= ? AND invested_on <= ?
    `).bind(range.from, range.to).all<{ total_paise: number; count: number }>(),
    database.prepare(`
      SELECT id, name, investor_name, amount_paise, invested_on, description,
             investment_type, attachment_reference, added_by, created_at, updated_at
      FROM finance_investments WHERE invested_on >= ? AND invested_on <= ?
      ORDER BY invested_on DESC, created_at DESC LIMIT 500 OFFSET ?
    `).bind(range.from, range.to, offset).all(),
    database.prepare(`
      SELECT investor_name, SUM(amount_paise) AS amount_paise, COUNT(*) AS count
      FROM finance_investments WHERE invested_on >= ? AND invested_on <= ?
      GROUP BY investor_name ORDER BY amount_paise DESC
    `).bind(range.from, range.to).all<{ investor_name: string; amount_paise: number; count: number }>(),
    database.prepare(`
      SELECT invested_on AS date, SUM(amount_paise) AS amount_paise, COUNT(*) AS count
      FROM finance_investments WHERE invested_on >= ? AND invested_on <= ?
      GROUP BY invested_on ORDER BY invested_on
    `).bind(range.from, range.to).all<{ date: string; amount_paise: number; count: number }>(),
  ]);
  const grossPaise = Number(revenue.results[0]?.gross_paise ?? 0);
  const refundedPaise = Number(refunds.results[0]?.refunded_paise ?? 0);
  const expenseTotalPaise = Number(expenses.results[0]?.total_paise ?? 0);
  const investmentTotalPaise = Number(investments.results[0]?.total_paise ?? 0);
  const netRevenuePaise = grossPaise - refundedPaise;

  return {
    range,
    summary: {
      grossPaise,
      refundedPaise,
      netRevenuePaise,
      expenseTotalPaise,
      netProfitPaise: netRevenuePaise - expenseTotalPaise,
      investmentTotalPaise,
      salesCount: Number(revenue.results[0]?.sales_count ?? 0),
      expenseCount: Number(expenses.results[0]?.count ?? 0),
      investmentCount: Number(investments.results[0]?.count ?? 0),
      collectedPaise: grossPaise,
    },
    revenueByPlan: revenueByPlan.results,
    revenueByDate: revenueByDate.results,
    trendByDate: trendByDate.results,
    expenses: expenseRows.results,
    expensesHaveMore: expenseRows.results.length === 500,
    investments: investmentRows.results,
    investmentsHaveMore: investmentRows.results.length === 500,
    investmentByInvestor: investmentByInvestor.results,
    investmentByDate: investmentByDate.results,
    settlements: {
      available: false,
      reason: "Razorpay settlement API integration is not configured. Successful payments are not reported as bank-settled.",
    },
  };
}

export async function mutateAdminFinance(
  database: AdminFinanceDatabase,
  entity: FinanceEntity,
  mutation: FinanceMutation,
  id: string | null,
  body: unknown,
  operator: FinanceOperator,
): Promise<{ ok: boolean; id?: string; error?: string }> {
  if (!database.batch) {
    return { ok: false, error: "Atomic finance updates are unavailable." };
  }
  if (mutation !== "create" && (!id || !idPattern.test(id))) {
    return { ok: false, error: "Invalid finance record ID." };
  }
  const table = entity === "expenses" ? "finance_expenses" : "finance_investments";
  let previousRecord: Record<string, unknown> | null = null;
  if (mutation !== "create") {
    const existingStatement = database.prepare(`SELECT * FROM ${table} WHERE id = ?`).bind(id);
    if (!existingStatement.first) {
      return { ok: false, error: "Atomic finance updates are unavailable." };
    }
    previousRecord = await existingStatement.first<Record<string, unknown>>();
    if (!previousRecord) return { ok: false, error: "Finance record not found." };
  }
  if (mutation === "delete") {
    const recordId = id!;
    await database.batch([
      database.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(recordId),
      database.prepare(`
        INSERT INTO admin_audit_log
          (id, action, uid, operator_uid, operator_role, reason, metadata_json, created_at)
        VALUES (?, ?, NULL, ?, ?, '', ?, datetime('now'))
      `).bind(crypto.randomUUID(), `finance_${entity}_deleted`, operator.uid, operator.role,
        JSON.stringify({ recordId, before: previousRecord })),
    ]);
    return { ok: true, id: recordId };
  }

  const record = validateInput(entity, body);
  if (!record) return { ok: false, error: "Finance record contains invalid fields or amount." };
  const recordId = mutation === "create" ? crypto.randomUUID() : id!;
  const auditId = crypto.randomUUID();
  const fields = entity === "expenses"
    ? (record as ExpenseInput)
    : (record as InvestmentInput);

  const statements = entity === "expenses"
    ? [
      mutation === "create"
        ? database.prepare(`
            INSERT INTO finance_expenses
              (id, name, category, amount_paise, occurred_on, description, attachment_reference,
               added_by, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
          `).bind(recordId, (fields as ExpenseInput).name, (fields as ExpenseInput).category,
          (fields as ExpenseInput).amountPaise, (fields as ExpenseInput).occurredOn,
          (fields as ExpenseInput).description, (fields as ExpenseInput).attachmentReference, operator.uid)
        : database.prepare(`
            UPDATE finance_expenses SET name = ?, category = ?, amount_paise = ?, occurred_on = ?,
              description = ?, attachment_reference = ?, updated_at = datetime('now')
            WHERE id = ?
          `).bind((fields as ExpenseInput).name, (fields as ExpenseInput).category,
          (fields as ExpenseInput).amountPaise, (fields as ExpenseInput).occurredOn,
          (fields as ExpenseInput).description, (fields as ExpenseInput).attachmentReference, recordId),
      database.prepare(`
        INSERT INTO admin_audit_log
          (id, action, uid, operator_uid, operator_role, reason, metadata_json, created_at)
        VALUES (?, ?, NULL, ?, ?, '', ?, datetime('now'))
      `).bind(auditId, `finance_expenses_${mutation}d`, operator.uid, operator.role,
        JSON.stringify({
          recordId,
          before: previousRecord,
          after: fields,
        })),
    ]
    : [
      mutation === "create"
        ? database.prepare(`
            INSERT INTO finance_investments
              (id, name, investor_name, amount_paise, invested_on, description, investment_type,
               attachment_reference, added_by, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
          `).bind(recordId, (fields as InvestmentInput).name, (fields as InvestmentInput).investorName,
          (fields as InvestmentInput).amountPaise, (fields as InvestmentInput).investedOn,
          (fields as InvestmentInput).description, (fields as InvestmentInput).investmentType,
          (fields as InvestmentInput).attachmentReference, operator.uid)
        : database.prepare(`
            UPDATE finance_investments SET name = ?, investor_name = ?, amount_paise = ?, invested_on = ?,
              description = ?, investment_type = ?, attachment_reference = ?, updated_at = datetime('now')
            WHERE id = ?
          `).bind((fields as InvestmentInput).name, (fields as InvestmentInput).investorName,
          (fields as InvestmentInput).amountPaise, (fields as InvestmentInput).investedOn,
          (fields as InvestmentInput).description, (fields as InvestmentInput).investmentType,
          (fields as InvestmentInput).attachmentReference, recordId),
      database.prepare(`
        INSERT INTO admin_audit_log
          (id, action, uid, operator_uid, operator_role, reason, metadata_json, created_at)
        VALUES (?, ?, NULL, ?, ?, '', ?, datetime('now'))
      `).bind(auditId, `finance_investments_${mutation}d`, operator.uid, operator.role,
        JSON.stringify({
          recordId,
          before: previousRecord,
          after: fields,
        })),
    ];

  await database.batch(statements);
  return { ok: true, id: recordId };
}
