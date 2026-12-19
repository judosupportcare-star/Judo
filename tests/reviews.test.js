import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CustomerReviewError,
  dismissCustomerFirstGameReview,
  fetchCustomerReviewStatus,
  getCustomerReviewEndpoint,
  getCustomerReviewLifecycleEndpoint,
  recordCustomerFirstGameCompletion,
  submitCustomerReview,
} from "../src/components/customer-reviews.js";
import {
  AdminReviewsError,
  buildAdminReviewsUrl,
  fetchAdminReviews,
  getAdminReviewsEndpoint,
  normalizeAdminReviewsPage,
} from "../src/admin/reviews-data.js";

const emptyStatus = {
  hasReviewed: false,
  hasCompletedFirstGame: false,
  dismissed: false,
  reviewStatus: null,
  accessType: null,
  planId: null,
  completedGamesCount: 0,
  reviewRequestCount: 0,
  reviewSubmissionCount: 0,
  firstReviewRating: null,
  secondReviewRating: null,
  firstReviewSubmittedAt: null,
  secondReviewSubmittedAt: null,
  nextReviewEligibleGameCount: null,
  reviewJourneyCompleted: false,
  lastReviewPromptAt: null,
  shouldPrompt: false,
  promptGameId: null,
  promptNumber: null,
  review: null,
};

const firstPromptStatus = {
  ...emptyStatus,
  hasCompletedFirstGame: true,
  reviewStatus: "first_pending",
  accessType: "trial",
  planId: "free-trial",
  completedGamesCount: 1,
  reviewRequestCount: 1,
  shouldPrompt: true,
  promptGameId: "game-1",
  promptNumber: 1,
};

const firstReview = {
  id: "rev_1",
  uid: "cust-1",
  submissionNumber: 1,
  customerEmail: "aarav@example.com",
  reviewerName: "Aarav",
  rating: 5,
  comment: "Super fun with friends!",
  playersCount: 4,
  roundsPlayed: 2,
  cardsCompleted: 5,
  accessType: "trial",
  planId: "free-trial",
  gameId: "game-1",
  completedGamesCountAtSubmission: 1,
  createdAt: "2026-11-30 17:30:00",
};

test("customer and admin review endpoints derive from trusted identity base", () => {
  const options = { isDevelopment: true };
  assert.equal(getCustomerReviewEndpoint(options), "/__local-payment-api/v1/customer/review");
  assert.equal(getCustomerReviewLifecycleEndpoint(options), "/__local-payment-api/v1/customer/review/lifecycle");
  assert.equal(getAdminReviewsEndpoint(options), "/__local-payment-api/v1/admin/reviews");
});

test("fetchCustomerReviewStatus validates persistent journey state", async () => {
  const user = { uid: "cust-1", emailVerified: true };
  let authHeader = "";
  const status = await fetchCustomerReviewStatus({
    user,
    getToken: async () => "token-customer-1",
    resolveReviewEndpoint: () => "https://api.judo.test/v1/customer/review",
    fetchImpl: async (url, init) => {
      assert.equal(url, "https://api.judo.test/v1/customer/review");
      authHeader = init.headers.authorization;
      return new Response(JSON.stringify(emptyStatus), { status: 200 });
    },
  });
  assert.equal(authHeader, "Bearer token-customer-1");
  assert.deepEqual(status, emptyStatus);
});

test("completed games require a unique game id and dismissals bind to one prompt", async () => {
  const user = { uid: "cust-1", emailVerified: true };
  await assert.rejects(
    () => recordCustomerFirstGameCompletion({
      user,
      accessType: "trial",
      planId: "free-trial",
      gameId: "invalid room id",
    }),
    (error) => error instanceof CustomerReviewError && error.code === "invalid-input",
  );

  let completionBody;
  const completion = await recordCustomerFirstGameCompletion({
    user,
    accessType: "trial",
    planId: "free-trial",
    reviewerName: "Aarav",
    playersCount: 4,
    roundsPlayed: 2,
    cardsCompleted: 10,
    gameId: "game-1",
    getToken: async () => "token-customer-1",
    resolveLifecycleEndpoint: () => "https://api.judo.test/v1/customer/review/lifecycle",
    fetchImpl: async (url, init) => {
      assert.equal(url, "https://api.judo.test/v1/customer/review/lifecycle");
      completionBody = JSON.parse(init.body);
      return new Response(JSON.stringify(firstPromptStatus), { status: 200 });
    },
  });
  assert.deepEqual(completionBody, {
    action: "complete",
    accessType: "trial",
    planId: "free-trial",
    reviewerName: "Aarav",
    playersCount: 4,
    roundsPlayed: 2,
    cardsCompleted: 10,
    gameId: "game-1",
  });
  assert.equal(completion.shouldPrompt, true);

  const dismissed = await dismissCustomerFirstGameReview({
    user,
    promptGameId: "game-1",
    getToken: async () => "token-customer-1",
    resolveLifecycleEndpoint: () => "https://api.judo.test/v1/customer/review/lifecycle",
    fetchImpl: async (_url, init) => {
      assert.deepEqual(JSON.parse(init.body), { action: "dismiss", promptGameId: "game-1" });
      return new Response(JSON.stringify({
        ...firstPromptStatus,
        dismissed: true,
        reviewStatus: "first_dismissed",
        shouldPrompt: false,
        promptGameId: null,
        promptNumber: null,
      }), { status: 200 });
    },
  });
  assert.equal(dismissed.dismissed, true);
  assert.equal(dismissed.reviewStatus, "first_dismissed");
});

