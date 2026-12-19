import { getIdToken } from "firebase/auth";
import { getCustomerIdentityEndpoint, isCustomerSessionVerified } from "./customer-auth.js";

const customerIdentityPath = "/v1/customer/identity";
const customerReviewPath = "/v1/customer/review";
const customerReviewLifecyclePath = `${customerReviewPath}/lifecycle`;
const paidPlanIds = new Set(["monthly", "quarterly", "yearly", "lifetime"]);

export class CustomerReviewError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "CustomerReviewError";
    this.code = code;
  }
}

export function getCustomerReviewEndpoint(options = {}) {
  let identityEndpoint;
  try {
    identityEndpoint = getCustomerIdentityEndpoint(options);
  } catch {
    throw new CustomerReviewError("Customer reviews are not configured.", "endpoint-not-configured");
  }
  if (typeof identityEndpoint !== "string" || !identityEndpoint.endsWith(customerIdentityPath)) {
    throw new CustomerReviewError("Customer reviews are not configured.", "endpoint-not-configured");
  }
  return `${identityEndpoint.slice(0, -customerIdentityPath.length)}${customerReviewPath}`;
}

export function getCustomerReviewLifecycleEndpoint(options = {}) {
  let identityEndpoint;
  try {
    identityEndpoint = getCustomerIdentityEndpoint(options);
  } catch {
    throw new CustomerReviewError("Customer reviews are not configured.", "endpoint-not-configured");
  }
  if (typeof identityEndpoint !== "string" || !identityEndpoint.endsWith(customerIdentityPath)) {
    throw new CustomerReviewError("Customer reviews are not configured.", "endpoint-not-configured");
  }
  return `${identityEndpoint.slice(0, -customerIdentityPath.length)}${customerReviewLifecyclePath}`;
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeCustomerReview(value) {
  if (!isRecord(value)) {
    return null;
  }
  if (
    typeof value.id !== "string"
    || typeof value.uid !== "string"
    || !Number.isSafeInteger(value.submissionNumber)
    || value.submissionNumber < 1
    || value.submissionNumber > 2
    || typeof value.rating !== "number"
    || !Number.isSafeInteger(value.rating)
    || value.rating < 1
    || value.rating > 5
    || typeof value.comment !== "string"
    || typeof value.createdAt !== "string"
  ) {
    return null;
  }
  return value;
}

function normalizeCustomerReviewStatus(body) {
  if (
    !isRecord(body)
    || typeof body.hasReviewed !== "boolean"
    || typeof body.hasCompletedFirstGame !== "boolean"
    || typeof body.dismissed !== "boolean"
    || !(
      body.reviewStatus === null
      || [
        "first_pending",
        "first_dismissed",
        "waiting_second",
        "second_pending",
        "second_dismissed",
        "completed",
      ].includes(body.reviewStatus)
    )
    || !(
      body.accessType === null
      || body.accessType === "trial"
      || body.accessType === "subscription"
      || body.accessType === "unknown"
    )
    || !(body.planId === null || typeof body.planId === "string")
    || !Number.isSafeInteger(body.completedGamesCount) || body.completedGamesCount < 0
    || !Number.isSafeInteger(body.reviewRequestCount) || body.reviewRequestCount < 0
    || !Number.isSafeInteger(body.reviewSubmissionCount) || body.reviewSubmissionCount < 0 || body.reviewSubmissionCount > 2
    || !(body.firstReviewRating === null || (Number.isSafeInteger(body.firstReviewRating) && body.firstReviewRating >= 1 && body.firstReviewRating <= 5))
    || !(body.secondReviewRating === null || (Number.isSafeInteger(body.secondReviewRating) && body.secondReviewRating >= 1 && body.secondReviewRating <= 5))
    || !(body.firstReviewSubmittedAt === null || typeof body.firstReviewSubmittedAt === "string")
    || !(body.secondReviewSubmittedAt === null || typeof body.secondReviewSubmittedAt === "string")
    || !(body.nextReviewEligibleGameCount === null || (Number.isSafeInteger(body.nextReviewEligibleGameCount) && body.nextReviewEligibleGameCount >= 0))
    || typeof body.reviewJourneyCompleted !== "boolean"
    || !(body.lastReviewPromptAt === null || typeof body.lastReviewPromptAt === "string")
    || typeof body.shouldPrompt !== "boolean"
    || !(body.promptGameId === null || (
      typeof body.promptGameId === "string"
      && /^[A-Za-z0-9_-]{1,128}$/.test(body.promptGameId)
    ))
    || !(body.promptNumber === null || body.promptNumber === 1 || body.promptNumber === 2)
  ) {
    throw new CustomerReviewError("Customer review status returned an unexpected response.", "invalid-response");
  }
  const review = body.review === null ? null : normalizeCustomerReview(body.review);
  if ((body.review !== null && !review)
    || (body.shouldPrompt && (!body.promptGameId || body.promptNumber === null))) {
    throw new CustomerReviewError("Customer review status returned an unexpected response.", "invalid-response");
  }
  return {
    hasReviewed: body.hasReviewed,
    hasCompletedFirstGame: body.hasCompletedFirstGame,
    dismissed: body.dismissed,
    reviewStatus: body.reviewStatus,
    accessType: body.accessType,
    planId: body.planId,
    completedGamesCount: body.completedGamesCount,
    reviewRequestCount: body.reviewRequestCount,
    reviewSubmissionCount: body.reviewSubmissionCount,
    firstReviewRating: body.firstReviewRating,
    secondReviewRating: body.secondReviewRating,
    firstReviewSubmittedAt: body.firstReviewSubmittedAt,
    secondReviewSubmittedAt: body.secondReviewSubmittedAt,
    nextReviewEligibleGameCount: body.nextReviewEligibleGameCount,
    reviewJourneyCompleted: body.reviewJourneyCompleted,
    lastReviewPromptAt: body.lastReviewPromptAt,
    shouldPrompt: body.shouldPrompt,
    promptGameId: body.promptGameId,
    promptNumber: body.promptNumber,
    review,
  };
}

async function postCustomerReviewLifecycle({
  user,
  body,
  getToken = getIdToken,
  fetchImpl = fetch,
  resolveLifecycleEndpoint = getCustomerReviewLifecycleEndpoint,
} = {}) {
  if (!user || !isCustomerSessionVerified(user)) {
    throw new CustomerReviewError("Verify your email address before updating review status.", "unauthenticated");
  }

  const endpoint = resolveLifecycleEndpoint();
  let token;
  try {
    token = await getToken(user);
  } catch {
    throw new CustomerReviewError("Your session expired. Sign in again to update review status.", "unauthorized");
  }

  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    throw new CustomerReviewError("Could not reach the review service right now.", "service-unavailable");
  }

  let result = null;
  try {
    result = await response.json();
  } catch {
    result = null;
  }
  if (response.status === 401 || response.status === 403) {
    throw new CustomerReviewError("Sign in again to update review status.", "unauthorized");
  }
  if (!response.ok) {
    throw new CustomerReviewError(
      isRecord(result) && typeof result.error === "string"
        ? result.error
        : "Could not save your review status. Please try again.",
      response.status === 400
        ? "invalid-input"
        : response.status === 409
          ? "conflict"
          : "service-unavailable",
    );
  }
  return normalizeCustomerReviewStatus(result);
}

