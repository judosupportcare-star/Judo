const defaultPageLimit = 20;
const maxPageLimit = 50;
const maxPageOffset = 10_000;
const maxUidLength = 128;
const maxSearchLength = 128;
const maxReviewerNameLength = 80;
const maxCommentLength = 600;
const uidFilterPattern = /^[A-Za-z0-9_-]{1,128}$/;

interface StatementResult<T> {
  results: T[];
}

interface PreparedQuery {
  bind(...values: (number | string)[]): {
    all<T>(): Promise<StatementResult<T>>;
  };
  all?<T>(): Promise<StatementResult<T>>;
}

export interface AdminReviewsDatabase {
  prepare(query: string): PreparedQuery;
}

interface CustomerReviewRow {
  id: string;
  uid: string;
  submission_number: number;
  customer_email: string;
  reviewer_name: string;
  rating: number;
  comment: string;
  players_count: number;
  rounds_played: number;
  cards_completed: number;
  access_type: string;
  plan_id: string;
  game_id: string | null;
  completed_games_count_at_submission: number;
  completed_games_count: number;
  review_request_count: number;
  review_submission_count: number;
  next_review_eligible_game_count: number | null;
  last_review_prompt_at: string | null;
  review_journey_status: string;
  first_game_completed_at: string | null;
  first_game_review_status: string;
  created_at: string;
}

interface ReviewSummaryRow {
  total_reviews: number;
  average_rating: number | null;
}

export interface AdminCustomerReview {
  id: string;
  uid: string;
  submissionNumber: number;
  customerEmail: string;
  reviewerName: string;
  rating: number;
  comment: string;
  playersCount: number;
  roundsPlayed: number;
  cardsCompleted: number;
  accessType: string;
  planId: string;
  gameId: string | null;
  completedGamesCountAtSubmission: number;
  completedGamesCount: number;
  reviewRequestCount: number;
  reviewSubmissionCount: number;
  nextReviewEligibleGameCount: number | null;
  lastReviewPromptAt: string | null;
  reviewJourneyStatus: string;
  firstGameCompletedAt: string | null;
  firstGameReviewStatus: string;
  createdAt: string;
}

export interface AdminReviewsPage {
  summary: {
    totalReviews: number;
    averageRating: number;
  };
  reviews: {
    records: AdminCustomerReview[];
    limit: number;
    offset: number;
    hasMore: boolean;
  };
}

interface ReviewPageQuery {
  limit: number;
  offset: number;
  rating: number | null;
  uid: string | null;
  search: string | null;
}

function readBoundedInteger(
  value: string | null,
  fallback: number,
  minimum: number,
  maximum: number,
): number | null {
  if (value === null) {
    return fallback;
  }
  if (!/^\d+$/.test(value)) {
    return null;
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    return null;
  }
  return parsed;
}

function readOptionalRating(value: string | null): number | null | undefined {
  if (value === null || value === "") {
    return null;
  }
  if (!/^[1-5]$/.test(value)) {
    return undefined;
  }
  return Number(value);
}

function readOptionalUid(value: string | null): string | null | undefined {
  if (value === null || value === "") {
    return null;
  }
  if (!uidFilterPattern.test(value)) {
    return undefined;
  }
  return value;
}

