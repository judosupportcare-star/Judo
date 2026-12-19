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
import { db } from "../components/firestore.js";
import { createUnsavedFormsGuard } from "./unsaved-forms.js";

const campaignTypes = [
  ["promotional", "Promotional campaign"],
  ["product-announcement", "New product announcement"],
  ["subscription-promotion", "Subscription promotion"],
  ["discount-announcement", "Discount announcement"],
  ["general-announcement", "General announcement"],
  ["custom", "Custom campaign"],
];

const audiences = [
  ["all-customers", "All customers"],
  ["new-customers", "New customers"],
  ["active-customers", "Active customers"],
  ["inactive-customers", "Inactive customers"],
  ["trial-users", "Trial users"],
  ["active-subscribers", "Active subscribers"],
  ["expired-subscribers", "Expired subscribers"],
  ["selected-plan", "Customers on a selected plan"],
];

const maxDrafts = 100;
const planIdPattern = /^[A-Za-z0-9_-]{1,64}$/;

function safeHttpsUrl(value, label) {
  const normalized = value.trim();
  if (!normalized) return "";
  let url;
  try {
    url = new URL(normalized);
  } catch {
    throw new Error(`Enter a valid HTTPS ${label} URL.`);
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error(`Enter a valid HTTPS ${label} URL without embedded credentials.`);
  }
  return url.href;
}

function audienceLabel(value) {
  return audiences.find(([key]) => key === value)?.[1] || "Unknown audience";
}

function campaignTypeLabel(value) {
  return campaignTypes.find(([key]) => key === value)?.[1] || "Unknown type";
}

function plannedStartLabel(campaign) {
  if (!campaign.startDate && !campaign.startTime) return "Not planned";
  return `${campaign.startDate} ${campaign.startTime} (${campaign.timeZone || "local time"})`;
}

