const pageSize = 20;
const allowedPlanIds = new Set(["monthly", "quarterly", "yearly"]);

const currencyFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
});
const dateTimeFormatter = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
});

function formatCurrency(paise) {
  return currencyFormatter.format(paise / 100);
}

function formatTimestamp(value) {
  if (typeof value !== "string") {
    return "—";
  }
  const normalized = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  const date = new Date(normalized);
  return Number.isFinite(date.getTime()) ? dateTimeFormatter.format(date) : "—";
}

function appendText(parent, tagName, className, value) {
  const element = document.createElement(tagName);
  if (className) {
    element.className = className;
  }
  element.textContent = value;
  parent.append(element);
  return element;
}

function appendCell(row, primary, secondary = "", statusClass = "") {
  const cell = document.createElement("td");
  const value = appendText(cell, "span", "table-primary", primary);
  if (statusClass) {
    value.classList.add("table-status", statusClass);
  }
  if (secondary) {
    appendText(cell, "span", "table-secondary", secondary);
  }
  row.append(cell);
}

function statusClassFor(status) {
  const safeStatus = String(status).toLowerCase().replace(/[^a-z0-9-]/g, "");
  return safeStatus ? `table-status-${safeStatus}` : "";
}

function describeError(error) {
  switch (error?.code) {
    case "unauthorized":
      return "Your admin session has expired. Please sign in again.";
    case "forbidden":
      return "Your account does not have permission to view payments.";
    case "service-unavailable":
      return "Payment records are temporarily unavailable. Please try again.";
    case "invalid-request":
      return "One or more filters are not valid. Adjust them and try again.";
    case "endpoint-not-configured":
      return "Payment records are not configured for this environment.";
    default:
      return "Could not load payment records. Please try again.";
  }
}

