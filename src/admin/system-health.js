import { getIdToken } from "firebase/auth";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
} from "firebase/firestore";
import { getStorage } from "firebase/storage";
import app, { auth } from "../components/firebase.js";
import { db } from "../components/firestore.js";

const tabs = [
  ["overview", "Overview"],
  ["firebase", "Firebase Services"],
  ["website", "Website Monitoring"],
  ["payments", "Payments & Email"],
  ["errors", "Error Logs"],
  ["activity", "Activity Logs"],
  ["backups", "Backups"],
  ["alerts", "Alerts"],
];

const statusNames = {
  operational: "Operational",
  warning: "Warning",
  critical: "Critical",
  unknown: "Unknown",
  "not-configured": "Not configured",
  checking: "Checking",
};

const initialCheck = (label, description) => ({
  label,
  status: "unknown",
  description,
  lastChecked: null,
  error: null,
});

function createElement(tag, className = "", text = "") {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function formattedDate(value) {
  const date = toDate(value);
  return date ? new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date) : "Never";
}

function localDateKey(value) {
  const date = toDate(value);
  if (!date) return "";
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function toDate(value) {
  if (value && typeof value.toDate === "function") {
    const date = value.toDate();
    return Number.isFinite(date.getTime()) ? date : null;
  }
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value : null;
  if (typeof value !== "string" && typeof value !== "number") return null;
  const normalized = typeof value === "string" && /^\d{4}-\d\d-\d\d \d\d:/.test(value)
    ? `${value.replace(" ", "T")}Z`
    : value;
  const date = new Date(normalized);
  return Number.isFinite(date.getTime()) ? date : null;
}

function safeErrorCode(error) {
  return typeof error?.code === "string" ? error.code.slice(0, 100) : "unknown";
}

function errorText(error, fallback) {
  const code = safeErrorCode(error);
  if (code.includes("permission-denied")) return "Access was denied by the service security rules.";
  if (code.includes("unavailable") || code.includes("network")) return "The service could not be reached.";
  if (code.includes("unauthenticated") || code.includes("token")) return "The current administrator session could not be verified.";
  return fallback;
}

function workerRequestErrorText(error) {
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  if (error instanceof TypeError && /(fetch|network|load failed)/.test(message)) {
    const localHosts = ["localhost", "127.0.0.1", "::1"];
    if (typeof window !== "undefined" && localHosts.includes(window.location.hostname)) {
      return "The local production preview cannot call the production Worker from localhost. Run npm run dev to use the local Worker proxy, or open the deployed JUDO site.";
    }
    return "The Admin Worker request failed before a response. Check network connectivity, the Worker deployment, and its CORS allowlist for this site origin.";
  }
  return errorText(error, "Admin Worker health endpoint could not be reached.");
}

function statusBadge(status) {
  const badge = createElement("span", `system-health-badge system-health-badge--${status}`);
  badge.textContent = statusNames[status] || statusNames.unknown;
  return badge;
}

function serviceState(label, status, description, lastChecked, error = null) {
  return { label, status, description, lastChecked, error };
}

function getServiceChecks(checks) {
  return Object.entries(checks).filter(([service]) => service !== "firebase");
}

function normalizeErrorDocument(snapshot) {
  const data = snapshot.data();
  return {
    id: snapshot.id,
    title: typeof data.title === "string" ? data.title : "System check issue",
    service: typeof data.service === "string" ? data.service : "unknown",
    severity: data.severity === "critical" ? "critical" : "warning",
    status: data.status === "resolved" ? "resolved" : "open",
    read: data.read === true,
    description: typeof data.description === "string" ? data.description : "",
    errorCode: typeof data.errorCode === "string" ? data.errorCode : "",
    createdAt: data.createdAt || null,
    createdBy: typeof data.createdBy === "string" ? data.createdBy : "",
  };
}

export async function getOpenSystemHealthAlertCount() {
  const snapshots = await getDocs(query(
    collection(db, "systemHealthErrors"),
    orderBy("createdAt", "desc"),
    limit(200),
  ));
  return snapshots.docs.filter((snapshot) => {
    const data = snapshot.data();
    return data.status === "open" && data.read !== true;
  }).length;
}

function normalizeActivity(record, source) {
  if (!record || typeof record.action !== "string" || typeof record.createdAt !== "string") return null;
  return {
    id: `${source}-${record.id || `${record.adminUid || record.operatorUid}-${record.createdAt}-${record.action}`}`,
    action: record.action,
    adminUid: record.adminUid || record.operatorUid || "",
    adminRole: record.adminRole || record.operatorRole || "",
    affectedRecord: record.affectedRecord || record.uid || null,
    createdAt: record.createdAt,
    source,
  };
}

const activityService = (action) => {
  const normalized = action.toLowerCase();
  if (normalized.includes("plan") || normalized.includes("subscription")) return "subscriptions";
  if (normalized.includes("coupon") || normalized.includes("offer")) return "coupons";
  if (normalized.includes("customer") || normalized.includes("user")) return "users";
  if (normalized.includes("payment") || normalized.includes("finance")) return "payments";
  if (normalized.includes("game") || normalized.includes("card")) return "games";
  return "admin";
};

function csvCell(value) {
  let printable = value && typeof value.toDate === "function"
    ? value.toDate().toISOString()
    : value instanceof Date
      ? value.toISOString()
      : typeof value === "object" && value !== null
        ? ""
        : String(value ?? "");
  if (/^\s*[=+\-@]/.test(printable)) printable = `'${printable}`;
  return `"${printable.replaceAll('"', '""')}"`;
}

function downloadCsv(filename, rows, fields) {
  const csv = [
    fields.map(([, label]) => csvCell(label)).join(","),
    ...rows.map((row) => fields.map(([field]) => csvCell(row[field])).join(",")),
  ].join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function initializeSystemHealthManagement(root, {
  user,
  role,
  getSystemHealth,
  getActivityLogs,
  getEmailEvents,
  getPayments,
  onAlertsChanged = () => {},
} = {}) {
  if (!["owner", "admin"].includes(role)) {
    root.innerHTML = '<div class="dashboard-content"><h1>System Health & Monitoring</h1><p role="status">Only owners and administrators can access system monitoring.</p></div>';
    return;
  }

  root.innerHTML = `
    <div class="dashboard-content system-health">
      <header class="dashboard-heading system-health-heading">
        <div>
          <p class="dashboard-eyebrow">JUDO ADMINISTRATION</p>
          <h1>System Health &amp; Monitoring</h1>
          <p class="dashboard-subtitle">Live, on-demand checks and verified administrative records. Unknown means the service could not be verified.</p>
        </div>
        <button class="dashboard-refresh system-health-run" type="button" data-run-check>Run System Check</button>
      </header>
      <p class="payments-status" role="status" aria-live="polite" data-health-status></p>
      <nav class="system-health-tabs" role="tablist" aria-label="System monitoring sections">
        ${tabs.map(([id, label], index) => `<button type="button" role="tab" id="system-tab-${id}" aria-controls="system-panel-${id}" aria-selected="${index === 0}" tabindex="${index === 0 ? 0 : -1}" data-system-tab="${id}">${label}</button>`).join("")}
      </nav>
      <section id="system-panel-overview" role="tabpanel" aria-labelledby="system-tab-overview" data-system-panel="overview">
        <div class="system-health-overview-heading">
          <div>
            <h2>Service status</h2>
            <p>Review the latest checks and open a service for more detail.</p>
          </div>
        </div>
        <div class="system-health-grid" data-overview-cards></div>
        <div class="system-health-overview-note" data-overview-note></div>
      </section>
      <section id="system-panel-firebase" role="tabpanel" aria-labelledby="system-tab-firebase" data-system-panel="firebase" hidden>
        <div class="system-health-grid system-health-grid--two" data-firebase-details></div>
        <p class="system-health-note">Firestore check performs one read of the published site-content document. Storage is configuration-only because no safe, designated health-check object exists.</p>
      </section>
      <section id="system-panel-website" role="tabpanel" aria-labelledby="system-tab-website" data-system-panel="website" hidden>
        <div class="system-health-grid" data-website-details></div>
        <p class="system-health-note">Checks are on demand only. No recurring uptime monitor or persistent last-success history is configured.</p>
      </section>
      <section id="system-panel-payments" role="tabpanel" aria-labelledby="system-tab-payments" data-system-panel="payments" hidden>
        <div class="system-health-grid system-health-grid--two" data-payment-details></div>
        <h2 class="system-health-section-title">Recent email events</h2>
        <div data-email-events></div>
        <p class="system-health-note">“Sent” means the SMTP server accepted the request. JUDO has no provider delivery confirmation. Verification-email events record the send request only, not whether the customer verified an address.</p>
      </section>
      <section id="system-panel-errors" role="tabpanel" aria-labelledby="system-tab-errors" data-system-panel="errors" hidden>
        <div class="system-health-toolbar">
          <label>Search<input type="search" data-error-search placeholder="Error, service, or code"></label>
          <label>Service<select data-error-service><option value="">All services</option><option value="firebase-auth">Firebase Authentication</option><option value="firestore">Cloud Firestore</option><option value="storage">Firebase Storage</option><option value="website">Website</option><option value="payments">Payments</option><option value="email">Email</option><option value="admin-worker">Admin Worker</option></select></label>
          <label>Severity<select data-error-severity><option value="">All severities</option><option value="critical">Critical</option><option value="warning">Warning</option></select></label>
          <label>Date<input type="date" data-error-date></label>
          <button class="policy-secondary-button" type="button" data-clear-resolved>Clear resolved logs</button>
        </div>
        <div data-error-list></div>
      </section>
      <section id="system-panel-activity" role="tabpanel" aria-labelledby="system-tab-activity" data-system-panel="activity" hidden>
        <div class="system-health-toolbar">
          <label>Search<input type="search" data-activity-search placeholder="Admin, action, or record"></label>
          <label>Service<select data-activity-service><option value="">All services</option><option value="admin">Admin access</option><option value="users">Users</option><option value="subscriptions">Subscriptions</option><option value="payments">Payments</option><option value="coupons">Coupons &amp; offers</option><option value="games">Games</option></select></label>
          <label>Date<input type="date" data-activity-date></label>
          <button class="policy-secondary-button" type="button" data-refresh-activity>Refresh</button>
        </div>
        <p class="system-health-note">Existing audit records may not include prior/new values; metadata is intentionally excluded from this view to avoid exposing customer details or secrets.</p>
        <p class="system-health-note" data-activity-retention>Activity logs are retained for 60 days. Finding the oldest available record…</p>
        <p class="system-health-note">This view includes Worker audit records only; legacy Firestore activity and actions that do not write to the Worker audit log are not included.</p>
        <div data-activity-list></div>
      </section>
      <section id="system-panel-backups" role="tabpanel" aria-labelledby="system-tab-backups" data-system-panel="backups" hidden>
        <div class="system-health-backup-notice">
          <h2>No verified automated backups are configured</h2>
          <p>Automated Firestore backups require a paid Google Cloud backup mechanism. This panel does not claim that a backup exists. Export selected data as CSV for an administrator-managed copy; exports are capped to control reads.</p>
        </div>
        <div class="system-health-export">
          <label for="system-export-kind">Export data</label>
          <select id="system-export-kind" data-export-kind>
            <option value="users">Users</option>
            <option value="orders">Orders</option>
            <option value="subscriptions">Subscriptions</option>
            <option value="coupons">Coupons</option>
            <option value="reports">Reports</option>
            <option value="payments">Payments</option>
          </select>
          <button class="dashboard-refresh" type="button" data-export>Download CSV (read-limited)</button>
        </div>
        <p class="system-health-note" data-export-status role="status" aria-live="polite">Exports include only allowlisted fields and require administrator access.</p>
      </section>
      <section id="system-panel-alerts" role="tabpanel" aria-labelledby="system-tab-alerts" data-system-panel="alerts" hidden>
        <div class="system-health-toolbar">
          <label>Severity<select data-alert-severity><option value="">All severities</option><option value="critical">Critical</option><option value="warning">Warning</option></select></label>
          <button class="policy-secondary-button" type="button" data-refresh-errors>Refresh alerts</button>
        </div>
        <div data-alert-list></div>
      </section>
    </div>
  `;

  const statusElement = root.querySelector("[data-health-status]");
  const cardsElement = root.querySelector("[data-overview-cards]");
  const overviewNote = root.querySelector("[data-overview-note]");
  const state = {
    checks: {
      firebase: initialCheck("Firebase Connection", "Run a manual check to verify Firebase services."),
      firestore: initialCheck("Cloud Firestore", "A read-only check has not run yet."),
      auth: initialCheck("Authentication", "Authentication has not been verified yet."),
      website: initialCheck("Website Availability", "Website availability has not been checked yet."),
      payments: initialCheck("Payment Gateway", "Gateway configuration has not been checked yet."),
      email: initialCheck("Email Delivery", "Email provider state is not verifiable from the browser."),
      storage: initialCheck("Firebase Storage", "Storage access has not been verified yet."),
    },
    lastCheck: null,
    paymentSummary: null,
    emailEvents: [],
    emailProviderConfigured: null,
    emailProvider: "Unknown",
    errors: [],
    errorsLoaded: false,
    errorsLoadError: "",
    activities: [],
    activitiesLoaded: false,
    activitiesLoadError: "",
    oldestActivityAt: null,
    workerError: "",
  };

  function setStatus(message) {
    statusElement.textContent = message;
  }

  function renderStatusCard(parent, key, check, detailsTab) {
    const card = createElement("article", "system-health-card");
    const top = createElement("div", "system-health-card-top");
    top.append(createElement("h2", "", check.label), statusBadge(check.status));
    const description = createElement("p", "system-health-card-description", check.description);
    const lastChecked = createElement("p", "system-health-meta", `Last checked: ${formattedDate(check.lastChecked)}`);
    card.append(top, description, lastChecked);
    if (check.error) card.append(createElement("p", "system-health-card-error", check.error));
    const details = createElement("button", "system-health-link", "View details");
    details.type = "button";
    details.dataset.openTab = detailsTab;
    card.append(details);
    card.dataset.service = key;
    parent.append(card);
  }

  function renderOverview() {
    cardsElement.replaceChildren();
    const checks = state.checks;
    const checkedServices = getServiceChecks(checks).map(([, check]) => check);
    const critical = checkedServices.some((check) => check.status === "critical");
    const warning = checkedServices.some((check) => ["warning", "not-configured"].includes(check.status));
    const allUnknown = checkedServices.every((check) => check.status === "unknown");
    const overallStatus = critical ? "critical" : warning ? "warning" : allUnknown ? "unknown" : "operational";
    const overall = serviceState(
      "Overall System Status",
      overallStatus,
      overallStatus === "operational"
        ? "All checks that can be verified are operational; provider delivery and storage access remain unverified."
        : overallStatus === "unknown"
          ? "Run a system check to verify available services."
          : critical
            ? "At least one verifiable service reported a critical issue."
            : "One or more services are not configured or could not be fully verified.",
      state.lastCheck,
    );
    renderStatusCard(cardsElement, "overall", overall, "firebase");
    renderStatusCard(cardsElement, "firebase", checks.firebase, "firebase");
    renderStatusCard(cardsElement, "firestore", checks.firestore, "firebase");
    renderStatusCard(cardsElement, "auth", checks.auth, "firebase");
    renderStatusCard(cardsElement, "website", checks.website, "website");
    renderStatusCard(cardsElement, "payments", checks.payments, "payments");
    renderStatusCard(cardsElement, "email", checks.email, "payments");
    renderStatusCard(cardsElement, "storage", checks.storage, "firebase");
    overviewNote.replaceChildren();
    if (state.lastCheck) {
      overviewNote.append(createElement("p", "", `Last manual check: ${formattedDate(state.lastCheck)}. This dashboard does not monitor continuously.`));
    } else {
      overviewNote.append(createElement("p", "", "No system check has run in this session. Nothing is reported as operational until it is verified."));
    }
  }

  function renderDetailCard(parent, check, extra = "") {
    const card = createElement("article", "system-health-card system-health-detail-card");
    const top = createElement("div", "system-health-card-top");
    top.append(createElement("h2", "", check.label), statusBadge(check.status));
    card.append(top, createElement("p", "system-health-card-description", check.description));
    if (check.error) card.append(createElement("p", "system-health-card-error", check.error));
    if (extra) card.append(createElement("p", "system-health-meta", extra));
    card.append(createElement("p", "system-health-meta", `Last checked: ${formattedDate(check.lastChecked)}`));
    parent.append(card);
  }

  function renderServiceDetails() {
    const firebase = root.querySelector("[data-firebase-details]");
    firebase.replaceChildren();
    renderDetailCard(firebase, state.checks.auth, `Project: ${app.options.projectId || "Not configured"}; Auth domain: ${app.options.authDomain || "Not configured"}`);
    renderDetailCard(firebase, state.checks.firestore, "Check: one read of the published site-content document; no writes.");
    renderDetailCard(firebase, state.checks.storage, app.options.storageBucket ? `Bucket configured: ${app.options.storageBucket}` : "No Storage bucket is configured.");

    const website = root.querySelector("[data-website-details]");
    website.replaceChildren();
    renderDetailCard(
      website,
      state.checks.website,
      state.checks.website.url
        ? `URL: ${state.checks.website.url}; response: ${state.checks.website.responseTimeMs === null ? "—" : `${state.checks.website.responseTimeMs} ms`}; HTTP: ${state.checks.website.httpStatus ?? "—"}; HTTPS/TLS: ${state.checks.website.https === true ? "Connection verified" : "Unverified"}.`
        : "",
    );
    if (state.checks.website.lastDeployment || state.checks.website.version) {
      renderDetailCard(website, serviceState("Deployment information", "unknown", "Hosting does not expose a verified deployment date or version to this dashboard.", state.lastCheck));
    } else {
      const deployment = createElement("article", "system-health-card system-health-detail-card");
      deployment.append(
        createElement("h2", "", "Deployment information"),
        statusBadge("unknown"),
        createElement("p", "system-health-card-description", "Last deployment date and current website version are not available from the current hosting configuration."),
      );
      website.append(deployment);
    }

    const paymentDetails = root.querySelector("[data-payment-details]");
    paymentDetails.replaceChildren();
    renderDetailCard(paymentDetails, state.checks.payments, "Gateway API is not contacted; no test payment is initiated.");
    const paymentStats = state.paymentSummary;
    const paymentStatsCard = createElement("article", "system-health-card system-health-detail-card");
    paymentStatsCard.append(createElement("h2", "", "Recent payment records"));
    paymentStatsCard.append(createElement("p", "", paymentStats
      ? `Records checked: ${paymentStats.recordsChecked}; failed records in this sample: ${paymentStats.failedCount}; last verified transaction: ${paymentStats.lastSuccessful ? formattedDate(paymentStats.lastSuccessful) : "No successful transaction in this sample"}.`
      : "Payment history has not loaded."));
    if (paymentStats?.error) paymentStatsCard.append(createElement("p", "system-health-card-error", paymentStats.error));
    paymentStatsCard.append(createElement("p", "system-health-note", "Recent provider-side error details are not exposed by the payment records API."));
    paymentDetails.append(paymentStatsCard);
    renderDetailCard(paymentDetails, state.checks.email, "Provider secret status is not exposed. Delivery confirmation is unavailable.");
  }

  function renderEmailEvents() {
    const container = root.querySelector("[data-email-events]");
    container.replaceChildren();
    if (!state.emailEvents.length) {
      container.append(createElement("p", "system-health-empty", "No email event records are available. This does not confirm whether email is configured."));
      return;
    }
    const table = createElement("div", "system-health-table-wrap");
    const tableElement = createElement("table", "system-health-table");
    const head = document.createElement("thead");
    const headerRow = document.createElement("tr");
    ["Event", "Status", "Date", "Provider confirmation", "Error code"].forEach((label) => headerRow.append(createElement("th", "", label)));
    head.append(headerRow);
    const body = document.createElement("tbody");
    state.emailEvents.forEach((event) => {
      const row = document.createElement("tr");
      row.append(
        createElement("td", "", event.eventType),
        createElement("td", "", event.status),
        createElement("td", "", formattedDate(event.statusAt || event.createdAt)),
        createElement("td", "", event.status === "sent" ? "SMTP accepted; delivery unknown" : event.status === "failed" ? "Not delivered / request failed" : "Not confirmed"),
        createElement("td", "", event.errorCode || "—"),
      );
      body.append(row);
    });
    tableElement.append(head, body);
    table.append(tableElement);
    container.append(table);
  }

  async function loadEmailEvents() {
    try {
      if (typeof getEmailEvents !== "function") {
        state.emailEvents = [];
        state.emailProviderConfigured = null;
        state.checks.email = serviceState(
          "Email Delivery",
          "unknown",
          "Secure email event monitoring is unavailable on the current Firebase plan; provider configuration and delivery cannot be verified.",
          state.lastCheck,
        );
        renderEmailEvents();
        renderServiceDetails();
        renderOverview();
        return;
      }
      const response = await getEmailEvents();
      if (!Array.isArray(response?.records) || typeof response.provider !== "string") {
        throw new Error("Email monitoring returned an invalid response.");
      }
      state.emailProvider = response.provider;
      state.emailProviderConfigured = response.configured === true;
      state.emailEvents = response.records.filter((event) => event && typeof event.status === "string").slice(0, 50).map((event) => ({
        id: typeof event.id === "string" ? event.id : "",
        eventType: typeof event.eventType === "string" ? event.eventType : "Email request",
        status: event.status,
        createdAt: typeof event.createdAt === "string" ? event.createdAt : null,
        statusAt: typeof event.statusAt === "string" ? event.statusAt : null,
        errorCode: typeof event.errorCode === "string" ? event.errorCode : "",
      }));
      const failed = state.emailEvents.filter((event) => event.status === "failed").length;
      const accepted = state.emailEvents.filter((event) => event.status === "sent").length;
      const lastAccepted = state.emailEvents.find((event) => event.status === "sent");
      const status = failed || accepted ? "warning" : state.emailProviderConfigured ? "unknown" : "not-configured";
      state.checks.email = serviceState(
        "Email Delivery",
        status,
        failed
          ? `${state.emailProvider}: ${failed} failed request(s) in recent history; ${accepted} request(s) were SMTP-accepted.`
          : accepted
            ? `Last SMTP-accepted request: ${lastAccepted ? formattedDate(lastAccepted.statusAt || lastAccepted.createdAt) : "unknown"}; provider delivery confirmation is unavailable.`
            : state.emailProviderConfigured
              ? `${state.emailProvider} is configured, but no recent send outcome is available.`
              : `${state.emailProvider} is not configured.`,
        state.lastCheck,
        null,
      );
      renderEmailEvents();
      renderServiceDetails();
      renderOverview();
    } catch (error) {
      state.emailEvents = [];
      state.emailProviderConfigured = null;
      state.checks.email = serviceState(
        "Email Delivery",
        "unknown",
        "Email monitoring could not be read; provider configuration and delivery remain unverified.",
        state.lastCheck,
        errorText(error, "Email event history could not be loaded."),
      );
      renderEmailEvents();
      renderServiceDetails();
      renderOverview();
    }
  }

  async function loadPaymentSummary() {
    try {
      const response = await getPayments({ limit: 50, orderOffset: 0, recordOffset: 0 });
      const orders = Array.isArray(response?.paymentOrders?.records) ? response.paymentOrders.records : [];
      const records = Array.isArray(response?.paymentRecords?.records) ? response.paymentRecords.records : [];
      const lastSuccessfulRecord = records
        .filter((record) => record && (record.status === "verified" || record.status === "captured"))
        .map((record) => record.verifiedAt || record.createdAt)
        .filter(Boolean)
        .sort((a, b) => (toDate(b)?.getTime() || 0) - (toDate(a)?.getTime() || 0))[0] || null;
      state.paymentSummary = {
        recordsChecked: orders.length + records.length,
        failedCount: orders.filter((record) => record?.status === "failed").length,
        lastSuccessful: lastSuccessfulRecord,
        error: "",
      };
    } catch (error) {
      state.paymentSummary = {
        recordsChecked: 0,
        failedCount: 0,
        lastSuccessful: null,
        error: errorText(error, "Payment records could not be loaded."),
      };
    }
    renderServiceDetails();
  }

  function renderErrorList(container, logs, actions = true) {
    container.replaceChildren();
    if (!state.errorsLoaded && !state.errorsLoadError) {
      container.append(createElement("p", "system-health-empty", "Loading error records…"));
      return;
    }
    if (state.errorsLoadError) {
      container.append(createElement("p", "system-health-empty", state.errorsLoadError));
      return;
    }
    if (!logs.length) {
      container.append(createElement("p", "system-health-empty", "No matching error records."));
      return;
    }
    for (const log of logs) {
      const card = createElement("article", "system-health-log-card");
      const heading = createElement("div", "system-health-card-top");
      heading.append(createElement("h2", "", log.title), statusBadge(log.severity));
      heading.append(createElement("span", "system-health-log-state", log.status === "resolved" ? "Resolved" : log.read ? "Read · Open" : "Open · Unread"));
      card.append(
        heading,
        createElement("p", "system-health-card-description", log.description),
        createElement("p", "system-health-meta", `Service: ${log.service} · ${formattedDate(log.createdAt)}${log.errorCode ? ` · Code: ${log.errorCode}` : ""}`),
      );
      const actionsArea = createElement("div", "system-health-log-actions");
      if (actions && !log.read) {
        const markRead = createElement("button", "policy-secondary-button", "Mark as read");
        markRead.type = "button";
        markRead.dataset.readError = log.id;
        actionsArea.append(markRead);
      }
      if (actions && log.status !== "resolved") {
        const resolve = createElement("button", "policy-secondary-button", "Mark resolved");
        resolve.type = "button";
        resolve.dataset.resolveError = log.id;
        actionsArea.append(resolve);
      }
      if (actionsArea.childElementCount) card.append(actionsArea);
      container.append(card);
    }
  }

  function filteredErrors() {
    const search = (root.querySelector("[data-error-search]").value || "").trim().toLowerCase();
    const service = root.querySelector("[data-error-service]").value;
    const severity = root.querySelector("[data-error-severity]").value;
    const date = root.querySelector("[data-error-date]").value;
    return state.errors.filter((error) => {
      const dateValue = localDateKey(error.createdAt);
      return (!search || `${error.title} ${error.description} ${error.service} ${error.errorCode}`.toLowerCase().includes(search))
        && (!service || error.service === service)
        && (!severity || error.severity === severity)
        && (!date || dateValue === date);
    });
  }

  function renderErrors() {
    renderErrorList(root.querySelector("[data-error-list]"), filteredErrors());
    const severity = root.querySelector("[data-alert-severity]").value;
    const alerts = state.errors.filter((error) => error.status === "open" && (!severity || error.severity === severity));
    renderErrorList(root.querySelector("[data-alert-list]"), alerts);
    onAlertsChanged(alerts.filter((alert) => !alert.read).length);
  }

  async function loadErrors() {
    state.errorsLoaded = false;
    state.errorsLoadError = "";
    renderErrors();
    try {
      const snapshots = await getDocs(query(collection(db, "systemHealthErrors"), orderBy("createdAt", "desc"), limit(200)));
      state.errors = snapshots.docs.map(normalizeErrorDocument);
      state.errorsLoaded = true;
    } catch (error) {
      state.errorsLoadError = errorText(error, "System error records could not be loaded.");
      state.errorsLoaded = true;
    }
    renderErrors();
  }

  function filteredActivities() {
    const search = (root.querySelector("[data-activity-search]").value || "").trim().toLowerCase();
    const service = root.querySelector("[data-activity-service]").value;
    const date = root.querySelector("[data-activity-date]").value;
    return state.activities.filter((activity) => {
      const actionText = activity.action.replaceAll("_", " ");
      const activityDate = localDateKey(activity.createdAt);
      return (!search || `${actionText} ${activity.adminUid} ${activity.affectedRecord || ""}`.toLowerCase().includes(search))
        && (!service || activityService(activity.action) === service)
        && (!date || date === activityDate);
    });
  }

  function renderActivities() {
    const container = root.querySelector("[data-activity-list]");
    const retention = root.querySelector("[data-activity-retention]");
    retention.textContent = `Activity logs are retained for 60 days. Oldest available activity: ${formattedDate(state.oldestActivityAt)}.`;
    container.replaceChildren();
    if (!state.activitiesLoaded) {
      container.append(createElement("p", "system-health-empty", "Loading activity records…"));
      return;
    }
    if (state.activitiesLoadError) {
      container.append(createElement("p", "system-health-empty", state.activitiesLoadError));
    }
    const activities = filteredActivities();
    if (!activities.length) {
      container.append(createElement("p", "system-health-empty", "No matching administrative activity is available."));
      return;
    }
    const table = createElement("div", "system-health-table-wrap");
    const tableElement = createElement("table", "system-health-table");
    const head = document.createElement("thead");
    const headerRow = document.createElement("tr");
    ["Admin account", "Action", "Affected record", "Date", "Source"].forEach((label) => headerRow.append(createElement("th", "", label)));
    head.append(headerRow);
    const body = document.createElement("tbody");
    activities.forEach((activity) => {
      const row = document.createElement("tr");
      row.append(
        createElement("td", "", `${activity.adminUid || "Unknown"}${activity.adminRole ? ` · ${activity.adminRole}` : ""}`),
        createElement("td", "", activity.action.replaceAll("_", " ")),
        createElement("td", "", activity.affectedRecord || "—"),
        createElement("td", "", formattedDate(activity.createdAt)),
        createElement("td", "", activity.source === "worker" ? "Worker audit log" : "Admin activity"),
      );
      body.append(row);
    });
    tableElement.append(head, body);
    table.append(tableElement);
    container.append(table);
  }

  async function loadActivities() {
    state.activitiesLoaded = false;
    state.activitiesLoadError = "";
    state.activities = [];
    state.oldestActivityAt = null;
    renderActivities();
    try {
      const result = await getActivityLogs();
      if (!Array.isArray(result?.records) || result.retentionDays !== 60) {
        throw new Error("The activity service returned an invalid retention response.");
      }
      const cutoff = Date.now() - 60 * 24 * 60 * 60 * 1000;
      state.oldestActivityAt = result.oldestAvailableAt || null;
      state.activities = result.records
        .map((record) => normalizeActivity(record, "worker"))
        .filter((activity) => {
          const createdAt = toDate(activity?.createdAt)?.getTime();
          return Number.isFinite(createdAt) && createdAt >= cutoff && createdAt <= Date.now();
        })
        .sort((a, b) => (toDate(b.createdAt)?.getTime() || 0) - (toDate(a.createdAt)?.getTime() || 0))
        .slice(0, 200);
      state.activitiesLoaded = true;
    } catch (error) {
      state.activitiesLoadError = errorText(error, "System activity could not be loaded.");
      state.activitiesLoaded = true;
    }
    renderActivities();
  }

  async function recordHealthIssues(checks) {
    const issues = getServiceChecks(checks).filter(([, check]) => ["critical", "warning"].includes(check.status));
    if (!issues.length) return;
    const checkId = `${Date.now()}-${user?.uid || "admin"}`;
    await Promise.all(issues.map(([service, check]) => addDoc(collection(db, "systemHealthErrors"), {
      checkId,
      service,
      severity: check.status === "critical" ? "critical" : "warning",
      title: `${check.label}: ${statusNames[check.status]}`,
      description: (check.error || check.description).slice(0, 500),
      errorCode: check.errorCode || null,
      status: "open",
      read: false,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
    })));
    await loadErrors();
  }

  async function runSystemCheck() {
    const button = root.querySelector("[data-run-check]");
    button.disabled = true;
    button.textContent = "Checking…";
    setStatus("Running read-only checks. No payment will be initiated.");
    const now = new Date();
    state.lastCheck = now;
    state.workerError = "";

    const [authResult, firestoreResult, workerResult] = await Promise.allSettled([
      (async () => {
        const configReady = Boolean(app.options.apiKey && app.options.authDomain && app.options.projectId);
        if (!configReady) return serviceState("Authentication", "not-configured", "Firebase Authentication configuration is incomplete.", now, "Missing Firebase authentication configuration.");
        if (!auth.currentUser) return serviceState("Authentication", "critical", "No authenticated administrator is available.", now, "Administrator session is missing.");
        await getIdToken(auth.currentUser, true);
        return serviceState("Authentication", "operational", "Firebase Authentication accepted a refreshed administrator token.", now);
      })(),
      (async () => {
        const snapshot = await getDoc(doc(db, "publishedSiteContent/home"));
        return serviceState(
          "Cloud Firestore",
          snapshot.exists() ? "operational" : "warning",
          snapshot.exists()
            ? "Read-only access to the published home-content health document succeeded."
            : "Firestore responded, but the published home-content health document is missing.",
          now,
        );
      })(),
      getSystemHealth(),
    ]);

    const authCheck = authResult.status === "fulfilled"
      ? authResult.value
      : serviceState("Authentication", "critical", "Authentication configuration is present, but the live token check failed.", now, errorText(authResult.reason, "Authentication check failed."));
    const firestoreCheck = firestoreResult.status === "fulfilled"
      ? firestoreResult.value
      : serviceState("Cloud Firestore", "critical", "The read-only Firestore connectivity check failed.", now, errorText(firestoreResult.reason, "Firestore check failed."));
    if (firestoreResult.status === "rejected") firestoreCheck.errorCode = safeErrorCode(firestoreResult.reason);
    if (authResult.status === "rejected") authCheck.errorCode = safeErrorCode(authResult.reason);

    state.checks.auth = authCheck;
    state.checks.firestore = firestoreCheck;
    const firebaseStatus = [authCheck.status, firestoreCheck.status].includes("critical")
      ? "critical"
      : [authCheck.status, firestoreCheck.status].includes("not-configured")
        ? "not-configured"
        : [authCheck.status, firestoreCheck.status].includes("warning")
          ? "warning"
          : "operational";
    state.checks.firebase = serviceState(
      "Firebase Connection",
      firebaseStatus,
      firebaseStatus === "operational" ? "Authentication and the read-only Firestore check succeeded." : "One or more Firebase checks need attention.",
      now,
      authCheck.error || firestoreCheck.error,
    );

    const bucket = app.options.storageBucket;
    if (!bucket) {
      state.checks.storage = serviceState("Firebase Storage", "not-configured", "No Firebase Storage bucket is configured.", now);
    } else {
      try {
        getStorage(app);
        state.checks.storage = serviceState("Firebase Storage", "unknown", "Storage SDK is configured, but no designated safe health-check object exists; no object access was attempted.", now);
      } catch (error) {
        state.checks.storage = serviceState("Firebase Storage", "critical", "Firebase Storage configuration could not be initialized.", now, errorText(error, "Storage initialization failed."));
        state.checks.storage.errorCode = safeErrorCode(error);
      }
    }

    if (workerResult.status === "fulfilled"
      && workerResult.value?.website
      && workerResult.value?.paymentGateway) {
      const backend = workerResult.value;
      state.checks.website = {
        ...serviceState(
          "Website Availability",
          backend.website.status === "operational" ? "operational" : "critical",
          backend.website.status === "operational" ? "Authenticated Worker probe received a successful HTTPS response." : "Authenticated Worker website probe failed.",
          backend.website.checkedAt || backend.checkedAt || now,
          backend.website.error || null,
        ),
        url: backend.website.url,
        responseTimeMs: Number.isFinite(backend.website.responseTimeMs) ? backend.website.responseTimeMs : null,
        httpStatus: Number.isInteger(backend.website.httpStatus) ? backend.website.httpStatus : null,
        https: backend.website.https === true ? true : null,
      };
      const payment = backend.paymentGateway;
      state.checks.payments = serviceState(
        "Payment Gateway",
        payment.configured ? "warning" : "not-configured",
        payment.configured
          ? `${payment.name || "Gateway"} credentials are configured; live connectivity was not tested.`
          : "Razorpay credentials are not configured in the Worker environment.",
        backend.checkedAt || now,
      );
    } else {
      state.workerError = workerResult.status === "rejected"
        ? workerRequestErrorText(workerResult.reason)
        : "Admin Worker returned an incomplete health response.";
      state.checks.website = serviceState("Website Availability", "unknown", "Website availability could not be checked because the admin health endpoint failed.", now, state.workerError);
      state.checks.payments = serviceState("Payment Gateway", "unknown", "Payment gateway configuration could not be retrieved from the admin Worker.", now, state.workerError);
    }

    await loadEmailEvents();
    await loadPaymentSummary();
    renderServiceDetails();
    renderOverview();
    const serviceChecks = getServiceChecks(state.checks).map(([, check]) => check);
    const criticalCount = serviceChecks.filter((check) => check.status === "critical").length;
    const warningCount = serviceChecks.filter((check) => ["warning", "not-configured"].includes(check.status)).length;
    const unknownCount = serviceChecks.filter((check) => check.status === "unknown").length;
    let message = `System check complete for ${serviceChecks.length} services: ${criticalCount} critical, ${warningCount} warning/not configured, ${unknownCount} unknown.`;
    try {
      await recordHealthIssues(state.checks);
      setStatus(message);
    } catch (error) {
      message += ` Monitoring results were shown, but error records could not be saved: ${errorText(error, "Save failed.")}`;
      setStatus(message);
    } finally {
      button.disabled = false;
      button.textContent = "Run System Check";
    }
  }

  async function changeErrorState(id, changes) {
    try {
      await updateDoc(doc(db, "systemHealthErrors", id), { ...changes, updatedAt: serverTimestamp() });
      await loadErrors();
    } catch (error) {
      setStatus(errorText(error, "Could not update the error record."));
    }
  }

  async function clearResolvedErrors() {
    const resolved = state.errors.filter((error) => error.status === "resolved");
    if (!resolved.length) {
      setStatus("There are no resolved error records to clear.");
      return;
    }
    if (!window.confirm(`Permanently delete ${resolved.length} resolved error record(s)? Open errors will not be deleted.`)) return;
    try {
      await Promise.all(resolved.map((error) => deleteDoc(doc(db, "systemHealthErrors", error.id))));
      setStatus(`${resolved.length} resolved error record(s) were deleted.`);
      await loadErrors();
    } catch (error) {
      setStatus(errorText(error, "Some resolved logs could not be deleted. Refresh to see the current records."));
      await loadErrors();
    }
  }

  const exportDefinitions = {
    users: { collection: "users", fields: [["uid", "User ID"], ["email", "Email"], ["displayName", "Name"], ["createdAt", "Created"]] },
    orders: { collection: "orders", fields: [["id", "Order ID"], ["uid", "User ID"], ["planId", "Plan ID"], ["amountPaise", "Amount (paise)"], ["status", "Status"], ["createdAt", "Created"]] },
    subscriptions: { collection: "subscriptions", fields: [["uid", "User ID"], ["planId", "Plan ID"], ["status", "Status"], ["startsAt", "Starts"], ["expiresAt", "Expires"], ["createdAt", "Created"]] },
    coupons: { collection: "couponDefinitions", fields: [["code", "Code"], ["name", "Name"], ["discountType", "Discount type"], ["discountValue", "Discount value"], ["enabled", "Enabled"], ["startsAt", "Starts"], ["expiresAt", "Expires"]] },
    reports: { collection: "cardReports", fields: [["id", "Report ID"], ["uid", "User ID"], ["gameId", "Game ID"], ["cardId", "Card ID"], ["status", "Status"], ["createdAt", "Created"]] },
  };

  async function exportData() {
    const button = root.querySelector("[data-export]");
    const status = root.querySelector("[data-export-status]");
    const kind = root.querySelector("[data-export-kind]").value;
    button.disabled = true;
    status.textContent = "Preparing a permission-checked export…";
    try {
      if (kind === "payments") {
        const response = await getPayments({ limit: 50, orderOffset: 0, recordOffset: 0 });
        const orderRows = (response?.paymentOrders?.records || []).slice(0, 50).map((record) => ({
          recordType: "order",
          id: record.id || record.orderId,
          uid: record.uid,
          amountPaise: record.amountPaise,
          status: record.status,
          createdAt: record.createdAt,
        }));
        const paymentRows = (response?.paymentRecords?.records || []).slice(0, 50).map((record) => ({
          recordType: "payment",
          id: record.id || record.paymentId,
          uid: record.uid,
          amountPaise: record.amountPaise,
          status: record.status,
          createdAt: record.createdAt,
        }));
        const fields = [["recordType", "Record type"], ["id", "Record ID"], ["uid", "User ID"], ["amountPaise", "Amount (paise)"], ["status", "Status"], ["createdAt", "Created"]];
        downloadCsv("judo-payments-export.csv", [...orderRows, ...paymentRows], fields);
        status.textContent = `Exported ${orderRows.length + paymentRows.length} payment record(s). Maximum 50 orders and 50 payment records.`;
      } else {
        const definition = exportDefinitions[kind];
        const snapshots = await getDocs(query(collection(db, definition.collection), limit(1000)));
        const rows = snapshots.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() }));
        downloadCsv(`judo-${kind}-export.csv`, rows, definition.fields);
        status.textContent = `Exported ${rows.length} ${kind} record(s). The export is limited to 1,000 records.`;
      }
    } catch (error) {
      status.textContent = errorText(error, "Export failed. Check administrator permissions and try again.");
    } finally {
      button.disabled = false;
    }
  }

  root.querySelectorAll("[data-system-tab]").forEach((tab) => {
    tab.addEventListener("click", () => {
      const selected = tab.dataset.systemTab;
      root.querySelectorAll("[data-system-tab]").forEach((item) => {
        const active = item === tab;
        item.setAttribute("aria-selected", String(active));
        item.tabIndex = active ? 0 : -1;
      });
      root.querySelectorAll("[data-system-panel]").forEach((panel) => {
        panel.hidden = panel.dataset.systemPanel !== selected;
      });
      if (selected === "errors" || selected === "alerts") void loadErrors();
      if (selected === "activity") void loadActivities();
      if (selected === "payments") {
        void loadEmailEvents();
        void loadPaymentSummary();
      }
    });
  });
  root.querySelector("[data-run-check]").addEventListener("click", () => { void runSystemCheck(); });
  root.querySelector("[data-clear-resolved]").addEventListener("click", () => { void clearResolvedErrors(); });
  root.querySelector("[data-export]").addEventListener("click", () => { void exportData(); });
  root.querySelector("[data-refresh-activity]").addEventListener("click", () => { void loadActivities(); });
  root.querySelector("[data-refresh-errors]").addEventListener("click", () => { void loadErrors(); });
  ["[data-error-search]", "[data-error-service]", "[data-error-severity]", "[data-error-date]", "[data-alert-severity]"].forEach((selector) => {
    root.querySelector(selector).addEventListener("input", renderErrors);
    root.querySelector(selector).addEventListener("change", renderErrors);
  });
  ["[data-activity-search]", "[data-activity-service]", "[data-activity-date]"].forEach((selector) => {
    root.querySelector(selector).addEventListener("input", renderActivities);
    root.querySelector(selector).addEventListener("change", renderActivities);
  });
  root.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const openTabButton = target.closest("[data-open-tab]");
    if (openTabButton instanceof HTMLElement && root.contains(openTabButton)) {
      const tabName = openTabButton.dataset.openTab;
      if (tabName) root.querySelector(`[data-system-tab="${tabName}"]`)?.click();
    }
    if (!(target instanceof HTMLElement)) return;
    if (target.dataset.readError) void changeErrorState(target.dataset.readError, { read: true });
    if (target.dataset.resolveError) void changeErrorState(target.dataset.resolveError, { status: "resolved", read: true });
  });

  renderOverview();
  renderServiceDetails();
  renderEmailEvents();
}
