import { getIdToken } from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
} from "firebase/firestore";
import { getCustomerIdentityEndpoint } from "../components/customer-auth.js";
import { db } from "../components/firestore.js";
import { initializeAdminSelectionMode } from "./selection-mode.js";
import { initializeHowToPlayManagement } from "./how-to-play-management.js";
import {
  createPublishedPolicyBody,
  createSupportPolicyBody,
  createTermsPolicyBody,
  getPolicyEditorFallbacks,
  hasPolicySectionHeadings,
  isValidSupportEmail,
} from "../components/legal-policies.js";

const policies = [
  { id: "terms", label: "Terms & Conditions" },
  { id: "privacy", label: "Privacy Policy" },
  { id: "community", label: "Community Guidelines" },
  { id: "refund", label: "Refund Policy" },
  { id: "support", label: "Support" },
];
const consentPolicyIds = ["terms", "privacy", "community", "refund"];
const customerIdentityPath = "/v1/customer/identity";
const currentConsentPath = "/v1/admin/customer-policy-consent/current";

async function digestPolicySnapshot(snapshot) {
  const serialized = JSON.stringify(snapshot);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(serialized));
  return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, "0")).join("");
}

function getCurrentPolicySnapshot(states, fallbacks) {
  return Object.fromEntries(consentPolicyIds.map((id) => {
    const published = states.get(id)?.published;
    const policy = published && hasEditorSections(id, published) ? published : fallbacks[id];
    return [id, {
      title: policy.title,
      introduction: policy.introduction ?? "",
      body: policy.body,
      version: Number.isSafeInteger(policy.version) ? policy.version : 0,
    }];
  }));
}

function isTimestamp(value) {
  return value && typeof value.toDate === "function" && Number.isFinite(value.toDate().getTime());
}

function isPolicyDocument(data, allowChangeNotes = false) {
  return data
    && typeof data.title === "string"
    && data.title.trim().length > 0
    && data.title.length <= 160
    && typeof data.introduction === "string"
    && data.introduction.length <= 2000
    && typeof data.body === "string"
    && data.body.trim().length > 0
    && data.body.length <= 60000
    && Number.isInteger(data.version)
    && data.version > 0
    && isTimestamp(data.updatedAt)
    && typeof data.updatedBy === "string"
    && data.updatedBy.length > 0
    && (allowChangeNotes
      ? (data.changeSummary === undefined
        || (typeof data.changeSummary === "string"
          && data.changeSummary.trim().length > 0
          && data.changeSummary.length <= 300))
        && (data.changeReason === undefined
          || (typeof data.changeReason === "string"
            && data.changeReason.length <= 1000))
      : data.changeSummary === undefined && data.changeReason === undefined);
}

function isPublishedPolicy(data, allowChangeNotes = false) {
  return isPolicyDocument(data, allowChangeNotes) && isTimestamp(data.publishedAt);
}

function hasEditorSections(policyId, record) {
  if (policyId === "terms") {
    return hasPolicySectionHeadings(record?.body);
  }
  return policyId !== "support" || isValidSupportEmail(record?.body);
}

function timestampMillis(timestamp) {
  if (timestamp instanceof Date) {
    return timestamp.getTime();
  }
  return isTimestamp(timestamp) ? timestamp.toDate().getTime() : 0;
}

function policyErrorMessage(error) {
  if (error?.code === "permission-denied") {
    return "You do not have permission to access this policy data.";
  }
  if (error?.code === "unavailable" || error?.code === "deadline-exceeded") {
    return "Firestore is unavailable. Check your connection and try again.";
  }
  return "Could not complete the policy request. Check the connection and your access.";
}

function readFormContent(root, policyId) {
  if (policyId === "support") {
    return {
      title: "Support",
      introduction: "",
      body: root.querySelector("#policy-support-email").value.trim(),
    };
  }
  return {
    title: root.querySelector("#policy-title").value,
    introduction: root.querySelector("#policy-introduction").value,
    body: root.querySelector("#policy-body").value,
  };
}

function formContent(root, policyId) {
  const content = readFormContent(root, policyId);
  if (policyId === "support") {
    if (!isValidSupportEmail(content.body)) {
      throw new Error("Enter a valid support email address.");
    }
    return content;
  }
  if (!content.title.trim() || !content.body.trim()) {
    throw new Error("Enter a title and body before saving or publishing.");
  }
  if (content.title.length > 160 || content.introduction.length > 2000 || content.body.length > 60000) {
    throw new Error("One or more fields exceed the allowed length.");
  }
  return content;
}

