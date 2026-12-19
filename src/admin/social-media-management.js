import {
  collection,
  doc,
  getDoc,
  getDocs,
  runTransaction,
  serverTimestamp,
  setDoc,
  writeBatch,
} from "firebase/firestore";
import { db } from "../components/firestore.js";
import {
  DEFAULT_INSTAGRAM_URL,
  INSTAGRAM_SOCIAL_LINK_ID,
  SOCIAL_ICON_OPTIONS,
  compareSocialLinks,
  createSocialLinkElement,
  isInstagramSocialLink,
  isSafeSocialUrl,
  isSocialIconKey,
} from "../components/social-links.js";

function isTimestamp(value) {
  return value && typeof value.toDate === "function" && Number.isFinite(value.toDate().getTime());
}

function normalizeInstagramUrl(value) {
  if (!isSafeSocialUrl(value)) {
    return null;
  }
  const url = new URL(value);
  return ["instagram.com", "www.instagram.com"].includes(url.hostname.toLowerCase()) ? url.href : null;
}

function normalizeLink(id, data, published) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)
    || !data
    || typeof data.platformName !== "string"
    || !data.platformName.trim()
    || data.platformName.length > 80
    || typeof data.url !== "string"
    || data.url.length === 0
    || data.url.length > 2048
    || !isSafeSocialUrl(data.url)
    || (data.iconKey !== undefined && !isSocialIconKey(data.iconKey))
    || typeof data.enabled !== "boolean"
    || !Number.isInteger(data.version)
    || data.version < 1
    || !isTimestamp(data.updatedAt)
    || typeof data.updatedBy !== "string"
    || !data.updatedBy
    || (published && !isTimestamp(data.publishedAt))) {
    return null;
  }
  return {
    id,
    platformName: data.platformName,
    url: data.url,
    enabled: data.enabled,
    ...(data.iconKey === undefined ? {} : { iconKey: data.iconKey }),
    version: data.version,
    updatedAt: data.updatedAt,
    updatedBy: data.updatedBy,
    ...(published ? { publishedAt: data.publishedAt } : {}),
  };
}

function validateForm(root, entry) {
  const platformName = root.querySelector("#social-platform-name").value;
  const url = root.querySelector("#social-url").value.trim();
  const enabled = root.querySelector("#social-enabled").checked;
  let iconKey = root.querySelector("#social-icon-key").value;
  if (!platformName.trim() || platformName.length > 80) {
    throw new Error("Enter a platform name between 1 and 80 characters.");
  }
  if (!url || url.length > 2048) {
    throw new Error("Enter an HTTPS URL no longer than 2048 characters.");
  }
  if (!isSafeSocialUrl(url)) {
    throw new Error("Only HTTPS URLs without embedded credentials are allowed.");
  }
  if (entry?.managesInstagram || isInstagramSocialLink({ platformName, iconKey })) {
    iconKey = "instagram";
  }
  return {
    platformName: platformName.trim(),
    url,
    enabled,
    ...(iconKey ? { iconKey } : {}),
  };
}

