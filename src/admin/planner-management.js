import { getIdToken } from "firebase/auth";
import { getCustomerIdentityEndpoint } from "../components/customer-auth.js";
import { registerJudoAdminServiceWorker } from "../components/pwa-install.js";
import { initializeAdminSelectionMode } from "./selection-mode.js";

const workerIdentityPath = "/v1/customer/identity";
const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const reminderLabels = new Map([
  [0, "At event time"],
  [15, "15 minutes before"],
  [60, "1 hour before"],
]);

function getWorkerEndpoint(path) {
  const identityEndpoint = getCustomerIdentityEndpoint();
  if (typeof identityEndpoint !== "string" || !identityEndpoint.endsWith(workerIdentityPath)) {
    throw new Error("The Planner service is not configured.");
  }
  return `${identityEndpoint.slice(0, -workerIdentityPath.length)}${path}`;
}

async function request(user, path, { method = "GET", body } = {}) {
  const token = await getIdToken(user, true);
  const response = await fetch(getWorkerEndpoint(path), {
    method,
    cache: "no-store",
    credentials: "omit",
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("The Planner service returned an invalid response.");
  }
  if (!response.ok) {
    throw new Error(result?.error || "Planner request failed.");
  }
  return result;
}

function dateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function formatDateTime(timestamp) {
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(timestamp));
}

function toLocalDateTimeValue(timestamp) {
  const localDate = new Date(timestamp - new Date(timestamp).getTimezoneOffset() * 60_000);
  return localDate.toISOString().slice(0, 16);
}

function toLocalDateValue(date) {
  return dateKey(date);
}

function plannerItemFromForm(form) {
  const formData = new FormData(form);
  const startsAtMs = new Date(String(formData.get("startsAt"))).getTime();
  return {
    title: String(formData.get("title") ?? "").trim(),
    notes: String(formData.get("notes") ?? "").trim(),
    startsAtMs,
    reminderLeadMinutes: Number(formData.get("reminderLeadMinutes")),
  };
}

