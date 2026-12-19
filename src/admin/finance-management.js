import { getIdToken } from "firebase/auth";
import { getCustomerIdentityEndpoint } from "../components/customer-auth.js";

const categories = [
  ["website_hosting", "Website hosting"],
  ["domain_charges", "Domain charges"],
  ["firebase_costs", "Firebase costs"],
  ["cloudflare_costs", "Cloudflare costs"],
  ["payment_gateway_fees", "Payment gateway fees"],
  ["marketing_advertising", "Marketing and advertising"],
  ["design_development", "Design and development"],
  ["product_manufacturing", "Product manufacturing"],
  ["packaging", "Packaging"],
  ["delivery", "Delivery"],
  ["other", "Other expenses"],
];

const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
});
const dateLabel = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" });

function localDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function formatMoney(paise) {
  return currency.format(Number(paise || 0) / 100);
}

function safeDate(value) {
  if (typeof value !== "string") return "—";
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isFinite(date.getTime()) ? dateLabel.format(date) : "—";
}

function escapeCsv(value) {
  const text = String(value ?? "");
  const safeText = typeof value === "number" || !/^\s*[=+\-@]/.test(text) ? text : `'${text}`;
  return `"${safeText.replaceAll('"', '""')}"`;
}

function toCsv(rows, columns) {
  return [
    columns.map(([, label]) => escapeCsv(label)).join(","),
    ...rows.map((row) => columns.map(([key]) => escapeCsv(row[key])).join(",")),
  ].join("\r\n");
}

function downloadCsv(filename, content) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 0);
}