export function initializePaymentsManagement(root, { getPayments }) {
  root.innerHTML = `
    <div class="dashboard-content payments-management">
      <header class="dashboard-heading">
        <div>
          <p class="dashboard-eyebrow">PAYMENT PROVIDER RECORDS</p>
          <h1>Payments</h1>
          <p class="dashboard-subtitle">Read-only view of recorded payment orders and verified payment records. No card details or provider secrets are shown.</p>
        </div>
      </header>
      <p class="payments-status" role="status" aria-live="polite"></p>

      <form class="payments-filters" data-payments-filters autocomplete="off">
        <label class="payments-filter-field">
          <span>User UID</span>
          <input name="uid" type="text" maxlength="128" placeholder="Customer UID" autocomplete="off">
        </label>
        <label class="payments-filter-field">
          <span>Plan</span>
          <select name="planId">
            <option value="">All plans</option>
            <option value="monthly">Monthly</option>
            <option value="quarterly">Quarterly</option>
            <option value="yearly">Yearly</option>
          </select>
        </label>
        <label class="payments-filter-field">
          <span>Payment status</span>
          <input name="status" type="text" maxlength="32" placeholder="e.g. created" autocomplete="off">
        </label>
        <div class="payments-filter-actions">
          <button class="dashboard-refresh" type="submit">Apply filters</button>
          <button class="policy-secondary-button" type="button" data-payments-clear>Clear</button>
        </div>
      </form>

      <section class="dashboard-loading" data-payments-loading aria-live="polite">
        <span class="dashboard-spinner" aria-hidden="true"></span>
        <p>Loading payment records...</p>
      </section>

      <section class="dashboard-error" data-payments-error hidden>
        <h2>Payment records are unavailable</h2>
        <p data-payments-error-message></p>
        <button class="dashboard-refresh" type="button" data-payments-retry>Try again</button>
      </section>

      <div class="payments-data" data-payments-data hidden>
        <section class="dashboard-card payments-card" aria-labelledby="payments-orders-title">
          <div class="dashboard-card-heading">
            <div>
              <p class="dashboard-eyebrow">PAYMENT ORDERS</p>
              <h2 id="payments-orders-title">Orders</h2>
            </div>
            <span class="dashboard-data-note" data-orders-count></span>
          </div>
          <div class="dashboard-table-wrap">
            <table class="dashboard-table payments-table">
              <thead>
                <tr><th>Order</th><th>User UID</th><th>Plan</th><th>Amount</th><th>Status</th><th>Provider order</th><th>Created</th></tr>
              </thead>
              <tbody data-orders-body></tbody>
            </table>
          </div>
          <p class="dashboard-empty payments-empty" data-orders-empty hidden>No payment orders match these filters.</p>
          <div class="payments-pagination">
            <button class="policy-secondary-button" type="button" data-orders-prev>Previous</button>
            <span class="dashboard-data-note" data-orders-page></span>
            <button class="policy-secondary-button" type="button" data-orders-next>Next</button>
          </div>
        </section>

        <section class="dashboard-card payments-card" aria-labelledby="payments-records-title">
          <div class="dashboard-card-heading">
            <div>
              <p class="dashboard-eyebrow">VERIFIED PAYMENT RECORDS</p>
              <h2 id="payments-records-title">Records</h2>
            </div>
            <span class="dashboard-data-note" data-records-count></span>
          </div>
          <div class="dashboard-table-wrap">
            <table class="dashboard-table payments-table">
              <thead>
                <tr><th>Payment</th><th>Provider order</th><th>User UID</th><th>Plan</th><th>Amount</th><th>Status</th><th>Verified</th></tr>
              </thead>
              <tbody data-records-body></tbody>
            </table>
          </div>
          <p class="dashboard-empty payments-empty" data-records-empty hidden>No verified payment records match these filters. Verified payments appear here once the payment provider confirms them.</p>
          <div class="payments-pagination">
            <button class="policy-secondary-button" type="button" data-records-prev>Previous</button>
            <span class="dashboard-data-note" data-records-page></span>
            <button class="policy-secondary-button" type="button" data-records-next>Next</button>
          </div>
        </section>
      </div>
    </div>
  `;

  const form = root.querySelector("[data-payments-filters]");
  const uidInput = form.elements.uid;
  const planSelect = form.elements.planId;
  const statusInput = form.elements.status;
  const status = root.querySelector(".payments-status");
  const loading = root.querySelector("[data-payments-loading]");
  const errorPanel = root.querySelector("[data-payments-error]");
  const errorMessage = root.querySelector("[data-payments-error-message]");
  const dataPanel = root.querySelector("[data-payments-data]");
  const ordersBody = root.querySelector("[data-orders-body]");
  const ordersEmpty = root.querySelector("[data-orders-empty]");
  const ordersCount = root.querySelector("[data-orders-count]");
  const ordersPage = root.querySelector("[data-orders-page]");
  const ordersPrev = root.querySelector("[data-orders-prev]");
  const ordersNext = root.querySelector("[data-orders-next]");
  const recordsBody = root.querySelector("[data-records-body]");
  const recordsEmpty = root.querySelector("[data-records-empty]");
  const recordsCount = root.querySelector("[data-records-count]");
  const recordsPage = root.querySelector("[data-records-page]");
  const recordsPrev = root.querySelector("[data-records-prev]");
  const recordsNext = root.querySelector("[data-records-next]");

  let orderOffset = 0;
  let recordOffset = 0;
  let filters = { uid: "", planId: "", status: "" };
  let requestNumber = 0;

  function setStatus(message, state = "") {
    status.textContent = message;
    status.dataset.state = state;
  }

  function readFilters() {
    const planId = planSelect.value;
    return {
      uid: uidInput.value.trim().slice(0, 128),
      planId: allowedPlanIds.has(planId) ? planId : "",
      status: statusInput.value.trim().slice(0, 32),
    };
  }

  function renderOrders(page) {
    ordersBody.replaceChildren();
    const { records } = page;
    ordersEmpty.hidden = records.length > 0;
    ordersCount.textContent = `${records.length} shown`;
    for (const order of records) {
      const row = document.createElement("tr");
      appendCell(row, order.id, "", "");
      appendCell(row, order.uid);
      appendCell(row, order.planId);
      appendCell(row, formatCurrency(order.amountPaise), order.currency);
      appendCell(row, order.status, "", statusClassFor(order.status));
      appendCell(row, order.razorpayOrderId || "Not assigned");
      appendCell(row, formatTimestamp(order.createdAt), `Updated ${formatTimestamp(order.updatedAt)}`);
      ordersBody.append(row);
    }
    ordersPrev.disabled = orderOffset === 0;
    ordersNext.disabled = !page.hasMore;
    ordersPage.textContent = records.length
      ? `Showing ${orderOffset + 1}–${orderOffset + records.length}`
      : "No results on this page";
  }

  function renderRecords(page) {
    recordsBody.replaceChildren();
    const { records } = page;
    recordsEmpty.hidden = records.length > 0;
    recordsCount.textContent = `${records.length} shown`;
    for (const record of records) {
      const row = document.createElement("tr");
      appendCell(row, record.razorpayPaymentId);
      appendCell(row, record.razorpayOrderId);
      appendCell(row, record.uid);
      appendCell(row, record.planId);
      appendCell(row, formatCurrency(record.amountPaise), record.currency);
      appendCell(row, record.status, "", statusClassFor(record.status));
      appendCell(row, formatTimestamp(record.verifiedAt));
      recordsBody.append(row);
    }
    recordsPrev.disabled = recordOffset === 0;
    recordsNext.disabled = !page.hasMore;
    recordsPage.textContent = records.length
      ? `Showing ${recordOffset + 1}–${recordOffset + records.length}`
      : "No results on this page";
  }

  async function load() {
    const current = ++requestNumber;
    loading.hidden = false;
    errorPanel.hidden = true;
    dataPanel.hidden = true;
    setStatus("Loading payment records...");

    try {
      const page = await getPayments({
        limit: pageSize,
        orderOffset,
        recordOffset,
        uid: filters.uid,
        planId: filters.planId,
        status: filters.status,
      });
      if (current !== requestNumber) {
        return;
      }
      renderOrders(page.paymentOrders);
      renderRecords(page.paymentRecords);
      loading.hidden = true;
      dataPanel.hidden = false;
      setStatus(`Updated ${new Intl.DateTimeFormat("en-IN", {
        hour: "numeric",
        minute: "2-digit",
      }).format(new Date())}.`);
    } catch (error) {
      if (current !== requestNumber) {
        return;
      }
      console.error("Could not load JUDO admin payment records.", error);
      loading.hidden = true;
      dataPanel.hidden = true;
      errorPanel.hidden = false;
      errorMessage.textContent = describeError(error);
      status.textContent = "";
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    filters = readFilters();
    orderOffset = 0;
    recordOffset = 0;
    void load();
  });

  root.querySelector("[data-payments-clear]").addEventListener("click", () => {
    form.reset();
    filters = { uid: "", planId: "", status: "" };
    orderOffset = 0;
    recordOffset = 0;
    void load();
  });

  root.querySelector("[data-payments-retry]").addEventListener("click", () => void load());

  ordersPrev.addEventListener("click", () => {
    orderOffset = Math.max(0, orderOffset - pageSize);
    void load();
  });
  ordersNext.addEventListener("click", () => {
    orderOffset += pageSize;
    void load();
  });
  recordsPrev.addEventListener("click", () => {
    recordOffset = Math.max(0, recordOffset - pageSize);
    void load();
  });
  recordsNext.addEventListener("click", () => {
    recordOffset += pageSize;
    void load();
  });

  void load();
}
