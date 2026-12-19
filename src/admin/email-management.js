import { getIdToken } from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
} from "firebase/firestore";
import { getCustomerIdentityEndpoint } from "../components/customer-auth.js";
import { db } from "../components/firestore.js";
import { createUnsavedFormsGuard } from "./unsaved-forms.js";

const audiences = [
  ["all_customers", "All customers"],
  ["new_customers", "New customers"],
  ["active_customers", "Active customers"],
  ["inactive_customers", "Inactive customers"],
  ["trial_users", "Trial users"],
  ["active_subscribers", "Active subscribers"],
  ["expired_subscribers", "Expired subscribers"],
  ["subscription_plan", "Customers on a selected plan"],
];
const maxRecords = 100;
const planIdPattern = /^[A-Za-z0-9_-]{1,64}$/;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const senderEmail = "judo.supportcare@gmail.com";
const campaignStatuses = {
  scheduled: "Scheduled",
  active: "Active",
  sending: "Sending",
  partially_sent: "Partially sent",
  paused: "Paused",
  paused_quota: "Paused at Gmail's daily quota",
  paused_error: "Paused for review",
  completed: "Completed",
  failed: "Failed",
};

function localDateTime(value) {
  if (!value || typeof value.toDate !== "function") return "Date not recorded";
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(value.toDate());
}

function timestampValue(value) {
  return value && typeof value.toDate === "function" ? value.toDate().getTime() : 0;
}