export function initializeFinanceManagement(root, { user, role }) {
  root.innerHTML = `
    <div class="dashboard-content finance-management">
      <header class="dashboard-heading">
        <div>
          <p class="dashboard-eyebrow">JUDO FINANCIAL RECORDS</p>
          <h1>Finance</h1>
          <p class="dashboard-subtitle">Revenue uses verified captured payments less processed refunds. Expenses and investments are tracked separately.</p>
        </div>
        <div class="finance-range-controls">
          <label class="payments-filter-field"><span>Date range</span>
            <select data-finance-range>
              <option value="today">Today</option>
              <option value="week">This Week</option>
              <option value="month" selected>This Month</option>
              <option value="year">This Year</option>
              <option value="custom">Custom date range</option>
            </select>
          </label>
          <div class="finance-custom-range" data-finance-custom-range hidden>
            <label class="payments-filter-field"><span>From</span><input type="date" data-finance-from></label>
            <label class="payments-filter-field"><span>To</span><input type="date" data-finance-to></label>
          </div>
          <button type="button" class="dashboard-refresh" data-finance-refresh>Refresh</button>
        </div>
      </header>
      <p class="payments-status" data-finance-status role="status" aria-live="polite"></p>
      <section class="dashboard-loading" data-finance-loading><span class="dashboard-spinner" aria-hidden="true"></span><p>Loading verified financial records…</p></section>
      <section class="dashboard-error" data-finance-error hidden><h2>Finance data unavailable</h2><p data-finance-error-message></p><button class="dashboard-refresh" type="button" data-finance-retry>Try again</button></section>
      <div data-finance-data hidden>
        <section class="dashboard-metrics finance-metrics" aria-label="Financial overview" data-finance-metrics></section>
        <p class="finance-cash-note">Accounting view: payment capture is not proof of bank settlement. Settlement status, gateway fees, and taxes are not available from the configured integration.</p>

        <section class="dashboard-card finance-section">
          <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">VERIFIED CAPTURES, REFUNDS &amp; EXPENSES</p><h2>Revenue and profit trend</h2></div>
            <label class="finance-interval">Group by <select data-finance-interval><option value="day">Day</option><option value="week">Week</option><option value="month">Month</option><option value="year">Year</option></select></label>
          </div>
          <div class="finance-chart" data-finance-chart aria-label="Revenue, expenses and profit by date"></div>
          <p class="finance-chart-legend"><span>Revenue</span><span>Expenses</span><span>Profit</span></p>
          <div class="dashboard-table-wrap"><table class="dashboard-table"><thead><tr><th>Plan</th><th>Verified sales</th><th>Gross revenue</th></tr></thead><tbody data-finance-plan-rows></tbody></table></div>
        </section>

        <section class="dashboard-card finance-section">
          <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">ACCOUNTING VIEW</p><h2>Profit &amp; Loss</h2></div></div>
          <div class="finance-pnl" data-finance-pnl></div>
          <p class="finance-cash-note">Net profit is calculated as gross captured sales − processed refunds − recorded expenses. Payment gateway fees count only when recorded as an expense. It is not a cash-balance or tax report.</p>
        </section>

        <section class="dashboard-card finance-section">
          <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">OPERATING COSTS</p><h2>Expenses</h2></div><span class="dashboard-data-note" data-finance-expense-count></span></div>
          <form class="finance-record-form" data-expense-form>
            <input name="id" type="hidden">
            <label class="payments-filter-field"><span>Expense name</span><input name="name" maxlength="120" required></label>
            <label class="payments-filter-field"><span>Category</span><select name="category" required>${categories.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select></label>
            <label class="payments-filter-field"><span>Amount (INR)</span><input name="amount" type="number" min="0.01" step="0.01" required></label>
            <label class="payments-filter-field"><span>Date</span><input name="date" type="date" required></label>
            <label class="payments-filter-field finance-wide-field"><span>Description</span><textarea name="description" maxlength="2000" rows="2"></textarea></label>
            <label class="payments-filter-field finance-wide-field"><span>Receipt/invoice reference</span><input name="attachment" maxlength="1000" placeholder="Optional reference; file upload is not configured"></label>
            <div class="finance-form-actions"><button class="dashboard-refresh" type="submit" data-expense-save>Save expense</button><button class="policy-secondary-button" type="button" data-expense-cancel hidden>Cancel edit</button></div>
          </form>
          <div class="finance-list-filters">
            <label class="payments-filter-field"><span>Search expenses</span><input type="search" data-expense-search placeholder="Name or description"></label>
            <label class="payments-filter-field"><span>Category filter</span><select data-expense-category><option value="">All categories</option>${categories.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select></label>
          </div>
          <div class="dashboard-table-wrap"><table class="dashboard-table"><thead><tr><th>Expense</th><th>Category</th><th>Amount</th><th>Date</th><th>Added by</th><th>Attachment</th><th>Actions</th></tr></thead><tbody data-expense-rows></tbody></table></div>
          <p class="dashboard-empty" data-expense-empty hidden>No expenses in this date range.</p>
        </section>

        <section class="dashboard-card finance-section">
          <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">CAPITAL — NOT REVENUE</p><h2>Investments</h2></div><span class="dashboard-data-note" data-finance-investment-count></span></div>
          <form class="finance-record-form" data-investment-form>
            <input name="id" type="hidden">
            <label class="payments-filter-field"><span>Investment name</span><input name="name" maxlength="120" required></label>
            <label class="payments-filter-field"><span>Investor</span><input name="investor" maxlength="120" required></label>
            <label class="payments-filter-field"><span>Amount (INR)</span><input name="amount" type="number" min="0.01" step="0.01" required></label>
            <label class="payments-filter-field"><span>Investment date</span><input name="date" type="date" required></label>
            <label class="payments-filter-field"><span>Investment type</span><input name="type" maxlength="80" required placeholder="Equity, loan, grant…"></label>
            <label class="payments-filter-field"><span>Supporting document reference</span><input name="attachment" maxlength="1000" placeholder="Optional reference; file upload is not configured"></label>
            <label class="payments-filter-field finance-wide-field"><span>Description</span><textarea name="description" maxlength="2000" rows="2"></textarea></label>
            <div class="finance-form-actions"><button class="dashboard-refresh" type="submit" data-investment-save>Save investment</button><button class="policy-secondary-button" type="button" data-investment-cancel hidden>Cancel edit</button></div>
          </form>
          <div class="dashboard-table-wrap"><table class="dashboard-table"><thead><tr><th>Investment</th><th>Investor</th><th>Type</th><th>Amount</th><th>Date</th><th>Added by</th><th>Actions</th></tr></thead><tbody data-investment-rows></tbody></table></div>
          <p class="dashboard-empty" data-investment-empty hidden>No investments in this date range.</p>
          <h3 class="finance-subheading">Investment by date</h3>
          <div class="finance-chart" data-investment-chart aria-label="Investment by date"></div>
          <div class="dashboard-table-wrap"><table class="dashboard-table"><thead><tr><th>Investor</th><th>Investment total</th><th>Records</th></tr></thead><tbody data-investor-rows></tbody></table></div>
        </section>

        <section class="dashboard-card finance-section">
          <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">PAYMENT PROVIDER DATA</p><h2>Settlements</h2></div></div>
          <p class="finance-integration-blocker">Settlement reconciliation is unavailable: this Worker has no Razorpay settlement API integration. Captured payments are not assumed to be settled. No settlement IDs, fees, taxes, or bank amounts are fabricated.</p>
          <p>Total captured in the selected range: <strong data-finance-collected></strong>. Settlement amount: <strong>Not available</strong>.</p>
        </section>

        <section class="dashboard-card finance-section">
          <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">REPORTS</p><h2>Export financial records</h2></div>
            <select data-finance-export-type aria-label="Report to export"><option value="revenue">Revenue</option><option value="expenses">Expenses</option><option value="investments">Investments</option><option value="pnl">Profit &amp; Loss</option></select>
            <button type="button" class="dashboard-refresh" data-finance-export>Export CSV</button>
          </div>
          <p class="dashboard-data-note">CSV export is available for the selected date range. XLSX export is not configured in this project.</p>
        </section>
      </div>
    </div>
  `;

  const status = root.querySelector("[data-finance-status]");
  const loading = root.querySelector("[data-finance-loading]");
  const errorPanel = root.querySelector("[data-finance-error]");
  const dataPanel = root.querySelector("[data-finance-data]");
  const errorMessage = root.querySelector("[data-finance-error-message]");
  const fromInput = root.querySelector("[data-finance-from]");
  const toInput = root.querySelector("[data-finance-to]");
  const rangeSelect = root.querySelector("[data-finance-range]");
  const customRange = root.querySelector("[data-finance-custom-range]");
  let financeData = null;

  function getEndpoint(path = "/v1/admin/finance") {
    const identityEndpoint = getCustomerIdentityEndpoint();
    return `${identityEndpoint.slice(0, -"/v1/customer/identity".length)}${path}`;
  }

  async function request(url, method = "GET", payload) {
    if (!user || (role !== "owner" && role !== "admin")) {
      throw new Error("Finance is restricted to owner and authorized admin accounts.");
    }
    const token = await getIdToken(user, true);
    const response = await fetch(url, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(payload ? { "content-type": "application/json" } : {}) },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Finance request failed.");
    return result;
  }

  function selectedRange() {
    const today = new Date();
    let from = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    let to = new Date(from);
    if (rangeSelect.value === "week") {
      const offset = (from.getDay() + 6) % 7;
      from.setDate(from.getDate() - offset);
    } else if (rangeSelect.value === "month") {
      from = new Date(today.getFullYear(), today.getMonth(), 1);
    } else if (rangeSelect.value === "year") {
      from = new Date(today.getFullYear(), 0, 1);
    } else if (rangeSelect.value === "custom") {
      return { from: fromInput.value, to: toInput.value };
    }
    return { from: localDate(from), to: localDate(to) };
  }

  function makeMetric(container, title, amount, detail, isUnavailable = false) {
    const article = document.createElement("article");
    article.className = "dashboard-metric";
    const label = document.createElement("p");
    label.className = "dashboard-metric-label";
    label.textContent = title;
    const value = document.createElement("p");
    value.className = "dashboard-metric-value";
    value.textContent = isUnavailable ? "Not integrated" : formatMoney(amount);
    const note = document.createElement("p");
    note.className = "finance-metric-note";
    note.textContent = detail;
    article.append(label, value, note);
    container.append(article);
  }

  function renderChart(points) {
    const chart = root.querySelector("[data-finance-chart]");
    chart.replaceChildren();
    const interval = root.querySelector("[data-finance-interval]").value;
    const buckets = new Map();
    for (const point of points) {
      const date = new Date(`${point.date}T00:00:00Z`);
      let key = point.date;
      if (interval === "week") {
        const day = date.getUTCDay() || 7;
        date.setUTCDate(date.getUTCDate() - day + 1);
        key = date.toISOString().slice(0, 10);
      } else if (interval === "month") {
        key = point.date.slice(0, 7);
      } else if (interval === "year") {
        key = point.date.slice(0, 4);
      }
      const current = buckets.get(key) || { revenue: 0, refunds: 0, expenses: 0 };
      current.revenue += Number(point.gross_paise || 0);
      current.refunds += Number(point.refunded_paise || 0);
      current.expenses += Number(point.expense_paise || 0);
      buckets.set(key, current);
    }
    const values = [...buckets.entries()];
    const maximum = Math.max(1, ...values.flatMap(([, value]) => [
      Math.abs(value.revenue - value.refunds),
      Math.abs(value.expenses),
      Math.abs(value.revenue - value.refunds - value.expenses),
    ]));
    if (!values.length) {
      const empty = document.createElement("p");
      empty.className = "dashboard-empty";
      empty.textContent = "No financial activity in this date range.";
      chart.append(empty);
      return;
    }
    for (const [label, value] of values) {
      const item = document.createElement("div");
      item.className = "finance-chart-item";
      const bars = document.createElement("div");
      bars.className = "finance-chart-bars";
      const netRevenue = value.revenue - value.refunds;
      const profit = netRevenue - value.expenses;
      [
        ["revenue", netRevenue, "Net revenue"],
        ["expenses", value.expenses, "Expenses"],
        ["profit", profit, "Profit"],
      ].forEach(([kind, amount, description]) => {
        const bar = document.createElement("div");
        bar.className = `finance-chart-bar finance-chart-bar--${kind}`;
        bar.style.height = `${Math.max(3, Math.abs(amount) / maximum * 100)}%`;
        bar.title = `${label}: ${description} ${formatMoney(amount)}`;
        bars.append(bar);
      });
      const caption = document.createElement("span");
      caption.textContent = label;
      const amount = document.createElement("small");
      amount.textContent = formatMoney(profit);
      item.append(bars, caption, amount);
      chart.append(item);
    }
  }

  function renderInvestmentChart(points) {
    const chart = root.querySelector("[data-investment-chart]");
    chart.replaceChildren();
    const interval = root.querySelector("[data-finance-interval]").value;
    const buckets = new Map();
    for (const point of points) {
      const date = new Date(`${point.date}T00:00:00Z`);
      let key = point.date;
      if (interval === "week") {
        const day = date.getUTCDay() || 7;
        date.setUTCDate(date.getUTCDate() - day + 1);
        key = date.toISOString().slice(0, 10);
      } else if (interval === "month") {
        key = point.date.slice(0, 7);
      } else if (interval === "year") {
        key = point.date.slice(0, 4);
      }
      buckets.set(key, (buckets.get(key) || 0) + Number(point.amount_paise || 0));
    }
    const values = [...buckets.entries()];
    const maximum = Math.max(1, ...values.map(([, amount]) => amount));
    if (!values.length) {
      const empty = document.createElement("p");
      empty.className = "dashboard-empty";
      empty.textContent = "No recorded investments in this date range.";
      chart.append(empty);
      return;
    }
    for (const [label, amount] of values) {
      const item = document.createElement("div");
      item.className = "finance-chart-item";
      const bar = document.createElement("div");
      bar.className = "finance-chart-bar finance-chart-bar--profit";
      bar.style.height = `${Math.max(3, amount / maximum * 100)}%`;
      bar.title = `${label}: ${formatMoney(amount)} invested`;
      const caption = document.createElement("span");
      caption.textContent = label;
      const value = document.createElement("small");
      value.textContent = formatMoney(amount);
      item.append(bar, caption, value);
      chart.append(item);
    }
  }

  function appendRows(body, rows, columns, actions) {
    body.replaceChildren();
    for (const rowData of rows) {
      const row = document.createElement("tr");
      for (const [key, formatter] of columns) {
        const cell = document.createElement("td");
        cell.textContent = formatter ? formatter(rowData[key], rowData) : String(rowData[key] ?? "—");
        row.append(cell);
      }
      if (actions) {
        const cell = document.createElement("td");
        for (const action of actions) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = action.danger ? "policy-danger-button" : "policy-secondary-button";
          button.textContent = action.label;
          button.addEventListener("click", () => action.run(rowData));
          cell.append(button, document.createTextNode(" "));
        }
        row.append(cell);
      }
      body.append(row);
    }
  }

  function categoryLabel(key) {
    return categories.find(([value]) => value === key)?.[1] || key;
  }

  function render(data) {
    financeData = data;
    const metrics = root.querySelector("[data-finance-metrics]");
    metrics.replaceChildren();
    makeMetric(metrics, "Total Revenue", data.summary.grossPaise, `${data.summary.salesCount} verified captured payment${data.summary.salesCount === 1 ? "" : "s"}`);
    makeMetric(metrics, "Net Revenue", data.summary.netRevenuePaise, `Gross revenue less ${formatMoney(data.summary.refundedPaise)} processed refunds`);
    makeMetric(metrics, "Total Expenses", data.summary.expenseTotalPaise, `${data.summary.expenseCount} recorded expense${data.summary.expenseCount === 1 ? "" : "s"}`);
    makeMetric(metrics, "Net Profit", data.summary.netProfitPaise, "Net revenue less recorded expenses");
    makeMetric(metrics, "Total Investments", data.summary.investmentTotalPaise, `${data.summary.investmentCount} capital record${data.summary.investmentCount === 1 ? "" : "s"}; excluded from revenue`);
    makeMetric(metrics, "Pending Settlements", 0, data.settlements.reason, true);

    const planRows = root.querySelector("[data-finance-plan-rows]");
    planRows.replaceChildren();
    for (const plan of data.revenueByPlan) {
      const row = document.createElement("tr");
      [plan.plan_id, String(plan.sales_count), formatMoney(plan.gross_paise)].forEach((value) => {
        const cell = document.createElement("td");
        cell.textContent = value;
        row.append(cell);
      });
      planRows.append(row);
    }
    renderChart(data.trendByDate);

    const pnl = root.querySelector("[data-finance-pnl]");
    pnl.replaceChildren();
    [
      ["Gross Sales", data.summary.grossPaise],
      ["Less: Processed Refunds", -data.summary.refundedPaise],
      ["Net Revenue", data.summary.netRevenuePaise],
      ["Less: Recorded Expenses", -data.summary.expenseTotalPaise],
      ["Net Profit (accounting view)", data.summary.netProfitPaise],
    ].forEach(([label, amount], index) => {
      const row = document.createElement("div");
      row.className = index === 2 || index === 4 ? "finance-pnl-total" : "";
      const name = document.createElement("span");
      name.textContent = label;
      const value = document.createElement("strong");
      value.textContent = formatMoney(amount);
      row.append(name, value);
      pnl.append(row);
    });

    root.querySelector("[data-finance-expense-count]").textContent = `${data.expenses.length} shown`;
    root.querySelector("[data-finance-investment-count]").textContent = `${data.investments.length} shown`;
    root.querySelector("[data-finance-collected]").textContent = formatMoney(data.summary.collectedPaise);
    renderExpenses(data.expenses);
    renderInvestments(data.investments);
    renderInvestmentChart(data.investmentByDate);
    appendRows(root.querySelector("[data-investor-rows]"), data.investmentByInvestor, [
      ["investor_name"],
      ["amount_paise", formatMoney],
      ["count"],
    ]);
  }

  function renderExpenses(rows) {
    const search = root.querySelector("[data-expense-search]").value.trim().toLowerCase();
    const category = root.querySelector("[data-expense-category]").value;
    const filtered = rows.filter((row) => {
      const matchesSearch = !search || `${row.name} ${row.description}`.toLowerCase().includes(search);
      return matchesSearch && (!category || row.category === category);
    });
    appendRows(root.querySelector("[data-expense-rows]"), filtered, [
      ["name"],
      ["category", categoryLabel],
      ["amount_paise", formatMoney],
      ["occurred_on", safeDate],
      ["added_by"],
      ["attachment_reference", (value) => value || "—"],
    ], [
      { label: "Edit", run: (row) => fillExpense(row) },
      { label: "Delete", danger: true, run: (row) => void deleteRecord("expenses", row.id, row.name) },
    ]);
    root.querySelector("[data-expense-empty]").hidden = filtered.length > 0;
  }

  function renderInvestments(rows) {
    appendRows(root.querySelector("[data-investment-rows]"), rows, [
      ["name"],
      ["investor_name"],
      ["investment_type"],
      ["amount_paise", formatMoney],
      ["invested_on", safeDate],
      ["added_by"],
    ], [
      { label: "Edit", run: (row) => fillInvestment(row) },
      { label: "Delete", danger: true, run: (row) => void deleteRecord("investments", row.id, row.name) },
    ]);
    root.querySelector("[data-investment-empty]").hidden = rows.length > 0;
  }

  async function load() {
    loading.hidden = false;
    errorPanel.hidden = true;
    dataPanel.hidden = true;
    status.textContent = "Loading Finance records…";
    try {
      const range = selectedRange();
      if (!range.from || !range.to || range.from > range.to) {
        throw new Error("Choose a valid start and end date.");
      }
      const params = new URLSearchParams(range);
      const category = root.querySelector("[data-expense-category]").value;
      const search = root.querySelector("[data-expense-search]").value.trim();
      if (category) params.set("category", category);
      if (search) params.set("search", search);
      const result = await request(`${getEndpoint()}?${params}`);
      render(result);
      loading.hidden = true;
      dataPanel.hidden = false;
      status.textContent = `Loaded financial records for ${range.from} through ${range.to}.`;
    } catch (loadError) {
      loading.hidden = true;
      errorPanel.hidden = false;
      errorMessage.textContent = loadError instanceof Error ? loadError.message : "Could not load Finance records.";
      status.textContent = "";
    }
  }

  function fillExpense(row) {
    const form = root.querySelector("[data-expense-form]");
    form.elements.id.value = row.id;
    form.elements.name.value = row.name;
    form.elements.category.value = row.category;
    form.elements.amount.value = (row.amount_paise / 100).toFixed(2);
    form.elements.date.value = row.occurred_on;
    form.elements.description.value = row.description;
    form.elements.attachment.value = row.attachment_reference || "";
    root.querySelector("[data-expense-save]").textContent = "Update expense";
    root.querySelector("[data-expense-cancel]").hidden = false;
    form.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function fillInvestment(row) {
    const form = root.querySelector("[data-investment-form]");
    form.elements.id.value = row.id;
    form.elements.name.value = row.name;
    form.elements.investor.value = row.investor_name;
    form.elements.amount.value = (row.amount_paise / 100).toFixed(2);
    form.elements.date.value = row.invested_on;
    form.elements.type.value = row.investment_type;
    form.elements.description.value = row.description;
    form.elements.attachment.value = row.attachment_reference || "";
    root.querySelector("[data-investment-save]").textContent = "Update investment";
    root.querySelector("[data-investment-cancel]").hidden = false;
    form.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  async function saveRecord(entity, form) {
    const id = form.elements.id.value;
    const isExpense = entity === "expenses";
    const payload = {
      name: form.elements.name.value.trim(),
      amountPaise: Math.round(Number(form.elements.amount.value) * 100),
      description: form.elements.description.value.trim(),
      attachmentReference: form.elements.attachment.value.trim() || null,
      ...(isExpense ? {
        category: form.elements.category.value,
        occurredOn: form.elements.date.value,
      } : {
        investorName: form.elements.investor.value.trim(),
        investmentType: form.elements.type.value.trim(),
        investedOn: form.elements.date.value,
      }),
    };
    try {
      await request(getEndpoint(`/v1/admin/finance/${entity}${id ? `/${id}` : ""}`), id ? "PUT" : "POST", payload);
      form.reset();
      form.elements.id.value = "";
      root.querySelector(`[data-${isExpense ? "expense" : "investment"}-save]`).textContent = `Save ${isExpense ? "expense" : "investment"}`;
      root.querySelector(`[data-${isExpense ? "expense" : "investment"}-cancel]`).hidden = true;
      status.textContent = `${isExpense ? "Expense" : "Investment"} saved and audit logged.`;
      status.dataset.state = "success";
      await load();
    } catch (saveError) {
      status.textContent = saveError instanceof Error ? saveError.message : "Could not save this financial record.";
      status.dataset.state = "error";
    }
  }

  async function deleteRecord(entity, id, label) {
    if (!window.confirm(`Delete ${label}? This action is recorded in the Finance audit log.`)) return;
    try {
      await request(getEndpoint(`/v1/admin/finance/${entity}/${id}`), "DELETE");
      status.textContent = `${entity === "expenses" ? "Expense" : "Investment"} deleted and audit logged.`;
      status.dataset.state = "success";
      await load();
    } catch (deleteError) {
      status.textContent = deleteError instanceof Error ? deleteError.message : "Could not delete the financial record.";
      status.dataset.state = "error";
    }
  }

  async function exportReport() {
    if (!financeData) return;
    const type = root.querySelector("[data-finance-export-type]").value;
    let rows = [];
    let columns = [];
    if (type === "revenue") {
      const salesByDate = new Map(financeData.revenueByDate.map((row) => [row.date, row.sales_count]));
      rows = financeData.trendByDate.map((row) => ({
        date: row.date,
        sales_count: salesByDate.get(row.date) || 0,
        gross_inr: Number(row.gross_paise) / 100,
        refunds_inr: Number(row.refunded_paise) / 100,
        net_revenue_inr: (Number(row.gross_paise) - Number(row.refunded_paise)) / 100,
        expenses_inr: Number(row.expense_paise) / 100,
        net_profit_inr: (Number(row.gross_paise) - Number(row.refunded_paise) - Number(row.expense_paise)) / 100,
      }));
      columns = [
        ["date", "Date"], ["sales_count", "Verified sales"], ["gross_inr", "Gross revenue (INR)"],
        ["refunds_inr", "Refunds (INR)"], ["net_revenue_inr", "Net revenue (INR)"],
        ["expenses_inr", "Expenses (INR)"], ["net_profit_inr", "Net profit (INR)"],
      ];
    } else if (type === "expenses") {
      rows = await fetchAllRecords("expenses");
      rows = rows.map((row) => ({ ...row, amount_inr: Number(row.amount_paise) / 100 }));
      columns = [["id", "Expense ID"], ["name", "Name"], ["category", "Category"], ["amount_inr", "Amount (INR)"], ["occurred_on", "Date"], ["description", "Description"], ["added_by", "Added by"]];
    } else if (type === "investments") {
      rows = await fetchAllRecords("investments");
      rows = rows.map((row) => ({ ...row, amount_inr: Number(row.amount_paise) / 100 }));
      columns = [["id", "Investment ID"], ["name", "Name"], ["investor_name", "Investor"], ["investment_type", "Type"], ["amount_inr", "Amount (INR)"], ["invested_on", "Date"], ["added_by", "Added by"]];
    } else {
      rows = [
        { line: "Gross Sales", amount_inr: financeData.summary.grossPaise / 100 },
        { line: "Refunds", amount_inr: -financeData.summary.refundedPaise / 100 },
        { line: "Net Revenue", amount_inr: financeData.summary.netRevenuePaise / 100 },
        { line: "Recorded Expenses", amount_inr: -financeData.summary.expenseTotalPaise / 100 },
        { line: "Net Profit", amount_inr: financeData.summary.netProfitPaise / 100 },
      ];
      columns = [["line", "Profit & Loss line"], ["amount_inr", "Amount (INR)"]];
    }
    downloadCsv(`judo-finance-${type}-${financeData.range.from}-to-${financeData.range.to}.csv`, toCsv(rows, columns));
    status.textContent = `${type === "pnl" ? "Profit and Loss" : type} report exported as CSV.`;
    status.dataset.state = "success";
  }

  async function fetchAllRecords(entity) {
    const records = [];
    for (let offset = 0; offset <= 500_000; offset += 500) {
      const params = new URLSearchParams({ ...financeData.range, offset: String(offset) });
      if (entity === "expenses") {
        const category = root.querySelector("[data-expense-category]").value;
        const search = root.querySelector("[data-expense-search]").value.trim();
        if (category) params.set("category", category);
        if (search) params.set("search", search);
      }
      const page = await request(`${getEndpoint()}?${params}`);
      records.push(...page[entity]);
      if (!page[`${entity}HaveMore`]) return records;
    }
    throw new Error("Export exceeded the maximum supported record range.");
  }

  rangeSelect.addEventListener("change", () => {
    customRange.hidden = rangeSelect.value !== "custom";
    if (rangeSelect.value !== "custom") void load();
  });
  fromInput.addEventListener("change", () => { if (rangeSelect.value === "custom") void load(); });
  toInput.addEventListener("change", () => { if (rangeSelect.value === "custom") void load(); });
  root.querySelector("[data-finance-refresh]").addEventListener("click", () => void load());
  root.querySelector("[data-finance-retry]").addEventListener("click", () => void load());
  root.querySelector("[data-finance-interval]").addEventListener("change", () => {
    if (financeData) {
      renderChart(financeData.trendByDate);
      renderInvestmentChart(financeData.investmentByDate);
    }
  });
  root.querySelector("[data-expense-search]").addEventListener("input", () => {
    if (financeData) renderExpenses(financeData.expenses);
  });
  root.querySelector("[data-expense-category]").addEventListener("change", () => void load());
  root.querySelector("[data-expense-form]").addEventListener("submit", (event) => {
    event.preventDefault();
    void saveRecord("expenses", event.currentTarget);
  });
  root.querySelector("[data-investment-form]").addEventListener("submit", (event) => {
    event.preventDefault();
    void saveRecord("investments", event.currentTarget);
  });
  root.querySelector("[data-expense-cancel]").addEventListener("click", () => {
    root.querySelector("[data-expense-form]").reset();
    root.querySelector("[data-expense-save]").textContent = "Save expense";
    root.querySelector("[data-expense-cancel]").hidden = true;
  });
  root.querySelector("[data-investment-cancel]").addEventListener("click", () => {
    root.querySelector("[data-investment-form]").reset();
    root.querySelector("[data-investment-save]").textContent = "Save investment";
    root.querySelector("[data-investment-cancel]").hidden = true;
  });
  root.querySelector("[data-finance-export]").addEventListener("click", () => {
    void exportReport().catch((exportError) => {
      status.textContent = exportError instanceof Error ? exportError.message : "Could not export this report.";
      status.dataset.state = "error";
    });
  });

  void load();
}
