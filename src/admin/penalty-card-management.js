import {
  collection,
  doc,
  getDocs,
  serverTimestamp,
  setDoc,
  writeBatch,
} from "firebase/firestore";
import { db } from "../components/firestore.js";
import {
  renderPenaltyCardArtwork,
  validatePenaltyCardDraft,
} from "../components/penalty-card-content.js";

function isTimestamp(value) {
  return value && typeof value.toDate === "function" && Number.isFinite(value.toDate().getTime());
}

function cardFromSnapshot(snapshot, published) {
  const data = snapshot.data();
  if (!data
    || !/^[A-Za-z0-9_-]{1,128}$/.test(snapshot.id)
    || !Number.isInteger(data.cardNumber)
    || data.cardNumber < 1
    || data.cardNumber > 100000
    || !Array.isArray(data.challenges)
    || data.challenges.length !== 3
    || !data.challenges.every((challenge) => (
      typeof challenge === "string" && challenge.trim().length > 0 && challenge.length <= 240
    ))
    || (data.challengeFontScale !== undefined
      && (!Number.isInteger(data.challengeFontScale)
        || data.challengeFontScale < 100
        || data.challengeFontScale > 160))
    || typeof data.active !== "boolean"
    || !Number.isInteger(data.version)
    || data.version < 1
    || !isTimestamp(data.updatedAt)
    || typeof data.updatedBy !== "string"
    || !data.updatedBy
    || (published && !isTimestamp(data.publishedAt))) {
    throw new Error(`Penalty Card ${snapshot.id} has invalid ${published ? "published" : "draft"} data.`);
  }
  return {
    id: snapshot.id,
    cardNumber: data.cardNumber,
    challenges: [...data.challenges],
    challengeFontScale: data.challengeFontScale ?? 100,
    active: data.active,
    version: data.version,
  };
}

function newCardId() {
  const id = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  return `penalty-card-${id}`;
}

function errorMessage(error) {
  if (error?.code === "permission-denied") {
    return "You do not have permission to access these cards.";
  }
  if (error?.code === "unavailable" || error?.code === "deadline-exceeded") {
    return "Firestore is unavailable. Check your connection and try again.";
  }
  return error instanceof Error ? error.message : "Could not load Penalty Cards.";
}

