import { getIdToken } from "firebase/auth";
import {
  collection,
  doc,
  getDocs,
  serverTimestamp,
  writeBatch,
} from "firebase/firestore";
import { db } from "../components/firestore.js";
import { getCustomerIdentityEndpoint } from "../components/customer-auth.js";
import { initializeCardReports } from "./card-reports.js";
import { initializePenaltyCardManagement } from "./penalty-card-management.js";
import {
  buildExistingQuestionSets,
  normalizeQuestionRecord,
  planLegacyQuestionMigration,
  questionErrorMessage,
  questionSetContent,
  sameQuestionSetContent,
  sortQuestionSets,
  suggestedQuestionCategories,
  validateQuestionPair,
} from "./question-utils.js";

function makeRecordId() {
  const randomId = globalThis.crypto?.randomUUID?.()
    || `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  return `question-set-${randomId}`;
}

function setLabel(number) {
  return `Card ${String(number).padStart(2, "0")}`;
}

function getWorkerEndpoint(path) {
  const identityEndpoint = getCustomerIdentityEndpoint();
  const identityPath = "/v1/customer/identity";
  if (typeof identityEndpoint !== "string" || !identityEndpoint.endsWith(identityPath)) {
    throw new Error("The game-card service is not configured.");
  }
  return `${identityEndpoint.slice(0, -identityPath.length)}${path}`;
}

function readForm(root) {
  const active = root.querySelector("#question-set-active").checked;
  return {
    truth: {
      text: root.querySelector("#question-truth-text").value,
      category: root.querySelector("#question-truth-category").value,
      active,
    },
    dare: {
      text: root.querySelector("#question-dare-text").value,
      category: root.querySelector("#question-dare-category").value,
      active,
    },
    setNumber: root.querySelector("#question-set-number").value,
    order: root.querySelector("#question-order").value,
  };
}

function makeCategoryOptions(select, current) {
  const options = new Set([...suggestedQuestionCategories]);
  if (current) options.add(current);
  select.replaceChildren();
  const anyOption = document.createElement("option");
  anyOption.value = "";
  anyOption.textContent = "No category";
  select.append(anyOption);
  for (const category of options) {
    const option = document.createElement("option");
    option.value = category;
    option.textContent = category;
    select.append(option);
  }
}

function buildSetLine(type, text) {
  const line = document.createElement("span");
  line.className = "question-set-card-line";
  const tag = document.createElement("span");
  tag.className = `question-set-card-tag is-${type}`;
  tag.textContent = type === "truth" ? "Truth" : "Dare";
  const value = document.createElement("span");
  value.className = "question-set-card-text";
  value.textContent = text || "Empty";
  line.append(tag, value);
  return line;
}

function buildPreviewSide(type, side) {
  const card = document.createElement("div");
  card.className = `question-preview-side is-${type}`;
  const label = document.createElement("span");
  label.className = "question-preview-side-label";
  label.textContent = type === "truth" ? "Truth" : "Dare";
  const text = document.createElement("p");
  text.className = "question-preview-side-text";
  text.textContent = side?.text || "Question text is empty.";
  const meta = document.createElement("p");
  meta.className = "question-preview-side-meta";
  meta.textContent = side?.category || "No category";
  if (side && side.active === false) card.classList.add("is-inactive");
  card.append(label, text, meta);
  return card;
}

export function initializeQuestionManagement(root, { role, user }) {
  const isManager = role === "owner" || role === "admin";
  root.innerHTML = `
    <div class="dashboard-content commerce-management question-management">
      <header class="dashboard-heading">
        <div>
          <p class="dashboard-eyebrow">JUDO ADMINISTRATION</p>
          <h1>Games</h1>
          <p class="dashboard-subtitle">${isManager ? "Manage the playable Truth &amp; Dare cards. Each card contains one Truth and one Dare; publish active cards to update online games." : "Read the published Truth &amp; Dare game cards."}</p>
        </div>
        ${isManager ? `
          <div class="social-header-actions">
            <button type="button" class="policy-secondary-button" data-question-import>Import built-in cards</button>
            <button type="button" class="policy-secondary-button" data-question-migrate hidden>Migrate legacy cards</button>
            <button type="button" class="dashboard-refresh" data-question-add>Add card</button>
          </div>
        ` : ""}
      </header>
      <p class="commerce-status" role="status" aria-live="polite"></p>
      <div class="question-management-tabs" role="tablist" aria-label="Game management">
        <button type="button" class="question-management-tab is-active" role="tab" aria-selected="true" data-game-tab="library">Game Card Library</button>
        <button type="button" class="question-management-tab" role="tab" aria-selected="false" data-game-tab="trial">Trial Game Cards</button>
        <button type="button" class="question-management-tab" role="tab" aria-selected="false" data-game-tab="penalty-cards">Penalty Cards</button>
        <button type="button" class="question-management-tab" role="tab" aria-selected="false" data-game-tab="reports">Card Reports</button>
      </div>
      <div data-game-panel="library">
      <div class="question-toolbar">
        <label>Search<input id="question-search" type="search" placeholder="Search Truth or Dare text or category" autocomplete="off"></label>
        <label>Status<select id="question-status-filter"><option value="all">All statuses</option><option value="active">Active cards</option><option value="inactive">Inactive cards</option><option value="draft">Drafts</option><option value="published">Published</option></select></label>
      </div>
      <p class="commerce-state" data-question-status role="status" aria-live="polite"></p>
      <button type="button" class="policy-secondary-button" data-question-retry hidden>Retry loading game cards</button>
      <div class="commerce-grid">
        <section class="dashboard-card question-list-card" aria-labelledby="question-list-title">
          <div class="dashboard-card-heading">
            <div><p class="dashboard-eyebrow">PUBLISHED GAME CONTENT</p><h3 id="question-list-title">Game cards</h3></div>
            <span class="question-set-count" data-question-count></span>
          </div>
          <div class="question-list-scroll">
            <p class="dashboard-empty" data-question-empty hidden></p>
            <ul class="question-set-list" data-question-list></ul>
          </div>
        </section>
      </div>
      </div>
      <section class="trial-game-card-panel" data-game-panel="trial" hidden aria-labelledby="trial-game-cards-title">
        ${isManager ? `
          <div class="dashboard-card">
            <div class="dashboard-card-heading">
              <div><p class="dashboard-eyebrow">FREE TRIAL ACCESS</p><h2 id="trial-game-cards-title">Trial Game Cards</h2></div>
              <span class="question-set-count" data-trial-selected-count>Selected: 0 / 10</span>
            </div>
            <p class="dashboard-data-note">Choose the exact active published cards available to free-trial games. Paid games continue to use the full active library.</p>
            <p class="commerce-state" data-trial-cards-status role="status" aria-live="polite"></p>
            <button type="button" class="policy-secondary-button" data-trial-import hidden>Import built-in cards</button>
            <div class="trial-game-card-settings">
              <div class="trial-game-card-plan-fields">
                <label>Trial plan name<input type="text" maxlength="60" data-trial-name></label>
                <label>Trial plan description<textarea maxlength="280" rows="2" data-trial-description></textarea></label>
                <label class="trial-game-card-feature-field">Included trial features
                  <textarea maxlength="4000" rows="5" data-trial-features aria-describedby="trial-features-help"></textarea>
                  <small id="trial-features-help">One feature per line. Use {cardLimit} to show the current card limit.</small>
                </label>
              </div>
              <label class="trial-game-card-enabled"><input type="checkbox" data-trial-enabled checked><span>Enable the free trial</span></label>
              <label class="trial-game-card-limit">Maximum cards per game
                <span class="trial-game-card-limit-controls">
                  <button type="button" data-trial-limit-down aria-label="Remove one card slot">−</button>
                  <input type="number" min="1" max="1000" step="1" value="10" data-trial-limit>
                  <button type="button" data-trial-limit-up aria-label="Add one card slot">+</button>
                </span>
              </label>
              <label class="trial-game-card-player-limit">Maximum players per trial game
                <input type="number" min="2" max="20" step="1" value="8" data-trial-max-players>
              </label>
            </div>
            <div class="question-toolbar trial-game-card-toolbar">
              <label>Search cards<input type="search" data-trial-search placeholder="Search question or keyword" autocomplete="off"></label>
              <label>Filter by side<select data-trial-filter><option value="all">Truth and Dare</option><option value="truth">Truth</option><option value="dare">Dare</option></select></label>
            </div>
            <div class="trial-game-card-columns">
              <section class="dashboard-card trial-game-card-list" aria-labelledby="trial-available-title">
                <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">ACTIVE LIBRARY</p><h3 id="trial-available-title">Available cards</h3></div><span class="question-set-count" data-trial-library-count></span></div>
                <p class="dashboard-empty" data-trial-library-empty hidden></p>
                <ul class="trial-game-card-items" data-trial-library></ul>
              </section>
              <section class="dashboard-card trial-game-card-list" aria-labelledby="trial-selected-title">
                <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">DRAFT SELECTION ORDER</p><h3 id="trial-selected-title">Selected cards</h3></div></div>
                <p class="dashboard-empty" data-trial-selected-empty hidden>No cards selected yet.</p>
                <ol class="trial-game-card-items" data-trial-selected></ol>
              </section>
            </div>
            <div class="trial-game-card-preview" data-trial-preview hidden></div>
            <div class="trial-game-card-actions">
              <button type="button" class="policy-secondary-button" data-trial-preview-button>Preview Trial Game</button>
              <button type="button" class="policy-secondary-button" data-trial-save>Save Changes</button>
              <button type="button" class="dashboard-refresh" data-trial-publish>Publish Trial Cards</button>
            </div>
          </div>
        ` : `
          <div class="dashboard-card">
            <div class="dashboard-card-heading">
              <div><p class="dashboard-eyebrow">FREE TRIAL ACCESS</p><h2 id="trial-game-cards-title">Trial Game Cards</h2></div>
            </div>
            <p class="commerce-state" data-trial-cards-status role="status" aria-live="polite">Only owners and administrators can manage trial cards.</p>
          </div>
        `}
      </section>
      <section data-game-panel="reports" hidden aria-label="Card reports">
        <div data-card-reports></div>
      </section>
      <section data-game-panel="penalty-cards" hidden aria-label="Penalty Card management">
        <div data-penalty-cards-management></div>
      </section>
      <div class="question-editor-overlay" data-question-drawer data-open="false" aria-hidden="true" inert>
        <button type="button" class="question-editor-backdrop" data-question-close tabindex="-1" aria-label="Close Games editor"></button>
        <section class="dashboard-card commerce-editor question-editor-modal" aria-labelledby="question-editor-title" role="dialog" aria-modal="true">
          <div class="dashboard-card-heading">
            <div><p class="dashboard-eyebrow">GAME CARD</p><h3 id="question-editor-title">Select a card</h3></div>
            <span class="policy-state-badge" data-question-badge>Not published</span>
            <button type="button" class="question-editor-close" data-question-close aria-label="Close Games editor">Close</button>
          </div>
          <div class="question-modal-scroll">
          <p class="commerce-record-id" data-question-id>No card selected.</p>
          <div class="commerce-form question-set-form">
            <div class="question-set-details">
              <label for="question-set-number">Card number<input id="question-set-number" type="number" min="1" step="1" ${isManager ? "" : "readonly"}></label>
              <label for="question-order">Display order<input id="question-order" type="number" min="0" step="1" ${isManager ? "" : "readonly"}></label>
            </div>
            <label class="question-set-active" for="question-set-active">
              <input id="question-set-active" type="checkbox" ${isManager ? "" : "disabled"}>
              <span class="question-set-active-copy">
                <strong>Card is active</strong>
                <span>Turn off to hide this card from the game. Its Truth and Dare sides always switch together.</span>
              </span>
            </label>
            <div class="question-side-grid">
              <div class="question-side question-side-truth">
                <p class="question-side-heading">Truth</p>
                <label for="question-truth-text">Truth question</label>
                <textarea id="question-truth-text" rows="3" maxlength="280" placeholder="Enter the Truth question" ${isManager ? "" : "readonly"}></textarea>
                <label for="question-truth-category">Category <span>(optional)</span></label>
                <select id="question-truth-category" ${isManager ? "" : "disabled"}></select>
              </div>
              <div class="question-side question-side-dare">
                <p class="question-side-heading">Dare</p>
                <label for="question-dare-text">Dare question</label>
                <textarea id="question-dare-text" rows="3" maxlength="280" placeholder="Enter the Dare question" ${isManager ? "" : "readonly"}></textarea>
                <label for="question-dare-category">Category <span>(optional)</span></label>
                <select id="question-dare-category" ${isManager ? "" : "disabled"}></select>
              </div>
            </div>
          </div>
          <div class="question-preview" data-question-preview hidden></div>
          <p class="commerce-form-note">One card is a Truth and Dare pair. Saving a draft does not change the game; publish active cards to update the playable deck.</p>
          </div>
          ${isManager ? `
            <div class="commerce-actions question-modal-actions">
              <button type="button" class="policy-secondary-button" data-question-cancel>Cancel</button>
              <button type="button" class="social-delete-button" data-question-delete disabled>Delete card</button>
              <div class="question-modal-order-actions">
                <button type="button" class="policy-secondary-button" data-question-up disabled>Move up</button>
                <button type="button" class="policy-secondary-button" data-question-down disabled>Move down</button>
              </div>
              <button type="button" class="policy-secondary-button" data-question-save disabled>Save</button>
              <button type="button" class="dashboard-refresh" data-question-publish disabled>Publish</button>
            </div>
          ` : ""}
        </section>
      </div>
    </div>
  `;

  const status = root.querySelector(".commerce-status");
  const panelStatus = root.querySelector("[data-question-status]");
  const retryButton = root.querySelector("[data-question-retry]");
  const list = root.querySelector("[data-question-list]");
  const empty = root.querySelector("[data-question-empty]");
  const countBadge = root.querySelector("[data-question-count]");
  const editorTitle = root.querySelector("#question-editor-title");
  const idLabel = root.querySelector("[data-question-id]");
  const badge = root.querySelector("[data-question-badge]");
  const drawer = root.querySelector("[data-question-drawer]");
  const previewPanel = root.querySelector("[data-question-preview]");
  const setNumberInput = root.querySelector("#question-set-number");
  const orderInput = root.querySelector("#question-order");
  const setActiveInput = root.querySelector("#question-set-active");
  const truthTextInput = root.querySelector("#question-truth-text");
  const truthCategoryInput = root.querySelector("#question-truth-category");
  const dareTextInput = root.querySelector("#question-dare-text");
  const dareCategoryInput = root.querySelector("#question-dare-category");
  const addButton = root.querySelector("[data-question-add]");
  const importButton = root.querySelector("[data-question-import]");
  const migrateButton = root.querySelector("[data-question-migrate]");
  const saveButton = root.querySelector("[data-question-save]");
  const cancelButton = root.querySelector("[data-question-cancel]");
  const publishButton = root.querySelector("[data-question-publish]");
  const upButton = root.querySelector("[data-question-up]");
  const downButton = root.querySelector("[data-question-down]");
  const deleteButton = root.querySelector("[data-question-delete]");
  const searchInput = root.querySelector("#question-search");
  const statusFilter = root.querySelector("#question-status-filter");
  const trialTab = root.querySelector('[data-game-tab="trial"]');
  const reportsTab = root.querySelector('[data-game-tab="reports"]');
  const penaltyCardsTab = root.querySelector('[data-game-tab="penalty-cards"]');
  const libraryTab = root.querySelector('[data-game-tab="library"]');
  const trialPanel = root.querySelector('[data-game-panel="trial"]');
  const libraryPanel = root.querySelector('[data-game-panel="library"]');
  const reportsGamePanel = root.querySelector('[data-game-panel="reports"]');
  const penaltyCardsPanel = root.querySelector('[data-game-panel="penalty-cards"]');
  const penaltyCardsManagement = root.querySelector("[data-penalty-cards-management]");
  const gameTabs = [...root.querySelectorAll("[data-game-tab]")];
  const reportsPanel = root.querySelector("[data-card-reports]");
  const trialStatus = root.querySelector("[data-trial-cards-status]");
  const trialImportButton = root.querySelector("[data-trial-import]");
  const trialNameInput = root.querySelector("[data-trial-name]");
  const trialDescriptionInput = root.querySelector("[data-trial-description]");
  const trialFeaturesInput = root.querySelector("[data-trial-features]");
  const trialEnabledInput = root.querySelector("[data-trial-enabled]");
  const trialLimitInput = root.querySelector("[data-trial-limit]");
  const trialMaxPlayersInput = root.querySelector("[data-trial-max-players]");
  const trialLimitDown = root.querySelector("[data-trial-limit-down]");
  const trialLimitUp = root.querySelector("[data-trial-limit-up]");
  const trialSearchInput = root.querySelector("[data-trial-search]");
  const trialFilter = root.querySelector("[data-trial-filter]");
  const trialLibraryList = root.querySelector("[data-trial-library]");
  const trialSelectedList = root.querySelector("[data-trial-selected]");
  const trialLibraryCount = root.querySelector("[data-trial-library-count]");
  const trialLibraryEmpty = root.querySelector("[data-trial-library-empty]");
  const trialSelectedEmpty = root.querySelector("[data-trial-selected-empty]");
  const trialSelectedCount = root.querySelector("[data-trial-selected-count]");
  const trialPreview = root.querySelector("[data-trial-preview]");
  const trialPreviewButton = root.querySelector("[data-trial-preview-button]");
  const trialSaveButton = root.querySelector("[data-trial-save]");
  const trialPublishButton = root.querySelector("[data-trial-publish]");
  const formSelectors = [
    "#question-set-number",
    "#question-order",
    "#question-set-active",
    "#question-truth-text",
    "#question-truth-category",
    "#question-dare-text",
    "#question-dare-category",
  ];
  const entries = new Map();
  let selectedId = null;
  let loaded = false;
  let sequence = 0;
  let drawerOpen = false;
  let drawerReturnTimeout = null;
  let trialState = null;
  let trialDraft = null;
  let trialPreviewId = null;
  let cardReportManager = null;
  let penaltyCardsInitialized = false;
  let reportCountsByCardId = new Map();

  makeCategoryOptions(truthCategoryInput, "");
  makeCategoryOptions(dareCategoryInput, "");

  function setStatus(message, state = "") {
    status.textContent = message;
    status.dataset.state = state;
  }

  function setTrialStatus(message, state = "") {
    if (!trialStatus) return;
    trialStatus.textContent = message;
    trialStatus.dataset.state = state;
  }

  async function requestTrialCards(path, method = "GET", payload) {
    if (!isManager || !user) {
      throw new Error("Owner or administrator access is required.");
    }
    const token = await getIdToken(user, true);
    const response = await fetch(getWorkerEndpoint(path), {
      method,
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      headers: {
        authorization: `Bearer ${token}`,
        ...(payload === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    });
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("The trial game-card service returned an invalid response.");
    }
    if (!response.ok) {
      throw new Error(result?.error || "Trial game-card request failed.");
    }
    return result;
  }

  function renderTrialCards() {
    if (!isManager || !trialState || !trialDraft) return;
    const cards = trialState.cards;
    const cardsById = new Map(cards.map((card) => [card.id, card]));
    const selectedIds = trialDraft.selectedCardIds;
    const limit = trialDraft.cardLimit;
    trialNameInput.value = trialDraft.name;
    trialDescriptionInput.value = trialDraft.description;
    trialFeaturesInput.value = trialDraft.features.join("\n");
    trialEnabledInput.checked = trialDraft.enabled;
    trialLimitInput.value = String(limit);
    trialMaxPlayersInput.value = String(trialDraft.maxPlayers);
    trialSelectedCount.textContent = `Selected: ${selectedIds.length} / ${limit}`;

    const query = trialSearchInput.value.trim().toLowerCase();
    const filter = trialFilter.value;
    const visibleCards = cards.filter((card) => {
      const truthText = `${card.id} ${card.truth}`.toLowerCase();
      const dareText = `${card.id} ${card.dare}`.toLowerCase();
      const searchText = filter === "truth"
        ? truthText
        : filter === "dare" ? dareText : `${truthText} ${dareText}`;
      return !query || searchText.includes(query);
    });
    trialLibraryCount.textContent = `${visibleCards.length} of ${cards.length}`;
    trialLibraryList.replaceChildren();
    for (const card of visibleCards) {
      const item = document.createElement("li");
      item.className = "trial-game-card-item";
      const label = document.createElement("label");
      label.className = "trial-game-card-select";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.dataset.trialSelectId = card.id;
      checkbox.checked = selectedIds.includes(card.id);
      checkbox.disabled = !checkbox.checked && selectedIds.length >= limit;
      const copy = document.createElement("span");
      copy.className = "trial-game-card-copy";
      copy.append(buildSetLine("truth", card.truth), buildSetLine("dare", card.dare));
      const id = document.createElement("small");
      id.textContent = `ID: ${card.id}`;
      copy.append(id);
      label.append(checkbox, copy);
      item.append(label);
      trialLibraryList.append(item);
    }
    trialLibraryEmpty.hidden = visibleCards.length > 0;
    trialLibraryEmpty.textContent = cards.length
      ? "No cards match this search."
      : "No active published cards are available. Import built-in cards or publish cards in the Game Card Library first.";
    if (trialImportButton) trialImportButton.hidden = cards.length > 0;

    trialSelectedList.replaceChildren();
    selectedIds.forEach((id, index) => {
      const item = document.createElement("li");
      item.className = "trial-game-card-item";
      const card = cardsById.get(id);
      const heading = document.createElement("strong");
      heading.textContent = `Card ${index + 1}`;
      const content = document.createElement("div");
      content.className = "trial-game-card-copy";
      if (card) {
        content.append(buildSetLine("truth", card.truth), buildSetLine("dare", card.dare));
      } else {
        content.textContent = "This card is no longer active. Remove it before publishing.";
        item.classList.add("is-unavailable");
      }
      const idLabel = document.createElement("small");
      idLabel.textContent = `ID: ${id}`;
      const actions = document.createElement("div");
      actions.className = "trial-game-card-item-actions";
      for (const action of ["up", "down", "preview", "remove"]) {
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.trialAction = action;
        button.dataset.trialCardId = id;
        button.disabled = (action === "up" && index === 0)
          || (action === "down" && index === selectedIds.length - 1)
          || (action === "preview" && !card);
        button.textContent = action === "up" ? "Move up"
          : action === "down" ? "Move down"
            : action === "preview" ? "Preview" : "Remove";
        button.setAttribute("aria-label", `${action === "remove" ? "Remove" : action === "preview" ? "Preview" : `Move ${action}`} card ${index + 1}`);
        actions.append(button);
      }
      item.append(heading, content, idLabel, actions);
      trialSelectedList.append(item);
    });
    trialSelectedEmpty.hidden = selectedIds.length > 0;
    trialPreview.hidden = true;
    trialPreview.replaceChildren();
    if (trialPreviewId) {
      const previewCard = cardsById.get(trialPreviewId);
      if (previewCard) showTrialCardPreview(previewCard);
      else trialPreviewId = null;
    }
  }

  function showTrialCardPreview(card) {
    const heading = document.createElement("h3");
    heading.textContent = `Trial preview — Card ${card.setNumber}`;
    const content = document.createElement("div");
    content.className = "trial-game-card-preview-content";
    content.append(buildSetLine("truth", card.truth), buildSetLine("dare", card.dare));
    renderTrialPreview(heading, content);
  }

  function renderTrialPreview(heading, content) {
    const header = document.createElement("div");
    header.className = "trial-game-card-preview-heading";
    const close = document.createElement("button");
    close.type = "button";
    close.className = "trial-game-card-preview-close";
    close.dataset.trialPreviewClose = "";
    close.textContent = "Close preview";
    header.append(heading, close);
    trialPreview.replaceChildren(header, content);
    trialPreview.hidden = false;
  }

  async function loadTrialCards() {
    if (!isManager) return;
    const response = await requestTrialCards("/v1/admin/trial-game-cards");
    if (!Array.isArray(response.cards)
      || !response.draft
      || !Array.isArray(response.draft.selectedCardIds)
      || typeof response.draft.enabled !== "boolean"
      || !Number.isSafeInteger(response.draft.cardLimit)
      || !Number.isSafeInteger(response.draft.maxPlayers)
      || response.draft.maxPlayers < 2
      || response.draft.maxPlayers > 20
      || typeof response.draft.name !== "string"
      || typeof response.draft.description !== "string"
      || !Array.isArray(response.draft.features)
      || response.draft.features.some((feature) => typeof feature !== "string")
      || !response.published
      || !Array.isArray(response.published.selectedCardIds)
      || typeof response.published.enabled !== "boolean"
      || !Number.isSafeInteger(response.published.cardLimit)
      || !Number.isSafeInteger(response.published.maxPlayers)
      || response.published.maxPlayers < 2
      || response.published.maxPlayers > 20
      || typeof response.published.name !== "string"
      || typeof response.published.description !== "string"
      || !Array.isArray(response.published.features)
      || response.published.features.some((feature) => typeof feature !== "string")) {
      throw new Error("Trial game-card settings returned an invalid response.");
    }
    trialState = response;
    trialDraft = {
      enabled: response.draft.enabled,
      cardLimit: response.draft.cardLimit,
      maxPlayers: response.draft.maxPlayers,
      selectedCardIds: [...response.draft.selectedCardIds],
      name: response.draft.name,
      description: response.draft.description,
      features: [...response.draft.features],
    };
    renderTrialCards();
    if (response.published.selectedCardIds.length > 0) {
      setTrialStatus(response.published.enabled
        ? `${response.published.selectedCardIds.length} trial cards are published and available to new free-trial games.`
        : "Trial cards are published, but free-trial access is disabled. Enable it and publish again to activate them.",
        response.published.enabled ? "success" : "info");
    } else if (response.draft.selectedCardIds.length > 0) {
      setTrialStatus(
        `${response.draft.selectedCardIds.length} trial cards are selected in the draft. Click Publish Trial Cards to make Free Trial available on the customer page.`,
        "info",
      );
    } else {
      setTrialStatus(
        response.cards.length > 0
          ? "Select trial cards, then save and publish them to make Free Trial available on the customer page."
          : "No active cards are available. Import built-in cards or publish cards in the Game Card Library first.",
        "info",
      );
    }
  }

  async function syncPublishedCatalog() {
    if (!isManager) return;
    const cards = sortQuestionSets([...entries.values()]
      .map((entry) => entry.published)
      .filter((record) => record?.truth.active && record?.dare.active))
      .map(({ id, setNumber, order, truth, dare }) => ({
        id,
        setNumber,
        order,
        truth: truth.text,
        dare: dare.text,
      }));
    try {
      await requestTrialCards("/v1/admin/game-card-catalog", "PUT", cards);
      await loadTrialCards();
    } catch (error) {
      const message = error instanceof Error ? error.message : "The request failed.";
      const syncError = new Error(`The playable card catalog could not be updated. ${message}`);
      syncError.code = "game-card-catalog-sync-failed";
      throw syncError;
    }
  }

  function setGameTab(tab, { refreshReports = true } = {}) {
    if (!trialTab || !reportsTab || !trialPanel || !libraryPanel || !reportsGamePanel || !penaltyCardsPanel) return;
    const showTrial = tab === "trial";
    const showReports = tab === "reports";
    const showPenaltyCards = tab === "penalty-cards";
    libraryPanel.hidden = showTrial || showReports || showPenaltyCards;
    trialPanel.hidden = !showTrial;
    reportsGamePanel.hidden = !showReports;
    penaltyCardsPanel.hidden = !showPenaltyCards;
    gameTabs.forEach((button) => {
      const selected = button.dataset.gameTab === tab;
      button.setAttribute("aria-selected", String(selected));
      button.classList.toggle("is-active", selected);
    });
    if (showTrial && !isManager) {
      setTrialStatus("Only owners and administrators can manage trial cards.", "error");
      return;
    }
    if (showTrial && !trialState) {
      void loadTrialCards().catch((error) => {
        setTrialStatus(error instanceof Error ? error.message : "Could not load trial game cards.", "error");
      });
    }
    if (showReports && refreshReports) void cardReportManager.load();
    if (showPenaltyCards && !penaltyCardsInitialized) {
      initializePenaltyCardManagement(penaltyCardsManagement, { role, user });
      penaltyCardsInitialized = true;
    }
  }

  async function saveTrialDraft() {
    if (!trialState || !trialDraft) {
      setTrialStatus("Trial card settings are still loading. Try again once the card list appears.", "error");
      return false;
    }
    const payload = {
      enabled: trialEnabledInput.checked,
      cardLimit: Number(trialLimitInput.value),
      maxPlayers: Number(trialMaxPlayersInput.value),
      selectedCardIds: [...trialDraft.selectedCardIds],
      name: trialNameInput.value.trim(),
      description: trialDescriptionInput.value.trim(),
      features: trialFeaturesInput.value.split(/\r?\n/).map((feature) => feature.trim()).filter(Boolean),
    };
    if (payload.name.length < 1 || payload.name.length > 60 || payload.description.length > 280) {
      setTrialStatus("Enter a plan name up to 60 characters and description up to 280 characters.", "error");
      return false;
    }
    if (payload.features.length < 1
      || payload.features.length > 20
      || payload.features.some((feature) => feature.length > 160)
      || new Set(payload.features.map((feature) => feature.toLocaleLowerCase("en"))).size !== payload.features.length) {
      setTrialStatus("Enter 1–20 unique features, with each feature no longer than 160 characters.", "error");
      return false;
    }
    if (!Number.isSafeInteger(payload.cardLimit) || payload.cardLimit < 1 || payload.cardLimit > 1_000) {
      setTrialStatus("Set a card limit between 1 and 1,000.", "error");
      return false;
    }
    if (!Number.isSafeInteger(payload.maxPlayers) || payload.maxPlayers < 2 || payload.maxPlayers > 20) {
      setTrialStatus("Set a maximum of 2 to 8 players for the free trial.", "error");
      return false;
    }
    if (payload.selectedCardIds.length > payload.cardLimit) {
      setTrialStatus("Remove selected cards before reducing the card limit.", "error");
      return false;
    }
    trialSaveButton.disabled = true;
    trialPublishButton.disabled = true;
    setTrialStatus("Saving trial game-card changes...");
    try {
      await requestTrialCards("/v1/admin/trial-game-cards", "PUT", payload);
      await loadTrialCards();
      setTrialStatus("Trial game-card changes saved as a draft.", "success");
      return true;
    } catch (error) {
      setTrialStatus(error instanceof Error ? error.message : "Could not save trial game cards.", "error");
      return false;
    } finally {
      trialSaveButton.disabled = false;
      trialPublishButton.disabled = false;
    }
  }

  function setDrawerOpen(open, { focusEditor = false, restoreFocus = false } = {}) {
    window.clearTimeout(drawerReturnTimeout);
    if (open && drawer.parentElement !== document.body) {
      document.body.append(drawer);
    }
    drawerOpen = open;
    drawer.dataset.open = String(open);
    drawer.setAttribute("aria-hidden", String(!open));
    drawer.inert = !open;

    if (open) {
      document.body.classList.add("question-modal-open");
    } else {
      document.body.classList.remove("question-modal-open");
    }

    if (!open && drawer.parentElement === document.body) {
      drawerReturnTimeout = window.setTimeout(() => {
        if (drawerOpen) return;
        if (root.isConnected) {
          root.append(drawer);
        } else {
          drawer.remove();
        }
      }, 350);
    }
    if (open && focusEditor) {
      requestAnimationFrame(() => truthTextInput.focus());
    } else if (open) {
      requestAnimationFrame(() => drawer.querySelector(".question-editor-close")?.focus());
    }
    if (!open && restoreFocus && selectedId) {
      const trigger = [...list.querySelectorAll("[data-question-edit], [data-question-select]")]
        .find((button) => button.dataset.questionEdit === selectedId
          || button.dataset.questionSelect === selectedId);
      trigger?.focus();
    }
  }

  function setPanelStatus(message, state = "") {
    panelStatus.textContent = message;
    panelStatus.dataset.state = state;
  }

  function currentRecord(entry) {
    return entry?.content || entry?.draft || entry?.published;
  }

  function entryStatus(entry) {
    if (entry.invalid) return "Invalid record";
    if (entry.dirty) return "Unsaved changes";
    if (entry.source === "draft") return "Saved draft";
    if (entry.source === "published") return "Published";
    return "New set";
  }

  function entryState(entry) {
    if (entry.invalid) return { label: "Invalid", state: "invalid" };
    if (entry.dirty) return { label: "Unsaved", state: "unsaved" };
    if (entry.source === "published") return { label: "Published", state: "published" };
    if (entry.source === "draft") return { label: "Draft", state: "draft" };
    return { label: "New", state: "new" };
  }

  function nextOrder() {
    const orders = [...entries.values()]
      .map((entry) => currentRecord(entry)?.order)
      .filter((value) => Number.isInteger(value));
    return orders.length ? Math.max(...orders) + 1 : 0;
  }

  function nextSetNumber() {
    const numbers = [...entries.values()]
      .map((entry) => currentRecord(entry)?.setNumber)
      .filter((value) => Number.isInteger(value));
    return numbers.length ? Math.max(...numbers) + 1 : 1;
  }

  function legacyRecords() {
    const records = [];
    for (const entry of entries.values()) {
      if (entry.legacy?.draft) records.push({ id: entry.id, data: entry.legacy.draft, published: false });
      if (entry.legacy?.published) records.push({ id: entry.id, data: entry.legacy.published, published: true });
    }
    return records;
  }

  function refreshMigrateButton() {
    if (!migrateButton) return;
    const { sets } = planLegacyQuestionMigration(legacyRecords());
    migrateButton.hidden = sets.length === 0;
    migrateButton.disabled = !loaded || sets.length === 0;
  }

  function setIsActive(record) {
    return Boolean(record?.truth?.active && record?.dare?.active);
  }

  function publishedRecordCount() {
    return [...entries.values()].filter((entry) => entry.published || entry.legacy?.published).length;
  }

  function visibleEntries() {
    const search = searchInput.value.trim().toLowerCase();
    const statusValue = statusFilter.value;
    return sortQuestionSets([...entries.values()]).filter((entry) => {
      const data = currentRecord(entry);
      if (!data) return false;
      if (search) {
        const haystack = `${data.truth.text} ${data.dare.text} ${data.truth.category} ${data.dare.category}`.toLowerCase();
        if (!haystack.includes(search)) return false;
      }
      if (statusValue === "active" && !setIsActive(data)) return false;
      if (statusValue === "inactive" && setIsActive(data)) return false;
      if (statusValue === "draft" && !["draft", "new"].includes(entry.source)) return false;
      if (statusValue === "published" && entry.source !== "published") return false;
      return true;
    });
  }

  function buildSetCard(entry) {
    const data = currentRecord(entry);
    const active = !entry.invalid && Boolean(data) && setIsActive(data);
    const card = document.createElement("li");
    card.className = "question-set-card";
    card.classList.toggle("is-selected", entry.id === selectedId);
    card.classList.toggle("is-inactive", !entry.invalid && !active);

    const main = document.createElement("button");
    main.type = "button";
    main.className = "question-set-card-main";
    main.dataset.questionSelect = entry.id;

    const head = document.createElement("span");
    head.className = "question-set-card-head";
    const number = document.createElement("span");
    number.className = "question-set-card-number";
    number.textContent = entry.invalid ? "Invalid set" : setLabel(data.setNumber);
    const chips = document.createElement("span");
    chips.className = "question-set-chips";
    const state = entryState(entry);
    const stateChip = document.createElement("span");
    stateChip.className = "question-set-chip";
    stateChip.dataset.state = state.state;
    stateChip.textContent = state.label;
    chips.append(stateChip);
    if (!entry.invalid) {
      const activeChip = document.createElement("span");
      activeChip.className = active ? "question-set-chip is-on" : "question-set-chip is-off";
      activeChip.textContent = active ? "Active" : "Inactive";
      chips.append(activeChip);
    }
    head.append(number, chips);
    main.append(head);

    if (entry.invalid) {
      const line = document.createElement("span");
      line.className = "question-set-card-line";
      const value = document.createElement("span");
      value.className = "question-set-card-text";
      value.textContent = "This record failed validation and is read-only.";
      line.append(value);
      main.append(line);
    } else {
      main.append(buildSetLine("truth", data.truth.text), buildSetLine("dare", data.dare.text));
    }

    card.append(main);

    const reportCount = reportCountsByCardId.get(entry.id) || 0;
    const reportButton = document.createElement("button");
    reportButton.type = "button";
    reportButton.className = "question-set-report-count";
    reportButton.dataset.cardReportFilter = entry.id;
    reportButton.dataset.cardNumber = String(data?.setNumber ?? "");
    reportButton.textContent = `Reports: ${reportCount}`;
    reportButton.setAttribute(
      "aria-label",
      `${reportCount} report${reportCount === 1 ? "" : "s"} for ${entry.invalid ? "this card" : setLabel(data.setNumber)}`,
    );
    reportButton.disabled = reportCount === 0;
    card.append(reportButton);

    if (isManager) {
      const actions = document.createElement("div");
      actions.className = "question-set-card-actions";

      const saved = Boolean(entry.draft || entry.published);
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "question-set-toggle";
      toggle.dataset.questionToggle = entry.id;
      toggle.disabled = !loaded || !saved;
      if (active) {
        toggle.textContent = "Deactivate";
        toggle.dataset.action = "deactivate";
      } else {
        toggle.textContent = "Activate";
        toggle.dataset.action = "activate";
      }
      if (!saved) toggle.title = "Save this card before changing its status.";

      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "commerce-edit-button";
      edit.dataset.questionEdit = entry.id;
      edit.textContent = "Edit";
      edit.disabled = !loaded || entry.invalid;

      const controls = entry.invalid ? [edit] : [toggle, edit];
      actions.append(...controls);
      card.append(actions);
    }

    return card;
  }

  function renderList() {
    list.replaceChildren();
    const invalid = [...entries.values()].filter((entry) => entry.invalid);
    const visible = visibleEntries();
    const rows = [...visible, ...invalid];
    empty.hidden = rows.length > 0;
    empty.textContent = loaded
      ? entries.size === 0
        ? "The built-in deck is playable. Import it to manage its cards, or add a new card."
        : "No game cards match the current filters."
      : "Game cards are loading.";
    if (countBadge) {
      const total = visible.filter((entry) => !entry.invalid).length;
      const liveCount = visible.filter((entry) => !entry.invalid
        && entry.published
        && setIsActive(entry.published)).length;
      countBadge.textContent = loaded
        ? entries.size === 0
          ? `Built-in deck · ${challenges.length} cards`
          : `${total} cards · ${liveCount} live`
        : "";
    }
    for (const entry of rows) list.append(buildSetCard(entry));
  }

  cardReportManager = initializeCardReports(reportsPanel, {
    role,
    user,
    onCountsChange: (counts) => {
      reportCountsByCardId = counts;
      renderList();
    },
  });
  void cardReportManager.load();

  function renderPreview(entry) {
    const data = entry?.content || entry?.draft || entry?.published;
    if (!data || entry.invalid) {
      previewPanel.hidden = true;
      return;
    }
    previewPanel.replaceChildren();
    previewPanel.hidden = false;
    const header = document.createElement("p");
    header.className = "dashboard-eyebrow";
    header.textContent = "GAME PREVIEW";
    const pair = document.createElement("div");
    pair.className = "question-preview-pair";
    pair.append(buildPreviewSide("truth", data.truth), buildPreviewSide("dare", data.dare));
    const meta = document.createElement("p");
    meta.className = "question-preview-meta";
    meta.textContent = `${setLabel(data.setNumber)} · Order #${data.order} · ${setIsActive(data) ? "Active" : "Inactive"}`;
    previewPanel.append(header, pair, meta);
  }

  function renderEditor() {
    const entry = selectedId ? entries.get(selectedId) : null;
    const data = currentRecord(entry);
    const canEdit = isManager && loaded && Boolean(entry) && !entry.invalid;
    editorTitle.textContent = entry ? setLabel(data?.setNumber ?? "") : "Select a card";
    idLabel.textContent = selectedId
      ? `${entry?.draft || entry?.published || entry?.invalid ? "Set" : "New set"} ID: ${selectedId}`
      : "No card selected.";
    setNumberInput.value = data?.setNumber ?? 1;
    orderInput.value = data?.order ?? 0;
    setActiveInput.checked = data ? setIsActive(data) : true;
    truthTextInput.value = data?.truth?.text || "";
    makeCategoryOptions(truthCategoryInput, data?.truth?.category || "");
    truthCategoryInput.value = data?.truth?.category || "";
    dareTextInput.value = data?.dare?.text || "";
    makeCategoryOptions(dareCategoryInput, data?.dare?.category || "");
    dareCategoryInput.value = data?.dare?.category || "";
    badge.textContent = entry ? entryStatus(entry) : loaded ? "Not published" : "Loading";
    badge.dataset.state = entry?.dirty
      ? "unsaved"
      : entry?.source === "draft" ? "draft" : entry?.source === "published" ? "published" : "empty";
    for (const selector of formSelectors) {
      const input = drawer.querySelector(selector);
      if (input) input.disabled = !canEdit;
    }
    if (saveButton) {
      saveButton.disabled = !canEdit;
      publishButton.disabled = !canEdit;
      upButton.disabled = !canEdit;
      downButton.disabled = !canEdit;
      deleteButton.disabled = !canEdit || Boolean(entry?.published && publishedRecordCount() <= 1);
      deleteButton.title = entry?.published && publishedRecordCount() <= 1
        ? "Deactivate the final published card instead of deleting it."
        : "";
      addButton.disabled = !loaded;
    }
    renderPreview(entry);
    renderList();
    refreshMigrateButton();
  }

  function updateWorkingContent() {
    const entry = entries.get(selectedId);
    if (!entry || !isManager || !loaded || entry.invalid) return;
    let content;
    try {
      content = validateQuestionPair(readForm(drawer));
    } catch {
      const active = setActiveInput.checked;
      content = {
        truth: { text: truthTextInput.value, category: truthCategoryInput.value, active },
        dare: { text: dareTextInput.value, category: dareCategoryInput.value, active },
        setNumber: Number(setNumberInput.value),
        order: Number(orderInput.value),
      };
    }
    entry.content = content;
    entry.dirty = !sameQuestionSetContent(content, entry.baseline);
    badge.textContent = entryStatus(entry);
    badge.dataset.state = entry.dirty
      ? "unsaved"
      : entry.source === "draft" ? "draft" : entry.source === "published" ? "published" : "empty";
    renderPreview(entry);
    renderList();
  }

  async function persistEntry(entry, content, { publish }) {
    const version = Math.max((entry.published?.version || 0) + 1, (entry.draft?.version || 0) + 1, 1);
    const batch = writeBatch(db);
    batch.set(doc(db, `questionDrafts/${entry.id}`), {
      ...content,
      version,
      updatedAt: serverTimestamp(),
      updatedBy: user.uid,
    });
    if (publish) {
      batch.set(doc(db, `publishedQuestions/${entry.id}`), {
        ...content,
        version,
        publishedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        updatedBy: user.uid,
      });
    }
    await batch.commit();
    const now = new Date();
    entry.draft = { ...content, version, updatedAt: now, updatedBy: user.uid };
    if (publish) {
      entry.published = { ...content, version, publishedAt: now, updatedAt: now, updatedBy: user.uid };
    }
    entry.content = content;
    entry.baseline = content;
    entry.source = publish ? "published" : "draft";
    entry.dirty = false;
    if (publish) {
      await syncPublishedCatalog();
    }
  }

  async function toggleSetActive(id) {
    const entry = entries.get(id);
    if (!entry || entry.invalid || !(entry.draft || entry.published)) return;
    if (entry.dirty) {
      setPanelStatus("Save or discard the unsaved changes to this card before changing its status.", "error");
      return;
    }
    const base = entry.baseline || entry.draft || entry.published;
    const nextActive = !setIsActive(base);
    let content;
    try {
      content = validateQuestionPair({
        truth: { ...base.truth, active: nextActive },
        dare: { ...base.dare, active: nextActive },
        setNumber: base.setNumber,
        order: base.order,
      });
    } catch (error) {
      setPanelStatus(error.message, "error");
      return;
    }
    const publish = Boolean(entry.published);
    try {
      await persistEntry(entry, content, { publish });
      renderEditor();
      setPanelStatus(`${setLabel(content.setNumber)} ${nextActive ? "activated" : "deactivated"}.`);
    } catch (error) {
      setPanelStatus(questionErrorMessage(error), "error");
    }
  }

  async function loadQuestions() {
    const currentSequence = ++sequence;
    loaded = false;
    retryButton.hidden = true;
    setPanelStatus("Loading game cards...");
    renderEditor();
    try {
      const reads = [getDocs(collection(db, "publishedQuestions"))];
      if (isManager) reads.push(getDocs(collection(db, "questionDrafts")));
      const [publishedSnapshot, draftSnapshot] = await Promise.all(reads);
      if (currentSequence !== sequence) return;
      const previousEntries = new Map(entries);
      entries.clear();
      let invalidCount = 0;
      for (const snapshot of publishedSnapshot.docs) {
        const published = normalizeQuestionRecord(snapshot.id, snapshot.data(), { published: true });
        if (!published) {
          const invalidEntry = entries.get(snapshot.id) || { id: snapshot.id, draft: null, published: null };
          invalidEntry.invalid = true;
          invalidEntry.legacy = { ...(invalidEntry.legacy || {}), published: snapshot.data() };
          entries.set(snapshot.id, invalidEntry);
          invalidCount += 1;
          continue;
        }
        const previous = previousEntries.get(snapshot.id);
        const baseline = questionSetContent(published);
        const content = previous?.dirty ? previous.content : baseline;
        entries.set(snapshot.id, {
          id: snapshot.id,
          published,
          draft: null,
          content,
          baseline,
          source: "published",
          dirty: previous?.dirty ? !sameQuestionSetContent(content, baseline) : false,
        });
      }
      if (draftSnapshot) {
        for (const snapshot of draftSnapshot.docs) {
          const draft = normalizeQuestionRecord(snapshot.id, snapshot.data(), { published: false });
          const entry = entries.get(snapshot.id) || { id: snapshot.id, published: null, draft: null };
          if (!draft) {
            entry.invalid = true;
            entry.legacy = { ...(entry.legacy || {}), draft: snapshot.data() };
            entries.set(snapshot.id, entry);
            invalidCount += 1;
            continue;
          }
          const previous = previousEntries.get(snapshot.id);
          const baseline = questionSetContent(draft);
          const content = previous?.dirty ? previous.content : baseline;
          entry.draft = draft;
          entry.content = content;
          entry.baseline = baseline;
          entry.source = "draft";
          entry.dirty = previous?.dirty ? !sameQuestionSetContent(content, baseline) : false;
          entries.set(snapshot.id, entry);
        }
      }
      if (selectedId && !entries.has(selectedId)) selectedId = null;
      if (!selectedId) {
        const first = sortQuestionSets([...entries.values()].filter((entry) => !entry.invalid))[0];
        selectedId = first?.id || entries.keys().next().value || null;
      }
      loaded = true;
      renderEditor();
      if (invalidCount) {
        setPanelStatus(`${invalidCount} game set${invalidCount === 1 ? "" : "s"} failed validation and are read-only.`, "error");
      } else {
        setPanelStatus("Game cards loaded.");
      }
      if (isManager) {
        try {
          await syncPublishedCatalog();
        } catch (error) {
          setTrialStatus(error instanceof Error ? error.message : "The playable card catalog could not be synchronized.", "error");
          setPanelStatus("Game cards loaded, but the customer game catalog could not be synchronized.", "error");
        }
      }
    } catch (error) {
      if (currentSequence !== sequence) return;
      console.warn("Could not load JUDO game cards.");
      setPanelStatus(questionErrorMessage(error), "error");
      loaded = false;
      renderEditor();
      empty.textContent = "Game cards could not be loaded.";
      empty.hidden = false;
      retryButton.hidden = false;
    }
  }

  list.addEventListener("click", (event) => {
    const reportButton = event.target.closest("[data-card-report-filter]");
    if (reportButton) {
      setGameTab("reports", { refreshReports: false });
      void cardReportManager.openForCard(reportButton.dataset.cardReportFilter, Number(reportButton.dataset.cardNumber));
      return;
    }
    const toggle = event.target.closest("[data-question-toggle]");
    if (toggle) {
      void toggleSetActive(toggle.dataset.questionToggle);
      return;
    }
    const button = event.target.closest("[data-question-edit], [data-question-select]");
    if (!button) return;
    selectedId = button.dataset.questionEdit || button.dataset.questionSelect;
    renderEditor();
    setDrawerOpen(true, { focusEditor: Boolean(button.dataset.questionEdit) });
  });

  drawer.querySelectorAll("[data-question-close]").forEach((button) => {
    button.addEventListener("click", () => setDrawerOpen(false, { restoreFocus: true }));
  });
  if (cancelButton) {
    cancelButton.addEventListener("click", () => setDrawerOpen(false, { restoreFocus: true }));
  }
  drawer.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && drawerOpen) {
      event.preventDefault();
      setDrawerOpen(false, { restoreFocus: true });
      return;
    }
    if (event.key === "Tab" && drawerOpen) {
      const focusable = [...drawer.querySelectorAll(
        "button:not(:disabled):not([tabindex='-1']), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])",
      )].filter((element) => !element.hidden);
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  for (const selector of formSelectors) {
    drawer.querySelector(selector)?.addEventListener("input", updateWorkingContent);
    drawer.querySelector(selector)?.addEventListener("change", updateWorkingContent);
  }
  searchInput.addEventListener("input", renderList);
  statusFilter.addEventListener("change", renderList);
  retryButton.addEventListener("click", () => void loadQuestions());
  libraryTab.addEventListener("click", () => setGameTab("library"));
  trialTab?.addEventListener("click", () => setGameTab("trial"));
  reportsTab?.addEventListener("click", () => setGameTab("reports"));
  penaltyCardsTab?.addEventListener("click", () => setGameTab("penalty-cards"));
  trialImportButton?.addEventListener("click", () => importButton?.click());
  trialSearchInput?.addEventListener("input", renderTrialCards);
  trialFilter?.addEventListener("change", renderTrialCards);
  trialLibraryList?.addEventListener("change", (event) => {
    const checkbox = event.target.closest("[data-trial-select-id]");
    if (!checkbox || !trialDraft) return;
    const id = checkbox.dataset.trialSelectId;
    if (checkbox.checked) {
      if (trialDraft.selectedCardIds.length >= trialDraft.cardLimit) {
        checkbox.checked = false;
        setTrialStatus(`Remove a selected card or increase the limit above ${trialDraft.cardLimit}.`, "error");
        return;
      }
      if (!trialDraft.selectedCardIds.includes(id)) {
        trialDraft.selectedCardIds.push(id);
      }
    } else {
      trialDraft.selectedCardIds = trialDraft.selectedCardIds.filter((selectedId) => selectedId !== id);
    }
    trialPreviewId = null;
    renderTrialCards();
  });
  trialSelectedList?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-trial-action]");
    if (!button || !trialDraft) return;
    const { trialAction: action, trialCardId: id } = button.dataset;
    const index = trialDraft.selectedCardIds.indexOf(id);
    if (index < 0) return;
    if (action === "remove") {
      trialDraft.selectedCardIds.splice(index, 1);
      if (trialPreviewId === id) trialPreviewId = null;
    } else if (action === "up" && index > 0) {
      [trialDraft.selectedCardIds[index - 1], trialDraft.selectedCardIds[index]] = [
        trialDraft.selectedCardIds[index],
        trialDraft.selectedCardIds[index - 1],
      ];
    } else if (action === "down" && index < trialDraft.selectedCardIds.length - 1) {
      [trialDraft.selectedCardIds[index + 1], trialDraft.selectedCardIds[index]] = [
        trialDraft.selectedCardIds[index],
        trialDraft.selectedCardIds[index + 1],
      ];
    } else if (action === "preview") {
      trialPreviewId = id;
    }
    renderTrialCards();
  });
  trialPreview?.addEventListener("click", (event) => {
    if (!event.target.closest("[data-trial-preview-close]")) return;
    trialPreviewId = null;
    trialPreview.replaceChildren();
    trialPreview.hidden = true;
  });
  trialEnabledInput?.addEventListener("change", () => {
    if (trialDraft) trialDraft.enabled = trialEnabledInput.checked;
  });
  trialNameInput?.addEventListener("input", () => {
    if (trialDraft) trialDraft.name = trialNameInput.value;
  });
  trialDescriptionInput?.addEventListener("input", () => {
    if (trialDraft) trialDraft.description = trialDescriptionInput.value;
  });
  trialFeaturesInput?.addEventListener("input", () => {
    if (trialDraft) {
      trialDraft.features = trialFeaturesInput.value
        .split(/\r?\n/)
        .map((feature) => feature.trim())
        .filter(Boolean);
    }
  });
  trialLimitInput?.addEventListener("change", () => {
    if (!trialDraft) return;
    const nextLimit = Number(trialLimitInput.value);
    if (!Number.isSafeInteger(nextLimit) || nextLimit < 1 || nextLimit > 1_000) {
      trialLimitInput.value = String(trialDraft.cardLimit);
      setTrialStatus("Set a card limit between 1 and 1,000.", "error");
      return;
    }
    if (nextLimit < trialDraft.selectedCardIds.length) {
      trialLimitInput.value = String(trialDraft.cardLimit);
      setTrialStatus(
        `Remove ${trialDraft.selectedCardIds.length - nextLimit} selected card(s) before reducing the limit to ${nextLimit}.`,
        "error",
      );
      return;
    }
    trialDraft.cardLimit = nextLimit;
    renderTrialCards();
  });
  trialLimitDown?.addEventListener("click", () => {
    if (!trialDraft || trialDraft.cardLimit <= 1) return;
    trialLimitInput.value = String(trialDraft.cardLimit - 1);
    trialLimitInput.dispatchEvent(new Event("change", { bubbles: true }));
  });
  trialLimitUp?.addEventListener("click", () => {
    if (!trialDraft || trialDraft.cardLimit >= 1_000) return;
    trialLimitInput.value = String(trialDraft.cardLimit + 1);
    trialLimitInput.dispatchEvent(new Event("change", { bubbles: true }));
  });
  trialPreviewButton?.addEventListener("click", () => {
    if (!trialDraft || trialDraft.selectedCardIds.length === 0) {
      setTrialStatus("Select at least one card to preview the trial game.", "error");
      return;
    }
    const cardsById = new Map(trialState.cards.map((card) => [card.id, card]));
    const heading = document.createElement("h3");
    heading.textContent = `Trial game preview — ${trialDraft.selectedCardIds.length} cards`;
    const list = document.createElement("ol");
    list.className = "trial-game-card-preview-list";
    for (const id of trialDraft.selectedCardIds) {
      const card = cardsById.get(id);
      const item = document.createElement("li");
      if (card) {
        item.append(buildSetLine("truth", card.truth), buildSetLine("dare", card.dare));
      } else {
        item.textContent = `Unavailable card: ${id}`;
      }
      list.append(item);
    }
    renderTrialPreview(heading, list);
    trialPreviewId = null;
  });
  trialSaveButton?.addEventListener("click", () => void saveTrialDraft());
  trialPublishButton?.addEventListener("click", async () => {
    if (!window.confirm("Publish these trial cards for new free-trial games? Existing paid games are not changed.")) return;
    if (!await saveTrialDraft()) return;
    trialPublishButton.disabled = true;
    setTrialStatus("Publishing trial cards...");
    try {
      const result = await requestTrialCards("/v1/admin/trial-game-cards/publish", "POST");
      await loadTrialCards();
      const count = result.published?.selectedCardIds?.length ?? 0;
      setTrialStatus(
        result.published?.enabled
          ? `${count} trial card(s) published and available to new free-trial games.`
          : "Free trial disabled and the settings published.",
        "success",
      );
    } catch (error) {
      setTrialStatus(error instanceof Error ? error.message : "Could not publish trial cards.", "error");
    } finally {
      trialPublishButton.disabled = false;
    }
  });

  if (isManager) {
    addButton.addEventListener("click", () => {
      const id = makeRecordId();
      const content = {
        truth: { text: "", category: "", active: true },
        dare: { text: "", category: "", active: true },
        setNumber: nextSetNumber(),
        order: nextOrder(),
      };
      entries.set(id, {
        id,
        content,
        baseline: null,
        source: "new",
        dirty: false,
        draft: null,
        published: null,
      });
      selectedId = id;
      renderEditor();
      setDrawerOpen(true, { focusEditor: true });
    });

    importButton.addEventListener("click", async () => {
      importButton.disabled = true;
      setPanelStatus("Loading built-in game cards...");
      let sets;
      try {
        const response = await requestTrialCards("/v1/admin/built-in-game-cards");
        sets = buildExistingQuestionSets(response.cards);
        if (!sets.length) {
          setPanelStatus("No built-in game cards were available to import.", "error");
          importButton.disabled = false;
          return;
        }
      } catch (error) {
        setPanelStatus(error instanceof Error ? error.message : "Built-in game cards could not be loaded.", "error");
        importButton.disabled = false;
        return;
      }
      if (!window.confirm(`Import ${sets.length} built-in Truth & Dare cards? Existing cards with the same imported ID will be overwritten.`)) {
        importButton.disabled = false;
        return;
      }
      setPanelStatus("Importing built-in game cards...");
      try {
        const batch = writeBatch(db);
        for (const set of sets) {
          const existing = entries.get(set.id);
          const version = Math.max(
            (existing?.published?.version || 0) + 1,
            (existing?.draft?.version || 0) + 1,
            1,
          );
          const content = questionSetContent(set);
          batch.set(doc(db, `questionDrafts/${set.id}`), {
            ...content,
            version,
            updatedAt: serverTimestamp(),
            updatedBy: user.uid,
          });
          batch.set(doc(db, `publishedQuestions/${set.id}`), {
            ...content,
            version,
            publishedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
            updatedBy: user.uid,
          });
        }
        await batch.commit();
        await loadQuestions();
        await loadTrialCards();
        setPanelStatus(`Imported ${sets.length} built-in game cards.`);
      } catch (error) {
        setPanelStatus(questionErrorMessage(error), "error");
      } finally {
        importButton.disabled = false;
        renderEditor();
      }
    });

    migrateButton?.addEventListener("click", async () => {
      const { sets, unpaired } = planLegacyQuestionMigration(legacyRecords());
      if (!sets.length) {
        setPanelStatus("No legacy per-question records were found to migrate.", "error");
        return;
      }
      const unpairedNote = unpaired.length
        ? ` ${unpaired.length} legacy question${unpaired.length === 1 ? "" : "s"} could not be paired and will be left untouched.`
        : "";
      if (!window.confirm(`Migrate ${sets.length} legacy Truth & Dare pair${sets.length === 1 ? "" : "s"} into sets? The legacy draft and published records are replaced by the migrated sets.${unpairedNote}`)) {
        return;
      }
      migrateButton.disabled = true;
      setPanelStatus("Migrating legacy question records...");
      try {
        const batch = writeBatch(db);
        for (const set of sets) {
          const content = questionSetContent(set);
          const existing = entries.get(set.id);
          const version = Math.max(
            (existing?.published?.version || 0) + 1,
            (existing?.draft?.version || 0) + 1,
            1,
          );
          batch.set(doc(db, `questionDrafts/${set.id}`), {
            ...content,
            version,
            updatedAt: serverTimestamp(),
            updatedBy: user.uid,
          });
          if (set.published) {
            batch.set(doc(db, `publishedQuestions/${set.id}`), {
              ...content,
              version,
              publishedAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
              updatedBy: user.uid,
            });
          }
        }
        const consumedIds = new Set(sets.flatMap((set) => [set.sourceIds.truth, set.sourceIds.dare]));
        for (const id of consumedIds) {
          batch.delete(doc(db, `questionDrafts/${id}`));
          batch.delete(doc(db, `publishedQuestions/${id}`));
        }
        await batch.commit();
        await loadQuestions();
        setPanelStatus(`Migrated ${sets.length} legacy pair${sets.length === 1 ? "" : "s"} into game sets.${unpairedNote}`);
      } catch (error) {
        setPanelStatus(questionErrorMessage(error), "error");
      } finally {
        renderEditor();
      }
    });

    saveButton.addEventListener("click", async () => {
      const entry = entries.get(selectedId);
      let content;
      try {
        if (!entry) throw new Error("Select or add a set first.");
        content = validateQuestionPair(readForm(drawer));
      } catch (error) {
        setPanelStatus(error.message, "error");
        return;
      }
      saveButton.disabled = true;
      publishButton.disabled = true;
      try {
        await persistEntry(entry, content, { publish: false });
        renderEditor();
        setPanelStatus("Game set saved successfully.");
        setDrawerOpen(false, { restoreFocus: true });
      } catch (error) {
        setPanelStatus(questionErrorMessage(error), "error");
      } finally {
        renderEditor();
      }
    });

    publishButton.addEventListener("click", async () => {
      const entry = entries.get(selectedId);
      let content;
      try {
        if (!entry) throw new Error("Select or add a set first.");
        content = validateQuestionPair(readForm(drawer));
      } catch (error) {
        setPanelStatus(error.message, "error");
        return;
      }
      const offerTrialSelection = !entry.published && setIsActive(content);
      saveButton.disabled = true;
      publishButton.disabled = true;
      try {
        await persistEntry(entry, content, { publish: true });
        renderEditor();
        setPanelStatus("Game set published successfully.");
        if (offerTrialSelection && trialDraft && !trialDraft.selectedCardIds.includes(entry.id)
          && window.confirm("Add this newly published card to the Free Trial selection? It will be saved as a draft; publish Trial Cards to make it available to new trial games.")) {
          if (trialDraft.selectedCardIds.length >= trialDraft.cardLimit) {
            setTrialStatus(
              `The card was published, but the Free Trial selection is full (${trialDraft.cardLimit} cards). Increase the limit or remove a card before adding it.`,
              "error",
            );
          } else {
            trialDraft.selectedCardIds.push(entry.id);
            if (await saveTrialDraft()) {
              setTrialStatus("Card added to the Free Trial draft. Publish Trial Cards to make it live.", "success");
            }
          }
        }
        setDrawerOpen(false, { restoreFocus: true });
      } catch (error) {
        setPanelStatus(questionErrorMessage(error), "error");
      } finally {
        renderEditor();
      }
    });

    async function moveSet(direction) {
      const ordered = sortQuestionSets([...entries.values()].filter((entry) => entry.content && !entry.invalid));
      const index = ordered.findIndex((entry) => entry.id === selectedId);
      const swapIndex = direction === "up" ? index - 1 : index + 1;
      if (index < 0 || swapIndex < 0 || swapIndex >= ordered.length) return;
      const reordered = [...ordered];
      [reordered[index], reordered[swapIndex]] = [reordered[swapIndex], reordered[index]];
      const changed = [];
      const batch = writeBatch(db);
      reordered.forEach((entry, position) => {
        if (entry.content.order === position) return;
        const content = { ...entry.content, order: position };
        const version = Math.max((entry.published?.version || 0) + 1, (entry.draft?.version || 0) + 1, 1);
        batch.set(doc(db, `questionDrafts/${entry.id}`), {
          ...content, version, updatedAt: serverTimestamp(), updatedBy: user.uid,
        });
        if (entry.published) {
          batch.set(doc(db, `publishedQuestions/${entry.id}`), {
            ...content,
            version,
            publishedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
            updatedBy: user.uid,
          });
        }
        changed.push({ entry, content, version });
      });
      if (!changed.length) return;
      try {
        await batch.commit();
        const now = new Date();
        for (const { entry, content, version } of changed) {
          entry.draft = { ...content, version, updatedAt: now, updatedBy: user.uid };
          if (entry.published) {
            entry.published = { ...content, version, publishedAt: now, updatedAt: now, updatedBy: user.uid };
          }
          entry.content = content;
          entry.baseline = content;
          entry.dirty = false;
        }
        try {
          await syncPublishedCatalog();
        } catch (error) {
          setPanelStatus(`Card order was saved, but the playable card catalog could not be updated. ${error instanceof Error ? error.message : ""}`.trim(), "error");
          return;
        }
        renderEditor();
        setPanelStatus("Question set order updated.");
      } catch (error) {
        setPanelStatus(questionErrorMessage(error), "error");
      }
    }

    upButton.addEventListener("click", () => void moveSet("up"));
    downButton.addEventListener("click", () => void moveSet("down"));

    deleteButton.addEventListener("click", async () => {
      const entry = entries.get(selectedId);
      if (!entry || !(entry.draft || entry.published)) {
        setPanelStatus("There is no saved card to delete.", "error");
        return;
      }
      if (entry.published && publishedRecordCount() <= 1) {
        setPanelStatus("The final published card cannot be deleted. Deactivating it will prevent new online games until another card is active.", "error");
        return;
      }
      if (!window.confirm("Delete this Truth & Dare card? Both questions will be removed from the playable deck. This cannot be undone.")) {
        return;
      }
      deleteButton.disabled = true;
      try {
        const batch = writeBatch(db);
        if (entry.draft) batch.delete(doc(db, `questionDrafts/${entry.id}`));
        if (entry.published) batch.delete(doc(db, `publishedQuestions/${entry.id}`));
        await batch.commit();
        entries.delete(entry.id);
        await syncPublishedCatalog();
        selectedId = null;
        const first = sortQuestionSets([...entries.values()].filter((candidate) => !candidate.invalid))[0];
        selectedId = first?.id || entries.keys().next().value || null;
        renderEditor();
        setPanelStatus("Game card deleted and the playable card catalog updated.");
        setDrawerOpen(false, { restoreFocus: false });
      } catch (error) {
        setPanelStatus(questionErrorMessage(error), "error");
      } finally {
        renderEditor();
      }
    });
  }

  renderEditor();
  void loadQuestions();
  setStatus("");
}