function base64UrlToBytes(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

export function initializePlannerDashboardCalendar(root, { user, onOpenPlanner }) {
  const monthTitle = root.querySelector("[data-planner-overview-month]");
  const calendar = root.querySelector("[data-planner-overview-grid]");
  const dateTitle = root.querySelector("[data-planner-overview-date]");
  const status = root.querySelector("[data-planner-overview-status]");
  const eventList = root.querySelector("[data-planner-overview-events]");
  let items = [];
  let currentMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  let selectedDate = dateKey(new Date());

  function renderItems() {
    const date = new Date(`${selectedDate}T00:00:00`);
    dateTitle.textContent = new Intl.DateTimeFormat("en-IN", { dateStyle: "full" }).format(date);
    const selectedItems = items
      .filter((item) => dateKey(new Date(item.startsAtMs)) === selectedDate)
      .sort((first, second) => first.startsAtMs - second.startsAtMs);
    eventList.replaceChildren();
    for (const item of selectedItems) {
      const row = document.createElement("li");
      const time = document.createElement("time");
      time.dateTime = new Date(item.startsAtMs).toISOString();
      time.textContent = new Intl.DateTimeFormat("en-IN", {
        hour: "numeric",
        minute: "2-digit",
      }).format(new Date(item.startsAtMs));
      const title = document.createElement("strong");
      title.textContent = item.title;
      row.append(time, title);
      if (item.notes) {
        const note = document.createElement("span");
        note.textContent = item.notes;
        row.append(note);
      }
      eventList.append(row);
    }
    status.textContent = selectedItems.length
      ? `${selectedItems.length} Planner item${selectedItems.length === 1 ? "" : "s"}`
      : "No Planner items for this day.";
  }

  function renderCalendar() {
    monthTitle.textContent = new Intl.DateTimeFormat("en-IN", {
      month: "long",
      year: "numeric",
    }).format(currentMonth);
    calendar.replaceChildren();
    for (const weekday of weekdays) {
      const label = document.createElement("span");
      label.className = "planner-weekday";
      label.textContent = weekday;
      calendar.append(label);
    }

    const firstWeekday = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), 1).getDay();
    for (let blank = 0; blank < firstWeekday; blank += 1) {
      const spacer = document.createElement("span");
      spacer.className = "planner-calendar-spacer";
      calendar.append(spacer);
    }
    const daysInMonth = new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 0).getDate();
    for (let day = 1; day <= daysInMonth; day += 1) {
      const date = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), day);
      const key = dateKey(date);
      const itemCount = items.filter((item) => dateKey(new Date(item.startsAtMs)) === key).length;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "planner-calendar-day";
      button.textContent = String(day);
      button.setAttribute("aria-label", itemCount
        ? `${key}, ${itemCount} Planner item${itemCount === 1 ? "" : "s"}`
        : key);
      button.setAttribute("aria-pressed", String(selectedDate === key));
      button.classList.toggle("has-items", itemCount > 0);
      button.classList.toggle("is-selected", selectedDate === key);
      button.classList.toggle("is-today", key === dateKey(new Date()));
      button.addEventListener("click", () => {
        selectedDate = key;
        renderCalendar();
        renderItems();
      });
      calendar.append(button);
    }
  }

  async function loadItems() {
    status.textContent = "Loading shared Planner items…";
    try {
      const result = await request(user, "/v1/admin/planner");
      if (!Array.isArray(result.items)
        || result.items.some((item) => !item
          || typeof item.id !== "string"
          || typeof item.title !== "string"
          || typeof item.notes !== "string"
          || !Number.isSafeInteger(item.startsAtMs))) {
        throw new Error("Planner items returned an invalid response.");
      }
      items = result.items;
      status.dataset.state = "";
      renderCalendar();
      renderItems();
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Planner items could not be loaded.";
      status.dataset.state = "error";
    }
  }

  root.querySelector("[data-planner-overview-prev]").addEventListener("click", () => {
    currentMonth = new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1);
    selectedDate = dateKey(currentMonth);
    renderCalendar();
    renderItems();
  });
  root.querySelector("[data-planner-overview-next]").addEventListener("click", () => {
    currentMonth = new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1);
    selectedDate = dateKey(currentMonth);
    renderCalendar();
    renderItems();
  });
  root.querySelector("[data-planner-open]").addEventListener("click", onOpenPlanner);
  void loadItems();
  return loadItems;
}

