import { initializeAdminSelectionMode } from "./selection-mode.js";

const pageSize = 20;
const allowedRatings = new Set(["1", "2", "3", "4", "5"]);

const dateTimeFormatter = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
});

function formatTimestamp(value) {
  if (typeof value !== "string") {
    return "—";
  }
  const normalized = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  const date = new Date(normalized);
  return Number.isFinite(date.getTime()) ? dateTimeFormatter.format(date) : "—";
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

function appendCell(row, primary, secondary = "", badgeClass = "") {
  const cell = document.createElement("td");
  const primaryNode = appendText(cell, "span", "table-primary", primary);
  if (badgeClass) {
    primaryNode.classList.add("table-status", badgeClass);
  }
  if (secondary) {
    appendText(cell, "span", "table-secondary", secondary);
  }
  row.append(cell);
}

function formatMoodRating(rating) {
  const moodMap = {
    1: "😣 1/5 (Rough)",
    2: "😕 2/5 (Not great)",
    3: "😐 3/5 (Okay)",
    4: "🙂 4/5 (Good time)",
    5: "😄 5/5 (Loved it)",
  };
  return moodMap[rating] || `${rating}/5`;
}

function formatReviewAccess(accessType, planId) {
  if (accessType === "trial") {
    return "Free Trial";
  }
  if (accessType === "subscription") {
    const planLabels = {
      monthly: "Monthly",
      quarterly: "Quarterly",
      yearly: "Yearly",
    };
    return `Paid · ${planLabels[planId] || planId}`;
  }
  return "Not recorded";
}

function formatReviewJourneyStatus(status) {
  const labels = {
    first_pending: "First request pending",
    first_dismissed: "First request dismissed",
    waiting_second: "Waiting for 3 more completed games",
    second_pending: "Final request pending",
    second_dismissed: "Final request dismissed",
    completed: "Journey complete",
  };
  return labels[status] || status;
}

function describeError(error) {
  switch (error?.code) {
    case "unauthorized":
      return "Your admin session has expired. Please sign in again.";
    case "forbidden":
      return "Your account does not have permission to view customer reviews.";
    case "service-unavailable":
      return "Customer reviews are temporarily unavailable. Please try again.";
    case "invalid-request":
      return "One or more review filters are invalid. Adjust them and try again.";
    case "endpoint-not-configured":
      return "Customer reviews are not configured for this environment.";
    default:
      return "Could not load customer reviews. Please try again.";
  }
}

function describeReplyError(error) {
  switch (error?.code) {
    case "functions/not-found":
      return "The JUDO email service is not deployed. Deploy the Firebase Functions after configuring the Gmail secret.";
    case "functions/unauthenticated":
      return "Your admin session has expired. Sign in again and retry.";
    case "functions/permission-denied":
      return "Your admin role is not permitted to send review replies.";
    case "functions/invalid-argument":
      return "Check the recipient, subject, and reply text, then try again.";
    case "functions/failed-precondition":
      return "The JUDO email sender is not configured. Check the Gmail App Password secret.";
    case "functions/internal":
      return "The email service could not send this message. Check the Gmail App Password and Firebase Function logs.";
    case "functions/unavailable":
      return "The JUDO email service is temporarily unavailable. Please try again.";
    default:
      return "Could not send the reply. Check your connection and try again.";
  }
}

const judoSupportAddress = "judo.supportcare@gmail.com";

export function initializeReviewsManagement(root, {
  user,
  role,
  getReviews,
  sendReviewReply,
  deleteReviews,
}) {
  const isManager = role === "owner" || role === "admin";
  root.innerHTML = `
    <div class="dashboard-content reviews-management">
      <header class="dashboard-heading">
        <div>
          <p class="dashboard-eyebrow">CUSTOMER FEEDBACK</p>
          <h1>Customer Reviews</h1>
          <p class="dashboard-subtitle">Review submissions and each customer's persistent review journey.</p>
        </div>
        <div class="dashboard-filters">
          <button class="dashboard-refresh" type="button" data-reviews-refresh>Refresh</button>
        </div>
      </header>
      <p class="payments-status reviews-status" role="status" aria-live="polite"></p>

      <div class="dashboard-metrics reviews-metrics">
        <article class="dashboard-metric">
          <p class="dashboard-metric-label">Matching reviews</p>
          <strong class="dashboard-metric-value" data-reviews-total>0</strong>
        </article>
        <article class="dashboard-metric">
          <p class="dashboard-metric-label">Average rating</p>
          <strong class="dashboard-metric-value" data-reviews-average>—</strong>
        </article>
      </div>

      <form class="payments-filters" data-reviews-filters autocomplete="off">
        <label class="payments-filter-field">
          <span>Search</span>
          <input name="search" type="text" maxlength="128" placeholder="Name, email, or feedback" autocomplete="off">
        </label>
        <label class="payments-filter-field">
          <span>Rating</span>
          <select name="rating">
            <option value="">All ratings</option>
            <option value="5">5 stars</option>
            <option value="4">4 stars</option>
            <option value="3">3 stars</option>
            <option value="2">2 stars</option>
            <option value="1">1 star</option>
          </select>
        </label>
        <label class="payments-filter-field">
          <span>User UID</span>
          <input name="uid" type="text" maxlength="128" placeholder="Customer UID" autocomplete="off">
        </label>
        <div class="payments-filter-actions">
          <button class="dashboard-refresh" type="submit">Apply filters</button>
          <button class="policy-secondary-button" type="button" data-reviews-clear>Clear</button>
        </div>
      </form>

      <section class="dashboard-loading" data-reviews-loading aria-live="polite">
        <span class="dashboard-spinner" aria-hidden="true"></span>
        <p>Loading customer reviews...</p>
      </section>

      <section class="dashboard-error" data-reviews-error hidden>
        <h2>Customer reviews are unavailable</h2>
        <p data-reviews-error-message></p>
        <button class="dashboard-refresh" type="button" data-reviews-retry>Try again</button>
      </section>

      <div class="payments-data" data-reviews-data hidden>
        <section class="dashboard-card payments-card" aria-labelledby="reviews-table-title">
          <div class="dashboard-card-heading">
            <div>
              <p class="dashboard-eyebrow">VERIFIED CUSTOMER REVIEWS</p>
              <h2 id="reviews-table-title">Reviews</h2>
            </div>
            <span class="dashboard-data-note" data-reviews-count></span>
            ${isManager ? `
              <button type="button" class="social-delete-button" data-review-delete-mode>Delete</button>
              <div class="admin-selection-toolbar" data-review-selection-toolbar hidden>
                <label><input type="checkbox" data-review-select-all> Select All (this page)</label>
                <span data-review-selection-count>0 selected</span>
                <button type="button" class="policy-secondary-button" data-review-select-all-matching hidden>Select all matching</button>
                <button type="button" class="social-delete-button" data-review-delete-selected hidden>Delete Selected</button>
                <button type="button" class="policy-secondary-button" data-review-selection-cancel>Cancel</button>
              </div>
            ` : ""}
          </div>
          <div class="dashboard-table-wrap">
            <table class="dashboard-table payments-table">
              <thead>
                <tr>
                  ${isManager ? '<th class="admin-selection-cell" data-admin-selection-cell hidden scope="col"><span class="visually-hidden">Select review</span></th>' : ""}
                  <th>Customer</th>
                  <th>Submission</th>
                  <th>Rating</th>
                  <th>Review</th>
                  <th>Game details</th>
                  <th>Access / plan</th>
                  <th>Review status</th>
                  <th>User UID</th>
                  <th>Submitted</th>
                </tr>
              </thead>
              <tbody data-reviews-body></tbody>
            </table>
          </div>
          <p class="dashboard-empty payments-empty" data-reviews-empty hidden>No customer reviews have been submitted yet.</p>
          <div class="payments-pagination">
            <button class="policy-secondary-button" type="button" data-reviews-prev>Previous</button>
            <span class="dashboard-data-note" data-reviews-page></span>
            <button class="policy-secondary-button" type="button" data-reviews-next>Next</button>
          </div>
        </section>
      </div>
      <dialog class="customer-profile-dialog review-detail-dialog" data-review-dialog aria-labelledby="review-detail-title">
        <section class="customer-profile-panel review-detail-panel">
          <header class="review-detail-header">
            <div>
              <p class="dashboard-eyebrow">CUSTOMER FEEDBACK</p>
              <h2 id="review-detail-title" data-review-title>Review</h2>
            </div>
            <button type="button" class="policy-dialog-close" data-review-close aria-label="Close review">×</button>
          </header>
          <dl class="review-detail-summary" data-review-summary></dl>
          <div class="review-detail-comment">
            <h3>Review</h3>
            <p data-review-comment></p>
          </div>
          <form class="review-detail-actions" data-review-reply-form>
            <h3>Reply to customer</h3>
            <label class="payments-filter-field">
              <span>To</span>
              <input type="email" data-review-reply-to readonly>
            </label>
            <label class="payments-filter-field">
              <span>Subject</span>
              <input type="text" data-review-reply-subject maxlength="180" required>
            </label>
            <label class="payments-filter-field">
              <span>Your reply</span>
              <textarea data-review-reply-message maxlength="4000" rows="5" required></textarea>
            </label>
            <button class="dashboard-refresh" type="submit" data-review-reply-send>Send reply</button>
            <p data-review-reply-status role="status" aria-live="polite"></p>
            <p>Sent securely from JUDO Support (${judoSupportAddress}).</p>
          </form>
        </section>
      </dialog>
    </div>
  `;

  const form = root.querySelector("[data-reviews-filters]");
  const searchInput = form.elements.search;
  const ratingSelect = form.elements.rating;
  const uidInput = form.elements.uid;
  const clearButton = root.querySelector("[data-reviews-clear]");
  const refreshButton = root.querySelector("[data-reviews-refresh]");
  const status = root.querySelector(".reviews-status");
  const totalValue = root.querySelector("[data-reviews-total]");
  const averageValue = root.querySelector("[data-reviews-average]");
  const loading = root.querySelector("[data-reviews-loading]");
  const errorPanel = root.querySelector("[data-reviews-error]");
  const errorMessage = root.querySelector("[data-reviews-error-message]");
  const retryButton = root.querySelector("[data-reviews-retry]");
  const dataPanel = root.querySelector("[data-reviews-data]");
  const body = root.querySelector("[data-reviews-body]");
  const empty = root.querySelector("[data-reviews-empty]");
  const count = root.querySelector("[data-reviews-count]");
  const pageLabel = root.querySelector("[data-reviews-page]");
  const prevButton = root.querySelector("[data-reviews-prev]");
  const nextButton = root.querySelector("[data-reviews-next]");
  const deleteModeButton = root.querySelector("[data-review-delete-mode]");
  const deleteSelectedButton = root.querySelector("[data-review-delete-selected]");
  const selectAllMatchingButton = root.querySelector("[data-review-select-all-matching]");
  const reviewDialog = root.querySelector("[data-review-dialog]");
  const reviewTitle = root.querySelector("[data-review-title]");
  const reviewSummary = root.querySelector("[data-review-summary]");
  const reviewComment = root.querySelector("[data-review-comment]");
  const reviewReplyForm = root.querySelector("[data-review-reply-form]");
  const reviewReplyTo = root.querySelector("[data-review-reply-to]");
  const reviewReplySubject = root.querySelector("[data-review-reply-subject]");
  const reviewReplyMessage = root.querySelector("[data-review-reply-message]");
  const reviewReplySend = root.querySelector("[data-review-reply-send]");
  const reviewReplyStatus = root.querySelector("[data-review-reply-status]");

  let offset = 0;
  let filters = { search: "", rating: "", uid: "" };
  let requestNumber = 0;
  const selectionMode = isManager
    ? initializeAdminSelectionMode({
      root,
      enterButton: deleteModeButton,
      toolbar: root.querySelector("[data-review-selection-toolbar]"),
      selectAll: root.querySelector("[data-review-select-all]"),
      selectedCount: root.querySelector("[data-review-selection-count]"),
      deleteSelectedButton,
      cancelButton: root.querySelector("[data-review-selection-cancel]"),
      getVisibleIds: () => [...body.querySelectorAll("[data-admin-selection-item]")]
        .map((checkbox) => checkbox.dataset.adminSelectionItem),
    })
    : null;

  function setStatus(message, state = "") {
    status.textContent = message;
    status.dataset.state = state;
  }

  function readFilters() {
    const rating = ratingSelect.value;
    return {
      search: searchInput.value.trim().slice(0, 128),
      rating: allowedRatings.has(rating) ? rating : "",
      uid: uidInput.value.trim().slice(0, 128),
    };
  }

  function renderReviews(payload) {
    totalValue.textContent = String(payload.summary.totalReviews);
    averageValue.textContent = payload.summary.totalReviews > 0
      ? `${payload.summary.averageRating.toFixed(1)} / 5`
      : "—";

    body.replaceChildren();
    const { records } = payload.reviews;
    empty.hidden = records.length > 0;
    count.textContent = `${records.length} shown`;
    if (selectAllMatchingButton) {
      selectAllMatchingButton.hidden = payload.summary.totalReviews <= records.length;
    }

    for (const review of records) {
      const row = document.createElement("tr");
      if (isManager) {
        const selectionCell = document.createElement("td");
        selectionCell.className = "admin-selection-cell";
        selectionCell.dataset.adminSelectionCell = "";
        selectionCell.hidden = !selectionMode?.isActive;
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.dataset.adminSelectionItem = review.id;
        checkbox.setAttribute("aria-label", `Select review ${review.submissionNumber} from ${review.reviewerName || review.customerEmail}`);
        selectionCell.append(checkbox);
        row.append(selectionCell);
      }
      appendCell(row, review.reviewerName || review.customerEmail, review.customerEmail);
      appendCell(
        row,
        `Review ${review.submissionNumber}`,
        review.submissionNumber === 1 ? "First submission" : "Final submission",
      );
      appendCell(
        row,
        formatMoodRating(review.rating),
        review.rating >= 4 ? "Positive" : "Needs attention",
        review.rating >= 4 ? "table-status-verified" : review.rating <= 2 ? "table-status-failed" : "",
      );
      const reviewCell = document.createElement("td");
      const openReviewButton = document.createElement("button");
      openReviewButton.type = "button";
      openReviewButton.className = "review-open-button";
      openReviewButton.textContent = review.comment ? "Read review" : "No written comment";
      openReviewButton.setAttribute(
        "aria-label",
        `Read review from ${review.reviewerName || review.customerEmail}`,
      );
      openReviewButton.disabled = !review.comment;
      openReviewButton.addEventListener("click", () => openReview(review));
      reviewCell.append(openReviewButton);
      row.append(reviewCell);
      appendCell(
        row,
        `${review.cardsCompleted} card${review.cardsCompleted === 1 ? "" : "s"}`,
        `${review.playersCount} players · Round ${review.roundsPlayed}`,
      );
      appendCell(row, formatReviewAccess(review.accessType, review.planId));
      appendCell(
        row,
        formatReviewJourneyStatus(review.reviewJourneyStatus),
        `${review.reviewRequestCount} request${review.reviewRequestCount === 1 ? "" : "s"} · ${review.completedGamesCount} completed games`,
        review.reviewJourneyStatus === "completed" ? "table-status-verified" : "",
      );
      appendCell(row, review.uid);
      appendCell(row, formatTimestamp(review.createdAt));
      body.append(row);
    }

    selectionMode?.refresh();
    prevButton.disabled = offset === 0;
    nextButton.disabled = !payload.reviews.hasMore;
    pageLabel.textContent = records.length
      ? `Showing ${offset + 1}–${offset + records.length}`
      : "No results on this page";
  }

  function openReview(review) {
    reviewTitle.textContent = review.reviewerName || "Customer review";
    reviewComment.textContent = review.comment || "No written comment.";
    reviewSummary.replaceChildren();
    const details = [
      ["Customer", review.reviewerName || "—"],
      ["Email", review.customerEmail || "—"],
      ["Rating", formatMoodRating(review.rating)],
      ["Submitted review", `${review.submissionNumber === 1 ? "First" : "Second and final"} review`],
      ["Submitted game", `${review.cardsCompleted} cards · ${review.playersCount} players · Round ${review.roundsPlayed}`],
      ["Access / plan", formatReviewAccess(review.accessType, review.planId)],
      ["Review journey status", formatReviewJourneyStatus(review.reviewJourneyStatus)],
      ["Requests shown", String(review.reviewRequestCount)],
      ["Reviews submitted", String(review.reviewSubmissionCount)],
      ["Completed games", String(review.completedGamesCount)],
      ["Games at this submission", String(review.completedGamesCountAtSubmission)],
      ["Next review eligible after game", review.nextReviewEligibleGameCount === null ? "—" : String(review.nextReviewEligibleGameCount)],
      ["Last request shown", review.lastReviewPromptAt ? formatTimestamp(review.lastReviewPromptAt) : "—"],
      ["First game completed", review.firstGameCompletedAt ? formatTimestamp(review.firstGameCompletedAt) : "Not recorded"],
      ["Game ID", review.gameId || "—"],
      ["Submitted", formatTimestamp(review.createdAt)],
      ["Customer UID", review.uid],
    ];
    for (const [label, value] of details) {
      const item = document.createElement("div");
      const term = document.createElement("dt");
      term.textContent = label;
      const description = document.createElement("dd");
      description.textContent = value;
      item.append(term, description);
      reviewSummary.append(item);
    }
    const greeting = review.reviewerName ? `Hi ${review.reviewerName},` : "Hi,";
    reviewReplyTo.value = review.customerEmail || "";
    reviewReplySubject.value = "Re: Your JUDO review";
    reviewReplyMessage.value = `${greeting}\n\nThank you for sharing your feedback about JUDO.\n\n`;
    reviewReplyStatus.textContent = "";
    reviewReplyStatus.dataset.state = "";
    reviewReplySend.textContent = "Send reply";
    reviewReplySend.disabled = typeof sendReviewReply !== "function" || !review.customerEmail;
    reviewReplyForm.dataset.reviewId = review.id;
    reviewReplyForm.dataset.reviewerName = review.reviewerName || "";
    reviewDialog.showModal();
  }

  reviewReplyForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const reviewId = reviewReplyForm.dataset.reviewId;
    if (typeof sendReviewReply !== "function" || !reviewId) {
      reviewReplyStatus.textContent = "Review replies are not configured.";
      reviewReplyStatus.dataset.state = "error";
      return;
    }

    reviewReplySend.disabled = true;
    reviewReplyStatus.textContent = "Sending reply...";
    reviewReplyStatus.dataset.state = "";
    try {
      await sendReviewReply({
        reviewId,
        recipientEmail: reviewReplyTo.value,
        reviewerName: reviewReplyForm.dataset.reviewerName,
        subject: reviewReplySubject.value,
        message: reviewReplyMessage.value,
      });
      reviewReplyStatus.textContent = `Reply sent from ${judoSupportAddress}.`;
      reviewReplyStatus.dataset.state = "success";
      reviewReplySend.textContent = "Reply sent";
      return;
    } catch (error) {
      console.error("Could not send JUDO customer review reply.", error);
      reviewReplyStatus.textContent = describeReplyError(error);
      reviewReplyStatus.dataset.state = "error";
      reviewReplySend.disabled = false;
      return;
    }
    reviewReplySend.disabled = false;
  });

  async function load() {
    const current = ++requestNumber;
    loading.hidden = false;
    errorPanel.hidden = true;
    dataPanel.hidden = true;
    setStatus("Loading customer reviews...");

    try {
      const result = await getReviews({
        limit: pageSize,
        offset,
        search: filters.search,
        rating: filters.rating,
        uid: filters.uid,
      });
      if (current !== requestNumber) {
        return;
      }
      renderReviews(result);
      loading.hidden = true;
      dataPanel.hidden = false;
      setStatus(`Updated ${new Intl.DateTimeFormat("en-IN", {
        hour: "numeric",
        minute: "2-digit",
      }).format(new Date())}.`);
      return true;
    } catch (error) {
      if (current !== requestNumber) {
        return;
      }
      console.error("Could not load JUDO admin customer reviews.", error);
      selectionMode?.cancel();
      loading.hidden = true;
      dataPanel.hidden = true;
      errorPanel.hidden = false;
      errorMessage.textContent = describeError(error);
      setStatus("");
      return false;
    }
  }

  async function removeReviews(ids) {
    if (!isManager || typeof deleteReviews !== "function" || !ids.length) return;
    if (!window.confirm(
      `Permanently delete ${ids.length} review${ids.length === 1 ? "" : "s"} and its feedback? This cannot be undone. The account-level review journey and submission history will remain locked.`,
    )) {
      return;
    }
    if (deleteSelectedButton) deleteSelectedButton.disabled = true;
    setStatus("Deleting reviews...");
    try {
      for (let start = 0; start < ids.length; start += 50) {
        const batchIds = ids.slice(start, start + 50);
        const result = await deleteReviews(batchIds);
        if (result.deleted !== batchIds.length) {
          throw new Error("Not all selected reviews were deleted.");
        }
      }
      selectionMode?.cancel();
      const refreshed = await load();
      setStatus(
        refreshed
          ? `${ids.length} review${ids.length === 1 ? "" : "s"} deleted. Account review locks were retained.`
          : "Reviews were deleted, but the updated list could not be loaded.",
        refreshed ? "success" : "error",
      );
    } catch (error) {
      console.error("Could not delete JUDO customer reviews.", error);
      selectionMode?.cancel();
      await load();
      setStatus(error instanceof Error ? error.message : "Customer reviews could not be deleted.", "error");
    } finally {
      if (deleteSelectedButton) deleteSelectedButton.disabled = false;
    }
  }

  async function selectAllMatchingReviews() {
    if (!isManager || typeof getReviews !== "function" || !selectionMode?.isActive) return;
    const activeFilters = { ...filters };
    const matchingCount = Number(totalValue.textContent);
    if (!Number.isSafeInteger(matchingCount) || matchingCount < 1) return;

    selectAllMatchingButton.disabled = true;
    setStatus("Selecting matching reviews...");
    try {
      const ids = [];
      for (let pageOffset = 0; pageOffset <= 10_000; pageOffset += 50) {
        const page = await getReviews({
          ...activeFilters,
          limit: 50,
          offset: pageOffset,
        });
        ids.push(...page.reviews.records.map((review) => review.id));
        if (!page.reviews.hasMore) break;
        if (pageOffset === 10_000) {
          throw new Error("Too many reviews matched to delete safely in one action.");
        }
      }
      if (!selectionMode.isActive || JSON.stringify(filters) !== JSON.stringify(activeFilters)) {
        return;
      }
      if (!ids.length) {
        setStatus("No matching reviews were found to select.");
        return;
      }
      if (ids.length !== matchingCount) {
        throw new Error("The matching review count changed. Refresh the list and try again.");
      }
      selectionMode.select(ids);
      setStatus(`${ids.length} reviews matching the current filters selected.`);
    } catch (error) {
      console.error("Could not select all matching JUDO customer reviews.", error);
      setStatus(error instanceof Error ? error.message : "Matching reviews could not be selected.", "error");
    } finally {
      selectAllMatchingButton.disabled = false;
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    selectionMode?.cancel();
    filters = readFilters();
    offset = 0;
    void load();
  });
  clearButton.addEventListener("click", () => {
    selectionMode?.cancel();
    form.reset();
    filters = { search: "", rating: "", uid: "" };
    offset = 0;
    void load();
  });
  refreshButton.addEventListener("click", () => {
    selectionMode?.cancel();
    void load();
  });
  retryButton.addEventListener("click", () => {
    selectionMode?.cancel();
    void load();
  });
  prevButton.addEventListener("click", () => {
    offset = Math.max(0, offset - pageSize);
    void load();
  });
  nextButton.addEventListener("click", () => {
    offset += pageSize;
    void load();
  });
  deleteSelectedButton?.addEventListener("click", () => {
    void removeReviews(selectionMode.getSelectedIds());
  });
  selectAllMatchingButton?.addEventListener("click", () => void selectAllMatchingReviews());
  root.querySelector("[data-review-close]").addEventListener("click", () => reviewDialog.close());
  reviewDialog.addEventListener("click", (event) => {
    if (event.target === reviewDialog) reviewDialog.close();
  });

  void load();
}
