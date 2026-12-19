import { initializeAdminSelectionMode } from "./selection-mode.js";

const ticketStatuses = [
  ["open", "Open"],
  ["in_progress", "In Progress"],
  ["waiting_for_customer", "Waiting for Customer"],
  ["resolved", "Resolved"],
  ["closed", "Closed"],
];
const ticketPriorities = [
  ["low", "Low"],
  ["medium", "Medium"],
  ["high", "High"],
  ["urgent", "Urgent"],
];
const ticketCategories = [
  ["account", "Account"],
  ["subscription", "Subscription"],
  ["payment", "Payment"],
  ["game", "Game"],
  ["technical", "Technical issue"],
  ["other", "Other"],
];

function formatMessageDate(value) {
  const serialized = typeof value === "string" && !value.includes("T")
    ? `${value.replace(" ", "T")}Z`
    : value;
  const date = new Date(serialized);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date)
    : "Date unavailable";
}

function getLabel(options, value) {
  return options.find(([key]) => key === value)?.[1] ?? value;
}

function makeTag(text, kind) {
  const tag = document.createElement("span");
  tag.className = `support-ticket-tag support-ticket-tag--${kind}`;
  tag.textContent = text;
  return tag;
}

function createMessageCard(message, isManager, openTicket) {
  const item = document.createElement("li");
  item.className = "support-message-card";

  const heading = document.createElement("div");
  heading.className = "support-message-heading";
  const subject = document.createElement("h2");
  subject.textContent = message.subject;
  const time = document.createElement("time");
  time.dateTime = message.createdAt;
  time.textContent = formatMessageDate(message.createdAt);
  if (isManager) {
    const selection = document.createElement("label");
    selection.className = "support-message-select admin-selection-cell";
    selection.dataset.adminSelectionCell = "";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.dataset.adminSelectionItem = message.id;
    checkbox.setAttribute("aria-label", `Select support request: ${message.subject}`);
    selection.append(checkbox);
    heading.append(selection);
  }
  heading.append(subject, time);

  const identity = document.createElement("p");
  identity.className = "support-ticket-identity";
  const name = document.createElement("strong");
  name.textContent = message.customerName || "Customer name not provided";
  const email = document.createElement("a");
  email.className = "support-message-email";
  email.href = `mailto:${encodeURIComponent(message.customerEmail)}?subject=${encodeURIComponent(`Re: ${message.subject}`)}`;
  email.textContent = message.customerEmail;
  identity.append(name, email);

  const tags = document.createElement("div");
  tags.className = "support-ticket-tags";
  tags.append(
    makeTag(getLabel(ticketCategories, message.category), "category"),
    makeTag(getLabel(ticketPriorities, message.priority), `priority-${message.priority}`),
    makeTag(getLabel(ticketStatuses, message.status), `status-${message.status}`),
  );
  const body = document.createElement("p");
  body.className = "support-message-body";
  body.textContent = message.message;
  const footer = document.createElement("div");
  footer.className = "support-ticket-footer";
  const assigned = document.createElement("span");
  assigned.textContent = message.assignedTo ? `Assigned to ${message.assignedTo}` : "Unassigned";
  const openButton = document.createElement("button");
  openButton.className = "policy-secondary-button";
  openButton.type = "button";
  openButton.textContent = "View conversation";
  openButton.addEventListener("click", () => void openTicket(message.id));
  footer.append(assigned, openButton);

  item.append(heading, identity, tags, body, footer);
  return item;
}

function appendConversationEntry(list, entry) {
  const item = document.createElement("li");
  item.className = `support-conversation-entry${entry.visibility === "internal" ? " is-internal" : ""}`;
  const header = document.createElement("div");
  header.className = "support-conversation-entry-heading";
  const author = document.createElement("strong");
  author.textContent = entry.visibility === "internal"
    ? `Internal note · ${entry.authorEmail || entry.authorRole}`
    : `${entry.authorRole === "customer" ? "Customer" : "JUDO Support"} · ${entry.authorEmail || ""}`;
  const time = document.createElement("time");
  time.dateTime = entry.createdAt;
  time.textContent = formatMessageDate(entry.createdAt);
  header.append(author, time);

  const body = document.createElement("p");
  body.textContent = entry.body;
  item.append(header, body);
  if (entry.visibility === "public" && entry.deliveryStatus) {
    const delivery = document.createElement("span");
    delivery.className = `support-conversation-delivery is-${entry.deliveryStatus}`;
    delivery.textContent = {
      pending: "Email pending",
      sent: "Accepted by email provider",
      failed: "Email failed",
    }[entry.deliveryStatus] ?? "Email status unknown";
    item.append(delivery);
  }
  list.append(item);
}