function readOptionalSearch(value: string | null): string | null | undefined {
  if (value === null) {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  if (trimmed.length > maxSearchLength) {
    return undefined;
  }
  return trimmed;
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

function readPageQuery(url: URL): ReviewPageQuery | null {
  const limit = readBoundedInteger(url.searchParams.get("limit"), defaultPageLimit, 1, maxPageLimit);
  const offset = readBoundedInteger(url.searchParams.get("offset"), 0, 0, maxPageOffset);
  const rating = readOptionalRating(url.searchParams.get("rating"));
  const uid = readOptionalUid(url.searchParams.get("uid"));
  const search = readOptionalSearch(url.searchParams.get("search"));
  if (
    limit === null
    || offset === null
    || rating === undefined
    || uid === undefined
    || search === undefined
  ) {
    return null;
  }
  return { limit, offset, rating, uid, search };
}

function requireBoundedText(value: unknown, maxLength: number): string {
  if (typeof value !== "string" || value.length === 0 || value.length > maxLength) {
    throw new Error("Review row contains an unexpected field.");
  }
  return value;
}

function optionalBoundedText(value: unknown, maxLength: number): string {
  if (typeof value !== "string" || value.length > maxLength) {
    throw new Error("Review row contains an unexpected field.");
  }
  return value;
}

function requireBoundedInteger(value: unknown, minimum: number, maximum: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error("Review row contains an unexpected count.");
  }
  return value;
}

function toAdminReview(row: CustomerReviewRow): AdminCustomerReview {
  return {
    id: requireBoundedText(row.id, maxUidLength),
    uid: requireBoundedText(row.uid, maxUidLength),
    submissionNumber: requireBoundedInteger(row.submission_number, 1, 2),
    customerEmail: requireBoundedText(row.customer_email, 256),
    reviewerName: optionalBoundedText(row.reviewer_name, maxReviewerNameLength),
    rating: requireBoundedInteger(row.rating, 1, 5),
    comment: optionalBoundedText(row.comment, maxCommentLength),
    playersCount: requireBoundedInteger(row.players_count, 2, 20),
    roundsPlayed: requireBoundedInteger(row.rounds_played, 1, 10_000),
    cardsCompleted: requireBoundedInteger(row.cards_completed, 1, 100_000),
    accessType: requireBoundedText(row.access_type, 32),
    planId: requireBoundedText(row.plan_id, 64),
    gameId: row.game_id === null ? null : requireBoundedText(row.game_id, 128),
    completedGamesCountAtSubmission: requireBoundedInteger(row.completed_games_count_at_submission, 1, 100_000_000),
    completedGamesCount: requireBoundedInteger(row.completed_games_count, 1, 100_000_000),
    reviewRequestCount: requireBoundedInteger(row.review_request_count, 1, 100_000_000),
    reviewSubmissionCount: requireBoundedInteger(row.review_submission_count, 1, 2),
    nextReviewEligibleGameCount: row.next_review_eligible_game_count === null
      ? null
      : requireBoundedInteger(row.next_review_eligible_game_count, 1, 100_000_000),
    lastReviewPromptAt: row.last_review_prompt_at === null
      ? null
      : requireBoundedText(row.last_review_prompt_at, maxUidLength),
    reviewJourneyStatus: requireBoundedText(row.review_journey_status, 32),
    firstGameCompletedAt: row.first_game_completed_at === null
      ? null
      : requireBoundedText(row.first_game_completed_at, maxUidLength),
    firstGameReviewStatus: requireBoundedText(row.first_game_review_status, 32),
    createdAt: requireBoundedText(row.created_at, maxUidLength),
  };
}

export async function readAdminReviews(
  database: AdminReviewsDatabase,
  url: URL,
): Promise<AdminReviewsPage | null> {
  const page = readPageQuery(url);
  if (!page) {
    return null;
  }

  const clauses: string[] = [];
  const values: (number | string)[] = [];
  if (page.rating !== null) {
    clauses.push("customer_reviews.rating = ?");
    values.push(page.rating);
  }
  if (page.uid !== null) {
    clauses.push("customer_reviews.uid = ?");
    values.push(page.uid);
  }
  if (page.search !== null) {
    const pattern = `%${escapeLikePattern(page.search.toLowerCase())}%`;
    clauses.push("(LOWER(customer_reviews.reviewer_name) LIKE ? ESCAPE '\\' OR LOWER(customer_reviews.customer_email) LIKE ? ESCAPE '\\' OR LOWER(customer_reviews.comment) LIKE ? ESCAPE '\\')");
    values.push(pattern, pattern, pattern);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";

  const listSql = `
    SELECT customer_reviews.id, customer_reviews.uid,
      customer_reviews.customer_email, customer_reviews.reviewer_name,
      customer_reviews.rating, customer_reviews.comment,
      customer_reviews.players_count, customer_reviews.rounds_played,
      customer_reviews.cards_completed, customer_reviews.access_type, customer_reviews.plan_id,
      customer_reviews.submission_number, customer_reviews.game_id,
      customer_reviews.completed_games_count_at_submission,
      COALESCE(first_game.completed_games_count, customer_reviews.completed_games_count_at_submission) AS completed_games_count,
      COALESCE(first_game.review_request_count, 1) AS review_request_count,
      COALESCE(first_game.review_submission_count, 1) AS review_submission_count,
      first_game.next_review_eligible_game_count, first_game.last_review_prompt_at,
      COALESCE(first_game.journey_status, 'completed') AS review_journey_status,
      first_game.first_game_completed_at,
      COALESCE(first_game.status, 'submitted') AS first_game_review_status,
      customer_reviews.created_at
    FROM customer_reviews
    LEFT JOIN customer_first_game_reviews AS first_game
      ON first_game.uid = customer_reviews.uid
    ${where}
    ORDER BY customer_reviews.created_at DESC, customer_reviews.id DESC
    LIMIT ? OFFSET ?
  `.replace(/\s+/g, " ").trim();

  const summarySql = `
    SELECT COUNT(*) AS total_reviews, AVG(rating) AS average_rating
    FROM customer_reviews
    ${where}
  `.replace(/\s+/g, " ").trim();

  const summaryStatement = values.length > 0
    ? database.prepare(summarySql).bind(...values)
    : database.prepare(summarySql);
  const [rowsResult, summaryResult] = await Promise.all([
    database.prepare(listSql).bind(...values, page.limit + 1, page.offset).all<CustomerReviewRow>(),
    summaryStatement.all
      ? summaryStatement.all<ReviewSummaryRow>()
      : Promise.resolve({ results: [] as ReviewSummaryRow[] }),
  ]);

  const rows = rowsResult.results;
  const summaryRow = summaryResult.results[0];
  const totalReviews = Number.isSafeInteger(summaryRow?.total_reviews)
    ? Number(summaryRow.total_reviews)
    : rows.slice(0, page.limit).length;
  const rawAverage = typeof summaryRow?.average_rating === "number" && Number.isFinite(summaryRow.average_rating)
    ? summaryRow.average_rating
    : 0;

  return {
    summary: {
      totalReviews,
      averageRating: Math.round(rawAverage * 10) / 10,
    },
    reviews: {
      records: rows.slice(0, page.limit).map(toAdminReview),
      limit: page.limit,
      offset: page.offset,
      hasMore: rows.length > page.limit,
    },
  };
}
