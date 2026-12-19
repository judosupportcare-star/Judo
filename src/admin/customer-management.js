import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  where,
} from "firebase/firestore";
import { db } from "../components/firestore.js";
import { getIdToken } from "firebase/auth";
import { getCustomerIdentityEndpoint } from "../components/customer-auth.js";
import {
  customerErrorMessage,
  customerNameRange,
  isCustomerEmailSearch,
  looksLikeCustomerUid,
  normalizeCustomerRecord,
  normalizeCustomerSearch,
  sortCustomersByJoined,
} from "./customer-utils.js";

const pageSize = 20;
const searchLimit = 25;

const dateFormatter = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" });

function formatJoined(value) {
  if (!value || typeof value.toDate !== "function") {
    return "—";
  }
  const date = value.toDate();
  return Number.isFinite(date.getTime()) ? dateFormatter.format(date) : "—";
}

function appendText(parent, tagName, className, value) {
  const element = document.createElement(tagName);
  if (className) {
    element.className = className;
  }
  element.textContent = value;
  parent.append(element);
  return element;
}

function appendCell(row, primary, secondary = "") {
  const cell = document.createElement("td");
  appendText(cell, "span", "table-primary", primary);
  if (secondary) {
    appendText(cell, "span", "table-secondary", secondary);
  }
  row.append(cell);
}

function formatAccountStatus(value) {
  return ({
    active: "Active",
    suspended: "Suspended",
    delete_requested: "Deletion requested",
  })[value] ?? "Unavailable";
}

function formatSubscriptionStatus(value) {
  return ({
    active: "Active",
    expired: "Expired",
    cancelled: "Cancelled",
    none: "None",
  })[value] ?? "Unavailable";
}

