import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  writeBatch,
} from "firebase/firestore";
import { db } from "../components/firestore.js";
import {
  DEFAULT_HOW_TO_PLAY_CONTENT,
  normalizeHowToPlayContent,
  renderHowToPlay,
} from "../components/how-to-play.js";

const howToPlayId = "how-to-play";

function isTimestamp(value) {
  return value && typeof value.toDate === "function" && Number.isFinite(value.toDate().getTime());
}

function validatedDocument(snapshot, published) {
  if (!snapshot.exists()) {
    return null;
  }
  const data = snapshot.data();
  const content = normalizeHowToPlayContent(data.content);
  if (!content
    || !Number.isInteger(data.version)
    || data.version < 1
    || !isTimestamp(data.updatedAt)
    || typeof data.updatedBy !== "string"
    || !data.updatedBy
    || (published && !isTimestamp(data.publishedAt))) {
    throw new Error(`The ${published ? "published" : "draft"} How to Play content is invalid. No changes were made.`);
  }
  return { content, version: data.version };
}

function cloneContent(content) {
  return {
    ...content,
    steps: content.steps.map((step) => ({ ...step })),
  };
}

function newStepId() {
  return globalThis.crypto?.randomUUID?.().replaceAll("-", "")
    || `step-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function errorMessage(error) {
  if (error?.code === "permission-denied") {
    return "You do not have permission to access this content.";
  }
  if (error?.code === "unavailable" || error?.code === "deadline-exceeded") {
    return "Firestore is unavailable. Check your connection and try again.";
  }
  return error instanceof Error ? error.message : "Could not load How to Play content.";
}

export function initializeHowToPlayManagement(root, { user, role }) {
  const isManager = role === "owner" || role === "admin";
  root.innerHTML = `
    <div class="dashboard-content how-to-play-management">
      <header class="dashboard-heading">
        <div>
          <p class="dashboard-eyebrow">PUBLIC GAME CONTENT</p>
          <h1>How to Play</h1>
          <p class="dashboard-subtitle">Edit the instructions shown on the public website and in the game. Drafts stay private until you publish.</p>
        </div>
        <button type="button" class="policy-secondary-button" data-how-to-refresh>Refresh</button>
      </header>
      <p class="policy-manager-status" data-how-to-status role="status" aria-live="polite">Loading published instructions…</p>
      <button type="button" class="policy-secondary-button" data-how-to-retry hidden>Retry loading content</button>
      <div class="how-to-play-manager-grid">
        <section class="dashboard-card how-to-play-editor" aria-labelledby="how-to-editor-title">
          <div class="dashboard-card-heading">
            <div><p class="dashboard-eyebrow">CONTENT EDITOR</p><h2 id="how-to-editor-title">Instructions</h2></div>
          </div>
          <div class="how-to-play-fields">
            <label>Heading<input type="text" data-how-to-heading maxlength="160" required></label>
            <label>Introduction<textarea data-how-to-introduction rows="3" maxlength="1200" required></textarea></label>
            <div class="how-to-play-steps-editor">
              <div class="dashboard-card-heading">
                <div><p class="dashboard-eyebrow">ORDERED INSTRUCTIONS</p><h3>Steps</h3></div>
                <button type="button" class="policy-secondary-button" data-how-to-add-step>Add step</button>
              </div>
              <p class="dashboard-data-note">Use the arrows to change the order. Truth and Dare appear after these steps; Penalty Card appears only when its instructions are set.</p>
              <ol class="how-to-play-step-list" data-how-to-steps></ol>
            </div>
            <label>Truth instructions<textarea data-how-to-truth rows="3" maxlength="1200" required></textarea></label>
            <label>Dare instructions<textarea data-how-to-dare rows="3" maxlength="1200" required></textarea></label>
            <label>Penalty Card instructions (optional)<textarea data-how-to-penalty rows="5" maxlength="2000" aria-describedby="how-to-penalty-help"></textarea></label>
            <small id="how-to-penalty-help">Leave this blank to remove the Penalty Card section from the public website and game.</small>
          </div>
          <div class="how-to-play-editor-actions">
            ${isManager ? `
              <button type="button" class="policy-secondary-button" data-how-to-save-draft disabled>Save draft</button>
              <button type="button" class="dashboard-refresh" data-how-to-publish disabled>Publish</button>
            ` : ""}
          </div>
        </section>
        <section class="dashboard-card how-to-play-preview-card" aria-labelledby="how-to-preview-title">
          <div class="dashboard-card-heading">
            <div><p class="dashboard-eyebrow">LIVE CONTENT PREVIEW</p><h2 id="how-to-preview-title">How it will appear</h2></div>
          </div>
          <div class="how-to-play-preview" data-how-to-preview role="region" aria-label="How the published instructions will appear" tabindex="0"></div>
        </section>
      </div>
    </div>
  `;

  const status = root.querySelector("[data-how-to-status]");
  const retryButton = root.querySelector("[data-how-to-retry]");
  const fields = {
    heading: root.querySelector("[data-how-to-heading]"),
    introduction: root.querySelector("[data-how-to-introduction]"),
    truthInstruction: root.querySelector("[data-how-to-truth]"),
    dareInstruction: root.querySelector("[data-how-to-dare]"),
    penaltyInstruction: root.querySelector("[data-how-to-penalty]"),
  };
  const stepsContainer = root.querySelector("[data-how-to-steps]");
  const preview = root.querySelector("[data-how-to-preview]");
  const addStepButton = root.querySelector("[data-how-to-add-step]");
  const saveDraftButton = root.querySelector("[data-how-to-save-draft]");
  const publishButton = root.querySelector("[data-how-to-publish]");
  const refreshButton = root.querySelector("[data-how-to-refresh]");
  let published = null;
  let draftVersion = 0;
  let content = cloneContent(DEFAULT_HOW_TO_PLAY_CONTENT);
  let loading = false;
  let saving = false;
  let ready = false;

  function setStatus(message, state = "info") {
    status.textContent = message;
    status.dataset.state = state;
  }

  function setControlsDisabled(disabled) {
    Object.values(fields).forEach((field) => {
      field.disabled = disabled || !isManager;
    });
    addStepButton.disabled = disabled || !isManager || content.steps.length >= 12;
    if (saveDraftButton) saveDraftButton.disabled = disabled || !ready || !isManager;
    if (publishButton) publishButton.disabled = disabled || !ready || !isManager;
    refreshButton.disabled = disabled;
  }

  function readForm() {
    return {
      heading: fields.heading.value,
      introduction: fields.introduction.value,
      steps: content.steps,
      truthInstruction: fields.truthInstruction.value,
      dareInstruction: fields.dareInstruction.value,
      penaltyInstruction: fields.penaltyInstruction.value,
    };
  }

  function validateForm() {
    const candidate = normalizeHowToPlayContent(readForm());
    if (!candidate) {
      throw new Error("Enter a heading, introduction, Truth and Dare instructions, and 1 to 12 steps with a title and description. Penalty Card instructions are optional.");
    }
    return candidate;
  }

  function renderSteps() {
    stepsContainer.replaceChildren();
    content.steps.forEach((step, index) => {
      const item = document.createElement("li");
      item.className = "how-to-play-step-editor";
      const titleLabel = document.createElement("label");
      titleLabel.textContent = `Step ${index + 1} title`;
      const title = document.createElement("input");
      title.type = "text";
      title.maxLength = 120;
      title.required = true;
      title.value = step.title;
      title.disabled = !isManager || !ready || loading || saving;
      title.addEventListener("input", () => {
        step.title = title.value;
        renderPreview();
      });
      titleLabel.append(title);
      const descriptionLabel = document.createElement("label");
      descriptionLabel.textContent = "Description";
      const description = document.createElement("textarea");
      description.rows = 3;
      description.maxLength = 1200;
      description.required = true;
      description.value = step.description;
      description.disabled = !isManager || !ready || loading || saving;
      description.addEventListener("input", () => {
        step.description = description.value;
        renderPreview();
      });
      descriptionLabel.append(description);

      const actions = document.createElement("div");
      actions.className = "how-to-play-step-actions";
      const up = document.createElement("button");
      up.type = "button";
      up.className = "policy-secondary-button";
      up.textContent = "Move up";
      up.disabled = !isManager || !ready || loading || saving || index === 0;
      up.setAttribute("aria-label", `Move step ${index + 1} up`);
      up.addEventListener("click", () => moveStep(index, -1));
      const down = document.createElement("button");
      down.type = "button";
      down.className = "policy-secondary-button";
      down.textContent = "Move down";
      down.disabled = !isManager || !ready || loading || saving || index === content.steps.length - 1;
      down.setAttribute("aria-label", `Move step ${index + 1} down`);
      down.addEventListener("click", () => moveStep(index, 1));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "policy-secondary-button";
      remove.textContent = "Delete";
      remove.disabled = !isManager || !ready || loading || saving;
      remove.addEventListener("click", () => {
        if (!window.confirm(`Delete instruction step ${index + 1}?`)) return;
        content.steps.splice(index, 1);
        renderSteps();
        renderPreview();
        setControlsDisabled(false);
      });
      actions.append(up, down, remove);
      item.append(titleLabel, descriptionLabel, actions);
      stepsContainer.append(item);
    });
    addStepButton.disabled = !isManager || !ready || loading || saving || content.steps.length >= 12;
  }

  function moveStep(index, direction) {
    const destination = index + direction;
    if (destination < 0 || destination >= content.steps.length) return;
    [content.steps[index], content.steps[destination]] = [content.steps[destination], content.steps[index]];
    renderSteps();
    renderPreview();
  }

  function renderPreview() {
    try {
      const candidate = normalizeHowToPlayContent(readForm());
      if (candidate) {
        renderHowToPlay(preview, candidate);
      } else {
        preview.textContent = "Complete the required fields to preview this content.";
      }
    } catch (error) {
      console.error("Could not render the How to Play preview.", error);
      preview.textContent = "The preview could not be rendered.";
    }
  }

  function fillForm(nextContent) {
    content = cloneContent(nextContent);
    fields.heading.value = content.heading;
    fields.introduction.value = content.introduction;
    fields.truthInstruction.value = content.truthInstruction;
    fields.dareInstruction.value = content.dareInstruction;
    fields.penaltyInstruction.value = content.penaltyInstruction;
    renderSteps();
    renderPreview();
  }

  async function load() {
    if (loading || saving) return;
    loading = true;
    ready = false;
    retryButton.hidden = true;
    setControlsDisabled(true);
    renderSteps();
    setStatus("Loading published instructions and saved drafts…");
    try {
      const publishedRef = doc(db, `publishedSiteContent/${howToPlayId}`);
      const draftRef = doc(db, `siteContentDrafts/${howToPlayId}`);
      const [publishedSnapshot, draftSnapshot] = await Promise.all([
        getDoc(publishedRef),
        isManager ? getDoc(draftRef) : Promise.resolve(null),
      ]);
      published = validatedDocument(publishedSnapshot, true);
      const draft = draftSnapshot ? validatedDocument(draftSnapshot, false) : null;
      draftVersion = draft?.version || 0;
      ready = true;
      fillForm(draft?.content || published?.content || DEFAULT_HOW_TO_PLAY_CONTENT);
      setControlsDisabled(false);
      setStatus(isManager
        ? draft
          ? "Saved draft loaded. It is not visible to customers until published."
          : published
            ? "Published content loaded. Make changes, then save a draft or publish."
            : "No published content yet. The public website currently uses the built-in starting instructions."
        : "Read-only view of the currently published instructions.");
    } catch (error) {
      console.error("Could not load How to Play content.", error);
      setStatus(errorMessage(error), "error");
      retryButton.hidden = false;
      setControlsDisabled(true);
    } finally {
      loading = false;
      setControlsDisabled(!ready);
      renderSteps();
    }
  }

  async function save(publish) {
    if (!ready || loading || saving) return;
    if (!isManager || !user?.uid) {
      setStatus("Only owner or admin accounts can change this content.", "error");
      return;
    }
    let nextContent;
    try {
      nextContent = validateForm();
    } catch (error) {
      setStatus(error.message, "error");
      return;
    }

    saving = true;
    setControlsDisabled(true);
    setStatus(publish ? "Publishing How to Play content…" : "Saving How to Play draft…");
    const version = Math.max(published?.version || 0, draftVersion) + 1;
    const metadata = {
      content: nextContent,
      version,
      updatedAt: serverTimestamp(),
      updatedBy: user.uid,
    };
    try {
      if (publish) {
        const batch = writeBatch(db);
        batch.set(doc(db, `siteContentDrafts/${howToPlayId}`), metadata);
        batch.set(doc(db, `publishedSiteContent/${howToPlayId}`), {
          ...metadata,
          publishedAt: serverTimestamp(),
        });
        await batch.commit();
        published = { content: nextContent, version };
        draftVersion = version;
        setStatus("How to Play content published to the public website and game.", "success");
      } else {
        await setDoc(
          doc(db, `siteContentDrafts/${howToPlayId}`),
          metadata,
        );
        draftVersion = version;
        setStatus("Draft saved. Customers still see the published instructions.", "success");
      }
    } catch (error) {
      console.error(`Could not ${publish ? "publish" : "save"} How to Play content.`, error);
      setStatus(errorMessage(error), "error");
    } finally {
      saving = false;
      setControlsDisabled(!ready);
      renderSteps();
    }
  }

  Object.values(fields).forEach((field) => field.addEventListener("input", renderPreview));
  addStepButton.addEventListener("click", () => {
    if (!isManager || content.steps.length >= 12) return;
    content.steps.push({ id: newStepId(), title: "", description: "" });
    renderSteps();
    renderPreview();
    stepsContainer.lastElementChild?.querySelector("input")?.focus();
  });
  saveDraftButton?.addEventListener("click", () => void save(false));
  publishButton?.addEventListener("click", () => void save(true));
  retryButton.addEventListener("click", () => void load());
  refreshButton.addEventListener("click", () => void load());
  fillForm(content);
  setControlsDisabled(true);
  void load();
}
