import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createWorker } from "../src/index.ts";
import {
  FirebaseAdminAuthenticationError,
  FirebaseAdminForbiddenError,
  type FirebaseAdminIdentity,
} from "../src/auth/firebase-admin.ts";
import {
  FirebaseCustomerTokenError,
  type FirebaseCustomerIdentity,
} from "../src/auth/firebase-customer.ts";

const workerRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const migrationNames = [
  "0001_baseline.sql",
  "0002_customer_entitlements.sql",
  "0003_server_managed_payment_recovery.sql",
  "0004_audited_payment_order_resolution.sql",
  "0005_processed_payment_refunds.sql",
  "0006_customer_reviews.sql",
  "0007_promo_coupons.sql",
  "0008_admin_management.sql",
  "0009_finance_records.sql",
  "0010_free_trial_settings.sql",
  "0011_expand_free_trial_card_limit.sql",
  "0012_trial_game_cards.sql",
  "0013_archive_subscription_plans.sql",
  "0014_free_trial_plan_copy.sql",
  "0015_admin_planner_notifications.sql",
  "0016_trial_plan_features.sql",
  "0017_payment_order_plan_duration.sql",
  "0018_customer_support_and_notifications.sql",
  "0019_first_game_review_lifecycle.sql",
  "0020_guest_customer_support.sql",
  "0021_first_game_review_game_id.sql",
  "0022_subscription_plan_max_players.sql",
  "0023_trial_game_max_players.sql",
  "0024_expand_player_cap_to_20.sql",
  "0025_penalty_card_plan_access.sql",
  "0026_free_trial_penalty_card_access.sql",
  "0027_customer_consent_and_support_workflow.sql",
  "0028_current_customer_policy_consent.sql",
  "0029_customer_notifications.sql",
  "0030_review_journey.sql",
];
const migrationSources = migrationNames.map((migration) => readFileSync(join(workerRoot, "migrations", migration), "utf8"));
const migrationSql = migrationSources.join("\n");
const migrationSqlBeforeReviewJourney = migrationSources.slice(0, -1).join("\n");
const reviewJourneyMigrationSql = migrationSources.at(-1) ?? "";

function createSqliteD1({ includeReviewJourney = true } = {}) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(includeReviewJourney ? migrationSql : migrationSqlBeforeReviewJourney);
  sqlite.prepare(`
    INSERT INTO customer_policy_current (id, policy_digest, policy_versions_json, updated_at_ms)
    VALUES (1, ?, ?, ?)
  `).run(
    "a".repeat(64),
    JSON.stringify({ terms: 0, privacy: 0, community: 0, refund: 0 }),
    Date.now(),
  );
  const consent = sqlite.prepare(`
    INSERT INTO customer_policy_consents
      (id, uid, customer_email, policy_digest, policy_versions_json, accepted_at_ms)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  for (const [uid, email] of [
    ["cust_a", "alice@example.com"],
    ["cust_b", "bob@example.com"],
    ["cust_c", "casey@example.com"],
  ]) {
    consent.run(
      `consent-${uid}`,
      uid,
      email,
      "a".repeat(64),
      JSON.stringify({ terms: 0, privacy: 0, community: 0, refund: 0 }),
      Date.now(),
    );
  }

  let batchTail = Promise.resolve();
  const wrapPrepared = (sql: string, boundValues: (string | number | null)[] = []) => ({
    bind(...values: (string | number | null)[]) {
      return wrapPrepared(sql, values);
    },
    async all<T>() {
      const statement = sqlite.prepare(sql);
      const rows = statement.all(...boundValues) as T[];
      return { results: rows };
    },
    async first<T>() {
      const statement = sqlite.prepare(sql);
      return (statement.get(...boundValues) as T | undefined) ?? null;
    },
    async run() {
      const statement = sqlite.prepare(sql);
      const result = statement.run(...boundValues);
      return {
        success: true,
        meta: { changes: Number(result.changes) },
      };
    },
  });

  return {
    sqlite,
    prepare(query: string) {
      return wrapPrepared(query);
    },
    async batch(statements: ReturnType<typeof wrapPrepared>[]) {
      const currentBatch = batchTail.then(async () => {
        sqlite.exec("BEGIN IMMEDIATE");
        try {
          const results = [];
          for (const statement of statements) {
            results.push(await statement.run());
          }
          sqlite.exec("COMMIT");
          return results;
        } catch (error) {
          sqlite.exec("ROLLBACK");
          throw error;
        }
      });
      batchTail = currentBatch.then(() => undefined, () => undefined);
      return currentBatch;
    },
  };
}

function createTestWorker() {
  const customersByToken = new Map<string, FirebaseCustomerIdentity>([
    ["customer-a", { uid: "cust_a", email: "alice@example.com" }],
    ["customer-a-device2", { uid: "cust_a", email: "alice@example.com" }],
    ["customer-b", { uid: "cust_b", email: "bob@example.com" }],
    ["customer-c", { uid: "cust_c", email: "casey@example.com" }],
  ]);
  const adminsByToken = new Map<string, FirebaseAdminIdentity>([
    ["admin-1", { uid: "admin_1", email: "admin@judo.test", role: "admin" }],
  ]);

  let idCounter = 0;
  return createWorker(
    async (request) => {
      const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
      const customer = customersByToken.get(token);
      if (!customer) {
        throw new FirebaseCustomerTokenError();
      }
      return customer;
    },
    {
      idGenerator: () => `uuid-${++idCounter}`,
      now: () => Date.UTC(2026, 10, 30, 17, 30, 0),
      authenticateAdmin: async (request) => {
        const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
        if (!token) {
          throw new FirebaseAdminAuthenticationError();
        }
        const admin = adminsByToken.get(token);
        if (!admin) {
          throw new FirebaseAdminForbiddenError();
        }
        return admin;
      },
    },
  );
}

async function customerRequest(worker: ReturnType<typeof createTestWorker>, db: ReturnType<typeof createSqliteD1>, token: string, path: string, body?: unknown) {
  const response = await worker.fetch(new Request(`https://worker.test${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), { DB: db });
  return response;
}