function renderPreview(container, content, titleText = "", publishedAt = null, policyId = "") {
  const frame = document.createElement("article");
  frame.className = `policy-public-preview${policyId === "terms" ? " policy-public-preview--terms" : ""}`;
  const header = document.createElement("header");
  header.className = "legal-dialog-header";
  const kicker = document.createElement("p");
  kicker.className = "legal-dialog-kicker";
  kicker.textContent = policyId === "support" ? "JUDO / SUPPORT" : "JUDO / LEGAL";
  const heading = document.createElement("h2");
  heading.textContent = content.title;
  const introduction = document.createElement("p");
  introduction.className = "legal-dialog-introduction";
  introduction.textContent = content.introduction;
  const updated = document.createElement("p");
  updated.className = "legal-dialog-updated";
  updated.textContent = `Last updated: ${formatPolicyDate(publishedAt)}`;
  const contentSection = document.createElement("div");
  contentSection.className = "legal-dialog-content";
  introduction.hidden = !content.introduction;
  header.append(kicker, heading, introduction, updated);
  contentSection.append(
    policyId === "terms"
      ? createTermsPolicyBody(content.body)
      : policyId === "support"
        ? createSupportPolicyBody(content.body)
        : createPublishedPolicyBody(content.body),
  );
  frame.append(header, contentSection);
  if (titleText) {
    const eyebrow = document.createElement("p");
    eyebrow.className = "dashboard-eyebrow";
    eyebrow.textContent = titleText;
    container.replaceChildren(eyebrow, frame);
  } else {
    container.replaceChildren(frame);
  }
  container.hidden = false;
}