export function initializeCustomerManagement(root, { user, role } = {}) {
  root.innerHTML = `
    <div class="dashboard-content customers-management">
      <header class="dashboard-heading">
        <div>
          <p class="dashboard-eyebrow">CUSTOMER PROFILES</p>
          <h1>Customers</h1>
          <p class="dashboard-subtitle">Customer profiles, account status actions, and audited suspension or restoration controls.</p>
        </div>
      </header>
      <p class="payments-status" role="status" aria-live="polite"></p>

      <form class="payments-filters" data-customers-filters autocomplete="off">
        <label class="payments-filter-field">
          <span>Search</span>
          <input name="term" type="search" maxlength="120" placeholder="UID, email, or name" autocomplete="off">
        </label>
        <div class="payments-filter-actions">
          <button class="dashboard-refresh" type="submit">Search</button>
          <button class="policy-secondary-button" type="button" data-customers-clear>Clear</button>
        </div>
      </form>

      <section class="dashboard-loading" data-customers-loading aria-live="polite">
        <span class="dashboard-spinner" aria-hidden="true"></span>
        <p>Loading customers...</p>
      </section>

      <section class="dashboard-error" data-customers-error hidden>
        <h2>Customer data is unavailable</h2>
        <p data-customers-error-message></p>
        <button class="dashboard-refresh" type="button" data-customers-retry>Try again</button>
      </section>

      <section class="dashboard-card payments-card" data-customers-data hidden aria-labelledby="customers-title">
        <div class="dashboard-card-heading">
          <div>
            <p class="dashboard-eyebrow">STORED PROFILES</p>
            <h2 id="customers-title">Customer profiles</h2>
          </div>
          <div class="dashboard-card-heading">
            <span class="dashboard-data-note" data-customers-count></span>
            <span class="dashboard-data-note" data-customers-suspended></span>
          </div>
        </div>
        <div class="dashboard-table-wrap">
          <table class="dashboard-table payments-table">
            <thead>
              <tr><th>Customer</th><th>UID</th><th>Joined</th><th>Email verification</th><th>Account</th><th>Subscription</th><th>Actions</th></tr>
            </thead>
            <tbody data-customers-body></tbody>
          </table>
        </div>
        <p class="dashboard-empty payments-empty" data-customers-empty hidden>No customer profiles match this view yet.</p>
        <div class="payments-pagination" data-customers-pagination>
          <button class="policy-secondary-button" type="button" data-customers-prev>Previous</button>
          <span class="dashboard-data-note" data-customers-page></span>
          <button class="policy-secondary-button" type="button" data-customers-next>Next</button>
        </div>
      </section>
      <dialog class="customer-profile-dialog" data-customer-profile>
        <form method="dialog" class="customer-profile-panel">
          <button class="policy-dialog-close" value="close" aria-label="Close customer profile">×</button>
          <p class="dashboard-eyebrow">CUSTOMER PROFILE</p>
          <h2 data-customer-profile-name>Customer</h2>
          <div class="dashboard-panel-grid">
            <section class="dashboard-card">
              <p class="dashboard-eyebrow">ACCOUNT</p>
              <p data-customer-profile-email></p>
              <p data-customer-profile-uid></p>
              <p data-customer-profile-joined></p>
              <p data-customer-profile-status></p>
              <p data-customer-profile-subscription></p>
            </section>
            <section class="dashboard-card">
              <p class="dashboard-eyebrow">SUBSCRIPTION AND PAYMENTS</p>
              <p>Payment history is available in Orders. This profile preserves historical transactions and does not change them.</p>
            </section>
          </div>
          <label class="payments-filter-field">
            <span>Admin reason</span>
            <input name="reason" maxlength="1000" required minlength="5" placeholder="Enter a reason for this action">
          </label>
          <div class="customer-profile-actions">
            <button class="policy-secondary-button" type="button" data-customer-suspend>Suspend account</button>
            <button class="dashboard-refresh" type="button" data-customer-restore>Restore account</button>
            <button class="policy-danger-button" type="button" data-customer-delete>Request deletion</button>
          </div>
          <section class="dashboard-card customer-password-reset" data-customer-password-reset hidden>
            <p class="dashboard-eyebrow">PASSWORD RESET</p>
            <p>Generate a one-time reset link for this customer's registered email. Share it only with the customer.</p>
            <div class="customer-profile-actions">
              <button class="policy-secondary-button" type="button" data-customer-reset-generate>
                Generate password reset link
              </button>
              <button class="dashboard-refresh" type="button" data-customer-reset-copy hidden>
                Copy link
              </button>
            </div>
            <input type="text" data-customer-reset-link aria-label="One-time password reset link" readonly hidden>
            <p class="payments-status" data-customer-reset-status role="status" aria-live="polite"></p>
          </section>
          <p class="payments-status" data-customer-action-status role="status"></p>
        </form>
      </dialog>
    </div>
  `;

  const form = root.querySelector("[data-customers-filters]");
  const termInput = form.elements.term;
  const status = root.querySelector(".payments-status");
  const loading = root.querySelector("[data-customers-loading]");
  const errorPanel = root.querySelector("[data-customers-error]");
  const errorMessage = root.querySelector("[data-customers-error-message]");
  const dataPanel = root.querySelector("[data-customers-data]");
  const body = root.querySelector("[data-customers-body]");
  const empty = root.querySelector("[data-customers-empty]");
  const count = root.querySelector("[data-customers-count]");
  const suspendedCount = root.querySelector("[data-customers-suspended]");
  const pagination = root.querySelector("[data-customers-pagination]");
  const pageLabel = root.querySelector("[data-customers-page]");
  const prevButton = root.querySelector("[data-customers-prev]");
  const nextButton = root.querySelector("[data-customers-next]");
  let requestNumber = 0;
  let searchTerm = "";
  let pageIndex = 0;
  const pageCursors = [null];
  const resetSection = root.querySelector("[data-customer-password-reset]");
  const resetGenerateButton = root.querySelector("[data-customer-reset-generate]");
  const resetCopyButton = root.querySelector("[data-customer-reset-copy]");
  const resetLinkInput = root.querySelector("[data-customer-reset-link]");
  const resetStatus = root.querySelector("[data-customer-reset-status]");
  let resetLinkPending = false;

  function setStatus(message, state = "") {
    status.textContent = message;
    status.dataset.state = state;
  }

  function openProfile(record) {
    const dialog = root.querySelector("[data-customer-profile]");
    root.querySelector("[data-customer-profile-name]").textContent = record.name;
    root.querySelector("[data-customer-profile-email]").textContent = `Email: ${record.email}`;
    root.querySelector("[data-customer-profile-uid]").textContent = `UID: ${record.id}`;
    root.querySelector("[data-customer-profile-joined]").textContent = `Registered: ${formatJoined(record.createdAt)}`;
    root.querySelector("[data-customer-profile-status]").textContent =
      `Account status: ${formatAccountStatus(record.accountStatus)}`;
    root.querySelector("[data-customer-profile-subscription]").textContent =
      `Subscription: ${formatSubscriptionStatus(record.subscriptionStatus)}${record.planName ? ` · ${record.planName}` : ""}`;
    resetLinkInput.value = "";
    resetLinkInput.hidden = true;
    resetCopyButton.hidden = true;
    resetStatus.textContent = "";
    resetStatus.dataset.state = "";
    resetGenerateButton.disabled = resetLinkPending;
    resetSection.hidden = role !== "owner" && role !== "admin";
    dialog.dataset.uid = record.id;
    dialog.showModal();
  }

  async function generatePasswordResetLink() {
    const dialog = root.querySelector("[data-customer-profile]");
    const uid = dialog.dataset.uid;
    if (!uid || resetLinkPending) {
      return;
    }
    if (!window.confirm(
      "Generate a one-time password reset link? Anyone with this link can reset the customer's password. Share it securely with the customer only.",
    )) {
      return;
    }

    resetLinkPending = true;
    resetGenerateButton.disabled = true;
    resetCopyButton.hidden = true;
    resetLinkInput.hidden = true;
    resetLinkInput.value = "";
    resetStatus.textContent = "Generating a one-time reset link...";
    resetStatus.dataset.state = "";
    try {
      if (!user || (role !== "owner" && role !== "admin")) {
        throw new Error("Owner or administrator sign-in is required.");
      }
      const identityEndpoint = getCustomerIdentityEndpoint();
      const endpoint = `${identityEndpoint.slice(0, -"/v1/customer/identity".length)}/v1/admin/customer-password-reset-link`;
      const token = await getIdToken(user, true);
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ uid }),
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "Could not generate the password reset link.");
      }
      if (!dialog.open || dialog.dataset.uid !== uid || typeof result.link !== "string") {
        return;
      }
      resetLinkInput.value = result.link;
      resetLinkInput.hidden = false;
      resetCopyButton.hidden = false;
      resetStatus.textContent = `One-time reset link generated for ${result.email}.`;
      resetStatus.dataset.state = "success";
    } catch (error) {
      if (dialog.dataset.uid === uid) {
        resetStatus.textContent = error instanceof Error
          ? error.message
          : "Could not generate the password reset link.";
        resetStatus.dataset.state = "error";
      }
    } finally {
      resetLinkPending = false;
      resetGenerateButton.disabled = false;
    }
  }

  async function copyPasswordResetLink() {
    if (!resetLinkInput.value) {
      return;
    }
    try {
      await navigator.clipboard.writeText(resetLinkInput.value);
      resetStatus.textContent = "Reset link copied. Share it securely with the customer only.";
      resetStatus.dataset.state = "success";
    } catch {
      resetStatus.textContent = "Copy was blocked by the browser. Select and copy the reset link above.";
      resetStatus.dataset.state = "error";
    }
  }

  async function performAccountAction(action) {
    const dialog = root.querySelector("[data-customer-profile]");
    const reason = dialog.querySelector('input[name="reason"]').value.trim();
    const actionStatus = dialog.querySelector("[data-customer-action-status]");
    if (reason.length < 5) {
      actionStatus.textContent = "Enter a reason of at least 5 characters.";
      actionStatus.dataset.state = "error";
      return;
    }
    if (!user) {
      actionStatus.textContent = "Administrator sign-in is required.";
      actionStatus.dataset.state = "error";
      return;
    }
    if (role !== "owner" && role !== "admin") {
      actionStatus.textContent = "Only owner or admin accounts can perform customer account actions.";
      actionStatus.dataset.state = "error";
      return;
    }
    try {
      const identityEndpoint = getCustomerIdentityEndpoint();
      const endpoint = `${identityEndpoint.slice(0, -"/v1/customer/identity".length)}/v1/admin/customer-actions`;
      const token = await getIdToken(user, true);
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ uid: dialog.dataset.uid, action, reason }),
      });
      const body = await response.json();
      if (!response.ok) {
        throw new Error(body.error || "Could not update the customer account.");
      }
      actionStatus.textContent = action === "restore"
        ? "Customer account restored. The action was recorded in the audit log."
        : action === "delete_requested"
          ? "Deletion requested and recorded. Firebase account deletion and notification delivery require separate infrastructure."
          : "Customer account suspended in the trusted backend.";
      actionStatus.dataset.state = "success";
      root.querySelector("[data-customer-profile-status]").textContent = `Account status: ${
        action === "suspend" ? "Suspended" : action === "delete_requested" ? "Deletion requested" : "Active"
      }`;
      void load();
    } catch (error) {
      actionStatus.textContent = error instanceof Error ? error.message : "Could not update the customer account.";
      actionStatus.dataset.state = "error";
    }
  }

  function renderRows(records) {
    body.replaceChildren();
    empty.hidden = records.length > 0;
    for (const record of records) {
      const row = document.createElement("tr");
      appendCell(row, record.name, record.email);
      appendCell(row, record.id);
      appendCell(row, formatJoined(record.createdAt));
      appendCell(row, "Not stored");
      appendCell(row, formatAccountStatus(record.accountStatus));
      appendCell(
        row,
        formatSubscriptionStatus(record.subscriptionStatus),
        record.planName ?? "",
      );
      const actions = document.createElement("td");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "policy-secondary-button";
      button.textContent = "View";
      button.addEventListener("click", () => openProfile(record));
      actions.append(button);
      row.append(actions);
      body.append(row);
    }
  }

  async function addAccountDetails(records) {
    try {
      if (!user) {
        throw new Error("Administrator sign-in is required to load account details.");
      }
      const identityEndpoint = getCustomerIdentityEndpoint();
      const endpoint = new URL(
        `${identityEndpoint.slice(0, -"/v1/customer/identity".length)}/v1/admin/customer-actions`,
      );
      records.forEach((record) => endpoint.searchParams.append("uid", record.id));
      const token = await getIdToken(user, true);
      const response = await fetch(endpoint, {
        headers: { authorization: `Bearer ${token}` },
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "Customer account details could not be loaded.");
      }
      if (!Array.isArray(result.customers)) {
        throw new Error("Customer account details response was invalid.");
      }
      if (!Number.isInteger(result.suspendedCount) || result.suspendedCount < 0) {
        throw new Error("Customer account summary response was invalid.");
      }
      const detailsByUid = new Map(result.customers.map((item) => [item.uid, item]));
      return {
        records: records.map((record) => {
          const details = detailsByUid.get(record.id);
          if (!details) {
            throw new Error("A customer account status was missing from the response.");
          }
          return {
            ...record,
            accountStatus: details.accountStatus,
            subscriptionStatus: details.subscription?.status,
            planName: details.subscription?.planName,
          };
        }),
        suspendedCount: result.suspendedCount,
        unavailable: false,
      };
    } catch (error) {
      console.error("Could not load JUDO customer account details.", error);
      return {
        records: records.map((record) => ({
          ...record,
          accountStatus: "Unavailable",
          subscriptionStatus: "Unavailable",
        })),
        suspendedCount: null,
        unavailable: true,
      };
    }
  }

  async function loadPage() {
    const constraints = [orderBy("createdAt", "desc"), limit(pageSize + 1)];
    if (pageCursors[pageIndex]) {
      constraints.push(startAfter(pageCursors[pageIndex]));
    }
    const snapshot = await getDocs(query(collection(db, "users"), ...constraints));
    const hasMore = snapshot.docs.length > pageSize;
    const pageDocs = snapshot.docs.slice(0, pageSize);
    if (hasMore) {
      pageCursors[pageIndex + 1] = pageDocs[pageDocs.length - 1];
    }
    const accountDetails = await addAccountDetails(pageDocs
      .map((document) => normalizeCustomerRecord(document.id, document.data()))
      .filter(Boolean));
    renderRows(accountDetails.records);
    suspendedCount.textContent = accountDetails.suspendedCount === null
      ? "Suspended accounts unavailable"
      : `${accountDetails.suspendedCount} suspended`;
    prevButton.disabled = pageIndex === 0;
    nextButton.disabled = !hasMore;
    count.textContent = `${accountDetails.records.length} shown`;
    pageLabel.textContent = accountDetails.records.length
      ? `Showing ${pageIndex * pageSize + 1}–${pageIndex * pageSize + accountDetails.records.length}`
      : "No results on this page";
    return accountDetails.unavailable;
  }

  async function loadSearch() {
    const results = new Map();
    if (isCustomerEmailSearch(searchTerm)) {
      const snapshot = await getDocs(query(
        collection(db, "users"),
        where("email", "==", searchTerm),
        limit(searchLimit),
      ));
      snapshot.docs.forEach((document) => {
        const record = normalizeCustomerRecord(document.id, document.data());
        if (record) {
          results.set(record.id, record);
        }
      });
    } else {
      if (looksLikeCustomerUid(searchTerm)) {
        const snapshot = await getDoc(doc(db, "users", searchTerm));
        if (snapshot.exists()) {
          const record = normalizeCustomerRecord(snapshot.id, snapshot.data());
          if (record) {
            results.set(record.id, record);
          }
        }
      }
      const { start, end } = customerNameRange(searchTerm);
      if (start) {
        const snapshot = await getDocs(query(
          collection(db, "users"),
          orderBy("name"),
          where("name", ">=", start),
          where("name", "<=", end),
          limit(searchLimit),
        ));
        snapshot.docs.forEach((document) => {
          const record = normalizeCustomerRecord(document.id, document.data());
          if (record) {
            results.set(record.id, record);
          }
        });
      }
    }
    const accountDetails = await addAccountDetails(sortCustomersByJoined([...results.values()]));
    renderRows(accountDetails.records);
    suspendedCount.textContent = accountDetails.suspendedCount === null
      ? "Suspended accounts unavailable"
      : `${accountDetails.suspendedCount} suspended`;
    pagination.hidden = true;
    count.textContent = `${records.length} shown`;
    pageLabel.textContent = "";
    return accountDetails.unavailable;
  }

  async function load() {
    const current = ++requestNumber;
    loading.hidden = false;
    errorPanel.hidden = true;
    dataPanel.hidden = true;
    setStatus("Loading customers...");

    try {
      let accountDetailsUnavailable;
      if (searchTerm) {
        accountDetailsUnavailable = await loadSearch();
      } else {
        pagination.hidden = false;
        accountDetailsUnavailable = await loadPage();
      }
      if (current !== requestNumber) {
        return;
      }
      loading.hidden = true;
      dataPanel.hidden = false;
      const updatedMessage = `Updated ${new Intl.DateTimeFormat("en-IN", {
        hour: "numeric",
        minute: "2-digit",
      }).format(new Date())}.`;
      setStatus(
        accountDetailsUnavailable
          ? `${updatedMessage} Account and subscription status are unavailable.`
          : updatedMessage,
        accountDetailsUnavailable ? "warning" : "",
      );
    } catch (error) {
      if (current !== requestNumber) {
        return;
      }
      console.error("Could not load JUDO admin customer data.", error);
      loading.hidden = true;
      dataPanel.hidden = true;
      errorPanel.hidden = false;
      errorMessage.textContent = customerErrorMessage(error);
      status.textContent = "";
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    searchTerm = normalizeCustomerSearch(termInput.value);
    pageIndex = 0;
    pageCursors.length = 1;
    void load();
  });

  root.querySelector("[data-customers-clear]").addEventListener("click", () => {
    form.reset();
    searchTerm = "";
    pageIndex = 0;
    pageCursors.length = 1;
    void load();
  });

  root.querySelector("[data-customers-retry]").addEventListener("click", () => void load());

  prevButton.addEventListener("click", () => {
    pageIndex = Math.max(0, pageIndex - 1);
    void load();
  });
  nextButton.addEventListener("click", () => {
    pageIndex += 1;
    void load();
  });

  root.querySelector("[data-customer-suspend]").addEventListener("click", () => void performAccountAction("suspend"));
  root.querySelector("[data-customer-restore]").addEventListener("click", () => void performAccountAction("restore"));
  root.querySelector("[data-customer-delete]").addEventListener("click", () => {
    if (window.confirm("Record a deletion request for this customer? This does not delete the Firebase account or payment history.")) {
      void performAccountAction("delete_requested");
    }
  });
  resetGenerateButton.addEventListener("click", () => void generatePasswordResetLink());
  resetCopyButton.addEventListener("click", () => void copyPasswordResetLink());
  root.querySelector("[data-customer-profile]").addEventListener("close", () => {
    resetLinkInput.value = "";
    resetLinkInput.hidden = true;
    resetCopyButton.hidden = true;
    resetStatus.textContent = "";
    resetStatus.dataset.state = "";
  });

  void load();
}