function createLinkId() {
  if (typeof crypto.randomUUID === "function") {
    return `social-${crypto.randomUUID()}`;
  }
  return `social-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function errorMessage(error) {
  if (error?.code === "permission-denied") {
    return "You do not have permission to change social links.";
  }
  if (error?.code === "unavailable" || error?.code === "deadline-exceeded") {
    return "Firestore is unavailable. Check your connection and try again.";
  }
  if (!error?.code && typeof error?.message === "string" && error.message) {
    return error.message;
  }
  return "Could not complete the social link request. Check the connection and your access.";
}

export function initializeSocialMediaManagement(root, { role, user }) {
  const isManager = role === "owner" || role === "admin";
  root.innerHTML = `
    <div class="dashboard-content social-management">
      <header class="dashboard-heading">
        <div>
          <p class="dashboard-eyebrow">JUDO ADMINISTRATION</p>
          <h1>Social Media</h1>
          <p class="dashboard-subtitle">${isManager ? "Manage social links and publish the links shown on the public website." : "View published social links."}</p>
        </div>
        ${isManager ? `
          <div class="social-header-actions">
            <button type="button" class="policy-secondary-button" data-social-instagram>Manage current Instagram fallback</button>
            <button type="button" class="dashboard-refresh" data-social-add>Add New</button>
          </div>
        ` : ""}
      </header>
      <p class="social-manager-status" role="status" aria-live="polite"></p>
      <div class="social-manager-grid">
        <section class="dashboard-card" aria-labelledby="social-link-list-heading">
          <div class="dashboard-card-heading">
            <div><p class="dashboard-eyebrow">LINKS</p><h2 id="social-link-list-heading">Platforms</h2></div>
          </div>
          <p class="dashboard-empty" data-social-empty hidden></p>
          <button type="button" class="policy-secondary-button" data-social-retry hidden>Retry loading</button>
          <ul class="social-link-list" data-social-list></ul>
        </section>
        <section class="dashboard-card social-editor" aria-labelledby="social-editor-heading">
          <div class="dashboard-card-heading">
            <div><p class="dashboard-eyebrow">SOCIAL LINK</p><h2 id="social-editor-heading">Select a link</h2></div>
            <span class="policy-state-badge" data-social-state>Not published</span>
          </div>
          <p class="social-selected-id" data-social-selected-id>No record selected.</p>
          <div class="social-form">
            <label for="social-platform-name">Platform name</label>
            <input id="social-platform-name" type="text" maxlength="80" ${isManager ? "" : "readonly"}>
            <label for="social-url">HTTPS URL</label>
            <input id="social-url" type="url" maxlength="2048" placeholder="https://example.com/your-page" ${isManager ? "" : "readonly"}>
            <label for="social-icon-key">Optional icon</label>
            <select id="social-icon-key" ${isManager ? "" : "disabled"}>
              <option value="">None</option>
              ${SOCIAL_ICON_OPTIONS.map(({ key, label }) => `<option value="${key}">${label}</option>`).join("")}
            </select>
            <label class="social-enabled-field" for="social-enabled">
              <input id="social-enabled" type="checkbox" ${isManager ? "" : "disabled"}>
              Enabled on the public website
            </label>
          </div>
          <div class="social-actions">
            ${isManager ? `
              <button type="button" class="policy-secondary-button" data-social-save>Save Draft</button>
              <button type="button" class="dashboard-refresh" data-social-publish>Publish</button>
              <button type="button" class="social-delete-button" data-social-delete>Delete</button>
            ` : ""}
          </div>
        </section>
      </div>
      <div class="social-preview-grid">
        <section class="social-preview" aria-labelledby="social-published-preview-title">
          <h2 id="social-published-preview-title">Currently Published Preview</h2>
          <p>Only published links appear here, exactly as they are currently shown to visitors.</p>
          <div data-social-published-preview></div>
        </section>
        <section class="social-preview" aria-labelledby="social-draft-preview-title">
          <h2 id="social-draft-preview-title">Draft Preview</h2>
          <p>Shows saved drafts and your current unsaved editor changes.</p>
          <div data-social-draft-preview></div>
        </section>
      </div>
    </div>
  `;

  const status = root.querySelector(".social-manager-status");
  const list = root.querySelector("[data-social-list]");
  const empty = root.querySelector("[data-social-empty]");
  const heading = root.querySelector("#social-editor-heading");
  const selectedIdLabel = root.querySelector("[data-social-selected-id]");
  const nameInput = root.querySelector("#social-platform-name");
  const urlInput = root.querySelector("#social-url");
  const iconInput = root.querySelector("#social-icon-key");
  const enabledInput = root.querySelector("#social-enabled");
  const stateBadge = root.querySelector("[data-social-state]");
  const publishedPreview = root.querySelector("[data-social-published-preview]");
  const draftPreview = root.querySelector("[data-social-draft-preview]");
  const addButton = root.querySelector("[data-social-add]");
  const instagramButton = root.querySelector("[data-social-instagram]");
  const entries = new Map();
  let selectedId = null;
  let loadSequence = 0;
  let linksLoaded = false;
  let settingsError = false;
  let settingsConflict = "";
  let effectiveInstagramUrl = DEFAULT_INSTAGRAM_URL;
  let configuredInstagramUrl = null;

  function setStatus(message, state = "") {
    status.textContent = message;
    status.dataset.state = state;
  }

  function selectedEntry() {
    return selectedId ? entries.get(selectedId) : null;
  }

  function sameLink(first, second) {
    return first?.platformName === second?.platformName
      && first?.url === second?.url
      && first?.enabled === second?.enabled
      && (first?.iconKey || "") === (second?.iconKey || "");
  }

  function persistentInstagramEntries() {
    return [...entries.values()].filter((entry) => {
      const persisted = entry.published || entry.draft || entry.invalid;
      return persisted && (entry.managesInstagram
        || isInstagramSocialLink(entry.published)
        || isInstagramSocialLink(entry.draft));
    });
  }

  function stagedInstagramEntry() {
    return [...entries.values()].find((entry) => entry.source === "new" && entry.managesInstagram);
  }

  function instagramConflict() {
    const records = persistentInstagramEntries();
    if (records.length > 1) {
      return `Multiple Instagram records exist (${records.map((entry) => entry.id).join(", ")}). Resolve the conflict before editing Instagram.`;
    }
    if (records.some((entry) => entry.invalid)) {
      return `The existing Instagram record failed validation (${records.find((entry) => entry.invalid).id}). Resolve it before editing Instagram.`;
    }
    if (settingsError) {
      return "Published Instagram settings could not be checked. Instagram changes are blocked until they can be loaded.";
    }
    if (settingsConflict) {
      return settingsConflict;
    }
    const published = records[0]?.published;
    if (published
      && configuredInstagramUrl
      && normalizeInstagramUrl(published.url) !== configuredInstagramUrl) {
      return `Published Instagram link ${records[0].id} conflicts with the publicSettings Instagram URL. Resolve the settings conflict before editing Instagram.`;
    }
    const stableIdEntry = entries.get(INSTAGRAM_SOCIAL_LINK_ID);
    if (!records.length && stableIdEntry && !stableIdEntry.managesInstagram) {
      return `Record ID ${INSTAGRAM_SOCIAL_LINK_ID} is already used by another platform. Instagram cannot be added without risking an overwrite.`;
    }
    return "";
  }

  function instagramWriteBlock(entry, content) {
    const isInstagram = entry?.managesInstagram || isInstagramSocialLink(content);
    if (!isInstagram) {
      return "";
    }
    const conflict = instagramConflict();
    if (conflict) {
      return conflict;
    }
    const records = persistentInstagramEntries();
    if (records.length && !records.some((record) => record.id === selectedId)) {
      return `Instagram is already managed by record ${records[0].id}. Edit that record instead of creating another.`;
    }
    if (!records.length && selectedId !== INSTAGRAM_SOCIAL_LINK_ID) {
      return "Use Manage current Instagram fallback to create its stable record without duplicating it.";
    }
    return "";
  }

  function previewEntries(kind) {
    return [...entries.values()].map((entry) => {
      const content = kind === "published"
        ? entry.published
        : entry.id === selectedId || entry.dirty || (entry.source === "new" && entry.managesInstagram)
          ? entry.content
          : entry.draft || entry.published;
      return {
        id: entry.id,
        content,
        managesInstagram: kind === "published"
          ? entry.publishedInstagramRecord || isInstagramSocialLink(entry.published)
          : entry.draftInstagramRecord
            || entry.publishedInstagramRecord
            || ((entry.id === selectedId || entry.dirty || entry.source === "new")
              && (entry.managesInstagram || isInstagramSocialLink(content)))
            || isInstagramSocialLink(content),
      };
    });
  }

  function renderPreview(panel, kind) {
    panel.replaceChildren();
    const footer = document.createElement("div");
    footer.className = "social-public-preview";
    const brand = document.createElement("div");
    brand.className = "social-public-intro";
    const wordmark = document.createElement("span");
    wordmark.className = "social-public-wordmark";
    wordmark.textContent = "JUDO.";
    const tagline = document.createElement("p");
    tagline.textContent = "Most people think. Few actually do.";
    brand.append(wordmark, tagline);
    const divider = document.createElement("div");
    divider.className = "social-public-divider";
    const socialSection = document.createElement("section");
    socialSection.className = "social-public-section";
    const sectionHeading = document.createElement("h3");
    sectionHeading.textContent = "Social";
    const links = document.createElement("div");
    links.className = "social-public-links";
    socialSection.append(sectionHeading, links);
    footer.append(brand, divider, socialSection);

    const candidates = previewEntries(kind);
    const instagramCandidates = candidates.filter((candidate) => candidate.managesInstagram);
    const conflictingInstagram = instagramCandidates.length > 1;
    const managedInstagram = instagramCandidates.length === 1
      && typeof instagramCandidates[0].content?.platformName === "string"
      && Boolean(instagramCandidates[0].content.platformName.trim())
      && isSafeSocialUrl(instagramCandidates[0].content.url);
    const visibleEntries = candidates
      .filter((candidate) => candidate.content?.enabled)
      .filter((candidate) => !candidate.managesInstagram || !conflictingInstagram)
      .sort((first, second) => compareSocialLinks(
        { ...first.content, id: first.id },
        { ...second.content, id: second.id },
      ));

    for (const candidate of visibleEntries) {
      const link = createSocialLinkElement(candidate.content);
      if (link) {
        links.append(link);
      } else if (candidate.id === selectedId && kind === "draft") {
        const note = document.createElement("p");
        note.className = "social-preview-note";
        note.textContent = "Enter a platform name and valid HTTPS URL to preview this link.";
        links.append(note);
      }
    }

    if (!managedInstagram || conflictingInstagram) {
      const fallbackLink = createSocialLinkElement({
        id: "instagram-fallback",
        platformName: "Instagram",
        url: effectiveInstagramUrl,
        enabled: true,
        iconKey: "instagram",
      });
      if (fallbackLink) {
        links.append(fallbackLink);
      }
    }

    panel.replaceChildren(footer);
    if (kind === "draft" && !isManager) {
      const note = document.createElement("p");
      note.className = "social-preview-note";
      note.textContent = "Draft preview is available to owner and admin roles only.";
      panel.append(note);
    } else if (!linksLoaded) {
      const note = document.createElement("p");
      note.className = "social-preview-note";
      note.textContent = "Published social records are still loading or could not be read; this preview may be incomplete.";
      panel.append(note);
    } else if (conflictingInstagram || instagramConflict()) {
      const note = document.createElement("p");
      note.className = "social-preview-note";
      note.textContent = instagramConflict() || "Multiple Instagram records conflict; the current fallback is preserved.";
      panel.append(note);
    }
  }

  function renderList() {
    list.replaceChildren();
    const orderedEntries = [...entries.values()].sort((first, second) => {
      const firstName = first.content?.platformName || first.draft?.platformName || first.published?.platformName || "";
      const secondName = second.content?.platformName || second.draft?.platformName || second.published?.platformName || "";
      return firstName.localeCompare(secondName);
    });
    empty.hidden = orderedEntries.length > 0;
    empty.textContent = "No social media records exist yet.";
    for (const entry of orderedEntries) {
      const item = document.createElement("li");
      item.className = "social-link-row";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "social-link-item";
      button.dataset.socialId = entry.id;
      if (entry.id === selectedId) {
        button.classList.add("is-active");
      }
      const name = document.createElement("strong");
      name.textContent = entry.invalid
        ? entry.draft?.platformName || entry.published?.platformName || `Invalid record (${entry.id})`
        : entry.content?.platformName || entry.draft?.platformName || entry.published?.platformName || "Unnamed platform";
      const details = document.createElement("span");
      const current = entry.content || entry.draft || entry.published;
      details.textContent = entry.invalid
        ? `Saved data failed validation · ID ${entry.id}`
        : `${entry.dirty ? "Unsaved changes" : entry.source === "draft" ? "Draft" : entry.published ? "Published" : "New"} · ${current?.enabled ? "Enabled" : "Disabled"}`;
      button.append(name, details);
      item.append(button);
      if (isManager) {
        const editButton = document.createElement("button");
        editButton.type = "button";
        editButton.className = "social-edit-button";
        editButton.dataset.socialEdit = entry.id;
        editButton.textContent = "Edit";
        editButton.disabled = !linksLoaded || entry.invalid;
        item.append(editButton);
      }
      list.append(item);
    }
  }

  function renderSelected() {
    const entry = selectedEntry();
    const data = entry?.content || entry?.draft || entry?.published;
    const invalid = entry?.invalid === true;
    const canEdit = isManager && linksLoaded && Boolean(selectedId) && !invalid;
    heading.textContent = data?.platformName || (selectedId ? "New social link" : "Select a link");
    selectedIdLabel.textContent = selectedId
      ? `${entry?.published || entry?.draft || invalid ? "Record" : "New record"} ID: ${selectedId}`
      : "No record selected.";
    nameInput.value = data?.platformName || "";
    urlInput.value = data?.url || "";
    iconInput.value = data?.iconKey || (entry?.managesInstagram ? "instagram" : "");
    enabledInput.checked = data?.enabled ?? true;
    nameInput.readOnly = !canEdit;
    urlInput.readOnly = !canEdit;
    iconInput.disabled = !canEdit;
    enabledInput.disabled = !canEdit;
    stateBadge.textContent = invalid
      ? "Invalid record"
      : entry?.dirty
        ? "Unsaved changes"
        : entry?.source === "draft" ? "Saved draft" : entry?.source === "published" ? "Published" : selectedId ? "New record" : "Not published";
    stateBadge.dataset.state = invalid
      ? "empty"
      : entry?.dirty ? "unsaved" : entry?.source === "draft" ? "draft" : entry?.source === "published" ? "published" : "empty";
    for (const selector of ["[data-social-save]", "[data-social-publish]", "[data-social-delete]"]) {
      const button = root.querySelector(selector);
      if (button) {
        button.disabled = !canEdit || Boolean(instagramWriteBlock(entry, data));
      }
    }
    if (addButton) {
      addButton.disabled = !linksLoaded;
    }
    if (instagramButton) {
      const records = persistentInstagramEntries();
      const staged = stagedInstagramEntry();
      const conflict = instagramConflict();
      instagramButton.textContent = staged
        ? "Edit Instagram fallback"
        : records.length === 1
        ? `Edit Instagram · ${records[0].id}`
        : "Manage current Instagram fallback";
      instagramButton.disabled = !linksLoaded || Boolean(conflict) || records.length > 1;
    }
    renderPreview(publishedPreview, "published");
    renderPreview(draftPreview, "draft");
    renderList();
  }

  function updateWorkingContent() {
    const entry = selectedEntry();
    if (!isManager || !entry || !linksLoaded || entry.invalid) {
      return;
    }
    entry.content = {
      platformName: nameInput.value,
      url: urlInput.value,
      enabled: enabledInput.checked,
      ...(iconInput.value ? { iconKey: iconInput.value } : {}),
    };
    entry.dirty = !entry.baseline || !sameLink(entry.content, entry.baseline);
    renderSelected();
    const blockedReason = instagramWriteBlock(entry, entry.content);
    if (blockedReason) {
      setStatus(blockedReason, "error");
    } else if (entry.dirty) {
      setStatus("Unsaved changes are shown in Draft Preview; save or publish when ready.");
    }
  }

  async function loadLinks() {
    const currentSequence = ++loadSequence;
    linksLoaded = false;
    if (addButton) {
      addButton.disabled = true;
    }
    setStatus("Loading published social links...");
    root.querySelector("[data-social-retry]").hidden = true;
    renderSelected();
    empty.textContent = "Loading social media records...";
    empty.hidden = false;
    try {
      const [publishedSnapshot, draftSnapshot, settingsResult] = await Promise.all([
        getDocs(collection(db, "publishedSocialLinks")),
        isManager ? getDocs(collection(db, "socialLinkDrafts")) : Promise.resolve(null),
        getDocs(collection(db, "publicSettings"))
          .then((snapshot) => ({ snapshot }))
          .catch((error) => ({ error })),
      ]);
      if (currentSequence !== loadSequence) {
        return;
      }
      settingsError = Boolean(settingsResult.error);
      settingsConflict = "";
      configuredInstagramUrl = null;
      effectiveInstagramUrl = DEFAULT_INSTAGRAM_URL;
      if (settingsResult.snapshot) {
        const settingValues = [...settingsResult.snapshot.docs]
          .sort((first, second) => first.id.localeCompare(second.id))
          .flatMap((snapshot) => {
            const value = snapshot.data()?.instagramUrl;
            if (value === undefined) {
              return [];
            }
            const url = normalizeInstagramUrl(value);
            return url ? [{ id: snapshot.id, url }] : [{ id: snapshot.id, invalid: true }];
          });
        const validUrls = [...new Set(settingValues.filter((setting) => setting.url).map((setting) => setting.url))];
        configuredInstagramUrl = validUrls[0] || null;
        effectiveInstagramUrl = configuredInstagramUrl || DEFAULT_INSTAGRAM_URL;
        if (settingValues.some((setting) => setting.invalid)) {
          const invalidIds = settingValues.filter((setting) => setting.invalid).map((setting) => setting.id);
          settingsConflict = `Invalid Instagram URL in publicSettings record${invalidIds.length === 1 ? "" : "s"} ${invalidIds.join(", ")}. Resolve before managing Instagram.`;
        } else if (validUrls.length > 1) {
          settingsConflict = `Conflicting Instagram URLs exist in publicSettings records ${settingValues.filter((setting) => setting.url).map((setting) => setting.id).join(", ")}. Resolve before managing Instagram.`;
        }
      }
      if (settingsError) {
        console.warn("Could not read published Instagram settings for social media management.");
      }
      const previousEntries = new Map(entries);
      entries.clear();
      let invalidCount = 0;
      for (const snapshot of publishedSnapshot.docs) {
        const rawData = snapshot.data();
        const published = normalizeLink(snapshot.id, rawData, true);
        if (published) {
          const previous = previousEntries.get(snapshot.id);
          const content = previous?.dirty ? previous.content : published;
          entries.set(snapshot.id, {
            id: snapshot.id,
            published,
            draft: null,
            content,
            baseline: published,
            source: "published",
            dirty: previous?.dirty ? !sameLink(content, published) : false,
            managesInstagram: previous?.managesInstagram || isInstagramSocialLink(published),
            publishedInstagramRecord: isInstagramSocialLink(published),
            draftInstagramRecord: false,
          });
        } else {
          entries.set(snapshot.id, {
            id: snapshot.id,
            published: null,
            draft: null,
            invalid: true,
            managesInstagram: isInstagramSocialLink(rawData),
            publishedInstagramRecord: isInstagramSocialLink(rawData),
            draftInstagramRecord: false,
          });
          invalidCount += 1;
        }
      }
      if (draftSnapshot) {
        for (const snapshot of draftSnapshot.docs) {
          const rawData = snapshot.data();
          const draft = normalizeLink(snapshot.id, rawData, false);
          if (!draft) {
            const entry = entries.get(snapshot.id) || { id: snapshot.id, published: null, draft: null };
            entry.managesInstagram = entry.managesInstagram || isInstagramSocialLink(rawData);
            entry.draftInstagramRecord = isInstagramSocialLink(rawData);
            if (!entry.invalid) {
              invalidCount += 1;
            }
            entry.invalid = true;
            entries.set(snapshot.id, entry);
            continue;
          }
          const entry = entries.get(snapshot.id) || { id: snapshot.id, published: null, draft: null };
          entry.managesInstagram = entry.managesInstagram || isInstagramSocialLink(draft);
          entry.draftInstagramRecord = isInstagramSocialLink(draft);
          if (entry.invalid) {
            entry.draft = draft;
            entries.set(snapshot.id, entry);
            continue;
          }
          const previous = previousEntries.get(snapshot.id);
          const content = previous?.dirty ? previous.content : draft;
          entry.draft = draft;
          entry.content = content;
          entry.baseline = draft;
          entry.source = "draft";
          entry.dirty = previous?.dirty ? !sameLink(content, draft) : false;
          entries.set(snapshot.id, entry);
        }
      }
      if (selectedId && !entries.has(selectedId)) {
        selectedId = null;
      }
      if (!selectedId) {
        selectedId = entries.keys().next().value || null;
      }
      linksLoaded = true;
      renderSelected();
      if (invalidCount) {
        setStatus(`${invalidCount} saved social record${invalidCount === 1 ? "" : "s"} failed validation and cannot be edited.`, "error");
      } else if (instagramConflict()) {
        setStatus(instagramConflict(), "error");
      } else {
        setStatus(settingsError
          ? "Social link data loaded, but Instagram settings could not be verified."
          : "Social link data loaded.");
      }
    } catch (error) {
      if (currentSequence === loadSequence) {
        console.warn("Could not load social media management data.");
        setStatus(errorMessage(error), "error");
        linksLoaded = false;
        renderSelected();
        empty.textContent = "Social media records could not be loaded.";
        empty.hidden = false;
        root.querySelector("[data-social-retry]").hidden = false;
      }
    }
  }

  root.querySelector("[data-social-retry]").addEventListener("click", () => void loadLinks());

  function formContent(entry) {
    const content = validateForm(root, entry);
    const blockedReason = instagramWriteBlock(entry, content);
    if (blockedReason) {
      throw new Error(blockedReason);
    }
    return content;
  }

  list.addEventListener("click", (event) => {
    const editButton = event.target.closest("[data-social-edit]");
    if (editButton) {
      selectedId = editButton.dataset.socialEdit;
      renderSelected();
      nameInput.focus();
      setStatus(`Editing record ${selectedId}.`);
      return;
    }
    const button = event.target.closest("[data-social-id]");
    if (!button) {
      return;
    }
    selectedId = button.dataset.socialId;
    renderSelected();
  });

  nameInput.addEventListener("input", updateWorkingContent);
  urlInput.addEventListener("input", updateWorkingContent);
  iconInput.addEventListener("change", updateWorkingContent);
  enabledInput.addEventListener("change", updateWorkingContent);

  if (isManager) {
    instagramButton.addEventListener("click", () => {
      const conflict = instagramConflict();
      if (conflict) {
        setStatus(conflict, "error");
        return;
      }
      const records = persistentInstagramEntries();
      if (records.length === 1) {
        selectedId = records[0].id;
        renderSelected();
        nameInput.focus();
        setStatus(`Editing Instagram record ${selectedId}; its document ID is preserved.`);
        return;
      }
      const staged = stagedInstagramEntry();
      if (staged) {
        selectedId = staged.id;
        renderSelected();
        nameInput.focus();
        return;
      }
      const existing = entries.get(INSTAGRAM_SOCIAL_LINK_ID);
      if (existing && !existing.managesInstagram) {
        setStatus(`Record ID ${INSTAGRAM_SOCIAL_LINK_ID} is already in use. No Instagram record was created.`, "error");
        return;
      }
      selectedId = INSTAGRAM_SOCIAL_LINK_ID;
      entries.set(selectedId, {
        id: selectedId,
        draft: null,
        published: null,
        content: {
          platformName: "Instagram",
          url: effectiveInstagramUrl,
          enabled: true,
          iconKey: "instagram",
        },
        baseline: null,
        source: "new",
        dirty: false,
        managesInstagram: true,
        publishedInstagramRecord: false,
        draftInstagramRecord: false,
      });
      renderSelected();
      nameInput.focus();
      setStatus("The current Instagram fallback is unchanged. Save a draft or publish this record to manage it.");
    });

    root.querySelector("[data-social-add]").addEventListener("click", () => {
      do {
        selectedId = createLinkId();
      } while (entries.has(selectedId));
      entries.set(selectedId, {
        id: selectedId,
        draft: null,
        published: null,
        content: { platformName: "", url: "", enabled: true },
        baseline: null,
        source: "new",
        dirty: false,
        managesInstagram: false,
        publishedInstagramRecord: false,
        draftInstagramRecord: false,
      });
      renderSelected();
      nameInput.focus();
      setStatus("Enter the platform name and HTTPS URL, then save or publish.");
    });

    root.querySelector("[data-social-save]").addEventListener("click", async () => {
      if (!selectedId) {
        setStatus("Select or add a social link first.", "error");
        return;
      }
      const linkId = selectedId;
      const entry = entries.get(linkId);
      let content;
      try {
        content = formContent(entry);
      } catch (error) {
        setStatus(error.message, "error");
        return;
      }
      const button = root.querySelector("[data-social-save]");
      button.disabled = true;
      try {
        const version = Math.max((entry.draft?.version || 0) + 1, (entry.published?.version || 0) + 1);
        const draftRef = doc(db, `socialLinkDrafts/${linkId}`);
        const publishedRef = doc(db, `publishedSocialLinks/${linkId}`);
        const draftData = {
          ...content,
          version,
          updatedAt: serverTimestamp(),
          updatedBy: user.uid,
        };
        if (!entry.draft && !entry.published) {
          await runTransaction(db, async (transaction) => {
            const draftSnapshot = await transaction.get(draftRef);
            const publishedSnapshot = await transaction.get(publishedRef);
            if (draftSnapshot.exists() || publishedSnapshot.exists()) {
              throw new Error("This record ID was created by another editor. Reload the list before continuing.");
            }
            transaction.set(draftRef, draftData);
          });
        } else {
          await setDoc(draftRef, draftData);
        }
        const now = new Date();
        entry.draft = { ...content, version, updatedAt: now, updatedBy: user.uid };
        entry.content = content;
        entry.baseline = content;
        entry.source = "draft";
        entry.dirty = false;
        entry.managesInstagram = entry.managesInstagram || isInstagramSocialLink(content);
        entry.draftInstagramRecord = isInstagramSocialLink(content);
        renderSelected();
        setStatus("Social link draft saved successfully.");
      } catch (error) {
        setStatus(errorMessage(error), "error");
      } finally {
        button.disabled = false;
      }
    });

    root.querySelector("[data-social-publish]").addEventListener("click", async () => {
      if (!selectedId) {
        setStatus("Select or add a social link first.", "error");
        return;
      }
      const linkId = selectedId;
      const entry = entries.get(linkId);
      let content;
      try {
        content = formContent(entry);
      } catch (error) {
        setStatus(error.message, "error");
        return;
      }
      const button = root.querySelector("[data-social-publish]");
      button.disabled = true;
      try {
        const version = Math.max((entry.published?.version || 0) + 1, entry.draft?.version || 1);
        const draftRef = doc(db, `socialLinkDrafts/${linkId}`);
        const publishedRef = doc(db, `publishedSocialLinks/${linkId}`);
        const batch = writeBatch(db);
        const draftData = {
          ...content,
          version,
          updatedAt: serverTimestamp(),
          updatedBy: user.uid,
        };
        const publishedData = {
          ...content,
          version,
          publishedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          updatedBy: user.uid,
        };
        if (!entry.draft && !entry.published) {
          await runTransaction(db, async (transaction) => {
            const draftSnapshot = await transaction.get(draftRef);
            const publishedSnapshot = await transaction.get(publishedRef);
            if (draftSnapshot.exists() || publishedSnapshot.exists()) {
              throw new Error("This record ID was created by another editor. Reload the list before continuing.");
            }
            transaction.set(draftRef, draftData);
            transaction.set(publishedRef, publishedData);
          });
        } else {
          batch.set(draftRef, draftData);
          batch.set(publishedRef, publishedData);
          await batch.commit();
        }
        const verificationSnapshot = await getDoc(publishedRef);
        const verifiedPublished = verificationSnapshot.exists()
          ? normalizeLink(linkId, verificationSnapshot.data(), true)
          : null;
        if (!verifiedPublished || !sameLink(verifiedPublished, content)) {
          await loadLinks();
          setStatus("Publish committed, but the public record could not be verified. The Instagram fallback remains until a valid published record is read.", "error");
          return;
        }
        const now = new Date();
        entry.draft = { ...content, version, updatedAt: now, updatedBy: user.uid };
        entry.published = verifiedPublished;
        entry.content = content;
        entry.baseline = content;
        entry.source = "published";
        entry.dirty = false;
        entry.managesInstagram = entry.managesInstagram || isInstagramSocialLink(content);
        entry.publishedInstagramRecord = isInstagramSocialLink(verifiedPublished);
        entry.draftInstagramRecord = isInstagramSocialLink(content);
        renderSelected();
        setStatus("Social link published and verified successfully.");
      } catch (error) {
        setStatus(errorMessage(error), "error");
      } finally {
        button.disabled = false;
      }
    });

    root.querySelector("[data-social-delete]").addEventListener("click", async () => {
      if (!selectedId) {
        setStatus("Select a social link first.", "error");
        return;
      }
      const linkId = selectedId;
      const entry = entries.get(linkId);
      if (entry.managesInstagram && instagramConflict()) {
        setStatus(instagramConflict(), "error");
        return;
      }
      const label = entry.draft?.platformName || entry.published?.platformName || "this link";
      if (!window.confirm(`Delete ${label}? Published links will be removed from the public website.`)) {
        return;
      }
      const button = root.querySelector("[data-social-delete]");
      button.disabled = true;
      try {
        if (entry.draft || entry.published) {
          const batch = writeBatch(db);
          if (entry.draft) {
            batch.delete(doc(db, `socialLinkDrafts/${linkId}`));
          }
          if (entry.published) {
            batch.delete(doc(db, `publishedSocialLinks/${linkId}`));
          }
          await batch.commit();
        }
        entries.delete(linkId);
        if (selectedId === linkId) {
          selectedId = entries.keys().next().value || null;
        }
        renderSelected();
        setStatus("Social link deleted successfully.");
      } catch (error) {
        setStatus(errorMessage(error), "error");
      } finally {
        button.disabled = false;
      }
    });
  }

  renderSelected();
  empty.hidden = true;
  void loadLinks();
}