function formatPolicyDate(value) {
  const milliseconds = timestampMillis(value);
  return milliseconds
    ? new Intl.DateTimeFormat("en-IN", {
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(milliseconds)
    : "27 November 2026";
}

function formChangeNote(root) {
  const changeSummary = root.querySelector("#policy-change-summary").value.trim();
  const changeReason = root.querySelector("#policy-change-reason").value.trim();
  if (changeSummary.length > 300) {
    throw new Error("What changed? must be no longer than 300 characters.");
  }
  if (!changeReason || changeReason.length > 1000) {
    throw new Error("Enter a reason in 1–1,000 characters before saving or publishing.");
  }
  return {
    ...(changeSummary ? { changeSummary } : {}),
    changeReason,
  };
}

function formatChangeNote(data) {
  return [
    data?.changeSummary,
    data?.changeReason ? `Reason: ${data.changeReason}` : "",
  ].filter(Boolean).join(" · ");
}

function formatPublishedAt(value) {
  const milliseconds = timestampMillis(value);
  return milliseconds
    ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(milliseconds)
    : "Date unavailable";
}

export function initializePolicyManagement(root, { role, user }) {
  const isManager = role === "owner" || role === "admin";
  root.innerHTML = `
    <div class="dashboard-content policy-management">
      <nav class="question-management-tabs policy-management-tabs" role="tablist" aria-label="Policy management">
        <button type="button" class="question-management-tab is-active" role="tab" aria-selected="true" aria-controls="policy-management-policies-panel" id="policy-management-policies-tab" data-policy-management-tab="policies">Policies</button>
        <button type="button" class="question-management-tab" role="tab" aria-selected="false" aria-controls="policy-management-how-to-play-panel" id="policy-management-how-to-play-tab" data-policy-management-tab="how-to-play">How to Play</button>
      </nav>
      <section id="policy-management-policies-panel" role="tabpanel" aria-labelledby="policy-management-policies-tab" data-policy-management-panel="policies">
        <p class="policy-manager-status" role="status" aria-live="polite"></p>
        <button type="button" class="policy-secondary-button" data-policy-retry hidden>Retry loading policies</button>
        <div class="policy-manager-grid">
        <nav class="policy-selector dashboard-card" aria-label="Policies"></nav>
        <section class="dashboard-card policy-editor" aria-labelledby="policy-editor-heading">
          <div class="dashboard-card-heading">
            <div>
              <p class="dashboard-eyebrow">POLICY CONTENT</p>
              <h2 id="policy-editor-heading">Terms &amp; Conditions</h2>
            </div>
            <span class="policy-state-badge" data-policy-state>Not published</span>
          </div>
          <div class="policy-cms-layout">
            <div class="policy-form">
              <label for="policy-title" data-policy-title-label>Title</label>
              <input id="policy-title" type="text" maxlength="160" ${isManager ? "" : "readonly"}>
              <label for="policy-introduction" data-policy-introduction-label>Introduction</label>
              <textarea id="policy-introduction" rows="3" maxlength="2000" ${isManager ? "" : "readonly"}></textarea>
              <div class="policy-body-label" data-policy-body-label>
                <label for="policy-body">Policy sections and body</label>
                ${isManager ? '<button type="button" class="policy-insert-heading" data-policy-add-heading>Add section heading</button>' : ""}
              </div>
              <p class="policy-markdown-hint" data-policy-body-hint>Use <code>## Heading</code> for sections, <code>### Subheading</code> for subsections and <code>- Item</code> for lists.</p>
              <textarea id="policy-body" class="policy-body-input" rows="18" maxlength="60000" ${isManager ? "" : "readonly"}></textarea>
              <label for="policy-support-email" data-policy-support-label hidden>Support email address</label>
              <input id="policy-support-email" type="email" maxlength="254" autocomplete="email" hidden ${isManager ? "" : "readonly"}>
              ${isManager ? `
                <label for="policy-change-summary">What changed? (optional)</label>
                <input id="policy-change-summary" type="text" maxlength="300" autocomplete="off">
                <label for="policy-change-reason">Reason (required)</label>
                <textarea id="policy-change-reason" rows="2" maxlength="1000"></textarea>
              ` : ""}
            </div>
            <aside class="policy-live-preview" aria-label="Live policy preview">
              <p class="dashboard-eyebrow">LIVE PUBLIC WEBSITE PREVIEW</p>
              <section class="policy-preview" data-policy-preview-panel aria-label="Policy preview" hidden></section>
            </aside>
          </div>
          <div class="policy-actions">
            ${isManager ? `
              <button type="button" class="policy-secondary-button" data-policy-save>Save Draft</button>
              <button type="button" class="dashboard-refresh" data-policy-publish>Publish</button>
              <button type="button" class="policy-secondary-button" data-policy-discard disabled>Discard unsaved</button>
              <button type="button" class="social-delete-button" data-policy-delete-draft disabled>Delete saved draft</button>
            ` : ""}
          </div>
          <p class="policy-version-note" data-policy-version></p>
          <section class="policy-history" aria-labelledby="policy-history-heading">
            <div class="dashboard-card-heading">
              <div><p class="dashboard-eyebrow">PUBLISHED VERSIONS</p><h2 id="policy-history-heading">Version history</h2></div>
            </div>
            ${isManager ? `
              <div class="policy-history-actions" data-policy-history-actions hidden>
                <button type="button" class="social-delete-button" data-policy-version-delete-mode>Delete</button>
                <div class="admin-selection-toolbar" data-policy-version-selection-toolbar hidden>
                  <label><input type="checkbox" data-policy-version-select-all> Select All</label>
                  <span data-policy-version-selection-count>0 selected</span>
                  <button type="button" class="social-delete-button" data-policy-version-delete-selected hidden>Delete Selected</button>
                  <button type="button" class="policy-secondary-button" data-policy-version-selection-cancel>Cancel</button>
                </div>
              </div>
            ` : ""}
            <p class="dashboard-empty" data-policy-history-empty>No previous published versions.</p>
            <ol class="policy-history-list" data-policy-history></ol>
          </section>
        </section>
        </div>
      </section>
      <section class="policy-how-to-play-panel" id="policy-management-how-to-play-panel" role="tabpanel" aria-labelledby="policy-management-how-to-play-tab" data-policy-management-panel="how-to-play" hidden></section>
    </div>
  `;

  const status = root.querySelector(".policy-manager-status");
  const retryButton = root.querySelector("[data-policy-retry]");
  const managementTabs = [...root.querySelectorAll("[data-policy-management-tab]")];
  const policyPanel = root.querySelector('[data-policy-management-panel="policies"]');
  const howToPlayPanel = root.querySelector('[data-policy-management-panel="how-to-play"]');
  let howToPlayInitialized = false;
  const selector = root.querySelector(".policy-selector");
  const titleHeading = root.querySelector("#policy-editor-heading");
  const titleInput = root.querySelector("#policy-title");
  const introductionInput = root.querySelector("#policy-introduction");
  const bodyInput = root.querySelector("#policy-body");
  const supportEmailInput = root.querySelector("#policy-support-email");
  const bodyHint = root.querySelector("[data-policy-body-hint]");
  const changeSummaryInput = root.querySelector("#policy-change-summary");
  const changeReasonInput = root.querySelector("#policy-change-reason");
  const stateBadge = root.querySelector("[data-policy-state]");
  const versionNote = root.querySelector("[data-policy-version]");
  const historySection = root.querySelector(".policy-history");
  const historyList = root.querySelector("[data-policy-history]");
  const historyEmpty = root.querySelector("[data-policy-history-empty]");
  const historyActions = root.querySelector("[data-policy-history-actions]");
  const historyDeleteMode = root.querySelector("[data-policy-version-delete-mode]");
  const historyDeleteSelected = root.querySelector("[data-policy-version-delete-selected]");
  const previewPanel = root.querySelector("[data-policy-preview-panel]");
  const saveButton = root.querySelector("[data-policy-save]");
  const publishButton = root.querySelector("[data-policy-publish]");
  const discardButton = root.querySelector("[data-policy-discard]");
  const deleteDraftButton = root.querySelector("[data-policy-delete-draft]");
  const fallbackPolicies = getPolicyEditorFallbacks();
  const states = new Map(policies.map(({ id }) => [id, {
    draft: null,
    published: null,
    content: null,
    baseline: null,
    source: null,
    changeSummary: "",
    changeReason: "",
    dirty: false,
    history: [],
    loaded: false,
    loading: true,
    loadError: false,
    invalid: false,
    termsFallback: false,
    historyError: false,
    historyLoading: false,
  }]));
  let selectedId = "terms";
  let loadSequence = 0;
  let historySequence = 0;
  async function synchronizeCurrentPolicyConsent() {
    const identityEndpoint = getCustomerIdentityEndpoint();
    if (typeof identityEndpoint !== "string" || !identityEndpoint.endsWith(customerIdentityPath)) {
      throw new Error("The current policy consent service is not configured.");
    }
    const snapshot = getCurrentPolicySnapshot(states, fallbackPolicies);
    const policyVersions = Object.fromEntries(consentPolicyIds.map((id) => [id, snapshot[id].version]));
    const policyDigest = await digestPolicySnapshot(snapshot);
    const token = await getIdToken(user, true);
    const response = await fetch(
      `${identityEndpoint.slice(0, -customerIdentityPath.length)}${currentConsentPath}`,
      {
        method: "POST",
        cache: "no-store",
        credentials: "omit",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ policyDigest, policyVersions }),
      },
    );
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("The current policy consent service returned an invalid response.");
    }
    if (!response.ok || result?.synchronized !== true) {
      throw new Error(result?.error || "Current policy versions could not be synchronized.");
    }
  }

  const historySelection = isManager
    ? initializeAdminSelectionMode({
      root,
      enterButton: historyDeleteMode,
      toolbar: root.querySelector("[data-policy-version-selection-toolbar]"),
      selectAll: root.querySelector("[data-policy-version-select-all]"),
      selectedCount: root.querySelector("[data-policy-version-selection-count]"),
      deleteSelectedButton: historyDeleteSelected,
      cancelButton: root.querySelector("[data-policy-version-selection-cancel]"),
      getVisibleIds: () => (states.get(selectedId)?.history ?? [])
        .filter((entry) => entry.data.version !== states.get(selectedId)?.published?.version)
        .map((entry) => entry.id),
    })
    : null;

  for (const policy of policies) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "policy-selector-item";
    button.dataset.policyId = policy.id;
    const name = document.createElement("strong");
    name.dataset.policyRecordName = policy.id;
    name.textContent = policy.label;
    const category = document.createElement("span");
    category.className = "policy-selector-category";
    category.textContent = policy.id.toUpperCase();
    const recordState = document.createElement("span");
    recordState.dataset.policyRecordState = policy.id;
    recordState.textContent = "Loading...";
    button.append(name, category, recordState);
    selector.append(button);
  }

  function setStatus(message, state = "") {
    status.textContent = message;
    status.dataset.state = state;
  }

  function contentFromRecord(record) {
    return record ? {
      title: record.title,
      introduction: record.introduction,
      body: record.body,
    } : null;
  }

  function sameContent(first, second) {
    return first?.title === second?.title
      && first?.introduction === second?.introduction
      && first?.body === second?.body;
  }

  function recordStatus(record) {
    if (record.loading && !record.loaded) return "Loading...";
    if (record.loadError) return "Load error";
    if (!record.loaded) return "Load failed";
    if (record.invalid) return "Invalid record";
    if (record.dirty) return "Unsaved changes";
    if (record.source === "draft") return "Saved draft";
    if (record.source === "published") return "Published";
    return "Hardcoded fallback";
  }

  function updateLivePreview() {
    const state = states.get(selectedId);
    if (!state?.content || state.invalid) {
      previewPanel.hidden = true;
      return;
    }
    renderPreview(
      previewPanel,
      state.content,
      "",
      state.termsFallback ? null : state.published?.publishedAt,
      selectedId,
    );
  }

  function renderSelected() {
    const state = states.get(selectedId);
    const selected = policies.find((policy) => policy.id === selectedId);
    const content = state.content;
    const canEdit = isManager && state.loaded && !state.loading && !state.loadError && !state.invalid;
    const isSupport = selectedId === "support";
    historySection.hidden = false;
    titleHeading.textContent = selected.label;
    bodyHint.textContent = "Use ## Heading for sections, ### Subheading for subsections and - Item for lists.";
    root.querySelector("[data-policy-title-label]").hidden = isSupport;
    titleInput.hidden = isSupport;
    root.querySelector("[data-policy-introduction-label]").hidden = isSupport;
    introductionInput.hidden = isSupport;
    root.querySelector("[data-policy-body-label]").hidden = isSupport;
    bodyHint.hidden = isSupport;
    bodyInput.hidden = isSupport;
    root.querySelector("[data-policy-support-label]").hidden = !isSupport;
    supportEmailInput.hidden = !isSupport;
    selector.querySelectorAll("[data-policy-id]").forEach((button) => {
      const current = button.dataset.policyId === selectedId;
      button.classList.toggle("is-active", current);
      if (current) {
        button.setAttribute("aria-current", "page");
      } else {
        button.removeAttribute("aria-current");
      }
      const recordState = button.querySelector("[data-policy-record-state]");
      const record = states.get(button.dataset.policyId);
      const policy = policies.find((item) => item.id === button.dataset.policyId);
      const savedContent = record.content;
      button.querySelector("[data-policy-record-name]").textContent = savedContent?.title || policy.label;
      recordState.textContent = recordStatus(record);
    });
    titleInput.value = state.loaded && !state.invalid ? content?.title || "" : "";
    introductionInput.value = state.loaded && !state.invalid ? content?.introduction || "" : "";
    bodyInput.value = state.loaded && !state.invalid ? content?.body || "" : "";
    supportEmailInput.value = state.loaded && !state.invalid && isValidSupportEmail(content?.body)
      ? content.body
      : "";
    if (changeSummaryInput) changeSummaryInput.value = state.loaded && !state.invalid ? state.changeSummary : "";
    if (changeReasonInput) changeReasonInput.value = state.loaded && !state.invalid ? state.changeReason : "";
    titleInput.readOnly = !canEdit;
    introductionInput.readOnly = !canEdit;
    bodyInput.readOnly = !canEdit;
    supportEmailInput.readOnly = !canEdit;
    if (changeSummaryInput) changeSummaryInput.readOnly = !canEdit;
    if (changeReasonInput) changeReasonInput.readOnly = !canEdit;
    stateBadge.textContent = recordStatus(state);
    stateBadge.dataset.state = state.dirty
      ? "unsaved"
      : state.source === "draft" ? "draft" : state.source === "published" ? "published" : "empty";
    const savedChange = (state.draft?.changeSummary || state.draft?.changeReason)
      ? state.draft
      : state.published
        ? state.history.find((entry) => entry.data.version === state.published.version)?.data
        : null;
    const publishedDescription = state.published
      ? `Published version ${state.published.version} · ${formatPublishedAt(state.published.publishedAt)}`
      : state.loaded && !state.invalid && state.source === "fallback"
        ? "No Firestore policy exists. The existing hardcoded policy is the starting content."
        : state.loaded && !state.invalid
          ? "No published version yet."
          : "";
    const changeNote = formatChangeNote(savedChange);
    const changeDescription = changeNote
      ? `Last change: ${changeNote}`
      : "";
    const termsFallbackNote = state.termsFallback
      ? "Saved Terms content has no section headings; showing the existing hardcoded Terms."
      : "";
    versionNote.textContent = [publishedDescription, changeDescription, termsFallbackNote].filter(Boolean).join(" · ");
    if (saveButton) {
      saveButton.disabled = !canEdit;
      publishButton.disabled = !canEdit;
      discardButton.disabled = !canEdit || !state.dirty;
      deleteDraftButton.disabled = !canEdit || !state.draft;
    }
    historyList.replaceChildren();
    historyEmpty.hidden = state.history.length > 0;
    let deletableVersionCount = 0;
    historyEmpty.textContent = state.historyError
      ? "Could not load version history."
      : state.historyLoading
        ? "Loading published versions..."
      : state.history.length === 0 && state.loaded && !state.invalid
        ? "No previous published versions."
        : "";
    for (const version of state.history) {
      const item = document.createElement("li");
      item.className = "policy-history-row";
      const isCurrentVersion = version.data.version === state.published?.version;
      if (isManager && !isCurrentVersion) deletableVersionCount += 1;
      if (isManager && !isCurrentVersion) {
        item.classList.add("is-selectable");
        const selection = document.createElement("label");
        selection.className = "policy-history-select admin-selection-cell";
        selection.dataset.adminSelectionCell = "";
        selection.hidden = !historySelection?.isActive;
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.dataset.adminSelectionItem = version.id;
        checkbox.setAttribute("aria-label", `Select published policy version ${version.data.version}`);
        selection.append(checkbox);
        item.append(selection);
      }
      const button = document.createElement("button");
      button.type = "button";
      button.className = "policy-history-item";
      button.dataset.versionId = version.id;
      const versionText = document.createElement("strong");
      versionText.textContent = `Version ${version.data.version}`;
      const dateText = document.createElement("span");
      dateText.textContent = formatPublishedAt(version.data.publishedAt);
      const details = document.createElement("span");
      details.className = "policy-history-details";
      details.textContent = formatChangeNote(version.data);
      if (isCurrentVersion) versionText.textContent += " · Current";
      button.append(versionText, dateText, details);
      item.append(button);
      historyList.append(item);
    }
    if (historyActions) historyActions.hidden = deletableVersionCount === 0;
    historySelection?.refresh();
    updateLivePreview();
  }

  async function loadPolicyRecords() {
    const currentSequence = ++loadSequence;
    historySequence += 1;
    retryButton.hidden = true;
    setStatus(`Loading all ${policies.length} policy records...`);
    for (const policy of policies) {
      const previous = states.get(policy.id);
      states.set(policy.id, { ...previous, loading: true, loadError: false });
    }
    renderSelected();

    const results = await Promise.allSettled(policies.map(async ({ id }) => {
      const reads = [getDoc(doc(db, `publishedPolicies/${id}`))];
      if (isManager) {
        reads.push(getDoc(doc(db, `policyDrafts/${id}`)));
      }
      const [publishedSnapshot, draftSnapshot] = await Promise.all(reads);
      const publishedData = publishedSnapshot.exists() ? publishedSnapshot.data() : null;
      const draftData = draftSnapshot?.exists() ? draftSnapshot.data() : null;
      const published = isPublishedPolicy(publishedData) ? publishedData : null;
      const draft = isPolicyDocument(draftData, true) ? draftData : null;
      const editorDraft = draft && hasEditorSections(id, draft) ? draft : null;
      const editorPublished = published && hasEditorSections(id, published) ? published : null;
      const source = editorDraft ? "draft" : editorPublished ? "published" : "fallback";
      const baseline = contentFromRecord(editorDraft || editorPublished) || fallbackPolicies[id];
      return {
        draft,
        published,
        source,
        baseline,
        termsFallback: id === "terms"
          && Boolean(draft || published)
          && !editorDraft
          && !editorPublished,
        content: baseline,
        history: [],
        loaded: true,
        loading: false,
        loadError: false,
        invalid: Boolean((publishedData && !published) || (draftData && !draft)),
        historyError: false,
        historyLoading: false,
      };
    }));

    if (currentSequence !== loadSequence) {
      return;
    }
    let failedCount = 0;
    results.forEach((result, index) => {
      if (result.status === "fulfilled") {
        const previous = states.get(policies[index].id);
        const loaded = result.value;
        const keepUnsaved = previous.dirty && previous.content;
        states.set(policies[index].id, {
          ...loaded,
          content: keepUnsaved ? previous.content : loaded.content,
          changeSummary: keepUnsaved ? previous.changeSummary : "",
          changeReason: keepUnsaved ? previous.changeReason : "",
          dirty: Boolean(keepUnsaved && (
            !sameContent(previous.content, loaded.baseline)
            || previous.changeSummary?.trim()
            || previous.changeReason?.trim()
          )),
        });
      } else {
        failedCount += 1;
        const previous = states.get(policies[index].id);
        states.set(policies[index].id, { ...previous, loading: false, loadError: true });
      }
    });
    renderSelected();
    if (failedCount) {
      console.warn("Could not load one or more JUDO policy records.");
      setStatus(`${failedCount} policy record${failedCount === 1 ? "" : "s"} could not be loaded. Editing is disabled for those records.`, "error");
      retryButton.hidden = false;
    } else if ([...states.values()].some((state) => state.invalid)) {
      setStatus("Some stored policy data failed validation. Editing is disabled for those records.", "error");
    } else {
      setStatus(`All ${policies.length} policy records loaded.`);
    }
    if (isManager && failedCount === 0) {
      try {
        await synchronizeCurrentPolicyConsent();
        if (![...states.values()].some((state) => state.invalid)) {
          setStatus("Policy records loaded and current customer consent versions synchronized.");
        }
      } catch (error) {
        console.error("Could not synchronize current JUDO policy consent versions.", error);
        setStatus(
          "Policy records loaded, but current customer consent versions could not be synchronized. Retry loading policies.",
          "error",
        );
        retryButton.hidden = false;
      }
    }
    if (states.get(selectedId).loaded
      && !states.get(selectedId).invalid
      && !states.get(selectedId).loadError) {
      void loadPolicyHistory(selectedId);
    }
  }

  retryButton.addEventListener("click", () => void loadPolicyRecords());

  async function loadPolicyHistory(policyId) {
    if (policyId === selectedId) historySelection?.cancel();
    const currentSequence = ++historySequence;
    const state = states.get(policyId);
    if (!state?.loaded || state.invalid || state.loadError) {
      return;
    }
    state.historyError = false;
    state.historyLoading = true;
    state.history = [];
    if (policyId === selectedId) {
      renderSelected();
    }
    try {
      const versions = await getDocs(query(
        collection(db, `policyVersions/${policyId}/versions`),
        orderBy("publishedAt", "desc"),
      ));
      if (currentSequence !== historySequence) {
        return;
      }
      state.historyLoading = false;
      state.history = versions.docs
        .map((snapshot) => ({ id: snapshot.id, data: snapshot.data() }))
        .filter((version) => isPublishedPolicy(version.data, true))
        .sort((first, second) => timestampMillis(second.data.publishedAt) - timestampMillis(first.data.publishedAt));
      if (policyId === selectedId) {
        renderSelected();
        if ([...states.values()].some((record) => !record.loaded || record.invalid)) {
          setStatus("Some policy records could not be loaded or validated.", "error");
        } else {
          setStatus("Policy records and version history loaded.");
        }
      }
    } catch (error) {
      if (currentSequence !== historySequence) {
        return;
      }
      state.historyLoading = false;
      state.historyError = true;
      if (policyId === selectedId) {
        renderSelected();
        setStatus(policyErrorMessage(error), "error");
        retryButton.hidden = false;
      }
    }
  }

  selector.addEventListener("click", (event) => {
    const button = event.target.closest("[data-policy-id]");
    if (!button || !selector.contains(button)) {
      return;
    }
    historySelection?.cancel();
    selectedId = button.dataset.policyId;
    renderSelected();
    if (states.get(selectedId).loaded
      && !states.get(selectedId).invalid
      && !states.get(selectedId).loadError) {
      void loadPolicyHistory(selectedId);
    }
  });

  function updateEditorContent() {
    const state = states.get(selectedId);
    if (!isManager || !state.loaded || state.loading || state.loadError || state.invalid) {
      return;
    }
    state.content = readFormContent(root, selectedId);
    state.changeSummary = changeSummaryInput?.value || "";
    state.changeReason = changeReasonInput?.value || "";
    state.dirty = !sameContent(state.content, state.baseline)
      || Boolean(state.changeSummary.trim() || state.changeReason.trim());
    discardButton.disabled = !state.dirty;
    stateBadge.textContent = recordStatus(state);
    stateBadge.dataset.state = state.dirty
      ? "unsaved"
      : state.source === "draft" ? "draft" : state.source === "published" ? "published" : "empty";
    const currentButton = selector.querySelector(`[data-policy-id="${selectedId}"]`);
    currentButton?.querySelector("[data-policy-record-name]").replaceChildren(
      document.createTextNode(state.content.title || policies.find((item) => item.id === selectedId).label),
    );
    currentButton?.querySelector("[data-policy-record-state]").replaceChildren(
      document.createTextNode(recordStatus(state)),
    );
    updateLivePreview();
  }

  titleInput.addEventListener("input", updateEditorContent);
  introductionInput.addEventListener("input", updateEditorContent);
  bodyInput.addEventListener("input", updateEditorContent);
  supportEmailInput.addEventListener("input", updateEditorContent);
  changeSummaryInput?.addEventListener("input", updateEditorContent);
  changeReasonInput?.addEventListener("input", updateEditorContent);

  root.querySelector("[data-policy-add-heading]")?.addEventListener("click", () => {
    const start = bodyInput.selectionStart;
    bodyInput.setRangeText("## ", start, bodyInput.selectionEnd, "end");
    bodyInput.focus();
    bodyInput.dispatchEvent(new Event("input", { bubbles: true }));
  });

  if (isManager) {
    async function deletePolicyVersions(versionIds) {
      const policyId = selectedId;
      const state = states.get(policyId);
      const deletable = [...new Set(versionIds)]
        .filter((versionId) => state.history.some((entry) => (
          entry.id === versionId && entry.data.version !== state.published?.version
        )));
      if (!deletable.length) {
        setStatus("Select an older published version to delete.", "error");
        return;
      }
      if (!window.confirm(
        `Permanently delete ${deletable.length} old published version${deletable.length === 1 ? "" : "s"}? The current published policy and drafts will remain unchanged.`,
      )) {
        return;
      }
      if (historyDeleteSelected) historyDeleteSelected.disabled = true;
      setStatus("Deleting policy versions...");
      try {
        for (let offset = 0; offset < deletable.length; offset += 400) {
          const batch = writeBatch(db);
          for (const versionId of deletable.slice(offset, offset + 400)) {
            batch.delete(doc(db, `policyVersions/${policyId}/versions/${versionId}`));
          }
          await batch.commit();
        }
        const currentState = states.get(policyId);
        states.set(policyId, {
          ...currentState,
          history: currentState.history.filter((entry) => !deletable.includes(entry.id)),
        });
        historySelection?.cancel();
        renderSelected();
        setStatus(`${deletable.length} old policy version${deletable.length === 1 ? "" : "s"} permanently deleted.`);
      } catch (error) {
        console.error("Could not delete JUDO policy versions.", error);
        historySelection?.cancel();
        await loadPolicyHistory(policyId);
        setStatus(policyErrorMessage(error), "error");
      } finally {
        if (historyDeleteSelected) historyDeleteSelected.disabled = false;
      }
    }

    historyDeleteSelected?.addEventListener("click", () => {
      void deletePolicyVersions(historySelection.getSelectedIds());
    });

    discardButton.addEventListener("click", () => {
      const state = states.get(selectedId);
      if (!state.dirty || !window.confirm("Discard your unsaved policy edits and change note?")) {
        return;
      }
      state.content = state.baseline;
      state.changeSummary = "";
      state.changeReason = "";
      state.dirty = false;
      renderSelected();
      setStatus("Unsaved policy changes discarded.");
    });

    deleteDraftButton.addEventListener("click", async () => {
      const policyId = selectedId;
      const state = states.get(policyId);
      if (!state.draft || !window.confirm(
        `Delete the saved draft for ${policies.find((policy) => policy.id === policyId).label}? The published policy will remain unchanged.${state.dirty ? " Your unsaved edits will also be discarded." : ""}`,
      )) {
        return;
      }
      deleteDraftButton.disabled = true;
      try {
        await deleteDoc(doc(db, `policyDrafts/${policyId}`));
        const publishedContent = state.published && hasEditorSections(policyId, state.published)
          ? state.published
          : null;
        const baseline = contentFromRecord(publishedContent) || fallbackPolicies[policyId];
        states.set(policyId, {
          ...state,
          draft: null,
          content: baseline,
          baseline,
          source: publishedContent ? "published" : "fallback",
          termsFallback: policyId === "terms" && Boolean(state.published) && !publishedContent,
          changeSummary: "",
          changeReason: "",
          dirty: false,
        });
        renderSelected();
        setStatus(state.published
          ? "Saved draft deleted. The published policy is unchanged."
          : "Saved draft deleted. The existing hardcoded policy is restored.");
      } catch (error) {
        setStatus(policyErrorMessage(error), "error");
      } finally {
        deleteDraftButton.disabled = false;
      }
    });

    saveButton.addEventListener("click", async () => {
      let content;
      let changeNote;
      try {
        content = formContent(root, selectedId);
        changeNote = formChangeNote(root);
      } catch (error) {
        setStatus(error.message, "error");
        return;
      }
      saveButton.disabled = true;
      try {
        const policyId = selectedId;
        const state = states.get(policyId);
        const version = Math.max((state.draft?.version || 0) + 1, (state.published?.version || 0) + 1);
        const draft = {
          ...content,
          ...changeNote,
          version,
          updatedAt: serverTimestamp(),
          updatedBy: user.uid,
        };
        await setDoc(doc(db, `policyDrafts/${policyId}`), draft);
        const now = new Date();
        states.set(policyId, {
          ...state,
          draft: { ...content, ...changeNote, version, updatedAt: now, updatedBy: user.uid },
          content,
          baseline: content,
          source: "draft",
          termsFallback: false,
          changeSummary: "",
          changeReason: "",
          dirty: false,
        });
        renderSelected();
        setStatus("Draft saved successfully. It remains private until you publish it.");
      } catch (error) {
        setStatus(policyErrorMessage(error), "error");
      } finally {
        saveButton.disabled = false;
      }
    });

    publishButton.addEventListener("click", async () => {
      let content;
      let changeNote;
      try {
        content = formContent(root, selectedId);
        changeNote = formChangeNote(root);
        if (selectedId === "terms" && !hasPolicySectionHeadings(content.body)) {
          throw new Error("Add at least one ## section heading before publishing Terms & Conditions.");
        }
      } catch (error) {
        setStatus(error.message, "error");
        return;
      }
      publishButton.disabled = true;
      try {
        const policyId = selectedId;
        const state = states.get(policyId);
        const version = Math.max((state.published?.version || 0) + 1, state.draft?.version || 1);
        const versionId = String(version);
        const versionRef = doc(db, `policyVersions/${policyId}/versions/${versionId}`);
        const existingVersion = await getDoc(versionRef);
        if (existingVersion.exists()) {
          throw new Error(`Version ${version} already exists. Reload the policy before publishing.`);
        }
        const draft = {
          ...content,
          ...changeNote,
          version,
          updatedAt: serverTimestamp(),
          updatedBy: user.uid,
        };
        const published = {
          ...content,
          version,
          publishedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          updatedBy: user.uid,
        };
        const batch = writeBatch(db);
        batch.set(doc(db, `policyDrafts/${policyId}`), draft);
        batch.set(doc(db, `publishedPolicies/${policyId}`), published);
        batch.set(versionRef, { ...published, ...changeNote });
        await batch.commit();
        const now = new Date();
        const localPublished = {
          ...content,
          version,
          publishedAt: now,
          updatedAt: now,
          updatedBy: user.uid,
        };
        const localVersion = { ...localPublished, ...changeNote };
        const previous = states.get(policyId);
        states.set(policyId, {
          ...previous,
          draft: { ...content, ...changeNote, version, updatedAt: now, updatedBy: user.uid },
          published: localPublished,
          content,
          baseline: content,
          source: "published",
          termsFallback: false,
          changeSummary: "",
          changeReason: "",
          dirty: false,
          loaded: true,
          loading: false,
          loadError: false,
          invalid: false,
          historyError: false,
          historyLoading: false,
          history: [
            { id: versionId, data: localVersion },
            ...previous.history.filter((entry) => entry.id !== versionId),
          ],
        });
        renderSelected();
        try {
          await synchronizeCurrentPolicyConsent();
        } catch (error) {
          console.error("Policy published but customer consent versions could not be synchronized.", error);
          setStatus(
            `Policy version ${version} was published, but current customer consent versions could not be synchronized. Retry loading policies.`,
            "error",
          );
          retryButton.hidden = false;
          return;
        }
        setStatus(`Policy published successfully as version ${version}.`);
      } catch (error) {
        setStatus(error.message?.startsWith("Version ")
          ? error.message
          : policyErrorMessage(error), "error");
      } finally {
        publishButton.disabled = false;
      }
    });
  }

  historyList.addEventListener("click", (event) => {
    const button = event.target.closest("[data-version-id]");
    if (!button) return;
    const version = states.get(selectedId).history.find((item) => item.id === button.dataset.versionId);
    if (version) {
      renderPreview(
        previewPanel,
        version.data,
        `PUBLISHED VERSION ${version.data.version} · ${formatPublishedAt(version.data.publishedAt)}`,
        version.data.publishedAt,
        selectedId,
      );
    }
  });

  managementTabs.forEach((button) => {
    button.addEventListener("click", () => {
      const showHowToPlay = button.dataset.policyManagementTab === "how-to-play";
      policyPanel.hidden = showHowToPlay;
      howToPlayPanel.hidden = !showHowToPlay;
      managementTabs.forEach((tab) => {
        const selected = tab === button;
        tab.classList.toggle("is-active", selected);
        tab.setAttribute("aria-selected", String(selected));
      });
      if (showHowToPlay && !howToPlayInitialized) {
        initializeHowToPlayManagement(howToPlayPanel, { role, user });
        howToPlayInitialized = true;
      }
    });
  });

  renderSelected();
  void loadPolicyRecords();
}
