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

const platforms = [
  ["instagram", "Instagram"],
  ["facebook", "Facebook"],
  ["youtube", "YouTube"],
  ["other", "Other"],
];
const contentStatuses = [
  ["idea", "Idea"],
  ["draft", "Draft"],
  ["ready", "Ready"],
  ["published", "Published · manual status"],
];
const maxRecords = 100;

function safeOptionalHttpsUrl(value, label) {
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

function platformLabel(value) {
  return platforms.find(([key]) => key === value)?.[1] || "Unknown platform";
}

function recordPlatformLabel(record) {
  return record.platform === "other" ? record.otherPlatform || "Other" : platformLabel(record.platform);
}

function statusLabel(value) {
  return contentStatuses.find(([key]) => key === value)?.[1] || "Unknown status";
}

function timestampValue(value) {
  return value && typeof value.toDate === "function" ? value.toDate().getTime() : 0;
}

function formatMonth(date) {
  return new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric" }).format(date);
}

export function initializeSocialContentManagement(root, { user, role, onOpenSocialProfiles }) {
  if (!root) throw new Error("The Social Media section could not be initialized.");
  if (role !== "owner" && role !== "admin") {
    root.innerHTML = "<section class=\"dashboard-placeholder\"><h2>Social Media access restricted</h2></section>";
    return { canLeave: () => true };
  }

  root.innerHTML = `
    <div class="dashboard-content social-content-management">
      <aside class="marketing-delivery-notice" role="note">
        <strong>Planning and manual status tracking only.</strong>
        <span>JUDO has no authorized Instagram/Facebook publishing integration. “Published” is a manual status, not an automatic post. Creative assets are stored as HTTPS links; file uploads and platform performance metrics are not configured.</span>
        <button type="button" class="policy-secondary-button" data-social-content-profiles>Manage existing public social profile links</button>
      </aside>
      <section class="social-content-summary" aria-label="Social content overview">
        <article class="dashboard-card marketing-summary-card"><p class="dashboard-eyebrow">CONTENT ITEMS LOADED</p><strong data-social-content-total>—</strong><span>Most recent 100 planning items</span></article>
        <article class="dashboard-card marketing-summary-card"><p class="dashboard-eyebrow">READY</p><strong data-social-ready-total>—</strong><span>Prepared for manual publishing</span></article>
        <article class="dashboard-card marketing-summary-card"><p class="dashboard-eyebrow">PUBLISHED</p><strong data-social-published-total>—</strong><span>Manually marked, not platform-verified</span></article>
        <article class="dashboard-card marketing-summary-card"><p class="dashboard-eyebrow">TRACKED CAMPAIGNS</p><strong data-social-campaign-total>—</strong><span>Saved tracking records</span></article>
        <article class="dashboard-card marketing-summary-card"><p class="dashboard-eyebrow">PERFORMANCE</p><strong>Not available</strong><span>No reliable platform analytics feed</span></article>
      </section>
      <p class="payments-status" data-social-content-load-status role="status" aria-live="polite">Loading social content plans…</p>
      <button type="button" class="policy-secondary-button" data-social-content-retry hidden>Retry loading social plans</button>
      <div class="social-content-layout">
        <section class="dashboard-card social-content-editor-card">
          <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">CONTENT PLANNER</p><h2 data-social-post-heading>Create content item</h2></div></div>
          <form data-social-post-form>
            <label class="payments-filter-field"><span>Idea or post name</span><input name="name" maxlength="120" required></label>
            <label class="payments-filter-field"><span>Platform</span><select name="platform" required>${platforms.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select></label>
            <label class="payments-filter-field" data-social-other-field hidden><span>Other platform name</span><input name="otherPlatform" maxlength="80"></label>
            <label class="payments-filter-field"><span>Caption</span><textarea name="caption" rows="4" maxlength="2200"></textarea></label>
            <label class="payments-filter-field"><span>Hashtags</span><textarea name="hashtags" rows="2" maxlength="1000" placeholder="#JUDO #PlayTogether"></textarea></label>
            <label class="payments-filter-field"><span>Creative asset URL (optional)</span><input name="assetUrl" type="url" maxlength="2048" placeholder="https://…"></label>
            <label class="payments-filter-field"><span>Marketing campaign name (optional)</span><input name="campaignName" maxlength="120"></label>
            <div class="social-content-date-fields">
              <label class="payments-filter-field"><span>Planned / published date (optional)</span><input name="publishDate" type="date"></label>
              <label class="payments-filter-field"><span>Content status</span><select name="status" required>${contentStatuses.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select></label>
            </div>
            <p class="marketing-form-note" data-social-content-timezone></p>
            <p class="payments-status" data-social-post-status role="status" aria-live="polite"></p>
            <div class="settings-actions">
              <button type="button" class="policy-secondary-button" data-social-post-cancel>Cancel</button>
              <button type="submit" class="dashboard-refresh" data-social-post-save>Save content</button>
            </div>
          </form>
        </section>
        <section class="dashboard-card social-content-list-card">
          <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">CONTENT CALENDAR</p><h2>Planned and published content</h2></div></div>
          <div class="social-content-filters">
            <label class="payments-filter-field"><span>Search</span><input type="search" data-social-content-search placeholder="Name, caption, campaign"></label>
            <label class="payments-filter-field"><span>Platform</span><select data-social-content-platform-filter><option value="">All platforms</option>${platforms.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select></label>
            <label class="payments-filter-field"><span>Status</span><select data-social-content-status-filter><option value="">All statuses</option>${contentStatuses.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select></label>
          </div>
          <div class="social-calendar">
            <div class="social-calendar-heading">
              <h3 data-social-calendar-month></h3>
              <div><button type="button" class="policy-secondary-button" data-social-calendar-prev aria-label="Previous month">‹</button><button type="button" class="policy-secondary-button" data-social-calendar-next aria-label="Next month">›</button></div>
            </div>
            <div class="social-calendar-grid" data-social-calendar-grid role="grid" aria-label="Social publishing calendar"></div>
          </div>
          <p class="dashboard-empty" data-social-content-empty hidden></p>
          <div class="dashboard-table-wrap" data-social-content-table-wrap hidden>
            <table class="dashboard-table"><thead><tr><th>Content</th><th>Platform</th><th>Date</th><th>Status</th><th>Actions</th></tr></thead><tbody data-social-content-list></tbody></table>
          </div>
        </section>
      </div>
      <section class="dashboard-card social-campaign-tracker">
        <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">CAMPAIGN TRACKING</p><h2>Social campaign records</h2></div></div>
        <p class="marketing-form-note">Campaign URLs, dates and notes are stored here. Reach, clicks, conversions and revenue are not reported without a reliable analytics source.</p>
        <form class="social-campaign-form" data-social-campaign-form>
          <label class="payments-filter-field"><span>Campaign name</span><input name="name" maxlength="120" required></label>
          <label class="payments-filter-field"><span>Platform</span><select name="platform" required>${platforms.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select></label>
          <label class="payments-filter-field"><span>Campaign URL (optional)</span><input name="campaignUrl" type="url" maxlength="2048" placeholder="https://…"></label>
          <label class="payments-filter-field"><span>Start date</span><input name="startDate" type="date" required></label>
          <label class="payments-filter-field"><span>End date (optional)</span><input name="endDate" type="date"></label>
          <label class="payments-filter-field"><span>Notes</span><textarea name="notes" rows="2" maxlength="1000"></textarea></label>
          <p class="payments-status" data-social-campaign-status role="status" aria-live="polite"></p>
          <div class="settings-actions"><button type="button" class="policy-secondary-button" data-social-campaign-cancel>Cancel</button><button type="submit" class="dashboard-refresh" data-social-campaign-save>Save campaign record</button></div>
        </form>
        <ul class="social-campaign-list" data-social-campaign-list></ul>
      </section>
    </div>
  `;

  const postForm = root.querySelector("[data-social-post-form]");
  const campaignForm = root.querySelector("[data-social-campaign-form]");
  const postList = root.querySelector("[data-social-content-list]");
  const campaignList = root.querySelector("[data-social-campaign-list]");
  const postTable = root.querySelector("[data-social-content-table-wrap]");
  const postEmpty = root.querySelector("[data-social-content-empty]");
  const loadStatus = root.querySelector("[data-social-content-load-status]");
  const retryButton = root.querySelector("[data-social-content-retry]");
  const otherPlatformField = root.querySelector("[data-social-other-field]");
  const searchInput = root.querySelector("[data-social-content-search]");
  const platformFilter = root.querySelector("[data-social-content-platform-filter]");
  const statusFilter = root.querySelector("[data-social-content-status-filter]");
  const calendarGrid = root.querySelector("[data-social-calendar-grid]");
  const calendarMonth = root.querySelector("[data-social-calendar-month]");
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  root.querySelector("[data-social-content-timezone]").textContent = `Dates use ${timeZone}; this is a planning record only.`;
  const unsavedGuard = createUnsavedFormsGuard(root, "Social Media");
  const postsCollection = collection(db, "marketingSocialPosts");
  const campaignsCollection = collection(db, "marketingSocialCampaigns");
  let posts = [];
  let campaigns = [];
  let editingPost = null;
  let editingCampaign = null;
  let calendarDate = new Date(new Date().getFullYear(), new Date().getMonth(), 1);

  function setStatus(selector, message, state = "info") {
    const element = root.querySelector(selector);
    element.textContent = message;
    element.dataset.state = state;
  }

  function canDiscard() {
    return unsavedGuard.canLeave();
  }

  function setOtherPlatformField() {
    const isOther = postForm.elements.platform.value === "other";
    otherPlatformField.hidden = !isOther;
    postForm.elements.otherPlatform.disabled = !isOther;
    postForm.elements.otherPlatform.required = isOther;
  }

  function clearPostForm() {
    postForm.reset();
    editingPost = null;
    setOtherPlatformField();
    root.querySelector("[data-social-post-heading]").textContent = "Create content item";
    root.querySelector("[data-social-post-save]").textContent = "Save content";
    postForm.dispatchEvent(new CustomEvent("settings:discarded", { bubbles: true }));
  }

  function clearCampaignForm() {
    campaignForm.reset();
    editingCampaign = null;
    root.querySelector("[data-social-campaign-save]").textContent = "Save campaign record";
    campaignForm.dispatchEvent(new CustomEvent("settings:discarded", { bubbles: true }));
  }

  function filteredPosts() {
    const search = searchInput.value.trim().toLocaleLowerCase();
    return posts.filter((post) => {
      if (platformFilter.value && post.platform !== platformFilter.value) return false;
      if (statusFilter.value && post.status !== statusFilter.value) return false;
      const searchable = `${post.name} ${post.caption} ${post.hashtags} ${post.campaignName}`.toLocaleLowerCase();
      return !search || searchable.includes(search);
    });
  }

  function renderCalendar() {
    const year = calendarDate.getFullYear();
    const month = calendarDate.getMonth();
    calendarMonth.textContent = formatMonth(calendarDate);
    calendarGrid.replaceChildren();
    const weekdayLabels = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    for (const label of weekdayLabels) {
      const heading = document.createElement("span");
      heading.className = "social-calendar-weekday";
      heading.setAttribute("role", "columnheader");
      heading.textContent = label;
      calendarGrid.append(heading);
    }
    const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7;
    for (let blank = 0; blank < firstWeekday; blank += 1) {
      const empty = document.createElement("span");
      empty.className = "social-calendar-day is-empty";
      empty.setAttribute("role", "gridcell");
      calendarGrid.append(empty);
    }
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const visiblePosts = filteredPosts().filter((post) => post.publishDate?.startsWith(`${year}-${String(month + 1).padStart(2, "0")}-`));
    for (let day = 1; day <= daysInMonth; day += 1) {
      const cell = document.createElement("div");
      cell.className = "social-calendar-day";
      cell.setAttribute("role", "gridcell");
      const dayNumber = document.createElement("strong");
      dayNumber.textContent = String(day);
      cell.append(dayNumber);
      const key = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const dayPosts = visiblePosts.filter((post) => post.publishDate === key);
      for (const post of dayPosts.slice(0, 3)) {
        const item = document.createElement("span");
        item.className = `social-calendar-item is-${post.status}`;
        item.textContent = post.name;
        item.title = `${post.name} · ${recordPlatformLabel(post)} · ${statusLabel(post.status)}`;
        cell.append(item);
      }
      if (dayPosts.length > 3) {
        const more = document.createElement("small");
        more.textContent = `+${dayPosts.length - 3} more`;
        cell.append(more);
      }
      calendarGrid.append(cell);
    }
  }

  function renderPosts() {
    const visible = filteredPosts();
    postList.replaceChildren();
    postEmpty.hidden = visible.length > 0;
    postEmpty.textContent = posts.length
      ? "No content items match the selected filters."
      : "No social content items yet. Create an idea or draft to begin.";
    postTable.hidden = visible.length === 0;
    for (const post of visible) {
      const row = document.createElement("tr");
      const contentCell = document.createElement("td");
      const title = document.createElement("strong");
      title.textContent = post.name;
      const caption = document.createElement("small");
      caption.textContent = post.caption || "Caption not added";
      contentCell.append(title, caption);
      row.append(contentCell);
      for (const value of [
        recordPlatformLabel(post),
        post.publishDate || "Not planned",
        statusLabel(post.status),
      ]) {
        const cell = document.createElement("td");
        cell.textContent = value;
        row.append(cell);
      }
      const actions = document.createElement("td");
      actions.className = "marketing-row-actions";
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "policy-secondary-button";
      edit.textContent = "Edit";
      edit.addEventListener("click", () => editPost(post));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "policy-secondary-button";
      remove.textContent = "Delete";
      remove.addEventListener("click", () => void deletePost(post));
      actions.append(edit, remove);
      row.append(actions);
      postList.append(row);
    }
    renderCalendar();
    root.querySelector("[data-social-content-total]").textContent = String(posts.length);
    root.querySelector("[data-social-ready-total]").textContent = String(posts.filter((post) => post.status === "ready").length);
    root.querySelector("[data-social-published-total]").textContent = String(posts.filter((post) => post.status === "published").length);
  }

  function renderCampaigns() {
    campaignList.replaceChildren();
    root.querySelector("[data-social-campaign-total]").textContent = String(campaigns.length);
    if (!campaigns.length) {
      const empty = document.createElement("li");
      empty.textContent = "No social campaign tracking records yet.";
      campaignList.append(empty);
    }
    for (const campaign of campaigns) {
      const item = document.createElement("li");
      const details = document.createElement("span");
      details.textContent = `${campaign.name} · ${campaign.platform === "other" ? campaign.otherPlatform || "Other" : platformLabel(campaign.platform)} · ${campaign.startDate}${campaign.endDate ? ` – ${campaign.endDate}` : ""}`;
      const actions = document.createElement("span");
      actions.className = "email-record-actions";
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "policy-secondary-button";
      edit.textContent = "Edit";
      edit.addEventListener("click", () => editCampaign(campaign));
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

  function editPost(post) {
    if (!canDiscard()) return;
    editingPost = post;
    postForm.elements.name.value = post.name;
    postForm.elements.platform.value = post.platform;
    postForm.elements.otherPlatform.value = post.otherPlatform || "";
    postForm.elements.caption.value = post.caption || "";
    postForm.elements.hashtags.value = post.hashtags || "";
    postForm.elements.assetUrl.value = post.assetUrl || "";
    postForm.elements.campaignName.value = post.campaignName || "";
    postForm.elements.publishDate.value = post.publishDate || "";
    postForm.elements.status.value = post.status;
    setOtherPlatformField();
    root.querySelector("[data-social-post-heading]").textContent = "Edit content item";
    root.querySelector("[data-social-post-save]").textContent = "Save content changes";
    postForm.dispatchEvent(new CustomEvent("settings:discarded", { bubbles: true }));
  }

  function editCampaign(campaign) {
    if (!canDiscard()) return;
    editingCampaign = campaign;
    campaignForm.elements.name.value = campaign.name;
    campaignForm.elements.platform.value = campaign.platform;
    campaignForm.elements.campaignUrl.value = campaign.campaignUrl || "";
    campaignForm.elements.startDate.value = campaign.startDate;
    campaignForm.elements.endDate.value = campaign.endDate;
    campaignForm.elements.notes.value = campaign.notes || "";
    root.querySelector("[data-social-campaign-save]").textContent = "Save campaign changes";
    campaignForm.dispatchEvent(new CustomEvent("settings:discarded", { bubbles: true }));
  }

  async function loadSocialData() {
    loadStatus.textContent = "Loading social content plans…";
    retryButton.hidden = true;
    try {
      const [postSnapshot, campaignSnapshot] = await Promise.all([
        getDocs(query(postsCollection, orderBy("updatedAt", "desc"), limit(maxRecords))),
        getDocs(query(campaignsCollection, orderBy("updatedAt", "desc"), limit(maxRecords))),
      ]);
      posts = postSnapshot.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() }));
      campaigns = campaignSnapshot.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() }));
      renderPosts();
      renderCampaigns();
      loadStatus.textContent = "Social planning records loaded. Publishing and platform analytics remain unavailable.";
      loadStatus.dataset.state = "success";
      return true;
    } catch (error) {
      console.error("Could not load JUDO social planning records.", error);
      loadStatus.textContent = error?.code === "permission-denied"
        ? "Firestore denied access. Confirm the latest Social Media rules are deployed and that this account has owner/admin access."
        : "Could not load social planning records. Check the Firebase connection and retry.";
      loadStatus.dataset.state = "error";
      retryButton.hidden = false;
      return false;
    }
  }

  async function saveRecord(form, collectionRef, existing, values, statusSelector, message) {
    if (!user?.uid) {
      setStatus(statusSelector, "Administrator sign-in is required.", "error");
      return false;
    }
    try {
      const target = existing ? doc(db, collectionRef.path, existing.id) : doc(collectionRef);
      await setDoc(target, {
        ...values,
        createdAt: existing?.createdAt || serverTimestamp(),
        createdBy: existing?.createdBy || user.uid,
        updatedAt: serverTimestamp(),
        updatedBy: user.uid,
      });
      form.dispatchEvent(new CustomEvent("settings:saved", { bubbles: true }));
      form.reset();
      setStatus(statusSelector, message, "success");
      return true;
    } catch (error) {
      console.error("Could not save JUDO social planning record.", error);
      setStatus(statusSelector, error?.code === "permission-denied"
        ? "Firestore denied access. Confirm Social Media rules are deployed and this account has owner/admin access."
        : "Could not save this social planning record.", "error");
      return false;
    }
  }

  async function savePost(event) {
    event.preventDefault();
    const platform = postForm.elements.platform.value;
    if (!postForm.elements.name.value.trim()) {
      setStatus("[data-social-post-status]", "Enter an idea or post name.", "error");
      postForm.elements.name.focus();
      return;
    }
    const otherPlatform = platform === "other" ? postForm.elements.otherPlatform.value.trim() : "";
    if (platform === "other" && !otherPlatform) {
      setStatus("[data-social-post-status]", "Enter the name of the other platform.", "error");
      postForm.elements.otherPlatform.focus();
      return;
    }
    if (postForm.elements.status.value === "published" && !postForm.elements.publishDate.value) {
      setStatus("[data-social-post-status]", "Add the date before marking content as published.", "error");
      postForm.elements.publishDate.focus();
      return;
    }
    let assetUrl;
    try {
      assetUrl = safeOptionalHttpsUrl(postForm.elements.assetUrl.value, "creative asset");
    } catch (error) {
      setStatus("[data-social-post-status]", error.message, "error");
      postForm.elements.assetUrl.focus();
      return;
    }
    const values = {
      name: postForm.elements.name.value.trim(),
      platform,
      otherPlatform,
      caption: postForm.elements.caption.value.trim(),
      hashtags: postForm.elements.hashtags.value.trim(),
      assetUrl,
      campaignName: postForm.elements.campaignName.value.trim(),
      publishDate: postForm.elements.publishDate.value,
      timeZone,
      status: postForm.elements.status.value,
    };
    const saved = await saveRecord(postForm, postsCollection, editingPost, values, "[data-social-post-status]", "Content item saved. No post was published.");
    if (saved) {
      editingPost = null;
      root.querySelector("[data-social-post-heading]").textContent = "Create content item";
      root.querySelector("[data-social-post-save]").textContent = "Save content";
      setOtherPlatformField();
      if (!await loadSocialData()) setStatus("[data-social-post-status]", "Content saved, but lists could not refresh. Retry to confirm it.", "error");
    }
  }

  async function saveSocialCampaign(event) {
    event.preventDefault();
    if (!campaignForm.elements.name.value.trim()) {
      setStatus("[data-social-campaign-status]", "Enter a social campaign name.", "error");
      campaignForm.elements.name.focus();
      return;
    }
    const startDate = campaignForm.elements.startDate.value;
    const endDate = campaignForm.elements.endDate.value;
    if (endDate && endDate < startDate) {
      setStatus("[data-social-campaign-status]", "End date must be on or after the start date.", "error");
      campaignForm.elements.endDate.focus();
      return;
    }
    let campaignUrl;
    try {
      campaignUrl = safeOptionalHttpsUrl(campaignForm.elements.campaignUrl.value, "campaign");
    } catch (error) {
      setStatus("[data-social-campaign-status]", error.message, "error");
      campaignForm.elements.campaignUrl.focus();
      return;
    }
    const values = {
      name: campaignForm.elements.name.value.trim(),
      platform: campaignForm.elements.platform.value,
      campaignUrl,
      startDate,
      endDate,
      notes: campaignForm.elements.notes.value.trim(),
    };
    const saved = await saveRecord(campaignForm, campaignsCollection, editingCampaign, values, "[data-social-campaign-status]", "Social campaign record saved.");
    if (saved) {
      editingCampaign = null;
      root.querySelector("[data-social-campaign-save]").textContent = "Save campaign record";
      if (!await loadSocialData()) setStatus("[data-social-campaign-status]", "Campaign record saved, but lists could not refresh. Retry to confirm it.", "error");
    }
  }

  async function deletePost(post) {
    if (!canDiscard()) return;
    if (!window.confirm(`Delete the social content item “${post.name}”?`)) return;
    try {
      await deleteDoc(doc(db, postsCollection.path, post.id));
      if (editingPost?.id === post.id) clearPostForm();
      setStatus("[data-social-post-status]", "Content item deleted.", "success");
      await loadSocialData();
    } catch (error) {
      console.error("Could not delete JUDO social content item.", error);
      setStatus("[data-social-post-status]", error?.code === "permission-denied"
        ? "Firestore denied access. Confirm Social Media rules and owner/admin access."
        : "Could not delete this content item.", "error");
    }
  }

  async function deleteCampaign(campaign) {
    if (!canDiscard()) return;
    if (!window.confirm(`Delete the social campaign record “${campaign.name}”?`)) return;
    try {
      await deleteDoc(doc(db, campaignsCollection.path, campaign.id));
      if (editingCampaign?.id === campaign.id) clearCampaignForm();
      setStatus("[data-social-campaign-status]", "Social campaign record deleted.", "success");
      await loadSocialData();
    } catch (error) {
      console.error("Could not delete JUDO social campaign record.", error);
      setStatus("[data-social-campaign-status]", error?.code === "permission-denied"
        ? "Firestore denied access. Confirm Social Media rules and owner/admin access."
        : "Could not delete this social campaign record.", "error");
    }
  }

  postForm.addEventListener("submit", (event) => void savePost(event));
  campaignForm.addEventListener("submit", (event) => void saveSocialCampaign(event));
  postForm.addEventListener("change", (event) => {
    if (event.target === postForm.elements.platform) setOtherPlatformField();
  });
  root.querySelector("[data-social-post-cancel]").addEventListener("click", () => {
    if (canDiscard()) clearPostForm();
  });
  root.querySelector("[data-social-campaign-cancel]").addEventListener("click", () => {
    if (canDiscard()) clearCampaignForm();
  });
  root.querySelector("[data-social-content-profiles]").addEventListener("click", () => {
    if (typeof onOpenSocialProfiles === "function") onOpenSocialProfiles();
  });
  root.querySelector("[data-social-calendar-prev]").addEventListener("click", () => {
    calendarDate = new Date(calendarDate.getFullYear(), calendarDate.getMonth() - 1, 1);
    renderCalendar();
  });
  root.querySelector("[data-social-calendar-next]").addEventListener("click", () => {
    calendarDate = new Date(calendarDate.getFullYear(), calendarDate.getMonth() + 1, 1);
    renderCalendar();
  });
  searchInput.addEventListener("input", renderPosts);
  platformFilter.addEventListener("change", renderPosts);
  statusFilter.addEventListener("change", renderPosts);
  retryButton.addEventListener("click", () => void loadSocialData());
  setOtherPlatformField();
  void loadSocialData();
  return { canLeave: unsavedGuard.canLeave };
}