test("review submission sends the active prompt id and preserves a second-stage status", async () => {
  const user = { uid: "cust-1", emailVerified: true };
  await assert.rejects(
    () => submitCustomerReview({ user, rating: 6, promptGameId: "game-1" }),
    (error) => error instanceof CustomerReviewError && error.code === "invalid-input",
  );

  let postedBody = null;
  const waitingSecond = {
    ...emptyStatus,
    hasReviewed: true,
    hasCompletedFirstGame: true,
    reviewStatus: "waiting_second",
    accessType: "trial",
    planId: "free-trial",
    completedGamesCount: 1,
    reviewRequestCount: 1,
    reviewSubmissionCount: 1,
    firstReviewRating: 3,
    firstReviewSubmittedAt: "2026-11-30 17:30:00",
    nextReviewEligibleGameCount: 4,
    review: { ...firstReview, rating: 3 },
  };
  const created = await submitCustomerReview({
    user,
    rating: 3,
    comment: "  Needs work.  ",
    reviewerName: "Aarav",
    promptGameId: "game-1",
    getToken: async () => "token-customer-1",
    resolveReviewEndpoint: () => "https://api.judo.test/v1/customer/review",
    fetchImpl: async (_url, init) => {
      postedBody = JSON.parse(init.body);
      return new Response(JSON.stringify({
        submitted: true,
        ...waitingSecond,
      }), { status: 201 });
    },
  });

  assert.deepEqual(postedBody, {
    rating: 3,
    comment: "Needs work.",
    reviewerName: "Aarav",
    promptGameId: "game-1",
  });
  assert.equal(created.submitted, true);
  assert.equal(created.reviewJourneyCompleted, false);
  assert.equal(created.reviewStatus, "waiting_second");

  const duplicate = await submitCustomerReview({
    user,
    rating: 5,
    promptGameId: "game-1",
    getToken: async () => "token-customer-1",
    resolveReviewEndpoint: () => "https://api.judo.test/v1/customer/review",
    fetchImpl: async () => new Response(JSON.stringify({
      error: "This review request has already been submitted.",
      alreadySubmitted: true,
      ...waitingSecond,
    }), { status: 409 }),
  });
  assert.equal(duplicate.submitted, false);
  assert.equal(duplicate.alreadySubmitted, true);
  assert.equal(duplicate.reviewSubmissionCount, 1);
});

test("admin review rows validate separate submission numbers and journey status", async () => {
  const url = buildAdminReviewsUrl("https://api.judo.test/v1/admin/reviews", {
    limit: 20,
    offset: 0,
    rating: "5",
    uid: "cust-1",
    search: "Aarav",
  });
  assert.equal(
    url,
    "https://api.judo.test/v1/admin/reviews?limit=20&offset=0&rating=5&uid=cust-1&search=Aarav",
  );

  const page = await fetchAdminReviews({
    user: { uid: "admin-1" },
    getToken: async () => "admin-token",
    resolveReviewsEndpoint: () => "https://api.judo.test/v1/admin/reviews",
    filters: { rating: "5", search: "Aarav" },
    fetchImpl: async () => new Response(JSON.stringify({
      summary: { totalReviews: 1, averageRating: 5 },
      reviews: {
        records: [{
          ...firstReview,
          completedGamesCount: 1,
          reviewRequestCount: 1,
          reviewSubmissionCount: 1,
          nextReviewEligibleGameCount: null,
          lastReviewPromptAt: "2026-11-30 17:20:00",
          reviewJourneyStatus: "completed",
          firstGameCompletedAt: "2026-11-30 17:20:00",
          firstGameReviewStatus: "submitted",
        }],
        limit: 20,
        offset: 0,
        hasMore: false,
      },
    }), { status: 200 }),
  });
  assert.equal(page.summary.totalReviews, 1);
  assert.equal(page.reviews.records[0].submissionNumber, 1);
  assert.equal(page.reviews.records[0].reviewJourneyStatus, "completed");

  assert.throws(
    () => normalizeAdminReviewsPage({ summary: { totalReviews: 0 }, reviews: {} }),
    (error) => error instanceof AdminReviewsError && error.code === "invalid-response",
  );
});
