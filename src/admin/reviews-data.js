import { getIdToken } from "firebase/auth";
import { getCustomerIdentityEndpoint } from "../components/customer-auth.js";

const adminReviewsPath = "/v1/admin/reviews";
const customerIdentityPath = "/v1/customer/identity";
const defaultPageLimit = 20;
const maxPageLimit = 50;
const maxPageOffset = 10_000;
const maxFilterLength = 128;

export class AdminReviewsError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "AdminReviewsError";
    this.code = code;
  }
}

export function getAdminReviewsEndpoint(options = {}) {
  let identityEndpoint;
  try {
    identityEndpoint = getCustomerIdentityEndpoint(options);
  } catch {
    throw new AdminReviewsError("Admin reviews are not configured.", "endpoint-not-configured");
  }
  if (typeof identityEndpoint !== "string" || !identityEndpoint.endsWith(customerIdentityPath)) {
    throw new AdminReviewsError("Admin reviews are not configured.", "endpoint-not-configured");
  }
  return `${identityEndpoint.slice(0, -customerIdentityPath.length)}${adminReviewsPath}`;
}

function readBoundedInteger(value, fallback, minimum, maximum) {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  if (!/^\d+$/.test(String(value))) {
    return fallback;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= minimum && parsed <= maximum
    ? parsed
    : fallback;
}

function readOptionalFilter(value) {
  if (typeof value !== "string") {
    return "";
  }
  return value.trim().slice(0, maxFilterLength);
}

export function buildAdminReviewsUrl(endpoint, filters = {}) {
  const params = new URLSearchParams();
  params.set("limit", String(readBoundedInteger(filters.limit, defaultPageLimit, 1, maxPageLimit)));
  params.set("offset", String(readBoundedInteger(filters.offset, 0, 0, maxPageOffset)));
  const rating = readOptionalFilter(filters.rating === undefined ? "" : String(filters.rating));
  const uid = readOptionalFilter(filters.uid);
  const search = readOptionalFilter(filters.search);
  if (/^[1-5]$/.test(rating)) {
    params.set("rating", rating);
  }
  if (uid) {
    params.set("uid", uid);
  }
  if (search) {
    params.set("search", search);
  }
  return `${endpoint}?${params.toString()}`;
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isReviewRow(row) {
  return isRecord(row)
    && typeof row.id === "string" && row.id.length > 0 && row.id.length <= 128
    && typeof row.uid === "string" && row.uid.length > 0 && row.uid.length <= 128
    && Number.isSafeInteger(row.submissionNumber) && row.submissionNumber >= 1 && row.submissionNumber <= 2
    && typeof row.customerEmail === "string" && row.customerEmail.length > 0 && row.customerEmail.length <= 256
    && typeof row.reviewerName === "string" && row.reviewerName.length <= 80
    && Number.isSafeInteger(row.rating) && row.rating >= 1 && row.rating <= 5
    && typeof row.comment === "string" && row.comment.length <= 600
    && Number.isSafeInteger(row.playersCount) && row.playersCount >= 2 && row.playersCount <= 20
    && Number.isSafeInteger(row.roundsPlayed) && row.roundsPlayed >= 1
    && Number.isSafeInteger(row.cardsCompleted) && row.cardsCompleted >= 1
    && ["trial", "subscription", "unknown"].includes(row.accessType)
    && typeof row.planId === "string" && row.planId.length > 0 && row.planId.length <= 64
    && (row.gameId === null
      || (typeof row.gameId === "string" && row.gameId.length > 0 && row.gameId.length <= 128))
    && Number.isSafeInteger(row.completedGamesCountAtSubmission) && row.completedGamesCountAtSubmission >= 1
    && Number.isSafeInteger(row.completedGamesCount) && row.completedGamesCount >= 1
    && Number.isSafeInteger(row.reviewRequestCount) && row.reviewRequestCount >= 1
    && Number.isSafeInteger(row.reviewSubmissionCount) && row.reviewSubmissionCount >= 1 && row.reviewSubmissionCount <= 2
    && (row.nextReviewEligibleGameCount === null
      || (Number.isSafeInteger(row.nextReviewEligibleGameCount) && row.nextReviewEligibleGameCount >= 1))
    && (row.lastReviewPromptAt === null
      || (typeof row.lastReviewPromptAt === "string" && row.lastReviewPromptAt.length <= 128))
    && ["first_pending", "first_dismissed", "waiting_second", "second_pending", "second_dismissed", "completed"]
      .includes(row.reviewJourneyStatus)
    && (row.firstGameCompletedAt === null
      || (typeof row.firstGameCompletedAt === "string" && row.firstGameCompletedAt.length <= 128))
    && ["pending", "dismissed", "submitted"].includes(row.firstGameReviewStatus)
    && typeof row.createdAt === "string" && row.createdAt.length > 0 && row.createdAt.length <= 128;
}

export function normalizeAdminReviewsPage(body) {
  if (
    !isRecord(body)
    || !isRecord(body.summary)
    || !Number.isSafeInteger(body.summary.totalReviews)
    || body.summary.totalReviews < 0
    || typeof body.summary.averageRating !== "number"
    || !Number.isFinite(body.summary.averageRating)
    || body.summary.averageRating < 0
    || body.summary.averageRating > 5
    || !isRecord(body.reviews)
    || !Array.isArray(body.reviews.records)
    || !body.reviews.records.every(isReviewRow)
    || !Number.isSafeInteger(body.reviews.limit)
    || body.reviews.limit < 1
    || !Number.isSafeInteger(body.reviews.offset)
    || body.reviews.offset < 0
    || typeof body.reviews.hasMore !== "boolean"
  ) {
    throw new AdminReviewsError("Admin reviews returned an unexpected response.", "invalid-response");
  }

  return {
    summary: {
      totalReviews: body.summary.totalReviews,
      averageRating: body.summary.averageRating,
    },
    reviews: {
      records: body.reviews.records,
      limit: body.reviews.limit,
      offset: body.reviews.offset,
      hasMore: body.reviews.hasMore,
    },
  };
}

export async function fetchAdminReviews({
  user,
  getToken = getIdToken,
  fetchImpl = fetch,
  resolveReviewsEndpoint = getAdminReviewsEndpoint,
  filters = {},
} = {}) {
  if (!user) {
    throw new AdminReviewsError("Your admin session has expired. Please sign in again.", "unauthorized");
  }

  const endpoint = resolveReviewsEndpoint();
  let token;
  try {
    token = await getToken(user);
  } catch {
    throw new AdminReviewsError("Your admin session has expired. Please sign in again.", "unauthorized");
  }

  let response;
  try {
    response = await fetchImpl(buildAdminReviewsUrl(endpoint, filters), {
      method: "GET",
      headers: {
        authorization: `Bearer ${token}`,
      },
      cache: "no-store",
    });
  } catch {
    throw new AdminReviewsError("Could not reach customer reviews right now.", "service-unavailable");
  }

  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (response.status === 401) {
    throw new AdminReviewsError("Your admin session has expired. Please sign in again.", "unauthorized");
  }
  if (response.status === 403) {
    throw new AdminReviewsError("Administrator access is required to view reviews.", "forbidden");
  }
  if (response.status === 400) {
    throw new AdminReviewsError("Invalid review filters.", "invalid-request");
  }
  if (!response.ok) {
    throw new AdminReviewsError("Customer reviews are temporarily unavailable.", "service-unavailable");
  }

  return normalizeAdminReviewsPage(body);
}