async function completeGame(worker: ReturnType<typeof createTestWorker>, db: ReturnType<typeof createSqliteD1>, token: string, gameId: string) {
  const response = await customerRequest(worker, db, token, "/v1/customer/review/lifecycle", {
    action: "complete",
    accessType: "trial",
    planId: "free-trial",
    reviewerName: "JUDO Player",
    playersCount: 4,
    roundsPlayed: 2,
    cardsCompleted: 8,
    gameId,
  });
  assert.equal(response.status, 200);
  return response.json() as Promise<Record<string, unknown>>;
}

async function submitReview(worker: ReturnType<typeof createTestWorker>, db: ReturnType<typeof createSqliteD1>, token: string, promptGameId: string, rating: number) {
  return customerRequest(worker, db, token, "/v1/customer/review", {
    promptGameId,
    rating,
    reviewerName: "JUDO Player",
    comment: `Review ${rating}`,
  });
}

test("review journey migration preserves a legacy negative review and schedules its final request", async () => {
  const db = createSqliteD1({ includeReviewJourney: false });
  db.sqlite.prepare(`
    INSERT INTO customer_first_game_reviews (
      uid, customer_email, reviewer_name, access_type, plan_id,
      players_count, rounds_played, cards_completed, status, game_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    "cust_a",
    "alice@example.com",
    "Alice",
    "trial",
    "free-trial",
    4,
    1,
    8,
    "submitted",
    "legacy-game-1",
  );
  db.sqlite.prepare(`
    INSERT INTO customer_reviews (
      id, uid, customer_email, reviewer_name, rating, comment,
      players_count, rounds_played, cards_completed, access_type, plan_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    "legacy-review-1",
    "cust_a",
    "alice@example.com",
    "Alice",
    2,
    "Needs improvement",
    4,
    1,
    8,
    "trial",
    "free-trial",
  );
  db.sqlite.prepare(`
    INSERT INTO customer_first_game_reviews (
      uid, customer_email, reviewer_name, access_type, plan_id,
      players_count, rounds_played, cards_completed, status, review_submitted_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    "cust_b",
    "bob@example.com",
    "",
    "trial",
    "free-trial",
    2,
    1,
    1,
    "submitted",
    "2026-11-29 17:30:00",
  );
  db.sqlite.exec(reviewJourneyMigrationSql);

  const migratedReview = db.sqlite.prepare(`
    SELECT submission_number, rating, game_id FROM customer_reviews WHERE uid = ?
  `).get("cust_a") as { submission_number: number; rating: number; game_id: string };
  assert.deepEqual({ ...migratedReview }, {
    submission_number: 1,
    rating: 2,
    game_id: "legacy-game-1",
  });
  const migratedJourney = db.sqlite.prepare(`
    SELECT completed_games_count, review_request_count, review_submission_count,
      first_review_rating, next_review_eligible_game_count, review_journey_completed,
      journey_status
    FROM customer_first_game_reviews WHERE uid = ?
  `).get("cust_a") as Record<string, unknown>;
  assert.deepEqual({ ...migratedJourney }, {
    completed_games_count: 1,
    review_request_count: 1,
    review_submission_count: 1,
    first_review_rating: 2,
    next_review_eligible_game_count: 4,
    review_journey_completed: 0,
    journey_status: "waiting_second",
  });
  assert.equal(
    db.sqlite.prepare("SELECT prompt_evaluated FROM customer_review_game_completions WHERE uid = ? AND game_id = ?")
      .get("cust_a", "legacy-game-1")?.prompt_evaluated,
    1,
  );
  const deletedLegacyLock = db.sqlite.prepare(`
    SELECT review_submission_count, review_journey_completed, journey_status,
      first_review_submitted_at
    FROM customer_first_game_reviews WHERE uid = ?
  `).get("cust_b") as Record<string, unknown>;
  assert.deepEqual({ ...deletedLegacyLock }, {
    review_submission_count: 1,
    review_journey_completed: 1,
    journey_status: "completed",
    first_review_submitted_at: "2026-11-29 17:30:00",
  });

  const worker = createTestWorker();
  const statusResponse = await customerRequest(worker, db, "customer-a-device2", "/v1/customer/review");
  const status = await statusResponse.json() as Record<string, unknown>;
  assert.equal(status.reviewStatus, "waiting_second");
  assert.equal(status.reviewJourneyCompleted, false);
  assert.equal(status.nextReviewEligibleGameCount, 4);
  const nextGame = await completeGame(worker, db, "customer-a-device2", "legacy-game-2");
  assert.equal(nextGame.shouldPrompt, false);
  assert.equal(nextGame.completedGamesCount, 2);
  const lockedUserGame = await completeGame(worker, db, "customer-b", "legacy-game-deleted-user");
  assert.equal(lockedUserGame.shouldPrompt, false);
  assert.equal(lockedUserGame.reviewJourneyCompleted, true);

  db.sqlite.close();
});

test("review prompts are account-based, idempotent, dismissible, and stop after a positive submission", async () => {
  const db = createSqliteD1();
  const worker = createTestWorker();

  const before = await customerRequest(worker, db, "customer-a", "/v1/customer/review");
  assert.equal(before.status, 200);
  assert.deepEqual(await before.json(), {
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
  });

  const missingGameId = await customerRequest(worker, db, "customer-a", "/v1/customer/review/lifecycle", {
    action: "complete",
    accessType: "trial",
    planId: "free-trial",
  });
  assert.equal(missingGameId.status, 400);

  const firstCompletion = await completeGame(worker, db, "customer-a", "game-a1");
  assert.equal(firstCompletion.shouldPrompt, true);
  assert.equal(firstCompletion.promptNumber, 1);
  assert.equal(firstCompletion.completedGamesCount, 1);
  assert.equal(firstCompletion.reviewRequestCount, 1);

  const duplicateCompletion = await completeGame(worker, db, "customer-a", "game-a1");
  assert.equal(duplicateCompletion.shouldPrompt, true);
  assert.equal(duplicateCompletion.completedGamesCount, 1);
  assert.equal(duplicateCompletion.reviewRequestCount, 1);

  const secondTabCompletion = await completeGame(worker, db, "customer-a-device2", "game-a2");
  assert.equal(secondTabCompletion.shouldPrompt, false);
  assert.equal(secondTabCompletion.completedGamesCount, 2);
  assert.equal(secondTabCompletion.reviewRequestCount, 1);

  const refreshedStatus = await customerRequest(worker, db, "customer-a-device2", "/v1/customer/review");
  const statusAfterRefresh = await refreshedStatus.json() as Record<string, unknown>;
  assert.equal(statusAfterRefresh.shouldPrompt, false);
  assert.equal(statusAfterRefresh.reviewStatus, "first_pending");

  const dismissed = await customerRequest(worker, db, "customer-a", "/v1/customer/review/lifecycle", {
    action: "dismiss",
    promptGameId: "game-a1",
  });
  assert.equal(dismissed.status, 200);
  const dismissedBody = await dismissed.json() as Record<string, unknown>;
  assert.equal(dismissedBody.reviewStatus, "first_dismissed");
  assert.equal(dismissedBody.dismissed, true);

  const nextCompletion = await completeGame(worker, db, "customer-a", "game-a3");
  assert.equal(nextCompletion.shouldPrompt, true);
  assert.equal(nextCompletion.promptNumber, 1);
  assert.equal(nextCompletion.reviewRequestCount, 2);

  const secondDismissal = await customerRequest(worker, db, "customer-a", "/v1/customer/review/lifecycle", {
    action: "dismiss",
    promptGameId: "game-a3",
  });
  assert.equal(secondDismissal.status, 200);
  const repeatedRetry = await completeGame(worker, db, "customer-a", "game-a4");
  assert.equal(repeatedRetry.shouldPrompt, true);
  assert.equal(repeatedRetry.reviewRequestCount, 3);

  const created = await submitReview(worker, db, "customer-a", "game-a4", 5);
  assert.equal(created.status, 201);
  const createdBody = await created.json() as {
    hasReviewed: boolean;
    reviewJourneyCompleted: boolean;
    reviewSubmissionCount: number;
    reviewStatus: string;
    review: { submissionNumber: number; gameId: string; completedGamesCountAtSubmission: number };
  };
  assert.equal(createdBody.hasReviewed, true);
  assert.equal(createdBody.reviewJourneyCompleted, true);
  assert.equal(createdBody.reviewSubmissionCount, 1);
  assert.equal(createdBody.reviewStatus, "completed");
  assert.equal(createdBody.review.submissionNumber, 1);
  assert.equal(createdBody.review.gameId, "game-a4");
  assert.equal(createdBody.review.completedGamesCountAtSubmission, 4);

  const duplicateSubmission = await submitReview(worker, db, "customer-a", "game-a4", 2);
  assert.equal(duplicateSubmission.status, 409);

  const anotherCompletion = await completeGame(worker, db, "customer-a-device2", "game-a5");
  assert.equal(anotherCompletion.shouldPrompt, false);
  assert.equal(anotherCompletion.reviewJourneyCompleted, true);

  const adminDenied = await customerRequest(worker, db, "customer-a", "/v1/admin/reviews");
  assert.equal(adminDenied.status, 403);
  const adminReviews = await worker.fetch(new Request("https://worker.test/v1/admin/reviews", {
    headers: { authorization: "Bearer admin-1" },
  }), { DB: db });
  assert.equal(adminReviews.status, 200);
  const adminBody = await adminReviews.json() as {
    summary: { totalReviews: number };
    reviews: { records: Array<Record<string, unknown>> };
  };
  assert.equal(adminBody.summary.totalReviews, 1);
  assert.equal(adminBody.reviews.records[0]?.submissionNumber, 1);
  assert.equal(adminBody.reviews.records[0]?.reviewJourneyStatus, "completed");
  assert.equal(adminBody.reviews.records[0]?.customerEmail, "alice@example.com");
  assert.equal(adminBody.reviews.records[0]?.reviewRequestCount, 3);
  assert.equal(adminBody.reviews.records[0]?.completedGamesCount, 5);

  db.sqlite.close();
});

test("negative reviews wait three completed games, then allow one final retry and preserve both records", async () => {
  const db = createSqliteD1();
  const worker = createTestWorker();

  const firstCompletion = await completeGame(worker, db, "customer-b", "game-b1");
  assert.equal(firstCompletion.shouldPrompt, true);
  const firstReview = await submitReview(worker, db, "customer-b", "game-b1", 3);
  assert.equal(firstReview.status, 201);
  const firstReviewBody = await firstReview.json() as Record<string, unknown>;
  assert.equal(firstReviewBody.reviewStatus, "waiting_second");
  assert.equal(firstReviewBody.reviewJourneyCompleted, false);
  assert.equal(firstReviewBody.nextReviewEligibleGameCount, 4);

  const secondGame = await completeGame(worker, db, "customer-b", "game-b2");
  assert.equal(secondGame.shouldPrompt, false);
  assert.equal(secondGame.completedGamesCount, 2);
  const thirdGame = await completeGame(worker, db, "customer-b", "game-b3");
  assert.equal(thirdGame.shouldPrompt, false);
  assert.equal(thirdGame.completedGamesCount, 3);
  const fourthGame = await completeGame(worker, db, "customer-b", "game-b4");
  assert.equal(fourthGame.shouldPrompt, true);
  assert.equal(fourthGame.promptNumber, 2);
  assert.equal(fourthGame.reviewRequestCount, 2);

  const statusFromAnotherTab = await customerRequest(worker, db, "customer-b", "/v1/customer/review");
  const secondTabStatus = await statusFromAnotherTab.json() as Record<string, unknown>;
  assert.equal(secondTabStatus.shouldPrompt, false);
  assert.equal(secondTabStatus.reviewStatus, "second_pending");

  const dismissed = await customerRequest(worker, db, "customer-b", "/v1/customer/review/lifecycle", {
    action: "dismiss",
    promptGameId: "game-b4",
  });
  assert.equal(dismissed.status, 200);
  const retryGame = await completeGame(worker, db, "customer-b", "game-b5");
  assert.equal(retryGame.shouldPrompt, true);
  assert.equal(retryGame.promptNumber, 2);
  assert.equal(retryGame.reviewRequestCount, 3);

  const secondReview = await submitReview(worker, db, "customer-b", "game-b5", 2);
  assert.equal(secondReview.status, 201);
  const secondReviewBody = await secondReview.json() as Record<string, unknown>;
  assert.equal(secondReviewBody.reviewJourneyCompleted, true);
  assert.equal(secondReviewBody.reviewSubmissionCount, 2);
  assert.equal(secondReviewBody.secondReviewRating, 2);
  assert.equal(secondReviewBody.reviewStatus, "completed");

  const sixthGame = await completeGame(worker, db, "customer-b", "game-b6");
  assert.equal(sixthGame.shouldPrompt, false);
  assert.equal(sixthGame.reviewJourneyCompleted, true);

  const adminReviews = await worker.fetch(new Request("https://worker.test/v1/admin/reviews?uid=cust_b", {
    headers: { authorization: "Bearer admin-1" },
  }), { DB: db });
  assert.equal(adminReviews.status, 200);
  const adminBody = await adminReviews.json() as {
    summary: { totalReviews: number };
    reviews: { records: Array<{
      uid: string;
      submissionNumber: number;
      rating: number;
      gameId: string;
      reviewJourneyStatus: string;
      reviewRequestCount: number;
      reviewSubmissionCount: number;
      customerEmail: string;
    }> };
  };
  assert.equal(adminBody.summary.totalReviews, 2);
  assert.equal(adminBody.reviews.records.length, 2);
  const records = adminBody.reviews.records.sort((left, right) => left.submissionNumber - right.submissionNumber);
  assert.deepEqual(records.map(({ submissionNumber, rating, gameId }) => ({ submissionNumber, rating, gameId })), [
    { submissionNumber: 1, rating: 3, gameId: "game-b1" },
    { submissionNumber: 2, rating: 2, gameId: "game-b5" },
  ]);
  assert.ok(records.every((review) => review.uid === "cust_b"
    && review.customerEmail === "bob@example.com"
    && review.reviewJourneyStatus === "completed"
    && review.reviewRequestCount === 3
    && review.reviewSubmissionCount === 2));
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS count FROM customer_reviews WHERE uid = 'cust_b'").get()?.count, 2);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS count FROM admin_notification_events WHERE type = 'new_review'").get()?.count, 2);

  db.sqlite.close();
});

test("simultaneous tabs claim only one prompt for an account", async () => {
  const db = createSqliteD1();
  const worker = createTestWorker();
  const [first, second] = await Promise.all([
    completeGame(worker, db, "customer-a", "game-concurrent-1"),
    completeGame(worker, db, "customer-a-device2", "game-concurrent-2"),
  ]);
  assert.equal(Number(first.shouldPrompt) + Number(second.shouldPrompt), 1);
  assert.equal(first.reviewRequestCount, 1);
  assert.equal(second.reviewRequestCount, 1);
  assert.notEqual(first.promptGameId, second.promptGameId);
  const latestStatus = await customerRequest(worker, db, "customer-a-device2", "/v1/customer/review");
  const latestStatusBody = await latestStatus.json() as Record<string, unknown>;
  assert.equal(latestStatusBody.completedGamesCount, 2);
  assert.equal(latestStatusBody.reviewRequestCount, 1);
  db.sqlite.close();
});
