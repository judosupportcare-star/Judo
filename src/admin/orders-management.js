import { doc, getDoc } from "firebase/firestore";
import { db } from "../components/firestore.js";

const currencyFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
});

function formatMoney(paise) {
  return currencyFormatter.format(paise / 100);
}

function formatDate(value) {
  if (typeof value !== "string") return "—";
  const date = new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(date)
    : "—";
}

export function initializeOrdersManagement(root, { getPayments }) {
  root.innerHTML = `
    <div class="dashboard-content orders-management">
      <header class="dashboard-heading">
        <div>
          <p class="dashboard-eyebrow">PURCHASES AND SALES</p>
          <h1>Orders</h1>
          <p class="dashboard-subtitle">Verified purchase records, order status, and sales analytics. Pending, failed, and refunded orders are not counted as net verified sales.</p>
        </div>
      </header>
      <form class="payments-filters" data-orders-filters>
        <label class="payments-filter-field"><span>Plan</span><select name="plan"><option value="">All plans</option><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option><option value="yearly">Yearly</option></select></label>
        <label class="payments-filter-field"><span>From</span><input name="from" type="date"></label>
        <label class="payments-filter-field"><span>To</span><input name="to" type="date"></label>
        <div class="payments-filter-actions"><button class="dashboard-refresh" type="submit">Apply</button><button class="policy-secondary-button" type="button" data-orders-clear>Clear</button></div>
      </form>
      <p class="payments-status" data-orders-status role="status"></p>
      <section class="dashboard-loading" data-orders-loading><span class="dashboard-spinner"></span><p>Loading orders...</p></section>
      <section class="dashboard-error" data-orders-error hidden><h2>Orders unavailable</h2><p data-orders-error-message></p></section>
      <div data-orders-data hidden>
        <section class="dashboard-metrics" data-orders-overview></section>
        <section class="dashboard-card">
          <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">SALES BY PLAN</p><h2>Plan analytics</h2></div></div>
          <div class="dashboard-table-wrap"><table class="dashboard-table"><thead><tr><th>Plan</th><th>Orders</th><th>Share</th><th>Revenue</th></tr></thead><tbody data-orders-plan-body></tbody></table></div>
        </section>
        <section class="dashboard-card payments-card">
          <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">PURCHASE RECORDS</p><h2>All orders</h2></div><span class="dashboard-data-note" data-orders-count></span></div>
          <div class="dashboard-table-wrap"><table class="dashboard-table payments-table"><thead><tr><th>Order ID</th><th>Customer UID</th><th>Plan</th><th>Amount</th><th>Status</th><th>Created</th><th>Action</th></tr></thead><tbody data-orders-body></tbody></table></div>
          <p class="dashboard-empty" data-orders-empty hidden>No order records match these filters.</p>
        </section>
      </div>
      <dialog class="customer-profile-dialog" data-order-detail>
        <form method="dialog" class="customer-profile-panel">
          <button class="policy-dialog-close" value="close" aria-label="Close order details">×</button>
          <p class="dashboard-eyebrow">ORDER DETAILS</p>
          <h2 data-order-detail-title>Order</h2>
          <div data-order-detail-body></div>
        </form>
      </dialog>
    </div>
  `;

  const form = root.querySelector("[data-orders-filters]");
  const loading = root.querySelector("[data-orders-loading]");
  const error = root.querySelector("[data-orders-error]");
  const errorMessage = root.querySelector("[data-orders-error-message]");
  const data = root.querySelector("[data-orders-data]");
  const status = root.querySelector("[data-orders-status]");
  let filters = {};

  function appendMetric(container, label, value) {
    const card = document.createElement("article");
    card.className = "dashboard-metric";
    const labelNode = document.createElement("p");
    labelNode.className = "dashboard-metric-label";
    labelNode.textContent = label;
    const valueNode = document.createElement("p");
    valueNode.className = "dashboard-metric-value";
    valueNode.textContent = value;
    card.append(labelNode, valueNode);
    container.append(card);
  }

  async function load() {
    loading.hidden = false;
    error.hidden = true;
    data.hidden = true;
    status.textContent = "Loading recorded orders...";
    try {
      const page = await getPayments({ ...filters, limit: 50 });
      const allOrders = page.paymentOrders.records;
      const records = allOrders.filter((order) => {
        const date = new Date(order.createdAt.includes("T") ? order.createdAt : `${order.createdAt.replace(" ", "T")}Z`);
        if (filters.plan && order.planId !== filters.plan) return false;
        if (filters.from && date < new Date(`${filters.from}T00:00:00`)) return false;
        if (filters.to && date > new Date(`${filters.to}T23:59:59`)) return false;
        return true;
      });

      const successful = records.filter((order) => order.status === "verified");
      const refunded = records.filter((order) => order.status === "refunded");
      const gross = successful.reduce((sum, order) => sum + order.amountPaise, 0);
      const refundTotal = refunded.reduce((sum, order) => sum + order.amountPaise, 0);
      const net = Math.max(0, gross - refundTotal);
      const average = successful.length ? Math.round(gross / successful.length) : 0;
      const overview = root.querySelector("[data-orders-overview]");
      overview.replaceChildren();
      appendMetric(overview, "Net verified sales", formatMoney(net));
      appendMetric(overview, "Total orders", String(records.length));
      appendMetric(overview, "Successful orders", String(successful.length));
      appendMetric(overview, "Pending orders", String(records.filter((order) => ["created", "payment_pending", "uncertain"].includes(order.status)).length));
      appendMetric(overview, "Failed orders", String(records.filter((order) => order.status === "failed").length));
      appendMetric(overview, "Average order value", formatMoney(average));

      const planBody = root.querySelector("[data-orders-plan-body]");
      planBody.replaceChildren();
      for (const plan of ["monthly", "quarterly", "yearly"]) {
        const planOrders = successful.filter((order) => order.planId === plan);
        const revenue = planOrders.reduce((sum, order) => sum + order.amountPaise, 0);
        const row = document.createElement("tr");
        const share = successful.length ? (planOrders.length / successful.length * 100).toFixed(1) : "0.0";
        [plan, String(planOrders.length), `${share}%`, formatMoney(revenue)].forEach((value) => {
          const cell = document.createElement("td");
          cell.textContent = value;
          row.append(cell);
        });
        planBody.append(row);
      }

      const body = root.querySelector("[data-orders-body]");
      body.replaceChildren();
      root.querySelector("[data-orders-count]").textContent = `${records.length} shown`;
      root.querySelector("[data-orders-empty]").hidden = records.length > 0;
      for (const order of records) {
        const row = document.createElement("tr");
        [
          order.id,
          order.uid,
          order.planId,
          formatMoney(order.amountPaise),
          order.status,
          formatDate(order.createdAt),
        ].forEach((value) => {
          const cell = document.createElement("td");
          cell.textContent = value;
          row.append(cell);
        });
        const actionCell = document.createElement("td");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "policy-secondary-button";
        button.textContent = "View";
        button.addEventListener("click", () => void openOrder(order));
        actionCell.append(button);
        row.append(actionCell);
        body.append(row);
      }
      loading.hidden = true;
      data.hidden = false;
      status.textContent = `Loaded ${records.length} recorded orders.`;
    } catch (errorValue) {
      loading.hidden = true;
      error.hidden = false;
      errorMessage.textContent = errorValue instanceof Error ? errorValue.message : "Could not load order records.";
      status.textContent = "";
    }
  }

  async function openOrder(order) {
    const dialog = root.querySelector("[data-order-detail]");
    root.querySelector("[data-order-detail-title]").textContent = order.id;
    const body = root.querySelector("[data-order-detail-body]");
    body.replaceChildren();
    const loading = document.createElement("p");
    loading.textContent = "Loading customer and payment details…";
    body.append(loading);
    dialog.showModal();

    let customer = null;
    let paymentRecords = [];
    const lookupErrors = [];
    try {
      const snapshot = await getDoc(doc(db, "users", order.uid));
      customer = snapshot.exists() ? snapshot.data() : null;
    } catch (error) {
      console.error("Could not load customer details for admin order.", error);
      lookupErrors.push("Customer profile is not available from Firestore.");
    }
    try {
      const paymentPage = await getPayments({ uid: order.uid, limit: 50 });
      paymentRecords = paymentPage.paymentRecords.records.filter((record) =>
        order.razorpayOrderId && record.razorpayOrderId === order.razorpayOrderId);
    } catch (error) {
      console.error("Could not load payment details for admin order.", error);
      lookupErrors.push("Verified payment details could not be loaded.");
    }

    body.replaceChildren();
    const makeSection = (title, items) => {
      const section = document.createElement("section");
      section.className = "dashboard-card order-detail-section";
      const heading = document.createElement("h3");
      heading.textContent = title;
      section.append(heading);
      for (const [label, value] of items) {
        const paragraph = document.createElement("p");
        const strong = document.createElement("strong");
        strong.textContent = `${label}: `;
        paragraph.append(strong, document.createTextNode(value || "Not available"));
        section.append(paragraph);
      }
      body.append(section);
    };

    makeSection("Customer", [
      ["Name", customer?.name || customer?.displayName || "Not recorded"],
      ["Email", customer?.email || "Not recorded"],
      ["Firebase UID", order.uid],
      ["Registration date", customer?.createdAt?.toDate ? formatDate(customer.createdAt.toDate().toISOString()) : "Not recorded"],
    ]);

    const matchedPayment = paymentRecords[0];
    makeSection("Order", [
      ["Order ID", order.id],
      ["Subscription plan", order.planId],
      ["Original price", formatMoney(order.amountPaise)],
      ["Discount", "Not stored on the current order response"],
      ["Final amount", formatMoney(order.amountPaise)],
      ["Created", formatDate(order.createdAt)],
      ["Status", order.status],
    ]);
    makeSection("Payment", [
      ["Provider", order.razorpayOrderId ? "Razorpay" : "Not assigned"],
      ["Provider order ID", order.razorpayOrderId || "Not assigned"],
      ["Payment ID", matchedPayment?.razorpayPaymentId || "No verified payment record found"],
      ["Payment status", matchedPayment?.status || order.status],
      ["Verification date", matchedPayment?.verifiedAt ? formatDate(matchedPayment.verifiedAt) : "Not available"],
      ["Refund information", order.status === "refunded" ? "Refunded; details are not included in this admin response." : "No refund recorded on this order."],
    ]);
    makeSection("Subscription and discounts", [
      ["Activation", order.status === "verified" ? "Payment verified; entitlement activation is managed separately." : "Not activated based on this order status."],
      ["Coupon code", "Not stored in the current order response"],
      ["Referral code", "Not stored in the current order response"],
      ["Timeline", `Order created ${formatDate(order.createdAt)} · current recorded status: ${order.status}`],
    ]);
    for (const message of lookupErrors) {
      const notice = document.createElement("p");
      notice.className = "order-detail-warning";
      notice.textContent = message;
      body.append(notice);
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    filters = { plan: form.elements.plan.value, from: form.elements.from.value, to: form.elements.to.value };
    void load();
  });
  root.querySelector("[data-orders-clear]").addEventListener("click", () => {
    form.reset();
    filters = {};
    void load();
  });
  void load();
}
