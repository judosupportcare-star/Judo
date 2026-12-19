import { getIdToken } from "firebase/auth";
import { initializePolicyManagement } from "./policy-management.js";
import { initializeSocialMediaManagement } from "./social-media-management.js";
import { initializeCouponOfferManagement } from "./coupon-offer-management.js";
import { initializeQuestionManagement } from "./question-management.js";
import { initializePaymentsManagement } from "./payments-management.js";
import { initializeReviewsManagement } from "./reviews-management.js";
import { initializeCustomerManagement } from "./customer-management.js";
import { initializeOrdersManagement } from "./orders-management.js";
import { initializeSubscriptionPlanManagement } from "./subscription-plan-management.js";
import { initializeSupportMessagesManagement } from "./support-messages-management.js";
import { initializeFinanceManagement } from "./finance-management.js";
import { initializeSettingsManagement } from "./settings-management.js";
import { initializeCommunicationsManagement } from "./communications-management.js";
import { initializeAnalyticsManagement } from "./analytics-management.js";
import {
  getOpenSystemHealthAlertCount,
  initializeSystemHealthManagement,
} from "./system-health.js";
import {
  initializePlannerDashboardCalendar,
  initializePlannerManagement,
} from "./planner-management.js";
import { getCustomerIdentityEndpoint } from "../components/customer-auth.js";
import { getDashboardFilters as createDashboardFilters } from "./dashboard-date-range.js";

const svgNamespace = "http://www.w3.org/2000/svg";

const countFormatter = new Intl.NumberFormat("en-IN");
const currencyFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
});

function getAdminWorkerEndpoint(path) {
  const identityEndpoint = getCustomerIdentityEndpoint();
  const identityPath = "/v1/customer/identity";
  if (typeof identityEndpoint !== "string" || !identityEndpoint.endsWith(identityPath)) {
    throw new Error("The admin notification service is not configured.");
  }
  return `${identityEndpoint.slice(0, -identityPath.length)}${path}`;
}

async function requestAdminWorker(user, path, { method = "GET", body } = {}) {
  const token = await getIdToken(user, true);
  const response = await fetch(getAdminWorkerEndpoint(path), {
    method,
    cache: "no-store",
    credentials: "omit",
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("The admin notification service returned an invalid response.");
  }
  if (!response.ok) {
    throw new Error(result?.error || "Admin notification request failed.");
  }
  return result;
}

const dateFormatter = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
});
function localDateInputValue(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getDashboardFilters(period, startDateValue, endDateValue, chartInterval) {
  return createDashboardFilters(period, startDateValue, endDateValue, new Date(), chartInterval);
}

function formatCurrency(paise) {
  return currencyFormatter.format(paise / 100);
}

function formatDate(value) {
  if (!(typeof value === "string" || typeof value === "number" || value instanceof Date)) {
    return "Date unavailable";
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? dateFormatter.format(date) : "Date unavailable";
}

function createSvgElement(tagName, attributes = {}, text = "") {
  const element = document.createElementNS(svgNamespace, tagName);
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, String(value));
  }
  if (text) {
    element.textContent = text;
  }
  return element;
}

