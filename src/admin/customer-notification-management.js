import { getIdToken } from "firebase/auth";
import { getCustomerIdentityEndpoint } from "../components/customer-auth.js";

const audienceLabels = {
  all_customers: "All Registered Customers",
  new_customers: "New Customers (registered in the last 30 days)",
  active_customers: "Active Customers (active accounts)",
  inactive_customers: "Inactive Customers (suspended or deletion requested)",
  trial_users: "Trial Users (recorded trial-game users)",
  active_subscribers: "Active Subscribers",
  expired_subscribers: "Expired Subscribers",
  subscription_plan: "Customers on a Specific Subscription Plan",
};

const typeLabels = {
  general_announcement: "General Announcement",
  promotional: "Promotional",
  subscription: "Subscription",
  payment: "Payment",
  game_update: "Game Update",
  important_alert: "Important Alert",
};

const statusLabels = {
  scheduled: "Scheduled",
  sending: "Sending",
  sent: "Sent",
  partially_sent: "Partially Sent",
  failed: "Failed",
};

const requestTimeoutMs = 30_000;

const indiaDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function getApiBase() {
  const identityEndpoint = getCustomerIdentityEndpoint();
  return identityEndpoint.slice(0, -"/v1/customer/identity".length);
}

function formatIndiaDateTime(value) {
  if (!Number.isFinite(value)) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(new Date(value));
}

function createTableCell(row, value) {
  const cell = document.createElement("td");
  cell.textContent = value;
  row.append(cell);
}

function getScheduledTimestamp(date, time) {
  if (!date && !time) return null;
  if (!date || !time) {
    throw new Error("Choose both a planned date and a planned time, or leave both empty to send now.");
  }
  const timestamp = Date.parse(`${date}T${time}:00+05:30`);
  if (!Number.isFinite(timestamp) || timestamp <= Date.now()) {
    throw new Error("The planned date and time must be in the future (Asia/Kolkata).");
  }
  return timestamp;
}