export function initializePenaltyCardManagement(root, { user, role }) {
  const isManager = role === "owner" || role === "admin";
  root.innerHTML = `
    <div class="dashboard-content penalty-card-management">
      <header class="dashboard-heading">
        <div>
          <p class="dashboard-eyebrow">PUBLIC GAME CONTENT</p>
          <h1>Penalty Cards</h1>
          <p class="dashboard-subtitle">Manage cards and their three separate challenges. Drafts are private; only published active cards are used in games.</p>
        </div>
        <div class="social-header-actions">
          <button type="button" class="policy-secondary-button" data-penalty-refresh>Refresh</button>
          ${isManager ? '<button type="button" class="dashboard-refresh" data-penalty-add>Add card</button>' : ""}
        </div>
      </header>
      <p class="commerce-status" data-penalty-message role="status" aria-live="polite">Loading Penalty Cards…</p>
      <div class="question-toolbar penalty-card-toolbar">
        <label>Search cards<input type="search" data-penalty-search placeholder="Search card number or challenge" autocomplete="off"></label>
        <label>Status<select data-penalty-filter><option value="all">All cards</option><option value="active">Active</option><option value="inactive">Inactive</option><option value="draft">Draft changes</option></select></label>
      </div>
      <p class="commerce-state" data-penalty-status role="status" aria-live="polite"></p>
      <button type="button" class="policy-secondary-button" data-penalty-retry hidden>Retry loading cards</button>
      <section class="dashboard-card penalty-card-list-card" aria-labelledby="penalty-card-list-title">
        <div class="dashboard-card-heading">
          <div><p class="dashboard-eyebrow">CARD LIBRARY</p><h2 id="penalty-card-list-title">All Penalty Cards</h2></div>
          <span class="question-set-count" data-penalty-count></span>
        </div>
        <p class="dashboard-empty" data-penalty-empty hidden></p>
        <div class="dashboard-table-wrap">
          <table class="dashboard-table">
            <thead><tr><th>Card</th><th>Challenges</th><th>Status</th><th>Action</th></tr></thead>
            <tbody data-penalty-list></tbody>
          </table>
        </div>
      </section>
      <dialog class="customer-profile-dialog" data-penalty-dialog>
        <form class="customer-profile-panel penalty-card-editor plan-editor-panel" data-penalty-form>
          <header class="plan-editor-header">
            <div><p class="dashboard-eyebrow">CARD EDITOR</p><h2 data-penalty-editor-title>New Penalty Card</h2></div>
            <button class="policy-dialog-close" type="button" data-penalty-close aria-label="Close card editor">×</button>
          </header>
          <div class="plan-editor-body">
            <div class="penalty-card-editor-fields">
              <label>Card number<input type="number" name="cardNumber" min="1" max="100000" step="1" required></label>
              <label class="penalty-card-challenge">Challenge 1<textarea name="challenge1" rows="3" maxlength="240" required></textarea></label>
              <label class="penalty-card-challenge">Challenge 2<textarea name="challenge2" rows="3" maxlength="240" required></textarea></label>
              <label class="penalty-card-challenge">Challenge 3<textarea name="challenge3" rows="3" maxlength="240" required></textarea></label>
              <label class="penalty-card-font-scale">
                Challenge text size <output data-penalty-font-scale-output>100%</output>
                <input type="range" name="challengeFontScale" min="100" max="160" step="10" value="100" aria-label="Penalty Card challenge text size">
                <small>Increase the size of all three challenges on the card.</small>
              </label>
              <label>Status<select name="active"><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
            </div>
            <section class="penalty-card-preview-section" aria-labelledby="penalty-card-preview-title">
              <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">CARD PREVIEW</p><h3 id="penalty-card-preview-title">Artwork and content</h3></div></div>
              <div class="penalty-card-preview" data-penalty-preview></div>
            </section>
          </div>
          <footer class="plan-editor-actions">
            <p class="payments-status" data-penalty-editor-status role="status" aria-live="polite"></p>
            <button class="policy-secondary-button" type="button" data-penalty-cancel>Cancel</button>
            <button class="policy-secondary-button" type="button" data-penalty-save-draft>Save draft</button>
            <button class="dashboard-refresh" type="button" data-penalty-publish>Publish</button>
          </footer>
        </form>
      </dialog>
    </div>
  `;

  const message = root.querySelector("[data-penalty-message]");
  const status = root.querySelector("[data-penalty-status]");
  const list = root.querySelector("[data-penalty-list]");
  const count = root.querySelector("[data-penalty-count]");
  const empty = root.querySelector("[data-penalty-empty]");
  const search = root.querySelector("[data-penalty-search]");
  const filter = root.querySelector("[data-penalty-filter]");
  const retry = root.querySelector("[data-penalty-retry]");
  const dialog = root.querySelector("[data-penalty-dialog]");
  const form = root.querySelector("[data-penalty-form]");
  const preview = root.querySelector("[data-penalty-preview]");
  const editorStatus = root.querySelector("[data-penalty-editor-status]");
  const publishedById = new Map();
  const draftsById = new Map();
  let cards = [];
  let selectedId = null;
  let ready = false;
  let saving = false;

  function setStatus(target, text, state = "info") {
    target.textContent = text;
    target.dataset.state = state;
  }

  function currentCardFromForm() {
    return {
      id: selectedId,
      cardNumber: Number(form.elements.cardNumber.value),
      challenges: [
        form.elements.challenge1.value,
        form.elements.challenge2.value,
        form.elements.challenge3.value,
      ],
      challengeFontScale: Number(form.elements.challengeFontScale.value),
      active: form.elements.active.value === "active",
    };
  }

  function updatePreview() {
    root.querySelector("[data-penalty-font-scale-output]").value =
      `${form.elements.challengeFontScale.value}%`;
    renderPenaltyCardArtwork(preview, currentCardFromForm(), "penalty-card-artwork");
  }

  function renderList() {
    const queryText = search.value.trim().toLocaleLowerCase("en");
    const statusFilter = filter.value;
    const visible = cards.filter((card) => {
      const hasDraft = draftsById.has(card.id);
      if (statusFilter === "active" && (!card.active || hasDraft)) return false;
      if (statusFilter === "inactive" && (card.active || hasDraft)) return false;
      if (statusFilter === "draft" && !hasDraft) return false;
      const content = draftsById.get(card.id) || card;
      const searchable = [
        content.cardNumber,
        ...content.challenges,
      ].join(" ").toLocaleLowerCase("en");
      return searchable.includes(queryText);
    });

    list.replaceChildren();
    count.textContent = `${visible.length} / ${cards.length}`;
    empty.hidden = visible.length > 0;
    empty.textContent = cards.length === 0
      ? (isManager ? "No Penalty Cards yet. Add a card to start the library." : "No published Penalty Cards are available.")
      : "No cards match this search or filter.";

    for (const card of visible) {
      const displayCard = draftsById.get(card.id) || card;
      const row = document.createElement("tr");
      const identity = document.createElement("td");
      identity.textContent = `#${String(displayCard.cardNumber).padStart(2, "0")}`;
      const challenges = document.createElement("td");
      challenges.textContent = displayCard.challenges.map((challenge, index) => `${index + 1}. ${challenge}`).join(" · ");
      const state = document.createElement("td");
      state.textContent = draftsById.has(card.id)
        ? `Draft${card.published ? ` · Published ${card.active ? "active" : "inactive"}` : ""}`
        : card.active ? "Active" : "Inactive";
      const actionCell = document.createElement("td");
      if (isManager) {
        const edit = document.createElement("button");
        edit.type = "button";
        edit.className = "policy-secondary-button";
        edit.textContent = "Edit";
        edit.disabled = !ready || saving;
        edit.addEventListener("click", () => openEditor(card.id));
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "policy-secondary-button";
        remove.textContent = "Delete";
        remove.disabled = !ready || saving;
        remove.addEventListener("click", () => void deleteCard(card.id));
        const actions = document.createElement("div");
        actions.className = "penalty-card-row-actions";
        actions.append(edit, remove);
        actionCell.append(actions);
      } else {
        actionCell.textContent = "Read only";
      }
      row.append(identity, challenges, state, actionCell);
      list.append(row);
    }
  }

  function nextCardNumber() {
    return cards.reduce((highest, card) => Math.max(highest, card.cardNumber), 0) + 1;
  }

  function openEditor(id = null) {
    if (!isManager || !ready || saving) return;
    selectedId = id || newCardId();
    const card = id ? draftsById.get(id) || publishedById.get(id) : null;
    root.querySelector("[data-penalty-editor-title]").textContent = card ? "Edit Penalty Card" : "New Penalty Card";
    form.elements.cardNumber.value = String(card?.cardNumber || nextCardNumber());
    form.elements.challenge1.value = card?.challenges[0] || "";
    form.elements.challenge2.value = card?.challenges[1] || "";
    form.elements.challenge3.value = card?.challenges[2] || "";
    form.elements.challengeFontScale.value = String(card?.challengeFontScale ?? 100);
    form.elements.active.value = card?.active === false ? "inactive" : "active";
    form.elements.cardNumber.disabled = false;
    form.elements.challenge1.disabled = false;
    form.elements.challenge2.disabled = false;
    form.elements.challenge3.disabled = false;
    form.elements.active.disabled = false;
    root.querySelector("[data-penalty-save-draft]").disabled = false;
    root.querySelector("[data-penalty-publish]").disabled = false;
    editorStatus.textContent = draftsById.has(selectedId)
      ? "Editing the saved draft. Publishing updates what players see."
      : "Enter three challenges, then save a draft or publish this card.";
    editorStatus.dataset.state = "info";
    updatePreview();
    dialog.showModal();
  }

  async function load() {
    ready = false;
    retry.hidden = true;
    message.textContent = "Loading Penalty Cards…";
    status.textContent = "";
    renderList();
    try {
      const publishedSnapshot = await getDocs(collection(db, "publishedPenaltyCards"));
      publishedById.clear();
      publishedSnapshot.docs.forEach((snapshot) => {
        publishedById.set(snapshot.id, cardFromSnapshot(snapshot, true));
      });
      draftsById.clear();
      if (isManager) {
        const draftSnapshot = await getDocs(collection(db, "penaltyCardDrafts"));
        draftSnapshot.docs.forEach((snapshot) => {
          draftsById.set(snapshot.id, cardFromSnapshot(snapshot, false));
        });
      }

      const ids = new Set([...publishedById.keys(), ...draftsById.keys()]);
      cards = [...ids]
        .map((id) => {
          const published = publishedById.get(id);
          const draft = draftsById.get(id);
          return {
            ...(draft || published),
            published: Boolean(published),
            publishedActive: published?.active,
          };
        })
        .sort((first, second) => first.cardNumber - second.cardNumber || first.id.localeCompare(second.id));
      ready = true;
      message.textContent = `${cards.length} Penalty Card${cards.length === 1 ? "" : "s"} loaded.`;
      message.dataset.state = "success";
      setStatus(status, isManager
        ? "Drafts are private. Publish a card to make it available in the game."
        : "Showing published cards. Only owner or admin accounts can edit them.");
      renderList();
    } catch (error) {
      console.error("Could not load Penalty Cards.", error);
      publishedById.clear();
      draftsById.clear();
      cards = [];
      message.textContent = errorMessage(error);
      message.dataset.state = "error";
      retry.hidden = false;
      renderList();
    }
  }

  async function save(publish) {
    if (!isManager || !user?.uid || !ready || saving || !selectedId) {
      setStatus(editorStatus, "Only owner or admin accounts can manage Penalty Cards.", "error");
      return;
    }
    const card = currentCardFromForm();
    const validationError = validatePenaltyCardDraft(card, cards, selectedId);
    if (validationError) {
      setStatus(editorStatus, validationError, "error");
      return;
    }

    saving = true;
    root.querySelector("[data-penalty-save-draft]").disabled = true;
    root.querySelector("[data-penalty-publish]").disabled = true;
    renderList();
    setStatus(editorStatus, publish ? "Publishing Penalty Card…" : "Saving Penalty Card draft…");
    const version = Math.max(
      publishedById.get(selectedId)?.version || 0,
      draftsById.get(selectedId)?.version || 0,
    ) + 1;
    const data = {
      cardNumber: card.cardNumber,
      challenges: card.challenges.map((challenge) => challenge.trim()),
      challengeFontScale: card.challengeFontScale,
      active: card.active,
      version,
      updatedAt: serverTimestamp(),
      updatedBy: user.uid,
    };
    try {
      if (publish) {
        const batch = writeBatch(db);
        batch.set(doc(db, `penaltyCardDrafts/${selectedId}`), data);
        batch.set(doc(db, `publishedPenaltyCards/${selectedId}`), {
          ...data,
          publishedAt: serverTimestamp(),
        });
        await batch.commit();
        setStatus(editorStatus, "Penalty Card published and ready for active games.", "success");
      } else {
        await setDoc(doc(db, `penaltyCardDrafts/${selectedId}`), data);
        setStatus(editorStatus, "Draft saved. Players still see the published version.", "success");
      }
      await load();
      dialog.close();
    } catch (error) {
      console.error(`Could not ${publish ? "publish" : "save"} Penalty Card.`, error);
      setStatus(editorStatus, errorMessage(error), "error");
    } finally {
      saving = false;
      root.querySelector("[data-penalty-save-draft]").disabled = false;
      root.querySelector("[data-penalty-publish]").disabled = false;
      renderList();
    }
  }

  async function deleteCard(id) {
    const card = draftsById.get(id) || publishedById.get(id);
    if (!card || !window.confirm(`Delete Penalty Card #${card.cardNumber}? This removes its draft and published content.`)) {
      return;
    }
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, `penaltyCardDrafts/${id}`));
      batch.delete(doc(db, `publishedPenaltyCards/${id}`));
      await batch.commit();
      setStatus(status, `Penalty Card #${card.cardNumber} deleted.`, "success");
      await load();
    } catch (error) {
      console.error("Could not delete the Penalty Card.", error);
      setStatus(status, errorMessage(error), "error");
    }
  }

  root.querySelector("[data-penalty-add]")?.addEventListener("click", () => openEditor());
  root.querySelector("[data-penalty-refresh]").addEventListener("click", () => void load());
  root.querySelector("[data-penalty-close]").addEventListener("click", () => dialog.close());
  root.querySelector("[data-penalty-cancel]").addEventListener("click", () => dialog.close());
  root.querySelector("[data-penalty-save-draft]").addEventListener("click", () => void save(false));
  root.querySelector("[data-penalty-publish]").addEventListener("click", () => void save(true));
  form.elements.challengeFontScale.addEventListener("input", updatePreview);
  retry.addEventListener("click", () => void load());
  search.addEventListener("input", renderList);
  filter.addEventListener("change", renderList);
  form.addEventListener("input", updatePreview);
  form.addEventListener("submit", (event) => event.preventDefault());
  root.querySelector("[data-penalty-refresh]").disabled = false;
  renderPenaltyCardArtwork(preview, { cardNumber: 1, challenges: ["", "", ""] }, "penalty-card-artwork");
  void load();
}