function renderRevenueChart(svg, emptyState, series, hasActivity) {
  svg.replaceChildren();
  const hasChartData = hasActivity || series.some((point) => point.revenuePaise !== 0);
  emptyState.hidden = hasChartData;
  svg.hidden = !hasChartData;

  if (!hasChartData) {
    return;
  }

  const width = 900;
  const height = 300;
  const left = 76;
  const right = 22;
  const top = 18;
  const bottom = 54;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const minValue = Math.min(0, ...series.map((point) => point.revenuePaise));
  const maxValue = Math.max(0, ...series.map((point) => point.revenuePaise));
  const valueRange = Math.max(1, maxValue - minValue);
  const points = series.map((point, index) => {
    const x = series.length === 1 ? left + plotWidth / 2 : left + (plotWidth * index) / (series.length - 1);
    const y = top + plotHeight - ((point.revenuePaise - minValue) / valueRange) * plotHeight;
    return { ...point, x, y };
  });

  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("aria-label", `Revenue chart with ${series.length} date buckets.`);
  svg.append(createSvgElement("title", {}, "Revenue from verified captured payments, less processed refunds"));

  const gradient = createSvgElement("linearGradient", {
    id: "dashboard-sales-area-gradient",
    x1: "0%",
    x2: "0%",
    y1: "0%",
    y2: "100%",
  });
  gradient.append(
    createSvgElement("stop", { offset: "0%", "stop-color": "#d4a4cf", "stop-opacity": ".34" }),
    createSvgElement("stop", { offset: "100%", "stop-color": "#d4a4cf", "stop-opacity": "0" }),
  );
  const definitions = createSvgElement("defs");
  definitions.append(gradient);
  svg.append(definitions);

  for (let index = 0; index <= 3; index += 1) {
    const y = top + (plotHeight * index) / 3;
    const value = Math.round(maxValue - valueRange * index / 3);
    svg.append(
      createSvgElement("line", { x1: left, y1: y, x2: width - right, y2: y, class: "chart-grid-line" }),
      createSvgElement("text", { x: left - 12, y: y + 4, class: "chart-axis-label", "text-anchor": "end" }, formatCurrency(value)),
    );
  }

  const pathData = points.map((point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`).join(" ");
  const baseline = top + plotHeight - ((0 - minValue) / valueRange) * plotHeight;
  const areaData = `${pathData} L ${points[points.length - 1].x} ${baseline} L ${points[0].x} ${baseline} Z`;
  svg.append(createSvgElement("path", { d: areaData, class: "chart-area" }));
  svg.append(createSvgElement("path", { d: pathData, class: "chart-line" }));

  const labelStep = Math.max(1, Math.ceil(points.length / 6));
  points.forEach((point, index) => {
    svg.append(
      createSvgElement("circle", {
        cx: point.x,
        cy: point.y,
        r: 4,
        class: "chart-point",
      }),
    );
    if (index % labelStep === 0 || index === points.length - 1) {
      svg.append(
        createSvgElement(
          "text",
          { x: point.x, y: height - 19, class: "chart-axis-label", "text-anchor": "middle" },
          point.label,
        ),
      );
    }
  });
}

function setEmptyState(container, message) {
  container.replaceChildren();
  const paragraph = document.createElement("p");
  paragraph.className = "dashboard-empty";
  paragraph.textContent = message;
  container.append(paragraph);
}

function appendList(container, items, renderItem, emptyMessage) {
  container.replaceChildren();
  if (!items.length) {
    setEmptyState(container, emptyMessage);
    return;
  }
  const list = document.createElement("ul");
  list.className = "dashboard-list";
  for (const item of items) {
    const row = document.createElement("li");
    renderItem(row, item);
    list.append(row);
  }
  container.append(list);
}

function renderCustomerGrowth(container, growth) {
  container.replaceChildren();
  if (!growth.length || growth.every((item) => item.count === 0)) {
    setEmptyState(container, "No customer registration data is available for this range.");
    return;
  }
  const chart = document.createElement("div");
  chart.className = "dashboard-growth-chart";
  chart.setAttribute("role", "img");
  chart.setAttribute("aria-label", "Customer registrations by date interval");
  const maxCount = Math.max(1, ...growth.map((item) => item.count));
  const labelStep = Math.max(1, Math.ceil(growth.length / 7));
  growth.forEach((item, index) => {
    const column = document.createElement("div");
    column.className = "dashboard-growth-column";
    const bar = document.createElement("span");
    bar.className = "dashboard-growth-bar";
    bar.style.height = `${item.count === 0 ? 0 : Math.max(3, (item.count / maxCount) * 100)}%`;
    bar.title = `${item.label}: ${countFormatter.format(item.count)} registrations`;
    column.append(bar);
    if (index % labelStep === 0 || index === growth.length - 1) {
      appendText(column, "small", "dashboard-growth-label", item.label);
    }
    chart.append(column);
  });
  container.append(chart);
}

function renderSubscriptionDistribution(container, plans) {
  container.replaceChildren();
  if (!plans.length) {
    setEmptyState(container, "No subscription records are available.");
    return;
  }
  const list = document.createElement("ul");
  list.className = "dashboard-list";
  const maxCount = Math.max(1, ...plans.map((plan) => plan.active + plan.expired));
  for (const plan of plans) {
    const row = document.createElement("li");
    appendText(row, "span", "dashboard-list-label", plan.planName || plan.planId);
    const distribution = document.createElement("div");
    distribution.className = "dashboard-plan-distribution";
    for (const [label, value, className] of [
      ["Active", plan.active, "is-active"],
      ["Expired", plan.expired, "is-expired"],
    ]) {
      const metric = document.createElement("span");
      metric.className = `dashboard-plan-count ${className}`;
      metric.title = `${label}: ${countFormatter.format(value)}`;
      metric.style.width = `${(value / maxCount) * 100}%`;
      distribution.append(metric);
    }
    row.append(distribution);
    appendText(row, "span", "dashboard-list-detail", `${countFormatter.format(plan.active)} active · ${countFormatter.format(plan.expired)} expired`);
    list.append(row);
  }
  container.append(list);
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

function renderMetrics(container, data) {
  container.replaceChildren();
  const report = data.report;
  const overviewMetrics = [
    { label: "Total customers", value: data.customers.total, description: "Registered customer accounts", page: "customers" },
    { label: "New customers", value: data.customers.new, description: "In the selected period", page: "customers", comparison: comparePeriods(data.customers.new, data.customers.previousNew) },
    { label: "Net verified revenue", value: report?.revenue?.current?.netRevenuePaise, description: "Captured payments less processed refunds", page: "payments", currency: true, comparison: comparePeriods(report?.revenue?.current?.netRevenuePaise, report?.revenue?.previous?.netRevenuePaise, true) },
    { label: "Payment orders", value: report?.orders?.current?.total, description: "Payment checkout records · not fulfillment orders", page: "orders", comparison: comparePeriods(report?.orders?.current?.total, report?.orders?.previous?.total) },
    { label: "Active subscriptions", value: report?.subscriptions?.active, description: "Current entitlements", page: "subscriptions" },
    { label: "Expired subscriptions", value: report?.subscriptions?.expired, description: "Entitlements past their expiry", page: "subscriptions" },
    { label: "Games played", value: null, description: "Gameplay sessions are not recorded", page: "questions" },
  ];
  for (const metric of overviewMetrics) {
    const card = document.createElement(metric.page ? "button" : "article");
    if (metric.page) card.type = "button";
    card.className = metric.page ? "dashboard-metric dashboard-metric-link" : "dashboard-metric";
    if (metric.page) card.dataset.dashboardLink = metric.page;
    appendText(card, "p", "dashboard-metric-label", metric.label);
    appendText(card, "p", "dashboard-metric-value", metric.value === null || metric.value === undefined
      ? "—"
      : metric.currency
        ? formatCurrency(metric.value)
        : countFormatter.format(metric.value));
    appendText(card, "p", "dashboard-metric-description", metric.description);
    if (metric.comparison) appendText(card, "p", "dashboard-metric-comparison", metric.comparison);
    container.append(card);
  }
}

function comparePeriods(current, previous, currency = false) {
  if (!Number.isSafeInteger(current) || !Number.isSafeInteger(previous)) return null;
  const difference = current - previous;
  const prefix = difference > 0 ? "+" : "";
  const formatted = currency ? formatCurrency(Math.abs(difference)) : countFormatter.format(Math.abs(difference));
  return previous === 0
    ? `${current === 0 ? "No change" : "New this period"} · previous period had no records`
    : `${prefix}${difference < 0 ? "−" : ""}${formatted} vs previous period`;
}

function renderRecentOrders(tableBody, emptyState, orders) {
  tableBody.replaceChildren();
  emptyState.hidden = orders.length > 0;
  for (const order of orders) {
    const row = document.createElement("tr");
    const statusLabels = {
      created: "Pending",
      payment_pending: "Pending",
      verified: "Confirmed",
      uncertain: "Uncertain",
      failed: "Failed",
      expired: "Expired",
      refunded: "Refunded",
    };
    const values = [
      [order.id || "Order ID unavailable", ""],
      [order.customerName || "Customer", ""],
      [order.planName || order.planId || "Plan unavailable", ""],
      [Number.isSafeInteger(order.amountPaise) ? formatCurrency(order.amountPaise) : "Amount unavailable", ""],
      [statusLabels[order.status] || "Unknown", ""],
      [formatDate(order.createdAt), ""],
    ];

    values.forEach(([primary, secondary], index) => {
      const cell = document.createElement("td");
      appendText(cell, "span", "table-primary", primary);
      if (index === 4) {
        const status = typeof order.status === "string" ? order.status.toLowerCase() : "";
        const safeStatus = ["verified", "payment_pending", "created", "uncertain", "failed", "expired", "refunded"].includes(status)
          ? status === "verified" ? "successful" : status === "payment_pending" || status === "created" || status === "uncertain" ? "pending" : status
          : "unknown";
        cell.firstElementChild.classList.add("table-status", `table-status-${safeStatus}`);
      }
      if (secondary) {
        appendText(cell, "span", "table-secondary", secondary);
      }
      row.append(cell);
    });
    tableBody.append(row);
  }
}

function summaryNotificationKey(notification) {
  return `${notification.page}\u0000${notification.title}\u0000${notification.detail}`;
}

function renderNotifications(root, data, adminEvents = [], readSummaryNotificationKeys = new Set(), systemHealthAlertCount = 0) {
  const list = root.querySelector("#dashboard-notification-list");
  const message = root.querySelector("#dashboard-notification-message");
  const badge = root.querySelector("#dashboard-notification-badge");
  const button = root.querySelector("#dashboard-notifications-button");
  const actions = root.querySelector("[data-notification-actions]");
  const status = root.querySelector("[data-notification-status]");
  const notifications = [];
  const pending = data.report?.orders?.current?.pending;
  const failed = data.report?.orders?.current?.failed;
  const newCustomers = data.customers?.new;

  if (Number.isSafeInteger(pending) && pending > 0) {
    notifications.push({
      page: "orders",
      title: "Orders marked pending",
      detail: `${countFormatter.format(pending)} order${pending === 1 ? "" : "s"} need review.`,
    });
  }
  if (Number.isSafeInteger(failed) && failed > 0) {
    notifications.push({
      page: "payments",
      title: "Orders marked failed",
      detail: `${countFormatter.format(failed)} order${failed === 1 ? "" : "s"} marked failed.`,
    });
  }
  if (Number.isSafeInteger(newCustomers) && newCustomers > 0) {
    notifications.push({
      page: "customers",
      title: "New customers today",
      detail: `${countFormatter.format(newCustomers)} new customer${newCustomers === 1 ? "" : "s"} recorded.`,
    });
  }
  const expiringSubscriptions = Array.isArray(data.report?.subscriptions?.expiringSoon)
    ? data.report.subscriptions.expiringSoon.slice(0, 5)
    : [];
  for (const subscription of expiringSubscriptions) {
    notifications.push({
      page: "subscriptions",
      title: "Subscription expiring soon",
      detail: `${subscription.uid} · ${formatDate(subscription.expiresAt)}`,
    });
  }
  for (let index = notifications.length - 1; index >= 0; index -= 1) {
    if (readSummaryNotificationKeys.has(summaryNotificationKey(notifications[index]))) {
      notifications.splice(index, 1);
    }
  }
  for (const event of adminEvents) {
    if (event.read) continue;
    notifications.push({
      page: event.targetPage,
      title: event.title,
      detail: event.message,
      id: event.id,
      read: event.read,
    });
  }
  if (Number.isSafeInteger(systemHealthAlertCount) && systemHealthAlertCount > 0) {
    notifications.push({
      page: "system-health",
      title: "System health alerts",
      detail: `${countFormatter.format(systemHealthAlertCount)} open alert${systemHealthAlertCount === 1 ? "" : "s"} need review.`,
    });
  }

  list.replaceChildren();
  for (const notification of notifications) {
    const item = document.createElement("li");
    item.className = "dashboard-notification-row";
    const action = document.createElement("button");
    action.className = "dashboard-notification-item";
    action.type = "button";
    action.dataset.notificationPage = notification.page;
    if (notification.id) {
      action.dataset.notificationId = notification.id;
    }
    appendText(action, "span", "dashboard-notification-title", notification.title);
    appendText(action, "span", "dashboard-notification-detail", notification.detail);
    item.append(action);
    list.append(item);
  }

  list.hidden = notifications.length === 0;
  actions.hidden = notifications.length === 0;
  if (status) {
    status.textContent = "";
    status.dataset.state = "";
  }
  message.hidden = notifications.length > 0;
  message.textContent = notifications.length
    ? ""
    : "No current orders, customer messages, reviews, or Planner reminders.";
  const unreadCount = notifications.length;
  badge.hidden = unreadCount === 0;
  badge.textContent = unreadCount > 99 ? "99+" : String(unreadCount);
  button.setAttribute("aria-label", unreadCount
    ? `Notifications, ${countFormatter.format(unreadCount)} unread alerts`
    : "Notifications, no current alerts");
  return notifications;
}

function renderDashboardData(root, data, filters, adminEvents = [], readSummaryNotificationKeys = new Set(), systemHealthAlertCount = 0) {
  const notice = root.querySelector("#dashboard-notice");
  notice.textContent = [
    "Revenue includes only captured payment records, less processed refunds. Orders shown here are payment checkout records, not delivery or fulfillment orders.",
    data.report?.paymentGatewayConfigured === false ? "The payment gateway is not currently configured; historical verified records remain reportable." : "",
  ].filter(Boolean).join(" ");
  notice.hidden = false;

  const notifications = renderNotifications(root, data, adminEvents, readSummaryNotificationKeys, systemHealthAlertCount);
  renderMetrics(root.querySelector("[data-dashboard-metrics]"), data);
  const revenueByDate = new Map((data.report?.revenue?.byDate ?? []).map((point) => [point.date, point.netRevenuePaise]));
  const revenueSeries = (filters?.buckets ?? []).map((bucket) => {
    const start = new Date(bucket.startAt);
    const end = new Date(bucket.endAt);
    let revenuePaise = 0;
    for (const [date, amount] of revenueByDate) {
      const pointDate = new Date(`${date}T12:00:00`);
      if (pointDate >= start && pointDate < end) revenuePaise += amount;
    }
    return { label: bucket.label, revenuePaise };
  });
  renderRevenueChart(
    root.querySelector("#dashboard-revenue-chart"),
    root.querySelector("#dashboard-chart-empty"),
    revenueSeries,
    (data.report?.revenue?.current?.paymentCount ?? 0) > 0
      || (data.report?.revenue?.current?.refundCount ?? 0) > 0,
  );
  renderRecentOrders(
    root.querySelector("#dashboard-orders-body"),
    root.querySelector("#dashboard-orders-empty"),
    data.report?.orders?.recent ?? [],
  );

  renderSubscriptionDistribution(
    root.querySelector("#dashboard-subscription-plans"),
    data.report?.subscriptions?.byPlan ?? [],
  );
  renderCustomerGrowth(root.querySelector("#dashboard-customer-growth"), data.customers.growth);
  appendList(
    root.querySelector("#dashboard-expiring"),
    data.report?.subscriptions?.expiringSoon ?? [],
    (row, item) => {
      appendText(row, "span", "dashboard-list-label", item.planId);
      appendText(row, "span", "dashboard-list-detail", `Customer ${item.uid}`);
      appendText(row, "strong", "dashboard-list-value", formatDate(item.expiresAt));
    },
    "No active subscriptions expire in the next 30 days.",
  );
  appendList(
    root.querySelector("#dashboard-customers"),
    data.customers.recent,
    (row, item) => {
      appendText(row, "span", "dashboard-list-label", item.name);
      appendText(row, "strong", "dashboard-list-value", formatDate(item.createdAt));
    },
    "No customer records yet.",
  );
  appendList(
    root.querySelector("#dashboard-activity"),
    data.recentActivity,
    (row, item) => {
      const link = document.createElement("button");
      link.type = "button";
      link.className = "dashboard-activity-link";
      link.dataset.dashboardLink = item.href;
      appendText(link, "span", "dashboard-list-label", item.title);
      appendText(link, "span", "dashboard-list-detail", item.detail);
      appendText(link, "strong", "dashboard-list-value", formatDate(item.createdAt));
      row.append(link);
    },
    "No customer, order, payment, subscription, review, or card-report activity exists in this date range.",
  );

  const report = data.report;
  root.querySelector("#dashboard-pending-actions").replaceChildren();
  const pendingActions = [
    { count: report?.orders?.current?.pending, text: "Payment orders need review", page: "orders" },
    { count: report?.orders?.current?.failed, text: "Failed payment attempts", page: "payments" },
    { count: data.cardReports.unresolved, text: "Unresolved card reports", page: "questions" },
    { count: report?.subscriptions?.expiringSoon?.length, text: "Subscriptions expiring in 30 days", page: "subscriptions" },
  ].filter((item) => Number.isSafeInteger(item.count) && item.count > 0);
  if (!pendingActions.length) {
    setEmptyState(root.querySelector("#dashboard-pending-actions"), "No pending actions are supported by current records.");
  } else {
    for (const item of pendingActions) {
      const action = document.createElement("button");
      action.type = "button";
      action.className = "dashboard-action-link";
      action.dataset.dashboardLink = item.page;
      appendText(action, "strong", "", countFormatter.format(item.count));
      appendText(action, "span", "", item.text);
      root.querySelector("#dashboard-pending-actions").append(action);
    }
  }

  const statusCounts = report?.orders?.current;
  root.querySelector("#dashboard-order-statuses").textContent = statusCounts
    ? `${countFormatter.format(statusCounts.pending)} pending · ${countFormatter.format(statusCounts.confirmed)} confirmed · ${countFormatter.format(statusCounts.failed)} failed · ${countFormatter.format(statusCounts.refunded)} refunded`
    : "Payment order status data unavailable.";
  return notifications;
}

function getLoadErrorMessage(error) {
  if (typeof error?.message === "string" && /^(Choose |The selected date range|Dashboard time|A dashboard chart interval)/.test(error.message)) {
    return error.message;
  }
  if (error?.code === "resource-exhausted" || error?.code === "functions/resource-exhausted") {
    return "This date range contains too many records. Choose a shorter range.";
  }
  if (error?.code === "permission-denied" || error?.code === "functions/permission-denied") {
    return "Firestore rules denied this read. Confirm that admin-only dashboard reads are allowed.";
  }
  if (error?.code === "failed-precondition") {
    return "A required Firestore index is unavailable. Confirm the dashboard indexes are ready.";
  }
  if (typeof error?.message === "string" && error.message.trim()) {
    return `Could not load dashboard data (${error.message.trim()}). Check Firebase access and that the local Worker is running (npm run dev).`;
  }
  return "Could not load dashboard data. Check Firebase access and the authenticated Worker dashboard endpoint.";
}

export function initializeAdminDashboard(root, {
  user,
  role,
  displayName = "",
  getOverview,
  getPayments,
  getReviews,
  sendReviewReply,
  sendCustomerSupportReply,
  onSignOut,
}) {
  root.innerHTML = `
    <div class="dashboard-shell">
      <aside class="dashboard-sidebar" aria-label="Admin navigation">
        <a class="dashboard-brand" href="/" aria-label="JUDO home">JUDO<span>.</span></a>
        <nav class="dashboard-nav">
          <div class="dashboard-nav-group">
            <p class="dashboard-nav-group-label">OVERVIEW</p>
            <div class="dashboard-nav-sublist" aria-label="Overview pages">
              <button class="dashboard-nav-subitem is-active" type="button" data-dashboard-page="overview-dashboard" aria-current="page">Dashboard</button>
              <button class="dashboard-nav-subitem" type="button" data-dashboard-page="overview-analytics">Analytics</button>
            </div>
          </div>
          <div class="dashboard-nav-group">
            <p class="dashboard-nav-group-label">BUSINESS MANAGEMENT</p>
            <button class="dashboard-nav-item" type="button" data-dashboard-page="customers">Customers</button>
            <button class="dashboard-nav-item" type="button" data-dashboard-page="orders">Orders</button>
            <button class="dashboard-nav-item" type="button" data-dashboard-page="payments">Payments</button>
            <button class="dashboard-nav-item" type="button" data-dashboard-page="subscriptions">Subscriptions &amp; Plans</button>
            <button class="dashboard-nav-item" type="button" data-dashboard-page="coupons">Coupons &amp; Offers</button>
            ${role === "owner" || role === "admin" ? '<button class="dashboard-nav-item" type="button" data-dashboard-page="finance">Finance &amp; Investments</button>' : ""}
            <button class="dashboard-nav-item" type="button" data-dashboard-page="planner">Planner</button>
          </div>
          <div class="dashboard-nav-group" data-dashboard-nav-group="communications">
            <p class="dashboard-nav-group-label">COMMUNICATIONS</p>
            <div class="dashboard-nav-sublist" aria-label="Communication pages">
              <button
                class="dashboard-nav-subitem"
                type="button"
                data-dashboard-page="communications"
                data-dashboard-search-terms="marketing homepage website animation ticker message notifications announcements communication"
              >Communication &amp; Announcements</button>
            </div>
          </div>
          <div class="dashboard-nav-group">
            <p class="dashboard-nav-group-label">GAME MANAGEMENT</p>
            <button class="dashboard-nav-item" type="button" data-dashboard-page="questions" data-dashboard-search-terms="game cards trial penalty cards reports">Games</button>
            <button class="dashboard-nav-item" type="button" data-dashboard-page="reviews">Reviews</button>
            ${role === "owner" || role === "admin" ? '<button class="dashboard-nav-item" type="button" data-dashboard-page="messages" data-dashboard-search-terms="support inbox customer contact requests tickets">Customer Support</button>' : ""}
          </div>
          <div class="dashboard-nav-group">
            <p class="dashboard-nav-group-label">SYSTEM</p>
            <div class="dashboard-nav-sublist" aria-label="System pages">
              ${role === "owner" || role === "admin" ? '<button class="dashboard-nav-subitem" type="button" data-dashboard-page="system-health" data-dashboard-search-terms="monitoring firebase status errors activity backups alerts health">System Health</button>' : ""}
              <button class="dashboard-nav-subitem" type="button" data-dashboard-page="settings" data-dashboard-search-terms="settings general website game security notifications legal preferences">Settings</button>
              <button class="dashboard-nav-subitem" type="button" data-dashboard-page="footer" data-dashboard-search-terms="footer policy management policies terms privacy guidelines how to play social media links">Footer</button>
            </div>
          </div>
        </nav>
        <div class="dashboard-sidebar-footer">
          <span class="dashboard-user-role"></span>
          <span class="dashboard-user-email"></span>
          <button class="dashboard-sidebar-install" type="button" data-admin-pwa-install>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m0 0 4-4m-4 4-4-4M5 17v3h14v-3"></path></svg>
            Install Admin App
          </button>
          <button class="dashboard-sign-out" type="button">Sign out</button>
        </div>
      </aside>

      <main class="dashboard-main">
        <header class="dashboard-topbar">
          <div class="dashboard-topbar-heading">
            <p class="dashboard-breadcrumb" id="dashboard-welcome">Welcome</p>
            <p class="dashboard-topbar-title" id="dashboard-page-title">Overview</p>
          </div>
          <nav class="dashboard-market-tabs" aria-label="Dashboard sections">
            <button class="dashboard-market-tab is-active" type="button" data-dashboard-page="overview">Overview</button>
            <button class="dashboard-market-tab" type="button" data-dashboard-page="customers">Customers</button>
            <button class="dashboard-market-tab" type="button" data-dashboard-page="orders">Activity</button>
            <button class="dashboard-market-tab" type="button" data-dashboard-page="planner">Planner</button>
          </nav>
          <div class="dashboard-topbar-actions">
            <div class="dashboard-search" role="search">
              <button class="dashboard-icon-button" id="dashboard-search-button" type="button" aria-label="Search dashboard" aria-expanded="false">
                <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6"></circle><path d="m16 16 5 5"></path></svg>
              </button>
              <div class="dashboard-search-panel" id="dashboard-search-panel" hidden>
                <input id="dashboard-search-input" type="search" placeholder="Search admin sections" autocomplete="off">
                <div id="dashboard-search-results"></div>
              </div>
            </div>
            <button class="dashboard-icon-button" id="dashboard-global-refresh" type="button" aria-label="Refresh current page" title="Refresh current page">
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M20 11a8 8 0 0 0-14.8-4L3 10m0-5v5h5M4 13a8 8 0 0 0 14.8 4L21 14m0 5v-5h-5"></path>
              </svg>
            </button>
            <button class="dashboard-clock" id="dashboard-clock" type="button" title="Current date and time" aria-label="Current date and time">
              <span data-dashboard-clock-time></span>
              <small data-dashboard-clock-date></small>
            </button>
            <button class="dashboard-icon-button" id="dashboard-theme-button" type="button" aria-label="Switch to light mode" title="Light or dark mode">
              <svg class="theme-icon-sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"></path></svg>
            </button>
            <div class="dashboard-notifications">
              <button
                class="dashboard-icon-button"
                id="dashboard-notifications-button"
                type="button"
                aria-label="Notifications"
                aria-controls="dashboard-notification-panel"
                aria-expanded="false"
                title="Notifications"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"></path>
                  <path d="M10 21h4"></path>
                </svg>
                <span class="dashboard-notification-badge" id="dashboard-notification-badge" hidden aria-hidden="true"></span>
              </button>
              <div class="dashboard-notification-popover" id="dashboard-notification-panel" hidden role="region" aria-label="Dashboard notifications">
                <p class="dashboard-eyebrow">DASHBOARD ACTIVITY</p>
                <p class="dashboard-notification-footnote">Orders, customer messages, reviews, and Planner activity.</p>
                <p id="dashboard-notification-message">Loading dashboard activity…</p>
                <ul class="dashboard-notification-list" id="dashboard-notification-list" hidden></ul>
                <div class="dashboard-notification-actions" data-notification-actions hidden>
                  <button type="button" class="policy-secondary-button" data-notification-clear-all>Clear all</button>
                </div>
                <p class="dashboard-notification-status" data-notification-status role="status" aria-live="polite"></p>
              </div>
            </div>
            <button
              class="dashboard-icon-button"
              id="dashboard-settings-button"
              type="button"
              aria-label="Open Communication & Announcements"
              title="Open Communication & Announcements"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M12.22 2h-.44a2 2 0 0 0-1.99 1.74l-.15 1.12a8 8 0 0 0-1.9 1.1l-1.08-.4a2 2 0 0 0-2.5.93l-.22.38a2 2 0 0 0 .52 2.6l.9.68a8 8 0 0 0 0 2.2l-.9.68a2 2 0 0 0-.52 2.6l.22.38a2 2 0 0 0 2.5.93l1.08-.4a8 8 0 0 0 1.9 1.1l.15 1.12A2 2 0 0 0 11.78 22h.44a2 2 0 0 0 1.99-1.74l.15-1.12a8 8 0 0 0 1.9-1.1l1.08.4a2 2 0 0 0 2.5-.93l.22-.38a2 2 0 0 0-.52-2.6l-.9-.68a8 8 0 0 0 0-2.2l.9-.68a2 2 0 0 0 .52-2.6l-.22-.38a2 2 0 0 0-2.5-.93l-1.08.4a8 8 0 0 0-1.9-1.1l-.15-1.12A2 2 0 0 0 12.22 2Z"></path>
                <circle cx="12" cy="12" r="3"></circle>
              </svg>
            </button>
            <span class="dashboard-role-badge"></span>
          </div>
        </header>

        <div class="dashboard-notification-toast" id="dashboard-notification-toast" hidden role="status" aria-live="polite">
          <div>
            <p class="dashboard-eyebrow">NEW DASHBOARD ACTIVITY</p>
            <p data-notification-toast-message></p>
          </div>
          <button type="button" data-notification-toast-dismiss>Dismiss</button>
        </div>

        <div class="dashboard-content" id="dashboard-overview-view">
          <section class="dashboard-heading">
            <div>
              <p class="dashboard-eyebrow" id="dashboard-overview-eyebrow">BUSINESS OVERVIEW</p>
              <h1 id="dashboard-welcome-heading">Welcome</h1>
              <p class="dashboard-subtitle" id="dashboard-overview-subtitle">JUDO business performance from connected customer, payment and subscription records.</p>
              <p class="dashboard-subtitle" id="dashboard-current-date"></p>
            </div>
            <div class="dashboard-filters">
              <label>
                <span>Date range</span>
                <select id="dashboard-period">
                  <option value="today">Today</option>
                  <option value="yesterday">Yesterday</option>
                  <option value="last7">Last 7 days</option>
                  <option value="last30" selected>Last 30 days</option>
                  <option value="thisMonth">This month</option>
                  <option value="lastMonth">Last month</option>
                  <option value="thisYear">This year</option>
                  <option value="custom">Custom range</option>
                </select>
              </label>
              <div class="dashboard-custom-range" id="dashboard-custom-range" hidden>
                <label><span>From</span><input id="dashboard-start-date" type="date"></label>
                <label><span>To</span><input id="dashboard-end-date" type="date"></label>
              </div>
              <button class="dashboard-refresh" id="dashboard-refresh" type="button">Refresh data</button>
            </div>
          </section>

          <p class="dashboard-notice" id="dashboard-notice" role="status" hidden></p>
          <p class="dashboard-live-status" id="dashboard-status" role="status" aria-live="polite"></p>
          <section class="dashboard-loading" id="dashboard-loading" aria-live="polite">
            <span class="dashboard-spinner" aria-hidden="true"></span>
            <p>Loading live dashboard data...</p>
          </section>
          <section class="dashboard-error" id="dashboard-error" hidden>
            <h2 id="dashboard-error-title">Dashboard data is unavailable</h2>
            <p id="dashboard-error-message"></p>
            <button class="dashboard-refresh" id="dashboard-retry" type="button">Try again</button>
          </section>

          <div class="dashboard-data" id="dashboard-data" hidden>
            <section class="dashboard-overview-panel" data-overview-panel="dashboard">
              <section class="dashboard-metrics" data-dashboard-metrics aria-label="Business summary"></section>
              <section class="dashboard-card" aria-labelledby="dashboard-actions-title">
                <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">SHORTCUTS</p><h2 id="dashboard-actions-title">Quick actions</h2></div></div>
                <div class="dashboard-quick-actions">
                  <button type="button" class="dashboard-action-link" data-dashboard-link="questions"><span>Add game card</span><small>Games</small></button>
                  <button type="button" class="dashboard-action-link" data-dashboard-link="coupons"><span>Create coupon</span><small>Coupons &amp; Offers</small></button>
                  <button type="button" class="dashboard-action-link" data-dashboard-link="orders"><span>View orders</span><small>Payment orders</small></button>
                  <button type="button" class="dashboard-action-link" data-dashboard-link="customers"><span>View customers</span><small>Customer records</small></button>
                  <button type="button" class="dashboard-action-link" data-dashboard-link="questions"><span>View reports</span><small>Games &amp; card reports</small></button>
                </div>
              </section>
              <div class="dashboard-panel-grid">
                <section class="dashboard-card" aria-labelledby="dashboard-activity-title">
                  <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">SELECTED PERIOD</p><h2 id="dashboard-activity-title">Recent activity</h2></div></div>
                  <div id="dashboard-activity"></div>
                </section>
                <section class="dashboard-card" aria-labelledby="dashboard-pending-title">
                  <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">ATTENTION</p><h2 id="dashboard-pending-title">Pending actions</h2></div></div>
                  <div id="dashboard-pending-actions"></div>
                </section>
              </div>
              <section class="dashboard-card dashboard-table-card" aria-labelledby="dashboard-orders-title">
                <div class="dashboard-card-heading">
                  <div><p class="dashboard-eyebrow">PAYMENT CHECKOUT RECORDS</p><h2 id="dashboard-orders-title">Recent orders</h2></div>
                  <span class="dashboard-data-note" id="dashboard-order-statuses"></span>
                </div>
                <div class="dashboard-table-wrap">
                  <table class="dashboard-table">
                    <thead><tr><th>Order ID</th><th>Customer</th><th>Plan</th><th>Amount</th><th>Status</th><th>Date</th></tr></thead>
                    <tbody id="dashboard-orders-body"></tbody>
                  </table>
                </div>
                <p class="dashboard-chart-empty" id="dashboard-orders-empty" hidden>No payment order records in this date range.</p>
              </section>
            </section>

            <section class="dashboard-overview-panel" data-overview-panel="analytics" hidden>
              <div class="analytics-range-summary">
                <p><span>Selected period</span><strong data-analytics-selected-range>Waiting for date filters…</strong></p>
                <div>
                  <label class="analytics-compare-toggle"><input type="checkbox" data-analytics-compare><span>Compare with previous period</span></label>
                  <div class="analytics-comparison-group" data-analytics-comparison-range hidden>
                    <p class="analytics-comparison-range">Previous period: <strong data-analytics-comparison-dates></strong></p>
                    <p class="analytics-comparison-note">Stage 1 shows the previous-period dates only; category metrics are not compared yet.</p>
                  </div>
                </div>
              </div>
              <p class="analytics-stage-note">Stage 1 refreshes the existing Business Overview data. Other categories are staged and do not show additional metrics yet.</p>
              <nav class="analytics-category-tabs" role="tablist" aria-label="Analytics categories">
                <button type="button" role="tab" id="analytics-tab-business-overview" aria-controls="analytics-panel-business-overview" aria-selected="true" tabindex="0" data-analytics-tab="business-overview">Business Overview</button>
                <button type="button" role="tab" id="analytics-tab-sales-revenue" aria-controls="analytics-panel-sales-revenue" aria-selected="false" tabindex="-1" data-analytics-tab="sales-revenue">Sales &amp; Revenue Analytics</button>
                <button type="button" role="tab" id="analytics-tab-customers" aria-controls="analytics-panel-customers" aria-selected="false" tabindex="-1" data-analytics-tab="customers">Customer Analytics</button>
                <button type="button" role="tab" id="analytics-tab-subscriptions" aria-controls="analytics-panel-subscriptions" aria-selected="false" tabindex="-1" data-analytics-tab="subscriptions">Subscription Analytics</button>
                <button type="button" role="tab" id="analytics-tab-products" aria-controls="analytics-panel-products" aria-selected="false" tabindex="-1" data-analytics-tab="products">Product Analytics</button>
                <button type="button" role="tab" id="analytics-tab-games" aria-controls="analytics-panel-games" aria-selected="false" tabindex="-1" data-analytics-tab="games">Game Analytics</button>
                <button type="button" role="tab" id="analytics-tab-coupons" aria-controls="analytics-panel-coupons" aria-selected="false" tabindex="-1" data-analytics-tab="coupons">Coupons &amp; Offers Analytics</button>
              </nav>
              <section id="analytics-panel-business-overview" role="tabpanel" aria-labelledby="analytics-tab-business-overview" data-analytics-panel="business-overview">
                <p class="analytics-stage-note">Existing verified revenue, customer registration and subscription summaries use the dashboard’s current connected data sources.</p>
                <section class="dashboard-card dashboard-revenue-card" aria-labelledby="dashboard-revenue-title">
                  <div class="dashboard-card-heading">
                    <div><p class="dashboard-eyebrow">VERIFIED PAYMENT RECORDS</p><h2 id="dashboard-revenue-title">Revenue overview</h2></div>
                    <label class="dashboard-chart-interval"><span>Chart interval</span>
                      <select id="dashboard-chart-interval">
                        <option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="yearly">Yearly</option>
                      </select>
                    </label>
                  </div>
                  <p class="dashboard-chart-empty" id="dashboard-chart-empty" hidden>No captured payments or processed refunds are recorded in this period.</p>
                  <svg class="dashboard-revenue-chart" id="dashboard-revenue-chart" role="img"></svg>
                </section>
                <div class="dashboard-panel-grid analytics-overview-grid">
                  <section class="dashboard-card" aria-labelledby="dashboard-growth-title">
                    <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">CUSTOMER ANALYTICS</p><h2 id="dashboard-growth-title">Registration trends</h2></div></div>
                    <div id="dashboard-customer-growth"></div>
                  </section>
                  <section class="dashboard-card" aria-labelledby="dashboard-customers-title">
                    <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">SELECTED PERIOD</p><h2 id="dashboard-customers-title">New registrations</h2></div></div>
                    <div id="dashboard-customers"></div>
                  </section>
                  <section class="dashboard-card" aria-labelledby="dashboard-subscriptions-title">
                    <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">PLAN DISTRIBUTION</p><h2 id="dashboard-subscriptions-title">Subscriptions by plan</h2></div></div>
                    <div id="dashboard-subscription-plans"></div>
                  </section>
                  <section class="dashboard-card" aria-labelledby="dashboard-expiring-title">
                    <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">NEXT 30 DAYS</p><h2 id="dashboard-expiring-title">Expiring subscriptions</h2></div></div>
                    <div id="dashboard-expiring"></div>
                  </section>
                  <section class="dashboard-card" aria-labelledby="dashboard-unavailable-title">
                    <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">DATA AVAILABILITY</p><h2 id="dashboard-unavailable-title">Not currently recorded</h2></div></div>
                    <p class="dashboard-data-note">Game sessions, active customer activity, pending subscription states and fulfillment states are not stored by the existing application. Support messages also have no resolved/unresolved state, so unresolved complaints cannot be counted reliably.</p>
                  </section>
                </div>
              </section>
              <section id="analytics-panel-sales-revenue" role="tabpanel" aria-labelledby="analytics-tab-sales-revenue" data-analytics-panel="sales-revenue" hidden>
                <article class="dashboard-card analytics-stage-placeholder"><p class="dashboard-eyebrow">STAGE 3</p><h2>Sales &amp; Revenue Analytics</h2><p>Detailed payment, refund and plan reporting is not part of Stage 1. No additional metrics are shown yet.</p></article>
              </section>
              <section id="analytics-panel-customers" role="tabpanel" aria-labelledby="analytics-tab-customers" data-analytics-panel="customers" hidden>
                <article class="dashboard-card analytics-stage-placeholder"><p class="dashboard-eyebrow">STAGE 4</p><h2>Customer Analytics</h2><p>Retention, activity and lifetime-value metrics will be shown only where the existing records support them.</p></article>
              </section>
              <section id="analytics-panel-subscriptions" role="tabpanel" aria-labelledby="analytics-tab-subscriptions" data-analytics-panel="subscriptions" hidden>
                <article class="dashboard-card analytics-stage-placeholder"><p class="dashboard-eyebrow">STAGE 5</p><h2>Subscription Analytics</h2><p>Detailed subscription history and conversion metrics are not part of Stage 1.</p></article>
              </section>
              <section id="analytics-panel-products" role="tabpanel" aria-labelledby="analytics-tab-products" data-analytics-panel="products" hidden>
                <article class="dashboard-card analytics-stage-placeholder"><p class="dashboard-eyebrow">STAGE 6</p><h2>Product Analytics</h2><p>Product inventory and sales analytics will be shown only if actual product and stock records are available.</p></article>
              </section>
              <section id="analytics-panel-games" role="tabpanel" aria-labelledby="analytics-tab-games" data-analytics-panel="games" hidden>
                <article class="dashboard-card analytics-stage-placeholder"><p class="dashboard-eyebrow">STAGE 7</p><h2>Game Analytics</h2><p>Game sessions, duration, completion and abandonment are not currently recorded. No gameplay metrics are fabricated.</p></article>
              </section>
              <section id="analytics-panel-coupons" role="tabpanel" aria-labelledby="analytics-tab-coupons" data-analytics-panel="coupons" hidden>
                <article class="dashboard-card analytics-stage-placeholder"><p class="dashboard-eyebrow">STAGE 8</p><h2>Coupons &amp; Offers Analytics</h2><p>Coupon and referral performance will be connected to verified redemptions and purchases in a later stage.</p></article>
              </section>
            </section>
          </div>

          ${role === "owner" || role === "admin" ? `
            <section class="dashboard-card planner-overview-card" data-planner-overview aria-labelledby="planner-overview-title">
              <div class="dashboard-card-heading planner-overview-heading">
                <div><p class="dashboard-eyebrow">SHARED SCHEDULE</p><h2 id="planner-overview-title">Planner calendar</h2></div>
                <button type="button" class="policy-secondary-button" data-planner-open>Open Planner</button>
              </div>
              <div class="planner-overview-layout">
                <div class="planner-overview-calendar">
                  <div class="planner-calendar-heading">
                    <h3 data-planner-overview-month></h3>
                    <div class="planner-calendar-nav">
                      <button type="button" data-planner-overview-prev aria-label="Previous month">‹</button>
                      <button type="button" data-planner-overview-next aria-label="Next month">›</button>
                    </div>
                  </div>
                  <div class="planner-calendar-grid" data-planner-overview-grid aria-label="Planner dates"></div>
                </div>
                <div class="planner-overview-events">
                  <h3 data-planner-overview-date></h3>
                  <p class="planner-overview-status" data-planner-overview-status role="status" aria-live="polite">Loading shared Planner items…</p>
                  <ul class="planner-overview-event-list" data-planner-overview-events></ul>
                </div>
              </div>
            </section>
          ` : ""}
        </div>
        <section class="dashboard-manager-view footer-management-view" id="dashboard-footer-view" hidden>
          <div class="question-management-tabs footer-management-tabs" role="tablist" aria-label="Footer management">
            <button class="question-management-tab is-active" id="footer-policy-tab" type="button" role="tab" data-footer-tab="policies" aria-selected="true" aria-controls="dashboard-policy-view">Policy Management</button>
            <button class="question-management-tab" id="footer-social-tab" type="button" role="tab" data-footer-tab="social" aria-selected="false" aria-controls="dashboard-social-view">Social Media</button>
          </div>
          <section class="footer-management-panel" id="dashboard-policy-view" role="tabpanel" aria-labelledby="footer-policy-tab"></section>
          <section class="footer-management-panel" id="dashboard-social-view" role="tabpanel" aria-labelledby="footer-social-tab" hidden></section>
        </section>
        <section class="dashboard-manager-view" id="dashboard-coupons-view" hidden></section>
        <section class="dashboard-manager-view" id="dashboard-questions-view" hidden></section>
        <section class="dashboard-manager-view" id="dashboard-payments-view" hidden></section>
        <section class="dashboard-manager-view" id="dashboard-reviews-view" hidden></section>
        <section class="dashboard-manager-view" id="dashboard-messages-view" hidden></section>
        <section class="dashboard-manager-view" id="dashboard-customers-view" hidden></section>
        <section class="dashboard-manager-view" id="dashboard-orders-view" hidden></section>
        <section class="dashboard-manager-view" id="dashboard-subscriptions-view" hidden></section>
        <section class="dashboard-manager-view" id="dashboard-settings-view" hidden></section>
        <section class="dashboard-manager-view" id="dashboard-communications-view" hidden></section>
        <section class="dashboard-manager-view" id="dashboard-finance-view" hidden></section>
        <section class="dashboard-manager-view" id="dashboard-planner-view" hidden></section>
        <section class="dashboard-manager-view" id="dashboard-system-health-view" hidden></section>
        <section class="dashboard-placeholder" id="dashboard-placeholder" aria-labelledby="dashboard-placeholder-title" hidden>
            <p class="dashboard-eyebrow">JUDO ADMINISTRATION</p>
            <h1 id="dashboard-placeholder-title"></h1>
            <p id="dashboard-placeholder-description">This section will be available in a future stage. No controls or sample records are shown here.</p>
        </section>
      </main>
    </div>
  `;

  root.querySelector(".dashboard-user-role").textContent = role;
  root.querySelector(".dashboard-user-email").textContent = user.email || "Administrator";
  root.querySelector(".dashboard-role-badge").textContent = role;
  const safeDisplayName = typeof displayName === "string" ? displayName.trim().slice(0, 80) : "";
  const accountName = user.displayName || user.email?.split("@")[0] || "Admin";
  const welcomeName = safeDisplayName || accountName;
  root.querySelector("#dashboard-welcome").textContent = `Welcome, ${welcomeName}`;
  root.querySelector("#dashboard-welcome-heading").textContent = `Welcome, ${welcomeName}`;

  const periodSelect = root.querySelector("#dashboard-period");
  const chartIntervalSelect = root.querySelector("#dashboard-chart-interval");
  const overviewView = root.querySelector("#dashboard-overview-view");
  const overviewEyebrow = root.querySelector("#dashboard-overview-eyebrow");
  const overviewSubtitle = root.querySelector("#dashboard-overview-subtitle");
  const overviewWelcomeHeading = root.querySelector("#dashboard-welcome-heading");
  const dashboardRefreshButton = root.querySelector("#dashboard-refresh");
  const dashboardErrorHeading = root.querySelector("#dashboard-error-title");
  const analyticsManager = initializeAnalyticsManagement(
    root.querySelector('[data-overview-panel="analytics"]'),
  );
  const placeholder = root.querySelector("#dashboard-placeholder");
  const footerView = root.querySelector("#dashboard-footer-view");
  const footerTabs = [...root.querySelectorAll("[data-footer-tab]")];
  const policyView = root.querySelector("#dashboard-policy-view");
  const socialView = root.querySelector("#dashboard-social-view");
  const couponsView = root.querySelector("#dashboard-coupons-view");
  const questionsView = root.querySelector("#dashboard-questions-view");
  const paymentsView = root.querySelector("#dashboard-payments-view");
  const reviewsView = root.querySelector("#dashboard-reviews-view");
  const messagesView = root.querySelector("#dashboard-messages-view");
  const customersView = root.querySelector("#dashboard-customers-view");
  const ordersView = root.querySelector("#dashboard-orders-view");
  const subscriptionsView = root.querySelector("#dashboard-subscriptions-view");
  const settingsView = root.querySelector("#dashboard-settings-view");
  const communicationsView = root.querySelector("#dashboard-communications-view");
  const financeView = root.querySelector("#dashboard-finance-view");
  const plannerView = root.querySelector("#dashboard-planner-view");
  const systemHealthView = root.querySelector("#dashboard-system-health-view");
  const pageTitle = root.querySelector("#dashboard-page-title");
  const placeholderTitle = root.querySelector("#dashboard-placeholder-title");
  const navItems = [...root.querySelectorAll("[data-dashboard-page]")];
  const clockTime = root.querySelector("[data-dashboard-clock-time]");
  const clockDate = root.querySelector("[data-dashboard-clock-date]");
  const searchButton = root.querySelector("#dashboard-search-button");
  const searchPanel = root.querySelector("#dashboard-search-panel");
  const searchInput = root.querySelector("#dashboard-search-input");
  const searchResults = root.querySelector("#dashboard-search-results");
  const searchActions = searchButton?.closest(".dashboard-topbar-actions");
  let searchCloseTimer;
  const themeButton = root.querySelector("#dashboard-theme-button");

  function updateClock() {
    const now = new Date();
    if (clockTime) {
      clockTime.textContent = new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit" }).format(now);
    }
    if (clockDate) {
      clockDate.textContent = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" }).format(now);
    }
  }
  updateClock();
  window.setInterval(updateClock, 30_000);

  function setSearchOpen(isOpen) {
    if (!searchButton || !searchPanel) {
      return;
    }

    window.clearTimeout(searchCloseTimer);
    searchButton.setAttribute("aria-expanded", String(isOpen));
    if (isOpen) {
      searchActions?.classList.add("is-search-open");
      searchPanel.hidden = false;
      window.requestAnimationFrame(() => {
        if (searchButton.getAttribute("aria-expanded") === "true") {
          searchPanel.classList.add("is-open");
        }
      });
      searchInput?.focus();
      return;
    }

    searchPanel.classList.remove("is-open");
    searchCloseTimer = window.setTimeout(() => {
      if (searchButton.getAttribute("aria-expanded") === "false") {
        searchPanel.hidden = true;
        searchActions?.classList.remove("is-search-open");
      }
    }, 220);
  }

  searchButton?.addEventListener("click", () => {
    setSearchOpen(searchButton.getAttribute("aria-expanded") !== "true");
  });
  searchInput?.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      setSearchOpen(false);
      searchButton?.focus();
    }
  });

  function renderSearchResults(term) {
    const normalized = term.trim().toLowerCase();
    const uniqueNavItems = [...new Map(
      [...root.querySelectorAll(".dashboard-nav-item")].map((item) => [item.dataset.dashboardPage, item]),
    ).values()];
    const matches = normalized
      ? uniqueNavItems.filter((item) => (
        `${item.textContent.trim()} ${item.dataset.dashboardSearchTerms || ""}`
          .toLowerCase()
          .includes(normalized)
      ))
      : [];
    searchResults.replaceChildren();
    for (const item of matches) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = item.dataset.dashboardSearchLabel || item.textContent.trim();
      button.addEventListener("click", () => {
        setSearchOpen(false);
        item.click();
      });
      searchResults.append(button);
    }
  }
  searchInput?.addEventListener("input", () => renderSearchResults(searchInput.value));
  renderSearchResults("");

  const dashboardShell = root.querySelector(".dashboard-shell");
  const savedTheme = localStorage.getItem("judo-admin-theme");
  if (savedTheme === "light") {
    dashboardShell.classList.add("is-light-theme");
  }
  themeButton?.setAttribute("aria-label", savedTheme === "light" ? "Switch to dark mode" : "Switch to light mode");
  themeButton?.addEventListener("click", () => {
    const isLight = dashboardShell.classList.toggle("is-light-theme");
    localStorage.setItem("judo-admin-theme", isLight ? "light" : "dark");
    themeButton.setAttribute("aria-label", isLight ? "Switch to dark mode" : "Switch to light mode");
  });
  const customRange = root.querySelector("#dashboard-custom-range");
  const startDate = root.querySelector("#dashboard-start-date");
  const endDate = root.querySelector("#dashboard-end-date");
  const loading = root.querySelector("#dashboard-loading");
  const errorPanel = root.querySelector("#dashboard-error");
  const errorMessage = root.querySelector("#dashboard-error-message");
  const dataPanel = root.querySelector("#dashboard-data");
  const status = root.querySelector("#dashboard-status");
  const notificationButton = root.querySelector("#dashboard-notifications-button");
  const notificationPanel = root.querySelector("#dashboard-notification-panel");
  const notificationMessage = root.querySelector("#dashboard-notification-message");
  const notificationList = root.querySelector("#dashboard-notification-list");
  const notificationBadge = root.querySelector("#dashboard-notification-badge");
  const notificationActions = root.querySelector("[data-notification-actions]");
  const notificationStatus = root.querySelector("[data-notification-status]");
  const notificationClearAll = root.querySelector("[data-notification-clear-all]");
  const notificationToast = root.querySelector("#dashboard-notification-toast");
  const notificationToastMessage = root.querySelector("[data-notification-toast-message]");
  const notificationToastDismiss = root.querySelector("[data-notification-toast-dismiss]");
  document.body.append(notificationToast);
  let requestNumber = 0;
  let previousNotificationKeys = null;
  let notificationToastTimeout = null;
  let latestDashboardData = null;
  let adminNotificationEvents = [];
  const summaryReadStorageKey = `judo-admin-summary-notification-read:${user.uid}`;
  let readSummaryNotificationKeys = new Set();
  try {
    const storedKeys = JSON.parse(localStorage.getItem(summaryReadStorageKey) || "[]");
    if (Array.isArray(storedKeys)) {
      readSummaryNotificationKeys = new Set(storedKeys.filter((key) => typeof key === "string").slice(-200));
    }
  } catch (error) {
    console.error("Could not read dashboard notification state.", error);
  }
  let notificationEventsLoaded = false;
  let policyInitialized = false;
  let socialInitialized = false;
  let footerActiveTab = "policies";
  let couponsInitialized = false;
  let questionsInitialized = false;
  let paymentsInitialized = false;
  let reviewsInitialized = false;
  let messagesInitialized = false;
  let customersInitialized = false;
  let ordersInitialized = false;
  let subscriptionsInitialized = false;
  let settingsInitialized = false;
  let settingsCanLeave = () => true;
  let communicationsInitialized = false;
  let communicationsCanLeave = () => true;
  const initialHashPage = window.location.hash.slice(1);
  let activePage = ["footer-social", "social", "policies"].includes(initialHashPage)
    ? "footer"
    : initialHashPage || "overview-dashboard";
  let financeInitialized = false;
  let plannerInitialized = false;
  let systemHealthInitialized = false;
  let systemHealthAlertCount = 0;
  function updateSystemHealthAlerts(count) {
    systemHealthAlertCount = count;
    if (!latestDashboardData) return;
    const rendered = renderNotifications(
      root,
      latestDashboardData,
      adminNotificationEvents,
      readSummaryNotificationKeys,
      systemHealthAlertCount,
    );
    previousNotificationKeys = new Set(rendered.map(summaryNotificationKey));
  }
  let refreshPlannerOverview = null;

  function parkNotificationToast() {
    notificationToast.hidden = true;
    if (root.isConnected) {
      root.append(notificationToast);
    } else {
      notificationToast.remove();
    }
  }

  function showNotificationToast(message) {
    notificationToastMessage.textContent = message;
    document.body.append(notificationToast);
    notificationToast.hidden = false;
    window.clearTimeout(notificationToastTimeout);
    notificationToastTimeout = window.setTimeout(parkNotificationToast, 7000);
  }

  async function refreshAdminNotifications() {
    if (role !== "owner" && role !== "admin") return;
    try {
      const result = await requestAdminWorker(user, "/v1/admin/notifications");
      if (!Array.isArray(result.notifications)
        || result.notifications.some((event) => !event
          || typeof event.id !== "string"
          || typeof event.title !== "string"
          || typeof event.message !== "string"
          || typeof event.targetPage !== "string"
          || typeof event.read !== "boolean")) {
        throw new Error("Admin notifications returned an invalid response.");
      }
      const currentIds = new Set(adminNotificationEvents.map((event) => event.id));
      const newEvents = notificationEventsLoaded
        ? result.notifications.filter((event) => !currentIds.has(event.id) && !event.read)
        : [];
      adminNotificationEvents = result.notifications;
      notificationEventsLoaded = true;
      if (latestDashboardData) {
        const rendered = renderNotifications(
          root,
          latestDashboardData,
          adminNotificationEvents,
          readSummaryNotificationKeys,
          systemHealthAlertCount,
        );
        previousNotificationKeys = new Set(rendered.map((event) => (
          `${event.page}\u0000${event.title}\u0000${event.detail}`
        )));
      }
      if (newEvents.length > 0) {
        const first = newEvents[0];
        showNotificationToast(newEvents.length === 1
          ? `${first.title}: ${first.message}`
          : `${newEvents.length} new admin notifications. ${first.title}: ${first.message}`);
      }
    } catch (error) {
      console.error("Could not load admin notifications.", error);
    }
  }

  async function clearAllNotifications() {
    const notifications = latestDashboardData
      ? renderNotifications(root, latestDashboardData, adminNotificationEvents, readSummaryNotificationKeys, systemHealthAlertCount)
      : [];
    if (!notifications.length) return;
    const ids = [...new Set(notifications
      .map((notification) => notification.id)
      .filter((id) => typeof id === "string" && id.length > 0))];
    const summaryKeys = notifications
      .filter((notification) => !notification.id)
      .map(summaryNotificationKey);

    notificationStatus.textContent = "Clearing notifications...";
    notificationStatus.dataset.state = "";
    notificationClearAll.disabled = true;
    try {
      for (let offset = 0; offset < ids.length; offset += 50) {
        await requestAdminWorker(user, "/v1/admin/notifications/read", {
          method: "POST",
          body: { ids: ids.slice(offset, offset + 50) },
        });
      }
      for (const key of summaryKeys) readSummaryNotificationKeys.add(key);
      let summaryStateSaved = true;
      try {
        localStorage.setItem(
          summaryReadStorageKey,
          JSON.stringify([...readSummaryNotificationKeys].slice(-200)),
        );
      } catch (error) {
        console.error("Could not save dashboard notification state.", error);
        summaryStateSaved = false;
      }
      const readIds = new Set(ids);
      adminNotificationEvents = adminNotificationEvents.map((event) => (
        readIds.has(event.id) ? { ...event, read: true } : event
      ));
      if (latestDashboardData) {
        const rendered = renderNotifications(
          root,
          latestDashboardData,
          adminNotificationEvents,
          readSummaryNotificationKeys,
          systemHealthAlertCount,
        );
        previousNotificationKeys = new Set(rendered.map(summaryNotificationKey));
      }
      notificationStatus.textContent = summaryStateSaved
        ? "All notifications cleared. Activity history has been kept."
        : "Notifications cleared for now, but summary alerts may return after you refresh.";
      notificationStatus.dataset.state = summaryStateSaved ? "success" : "error";
    } catch (error) {
      console.error("Could not clear admin notifications.", error);
      await refreshAdminNotifications();
      notificationStatus.textContent = error instanceof Error ? error.message : "Notifications could not be cleared.";
      notificationStatus.dataset.state = "error";
    } finally {
      notificationClearAll.disabled = notificationActions.hidden;
    }
  }

  async function markPageNotificationsRead(page) {
    if (typeof page !== "string") return;
    let updatedSummary = false;
    if (latestDashboardData) {
      const currentNotifications = renderNotifications(
        root,
        latestDashboardData,
        adminNotificationEvents,
        readSummaryNotificationKeys,
        systemHealthAlertCount,
      );
      for (const notification of currentNotifications) {
        if (notification.page === page && !notification.id) {
          readSummaryNotificationKeys.add(summaryNotificationKey(notification));
          updatedSummary = true;
        }
      }
      if (updatedSummary) {
        try {
          localStorage.setItem(
            summaryReadStorageKey,
            JSON.stringify([...readSummaryNotificationKeys].slice(-200)),
          );
        } catch (error) {
          console.error("Could not save dashboard notification state.", error);
        }
      }
    }

    const unreadIds = adminNotificationEvents
      .filter((event) => event.targetPage === page && !event.read)
      .map((event) => event.id);
    if (unreadIds.length) {
      try {
        await requestAdminWorker(user, "/v1/admin/notifications/read", {
          method: "POST",
          body: { ids: unreadIds },
        });
        adminNotificationEvents.forEach((event) => {
          if (unreadIds.includes(event.id)) event.read = true;
        });
      } catch (error) {
        console.error("Admin notifications could not be marked as read.", error);
        status.textContent = "Notifications could not be marked as read. Retry from the notification panel.";
        status.dataset.state = "error";
      }
    }
    if (latestDashboardData) {
      const rendered = renderNotifications(
        root,
        latestDashboardData,
        adminNotificationEvents,
        readSummaryNotificationKeys,
        systemHealthAlertCount,
      );
      previousNotificationKeys = new Set(rendered.map(summaryNotificationKey));
    }
  }

  const today = new Date();
  const defaultStart = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29);
  startDate.value = localDateInputValue(defaultStart);
  endDate.value = localDateInputValue(today);
  startDate.max = localDateInputValue(today);
  endDate.max = localDateInputValue(today);
  root.querySelector("#dashboard-current-date").textContent = new Intl.DateTimeFormat("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(today);

  async function load() {
    const currentRequest = ++requestNumber;
    loading.hidden = false;
    errorPanel.hidden = true;
    dataPanel.hidden = true;
    status.textContent = activePage === "overview-analytics"
      ? "Refreshing analytics data..."
      : "Refreshing live data...";

    try {
      const filters = getDashboardFilters(periodSelect.value, startDate.value, endDate.value, chartIntervalSelect.value);
      analyticsManager.updateDateRange(filters);
      const result = await getOverview(filters);
      if (currentRequest !== requestNumber) {
        return;
      }
      latestDashboardData = result;
      const notifications = renderDashboardData(
        root,
        result,
        filters,
        adminNotificationEvents,
        readSummaryNotificationKeys,
        systemHealthAlertCount,
      );
      if (role === "owner" || role === "admin") {
        void getOpenSystemHealthAlertCount()
          .then(updateSystemHealthAlerts)
          .catch((error) => console.error("Could not load system-health alert count.", error?.code || "unknown"));
      }
      const currentNotificationKeys = new Set(
        notifications.map((notification) => `${notification.page}\u0000${notification.title}\u0000${notification.detail}`),
      );
      const newNotifications = previousNotificationKeys
        ? notifications.filter((notification) => !previousNotificationKeys.has(
          `${notification.page}\u0000${notification.title}\u0000${notification.detail}`,
        ))
        : [];
      previousNotificationKeys = currentNotificationKeys;
      if (newNotifications.length) {
        const firstNotification = newNotifications[0];
        showNotificationToast(newNotifications.length === 1
          ? `${firstNotification.title}: ${firstNotification.detail}`
          : `${newNotifications.length} new alerts. ${firstNotification.title}: ${firstNotification.detail}`);
      }
      loading.hidden = true;
      dataPanel.hidden = false;
      status.textContent = `Updated ${new Intl.DateTimeFormat("en-IN", {
        hour: "numeric",
        minute: "2-digit",
      }).format(new Date(result.generatedAt))}.`;
    } catch (error) {
      if (currentRequest !== requestNumber) {
        return;
      }
      console.error("Could not load JUDO dashboard data.", error);
      loading.hidden = true;
      dataPanel.hidden = true;
      errorPanel.hidden = false;
      errorMessage.textContent = getLoadErrorMessage(error);
      status.textContent = "";
      notificationMessage.textContent = "Dashboard activity could not be loaded. Retry the dashboard refresh.";
      notificationMessage.hidden = false;
      notificationList.replaceChildren();
      notificationList.hidden = true;
      notificationBadge.hidden = true;
      notificationButton.setAttribute("aria-label", "Notifications unavailable");
    }
  }

  periodSelect.addEventListener("change", () => {
    customRange.hidden = periodSelect.value !== "custom";
    void load();
  });
  startDate.addEventListener("change", () => void load());
  endDate.addEventListener("change", () => void load());
  chartIntervalSelect.addEventListener("change", () => void load());
  dashboardRefreshButton.addEventListener("click", () => void load());
  root.querySelector("#dashboard-retry").addEventListener("click", () => void load());
  root.querySelector(".dashboard-sign-out").addEventListener("click", onSignOut);
  function activateFooterTab(tab) {
    if (tab !== "policies" && tab !== "social") return;
    footerActiveTab = tab;
    const isPolicyTab = tab === "policies";
    footerTabs.forEach((button) => {
      const isSelected = button.dataset.footerTab === tab;
      button.classList.toggle("is-active", isSelected);
      button.setAttribute("aria-selected", String(isSelected));
    });
    policyView.hidden = !isPolicyTab;
    socialView.hidden = isPolicyTab;
    void markPageNotificationsRead(tab);

    if (isPolicyTab && !policyInitialized) {
      initializePolicyManagement(policyView, { role, user });
      policyInitialized = true;
    } else if (!isPolicyTab && !socialInitialized) {
      initializeSocialMediaManagement(socialView, { role, user });
      socialInitialized = true;
    }

    const currentUrl = new URL(window.location.href);
    currentUrl.hash = tab === "social" ? "footer-social" : "footer";
    window.history.replaceState(null, "", currentUrl);
  }
  footerTabs.forEach((button) => {
    button.addEventListener("click", () => activateFooterTab(button.dataset.footerTab));
  });
  notificationButton.addEventListener("click", () => {
    notificationPanel.hidden = !notificationPanel.hidden;
    notificationButton.setAttribute("aria-expanded", String(!notificationPanel.hidden));
    if (!notificationPanel.hidden) {
      void refreshAdminNotifications();
    }
  });
  notificationToastDismiss.addEventListener("click", () => {
    window.clearTimeout(notificationToastTimeout);
    parkNotificationToast();
  });
  notificationList.addEventListener("click", (event) => {
    const action = event.target.closest("[data-notification-page]");
    if (!action) {
      return;
    }
    notificationPanel.hidden = true;
    notificationButton.setAttribute("aria-expanded", "false");
    const notificationPage = action.dataset.notificationPage;
    const targetPage = navItems.find((item) => item.dataset.dashboardPage === notificationPage)
      || (notificationPage === "policies" || notificationPage === "social"
        ? navItems.find((item) => item.dataset.dashboardPage === "footer")
        : null);
    targetPage?.click();
    if (notificationPage === "policies" || notificationPage === "social") {
      activateFooterTab(notificationPage);
    }
  });
  notificationClearAll.addEventListener("click", () => void clearAllNotifications());
  root.addEventListener("click", (event) => {
    const link = event.target.closest("[data-dashboard-link]");
    if (!link || link.disabled) return;
    const target = navItems.find((item) => item.dataset.dashboardPage === link.dataset.dashboardLink);
    target?.click();
  });
  root.querySelector("#dashboard-global-refresh").addEventListener("click", () => {
    const activePage = navItems.find((item) => (
      item.classList.contains("is-active")
      && item.dataset.dashboardPage.startsWith("overview-")
    ))?.dataset.dashboardPage
      || navItems.find((item) => item.classList.contains("is-active"))?.dataset.dashboardPage;
    if (activePage) {
      const currentUrl = new URL(window.location.href);
      currentUrl.hash = activePage === "footer" && footerActiveTab === "social"
        ? "footer-social"
        : activePage;
      window.history.replaceState(null, "", currentUrl);
    }
    window.location.reload();
  });
  root.querySelector("#dashboard-settings-button").addEventListener("click", () => {
    root.querySelector('[data-dashboard-page="settings"]').click();
  });
  navItems.forEach((item) => {
    item.addEventListener("click", () => {
      const page = item.dataset.dashboardPage;
      if (page !== activePage) {
        if (activePage === "settings" && !settingsCanLeave()) return;
        if (activePage === "communications" && !communicationsCanLeave()) return;
      }
      activePage = page;
      void markPageNotificationsRead(page);
      const isOverview = ["overview", "overview-dashboard", "overview-analytics"].includes(page);
      const isAnalytics = page === "overview-analytics";
      const isFooter = page === "footer";
      overviewEyebrow.textContent = isAnalytics ? "JUDO ANALYTICS" : "BUSINESS OVERVIEW";
      overviewWelcomeHeading.textContent = isAnalytics ? "Analytics" : `Welcome, ${welcomeName}`;
      overviewSubtitle.textContent = isAnalytics
        ? "Explore verified business information by category. Additional analytics will be added in stages."
        : "JUDO business performance from connected customer, payment and subscription records.";
      dashboardRefreshButton.textContent = isAnalytics ? "Refresh analytics" : "Refresh data";
      dashboardErrorHeading.textContent = isAnalytics ? "Analytics data is unavailable" : "Dashboard data is unavailable";
      navItems.forEach((navItem) => {
        const navPage = navItem.dataset.dashboardPage;
        const isCurrent = navPage === page
          || (navPage === "overview" && isOverview)
          || (navPage === "overview-dashboard" && (page === "overview" || page === "overview-dashboard"));
        navItem.classList.toggle("is-active", isCurrent);
        if (navPage === "overview" && isOverview) {
          navItem.removeAttribute("aria-current");
          return;
        }
        if (isCurrent) {
          navItem.setAttribute("aria-current", "page");
        } else {
          navItem.removeAttribute("aria-current");
        }
      });

      pageTitle.textContent = isAnalytics ? "Analytics" : isOverview ? "Dashboard" : item.textContent.trim();
      const isCoupons = page === "coupons";
      const isQuestions = page === "questions";
      const isPayments = page === "payments";
      const isReviews = page === "reviews";
      const isMessages = page === "messages";
      const isCustomers = page === "customers";
      const isOrders = page === "orders";
      const isSubscriptions = page === "subscriptions";
      const isSettings = page === "settings";
      const isCommunications = page === "communications";
      const isFinance = page === "finance";
      const isPlanner = page === "planner";
      const isSystemHealth = page === "system-health";
      overviewView.hidden = !isOverview;
      root.querySelectorAll("[data-overview-panel]").forEach((panel) => {
        panel.hidden = panel.dataset.overviewPanel !== (isAnalytics ? "analytics" : "dashboard");
      });
      footerView.hidden = !isFooter;
      couponsView.hidden = !isCoupons;
      questionsView.hidden = !isQuestions;
      paymentsView.hidden = !isPayments;
      reviewsView.hidden = !isReviews;
      messagesView.hidden = !isMessages;
      customersView.hidden = !isCustomers;
      ordersView.hidden = !isOrders;
      subscriptionsView.hidden = !isSubscriptions;
      settingsView.hidden = !isSettings;
      communicationsView.hidden = !isCommunications;
      financeView.hidden = !isFinance;
      plannerView.hidden = !isPlanner;
      systemHealthView.hidden = !isSystemHealth;
      placeholder.hidden = isOverview || isFooter || isCoupons || isQuestions || isPayments || isReviews || isMessages || isCustomers || isOrders || isSubscriptions || isSettings || isCommunications || isFinance || isPlanner || isSystemHealth;
      const currentUrl = new URL(window.location.href);
      currentUrl.hash = isFooter && footerActiveTab === "social" ? "footer-social" : page;
      window.history.replaceState(null, "", currentUrl);
      if (isOverview) {
        refreshPlannerOverview?.();
        void load();
        return;
      }

      requestNumber += 1;
      if (isFooter) {
        activateFooterTab(footerActiveTab);
        return;
      }
      if (isCoupons) {
        if (!couponsInitialized) {
          initializeCouponOfferManagement(couponsView, { role, user });
          couponsInitialized = true;
        }
        return;
      }
      if (isQuestions) {
        if (!questionsInitialized) {
          initializeQuestionManagement(questionsView, { role, user });
          questionsInitialized = true;
        }
        return;
      }
      if (isPayments) {
        if (!paymentsInitialized) {
          initializePaymentsManagement(paymentsView, { user, getPayments });
          paymentsInitialized = true;
        }
        return;
      }
      if (isReviews) {
        if (!reviewsInitialized) {
          initializeReviewsManagement(reviewsView, {
            user,
            role,
            getReviews,
            sendReviewReply,
            deleteReviews: (ids) => requestAdminWorker(user, "/v1/admin/reviews", {
              method: "DELETE",
              body: { ids },
            }),
          });
          reviewsInitialized = true;
        }
        return;
      }
      if (isMessages) {
        if (!messagesInitialized) {
          initializeSupportMessagesManagement(messagesView, {
            loadMessages: (filters) => {
              const query = new URLSearchParams(filters).toString();
              return requestAdminWorker(user, `/v1/admin/support-messages${query ? `?${query}` : ""}`);
            },
            loadMessage: (id) => requestAdminWorker(
              user,
              `/v1/admin/support-messages/${encodeURIComponent(id)}`,
            ),
            updateMessage: (id, changes) => requestAdminWorker(
              user,
              `/v1/admin/support-messages/${encodeURIComponent(id)}`,
              { method: "PATCH", body: changes },
            ),
            addConversationEntry: (id, entry) => requestAdminWorker(
              user,
              `/v1/admin/support-messages/${encodeURIComponent(id)}/conversation`,
              { method: "POST", body: entry },
            ),
            sendCustomerSupportReply,
            user,
            deleteMessages: (ids) => requestAdminWorker(user, "/v1/admin/support-messages", {
              method: "DELETE",
              body: { ids },
            }),
            role,
          });
          messagesInitialized = true;
        }
        return;
      }
      if (isCustomers) {
        if (!customersInitialized) {
          initializeCustomerManagement(customersView, { user, role });
          customersInitialized = true;
        }
        return;
      }
      if (isOrders) {
        if (!ordersInitialized) {
          initializeOrdersManagement(ordersView, { getPayments });
          ordersInitialized = true;
        }
        return;
      }
      if (isSubscriptions) {
        if (!subscriptionsInitialized) {
          initializeSubscriptionPlanManagement(subscriptionsView, { user, role });
          subscriptionsInitialized = true;
        }
        return;
      }
      if (isSettings) {
        if (!settingsInitialized) {
          const settingsModule = initializeSettingsManagement(settingsView, {
            user,
            role,
            onNavigate: (targetPage) => {
              navItems.find((navItem) => navItem.dataset.dashboardPage === targetPage)?.click();
            },
          });
          settingsCanLeave = settingsModule.canLeave;
          settingsInitialized = true;
        }
        return;
      }
      if (isCommunications) {
        if (!communicationsInitialized) {
          const communicationsModule = initializeCommunicationsManagement(communicationsView, {
            user,
            role,
            initialSection: initialHashPage === "marketing" ? "marketing" : "communications",
          });
          communicationsCanLeave = communicationsModule.canLeave;
          communicationsInitialized = true;
        }
        return;
      }
      if (isFinance) {
        if (!financeInitialized) {
          initializeFinanceManagement(financeView, { user, role });
          financeInitialized = true;
        }
        return;
      }
      if (isPlanner) {
        if (!plannerInitialized) {
          initializePlannerManagement(plannerView, { user, role });
          plannerInitialized = true;
        }
        return;
      }
      if (isSystemHealth) {
        if (!systemHealthInitialized) {
          initializeSystemHealthManagement(systemHealthView, {
            user,
            role,
            getSystemHealth: () => requestAdminWorker(user, "/v1/admin/system-health"),
            getActivityLogs: () => requestAdminWorker(user, "/v1/admin/activity-logs"),
            getPayments,
            onAlertsChanged: (count) => {
              updateSystemHealthAlerts(count);
            },
          });
          systemHealthInitialized = true;
        }
        if (!latestDashboardData) void load();
        return;
      }
      placeholderTitle.textContent = item.textContent.trim();
      root.querySelector("#dashboard-placeholder-description").textContent =
        "This section will be available in a future stage. No controls or sample records are shown here.";
    });
  });
  if (role === "owner" || role === "admin") {
    refreshPlannerOverview = initializePlannerDashboardCalendar(root.querySelector("[data-planner-overview]"), {
      user,
      onOpenPlanner: () => navItems.find((item) => item.dataset.dashboardPage === "planner")?.click(),
    });
  }
  window.setInterval(() => void refreshAdminNotifications(), 30_000);
  void refreshAdminNotifications();
  const hashPage = window.location.hash.slice(1);
  if (hashPage === "social" || hashPage === "footer-social") {
    footerActiveTab = "social";
  }
  const requestedPage = navItems.find((item) => item.dataset.dashboardPage === hashPage)
    || (hashPage === "marketing"
      ? navItems.find((item) => item.dataset.dashboardPage === "communications")
      : hashPage === "policies" || hashPage === "social" || hashPage === "footer-social"
        ? navItems.find((item) => item.dataset.dashboardPage === "footer")
        : null);
  if (requestedPage) {
    requestedPage.click();
  } else {
    void load();
  }
}