export function initializeSupportMessagesManagement(root, {
  loadMessages,
  loadMessage,
  updateMessage,
  addConversationEntry,
  sendCustomerSupportReply,
  deleteMessages,
  role,
  user,
}) {
  const isManager = role === "owner" || role === "admin";
  root.innerHTML = `
    <section class="dashboard-content support-messages-management" aria-labelledby="support-messages-title">
      <header class="dashboard-heading">
        <div>
          <p class="dashboard-eyebrow">GAME MANAGEMENT</p>
          <h1 id="support-messages-title">Customer Support</h1>
          <p class="dashboard-subtitle">Manage customer requests, conversations, priorities and follow-ups.</p>
        </div>
        <div class="dashboard-filters">
          ${isManager ? `
            <button type="button" class="social-delete-button" data-support-messages-delete-mode>Delete</button>
            <div class="admin-selection-toolbar" data-support-messages-selection-toolbar hidden>
              <label><input type="checkbox" data-support-messages-select-all> Select All</label>
              <span data-support-messages-selection-count>0 selected</span>
              <button type="button" class="social-delete-button" data-support-messages-delete-selected hidden>Delete Selected</button>
              <button type="button" class="policy-secondary-button" data-support-messages-selection-cancel>Cancel</button>
            </div>
          ` : ""}
          <button class="dashboard-refresh" type="button" data-support-messages-refresh>Refresh requests</button>
        </div>
      </header>
      <form class="support-ticket-filters" data-support-ticket-filters>
        <label>Search
          <input type="search" name="search" maxlength="120" placeholder="Name, email, subject or message">
        </label>
        <label>Status
          <select name="status">
            <option value="">All statuses</option>
            ${ticketStatuses.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}
          </select>
        </label>
        <label>Category
          <select name="category">
            <option value="">All categories</option>
            ${ticketCategories.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}
          </select>
        </label>
        <label>Priority
          <select name="priority">
            <option value="">All priorities</option>
            ${ticketPriorities.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}
          </select>
        </label>
        <button class="policy-secondary-button" type="submit">Apply filters</button>
      </form>
      <p class="commerce-state" data-support-messages-status role="status" aria-live="polite"></p>
      <p class="dashboard-empty" data-support-messages-empty hidden>No customer support requests match these filters.</p>
      <ul class="support-message-list" data-support-messages-list></ul>
      <dialog class="support-ticket-dialog" data-support-ticket-dialog aria-labelledby="support-ticket-title">
        <section class="support-ticket-panel">
          <header class="support-ticket-dialog-header">
            <div>
              <p class="dashboard-eyebrow">CUSTOMER SUPPORT REQUEST</p>
              <h2 id="support-ticket-title" data-support-ticket-title></h2>
            </div>
            <button class="policy-secondary-button" type="button" data-support-ticket-close>Close</button>
          </header>
          <p class="commerce-state" data-support-ticket-status role="status" aria-live="polite"></p>
          <div class="support-ticket-customer" data-support-ticket-customer></div>
          <div class="support-ticket-controls">
            <label>Status
              <select data-support-ticket-status-select ${isManager ? "" : "disabled"}>
                ${ticketStatuses.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}
              </select>
            </label>
            <label>Priority
              <select data-support-ticket-priority-select ${isManager ? "" : "disabled"}>
                ${ticketPriorities.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}
              </select>
            </label>
            <label>Assigned admin email
              <input type="email" maxlength="254" data-support-ticket-assignee ${isManager ? "" : "disabled"}>
            </label>
            ${isManager ? '<button class="policy-secondary-button" type="button" data-support-ticket-assign-me>Assign to me</button>' : ""}
            ${isManager ? '<button class="policy-secondary-button" type="button" data-support-ticket-save>Save changes</button>' : ""}
          </div>
          <section class="support-ticket-original" aria-label="Original customer message">
            <h3>Original message</h3>
            <p data-support-ticket-original></p>
          </section>
          <section class="support-ticket-conversation" aria-labelledby="support-ticket-conversation-title">
            <h3 id="support-ticket-conversation-title">Conversation history</h3>
            <ol class="support-conversation-list" data-support-ticket-conversation></ol>
          </section>
          ${isManager ? `
            <form class="support-ticket-reply-form" data-support-ticket-reply-form>
              <label>Message type
                <select name="visibility">
                  <option value="public">Reply to customer by email</option>
                  <option value="internal">Internal note (not emailed)</option>
                </select>
              </label>
              <label>Reply or internal note
                <textarea name="body" rows="5" maxlength="4000" required></textarea>
              </label>
              <button class="dashboard-refresh" type="submit" data-support-ticket-send>Save and send</button>
            </form>
          ` : ""}
        </section>
      </dialog>
    </section>
  `;

  const status = root.querySelector("[data-support-messages-status]");
  const empty = root.querySelector("[data-support-messages-empty]");
  const list = root.querySelector("[data-support-messages-list]");
  const refreshButton = root.querySelector("[data-support-messages-refresh]");
  const filterForm = root.querySelector("[data-support-ticket-filters]");
  const filterInputs = [...filterForm.querySelectorAll("input, select")];
  const deleteModeButton = root.querySelector("[data-support-messages-delete-mode]");
  const deleteSelectedButton = root.querySelector("[data-support-messages-delete-selected]");
  const ticketDialog = root.querySelector("[data-support-ticket-dialog]");
  const ticketTitle = root.querySelector("[data-support-ticket-title]");
  const ticketStatus = root.querySelector("[data-support-ticket-status]");
  const ticketCustomer = root.querySelector("[data-support-ticket-customer]");
  const ticketOriginal = root.querySelector("[data-support-ticket-original]");
  const conversationList = root.querySelector("[data-support-ticket-conversation]");
  const ticketStatusSelect = root.querySelector("[data-support-ticket-status-select]");
  const ticketPrioritySelect = root.querySelector("[data-support-ticket-priority-select]");
  const ticketAssignee = root.querySelector("[data-support-ticket-assignee]");
  const ticketSaveButton = root.querySelector("[data-support-ticket-save]");
  const ticketReplyForm = root.querySelector("[data-support-ticket-reply-form]");
  const ticketReplySubmit = root.querySelector("[data-support-ticket-send]");
  let messages = [];
  let selectedTicket = null;
  let filterTimer = 0;
  let loadSequence = 0;
  const selectionMode = isManager
    ? initializeAdminSelectionMode({
      root,
      enterButton: deleteModeButton,
      toolbar: root.querySelector("[data-support-messages-selection-toolbar]"),
      selectAll: root.querySelector("[data-support-messages-select-all]"),
      selectedCount: root.querySelector("[data-support-messages-selection-count]"),
      deleteSelectedButton,
      cancelButton: root.querySelector("[data-support-messages-selection-cancel]"),
      getVisibleIds: () => messages.map((message) => message.id),
    })
    : null;

  function getFilters() {
    return Object.fromEntries(filterInputs.map((input) => [input.name, input.value.trim()]));
  }

  async function refresh() {
    const sequence = ++loadSequence;
    selectionMode?.cancel();
    refreshButton.disabled = true;
    status.dataset.state = "";
    status.textContent = "Loading customer support requests...";
    empty.hidden = true;
    list.replaceChildren();
    try {
      const result = await loadMessages(getFilters());
      if (sequence !== loadSequence) return false;
      if (!Array.isArray(result.messages)
        || result.messages.some((message) => !message
          || typeof message.id !== "string"
          || typeof message.customerEmail !== "string"
          || typeof message.subject !== "string"
          || typeof message.message !== "string"
          || typeof message.createdAt !== "string"
          || typeof message.category !== "string"
          || typeof message.priority !== "string"
          || typeof message.status !== "string")) {
        throw new Error("Customer support returned an invalid response.");
      }

      messages = result.messages;
      for (const message of result.messages) {
        list.append(createMessageCard(message, isManager, openTicket));
      }
      selectionMode?.refresh();
      empty.hidden = result.messages.length > 0;
      status.textContent = result.messages.length
        ? `Showing ${result.messages.length} customer support request${result.messages.length === 1 ? "" : "s"}.`
        : "";
      return true;
    } catch (error) {
      if (sequence !== loadSequence) return false;
      console.error("Could not load JUDO customer support requests.", error);
      messages = [];
      selectionMode?.cancel();
      status.dataset.state = "error";
      status.textContent = error instanceof Error ? error.message : "Customer support requests could not be loaded.";
      return false;
    } finally {
      if (sequence === loadSequence) refreshButton.disabled = false;
    }
  }

  function setTicketStatus(message, state = "") {
    ticketStatus.dataset.state = state;
    ticketStatus.textContent = message;
  }

  function renderConversation(ticket, entries) {
    conversationList.replaceChildren();
    appendConversationEntry(conversationList, {
      id: ticket.id,
      authorRole: "customer",
      authorEmail: ticket.customerEmail,
      visibility: "public",
      body: ticket.message,
      createdAt: ticket.createdAt,
      deliveryStatus: null,
    });
    for (const entry of entries) appendConversationEntry(conversationList, entry);
  }

  async function openTicket(id) {
    setTicketStatus("Loading request and conversation history...");
    try {
      const result = await loadMessage(id);
      if (!result?.ticket || !Array.isArray(result.conversation)) {
        throw new Error("Customer support returned invalid request details.");
      }
      selectedTicket = result.ticket;
      ticketTitle.textContent = selectedTicket.subject;
      ticketCustomer.replaceChildren();
      const name = document.createElement("strong");
      name.textContent = selectedTicket.customerName || "Customer name not provided";
      const email = document.createElement("a");
      email.href = `mailto:${encodeURIComponent(selectedTicket.customerEmail)}`;
      email.textContent = selectedTicket.customerEmail;
      const uid = document.createElement("span");
      uid.textContent = selectedTicket.uid ? `User ID: ${selectedTicket.uid}` : "Guest request";
      const category = document.createElement("span");
      category.textContent = `Category: ${getLabel(ticketCategories, selectedTicket.category)}`;
      ticketCustomer.append(name, email, uid, category);
      ticketOriginal.textContent = selectedTicket.message;
      ticketStatusSelect.value = selectedTicket.status;
      ticketPrioritySelect.value = selectedTicket.priority;
      ticketAssignee.value = selectedTicket.assignedTo || "";
      renderConversation(selectedTicket, result.conversation);
      if (ticketReplyForm) ticketReplyForm.reset();
      setTicketStatus("");
      if (!ticketDialog.open) ticketDialog.showModal();
    } catch (error) {
      console.error("Could not load JUDO customer support conversation.", error);
      setTicketStatus(error instanceof Error ? error.message : "The support request could not be opened.", "error");
    }
  }

  async function saveTicketChanges() {
    if (!selectedTicket || typeof updateMessage !== "function") return;
    const assignedTo = ticketAssignee.value.trim();
    if (assignedTo && !ticketAssignee.checkValidity()) {
      ticketAssignee.reportValidity();
      return;
    }
    ticketSaveButton.disabled = true;
    setTicketStatus("Saving request changes...");
    try {
      await updateMessage(selectedTicket.id, {
        status: ticketStatusSelect.value,
        priority: ticketPrioritySelect.value,
        assignedTo: assignedTo || null,
      });
      await openTicket(selectedTicket.id);
      setTicketStatus("Request changes saved.", "success");
      await refresh();
    } catch (error) {
      console.error("Could not update JUDO support request.", error);
      setTicketStatus(error instanceof Error ? error.message : "Request changes could not be saved.", "error");
    } finally {
      ticketSaveButton.disabled = false;
    }
  }

  async function submitConversationEntry(event) {
    event.preventDefault();
    if (!selectedTicket || typeof addConversationEntry !== "function") return;
    const formData = new FormData(ticketReplyForm);
    const visibility = String(formData.get("visibility") ?? "");
    const body = String(formData.get("body") ?? "").trim();
    if (!body || body.length > 4_000) {
      setTicketStatus("Enter a reply or internal note of up to 4,000 characters.", "error");
      return;
    }

    ticketReplySubmit.disabled = true;
    setTicketStatus(visibility === "internal" ? "Saving internal note..." : "Saving reply...");
    let entry;
    try {
      const result = await addConversationEntry(selectedTicket.id, { visibility, body });
      entry = result?.entry;
      if (!entry || typeof entry.id !== "string") {
        throw new Error("The support conversation returned an invalid entry.");
      }
    } catch (error) {
      console.error("Could not save JUDO support conversation entry.", error);
      setTicketStatus(error instanceof Error ? error.message : "The conversation entry could not be saved.", "error");
      ticketReplySubmit.disabled = false;
      return;
    }

    let completionMessage = "Internal note saved. It was not emailed to the customer.";
    let completionState = "success";
    if (visibility === "public") {
      try {
        if (typeof sendCustomerSupportReply !== "function") {
          throw new Error("Customer support email replies are not configured.");
        }
        const result = await sendCustomerSupportReply({
          ticketId: selectedTicket.id,
          replyId: entry.id,
          recipientEmail: selectedTicket.customerEmail,
          customerName: selectedTicket.customerName || "",
          subject: `Re: ${selectedTicket.subject}`,
          message: body,
        });
        if (result?.sent !== true) throw new Error("The email provider did not confirm acceptance of this reply.");
        try {
          await updateMessage(selectedTicket.id, { replyId: entry.id, deliveryStatus: "sent" });
          completionMessage = result.auditRecorded === false
            ? "Reply accepted by the email provider, but its email audit event could not be recorded."
            : "Reply accepted by the email provider and saved in the conversation.";
          completionState = result.auditRecorded === false ? "error" : "success";
        } catch (deliveryError) {
          console.error("Could not record provider acceptance for a support reply.", deliveryError);
          completionMessage = "The email provider accepted the reply, but its delivery status could not be recorded. Check the conversation history.";
          completionState = "error";
        }
      } catch (error) {
        console.error("Customer support reply could not be emailed.", error);
        try {
          await updateMessage(selectedTicket.id, {
            replyId: entry.id,
            deliveryStatus: "failed",
            status: "in_progress",
          });
          completionMessage = `Reply saved in the conversation, but email failed: ${error instanceof Error ? error.message : "Unknown email error"}`;
          completionState = "error";
        } catch (deliveryError) {
          console.error("Could not record support reply email status.", deliveryError);
          completionMessage = "Reply saved, but its email delivery status could not be recorded. Check the email events and retry.";
          completionState = "error";
        }
      }
    }

    ticketReplyForm.reset();
    await openTicket(selectedTicket.id);
    setTicketStatus(completionMessage, completionState);
    await refresh();
    ticketReplySubmit.disabled = false;
  }

  async function removeMessages(ids) {
    if (typeof deleteMessages !== "function" || !ids.length) return;
    if (!window.confirm(`Permanently delete ${ids.length} selected support request${ids.length === 1 ? "" : "s"} and their conversation history? This cannot be undone.`)) {
      return;
    }
    if (deleteSelectedButton) deleteSelectedButton.disabled = true;
    status.dataset.state = "";
    status.textContent = "Deleting support requests...";
    try {
      let deleted = 0;
      for (let offset = 0; offset < ids.length; offset += 50) {
        const result = await deleteMessages(ids.slice(offset, offset + 50));
        if (result.deleted !== Math.min(50, ids.length - offset)) {
          throw new Error("Not all selected support requests were deleted.");
        }
        deleted += result.deleted;
      }
      selectionMode?.cancel();
      if (!await refresh()) return;
      status.dataset.state = "success";
      status.textContent = `${deleted} support request${deleted === 1 ? "" : "s"} deleted.`;
    } catch (error) {
      console.error("Could not delete JUDO support requests.", error);
      selectionMode?.cancel();
      await refresh();
      status.dataset.state = "error";
      status.textContent = error instanceof Error ? error.message : "Support requests could not be deleted.";
    } finally {
      if (deleteSelectedButton) deleteSelectedButton.disabled = false;
    }
  }

  filterForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void refresh();
  });
  filterInputs.forEach((input) => {
    input.addEventListener("input", () => {
      window.clearTimeout(filterTimer);
      filterTimer = window.setTimeout(() => void refresh(), 250);
    });
    input.addEventListener("change", () => void refresh());
  });
  refreshButton.addEventListener("click", () => void refresh());
  root.querySelector("[data-support-ticket-close]").addEventListener("click", () => ticketDialog.close());
  ticketSaveButton?.addEventListener("click", () => void saveTicketChanges());
  root.querySelector("[data-support-ticket-assign-me]")?.addEventListener("click", () => {
    ticketAssignee.value = user?.email || "";
  });
  ticketReplyForm?.addEventListener("submit", (event) => void submitConversationEntry(event));
  deleteSelectedButton?.addEventListener("click", () => {
    void removeMessages(selectionMode.getSelectedIds());
  });
  void refresh();
}