export async function fetchCustomerReviewStatus({
  user,
  getToken = getIdToken,
  fetchImpl = fetch,
  resolveReviewEndpoint = getCustomerReviewEndpoint,
} = {}) {
  if (!user || !isCustomerSessionVerified(user)) {
    throw new CustomerReviewError("Verify your email address before loading your review status.", "unauthenticated");
  }

  const endpoint = resolveReviewEndpoint();
  let token;
  try {
    token = await getToken(user);
  } catch {
    throw new CustomerReviewError("Sign in again before checking your review status.", "unauthorized");
  }

  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: "GET",
      headers: {
        authorization: `Bearer ${token}`,
      },
      cache: "no-store",
    });
  } catch {
    throw new CustomerReviewError("Could not reach the review service right now.", "service-unavailable");
  }

  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (response.status === 401 || response.status === 403) {
    throw new CustomerReviewError("Sign in again to access reviews.", "unauthorized");
  }
  if (!response.ok) {
    throw new CustomerReviewError("Could not check review status right now.", "service-unavailable");
  }
  return normalizeCustomerReviewStatus(body);
}

export async function recordCustomerFirstGameCompletion({
  user,
  accessType,
  planId,
  reviewerName = "",
  playersCount = 2,
  roundsPlayed = 1,
  cardsCompleted = 1,
  gameId,
  getToken = getIdToken,
  fetchImpl = fetch,
  resolveLifecycleEndpoint = getCustomerReviewLifecycleEndpoint,
} = {}) {
  const validPlan = accessType === "trial"
    ? planId === "free-trial"
    : accessType === "subscription" && paidPlanIds.has(planId);
  if (!validPlan
    || typeof reviewerName !== "string"
    || typeof gameId !== "string"
    || !/^[A-Za-z0-9_-]{1,128}$/.test(gameId)
    || !Number.isSafeInteger(playersCount) || playersCount < 2 || playersCount > 20
    || !Number.isSafeInteger(roundsPlayed) || roundsPlayed < 1
    || !Number.isSafeInteger(cardsCompleted) || cardsCompleted < 1) {
    throw new CustomerReviewError("The completed game details are invalid.", "invalid-input");
  }
  return postCustomerReviewLifecycle({
    user,
    body: {
      action: "complete",
      accessType,
      planId,
      reviewerName: reviewerName.trim().slice(0, 80),
      playersCount,
      roundsPlayed,
      cardsCompleted,
      gameId,
    },
    getToken,
    fetchImpl,
    resolveLifecycleEndpoint,
  });
}