export function initializeCustomCampaignManagement(root, { user, role, onOpenNotifications }) {
  if (!root) {
    throw new Error("The JUDO Marketing page could not be initialized.");
  }
  if (role !== "owner" && role !== "admin") {
    root.innerHTML = `
      <section class="dashboard-placeholder">
        <p class="dashboard-eyebrow">JUDO ADMINISTRATION</p>
        <h1>Marketing access restricted</h1>
        <p>Only owner and admin accounts can manage campaign drafts.</p>
      </section>
    `;
    return { canLeave: () => true };
  }

  root.innerHTML = `
    <div class="dashboard-content marketing-management">
      <section class="marketing-campaigns-panel">
        <aside class="marketing-delivery-notice" role="note">
          <strong>Drafts only — no customer notifications are sent or scheduled.</strong>
          <span>The current customer notification backend manages automatic templates and records existing delivery attempts, but has no campaign dispatch or audience-estimation endpoint. Recipient totals and delivery results are unavailable.</span>
          <button type="button" class="policy-secondary-button" data-marketing-open-notifications>Open existing Customer Notifications settings &amp; history</button>
        </aside>
        <section class="marketing-summary-grid" aria-label="Campaign status overview">
          <article class="dashboard-card marketing-summary-card"><p class="dashboard-eyebrow">RECENT DRAFTS LOADED</p><strong data-marketing-total>—</strong><span>Most recently updated drafts, up to 100</span></article>
          <article class="dashboard-card marketing-summary-card"><p class="dashboard-eyebrow">ACTIVE CAMPAIGNS</p><strong>Not available</strong><span>Dispatch is not implemented</span></article>
          <article class="dashboard-card marketing-summary-card"><p class="dashboard-eyebrow">SCHEDULED</p><strong>Not available</strong><span>No reliable campaign scheduler</span></article>
          <article class="dashboard-card marketing-summary-card"><p class="dashboard-eyebrow">COMPLETED</p><strong>Not available</strong><span>No campaign delivery history</span></article>
          <article class="dashboard-card marketing-summary-card"><p class="dashboard-eyebrow">TOTAL RECIPIENTS</p><strong>Not calculated</strong><span>Audience rules are saved, not resolved</span></article>
        </section>
        <div class="marketing-layout">
          <form class="dashboard-card marketing-editor" data-marketing-form>
            <div class="dashboard-card-heading">
              <div><p class="dashboard-eyebrow">CAMPAIGN DRAFT</p><h2 data-marketing-form-heading>New campaign</h2></div>
              <span class="marketing-draft-badge">Draft</span>
            </div>
            <p class="marketing-form-note">Audience and start time are planning details only. Saving a draft does not contact customers or create a scheduled job.</p>
            <label class="payments-filter-field"><span>Campaign name</span><input name="name" maxlength="100" required></label>
            <label class="payments-filter-field"><span>Description</span><textarea name="description" rows="3" maxlength="500"></textarea></label>
            <label class="payments-filter-field"><span>Campaign type</span>
              <select name="campaignType" required>${campaignTypes.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select>
            </label>
            <label class="payments-filter-field"><span>Notification title</span><input name="notificationTitle" maxlength="120" required></label>
            <label class="payments-filter-field"><span>Notification message</span><textarea name="notificationMessage" rows="4" maxlength="2000" required></textarea></label>
            <label class="payments-filter-field"><span>Image URL (optional)</span><input name="imageUrl" type="url" maxlength="2048" placeholder="https://…"></label>
            <label class="payments-filter-field"><span>Action link (optional)</span><input name="actionUrl" type="url" maxlength="2048" placeholder="https://…"></label>
            <fieldset class="marketing-audience">
              <legend>Target audience</legend>
              <label class="payments-filter-field"><span>Audience rule</span>
                <select name="audience" required>${audiences.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select>
              </label>
              <label class="payments-filter-field" data-marketing-plan-field hidden><span>Subscription plan ID</span><input name="selectedPlanId" maxlength="64" pattern="[A-Za-z0-9_-]{1,64}" placeholder="For example: monthly"></label>
              <p class="marketing-form-note">No customer profile data is loaded for targeting in Stage 1. Recipient eligibility, consent, and counts must be resolved by a future trusted dispatch service.</p>
            </fieldset>
            <fieldset class="marketing-start">
              <legend>Planned start (optional)</legend>
              <div class="marketing-start-fields">
                <label class="payments-filter-field"><span>Date</span><input name="startDate" type="date"></label>
                <label class="payments-filter-field"><span>Time</span><input name="startTime" type="time"></label>
              </div>
              <p class="marketing-form-note" data-marketing-timezone>Times use this browser’s local timezone. Stored for planning only; no automatic scheduling will occur.</p>
            </fieldset>
            <section class="marketing-preview" data-marketing-preview hidden aria-live="polite">
              <p class="dashboard-eyebrow">CUSTOMER MESSAGE PREVIEW</p>
              <article class="marketing-preview-card">
                <img data-marketing-preview-image alt="" hidden>
                <h3 data-marketing-preview-title></h3>
                <p data-marketing-preview-message></p>
                <a data-marketing-preview-link target="_blank" rel="noopener noreferrer" hidden>Learn more</a>
              </article>
            </section>
            <p class="payments-status" data-marketing-form-status role="status" aria-live="polite"></p>
            <div class="settings-actions marketing-editor-actions">
              <button type="button" class="policy-secondary-button" data-marketing-preview-button>Preview</button>
              <button type="button" class="policy-secondary-button" data-marketing-cancel>Cancel</button>
              <button type="submit" class="dashboard-refresh" data-marketing-save>Save as draft</button>
              <button type="button" class="policy-secondary-button" disabled title="Campaign delivery is not configured.">Send now</button>
              <button type="button" class="policy-secondary-button" disabled title="A trusted campaign scheduler is not configured.">Schedule</button>
            </div>
          </form>
          <section class="dashboard-card marketing-list-card">
            <div class="dashboard-card-heading">
              <div><p class="dashboard-eyebrow">CAMPAIGN MANAGEMENT</p><h2>Saved campaign drafts</h2></div>
              <button type="button" class="policy-secondary-button" data-marketing-new>New draft</button>
            </div>
            <div class="marketing-list-filters">
              <label class="payments-filter-field"><span>Search drafts</span><input type="search" data-marketing-search placeholder="Campaign or title"></label>
              <label class="payments-filter-field"><span>Audience</span><select data-marketing-audience-filter><option value="">All audiences</option>${audiences.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select></label>
            </div>
            <p class="payments-status" data-marketing-list-status role="status" aria-live="polite">Loading saved campaign drafts…</p>
            <button type="button" class="policy-secondary-button" data-marketing-retry hidden>Retry loading drafts</button>
            <p class="dashboard-empty" data-marketing-empty hidden>No campaign drafts yet. Create one to begin.</p>
            <div class="dashboard-table-wrap" data-marketing-table-wrap hidden>
              <table class="dashboard-table">
                <thead><tr><th>Campaign</th><th>Type</th><th>Audience</th><th>Planned start</th><th>Status</th><th>Actions</th></tr></thead>
                <tbody data-marketing-list></tbody>
              </table>
            </div>
            <p class="marketing-form-note">Only the 100 most recently updated drafts are loaded.</p>
          </section>
        </div>
      </section>
    </div>
  `;

  const form = root.querySelector("[data-marketing-form]");
  const formStatus = root.querySelector("[data-marketing-form-status]");
  const listStatus = root.querySelector("[data-marketing-list-status]");
  const retryButton = root.querySelector("[data-marketing-retry]");
  const emptyState = root.querySelector("[data-marketing-empty]");
  const tableWrap = root.querySelector("[data-marketing-table-wrap]");
  const list = root.querySelector("[data-marketing-list]");
  const planField = root.querySelector("[data-marketing-plan-field]");
  const preview = root.querySelector("[data-marketing-preview]");
  const previewImage = root.querySelector("[data-marketing-preview-image]");
  const previewLink = root.querySelector("[data-marketing-preview-link]");
  const audienceFilter = root.querySelector("[data-marketing-audience-filter]");
  const searchInput = root.querySelector("[data-marketing-search]");
  const saveButton = root.querySelector("[data-marketing-save]");
  const currentTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  root.querySelector("[data-marketing-timezone]").textContent = `Times use this browser's local timezone (${currentTimeZone}). Stored for planning only; no automatic scheduling will occur.`;
  const unsavedGuard = createUnsavedFormsGuard(
    root,
    "Marketing campaign",
  );
  let campaigns = [];
  let editingCampaign = null;
  let formIsDirty = false;

  function setFormStatus(message, state = "info") {
    formStatus.textContent = message;
    formStatus.dataset.state = state;
  }

  function updatePlanField() {
    const usesPlanAudience = form.elements.audience.value === "selected-plan";
    planField.hidden = !usesPlanAudience;
    form.elements.selectedPlanId.disabled = !usesPlanAudience;
    form.elements.selectedPlanId.required = usesPlanAudience;
  }

  function mayDiscardEdits() {
    if (!formIsDirty) return true;
    if (!window.confirm("Discard your unsaved campaign draft changes?")) return false;
    form.reset();
    formIsDirty = false;
    editingCampaign = null;
    updatePlanField();
    preview.hidden = true;
    root.querySelector("[data-marketing-form-heading]").textContent = "New campaign";
    saveButton.textContent = "Save as draft";
    form.dispatchEvent(new CustomEvent("settings:discarded", { bubbles: true }));
    return true;
  }

  function clearEditor() {
    form.reset();
    editingCampaign = null;
    formIsDirty = false;
    updatePlanField();
    preview.hidden = true;
    root.querySelector("[data-marketing-form-heading]").textContent = "New campaign";
    saveButton.textContent = "Save as draft";
    form.dispatchEvent(new CustomEvent("settings:discarded", { bubbles: true }));
    setFormStatus("");
  }

  function filteredCampaigns() {
    const search = searchInput.value.trim().toLocaleLowerCase();
    const audience = audienceFilter.value;
    return campaigns.filter((campaign) => {
      const matchesAudience = !audience || campaign.audience === audience;
      const searchable = `${campaign.name} ${campaign.notificationTitle} ${campaign.description} ${campaignTypeLabel(campaign.campaignType)}`.toLocaleLowerCase();
      return matchesAudience && (!search || searchable.includes(search));
    });
  }

  function appendCell(row, value, className = "") {
    const cell = document.createElement("td");
    if (className) cell.className = className;
    cell.textContent = value;
    row.append(cell);
    return cell;
  }

  function renderCampaigns() {
    const visibleCampaigns = filteredCampaigns();
    root.querySelector("[data-marketing-total]").textContent = String(campaigns.length);
    list.replaceChildren();
    emptyState.hidden = visibleCampaigns.length !== 0;
    emptyState.textContent = campaigns.length === 0
      ? "No campaign drafts yet. Create one to begin."
      : "No drafts match the current search and audience filter.";
    tableWrap.hidden = visibleCampaigns.length === 0;

    for (const campaign of visibleCampaigns) {
      const row = document.createElement("tr");
      const nameCell = appendCell(row, "");
      const name = document.createElement("strong");
      name.textContent = campaign.name;
      const title = document.createElement("small");
      title.textContent = campaign.notificationTitle;
      nameCell.append(name, title);
      appendCell(row, campaignTypeLabel(campaign.campaignType));
      appendCell(row, audienceLabel(campaign.audience));
      appendCell(row, plannedStartLabel(campaign));
      const status = appendCell(row, "Draft", "marketing-status-chip");
      status.setAttribute("aria-label", "Campaign status: Draft");
      const actions = document.createElement("td");
      actions.className = "marketing-row-actions";
      for (const [label, action] of [
        ["Edit", () => editCampaign(campaign)],
        ["Delete", () => void removeCampaign(campaign)],
      ]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "policy-secondary-button";
        button.textContent = label;
        button.addEventListener("click", action);
        actions.append(button);
      }
      row.append(actions);
      list.append(row);
    }
  }

  function editCampaign(campaign) {
    if (!mayDiscardEdits()) return;
    editingCampaign = campaign;
    form.elements.name.value = campaign.name;
    form.elements.description.value = campaign.description;
    form.elements.campaignType.value = campaign.campaignType;
    form.elements.notificationTitle.value = campaign.notificationTitle;
    form.elements.notificationMessage.value = campaign.notificationMessage;
    form.elements.imageUrl.value = campaign.imageUrl;
    form.elements.actionUrl.value = campaign.actionUrl;
    form.elements.audience.value = campaign.audience;
    form.elements.selectedPlanId.value = campaign.selectedPlanId;
    form.elements.startDate.value = campaign.startDate;
    form.elements.startTime.value = campaign.startTime;
    updatePlanField();
    formIsDirty = false;
    form.dispatchEvent(new CustomEvent("settings:discarded", { bubbles: true }));
    preview.hidden = true;
    root.querySelector("[data-marketing-form-heading]").textContent = "Edit campaign draft";
    saveButton.textContent = "Save draft changes";
    setFormStatus("Editing a saved draft. It remains unsent until a real delivery service is implemented.");
    form.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function previewCampaign() {
    try {
      const imageUrl = safeHttpsUrl(form.elements.imageUrl.value, "image");
      const actionUrl = safeHttpsUrl(form.elements.actionUrl.value, "action link");
      const title = form.elements.notificationTitle.value.trim();
      const message = form.elements.notificationMessage.value.trim();
      if (!title || !message) {
        throw new Error("Enter a notification title and message to preview.");
      }
      previewImage.hidden = !imageUrl;
      if (imageUrl) previewImage.src = imageUrl;
      previewLink.hidden = !actionUrl;
      if (actionUrl) previewLink.href = actionUrl;
      root.querySelector("[data-marketing-preview-title]").textContent = title;
      root.querySelector("[data-marketing-preview-message]").textContent = message;
      preview.hidden = false;
      setFormStatus("Preview updated. This message has not been sent.");
    } catch (error) {
      setFormStatus(error instanceof Error ? error.message : "Could not preview this campaign.", "error");
    }
  }

  function readDraft() {
    const startDate = form.elements.startDate.value;
    const startTime = form.elements.startTime.value;
    if (Boolean(startDate) !== Boolean(startTime)) {
      throw new Error("Enter both a planned start date and time, or leave both empty.");
    }
    const audience = form.elements.audience.value;
    const selectedPlanId = audience === "selected-plan"
      ? form.elements.selectedPlanId.value.trim()
      : "";
    if (audience === "selected-plan" && !planIdPattern.test(selectedPlanId)) {
      throw new Error("Enter a valid subscription plan ID.");
    }
    return {
      name: form.elements.name.value.trim(),
      description: form.elements.description.value.trim(),
      campaignType: form.elements.campaignType.value,
      notificationTitle: form.elements.notificationTitle.value.trim(),
      notificationMessage: form.elements.notificationMessage.value.trim(),
      imageUrl: safeHttpsUrl(form.elements.imageUrl.value, "image"),
      actionUrl: safeHttpsUrl(form.elements.actionUrl.value, "action link"),
      audience,
      selectedPlanId,
      startDate,
      startTime,
      timeZone: currentTimeZone,
      status: "draft",
    };
  }

  async function loadCampaigns() {
    listStatus.textContent = "Loading saved campaign drafts…";
    retryButton.hidden = true;
    try {
      const result = await getDocs(query(
        collection(db, "marketingCampaignDrafts"),
        orderBy("updatedAt", "desc"),
        limit(maxDrafts),
      ));
      campaigns = result.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() }));
      renderCampaigns();
      listStatus.textContent = campaigns.length === maxDrafts
        ? `Loaded the ${maxDrafts} most recently updated drafts.`
        : `${campaigns.length} saved campaign draft${campaigns.length === 1 ? "" : "s"}.`;
      listStatus.dataset.state = "success";
      return true;
    } catch (error) {
      console.error("Could not load JUDO campaign drafts.", error);
      listStatus.textContent = error?.code === "permission-denied"
        ? "You do not have permission to load campaign drafts."
        : "Could not load campaign drafts. Check the Firebase connection and retry.";
      listStatus.dataset.state = "error";
      retryButton.hidden = false;
      return false;
    }
  }

  async function saveCampaign(event) {
    event.preventDefault();
    if (!user?.uid) {
      setFormStatus("Administrator sign-in is required to save campaign drafts.", "error");
      return;
    }
    let draft;
    try {
      draft = readDraft();
    } catch (error) {
      setFormStatus(error instanceof Error ? error.message : "Enter valid campaign details.", "error");
      return;
    }

    saveButton.disabled = true;
    setFormStatus("Saving campaign draft…");
    try {
      const target = editingCampaign
        ? doc(db, "marketingCampaignDrafts", editingCampaign.id)
        : doc(collection(db, "marketingCampaignDrafts"));
      await setDoc(target, {
        ...draft,
        createdAt: editingCampaign?.createdAt || serverTimestamp(),
        createdBy: editingCampaign?.createdBy || user.uid,
        updatedAt: serverTimestamp(),
        updatedBy: user.uid,
      });
      formIsDirty = false;
      form.dispatchEvent(new CustomEvent("settings:saved", { bubbles: true }));
      form.reset();
      editingCampaign = null;
      updatePlanField();
      preview.hidden = true;
      root.querySelector("[data-marketing-form-heading]").textContent = "New campaign";
      saveButton.textContent = "Save as draft";
      setFormStatus("Draft saved. It has not been sent or scheduled.");
      const refreshed = await loadCampaigns();
      if (!refreshed) {
        setFormStatus("Draft saved, but the list could not refresh. Use Retry loading drafts to confirm it.", "error");
      }
    } catch (error) {
      console.error("Could not save JUDO campaign draft.", error);
      setFormStatus(error?.code === "permission-denied"
        ? "You do not have permission to save campaign drafts."
        : "Could not save this campaign draft. No delivery was attempted.", "error");
    } finally {
      saveButton.disabled = false;
    }
  }

  async function removeCampaign(campaign) {
    if (!mayDiscardEdits()) return;
    if (!window.confirm(`Delete the unsent draft “${campaign.name}”? This cannot be undone.`)) return;
    try {
      await deleteDoc(doc(db, "marketingCampaignDrafts", campaign.id));
      if (editingCampaign?.id === campaign.id) clearEditor();
      listStatus.textContent = "Campaign draft deleted.";
      listStatus.dataset.state = "success";
      if (await loadCampaigns()) {
        listStatus.textContent = "Campaign draft deleted.";
        listStatus.dataset.state = "success";
      }
    } catch (error) {
      console.error("Could not delete JUDO campaign draft.", error);
      listStatus.textContent = error?.code === "permission-denied"
        ? "You do not have permission to delete campaign drafts."
        : "Could not delete this campaign draft.";
      listStatus.dataset.state = "error";
    }
  }

  form.addEventListener("input", () => {
    formIsDirty = true;
  });
  form.addEventListener("change", (event) => {
    formIsDirty = true;
    if (event.target === form.elements.audience) {
      updatePlanField();
    }
  });
  form.addEventListener("submit", (event) => void saveCampaign(event));
  root.querySelector("[data-marketing-preview-button]").addEventListener("click", previewCampaign);
  root.querySelector("[data-marketing-cancel]").addEventListener("click", () => {
    if (mayDiscardEdits()) clearEditor();
  });
  root.querySelector("[data-marketing-new]").addEventListener("click", () => {
    if (mayDiscardEdits()) clearEditor();
    form.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  root.querySelector("[data-marketing-open-notifications]").addEventListener("click", () => {
    if (typeof onOpenNotifications === "function") onOpenNotifications();
  });
  searchInput.addEventListener("input", renderCampaigns);
  audienceFilter.addEventListener("change", renderCampaigns);
  retryButton.addEventListener("click", () => void loadCampaigns());
  updatePlanField();
  void loadCampaigns();

  return { canLeave: unsavedGuard.canLeave };
}