export function initializePlannerManagement(root, { user, role }) {
  const isManager = role === "owner" || role === "admin";
  root.innerHTML = `
    <section class="dashboard-card planner-management" aria-labelledby="planner-title">
      <header class="dashboard-card-heading">
        <div><p class="dashboard-eyebrow">JUDO ADMINISTRATION</p><h1 id="planner-title">Planner</h1></div>
      </header>
      <p class="dashboard-data-note">Shared notes and scheduled reminders for authorized admins. Push reminders can arrive while the dashboard is closed when Web Push is configured.</p>
      <p class="commerce-state" data-planner-status role="status" aria-live="polite"></p>
      <div class="planner-layout">
        <section class="planner-calendar-panel" aria-label="Planner calendar">
          <div class="planner-calendar-heading">
            <h2 data-planner-month></h2>
            <div class="planner-calendar-nav">
              <button type="button" data-planner-month-prev aria-label="Previous month">‹</button>
              <button type="button" data-planner-month-next aria-label="Next month">›</button>
            </div>
          </div>
          <div class="planner-calendar-grid" data-planner-calendar></div>
          <button type="button" class="planner-clear-date" data-planner-clear-date>Show all items</button>
        </section>
        <section class="planner-editor-panel">
          <h2 data-planner-form-title>New Planner item</h2>
          <form class="planner-form" data-planner-form>
            <label>Title<input name="title" type="text" maxlength="120" required></label>
            <label>Date and time<input name="startsAt" type="datetime-local" required></label>
            <label>Reminder
              <select name="reminderLeadMinutes">
                <option value="0">At event time</option>
                <option value="15">15 minutes before</option>
                <option value="60">1 hour before</option>
              </select>
            </label>
            <label>Notes<textarea name="notes" rows="4" maxlength="4000" placeholder="Add details or a note for the team"></textarea></label>
            <div class="planner-form-actions">
              <button type="submit" class="dashboard-refresh" data-planner-save>Save item</button>
              <button type="button" class="policy-secondary-button" data-planner-cancel hidden>Cancel edit</button>
            </div>
          </form>
        </section>
      </div>
      <section class="planner-items-panel">
        <div class="dashboard-card-heading planner-panel-heading">
          <div><p class="dashboard-eyebrow">SHARED SCHEDULE</p><h2 data-planner-list-title>Planner items</h2></div>
          ${isManager ? `
            <button type="button" class="social-delete-button" data-planner-delete-mode>Delete</button>
            <div class="admin-selection-toolbar" data-planner-selection-toolbar hidden>
              <label><input type="checkbox" data-planner-select-all> Select All</label>
              <span data-planner-selection-count>0 selected</span>
              <button type="button" class="social-delete-button" data-planner-delete-selected hidden>Delete Selected</button>
              <button type="button" class="policy-secondary-button" data-planner-selection-cancel>Cancel</button>
            </div>
          ` : ""}
        </div>
        <p class="dashboard-empty" data-planner-empty hidden></p>
        <ul class="planner-items" data-planner-items></ul>
      </section>
      <div class="planner-push-controls">
        <button type="button" class="planner-push-button" data-planner-push>Enable push reminders</button>
        <p class="planner-push-status" data-planner-push-status role="status" aria-live="polite"></p>
      </div>
    </section>
  `;

  const status = root.querySelector("[data-planner-status]");
  const pushStatus = root.querySelector("[data-planner-push-status]");
  const form = root.querySelector("[data-planner-form]");
  const formTitle = root.querySelector("[data-planner-form-title]");
  const saveButton = root.querySelector("[data-planner-save]");
  const cancelButton = root.querySelector("[data-planner-cancel]");
  const monthTitle = root.querySelector("[data-planner-month]");
  const calendar = root.querySelector("[data-planner-calendar]");
  const listTitle = root.querySelector("[data-planner-list-title]");
  const empty = root.querySelector("[data-planner-empty]");
  const itemsList = root.querySelector("[data-planner-items]");
  const deleteModeButton = root.querySelector("[data-planner-delete-mode]");
  const deleteSelectedButton = root.querySelector("[data-planner-delete-selected]");
  const pushButton = root.querySelector("[data-planner-push]");
  let items = [];
  let currentMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  let selectedDate = "";
  let editingId = null;
  let pushSubscription = null;
  const selectionMode = isManager
    ? initializeAdminSelectionMode({
      root,
      enterButton: deleteModeButton,
      toolbar: root.querySelector("[data-planner-selection-toolbar]"),
      selectAll: root.querySelector("[data-planner-select-all]"),
      selectedCount: root.querySelector("[data-planner-selection-count]"),
      deleteSelectedButton,
      cancelButton: root.querySelector("[data-planner-selection-cancel]"),
      getVisibleIds: () => items.filter((item) => !selectedDate
        || dateKey(new Date(item.startsAtMs)) === selectedDate)
        .map((item) => item.id),
    })
    : null;

  function setStatus(message, state = "") {
    status.textContent = message;
    status.dataset.state = state;
  }

  function setPushStatus(message, state = "") {
    pushStatus.textContent = message;
    pushStatus.dataset.state = state;
  }

  function renderCalendar() {
    monthTitle.textContent = new Intl.DateTimeFormat("en-IN", {
      month: "long",
      year: "numeric",
    }).format(currentMonth);
    calendar.replaceChildren();
    for (const weekday of weekdays) {
      const label = document.createElement("span");
      label.className = "planner-weekday";
      label.textContent = weekday;
      calendar.append(label);
    }

    const firstWeekday = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), 1).getDay();
    for (let blank = 0; blank < firstWeekday; blank += 1) {
      const spacer = document.createElement("span");
      spacer.className = "planner-calendar-spacer";
      calendar.append(spacer);
    }

    const daysInMonth = new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 0).getDate();
    for (let day = 1; day <= daysInMonth; day += 1) {
      const date = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), day);
      const key = dateKey(date);
      const count = items.filter((item) => dateKey(new Date(item.startsAtMs)) === key).length;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "planner-calendar-day";
      button.textContent = String(day);
      button.setAttribute("aria-label", count ? `${key}, ${count} Planner item(s)` : key);
      button.setAttribute("aria-pressed", String(selectedDate === key));
      button.classList.toggle("has-items", count > 0);
      button.classList.toggle("is-selected", selectedDate === key);
      button.classList.toggle("is-today", key === dateKey(new Date()));
      button.addEventListener("click", () => {
        selectionMode?.cancel();
        selectedDate = selectedDate === key ? "" : key;
        renderCalendar();
        renderItems();
      });
      calendar.append(button);
    }
  }

  function renderItems() {
    const filteredItems = items.filter((item) => !selectedDate
      || dateKey(new Date(item.startsAtMs)) === selectedDate);
    listTitle.textContent = selectedDate ? `Items for ${selectedDate}` : "Planner items";
    itemsList.replaceChildren();
    empty.hidden = filteredItems.length > 0;
    empty.textContent = selectedDate
      ? "No Planner items for this date."
      : "No Planner items yet. Add a note or schedule a reminder.";
    for (const item of filteredItems) {
      const row = document.createElement("li");
      row.className = "planner-item";
      if (isManager) {
        const selection = document.createElement("label");
        selection.className = "planner-item-select admin-selection-cell";
        selection.dataset.adminSelectionCell = "";
        selection.hidden = !selectionMode?.isActive;
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.dataset.adminSelectionItem = item.id;
        checkbox.setAttribute("aria-label", `Select Planner item: ${item.title}`);
        selection.append(checkbox);
        row.append(selection);
      }
      const details = document.createElement("div");
      details.className = "planner-item-details";
      const title = document.createElement("h3");
      title.textContent = item.title;
      const time = document.createElement("time");
      time.dateTime = new Date(item.startsAtMs).toISOString();
      time.textContent = formatDateTime(item.startsAtMs);
      const reminder = document.createElement("small");
      reminder.textContent = reminderLabels.get(item.reminderLeadMinutes) ?? "At event time";
      details.append(title, time, reminder);
      if (item.notes) {
        const notes = document.createElement("p");
        notes.textContent = item.notes;
        details.append(notes);
      }
      const actions = document.createElement("div");
      actions.className = "planner-item-actions";
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "policy-secondary-button";
      edit.textContent = "Edit";
      edit.addEventListener("click", () => {
        editingId = item.id;
        form.elements.title.value = item.title;
        form.elements.notes.value = item.notes;
        form.elements.startsAt.value = toLocalDateTimeValue(item.startsAtMs);
        form.elements.reminderLeadMinutes.value = String(item.reminderLeadMinutes);
        formTitle.textContent = "Edit Planner item";
        saveButton.textContent = "Save changes";
        cancelButton.hidden = false;
        form.elements.title.focus();
      });
      actions.append(edit);
      row.append(details, actions);
      itemsList.append(row);
    }
    selectionMode?.refresh();
  }

  function resetForm() {
    editingId = null;
    form.reset();
    formTitle.textContent = "New Planner item";
    saveButton.textContent = "Save item";
    cancelButton.hidden = true;
    const next = new Date();
    next.setMinutes(Math.ceil((next.getMinutes() + 1) / 15) * 15, 0, 0);
    form.elements.startsAt.value = toLocalDateTimeValue(next.getTime());
    form.elements.reminderLeadMinutes.value = "0";
  }

  async function loadItems() {
    setStatus("Loading shared Planner items...");
    try {
      const result = await request(user, "/v1/admin/planner");
      if (!Array.isArray(result.items)
        || result.items.some((item) => !item
          || typeof item.id !== "string"
          || typeof item.title !== "string"
          || typeof item.notes !== "string"
          || !Number.isSafeInteger(item.startsAtMs)
          || !reminderLabels.has(item.reminderLeadMinutes))) {
        throw new Error("Planner items returned an invalid response.");
      }
      items = result.items;
      selectionMode?.cancel();
      renderCalendar();
      renderItems();
      setStatus("");
      return true;
    } catch (error) {
      selectionMode?.cancel();
      setStatus(error instanceof Error ? error.message : "Planner items could not be loaded.", "error");
      return false;
    }
  }

  async function deleteSelectedItems(itemIds) {
    if (!itemIds.length || !selectionMode) return;
    if (!window.confirm(`Permanently delete ${itemIds.length} selected Planner item${itemIds.length === 1 ? "" : "s"}? This cannot be undone.`)) {
      return;
    }
    if (deleteSelectedButton) deleteSelectedButton.disabled = true;
    setStatus("Deleting Planner items...");
    try {
      for (let offset = 0; offset < itemIds.length; offset += 50) {
        const batchIds = itemIds.slice(offset, offset + 50);
        const result = await request(user, "/v1/admin/planner", {
          method: "DELETE",
          body: { ids: batchIds },
        });
        if (result.deleted !== batchIds.length) {
          throw new Error("Not all Planner items were deleted.");
        }
      }
      selectionMode?.cancel();
      if (itemIds.includes(editingId)) resetForm();
      const refreshed = await loadItems();
      if (refreshed) {
        setStatus(`${itemIds.length} Planner item${itemIds.length === 1 ? "" : "s"} deleted.`, "success");
      } else {
        setStatus("Planner items were deleted, but the updated list could not be loaded.", "error");
      }
    } catch (error) {
      selectionMode?.cancel();
      await loadItems();
      setStatus(error instanceof Error ? error.message : "Planner items could not be deleted.", "error");
    } finally {
      if (deleteSelectedButton) deleteSelectedButton.disabled = false;
    }
  }

  async function configurePush() {
    if (!window.isSecureContext || !("serviceWorker" in navigator) || !("PushManager" in window)) {
      setPushStatus("This browser cannot receive push notifications. Use a secure browser context.", "error");
      return;
    }
    pushButton.disabled = true;
    setPushStatus("Checking Web Push configuration...");
    try {
      const config = await request(user, "/v1/admin/push/config");
      if (typeof config.publicKey !== "string") {
        throw new Error("Web Push configuration is incomplete.");
      }
      const registration = await registerJudoAdminServiceWorker();
      if (!registration) {
        throw new Error("The JUDO Admin service worker could not be registered.");
      }
      if (Notification.permission === "denied") {
        throw new Error("Notifications are blocked by this browser. Allow them in browser settings first.");
      }
      if (Notification.permission !== "granted") {
        const permission = await Notification.requestPermission();
        if (permission !== "granted") {
          throw new Error("Notification permission was not granted.");
        }
      }
      pushSubscription = await registration.pushManager.getSubscription();
      if (!pushSubscription) {
        pushSubscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: base64UrlToBytes(config.publicKey),
        });
      }
      await request(user, "/v1/admin/push-subscriptions", {
        method: "POST",
        body: pushSubscription.toJSON(),
      });
      const legacyRegistration = await navigator.serviceWorker.getRegistration("/");
      const legacySubscription = await legacyRegistration?.pushManager.getSubscription() ?? null;
      if (legacySubscription && legacySubscription.endpoint !== pushSubscription.endpoint) {
        await request(user, "/v1/admin/push-subscriptions", {
          method: "DELETE",
          body: { endpoint: legacySubscription.endpoint },
        });
        await legacySubscription.unsubscribe();
      }
      pushButton.textContent = "Disable push reminders";
      setPushStatus("Push reminders are enabled for this browser.", "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Push reminders could not be enabled.";
      setPushStatus(message === "Web Push is not configured on this Worker."
        ? "Push reminders need Web Push credentials configured on the Worker. Bell notifications are still available."
        : message, "error");
    } finally {
      pushButton.disabled = false;
    }
  }

  async function disablePush() {
    pushButton.disabled = true;
    try {
      const registrations = await Promise.all([
        navigator.serviceWorker.getRegistration("/admin.html"),
        navigator.serviceWorker.getRegistration("/"),
      ]);
      const uniqueRegistrations = [...new Map(registrations
        .filter((registration) => registration !== undefined)
        .map((registration) => [registration.scope, registration])).values()];
      const subscriptions = await Promise.all(uniqueRegistrations.map((registration) => registration.pushManager.getSubscription()));
      const uniqueSubscriptions = [...new Map([
        ...subscriptions.filter((subscription) => subscription !== null),
        ...(pushSubscription ? [pushSubscription] : []),
      ].map((subscription) => [subscription.endpoint, subscription])).values()];
      if (uniqueSubscriptions.length === 0) {
        pushButton.textContent = "Enable push reminders";
        setPushStatus("Push reminders are not enabled in this browser.");
        return;
      }
      for (const subscription of uniqueSubscriptions) {
        await request(user, "/v1/admin/push-subscriptions", {
          method: "DELETE",
          body: { endpoint: subscription.endpoint },
        });
        await subscription.unsubscribe();
      }
      pushSubscription = null;
      pushButton.textContent = "Enable push reminders";
      setPushStatus("Push reminders are disabled for this browser.", "success");
    } catch (error) {
      setPushStatus(error instanceof Error ? error.message : "Push reminders could not be disabled.", "error");
    } finally {
      pushButton.disabled = false;
    }
  }

  if (!isManager) {
    setStatus("Only owners and administrators can access the shared Planner.", "error");
    form.hidden = true;
    pushButton.hidden = true;
    return;
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const payload = plannerItemFromForm(form);
    if (!payload.title || !Number.isSafeInteger(payload.startsAtMs) || !reminderLabels.has(payload.reminderLeadMinutes)) {
      setStatus("Enter a title and valid date and time.", "error");
      return;
    }
    saveButton.disabled = true;
    setStatus(editingId ? "Saving Planner changes..." : "Adding Planner item...");
    try {
      await request(user, editingId ? `/v1/admin/planner/${editingId}` : "/v1/admin/planner", {
        method: editingId ? "PUT" : "POST",
        body: payload,
      });
      resetForm();
      await loadItems();
      setStatus("Planner item saved.", "success");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Planner item could not be saved.", "error");
    } finally {
      saveButton.disabled = false;
    }
  });

  cancelButton.addEventListener("click", resetForm);
  deleteSelectedButton?.addEventListener("click", () => {
    void deleteSelectedItems(selectionMode.getSelectedIds());
  });
  root.querySelector("[data-planner-month-prev]").addEventListener("click", () => {
    currentMonth = new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1);
    renderCalendar();
  });
  root.querySelector("[data-planner-month-next]").addEventListener("click", () => {
    currentMonth = new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1);
    renderCalendar();
  });
  root.querySelector("[data-planner-clear-date]").addEventListener("click", () => {
    selectionMode?.cancel();
    selectedDate = "";
    renderCalendar();
    renderItems();
  });
  pushButton.addEventListener("click", () => {
    if (pushButton.textContent.startsWith("Disable")) {
      void disablePush();
    } else {
      void configurePush();
    }
  });

  resetForm();
  renderCalendar();
  void loadItems();
}