export async function dismissCustomerFirstGameReview({
  user,
  promptGameId,
  getToken = getIdToken,
  fetchImpl = fetch,
  resolveLifecycleEndpoint = getCustomerReviewLifecycleEndpoint,
} = {}) {
  if (typeof promptGameId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(promptGameId)) {
    throw new CustomerReviewError("The review request is no longer active.", "invalid-input");
  }
  return postCustomerReviewLifecycle({
    user,
    body: { action: "dismiss", promptGameId },
    getToken,
    fetchImpl,
    resolveLifecycleEndpoint,
  });
}

export async function submitCustomerReview({
  user,
  rating,
  comment = "",
  reviewerName = "",
  promptGameId,
  getToken = getIdToken,
  fetchImpl = fetch,
  resolveReviewEndpoint = getCustomerReviewEndpoint,
} = {}) {
  if (!user || !isCustomerSessionVerified(user)) {
    throw new CustomerReviewError("Sign in and verify your email address before submitting a review.", "unauthenticated");
  }
  if (!Number.isSafeInteger(rating) || rating < 1 || rating > 5) {
    throw new CustomerReviewError("Choose a reaction from 1 to 5.", "invalid-input");
  }
  if (typeof comment !== "string" || typeof reviewerName !== "string"
    || typeof promptGameId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(promptGameId)) {
    throw new CustomerReviewError("Enter valid review text.", "invalid-input");
  }

  const normalizedComment = comment.trim().replace(/\s+/g, " ");
  if (normalizedComment.length > 600) {
    throw new CustomerReviewError("Review comments can be at most 600 characters.", "invalid-input");
  }
  const normalizedReviewerName = reviewerName.trim().replace(/\s+/g, " ").slice(0, 80);

  const endpoint = resolveReviewEndpoint();
  let token;
  try {
    token = await getToken(user);
  } catch {
    throw new CustomerReviewError("Your session expired. Sign in again to submit your review.", "unauthorized");
  }

  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        rating,
        comment: normalizedComment,
        reviewerName: normalizedReviewerName,
        promptGameId,
      }),
      cache: "no-store",
    });
  } catch {
    throw new CustomerReviewError("Could not reach the review service. Please try again.", "service-unavailable");
  }

  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (response.status === 409) {
    const status = normalizeCustomerReviewStatus(body);
    return {
      submitted: false,
      alreadySubmitted: body.alreadySubmitted === true,
      ...status,
    };
  }
  if (response.status === 400) {
    throw new CustomerReviewError(
      isRecord(body) && typeof body.error === "string"
        ? body.error
        : "Choose a reaction from 1 to 5.",
      "invalid-input",
    );
  }
  if (response.status === 401 || response.status === 403) {
    throw new CustomerReviewError("Your session expired. Sign in again to submit your review.", "unauthorized");
  }
  if (!response.ok || !isRecord(body) || body.submitted !== true) {
    throw new CustomerReviewError("Could not save your review right now. Please try again.", "service-unavailable");
  }

  const status = normalizeCustomerReviewStatus(body);
  return {
    submitted: true,
    alreadySubmitted: false,
    ...status,
  };
}