export function initializeCustomerNotificationManagement(root, { user, role }) {
  if (!root) {
    throw new Error("The Customer Notifications section could not be initialized.");
  }
  if (role !== "owner" && role !== "admin") {
    root.innerHTML = `
      <section class="dashboard-placeholder">
        <h2>Customer Notifications access restricted</h2>
        <p>Only owner and admin accounts can send customer notifications.</p>
      </section>
    `;
    return { canLeave: () => true };
  }

  root.innerHTML = `
    <div class="dashboard-content customer-notification-composer">
      <section class="dashboard-card">
        <header class="dashboard-card-heading">
          <div>
            <p class="dashboard-eyebrow">CUSTOMER NOTIFICATIONS</p>
            <h2>Create a notification</h2>
            <p class="dashboard-subtitle">Notifications are delivered to each selected customer's JUDO account.</p>
          </div>
        </header>
        <p class="notification-email-limitation" role="note">
          This composer sends in-app notifications only. Use Marketing for email or combined campaigns and their Gmail acceptance reports.
        </p>
        <p class="payments-status" data-notification-status role="status" aria-live="polite"></p>
        <form data-customer-notification-form>
          <label class="payments-filter-field">
            <span>Notification Title</span>
            <input name="title" type="text" maxlength="120" required>
          </label>
          <label class="payments-filter-field">
            <span>Notification Message</span>
            <textarea name="message" rows="5" maxlength="1000" required></textarea>
            <small>Plain text, up to 1,000 characters.</small>
          </label>
          <button class="policy-secondary-button notification-preview-trigger" type="button" data-notification-preview>
            Preview
          </button>
          <label class="payments-filter-field">
            <span>Target Audience</span>
            <select name="audience" required>
              <option value="">Select an audience</option>
              ${Object.entries(audienceLabels).map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}
            </select>
            <small data-notification-audience-help hidden></small>
          </label>
          <label class="payments-filter-field" data-notification-plan-field hidden>
            <span>Subscription Plan</span>
            <select name="planId">
              <option value="">Select a plan</option>
            </select>
          </label>
          <p class="notification-recipient-count" data-notification-recipient-count role="status">
            Select an audience to load its live recipient count.
          </p>
          <label class="payments-filter-field">
            <span>Planned Date</span>
            <input name="plannedDate" type="date">
          </label>
          <label class="payments-filter-field">
            <span>Planned Time</span>
            <input name="plannedTime" type="time">
            <small>Use Asia/Kolkata (India Standard Time). Leave both date and time empty to send immediately.</small>
          </label>
          <label class="payments-filter-field">
            <span>Notification Type</span>
            <select name="type" required>
              ${Object.entries(typeLabels).map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}
            </select>
          </label>
          <div class="settings-actions">
            <button class="policy-secondary-button" type="button" data-notification-cancel>Cancel</button>
            <button class="dashboard-refresh" type="submit" data-notification-send disabled>Send</button>
          </div>
        </form>
      </section>
      <section class="dashboard-card">
        <div class="dashboard-card-heading">
          <div><p class="dashboard-eyebrow">NOTIFICATION HISTORY</p><h2>Recent notifications</h2></div>
        </div>
        <div class="dashboard-table-wrap">
          <table class="dashboard-table">
            <thead><tr><th>Title</th><th>Type</th><th>Audience</th><th>Recipients</th><th>Created</th><th>Planned</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody data-notification-history></tbody>
          </table>
        </div>
        <p class="dashboard-empty" data-notification-history-empty hidden>No customer notifications yet.</p>
      </section>
      <dialog class="customer-notification-preview" data-notification-preview-dialog aria-labelledby="notification-preview-heading">
        <section class="customer-notification-preview-panel">
          <button class="policy-dialog-close" type="button" data-notification-preview-close aria-label="Close preview">×</button>
          <p class="dashboard-eyebrow">CUSTOMER VIEW · <span data-notification-preview-type></span></p>
          <h2 id="notification-preview-heading" data-notification-preview-title></h2>
          <p data-notification-preview-message></p>
          <button class="dashboard-refresh" type="button" data-notification-preview-close>Close Preview</button>
        </section>
      </dialog>
    </div>
  `;

  const form = root.querySelector("[data-customer-notification-form]");
  const status = root.querySelector("[data-notification-status]");
  const audienceSelect = form.elements.audience;
  const planField = root.querySelector("[data-notification-plan-field]");
  const planSelect = form.elements.planId;
  const audienceHelp = root.querySelector("[data-notification-audience-help]");
  const recipientCount = root.querySelector("[data-notification-recipient-count]");
  const sendButton = root.querySelector("[data-notification-send]");
  const historyBody = root.querySelector("[data-notification-history]");
  const historyEmpty = root.querySelector("[data-notification-history-empty]");
  const previewDialog = root.querySelector("[data-notification-preview-dialog]");
  let recipientTotal = null;
  let audienceRequest = 0;
  let idempotencyKey = null;
  const resendRequestKeys = new Map();

  async function request(url, method = "GET", payload, requestKey) {
    if (!user) throw new Error("Administrator sign-in is required.");
    let timeoutId;
    let requestTimedOut = false;
    const requestController = new AbortController();
    const timeoutError = new Error("The customer notification service did not respond within 30 seconds. Please retry.");
    try {
      return await Promise.race([
        (async () => {
          const token = await getIdToken(user, true);
          if (requestTimedOut) throw timeoutError;
          const headers = { authorization: `Bearer ${token}` };
          if (payload) headers["content-type"] = "application/json";
          if (requestKey) headers["idempotency-key"] = requestKey;
          const response = await fetch(url, {
            method,
            headers,
            body: payload ? JSON.stringify(payload) : undefined,
            cache: "no-store",
            credentials: "omit",
            redirect: "error",
            signal: requestController.signal,
          });
          let result;
          try {
            result = await response.json();
          } catch {
            throw new Error("Customer notification service returned an invalid response.");
          }
          if (!response.ok) throw new Error(result.error || "Customer notification request failed.");
          return result;
        })(),
        new Promise((_, reject) => {
          timeoutId = window.setTimeout(() => {
            requestTimedOut = true;
            requestController.abort();
            reject(timeoutError);
          }, requestTimeoutMs);
        }),
      ]);
    } finally {
      window.clearTimeout(timeoutId);
    }
  }

  function setStatus(message, state = "") {
    status.textContent = message;
    status.dataset.state = state;
  }

  function updateSendAvailability() {
    sendButton.disabled = recipientTotal === null || recipientTotal === 0;
  }

  function appendHistory(records) {
    historyBody.replaceChildren();
    historyEmpty.hidden = records.length > 0;
    for (const notification of records) {
      const row = document.createElement("tr");
      createTableCell(row, notification.title);
      createTableCell(row, typeLabels[notification.notification_type] || notification.notification_type);
      createTableCell(
        row,
        notification.audience === "subscription_plan"
          ? `${audienceLabels[notification.audience]} · ${notification.plan_id || "Plan unavailable"}`
          : audienceLabels[notification.audience] || notification.audience,
      );
      createTableCell(row, `${notification.total_recipients} total · ${notification.sent_count} sent · ${notification.failed_count} failed`);
      createTableCell(row, formatIndiaDateTime(notification.created_at_ms));
      createTableCell(row, notification.planned_at_ms > notification.created_at_ms
        ? formatIndiaDateTime(notification.planned_at_ms)
        : "Send now");
      createTableCell(row, statusLabels[notification.status] || notification.status);
      const actionsCell = document.createElement("td");
      if (notification.status !== "scheduled" && notification.status !== "sending") {
        const scope = document.createElement("select");
        scope.setAttribute("aria-label", `Resend audience for ${notification.title}`);
        scope.add(new Option("Failed only", "failed_only"));
        scope.add(new Option("Everyone", "everyone"));
        const resend = document.createElement("button");
        resend.type = "button";
        resend.className = "policy-secondary-button";
        resend.textContent = "Resend";
        resend.addEventListener("click", () => void resendNotification(notification, scope.value));
        actionsCell.append(scope, resend);
      } else {
        actionsCell.textContent = "Available after send";
      }
      row.append(actionsCell);
      historyBody.append(row);
    }
  }

  async function resendNotification(notification, scope) {
    const target = scope === "everyone" ? "everyone in the original audience" : "only failed in-app recipients";
    if (!window.confirm(`Resend “${notification.title}” to ${target}?`)) return;
    const requestKeyName = `${notification.id}:${scope}`;
    const requestKey = resendRequestKeys.get(requestKeyName) || crypto.randomUUID();
    resendRequestKeys.set(requestKeyName, requestKey);
    try {
      const result = await request(
        `${getApiBase()}/v1/admin/customer-notifications/${encodeURIComponent(notification.id)}/resend`,
        "POST",
        { scope },
        requestKey,
      );
      resendRequestKeys.delete(requestKeyName);
      const sentCount = result.job?.sent_count ?? result.delivery?.sentCount ?? 0;
      const failedCount = result.job?.failed_count ?? result.delivery?.failedCount ?? 0;
      setStatus(`In-app resend processed. Available: ${sentCount}. Failed: ${failedCount}.`, "success");
      await load();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Customer notification resend could not be processed.", "error");
    }
  }

  async function loadAudienceCount() {
    const requestId = ++audienceRequest;
    recipientTotal = null;
    updateSendAvailability();
    const audience = audienceSelect.value;
    const planId = planSelect.value;
    audienceHelp.hidden = true;
    audienceHelp.textContent = "";
    if (!audience) {
      recipientCount.textContent = "Select an audience to load its live recipient count.";
      return;
    }
    if (audience === "subscription_plan" && !planId) {
      recipientCount.textContent = "Select a subscription plan to load its live recipient count.";
      return;
    }

    recipientCount.textContent = "Loading actual recipients…";
    try {
      const url = new URL(`${getApiBase()}/v1/admin/customer-notifications/audience`);
      url.searchParams.set("audience", audience);
      if (planId) url.searchParams.set("planId", planId);
      const result = await request(url.toString());
      if (requestId !== audienceRequest) return;
      if (!Number.isSafeInteger(result.recipientCount) || result.recipientCount < 0) {
        throw new Error("The customer audience count response was invalid.");
      }
      recipientTotal = result.recipientCount;
      recipientCount.textContent = `Estimated in-app recipients: ${recipientTotal.toLocaleString("en-IN")}`;
      updateSendAvailability();
    } catch (error) {
      if (requestId !== audienceRequest) return;
      recipientCount.textContent = error instanceof Error ? error.message : "Could not load the customer audience.";
    }
  }

  async function load() {
    setStatus("Loading customer notification options and history…");
    try {
      const result = await request(`${getApiBase()}/v1/admin/customer-notifications`);
      if (!Array.isArray(result.plans) || !Array.isArray(result.history)) {
        throw new Error("Customer notification data returned an invalid response.");
      }
      planSelect.replaceChildren(new Option("Select a plan", ""));
      for (const plan of result.plans) {
        if (typeof plan.id !== "string" || typeof plan.name !== "string") continue;
        planSelect.add(new Option(plan.name, plan.id));
      }
      appendHistory(result.history);
      setStatus("Customer notifications are in-app only. Email sending is not available from this composer.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not load customer notifications.", "error");
    }
  }

  audienceSelect.addEventListener("change", () => {
    const specificPlan = audienceSelect.value === "subscription_plan";
    planField.hidden = !specificPlan;
    planSelect.required = specificPlan;
    const helpText = audienceSelect.value === "new_customers"
      ? "New customers are profiles created in the last 30 days."
      : audienceSelect.value === "inactive_customers"
        ? "Inactive means the account is suspended or has a deletion request."
        : audienceSelect.value === "trial_users"
          ? "Trial users are customers with a recorded completed trial game."
          : "";
    audienceHelp.textContent = helpText;
    audienceHelp.hidden = !helpText;
    if (!specificPlan) planSelect.value = "";
    void loadAudienceCount();
  });
  planSelect.addEventListener("change", () => void loadAudienceCount());

  root.querySelector("[data-notification-preview]").addEventListener("click", () => {
    const title = form.elements.title.value.trim();
    const message = form.elements.message.value.trim();
    if (!title || !message) {
      setStatus("Enter a notification title and message before previewing.", "error");
      return;
    }
    root.querySelector("[data-notification-preview-title]").textContent = title;
    root.querySelector("[data-notification-preview-message]").textContent = message;
    root.querySelector("[data-notification-preview-type]").textContent =
      typeLabels[form.elements.type.value] || typeLabels.general_announcement;
    previewDialog.showModal();
  });
  root.querySelectorAll("[data-notification-preview-close]").forEach((button) => {
    button.addEventListener("click", () => previewDialog.close());
  });

  root.querySelector("[data-notification-cancel]").addEventListener("click", () => {
    form.reset();
    planField.hidden = true;
    planSelect.required = false;
    planSelect.value = "";
    audienceRequest += 1;
    recipientTotal = null;
    idempotencyKey = null;
    updateSendAvailability();
    recipientCount.textContent = "Select an audience to load its live recipient count.";
    audienceHelp.hidden = true;
    setStatus("The notification draft was canceled.");
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    if (recipientTotal === null || recipientTotal < 1) {
      setStatus("Load an audience with at least one eligible customer before sending.", "error");
      return;
    }
    let plannedAtMs;
    try {
      plannedAtMs = getScheduledTimestamp(form.elements.plannedDate.value, form.elements.plannedTime.value);
    } catch (error) {
      setStatus(error.message, "error");
      return;
    }

    const confirmation = plannedAtMs === null
      ? `Send this in-app notification now to ${recipientTotal.toLocaleString("en-IN")} customers?`
      : `Schedule this in-app notification for ${formatIndiaDateTime(plannedAtMs)} to ${recipientTotal.toLocaleString("en-IN")} customers?`;
    if (!window.confirm(confirmation)) return;

    sendButton.disabled = true;
    const cancelButton = root.querySelector("[data-notification-cancel]");
    cancelButton.disabled = true;
    setStatus(plannedAtMs === null ? "Sending notification…" : "Scheduling notification…");
    idempotencyKey ||= crypto.randomUUID();
    try {
      const result = await request(
        `${getApiBase()}/v1/admin/customer-notifications`,
        "POST",
        {
          title: form.elements.title.value.trim(),
          message: form.elements.message.value.trim(),
          audience: audienceSelect.value,
          planId: audienceSelect.value === "subscription_plan" ? planSelect.value : null,
          plannedAtMs,
          type: form.elements.type.value,
        },
        idempotencyKey,
      );
      idempotencyKey = null;
      const job = result.job;
      const sentCount = job.sent_count ?? result.delivery?.sentCount ?? 0;
      const failedCount = job.failed_count ?? result.delivery?.failedCount ?? 0;
      const total = job.total_recipients ?? recipientTotal;
      if (plannedAtMs === null) {
        setStatus(`In-app notification processed. Available: ${sentCount}. Failed: ${failedCount}. Total attempted: ${total}.`, "success");
      } else {
        setStatus(`Notification scheduled for ${formatIndiaDateTime(plannedAtMs)}. Scheduled recipients: ${total}.`, "success");
      }
      const completionMessage = status.textContent;
      form.reset();
      planField.hidden = true;
      planSelect.required = false;
      planSelect.value = "";
      audienceHelp.hidden = true;
      audienceRequest += 1;
      recipientTotal = null;
      recipientCount.textContent = "Select an audience to load its live recipient count.";
      updateSendAvailability();
      await load();
      setStatus(completionMessage, "success");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Customer notification could not be processed.", "error");
      updateSendAvailability();
    } finally {
      cancelButton.disabled = false;
      updateSendAvailability();
    }
  });

  form.addEventListener("input", () => {
    idempotencyKey = null;
  });

  void load();
  return { canLeave: () => true };
}
