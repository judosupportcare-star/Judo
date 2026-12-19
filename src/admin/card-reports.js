import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  serverTimestamp,
  writeBatch,
} from "firebase/firestore";
import { db } from "../components/firestore.js";
import { initializeAdminSelectionMode } from "./selection-mode.js";

const reasons = [
  "Incorrect or confusing question",
  "Inappropriate content",
  "Typo or grammatical mistake",
  "Repeated question",
  "Suggestion to improve this card",
  "Something else",
];
const statuses = [
  ["new", "New"],
  ["reviewing", "Reviewing"],
  ["resolved", "Resolved"],
  ["dismissed", "Dismissed"],
];
const statusLabels = new Map(statuses);
const dateTimeFormatter = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

function timestampDate(value) {
  if (value && typeof value.toDate === "function") {
    const date = value.toDate();
    return date instanceof Date && Number.isFinite(date.getTime()) ? date : null;
  }
  return null;
}

function formatDate(value) {
  const date = timestampDate(value);
  return date ? dateTimeFormatter.format(date) : "—";
}

function localDateValue(value) {
  const date = timestampDate(value);
  if (!date) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function normalizeReport(id, data) {
  const hasCardContext = data
    && typeof data.cardId === "string"
    && typeof data.cardNumber === "number"
    && Number.isSafeInteger(data.cardNumber)
    && data.cardNumber >= 1
    && ["Truth", "Dare"].includes(data.category)
    && typeof data.cardContent === "string"
    && data.cardContent.length > 0;
  const hasNoCardContext = data
    && data.cardId === null
    && data.cardNumber === null
    && data.category === null
    && data.cardContent === null;
  if (!data
    || data.reportId !== id
    || (!hasCardContext && !hasNoCardContext)
    || !reasons.includes(data.reason)
    || typeof data.comment !== "string"
    || typeof data.customerId !== "string"
    || typeof data.customerName !== "string"
    || typeof data.gameId !== "string"
    || !statusLabels.has(data.status)
    || !timestampDate(data.submittedAt)) {
    return null;
  }
  return { id, ...data };
}

function appendText(parent, tagName, className, value) {
  const element = document.createElement(tagName);
  if (className) element.className = className;
  element.textContent = value;
  parent.append(element);
  return element;
}

export function initializeCardReports(root, { role, user, onCountsChange = () => {} }) {
  const isManager = role === "owner" || role === "admin";
  root.innerHTML = `
    <div class="card-report-dashboard">
      <p class="commerce-state" data-card-report-status role="status" aria-live="polite"></p>
      <div class="card-report-metrics" data-card-report-metrics></div>
      <section class="dashboard-card card-report-most-card">
        <div class="dashboard-card-heading">
          <div><p class="dashboard-eyebrow">CARD-LEVEL TRACKING</p><h2>Most reported cards</h2></div>
        </div>
        <ul class="card-report-most-list" data-card-report-most-list></ul>
      </section>
      <section class="dashboard-card">
        <div class="dashboard-card-heading">
          <div><p class="dashboard-eyebrow">CUSTOMER FEEDBACK</p><h2>Card reports</h2></div>
          <div class="dashboard-filters">
            ${isManager ? `
              <button type="button" class="social-delete-button" data-report-delete-mode>Delete</button>
              <div class="admin-selection-toolbar" data-report-selection-toolbar hidden>
                <label><input type="checkbox" data-report-select-all> Select All</label>
                <span data-report-selection-count>0 selected</span>
                <button type="button" class="social-delete-button" data-report-delete-selected hidden>Delete Selected</button>
                <button type="button" class="policy-secondary-button" data-report-selection-cancel>Cancel</button>
              </div>
            ` : ""}
            <button type="button" class="dashboard-refresh" data-card-report-refresh>Refresh</button>
          </div>
        </div>
        <div class="card-report-filters">
          <label>Search reports<input type="search" data-report-search placeholder="Card, customer, issue or report ID"></label>
          <label>Card number<input type="number" min="1" step="1" data-report-card-number placeholder="Any card"></label>
          <label>Category<select data-report-category><option value="">All categories</option><option value="Truth">Truth</option><option value="Dare">Dare</option></select></label>
          <label>Issue type<select data-report-reason><option value="">All issue types</option>${reasons.map((reason) => `<option>${reason}</option>`).join("")}</select></label>
          <label>Status<select data-report-status><option value="">All statuses</option>${statuses.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select></label>
          <label>Submitted from<input type="date" data-report-date-from></label>
          <label>Submitted to<input type="date" data-report-date-to></label>
        </div>
        <p class="card-report-filter-note" data-report-card-filter-note hidden></p>
        <div class="dashboard-table-wrap">
          <table class="dashboard-table card-report-table">
            <thead><tr>${isManager ? '<th class="admin-selection-cell" data-admin-selection-cell hidden scope="col"><span class="visually-hidden">Select report</span></th>' : ""}<th>Report ID</th><th>Card number</th><th>Category</th><th>Issue type</th><th>Customer</th><th>Submitted</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody data-card-report-rows></tbody>
          </table>
        </div>
        <p class="dashboard-empty" data-card-report-empty hidden></p>
      </section>
      <dialog class="customer-profile-dialog card-report-detail-dialog" data-card-report-detail aria-labelledby="card-report-detail-title">
        <section class="customer-profile-panel card-report-detail-panel">
          <button type="button" class="policy-dialog-close" data-report-detail-close aria-label="Close report details">×</button>
          <p class="dashboard-eyebrow">CARD REPORT</p>
          <h2 id="card-report-detail-title" data-report-detail-title></h2>
          <dl class="card-report-detail-grid">
            <div><dt>Report ID</dt><dd data-report-detail-id></dd></div>
            <div><dt>Permanent Card ID</dt><dd data-report-detail-card-id></dd></div>
            <div><dt>Category</dt><dd data-report-detail-category></dd></div>
            <div><dt>Issue type</dt><dd data-report-detail-reason></dd></div>
            <div><dt>Customer</dt><dd data-report-detail-customer></dd></div>
            <div><dt>Customer ID</dt><dd data-report-detail-customer-id></dd></div>
            <div><dt>Game/session ID</dt><dd data-report-detail-game-id></dd></div>
            <div><dt>Submitted</dt><dd data-report-detail-submitted></dd></div>
            <div><dt>Current status</dt><dd data-report-detail-status></dd></div>
            <div><dt>Last status change</dt><dd data-report-detail-updated></dd></div>
          </dl>
          <section class="card-report-detail-content">
            <h3>Reported card content</h3>
            <p data-report-detail-content></p>
          </section>
          <section class="card-report-detail-content">
            <h3>Customer comments</h3>
            <p data-report-detail-comment></p>
          </section>
          <section class="card-report-history">
            <h3>Status history</h3>
            <ol data-report-detail-history></ol>
          </section>
          <p class="commerce-state" data-report-detail-status-message role="status" aria-live="polite"></p>
          <div class="card-report-status-actions" data-report-status-actions ${isManager ? "" : "hidden"}>
            <button type="button" class="policy-secondary-button" data-report-set-status="new">Mark as New</button>
            <button type="button" class="policy-secondary-button" data-report-set-status="reviewing">Mark as Reviewing</button>
            <button type="button" class="policy-secondary-button" data-report-set-status="resolved">Mark as Resolved</button>
            <button type="button" class="policy-secondary-button" data-report-set-status="dismissed">Dismiss Report</button>
          </div>
        </section>
      </dialog>
    </div>
  `;

  const statusMessage = root.querySelector("[data-card-report-status]");
  const metrics = root.querySelector("[data-card-report-metrics]");
  const mostList = root.querySelector("[data-card-report-most-list]");
  const rows = root.querySelector("[data-card-report-rows]");
  const empty = root.querySelector("[data-card-report-empty]");
  const detailDialog = root.querySelector("[data-card-report-detail]");
  const detailStatusMessage = root.querySelector("[data-report-detail-status-message]");
  const detailHistory = root.querySelector("[data-report-detail-history]");
  const searchInput = root.querySelector("[data-report-search]");
  const cardNumberInput = root.querySelector("[data-report-card-number]");
  const categoryFilter = root.querySelector("[data-report-category]");
  const reasonFilter = root.querySelector("[data-report-reason]");
  const statusFilter = root.querySelector("[data-report-status]");
  const dateFromFilter = root.querySelector("[data-report-date-from]");
  const dateToFilter = root.querySelector("[data-report-date-to]");
  const cardFilterNote = root.querySelector("[data-report-card-filter-note]");
  const deleteModeButton = root.querySelector("[data-report-delete-mode]");
  const deleteSelectedReportsButton = root.querySelector("[data-report-delete-selected]");
  let reports = [];
  let reportById = new Map();
  let cardIdFilter = "";
  let currentReport = null;
  let updating = false;
  let loaded = false;
  const selectionMode = isManager
    ? initializeAdminSelectionMode({
      root,
      enterButton: deleteModeButton,
      toolbar: root.querySelector("[data-report-selection-toolbar]"),
      selectAll: root.querySelector("[data-report-select-all]"),
      selectedCount: root.querySelector("[data-report-selection-count]"),
      deleteSelectedButton: deleteSelectedReportsButton,
      cancelButton: root.querySelector("[data-report-selection-cancel]"),
      getVisibleIds: () => filteredReports().map((report) => report.id),
    })
    : null;

  function reportCountsByCardId() {
    const counts = new Map();
    for (const report of reports) {
      if (!report.cardId) continue;
      counts.set(report.cardId, (counts.get(report.cardId) || 0) + 1);
    }
    return counts;
  }

  function filteredReports() {
    const search = searchInput.value.trim().toLocaleLowerCase("en");
    const cardNumber = cardNumberInput.value.trim();
    const category = categoryFilter.value;
    const reason = reasonFilter.value;
    const status = statusFilter.value;
    const from = dateFromFilter.value;
    const to = dateToFilter.value;
    return reports.filter((report) => {
      if (cardIdFilter && report.cardId !== cardIdFilter) return false;
      if (cardNumber && String(report.cardNumber) !== cardNumber) return false;
      if (category && report.category !== category) return false;
      if (reason && report.reason !== reason) return false;
      if (status && report.status !== status) return false;
      const submittedDate = localDateValue(report.submittedAt);
      if (from && (!submittedDate || submittedDate < from)) return false;
      if (to && (!submittedDate || submittedDate > to)) return false;
      if (search) {
        const haystack = [
          report.id,
          report.cardId,
          report.cardNumber,
          report.category,
          report.reason,
          report.cardContent,
          report.comment,
          report.customerId,
          report.customerName,
          report.gameId,
        ].join(" ").toLocaleLowerCase("en");
        if (!haystack.includes(search)) return false;
      }
      return true;
    }).sort((first, second) => (
      timestampDate(second.submittedAt).getTime() - timestampDate(first.submittedAt).getTime()
    ));
  }

  function renderMetrics() {
    metrics.replaceChildren();
    const counts = [
      ["Total reports", reports.length],
      ["New", reports.filter((report) => report.status === "new").length],
      ["Under review", reports.filter((report) => report.status === "reviewing").length],
      ["Resolved", reports.filter((report) => report.status === "resolved").length],
      ["Dismissed", reports.filter((report) => report.status === "dismissed").length],
    ];
    for (const [label, count] of counts) {
      const metric = document.createElement("article");
      metric.className = "dashboard-metric";
      appendText(metric, "p", "dashboard-metric-label", label);
      appendText(metric, "p", "dashboard-metric-value", String(count));
      metrics.append(metric);
    }
  }

  function renderMostReportedCards() {
    const cardCounts = new Map();
    for (const report of reports) {
      if (!report.cardId) continue;
      const entry = cardCounts.get(report.cardId) || {
        cardId: report.cardId,
        cardNumber: report.cardNumber,
        count: 0,
      };
      entry.count += 1;
      cardCounts.set(report.cardId, entry);
    }
    const mostReported = [...cardCounts.values()]
      .sort((first, second) => second.count - first.count || first.cardNumber - second.cardNumber)
      .slice(0, 8);
    mostList.replaceChildren();
    if (!mostReported.length) {
      appendText(
        mostList,
        "li",
        "dashboard-empty",
        reports.length ? "No reports are linked to a card yet." : "No card reports have been submitted yet.",
      );
      return;
    }
    for (const item of mostReported) {
      const row = document.createElement("li");
      row.className = "card-report-most-item";
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.reportCardFilterId = item.cardId;
      button.dataset.reportCardFilterNumber = String(item.cardNumber);
      appendText(button, "span", "card-report-most-number", `Card ${String(item.cardNumber).padStart(2, "0")}`);
      appendText(button, "small", "card-report-most-id", item.cardId);
      appendText(button, "strong", "card-report-most-count", `${item.count} report${item.count === 1 ? "" : "s"}`);
      row.append(button);
      mostList.append(row);
    }
  }

  function renderTable() {
    const visibleReports = filteredReports();
    rows.replaceChildren();
    empty.hidden = visibleReports.length > 0;
    empty.textContent = loaded
      ? reports.length ? "No reports match the selected filters." : "No card reports have been submitted yet."
      : "Card reports are loading.";
    for (const report of visibleReports) {
      const row = document.createElement("tr");
      if (isManager) {
        const selectionCell = document.createElement("td");
        selectionCell.className = "admin-selection-cell";
        selectionCell.dataset.adminSelectionCell = "";
        selectionCell.hidden = !selectionMode?.isActive;
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.dataset.adminSelectionItem = report.id;
        checkbox.setAttribute("aria-label", `Select report ${report.id}`);
        selectionCell.append(checkbox);
        row.append(selectionCell);
      }
      const values = [
        report.id,
        report.cardNumber === null ? "No card selected" : `#${String(report.cardNumber).padStart(2, "0")}`,
        report.category || "—",
        report.reason,
        report.customerName || report.customerId,
        formatDate(report.submittedAt),
      ];
      for (const [index, value] of values.entries()) {
        const cell = document.createElement("td");
        if (index === 0) cell.className = "card-report-id";
        cell.textContent = String(value);
        row.append(cell);
      }
      const statusCell = document.createElement("td");
      const badge = document.createElement("span");
      badge.className = `table-status table-status-${report.status}`;
      badge.textContent = statusLabels.get(report.status);
      statusCell.append(badge);
      row.append(statusCell);
      const actionCell = document.createElement("td");
      const viewButton = document.createElement("button");
      viewButton.type = "button";
      viewButton.className = "policy-secondary-button";
      viewButton.dataset.reportOpen = report.id;
      viewButton.textContent = "View";
      actionCell.append(viewButton);
      row.append(actionCell);
      rows.append(row);
    }
    selectionMode?.refresh();
  }

  function render() {
    renderMetrics();
    renderMostReportedCards();
    renderTable();
    onCountsChange(reportCountsByCardId());
  }

  async function load() {
    statusMessage.textContent = "Loading card reports...";
    statusMessage.dataset.state = "";
    try {
      const snapshot = await getDocs(collection(db, "cardReports"));
      const invalid = [];
      reports = snapshot.docs.flatMap((reportDoc) => {
        const report = normalizeReport(reportDoc.id, reportDoc.data());
        if (!report) {
          invalid.push(reportDoc.id);
          return [];
        }
        return [report];
      });
      reportById = new Map(reports.map((report) => [report.id, report]));
      loaded = true;
      render();
      statusMessage.textContent = invalid.length
        ? `${reports.length} reports loaded; ${invalid.length} invalid report record(s) were omitted.`
        : `${reports.length} card report${reports.length === 1 ? "" : "s"} loaded.`;
      statusMessage.dataset.state = invalid.length ? "error" : "success";
      return invalid.length === 0;
    } catch (error) {
      console.error("Could not load JUDO card reports.", error);
      loaded = false;
      reports = [];
      reportById = new Map();
      selectionMode?.cancel();
      statusMessage.textContent = "Card reports could not be loaded. Check your admin access and connection, then retry.";
      statusMessage.dataset.state = "error";
      renderMetrics();
      renderMostReportedCards();
      rows.replaceChildren();
      empty.hidden = false;
      empty.textContent = "Card reports could not be loaded.";
      selectionMode?.refresh();
      onCountsChange(new Map());
      return false;
    }
  }

  async function deleteReports(reportIds) {
    if (!isManager || !reportIds.length) return;
    if (!window.confirm(`Permanently delete ${reportIds.length} selected card report${reportIds.length === 1 ? "" : "s"} and its status history? This cannot be undone.`)) {
      return;
    }
    if (deleteSelectedReportsButton) deleteSelectedReportsButton.disabled = true;
    statusMessage.textContent = "Deleting card reports...";
    statusMessage.dataset.state = "";
    try {
      for (const reportId of reportIds) {
        const history = await getDocs(collection(db, `cardReports/${reportId}/statusHistory`));
        for (let offset = 0; offset < history.docs.length; offset += 400) {
          const batch = writeBatch(db);
          for (const event of history.docs.slice(offset, offset + 400)) batch.delete(event.ref);
          await batch.commit();
        }
        await deleteDoc(doc(db, `cardReports/${reportId}`));
      }
      if (currentReport && reportIds.includes(currentReport.id)) {
        detailDialog.close();
        currentReport = null;
      }
      selectionMode?.cancel();
      const refreshed = await load();
      statusMessage.textContent = refreshed
        ? `${reportIds.length} card report${reportIds.length === 1 ? "" : "s"} deleted.`
        : "Reports were deleted, but the refreshed list contains invalid records.";
      statusMessage.dataset.state = refreshed ? "success" : "error";
    } catch (error) {
      console.error("Could not delete JUDO card reports.", error);
      await load();
      selectionMode?.cancel();
      statusMessage.textContent = "Card reports could not be deleted completely. Refresh and retry; any completed deletions remain permanent.";
      statusMessage.dataset.state = "error";
    } finally {
      if (deleteSelectedReportsButton) deleteSelectedReportsButton.disabled = false;
    }
  }

  async function showReport(report) {
    currentReport = report;
    root.querySelector("[data-report-detail-title]").textContent =
      report.cardNumber === null
        ? "No card selected"
        : `Card ${String(report.cardNumber).padStart(2, "0")} · ${report.category}`;
    root.querySelector("[data-report-detail-id]").textContent = report.id;
    root.querySelector("[data-report-detail-card-id]").textContent = report.cardId || "No card selected";
    root.querySelector("[data-report-detail-category]").textContent = report.category || "—";
    root.querySelector("[data-report-detail-reason]").textContent = report.reason;
    root.querySelector("[data-report-detail-customer]").textContent = report.customerName || "Name unavailable";
    root.querySelector("[data-report-detail-customer-id]").textContent = report.customerId;
    root.querySelector("[data-report-detail-game-id]").textContent = report.gameId || "Unavailable";
    root.querySelector("[data-report-detail-submitted]").textContent = formatDate(report.submittedAt);
    root.querySelector("[data-report-detail-status]").textContent = statusLabels.get(report.status);
    root.querySelector("[data-report-detail-updated]").textContent = formatDate(report.statusUpdatedAt);
    root.querySelector("[data-report-detail-content]").textContent = report.cardContent || "No card was selected when this feedback was submitted.";
    root.querySelector("[data-report-detail-comment]").textContent = report.comment || "No additional comments.";
    detailStatusMessage.textContent = "";
    detailHistory.replaceChildren();
    const initial = document.createElement("li");
    initial.textContent = `Submitted as New · ${formatDate(report.submittedAt)}`;
    detailHistory.append(initial);
    root.querySelectorAll("[data-report-set-status]").forEach((button) => {
      button.disabled = !isManager || updating || button.dataset.reportSetStatus === report.status;
    });
    if (!detailDialog.open) detailDialog.showModal();
    try {
      const history = await getDocs(collection(db, `cardReports/${report.id}/statusHistory`));
      const events = history.docs.map((eventDoc) => eventDoc.data())
        .sort((first, second) => {
          const firstDate = timestampDate(first.changedAt)?.getTime() ?? 0;
          const secondDate = timestampDate(second.changedAt)?.getTime() ?? 0;
          return firstDate - secondDate;
        });
      for (const event of events) {
        const item = document.createElement("li");
        const label = statusLabels.get(event.status) || "Updated";
        const actor = event.changedBy === user?.uid ? "you" : event.changedBy || "administrator";
        item.textContent = `Marked as ${label} by ${actor} · ${formatDate(event.changedAt)}`;
        detailHistory.append(item);
      }
    } catch (error) {
      console.error("Could not load card report status history.", error);
      detailStatusMessage.textContent = "Status history could not be loaded.";
      detailStatusMessage.dataset.state = "error";
    }
  }

  async function updateStatus(nextStatus, button) {
    if (!isManager || !user?.uid || !currentReport || updating
      || !statusLabels.has(nextStatus) || nextStatus === currentReport.status) {
      return;
    }
    updating = true;
    root.querySelectorAll("[data-report-set-status]").forEach((statusButton) => {
      statusButton.disabled = true;
    });
    detailStatusMessage.textContent = "Saving status...";
    detailStatusMessage.dataset.state = "";
    button?.setAttribute("aria-busy", "true");
    try {
      const eventRef = doc(collection(db, `cardReports/${currentReport.id}/statusHistory`));
      const batch = writeBatch(db);
      batch.update(doc(db, `cardReports/${currentReport.id}`), {
        status: nextStatus,
        statusUpdatedAt: serverTimestamp(),
        statusUpdatedBy: user.uid,
        lastStatusEventId: eventRef.id,
      });
      batch.set(eventRef, {
        eventId: eventRef.id,
        reportId: currentReport.id,
        previousStatus: currentReport.status,
        status: nextStatus,
        changedBy: user.uid,
        changedAt: serverTimestamp(),
      });
      await batch.commit();
      const wasOpen = detailDialog.open;
      await load();
      const updatedReport = reportById.get(currentReport.id);
      if (wasOpen && updatedReport) await showReport(updatedReport);
      detailStatusMessage.textContent = "Report status updated.";
      detailStatusMessage.dataset.state = "success";
    } catch (error) {
      console.error("Could not update JUDO card report status.", error);
      detailStatusMessage.textContent = "Report status could not be updated. Retry after checking your access and connection.";
      detailStatusMessage.dataset.state = "error";
    } finally {
      updating = false;
      button?.removeAttribute("aria-busy");
      root.querySelectorAll("[data-report-set-status]").forEach((statusButton) => {
        statusButton.disabled = !isManager || !currentReport || statusButton.dataset.reportSetStatus === currentReport.status;
      });
    }
  }

  root.querySelector("[data-card-report-refresh]").addEventListener("click", () => {
    selectionMode?.cancel();
    void load();
  });
  root.querySelectorAll("[data-report-search], [data-report-card-number], [data-report-category], [data-report-reason], [data-report-status], [data-report-date-from], [data-report-date-to]")
    .forEach((input) => {
      input.addEventListener("input", () => {
        selectionMode?.cancel();
        if (input === cardNumberInput) cardIdFilter = "";
        renderTable();
        cardFilterNote.hidden = true;
      });
      input.addEventListener("change", () => {
        selectionMode?.cancel();
        if (input === cardNumberInput) cardIdFilter = "";
        renderTable();
        cardFilterNote.hidden = true;
      });
    });
  rows.addEventListener("click", (event) => {
    const button = event.target.closest("[data-report-open]");
    const report = button ? reportById.get(button.dataset.reportOpen) : null;
    if (report) void showReport(report);
  });
  mostList.addEventListener("click", (event) => {
    const button = event.target.closest("[data-report-card-filter-id]");
    if (button) void openForCard(button.dataset.reportCardFilterId, Number(button.dataset.reportCardFilterNumber));
  });
  root.querySelector("[data-report-detail-close]").addEventListener("click", () => detailDialog.close());
  detailDialog.addEventListener("click", (event) => {
    if (event.target === detailDialog) detailDialog.close();
  });
  root.querySelector("[data-report-status-actions]").addEventListener("click", (event) => {
    const button = event.target.closest("[data-report-set-status]");
    if (button) void updateStatus(button.dataset.reportSetStatus, button);
  });
  deleteSelectedReportsButton?.addEventListener("click", () => {
    void deleteReports(selectionMode.getSelectedIds());
  });

  async function openForCard(cardId, cardNumber) {
    if (!loaded) await load();
    selectionMode?.cancel();
    cardIdFilter = cardId;
    cardNumberInput.value = String(cardNumber);
    cardFilterNote.textContent = `Showing reports for Card ${String(cardNumber).padStart(2, "0")} (${cardId}).`;
    cardFilterNote.hidden = false;
    renderTable();
  }

  render();
  return { load, openForCard, reportCountsByCardId };
}