export function initializeEmailManagement(root, { user, role }) {
  if (!root) throw new Error("The Email Management section could not be initialized.");
  if (role !== "owner" && role !== "admin") {
    root.innerHTML = "<section class=\"dashboard-placeholder\"><h2>Email Management access restricted</h2></section>";
    return { canLeave: () => true };
  }

  root.innerHTML = `
    <div class="dashboard-content email-management">
      <aside class="marketing-delivery-notice" role="note">
        <strong data-email-gateway-heading>Checking Gmail campaign service…</strong>
        <span data-email-gateway-description>Campaign emails use Google Apps Script and Gmail from ${senderEmail}. Every message requires customer opt-in and a verified address; a daily quota stop and delivery report are included.</span>
      </aside>
      <p class="email-management-link-note">Payment, subscription, and automatic customer notification templates remain in Communication &amp; Announcements to avoid duplicate settings.</p>
      <section class="email-summary-grid" aria-label="Email activity overview">
        <article class="dashboard-card marketing-summary-card"><p class="dashboard-eyebrow">GMAIL ACCEPTED</p><strong data-email-sent-count>—</strong><span>Accepted by Gmail, not confirmed in inbox</span></article>
        <article class="dashboard-card marketing-summary-card"><p class="dashboard-eyebrow">SUCCESSFUL SENDS</p><strong data-email-success-count>—</strong><span>All campaign runs</span></article>
        <article class="dashboard-card marketing-summary-card"><p class="dashboard-eyebrow">FAILED SENDS</p><strong data-email-failed-count>—</strong><span>Excludes skipped opt-outs</span></article>
        <article class="dashboard-card marketing-summary-card"><p class="dashboard-eyebrow">SAVED EMAIL CAMPAIGNS</p><strong data-email-campaign-count>—</strong><span>Drafts saved in Email Management</span></article>
      </section>
      <p class="payments-status" data-email-load-status role="status" aria-live="polite">Loading saved email templates and drafts…</p>
      <button type="button" class="policy-secondary-button" data-email-retry hidden>Retry loading email drafts</button>
      <div class="email-management-grid">
        <section class="dashboard-card email-editor-card">
          <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">EMAIL TEMPLATE</p><h2 data-email-template-heading>Create a template</h2></div></div>
          <p class="marketing-form-note">Marketing/custom templates only. Transactional templates remain in the existing notification settings.</p>
          <form data-email-template-form>
            <label class="payments-filter-field"><span>Template name</span><input name="name" maxlength="100" required></label>
            <label class="payments-filter-field"><span>Template type</span>
              <select name="templateType" required><option value="promotional">Promotional email</option><option value="custom">Custom template</option></select>
            </label>
            <label class="payments-filter-field"><span>Email subject</span><input name="subject" maxlength="180" required></label>
            <label class="payments-filter-field"><span>Email body</span><textarea name="body" rows="7" maxlength="10000" required></textarea></label>
            <label class="payments-filter-field"><span>Optional image URL</span><input name="imageUrl" type="url" maxlength="2048" placeholder="https://example.com/image.jpg"></label>
            <div class="email-sender-fields">
              <label class="payments-filter-field"><span>Sender name</span><input name="senderName" maxlength="100" required></label>
              <label class="payments-filter-field"><span>Sender email</span><input name="senderEmail" type="email" value="${senderEmail}" readonly required></label>
            </div>
            <p class="marketing-form-note">Campaign mail is sent by ${senderEmail}. Add only an image you are authorized to use; recipient email clients may block remote images.</p>
            <section class="email-preview" data-email-template-preview hidden aria-live="polite">
              <p class="dashboard-eyebrow">TEMPLATE PREVIEW</p>
              <p><strong>From:</strong> <span data-email-preview-from></span></p>
              <p><strong>Subject:</strong> <span data-email-preview-subject></span></p>
              <img data-email-preview-image alt="" hidden>
              <pre data-email-preview-body></pre>
            </section>
            <p class="payments-status" data-email-template-status role="status" aria-live="polite"></p>
            <div class="settings-actions">
              <button type="button" class="policy-secondary-button" data-email-template-preview-button>Preview</button>
              <button type="button" class="policy-secondary-button" data-email-template-cancel>Cancel</button>
              <button type="submit" class="dashboard-refresh" data-email-template-save>Save template</button>
            </div>
          </form>
          <div class="email-record-list">
            <h3>Saved templates</h3>
            <ul data-email-template-list></ul>
          </div>
        </section>
        <section class="dashboard-card email-editor-card">
          <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">EMAIL CAMPAIGN</p><h2 data-email-campaign-heading>Create a campaign draft</h2></div><span class="marketing-draft-badge">Draft</span></div>
          <p class="marketing-form-note">Email recipients are snapshotted when you launch the campaign. In-app messages go to the full selected audience; email is rechecked for consent immediately before sending.</p>
          <form data-email-campaign-form>
            <label class="payments-filter-field"><span>Campaign name</span><input name="name" maxlength="100" required></label>
            <label class="payments-filter-field"><span>Email template</span><select name="templateId" required><option value="">Load or create a template first</option></select></label>
            <label class="payments-filter-field"><span>Target audience rule</span>
              <select name="audience" required>${audiences.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select>
            </label>
            <label class="payments-filter-field" data-email-plan-field hidden><span>Subscription plan ID</span><input name="selectedPlanId" maxlength="64" pattern="[A-Za-z0-9_-]{1,64}" placeholder="For example: monthly"></label>
            <label class="payments-filter-field"><span>Delivery channels</span>
              <select name="channels" required>
                <option value="email">Email only (opt-in and verified customers)</option>
                <option value="both">Email and in-app notification</option>
                <option value="in_app">In-app notification only</option>
              </select>
            </label>
            <div class="email-sender-fields">
              <label class="payments-filter-field"><span>Schedule date</span><input name="startDate" type="date"></label>
              <label class="payments-filter-field"><span>Schedule time</span><input name="startTime" type="time"></label>
            </div>
            <label class="payments-filter-field"><span>Repeat campaign</span>
              <select name="recurrence">
                <option value="none">Do not repeat</option>
                <option value="1">Every day</option>
                <option value="3">Every 3 days</option>
                <option value="custom">Custom interval</option>
              </select>
            </label>
            <label class="payments-filter-field" data-email-custom-recurrence-field hidden><span>Repeat every (days)</span><input name="customRepeatDays" type="number" min="1" max="365" step="1" value="7"></label>
            <p class="marketing-form-note" data-email-timezone></p>
            <p class="notification-recipient-count" data-email-audience-count role="status">Select an audience to load recipient estimates.</p>
            <section class="email-preview" data-email-campaign-preview hidden aria-live="polite">
              <p class="dashboard-eyebrow">CAMPAIGN PREVIEW</p>
              <p><strong>Audience rule:</strong> <span data-email-campaign-preview-audience></span></p>
              <p><strong>From:</strong> <span data-email-campaign-preview-from></span></p>
              <p><strong>Subject:</strong> <span data-email-campaign-preview-subject></span></p>
              <img data-email-campaign-preview-image alt="" hidden>
              <pre data-email-campaign-preview-body></pre>
              <p class="marketing-form-note">Preview only. No campaign was queued or sent.</p>
            </section>
            <p class="payments-status" data-email-campaign-status role="status" aria-live="polite"></p>
            <div class="settings-actions">
              <button type="button" class="policy-secondary-button" data-email-campaign-preview-button>Preview</button>
              <button type="button" class="policy-secondary-button" data-email-campaign-cancel>Cancel</button>
              <button type="submit" class="dashboard-refresh" data-email-campaign-save>Save campaign draft</button>
              <button type="button" class="dashboard-refresh" data-email-campaign-send-now disabled>Send now</button>
              <button type="button" class="policy-secondary-button" data-email-campaign-schedule disabled>Schedule</button>
            </div>
          </form>
          <div class="email-record-list">
            <h3>Saved campaign drafts</h3>
            <ul data-email-campaign-list></ul>
          </div>
        </section>
      </div>
      <section class="dashboard-card email-activity-card">
        <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">DELIVERY REPORTS</p><h2>Marketing campaigns</h2></div></div>
        <div class="dashboard-table-wrap">
          <table class="dashboard-table">
            <thead><tr><th>Campaign</th><th>Audience</th><th>Schedule</th><th>Recipients</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody data-email-delivery-history></tbody>
          </table>
        </div>
        <p class="dashboard-empty" data-email-delivery-empty hidden>No marketing campaigns have been launched.</p>
        <div data-email-campaign-reports></div>
      </section>
      <section class="dashboard-card email-activity-card">
        <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">DRAFT ACTIVITY</p><h2>Recent template and campaign changes</h2></div></div>
        <ul data-email-activity></ul>
      </section>
    </div>
  `;

  const templateForm = root.querySelector("[data-email-template-form]");
  const campaignForm = root.querySelector("[data-email-campaign-form]");
  const templateList = root.querySelector("[data-email-template-list]");
  const campaignList = root.querySelector("[data-email-campaign-list]");
  const activityList = root.querySelector("[data-email-activity]");
  const templatePreview = root.querySelector("[data-email-template-preview]");
  const campaignPreview = root.querySelector("[data-email-campaign-preview]");
  const campaignTemplateSelect = campaignForm.elements.templateId;
  const campaignPlanField = root.querySelector("[data-email-plan-field]");
  const recurrenceField = root.querySelector("[data-email-custom-recurrence-field]");
  const deliveryHistoryBody = root.querySelector("[data-email-delivery-history]");
  const deliveryHistoryEmpty = root.querySelector("[data-email-delivery-empty]");
  const campaignReports = root.querySelector("[data-email-campaign-reports]");
  const sendNowButton = root.querySelector("[data-email-campaign-send-now]");
  const scheduleButton = root.querySelector("[data-email-campaign-schedule]");
  const audienceCount = root.querySelector("[data-email-audience-count]");
  const loadStatus = root.querySelector("[data-email-load-status]");
  const retryButton = root.querySelector("[data-email-retry]");
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  root.querySelector("[data-email-timezone]").textContent = `Scheduled times use your device time zone (${timeZone}).`;
  const unsavedGuard = createUnsavedFormsGuard(root, "Email Management");
  let templates = [];
  let campaigns = [];
  let campaignHistory = [];
  let gatewayConfigured = false;
  let recipientEstimate = null;
  let audienceRequestNumber = 0;
  let campaignRequestKey = null;
  const resendRequestKeys = new Map();
  let editingTemplate = null;
  let editingCampaign = null;
  const templateCollection = collection(db, "marketingEmailTemplates");
  const campaignCollection = collection(db, "marketingEmailCampaignDrafts");

  function setStatus(selector, message, state = "info") {
    const element = root.querySelector(selector);
    element.textContent = message;
    element.dataset.state = state;
  }

  function canDiscard() {
    return unsavedGuard.canLeave();
  }

  function setPlanFieldState() {
    const selected = campaignForm.elements.audience.value === "subscription_plan";
    campaignPlanField.hidden = !selected;
    campaignForm.elements.selectedPlanId.disabled = !selected;
    campaignForm.elements.selectedPlanId.required = selected;
  }

  function setRecurrenceFieldState() {
    const custom = campaignForm.elements.recurrence.value === "custom";
    recurrenceField.hidden = !custom;
    campaignForm.elements.customRepeatDays.disabled = !custom;
    campaignForm.elements.customRepeatDays.required = custom;
  }

  function getApiBase() {
    const identityEndpoint = getCustomerIdentityEndpoint();
    return identityEndpoint.slice(0, -"/v1/customer/identity".length);
  }

  async function campaignApiRequest(url, method = "GET", payload, requestKey) {
    if (!user) throw new Error("Administrator sign-in is required.");
    const token = await getIdToken(user, true);
    const headers = { authorization: `Bearer ${token}` };
    if (payload !== undefined) headers["content-type"] = "application/json";
    if (requestKey) headers["idempotency-key"] = requestKey;
    const response = await fetch(url, {
      method,
      headers,
      body: payload === undefined ? undefined : JSON.stringify(payload),
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    });
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("Marketing campaign service returned an invalid response.");
    }
    if (!response.ok) throw new Error(result.error || "Marketing campaign request failed.");
    return result;
  }

  function updateCampaignActionAvailability() {
    const needsEmailGateway = campaignForm.elements.channels.value !== "in_app";
    const hasTemplate = Boolean(findTemplate(campaignTemplateSelect.value));
    const hasRecipients = recipientEstimate?.recipientCount > 0;
    const hasEligibleEmails = campaignForm.elements.channels.value === "in_app"
      || campaignForm.elements.channels.value === "both"
      || recipientEstimate?.eligibleEmailCount > 0;
    const disabled = !hasTemplate
      || !hasRecipients
      || !hasEligibleEmails
      || (needsEmailGateway && !gatewayConfigured);
    sendNowButton.disabled = disabled;
    scheduleButton.disabled = disabled;
  }

  function setPreviewImage(selector, imageUrl) {
    const image = root.querySelector(selector);
    image.hidden = true;
    image.removeAttribute("src");
    if (!imageUrl) return;
    try {
      const url = new URL(imageUrl);
      if (url.protocol !== "https:") return;
      image.src = url.toString();
      image.hidden = false;
    } catch {
      return;
    }
  }

  function clearTemplateForm() {
    templateForm.reset();
    editingTemplate = null;
    templatePreview.hidden = true;
    root.querySelector("[data-email-template-heading]").textContent = "Create a template";
    root.querySelector("[data-email-template-save]").textContent = "Save template";
    templateForm.dispatchEvent(new CustomEvent("settings:discarded", { bubbles: true }));
  }

  function clearCampaignForm() {
    campaignForm.reset();
    editingCampaign = null;
    setPlanFieldState();
    setRecurrenceFieldState();
    campaignPreview.hidden = true;
    setPreviewImage("[data-email-campaign-preview-image]", "");
    recipientEstimate = null;
    audienceRequestNumber += 1;
    campaignRequestKey = null;
    audienceCount.textContent = "Select an audience to load recipient estimates.";
    root.querySelector("[data-email-campaign-heading]").textContent = "Create a campaign draft";
    root.querySelector("[data-email-campaign-save]").textContent = "Save campaign draft";
    campaignForm.dispatchEvent(new CustomEvent("settings:discarded", { bubbles: true }));
    updateCampaignActionAvailability();
  }

  function findTemplate(id) {
    return templates.find((template) => template.id === id);
  }

  function syncTemplateSelect(selectedId = campaignTemplateSelect.value) {
    campaignTemplateSelect.replaceChildren(new Option("Select a saved template", ""));
    for (const template of templates) {
      campaignTemplateSelect.add(new Option(`${template.name} · ${template.subject}`, template.id));
    }
    if (selectedId && !templates.some((template) => template.id === selectedId)) {
      campaignTemplateSelect.add(new Option("Previously selected template (unavailable)", selectedId));
    }
    campaignTemplateSelect.value = selectedId || "";
    root.querySelector("[data-email-campaign-save]").disabled = templates.length === 0;
    updateCampaignActionAvailability();
  }

  function renderTemplates() {
    templateList.replaceChildren();
    if (!templates.length) {
      const empty = document.createElement("li");
      empty.textContent = "No saved marketing email templates.";
      templateList.append(empty);
    }
    for (const template of templates) {
      const item = document.createElement("li");
      const details = document.createElement("span");
      details.textContent = `${template.name} · ${template.subject}`;
      const actions = document.createElement("span");
      actions.className = "email-record-actions";
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "policy-secondary-button";
      edit.textContent = "Edit";
      edit.addEventListener("click", () => {
        if (!canDiscard()) return;
        editingTemplate = template;
        templateForm.elements.name.value = template.name;
        templateForm.elements.templateType.value = template.templateType;
        templateForm.elements.subject.value = template.subject;
        templateForm.elements.body.value = template.body;
        templateForm.elements.imageUrl.value = template.imageUrl || "";
        templateForm.elements.senderName.value = template.senderName;
        templateForm.elements.senderEmail.value = senderEmail;
        templatePreview.hidden = true;
        root.querySelector("[data-email-template-heading]").textContent = "Edit template";
        root.querySelector("[data-email-template-save]").textContent = "Save template changes";
        setStatus("[data-email-template-status]", "Editing an image-capable template for Gmail campaign delivery.");
        templateForm.dispatchEvent(new CustomEvent("settings:discarded", { bubbles: true }));
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "policy-secondary-button";
      remove.textContent = "Delete";
      remove.addEventListener("click", () => void deleteTemplate(template));
      actions.append(edit, remove);
      item.append(details, actions);
      templateList.append(item);
    }
    syncTemplateSelect();
  }

  function renderCampaigns() {
    campaignList.replaceChildren();
    root.querySelector("[data-email-campaign-count]").textContent = String(campaigns.length);
    if (!campaigns.length) {
      const empty = document.createElement("li");
      empty.textContent = "No saved email campaign drafts.";
      campaignList.append(empty);
    }
    for (const campaign of campaigns) {
      const item = document.createElement("li");
      const template = findTemplate(campaign.templateId);
      const details = document.createElement("span");
      details.textContent = `${campaign.name} · ${template?.name || "Template unavailable"} · Draft`;
      const actions = document.createElement("span");
      actions.className = "email-record-actions";
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "policy-secondary-button";
      edit.textContent = "Edit";
      edit.addEventListener("click", () => {
        if (!canDiscard()) return;
        editingCampaign = campaign;
        campaignForm.elements.name.value = campaign.name;
        campaignForm.elements.templateId.value = campaign.templateId;
        campaignForm.elements.audience.value = campaign.audience === "selected-plan"
          ? "subscription_plan"
          : campaign.audience.replaceAll("-", "_");
        campaignForm.elements.selectedPlanId.value = campaign.selectedPlanId;
        campaignForm.elements.startDate.value = campaign.startDate;
        campaignForm.elements.startTime.value = campaign.startTime;
        campaignForm.elements.channels.value = campaign.channels || "email";
        campaignForm.elements.recurrence.value = campaign.repeatEveryDays
          ? String(campaign.repeatEveryDays)
          : campaign.customRepeatDays
            ? "custom"
            : "none";
        campaignForm.elements.customRepeatDays.value = campaign.customRepeatDays || "7";
        setPlanFieldState();
        setRecurrenceFieldState();
        campaignPreview.hidden = true;
        root.querySelector("[data-email-campaign-heading]").textContent = "Edit email campaign draft";
        root.querySelector("[data-email-campaign-save]").textContent = "Save draft changes";
        campaignForm.dispatchEvent(new CustomEvent("settings:discarded", { bubbles: true }));
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "policy-secondary-button";
      remove.textContent = "Delete";
      remove.addEventListener("click", () => void deleteCampaign(campaign));
      actions.append(edit, remove);
      item.append(details, actions);
      campaignList.append(item);
    }
  }

  function formatTimestamp(value) {
    const timestamp = Number(value);
    if (!Number.isFinite(timestamp) || timestamp <= 0) return "—";
    return new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(timestamp));
  }

  function makeActionButton(text, handler, className = "policy-secondary-button") {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.textContent = text;
    button.addEventListener("click", () => void handler());
    return button;
  }

  function renderCampaignHistory() {
    deliveryHistoryBody.replaceChildren();
    campaignReports.replaceChildren();
    deliveryHistoryEmpty.hidden = campaignHistory.length > 0;
    let accepted = 0;
    let failed = 0;
    for (const campaign of campaignHistory) {
      accepted += Number(campaign.email_sent_count || 0);
      failed += Number(campaign.email_failed_count || 0);
      const row = document.createElement("tr");
      const name = document.createElement("td");
      name.textContent = campaign.name;
      row.append(name);
      const audienceCell = document.createElement("td");
      const audienceLabel = audiences.find(([key]) => key === campaign.audience)?.[1] || campaign.audience;
      audienceCell.textContent = campaign.audience === "subscription_plan"
        ? `${audienceLabel} · ${campaign.plan_id || "Plan unavailable"}`
        : audienceLabel;
      row.append(audienceCell);
      const scheduleCell = document.createElement("td");
      scheduleCell.textContent = Number(campaign.planned_at_ms) > Number(campaign.created_at_ms)
        ? formatTimestamp(campaign.planned_at_ms)
        : "Send now";
      if (campaign.repeat_every_days) {
        scheduleCell.textContent += ` · Every ${campaign.repeat_every_days} day(s)`;
      }
      row.append(scheduleCell);
      const recipientCell = document.createElement("td");
      recipientCell.textContent = `${Number(campaign.recipient_count || 0).toLocaleString("en-IN")} audience`;
      row.append(recipientCell);
      const statusCell = document.createElement("td");
      statusCell.textContent = campaignStatuses[campaign.status] || campaign.status;
      row.append(statusCell);
      const actionCell = document.createElement("td");
      const actions = document.createElement("div");
      actions.className = "email-record-actions";
      actions.append(makeActionButton("Reports", () => void loadCampaignRuns(campaign)));
      if (["scheduled", "active", "sending"].includes(campaign.status)) {
        actions.append(makeActionButton("Pause", () => updateCampaignState(campaign, "pause")));
      } else if (["paused", "paused_quota", "paused_error"].includes(campaign.status)) {
        actions.append(makeActionButton("Resume", () => updateCampaignState(campaign, "resume")));
      }
      if (campaign.channels !== "in_app"
        && !["sending", "paused", "paused_quota", "paused_error"].includes(campaign.status)) {
        const scope = document.createElement("select");
        scope.setAttribute("aria-label", `Resend audience for ${campaign.name}`);
        scope.add(new Option("Failed only", "failed_only"));
        scope.add(new Option("Everyone", "everyone"));
        actions.append(scope, makeActionButton("Resend", () => resendCampaign(campaign, scope.value)));
      }
      actionCell.append(actions);
      row.append(actionCell);
      deliveryHistoryBody.append(row);
    }
    root.querySelector("[data-email-sent-count]").textContent = accepted.toLocaleString("en-IN");
    root.querySelector("[data-email-success-count]").textContent = accepted.toLocaleString("en-IN");
    root.querySelector("[data-email-failed-count]").textContent = failed.toLocaleString("en-IN");
  }

  async function loadCampaignHistory() {
    try {
      const result = await campaignApiRequest(`${getApiBase()}/v1/admin/marketing-email-campaigns`);
      if (!Array.isArray(result.campaigns) || typeof result.gatewayConfigured !== "boolean") {
        throw new Error("Campaign status returned an invalid response.");
      }
      campaignHistory = result.campaigns;
      gatewayConfigured = result.gatewayConfigured;
      root.querySelector("[data-email-gateway-heading]").textContent = gatewayConfigured
        ? `Gmail campaign gateway ready · ${senderEmail}`
        : "Google Apps Script Gmail gateway is not configured.";
      root.querySelector("[data-email-gateway-description]").textContent = gatewayConfigured
        ? "Campaign sends use Gmail with a hard daily quota stop. Emails are sent only to customers who opted in and verified their address; reports show acceptance by Gmail, not confirmed inbox delivery."
        : "Save templates and drafts now. To enable sending, follow apps-script/SETUP.md, deploy the Web App as judo.supportcare@gmail.com, and configure the two Cloudflare Worker secrets.";
      renderCampaignHistory();
      updateCampaignActionAvailability();
    } catch (error) {
      gatewayConfigured = false;
      campaignHistory = [];
      renderCampaignHistory();
      root.querySelector("[data-email-gateway-heading]").textContent = "Gmail campaign service unavailable.";
      root.querySelector("[data-email-gateway-description]").textContent = error instanceof Error
        ? error.message
        : "Could not load delivery reports. No campaign was sent.";
      updateCampaignActionAvailability();
    }
  }

  async function loadCampaignRuns(campaign) {
    campaignReports.replaceChildren();
    const status = document.createElement("p");
    status.className = "payments-status";
    status.textContent = `Loading delivery history for ${campaign.name}…`;
    campaignReports.append(status);
    try {
      const result = await campaignApiRequest(
        `${getApiBase()}/v1/admin/marketing-email-campaigns/${encodeURIComponent(campaign.id)}/runs`,
      );
      if (!Array.isArray(result.runs)) throw new Error("Campaign run report returned an invalid response.");
      const list = document.createElement("ul");
      for (const run of result.runs) {
        const item = document.createElement("li");
        const label = run.run_type === "resend_failed"
          ? "Resend failed recipients"
          : run.run_type === "resend_all"
            ? "Resend everyone"
            : "Scheduled run";
        const emailReport = run.channels === "in_app"
          ? "Email not selected"
          : `${Number(run.email_sent_count || 0)} accepted by Gmail · ${Number(run.email_failed_count || 0)} failed · ${Number(run.email_skipped_count || 0)} skipped for consent · ${Number(run.email_pending_count || 0)} pending/uncertain`;
        item.textContent = `#${run.run_number} · ${label} · ${campaignStatuses[run.status] || run.status} · ${formatTimestamp(run.started_at_ms)} · ${emailReport} · In-app: ${run.in_app_status || "not selected"}`;
        list.append(item);
      }
      if (!result.runs.length) {
        const empty = document.createElement("li");
        empty.textContent = "The campaign is queued; no delivery run has started yet.";
        list.append(empty);
      }
      const heading = document.createElement("h3");
      heading.textContent = `Delivery report · ${campaign.name}`;
      const close = makeActionButton("Close report", () => campaignReports.replaceChildren());
      campaignReports.replaceChildren(heading, close, list);
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Could not load this delivery report.";
      status.dataset.state = "error";
    }
  }

  async function updateCampaignState(campaign, action) {
    try {
      await campaignApiRequest(
        `${getApiBase()}/v1/admin/marketing-email-campaigns/${encodeURIComponent(campaign.id)}/${action}`,
        "POST",
        {},
      );
      await loadCampaignHistory();
    } catch (error) {
      setStatus("[data-email-campaign-status]", error instanceof Error ? error.message : "Campaign state could not be changed.", "error");
    }
  }

  async function resendCampaign(campaign, scope) {
    const target = scope === "everyone" ? "everyone in the campaign snapshot" : "only failed email recipients";
    if (!window.confirm(`Resend “${campaign.name}” to ${target}? Opt-outs and unverified addresses will still be skipped.`)) return;
    const requestKeyName = `${campaign.id}:${scope}`;
    const requestKey = resendRequestKeys.get(requestKeyName) || crypto.randomUUID();
    resendRequestKeys.set(requestKeyName, requestKey);
    try {
      await campaignApiRequest(
        `${getApiBase()}/v1/admin/marketing-email-campaigns/${encodeURIComponent(campaign.id)}/resend`,
        "POST",
        { scope },
        requestKey,
      );
      resendRequestKeys.delete(requestKeyName);
      setStatus("[data-email-campaign-status]", "Resend queued. Current consent will be checked again before each email.", "success");
      await loadCampaignHistory();
    } catch (error) {
      setStatus("[data-email-campaign-status]", error instanceof Error ? error.message : "Campaign resend could not be queued.", "error");
    }
  }

  async function loadCampaignAudienceCount() {
    const requestNumber = ++audienceRequestNumber;
    recipientEstimate = null;
    updateCampaignActionAvailability();
    const audience = campaignForm.elements.audience.value;
    const planId = campaignForm.elements.selectedPlanId.value.trim();
    if (!audience) {
      audienceCount.textContent = "Select an audience to load recipient estimates.";
      return;
    }
    if (audience === "subscription_plan" && !planId) {
      audienceCount.textContent = "Select a subscription plan to load recipient estimates.";
      return;
    }
    audienceCount.textContent = "Loading audience and consent totals…";
    try {
      const url = new URL(`${getApiBase()}/v1/admin/marketing-email-campaigns/audience`);
      url.searchParams.set("audience", audience);
      if (planId) url.searchParams.set("planId", planId);
      const result = await campaignApiRequest(url.toString());
      if (requestNumber !== audienceRequestNumber) return;
      if (!Number.isSafeInteger(result.recipientCount)
        || !Number.isSafeInteger(result.eligibleEmailCount)) {
        throw new Error("Campaign audience count returned an invalid response.");
      }
      recipientEstimate = result;
      audienceCount.textContent = `${result.recipientCount.toLocaleString("en-IN")} in-app audience · ${result.eligibleEmailCount.toLocaleString("en-IN")} opted-in and verified email addresses`;
      updateCampaignActionAvailability();
    } catch (error) {
      if (requestNumber !== audienceRequestNumber) return;
      audienceCount.textContent = error instanceof Error ? error.message : "Could not load the campaign audience.";
    }
  }

  function renderActivity() {
    activityList.replaceChildren();
    const records = [
      ...templates.map((record) => ({ ...record, recordType: "Template" })),
      ...campaigns.map((record) => ({ ...record, recordType: "Campaign draft" })),
    ].sort((a, b) => timestampValue(b.updatedAt) - timestampValue(a.updatedAt)).slice(0, 8);
    if (!records.length) {
      const empty = document.createElement("li");
      empty.textContent = "No email template or campaign draft activity yet.";
      activityList.append(empty);
      return;
    }
    for (const record of records) {
      const item = document.createElement("li");
      item.textContent = `${record.recordType}: ${record.name} · Updated ${localDateTime(record.updatedAt)}`;
      activityList.append(item);
    }
  }

  function previewTemplate() {
    const from = `${templateForm.elements.senderName.value.trim()} <${senderEmail}>`;
    root.querySelector("[data-email-preview-from]").textContent = from.trim();
    root.querySelector("[data-email-preview-subject]").textContent = templateForm.elements.subject.value.trim();
    root.querySelector("[data-email-preview-body]").textContent = templateForm.elements.body.value;
    setPreviewImage("[data-email-preview-image]", templateForm.elements.imageUrl.value.trim());
    templatePreview.hidden = false;
    setStatus("[data-email-template-status]", "Template preview only. No email was sent.");
  }

  function previewCampaign() {
    const template = findTemplate(campaignTemplateSelect.value);
    if (!template) {
      setStatus("[data-email-campaign-status]", "Select a saved email template before previewing.", "error");
      return;
    }
    const audience = audiences.find(([key]) => key === campaignForm.elements.audience.value)?.[1] || "Unknown audience";
    root.querySelector("[data-email-campaign-preview-audience]").textContent = audience;
    root.querySelector("[data-email-campaign-preview-from]").textContent = `${template.senderName} <${senderEmail}>`;
    root.querySelector("[data-email-campaign-preview-subject]").textContent = template.subject;
    root.querySelector("[data-email-campaign-preview-body]").textContent = template.body;
    setPreviewImage("[data-email-campaign-preview-image]", template.imageUrl || "");
    campaignPreview.hidden = false;
    setStatus("[data-email-campaign-status]", "Campaign preview only. No campaign was queued or sent.");
  }

  async function loadEmailData() {
    loadStatus.textContent = "Loading saved email templates and drafts…";
    retryButton.hidden = true;
    try {
      const [templateSnapshot, campaignSnapshot] = await Promise.all([
        getDocs(query(templateCollection, orderBy("updatedAt", "desc"), limit(maxRecords))),
        getDocs(query(campaignCollection, orderBy("updatedAt", "desc"), limit(maxRecords))),
      ]);
      templates = templateSnapshot.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() }));
      campaigns = campaignSnapshot.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() }));
      renderTemplates();
      renderCampaigns();
      renderActivity();
      loadStatus.textContent = "Email templates and campaign drafts loaded.";
      loadStatus.dataset.state = "success";
      void loadCampaignHistory();
      return true;
    } catch (error) {
      console.error("Could not load JUDO email drafts.", error);
      loadStatus.textContent = error?.code === "permission-denied"
        ? "Firestore denied access. Confirm the latest Email Management rules are deployed and that this account has owner/admin access."
        : "Could not load email drafts. Check the Firebase connection and retry.";
      loadStatus.dataset.state = "error";
      retryButton.hidden = false;
      return false;
    }
  }

  async function saveRecord(form, collectionRef, existing, values, statusSelector, savedMessage) {
    if (!user?.uid) {
      setStatus(statusSelector, "Administrator sign-in is required.", "error");
      return false;
    }
    try {
      const target = existing
        ? doc(db, collectionRef.path, existing.id)
        : doc(collectionRef);
      await setDoc(target, {
        ...values,
        createdAt: existing?.createdAt || serverTimestamp(),
        createdBy: existing?.createdBy || user.uid,
        updatedAt: serverTimestamp(),
        updatedBy: user.uid,
      });
      form.dispatchEvent(new CustomEvent("settings:saved", { bubbles: true }));
      form.reset();
      setStatus(statusSelector, savedMessage, "success");
      return true;
    } catch (error) {
      console.error("Could not save JUDO email draft.", error);
      setStatus(statusSelector, error?.code === "permission-denied"
        ? "Firestore denied access. Confirm the latest Email Management rules are deployed and this account has owner/admin access."
        : "Could not save this email draft. No email was sent.", "error");
      return false;
    }
  }

  async function saveTemplate(event) {
    event.preventDefault();
    const requiredValues = [
      templateForm.elements.name.value,
      templateForm.elements.subject.value,
      templateForm.elements.body.value,
      templateForm.elements.senderName.value,
    ];
    if (requiredValues.some((value) => !value.trim())) {
      setStatus("[data-email-template-status]", "Complete all required template fields.", "error");
      return;
    }
    const enteredSenderEmail = templateForm.elements.senderEmail.value.trim();
    if (!emailPattern.test(enteredSenderEmail) || enteredSenderEmail !== senderEmail) {
      setStatus("[data-email-template-status]", `Campaign sender must be ${senderEmail}.`, "error");
      templateForm.elements.senderEmail.focus();
      return;
    }
    const imageUrl = templateForm.elements.imageUrl.value.trim();
    if (imageUrl) {
      try {
        if (new URL(imageUrl).protocol !== "https:") throw new Error("invalid image URL");
      } catch {
        setStatus("[data-email-template-status]", "Enter a valid HTTPS image URL or leave the field empty.", "error");
        templateForm.elements.imageUrl.focus();
        return;
      }
    }
    const values = {
      name: templateForm.elements.name.value.trim(),
      templateType: templateForm.elements.templateType.value,
      subject: templateForm.elements.subject.value.trim(),
      body: templateForm.elements.body.value.trim(),
      imageUrl,
      senderName: templateForm.elements.senderName.value.trim(),
      senderEmail,
    };
    const saved = await saveRecord(
      templateForm,
      templateCollection,
      editingTemplate,
      values,
      "[data-email-template-status]",
      "Image-capable template saved. No email was sent.",
    );
    if (saved) {
      editingTemplate = null;
      templatePreview.hidden = true;
      root.querySelector("[data-email-template-heading]").textContent = "Create a template";
      root.querySelector("[data-email-template-save]").textContent = "Save template";
      if (!await loadEmailData()) setStatus("[data-email-template-status]", "Template saved, but lists could not refresh. Retry to confirm it.", "error");
    }
  }

  async function saveEmailCampaign(event) {
    event.preventDefault();
    if (!campaignForm.elements.name.value.trim()) {
      setStatus("[data-email-campaign-status]", "Enter a campaign name.", "error");
      campaignForm.elements.name.focus();
      return;
    }
    if (!findTemplate(campaignForm.elements.templateId.value)) {
      setStatus("[data-email-campaign-status]", "Select an available saved email template.", "error");
      campaignTemplateSelect.focus();
      return;
    }
    const selectedPlanId = campaignForm.elements.audience.value === "subscription_plan"
      ? campaignForm.elements.selectedPlanId.value.trim()
      : "";
    if (campaignForm.elements.audience.value === "subscription_plan" && !planIdPattern.test(selectedPlanId)) {
      setStatus("[data-email-campaign-status]", "Enter a valid subscription plan ID.", "error");
      campaignForm.elements.selectedPlanId.focus();
      return;
    }
    const startDate = campaignForm.elements.startDate.value;
    const startTime = campaignForm.elements.startTime.value;
    if (Boolean(startDate) !== Boolean(startTime)) {
      setStatus("[data-email-campaign-status]", "Enter both a planned date and time, or leave both empty.", "error");
      return;
    }
    const values = {
      name: campaignForm.elements.name.value.trim(),
      templateId: campaignForm.elements.templateId.value,
      audience: campaignForm.elements.audience.value,
      selectedPlanId,
      startDate,
      startTime,
      timeZone,
      channels: campaignForm.elements.channels.value,
      repeatEveryDays: campaignForm.elements.recurrence.value === "custom"
        ? null
        : campaignForm.elements.recurrence.value === "none"
          ? null
          : Number(campaignForm.elements.recurrence.value),
      customRepeatDays: campaignForm.elements.recurrence.value === "custom"
        ? Number(campaignForm.elements.customRepeatDays.value)
        : null,
      status: "draft",
    };
    const saved = await saveRecord(
      campaignForm,
      campaignCollection,
      editingCampaign,
      values,
      "[data-email-campaign-status]",
      "Campaign draft saved. No email was sent or scheduled.",
    );
    if (saved) {
      editingCampaign = null;
      campaignPreview.hidden = true;
      root.querySelector("[data-email-campaign-heading]").textContent = "Create a campaign draft";
      root.querySelector("[data-email-campaign-save]").textContent = "Save campaign draft";
      setPlanFieldState();
      setRecurrenceFieldState();
      campaignRequestKey = null;
      updateCampaignActionAvailability();
      if (!await loadEmailData()) setStatus("[data-email-campaign-status]", "Campaign draft saved, but lists could not refresh. Retry to confirm it.", "error");
    }
  }

  function getCampaignScheduleTimestamp() {
    const date = campaignForm.elements.startDate.value;
    const time = campaignForm.elements.startTime.value;
    if (!date || !time) {
      throw new Error("Choose both a schedule date and time.");
    }
    const timestamp = new Date(`${date}T${time}:00`).getTime();
    if (!Number.isFinite(timestamp) || timestamp <= Date.now()) {
      throw new Error("The campaign schedule must be in the future.");
    }
    return timestamp;
  }

  function getCampaignRepeatDays() {
    const recurrence = campaignForm.elements.recurrence.value;
    if (recurrence === "none") return null;
    const days = recurrence === "custom"
      ? Number(campaignForm.elements.customRepeatDays.value)
      : Number(recurrence);
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      throw new Error("Choose a repeat interval from 1 to 365 days.");
    }
    return days;
  }

  async function launchCampaign(schedule) {
    if (!campaignForm.reportValidity()) return;
    const template = findTemplate(campaignForm.elements.templateId.value);
    if (!template) {
      setStatus("[data-email-campaign-status]", "Select an available saved email template.", "error");
      return;
    }
    const channels = campaignForm.elements.channels.value;
    if (channels !== "in_app" && !gatewayConfigured) {
      setStatus("[data-email-campaign-status]", "Configure the Google Apps Script Gmail gateway before launching an email campaign.", "error");
      return;
    }
    let plannedAtMs = null;
    let repeatEveryDays;
    try {
      if (schedule) plannedAtMs = getCampaignScheduleTimestamp();
      repeatEveryDays = getCampaignRepeatDays();
    } catch (error) {
      setStatus("[data-email-campaign-status]", error.message, "error");
      return;
    }
    if (channels !== "email" && template.body.length > 1_000) {
      setStatus("[data-email-campaign-status]", "Email and in-app campaigns require a message of 1,000 characters or fewer.", "error");
      return;
    }
    const selectedPlanId = campaignForm.elements.audience.value === "subscription_plan"
      ? campaignForm.elements.selectedPlanId.value.trim()
      : "";
    if (campaignForm.elements.audience.value === "subscription_plan" && !planIdPattern.test(selectedPlanId)) {
      setStatus("[data-email-campaign-status]", "Enter a valid subscription plan ID.", "error");
      return;
    }

    await loadCampaignAudienceCount();
    if (!recipientEstimate || recipientEstimate.recipientCount < 1) {
      setStatus("[data-email-campaign-status]", "The selected audience has no recipients or could not be loaded.", "error");
      return;
    }
    if (channels === "email" && recipientEstimate.eligibleEmailCount < 1) {
      setStatus("[data-email-campaign-status]", "No verified, opted-in email addresses are in the selected audience.", "error");
      return;
    }
    const repeatDescription = repeatEveryDays ? ` Repeats every ${repeatEveryDays} day(s) until paused.` : "";
    const timingDescription = schedule ? `for ${formatTimestamp(plannedAtMs)}` : "now";
    const targetCount = channels === "email"
      ? recipientEstimate.eligibleEmailCount
      : recipientEstimate.recipientCount;
    const confirmText = `${schedule ? "Schedule" : "Queue"} “${campaignForm.elements.name.value.trim()}” ${timingDescription} for ${targetCount.toLocaleString("en-IN")} ${channels === "email" ? "eligible email recipient(s)" : "customer(s)"}?${repeatDescription}`;
    if (!window.confirm(confirmText)) return;

    sendNowButton.disabled = true;
    scheduleButton.disabled = true;
    setStatus("[data-email-campaign-status]", schedule ? "Scheduling campaign…" : "Queueing campaign…");
    campaignRequestKey ||= crypto.randomUUID();
    try {
      const result = await campaignApiRequest(
        `${getApiBase()}/v1/admin/marketing-email-campaigns`,
        "POST",
        {
          name: campaignForm.elements.name.value.trim(),
          subject: template.subject,
          message: template.body,
          imageUrl: template.imageUrl || null,
          senderName: template.senderName,
          senderEmail,
          audience: campaignForm.elements.audience.value,
          planId: selectedPlanId || null,
          channels,
          plannedAtMs,
          repeatEveryDays,
        },
        campaignRequestKey,
      );
      campaignRequestKey = null;
      const queuedMessage = result.campaign?.status === "scheduled"
        ? `Campaign scheduled for ${formatTimestamp(result.campaign.planned_at_ms)}.`
        : "Campaign queued. The Worker scheduler will process it shortly.";
      setStatus(`${queuedMessage} Audience snapshot: ${result.recipientCount}. Email sends are reported as accepted by Gmail, not confirmed in inbox.`, "success");
      await loadCampaignHistory();
    } catch (error) {
      setStatus("[data-email-campaign-status]", error instanceof Error ? error.message : "Campaign could not be queued.", "error");
    } finally {
      updateCampaignActionAvailability();
    }
  }

  async function deleteTemplate(template) {
    if (!canDiscard()) return;
    if (!window.confirm(`Delete the email template “${template.name}”? Existing campaign drafts will be kept.`)) return;
    try {
      await deleteDoc(doc(db, templateCollection.path, template.id));
      if (editingTemplate?.id === template.id) clearTemplateForm();
      setStatus("[data-email-template-status]", "Template deleted.", "success");
      await loadEmailData();
    } catch (error) {
      console.error("Could not delete JUDO email template.", error);
      setStatus("[data-email-template-status]", error?.code === "permission-denied"
        ? "Firestore denied access. Confirm Email Management rules and owner/admin access."
        : "Could not delete this email template.", "error");
    }
  }

  async function deleteCampaign(campaign) {
    if (!canDiscard()) return;
    if (!window.confirm(`Delete the unsent email campaign draft “${campaign.name}”?`)) return;
    try {
      await deleteDoc(doc(db, campaignCollection.path, campaign.id));
      if (editingCampaign?.id === campaign.id) clearCampaignForm();
      setStatus("[data-email-campaign-status]", "Campaign draft deleted.", "success");
      await loadEmailData();
    } catch (error) {
      console.error("Could not delete JUDO email campaign draft.", error);
      setStatus("[data-email-campaign-status]", error?.code === "permission-denied"
        ? "Firestore denied access. Confirm Email Management rules and owner/admin access."
        : "Could not delete this email campaign draft.", "error");
    }
  }

  function resetFormOnCancel(clear) {
    if (!canDiscard()) return;
    clear();
  }

  templateForm.addEventListener("submit", (event) => void saveTemplate(event));
  campaignForm.addEventListener("submit", (event) => void saveEmailCampaign(event));
  templateForm.addEventListener("change", (event) => {
    if (event.target === templateForm.elements.senderEmail) {
      event.target.value = event.target.value.trim();
    }
  });
  campaignForm.addEventListener("change", (event) => {
    if (event.target === campaignForm.elements.audience) {
      setPlanFieldState();
      void loadCampaignAudienceCount();
    }
    if (event.target === campaignForm.elements.selectedPlanId) {
      void loadCampaignAudienceCount();
    }
    if (event.target === campaignForm.elements.recurrence) setRecurrenceFieldState();
    if (event.target === campaignForm.elements.channels) updateCampaignActionAvailability();
  });
  campaignForm.addEventListener("input", () => {
    campaignRequestKey = null;
  });
  root.querySelector("[data-email-template-preview-button]").addEventListener("click", previewTemplate);
  root.querySelector("[data-email-campaign-preview-button]").addEventListener("click", previewCampaign);
  sendNowButton.addEventListener("click", () => void launchCampaign(false));
  scheduleButton.addEventListener("click", () => void launchCampaign(true));
  root.querySelector("[data-email-template-cancel]").addEventListener("click", () => resetFormOnCancel(clearTemplateForm));
  root.querySelector("[data-email-campaign-cancel]").addEventListener("click", () => resetFormOnCancel(clearCampaignForm));
  retryButton.addEventListener("click", () => void loadEmailData());
  setPlanFieldState();
  setRecurrenceFieldState();
  syncTemplateSelect("");
  void loadEmailData();
  return { canLeave: unsavedGuard.canLeave };
}
