import { readAdminPayments } from "./admin/payments.ts";
import { readAdminDashboard } from "./admin/dashboard.ts";
import {
  createCustomerNotificationJob,
  CustomerNotificationConflictError,
  CustomerNotificationEmptyAudienceError,
  listCustomerInbox,
  markCustomerInboxRead,
  parseCustomerNotificationInput,
  readCustomerNotificationHistory,
  readCustomerNotificationOptions,
  resendCustomerNotificationJob,
  resolveCustomerNotificationRecipients,
  runDueCustomerNotifications,
  CustomerNotificationStateError,
} from "./admin/customer-notifications.ts";
import {
  CustomerPasswordResetConfigurationError,
  CustomerPasswordResetProfileError,
  CustomerPasswordResetServiceError,
  generateCustomerPasswordResetLink,
} from "./admin/customer-password-reset.ts";
import {
  adminActivityRetentionDays,
  pruneExpiredAdminActivityLogs,
} from "./admin/activity-retention.ts";
import { mutateAdminFinance, readAdminFinance } from "./admin/finance.ts";
import { readAdminReviews } from "./admin/reviews.ts";
import {
  evaluateCouponForPlan,
  normalizeCouponCode,
  type PromoCouponRow,
  type PromoCouponSyncInput,
  validatePromoCouponSyncInput,
} from "./coupons.ts";
import {
  authenticateFirebaseAdminRequest,
  FirebaseAdminAuthenticationError,
  FirebaseAdminForbiddenError,
  type FirebaseAdminIdentity,
} from "./auth/firebase-admin.ts";
import {
  authenticateFirebaseCustomerRequest,
  authenticateFirebaseCustomerRequestAllowUnverified,
  FirebaseCustomerTokenError,
  FirebaseSigningKeyUnavailableError,
  type FirebaseCustomerIdentity,
} from "./auth/firebase-customer.ts";
import {
  countEligibleMarketingEmailRecipients,
  readCustomerMarketingEmailPreference,
  unsubscribeCustomerMarketingEmail,
  updateCustomerMarketingEmailPreference,
} from "./admin/customer-marketing-preferences.ts";
import {
  countCampaignEligibleEmails,
  createMarketingEmailCampaign,
  createMarketingEmailCampaignResend,
  MarketingEmailCampaignConflictError,
  MarketingEmailCampaignEmptyAudienceError,
  MarketingEmailCampaignNotFoundError,
  MarketingEmailCampaignStateError,
  parseMarketingEmailCampaignInput,
  readMarketingEmailCampaignHistory,
  readMarketingEmailCampaignRuns,
  runDueMarketingEmailCampaigns,
  setMarketingEmailCampaignState,
  isTrustedEmailGatewayUrl,
} from "./admin/marketing-email-campaigns.ts";
import { customerPlans, type CustomerPlan } from "./plans.ts";
import builtInChallenges from "./built-in-challenges.ts";
import {
  readFreeTrialSettings,
} from "./admin/free-trial.ts";
import {
  deleteAdminNotificationEvents,
  deletePlannerItem,
  deletePlannerItems,
  deletePushSubscription,
  listAdminNotificationEvents,
  listPlannerItems,
  markAdminNotificationEventsRead,
  parsePlannerItemInput,
  runScheduledAdminNotifications,
  savePlannerItem,
  savePushSubscription,
  type AdminPushEnvironment,
} from "./admin/planner.ts";
import {
  GameCardsRequestError,
  isPublishedTrialSelectionReady,
  publishTrialGameCards,
  readTrialGameCardState,
  saveTrialGameCardDraft,
  syncPublishedGameCards,
} from "./game-cards.ts";

const customerIdentityPath = "/v1/customer/identity";
const customerPlansPath = "/v1/plans";
const freeTrialPath = "/v1/free-trial";
const customerFreeTrialPath = "/v1/customer/free-trial";
const customerGameCardsPath = "/v1/customer/game-cards";
const customerEntitlementsPath = "/v1/customer/entitlements";
const customerCouponPreviewPath = "/v1/customer/coupon-preview";
const customerPaymentOrdersPath = "/v1/customer/payment-orders";
const customerPaymentOrderStatusPath = "/v1/customer/payment-orders/status";
const customerPaymentVerificationsPath = "/v1/customer/payment-verifications";
const customerReviewPath = "/v1/customer/review";
const customerReviewLifecyclePath = "/v1/customer/review/lifecycle";
const customerSupportMessagesPath = "/v1/customer/support-messages";
const customerPolicyConsentPath = "/v1/customer/policy-consent";
const adminCurrentCustomerPolicyPath = "/v1/admin/customer-policy-consent/current";
const razorpayWebhookPath = "/v1/webhooks/razorpay";
const adminPaymentsPath = "/v1/admin/payments";
const adminDashboardPath = "/v1/admin/dashboard";
const adminReviewsPath = "/v1/admin/reviews";
const adminCouponsPath = "/v1/admin/coupons";
const adminCouponItemPath = /^\/v1\/admin\/coupons\/([A-Za-z0-9_-]{1,128})$/;
const adminPaymentOrderResolutionsPath = /^\/v1\/admin\/payment-orders\/([^/]+)\/resolutions$/;
const adminPaymentOrderResolutionPath = /^\/v1\/admin\/payment-orders\/([^/]+)\/resolve$/;
const adminCustomerActionsPath = "/v1/admin/customer-actions";
const adminCustomerPasswordResetPath = "/v1/admin/customer-password-reset-link";
const adminPlansPath = "/v1/admin/plans";
const adminFreeTrialPath = "/v1/admin/free-trial";
const adminGameCardCatalogPath = "/v1/admin/game-card-catalog";
const adminBuiltInGameCardsPath = "/v1/admin/built-in-game-cards";
const adminTrialGameCardsPath = "/v1/admin/trial-game-cards";
const adminTrialGameCardsPublishPath = "/v1/admin/trial-game-cards/publish";
const adminNotificationSettingsPath = "/v1/admin/notification-settings";
const adminCustomerNotificationsPath = "/v1/admin/customer-notifications";
const adminCustomerNotificationAudiencePath = `${adminCustomerNotificationsPath}/audience`;
const adminCustomerNotificationResendPath =
  /^\/v1\/admin\/customer-notifications\/([A-Za-z0-9_-]{1,128})\/resend$/;
const adminMarketingEmailCampaignsPath = "/v1/admin/marketing-email-campaigns";
const adminMarketingEmailCampaignAudiencePath = `${adminMarketingEmailCampaignsPath}/audience`;
const adminMarketingEmailCampaignItemPath =
  /^\/v1\/admin\/marketing-email-campaigns\/([0-9a-f-]{36})(?:\/(pause|resume|resend|runs))?$/i;
const customerNotificationsPath = "/v1/customer/notifications";
const customerMarketingEmailPreferencesPath = "/v1/customer/marketing-email-preferences";
const customerMarketingEmailUnsubscribePath = "/v1/customer/marketing-email-unsubscribe";
const adminPlannerPath = "/v1/admin/planner";
const adminPlannerItemPath = /^\/v1\/admin\/planner\/([0-9a-f-]{36})$/i;
const adminNotificationsPath = "/v1/admin/notifications";
const adminNotificationReadsPath = "/v1/admin/notifications/read";
const adminSystemHealthPath = "/v1/admin/system-health";
const adminActivityLogsPath = "/v1/admin/activity-logs";
const adminSupportMessagesPath = "/v1/admin/support-messages";
const adminSupportMessageItemPath = /^\/v1\/admin\/support-messages\/([A-Za-z0-9_-]{1,128})$/;
const adminSupportConversationPath = /^\/v1\/admin\/support-messages\/([A-Za-z0-9_-]{1,128})\/conversation$/;
const adminPushConfigPath = "/v1/admin/push/config";
const adminPushSubscriptionsPath = "/v1/admin/push-subscriptions";
const adminFinancePath = "/v1/admin/finance";
const adminFinanceRecordPath = /^\/v1\/admin\/finance\/(expenses|investments)(?:\/([0-9a-f-]{36}))?$/;
const razorpayOrdersUrl = "https://api.razorpay.com/v1/orders";
const razorpayPaymentsUrl = "https://api.razorpay.com/v1/payments";
const officialWebsiteUrl = "https://judo-20058.web.app/";
const razorpayRequestTimeoutMs = 10_000;
const maxRazorpayRefundPages = 10;
const maxRazorpayEventClockSkewMs = 5 * 60 * 1_000;
const paymentOrderReservationStaleAfterSeconds = 30;
const maxPaymentOrderBodyLength = 1_024;
const maxPaymentResolutionBodyLength = 2_048;
const maxCustomerReviewBodyLength = 4_096;
const customerReviewPromptLeaseMs = 15 * 60 * 1_000;
const maxCustomerSupportBodyLength = 8_192;
const supportEmailHourlyLimit = 5;
const supportIpHourlyLimit = 10;
const maxCouponSyncBodyLength = 65_536;
const maxFinanceBodyLength = 4_096;
const maxGameCardCatalogBodyLength = 1_000_000;
const maxTrialGameCardBodyLength = 256_000;
const maxWebhookBodyLength = 65_536;
const idempotencyKeyPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const razorpayOrderIdPattern = /^order_[A-Za-z0-9_-]{1,120}$/;
const razorpayPaymentIdPattern = /^pay_[A-Za-z0-9_-]{1,120}$/;
const razorpayRefundIdPattern = /^rfnd_[A-Za-z0-9_-]{1,120}$/;
const razorpaySignaturePattern = /^[0-9a-f]{64}$/i;
const paymentStatuses = new Set([
  "created",
  "payment_pending",
  "verified",
  "failed",
  "expired",
  "uncertain",
  "refunded",
]);
const corsAllowedOrigins = new Set([
  "https://judo-20058.web.app",
  "https://judo-20058.firebaseapp.com",
  "https://judo-alpha.vercel.app",
]);
const corsAllowedMethods = new Set(["GET", "POST", "PUT", "DELETE"]);
const corsAllowedHeaders = new Set(["authorization", "content-type", "idempotency-key"]);

interface D1QueryResult<T> {
  results: T[];
}

interface D1RunResult {
  success?: boolean;
  meta?: { changes?: number };
}

interface D1Query {
  bind(...values: (number | string | null)[]): D1Query;
  all<T>(): Promise<D1QueryResult<T>>;
  first?<T>(): Promise<T | null>;
  run?(): Promise<D1RunResult>;
}

interface EntitlementDatabase {
  prepare(query: string): D1Query;
  batch?(statements: D1Query[]): Promise<D1RunResult[]>;
}

interface WorkerEnvironment extends AdminPushEnvironment {
  DB?: EntitlementDatabase;
  FIREBASE_AUTH_SERVICE_ACCOUNT_JSON?: string;
  FREE_SUBSCRIPTION_ACCESS_CODE?: string;
  EMAIL_GATEWAY_URL?: string;
  EMAIL_GATEWAY_SECRET?: string;
  RAZORPAY_KEY_ID?: string;
  RAZORPAY_KEY_SECRET?: string;
  RAZORPAY_WEBHOOK_SECRET?: string;
}

interface CustomerEntitlementRow {
  plan_id: string;
  starts_at_ms: number;
  expires_at_ms: number | null;
}

interface FreeSubscriptionGrantRow {
  id: string;
  idempotency_key: string;
  uid: string;
  plan_id: string;
  duration_months: number;
  starts_at_ms: number;
  expires_at_ms: number;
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
  created_at: string;
}

interface AdminAuditLogRow {
  id: string;
  action: string;
  uid: string | null;
  operator_uid: string;
  operator_role: string;
  created_at: string;
}

interface AdminAuditLogSummaryRow {
  oldest_created_at: string | null;
}

interface CustomerFirstGameReviewStateRow {
  uid: string;
  customer_email: string;
  reviewer_name: string;
  access_type: "trial" | "subscription";
  plan_id: string;
  players_count: number;
  rounds_played: number;
  cards_completed: number;
  status: "pending" | "dismissed" | "submitted";
  first_game_completed_at: string;
  dismissed_at: string | null;
  review_submitted_at: string | null;
  completed_games_count: number;
  review_request_count: number;
  review_submission_count: number;
  first_review_rating: number | null;
  second_review_rating: number | null;
  first_review_submitted_at: string | null;
  second_review_submitted_at: string | null;
  next_review_eligible_game_count: number | null;
  review_journey_completed: number;
  last_review_prompt_at: string | null;
  journey_status: "first_pending" | "first_dismissed" | "waiting_second" | "second_pending" | "second_dismissed" | "completed";
  pending_prompt_game_id: string | null;
  prompt_lease_expires_at_ms: number | null;
  current_prompt_number: number | null;
}

interface CustomerReviewInput {
  rating: number;
  comment: string;
  reviewerName: string;
  promptGameId: string;
}

type CustomerReviewLifecycleInput =
  | {
    action: "complete";
    accessType: "trial" | "subscription";
    planId: string;
    reviewerName: string;
    playersCount: number;
    roundsPlayed: number;
    cardsCompleted: number;
    gameId: string;
  }
  | { action: "dismiss"; promptGameId: string };

interface CustomerSupportMessageInput {
  customerName: string;
  customerEmail: string;
  category: "account" | "subscription" | "payment" | "game" | "technical" | "other";
  subject: string;
  message: string;
}

interface CustomerPolicyConsentInput {
  policyDigest: string;
  policyVersions: Record<"terms" | "privacy" | "community" | "refund", number>;
}

interface SupportConversationInput {
  visibility: "public" | "internal";
  body: string;
}

interface SupportTicketUpdateInput {
  status?: "open" | "in_progress" | "waiting_for_customer" | "resolved" | "closed";
  priority?: "low" | "medium" | "high" | "urgent";
  assignedTo?: string | null;
  replyId?: string;
  deliveryStatus?: "pending" | "sent" | "failed";
}

interface PaymentOrderRow {
  id: string;
  idempotency_key: string;
  uid: string;
  plan_id: string;
  razorpay_order_id: string | null;
  amount_paise: number;
  currency: string;
  coupon_code: string | null;
  plan_duration_months: number;
  status: string;
  payment_status: string;
  active_attempt: number;
  updated_at: string;
}

interface SubscriptionPlanRow {
  id: string;
  name: string;
  price_paise: number;
  duration_months: number;
  max_players: number;
  penalty_cards_enabled: number;
  penalty_cards_restriction: string;
  description: string;
  features_json: string;
  badge: string;
}

interface PaymentOrderResolutionInput {
  providerTerminalState: "cancelled" | "expired";
  providerEvidenceReference: string;
}

interface PaymentOrderResolutionRow {
  id: string;
  payment_order_id: string;
  idempotency_key: string;
  razorpay_order_id: string;
  uid: string;
  plan_id: string;
  amount_paise: number;
  currency: string;
  provider_terminal_state: "cancelled" | "expired";
  provider_evidence_reference: string;
  operator_uid: string;
  operator_role: "owner" | "admin";
  resolved_at: string;
}

type PaymentOrderBinding = Pick<
  PaymentOrderRow,
  "id" | "uid" | "plan_id" | "amount_paise" | "currency" | "plan_duration_months"
>;

type PaymentOrderLeaseStatus = "creating" | "failed" | "uncertain" | "reconciling";

interface RazorpayOrderSummary {
  id: string;
  receipt: string;
  amount: number;
  currency: string;
  status: string;
  amount_paid?: number;
}

interface RazorpayPaymentSummary {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: string;
  captured: boolean;
  providerCaptureTimeMs?: number;
  providerCreatedAtMs?: number;
  amountRefunded?: number;
  refundStatus?: "partial" | "full" | null;
}

interface RazorpayRefundSummary {
  id: string;
  payment_id: string;
  amount: number;
  currency: string;
  status: string;
}

type RazorpayOrderLookup =
  | { kind: "not-found" }
  | { kind: "found"; order: RazorpayOrderSummary }
  | { kind: "unavailable" };

type RazorpayOrderCreation =
  | { kind: "created"; order: RazorpayOrderSummary }
  | { kind: "unavailable" };

interface WorkerDependencies {
  fetchImpl?: typeof fetch;
  idGenerator?: () => string;
  now?: () => number;
  authenticateAdmin?: (request: Request) => Promise<FirebaseAdminIdentity>;
  authenticateCustomerUnverified?: CustomerAuthenticator;
}

type CustomerAuthenticator = (request: Request) => Promise<FirebaseCustomerIdentity>;

function jsonResponse(body: object, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "cache-control": "no-store",
      "content-type": "application/json; charset=utf-8",
    },
  });
}

function corsHeaders(origin: string): Headers {
  return new Headers({
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
    "access-control-allow-headers": "Authorization, Content-Type, Idempotency-Key",
    "access-control-max-age": "86400",
    vary: "Origin",
  });
}

function addCorsHeaders(request: Request, response: Response): Response {
  const origin = request.headers.get("Origin");
  if (!origin || !corsAllowedOrigins.has(origin)) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.set("access-control-allow-origin", origin);
  headers.set("access-control-allow-methods", "GET, POST, PUT, DELETE, OPTIONS");
  headers.set("access-control-allow-headers", "Authorization, Content-Type, Idempotency-Key");
  headers.set("access-control-max-age", "86400");
  const vary = headers.get("vary")?.split(",").map((value) => value.trim().toLowerCase()) ?? [];
  if (!vary.includes("origin")) {
    headers.set("vary", [...vary, "origin"].filter(Boolean).join(", "));
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function corsPreflightResponse(request: Request): Response {
  const origin = request.headers.get("Origin");
  if (!origin || !corsAllowedOrigins.has(origin)) {
    return new Response(null, { status: 403 });
  }
  const method = request.headers.get("Access-Control-Request-Method")?.toUpperCase();
  if (!method || !corsAllowedMethods.has(method)) {
    return addCorsHeaders(request, jsonResponse({ error: "CORS request method is not allowed." }, 405));
  }
  const headers = (request.headers.get("Access-Control-Request-Headers") ?? "")
    .split(",")
    .map((header) => header.trim().toLowerCase())
    .filter(Boolean);
  if (headers.some((header) => !corsAllowedHeaders.has(header))) {
    return addCorsHeaders(request, jsonResponse({ error: "CORS request headers are not allowed." }, 400));
  }
  return new Response(null, { status: 204, headers: corsHeaders(origin) });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readAdminDeleteIds(request: Request): Promise<string[] | null> {
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > 4_096) return null;
  let serialized: string;
  try {
    serialized = await request.text();
  } catch {
    return null;
  }
  if (serialized.length > 4_096) return null;
  let body: unknown;
  try {
    body = JSON.parse(serialized);
  } catch {
    return null;
  }
  if (!isRecord(body)
    || Object.keys(body).length !== 1
    || !Array.isArray(body.ids)
    || body.ids.length < 1
    || body.ids.length > 50
    || body.ids.some((id) => typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(id))
    || new Set(body.ids).size !== body.ids.length) {
    return null;
  }
  return body.ids as string[];
}

async function readPaymentOrderRequest(
  request: Request,
): Promise<{ planId: string; couponCode: string | null } | null> {
  const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentType !== "application/json"
    || (Number.isFinite(contentLength) && contentLength > maxPaymentOrderBodyLength)) {
    return null;
  }

  let serialized: string;
  try {
    serialized = await request.text();
  } catch {
    return null;
  }
  if (serialized.length > maxPaymentOrderBodyLength) {
    return null;
  }

  let body: unknown;
  try {
    body = JSON.parse(serialized);
  } catch {
    return null;
  }
  if (!isRecord(body) || typeof body.planId !== "string") {
    return null;
  }
  const keys = Object.keys(body);
  if (keys.some((key) => key !== "planId" && key !== "couponCode")) {
    return null;
  }
  if (body.couponCode !== undefined && typeof body.couponCode !== "string") {
    return null;
  }
  const rawCode = typeof body.couponCode === "string" ? body.couponCode.trim() : "";
  if (rawCode.length > 50) {
    return null;
  }
  return {
    planId: body.planId,
    couponCode: rawCode ? rawCode : null,
  };
}

async function readCouponPreviewRequest(
  request: Request,
): Promise<{ planId: string; couponCode: string } | null> {
  const parsed = await readPaymentOrderRequest(request);
  if (!parsed || !parsed.couponCode) {
    return null;
  }
  return {
    planId: parsed.planId,
    couponCode: parsed.couponCode,
  };
}

async function readPromoCouponRow(
  database: EntitlementDatabase,
  normalizedCode: string,
): Promise<PromoCouponRow | null> {
  const statement = database.prepare(`
    SELECT id, code, name, discount_type, discount_value, starts_at_ms, expires_at_ms,
      enabled, eligible_plan_ids_json, minimum_purchase_paise,
      maximum_total_uses, maximum_uses_per_customer
    FROM promo_coupons
    WHERE code = ?
    LIMIT 1
  `).bind(normalizedCode);
  if (statement.first) {
    return statement.first<PromoCouponRow>();
  }
  const result = await statement.all<PromoCouponRow>();
  return result.results[0] ?? null;
}

async function readPromoCouponUsage(
  database: EntitlementDatabase,
  normalizedCode: string,
  customerUid: string | null,
): Promise<{ totalUses: number; customerUses: number }> {
  const totalResult = await database.prepare(`
    SELECT COUNT(*) AS count
    FROM payment_orders
    WHERE coupon_code = ? AND payment_status IN ('verified', 'refunded')
  `).bind(normalizedCode).all<{ count: number }>();
  const totalUses = Number(totalResult.results[0]?.count ?? 0);
  if (!customerUid) {
    return { totalUses, customerUses: 0 };
  }
  const customerResult = await database.prepare(`
    SELECT COUNT(*) AS count
    FROM payment_orders
    WHERE coupon_code = ? AND uid = ? AND payment_status IN ('verified', 'refunded')
  `).bind(normalizedCode, customerUid).all<{ count: number }>();
  return {
    totalUses,
    customerUses: Number(customerResult.results[0]?.count ?? 0),
  };
}

async function upsertPromoCoupon(
  database: EntitlementDatabase,
  coupon: PromoCouponSyncInput,
): Promise<void> {
  await database.prepare(`
    INSERT INTO promo_coupons (
      id, code, name, discount_type, discount_value, starts_at_ms, expires_at_ms,
      enabled, eligible_plan_ids_json, minimum_purchase_paise,
      maximum_total_uses, maximum_uses_per_customer, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(id) DO UPDATE SET
      code = excluded.code,
      name = excluded.name,
      discount_type = excluded.discount_type,
      discount_value = excluded.discount_value,
      starts_at_ms = excluded.starts_at_ms,
      expires_at_ms = excluded.expires_at_ms,
      enabled = excluded.enabled,
      eligible_plan_ids_json = excluded.eligible_plan_ids_json,
      minimum_purchase_paise = excluded.minimum_purchase_paise,
      maximum_total_uses = excluded.maximum_total_uses,
      maximum_uses_per_customer = excluded.maximum_uses_per_customer,
      updated_at = datetime('now')
  `).bind(
    coupon.id,
    coupon.code,
    coupon.name,
    coupon.discountType,
    coupon.discountValue,
    coupon.startsAtMs,
    coupon.expiresAtMs,
    coupon.enabled ? 1 : 0,
    JSON.stringify(coupon.eligiblePlanIds),
    coupon.minimumPurchasePaise,
    coupon.maximumTotalUses,
    coupon.maximumUsesPerCustomer,
  ).run?.();
}

async function supersedeUnpaidOrderForCouponChange(
  database: EntitlementDatabase,
  order: PaymentOrderRow,
): Promise<boolean> {
  return runPaymentOrderStatement(database, `
    UPDATE payment_orders
    SET active_attempt = 0, payment_status = 'expired', updated_at = datetime('now')
    WHERE id = ? AND uid = ? AND plan_id = ? AND active_attempt = 1
      AND payment_status IN ('created', 'failed')
  `, [order.id, order.uid, order.plan_id]);
}

function readOptionalBoundedInteger(
  value: unknown,
  fallback: number,
  minimum: number,
  maximum: number,
): number | null {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum || value > maximum) {
    return null;
  }
  return value;
}

async function readCustomerReviewInput(
  request: Request,
  customerEmail: string,
): Promise<CustomerReviewInput | null> {
  const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentType !== "application/json"
    || (Number.isFinite(contentLength) && contentLength > maxCustomerReviewBodyLength)) {
    return null;
  }

  let serialized: string;
  try {
    serialized = await request.text();
  } catch {
    return null;
  }
  if (serialized.length > maxCustomerReviewBodyLength) {
    return null;
  }

  let body: unknown;
  try {
    body = JSON.parse(serialized);
  } catch {
    return null;
  }
  if (!isRecord(body)) {
    return null;
  }
  const allowedKeys = new Set([
    "rating",
    "comment",
    "reviewerName",
    "promptGameId",
  ]);
  if (Object.keys(body).some((key) => !allowedKeys.has(key))) {
    return null;
  }

  const rating = typeof body.rating === "number" && Number.isSafeInteger(body.rating)
    ? body.rating
    : 0;
  if (rating < 1 || rating > 5) {
    return null;
  }

  if (body.comment !== undefined && typeof body.comment !== "string") {
    return null;
  }
  const comment = typeof body.comment === "string"
    ? body.comment.trim().replace(/\s+/g, " ")
    : "";
  if (comment.length > 600) {
    return null;
  }

  if (body.reviewerName !== undefined && typeof body.reviewerName !== "string") {
    return null;
  }
  const defaultReviewerName = customerEmail.split("@")[0]?.slice(0, 80) || "JUDO Player";
  const reviewerName = typeof body.reviewerName === "string" && body.reviewerName.trim()
    ? body.reviewerName.trim().replace(/\s+/g, " ").slice(0, 80)
    : defaultReviewerName;

  const promptGameId = typeof body.promptGameId === "string"
    && /^[A-Za-z0-9_-]{1,128}$/.test(body.promptGameId)
    ? body.promptGameId
    : null;
  if (!promptGameId) {
    return null;
  }

  return {
    rating,
    comment,
    reviewerName,
    promptGameId,
  };
}

async function readCustomerReviewLifecycleInput(
  request: Request,
  customerEmail: string,
): Promise<CustomerReviewLifecycleInput | null> {
  const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentType !== "application/json"
    || (Number.isFinite(contentLength) && contentLength > maxCustomerReviewBodyLength)) {
    return null;
  }

  let serialized: string;
  try {
    serialized = await request.text();
  } catch {
    return null;
  }
  if (serialized.length > maxCustomerReviewBodyLength) {
    return null;
  }

  let body: unknown;
  try {
    body = JSON.parse(serialized);
  } catch {
    return null;
  }
  if (!isRecord(body) || typeof body.action !== "string") {
    return null;
  }
  if (body.action === "dismiss") {
    return Object.keys(body).length === 2
      && typeof body.promptGameId === "string"
      && /^[A-Za-z0-9_-]{1,128}$/.test(body.promptGameId)
      ? { action: "dismiss", promptGameId: body.promptGameId }
      : null;
  }
  if (body.action !== "complete") {
    return null;
  }

  const allowedKeys = new Set([
    "action",
    "accessType",
    "planId",
    "reviewerName",
    "playersCount",
    "roundsPlayed",
    "cardsCompleted",
    "gameId",
  ]);
  if (Object.keys(body).some((key) => !allowedKeys.has(key))) {
    return null;
  }

  let accessType: "trial" | "subscription";
  let planId: string;
  if (body.accessType === "trial" && body.planId === "free-trial") {
    accessType = "trial";
    planId = "free-trial";
  } else if (body.accessType === "subscription"
    && typeof body.planId === "string"
    && (body.planId === "lifetime"
      || customerPlans.some((plan) => plan.id === body.planId))) {
    accessType = "subscription";
    planId = body.planId;
  } else {
    return null;
  }

  if (body.reviewerName !== undefined && typeof body.reviewerName !== "string") {
    return null;
  }
  const defaultReviewerName = customerEmail.split("@")[0]?.slice(0, 80) || "JUDO Player";
  const reviewerName = typeof body.reviewerName === "string" && body.reviewerName.trim()
    ? body.reviewerName.trim().replace(/\s+/g, " ").slice(0, 80)
    : defaultReviewerName;
  const playersCount = readOptionalBoundedInteger(body.playersCount, 2, 2, 20);
  const roundsPlayed = readOptionalBoundedInteger(body.roundsPlayed, 1, 1, 10_000);
  const cardsCompleted = readOptionalBoundedInteger(body.cardsCompleted, 1, 1, 100_000);
  const gameId = typeof body.gameId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(body.gameId)
    ? body.gameId
    : null;
  if (playersCount === null || roundsPlayed === null || cardsCompleted === null || !gameId) {
    return null;
  }

  return {
    action: "complete",
    accessType,
    planId,
    reviewerName,
    playersCount,
    roundsPlayed,
    cardsCompleted,
    gameId,
  };
}

async function readCustomerSupportMessageInput(
  request: Request,
): Promise<CustomerSupportMessageInput | null> {
  const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentType !== "application/json"
    || (Number.isFinite(contentLength) && contentLength > maxCustomerSupportBodyLength)) {
    return null;
  }

  let serialized: string;
  try {
    serialized = await request.text();
  } catch {
    return null;
  }
  if (serialized.length > maxCustomerSupportBodyLength) {
    return null;
  }

  let body: unknown;
  try {
    body = JSON.parse(serialized);
  } catch {
    return null;
  }
  if (!isRecord(body)
    || Object.keys(body).length !== 5
    || typeof body.customerName !== "string"
    || typeof body.customerEmail !== "string"
    || typeof body.category !== "string"
    || typeof body.subject !== "string"
    || typeof body.message !== "string") {
    return null;
  }

  const customerName = body.customerName.trim().replace(/\s+/g, " ");
  const customerEmail = body.customerEmail.trim();
  const category = body.category;
  const subject = body.subject.trim().replace(/\s+/g, " ");
  const message = body.message.trim();
  if (customerName.length < 1
    || customerName.length > 120
    || customerEmail.length < 3
    || customerEmail.length > 254
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)
    || !["account", "subscription", "payment", "game", "technical", "other"].includes(category)
    || subject.length < 1
    || subject.length > 120
    || message.length < 1
    || message.length > 4_000) {
    return null;
  }
  return {
    customerName,
    customerEmail,
    category: category as CustomerSupportMessageInput["category"],
    subject,
    message,
  };
}

async function readCustomerPolicyConsentInput(
  request: Request,
): Promise<CustomerPolicyConsentInput | null> {
  const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentType !== "application/json" || (Number.isFinite(contentLength) && contentLength > 2_048)) {
    return null;
  }
  let body: unknown;
  try {
    const serialized = await request.text();
    if (serialized.length > 2_048) return null;
    body = JSON.parse(serialized);
  } catch {
    return null;
  }
  if (!isRecord(body) || !isRecord(body.policyVersions)) return null;
  const policyVersions = body.policyVersions;
  if (!isRecord(body)
    || Object.keys(body).length !== 2
    || typeof body.policyDigest !== "string"
    || !/^[0-9a-f]{64}$/i.test(body.policyDigest)
    || Object.keys(policyVersions).length !== 4
    || !["terms", "privacy", "community", "refund"].every((key) => (
      Number.isSafeInteger(policyVersions[key]) && Number(policyVersions[key]) >= 0
    ))) {
    return null;
  }
  return {
    policyDigest: body.policyDigest.toLowerCase(),
    policyVersions: policyVersions as CustomerPolicyConsentInput["policyVersions"],
  };
}

async function readSupportConversationInput(request: Request): Promise<SupportConversationInput | null> {
  const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentType !== "application/json" || (Number.isFinite(contentLength) && contentLength > 4_500)) {
    return null;
  }
  let body: unknown;
  try {
    const serialized = await request.text();
    if (serialized.length > 4_500) return null;
    body = JSON.parse(serialized);
  } catch {
    return null;
  }
  if (!isRecord(body)
    || Object.keys(body).length !== 2
    || (body.visibility !== "public" && body.visibility !== "internal")
    || typeof body.body !== "string") {
    return null;
  }
  const message = body.body.trim();
  if (message.length < 1 || message.length > 4_000) return null;
  return { visibility: body.visibility, body: message };
}

async function readSupportTicketUpdateInput(request: Request): Promise<SupportTicketUpdateInput | null> {
  const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentType !== "application/json" || (Number.isFinite(contentLength) && contentLength > 2_048)) {
    return null;
  }
  let body: unknown;
  try {
    const serialized = await request.text();
    if (serialized.length > 2_048) return null;
    body = JSON.parse(serialized);
  } catch {
    return null;
  }
  const allowedKeys = ["status", "priority", "assignedTo", "replyId", "deliveryStatus"];
  if (!isRecord(body)
    || Object.keys(body).length === 0
    || Object.keys(body).some((key) => !allowedKeys.includes(key))) {
    return null;
  }

  const update: SupportTicketUpdateInput = {};
  if ("status" in body) {
    if (!["open", "in_progress", "waiting_for_customer", "resolved", "closed"].includes(String(body.status))) {
      return null;
    }
    update.status = body.status as SupportTicketUpdateInput["status"];
  }
  if ("priority" in body) {
    if (!["low", "medium", "high", "urgent"].includes(String(body.priority))) return null;
    update.priority = body.priority as SupportTicketUpdateInput["priority"];
  }
  if ("assignedTo" in body) {
    if (body.assignedTo === null) {
      update.assignedTo = null;
    } else if (typeof body.assignedTo === "string") {
      const email = body.assignedTo.trim().toLowerCase();
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
      update.assignedTo = email;
    } else {
      return null;
    }
  }
  if ("replyId" in body) {
    if (typeof body.replyId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(body.replyId)) return null;
    update.replyId = body.replyId;
  }
  if ("deliveryStatus" in body) {
    if (!["pending", "sent", "failed"].includes(String(body.deliveryStatus))) return null;
    update.deliveryStatus = body.deliveryStatus as SupportTicketUpdateInput["deliveryStatus"];
  }
  if (("replyId" in update) !== ("deliveryStatus" in update)) return null;
  return update;
}

function serializeCustomerReview(row: CustomerReviewRow) {
  return {
    id: row.id,
    uid: row.uid,
    submissionNumber: row.submission_number,
    customerEmail: row.customer_email,
    reviewerName: row.reviewer_name,
    rating: row.rating,
    comment: row.comment,
    playersCount: row.players_count,
    roundsPlayed: row.rounds_played,
    cardsCompleted: row.cards_completed,
    accessType: row.access_type,
    planId: row.plan_id,
    gameId: row.game_id,
    completedGamesCountAtSubmission: row.completed_games_count_at_submission,
    createdAt: row.created_at,
  };
}

function serializeCustomerReviewStatus(
  review: CustomerReviewRow | null,
  lifecycle: CustomerFirstGameReviewStateRow | null,
  prompt: { shouldPrompt?: boolean; promptGameId?: string | null } = {},
) {
  const hasReviewed = (lifecycle?.review_submission_count ?? Number(Boolean(review))) > 0;
  const reviewStatus = lifecycle?.journey_status ?? (review ? "completed" : null);
  const shouldPrompt = prompt.shouldPrompt === true;
  return {
    hasReviewed,
    hasCompletedFirstGame: Boolean((lifecycle?.completed_games_count ?? 0) > 0 || lifecycle || review),
    dismissed: reviewStatus === "first_dismissed" || reviewStatus === "second_dismissed",
    reviewStatus,
    accessType: lifecycle?.access_type ?? review?.access_type ?? null,
    planId: lifecycle?.plan_id ?? review?.plan_id ?? null,
    completedGamesCount: lifecycle?.completed_games_count ?? Number(Boolean(lifecycle || review)),
    reviewRequestCount: lifecycle?.review_request_count ?? 0,
    reviewSubmissionCount: lifecycle?.review_submission_count ?? Number(Boolean(review)),
    firstReviewRating: lifecycle?.first_review_rating ?? null,
    secondReviewRating: lifecycle?.second_review_rating ?? null,
    firstReviewSubmittedAt: lifecycle?.first_review_submitted_at ?? null,
    secondReviewSubmittedAt: lifecycle?.second_review_submitted_at ?? null,
    nextReviewEligibleGameCount: lifecycle?.next_review_eligible_game_count ?? null,
    reviewJourneyCompleted: lifecycle?.review_journey_completed === 1 || (!lifecycle && Boolean(review)),
    lastReviewPromptAt: lifecycle?.last_review_prompt_at ?? null,
    shouldPrompt,
    promptGameId: shouldPrompt ? prompt.promptGameId ?? null : null,
    promptNumber: shouldPrompt ? lifecycle?.current_prompt_number ?? null : null,
    review: review ? serializeCustomerReview(review) : null,
  };
}

async function readCustomerReviewByUid(
  database: EntitlementDatabase,
  uid: string,
): Promise<CustomerReviewRow | null> {
  const result = await database.prepare(`
    SELECT id, uid, submission_number, customer_email, reviewer_name, rating, comment,
      players_count, rounds_played, cards_completed, access_type, plan_id, game_id,
      completed_games_count_at_submission, created_at
    FROM customer_reviews
    WHERE uid = ?
    ORDER BY submission_number DESC
    LIMIT 1
  `).bind(uid).all<CustomerReviewRow>();
  return result.results[0] ?? null;
}

async function readCustomerFirstGameReviewByUid(
  database: EntitlementDatabase,
  uid: string,
): Promise<CustomerFirstGameReviewStateRow | null> {
  const result = await database.prepare(`
    SELECT uid, customer_email, reviewer_name, access_type, plan_id,
      players_count, rounds_played, cards_completed, status,
      first_game_completed_at, dismissed_at, review_submitted_at,
      completed_games_count, review_request_count, review_submission_count,
      first_review_rating, second_review_rating, first_review_submitted_at,
      second_review_submitted_at, next_review_eligible_game_count,
      review_journey_completed, last_review_prompt_at, journey_status,
      pending_prompt_game_id, prompt_lease_expires_at_ms, current_prompt_number
    FROM customer_first_game_reviews
    WHERE uid = ?
    LIMIT 1
  `).bind(uid).all<CustomerFirstGameReviewStateRow>();
  return result.results[0] ?? null;
}

async function hashSupportRateKey(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function readPaymentOrderResolutionInput(
  request: Request,
): Promise<PaymentOrderResolutionInput | null> {
  const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentType !== "application/json"
    || (Number.isFinite(contentLength) && contentLength > maxPaymentResolutionBodyLength)) {
    return null;
  }

  let serialized: string;
  try {
    serialized = await request.text();
  } catch {
    return null;
  }
  if (serialized.length > maxPaymentResolutionBodyLength) {
    return null;
  }

  let body: unknown;
  try {
    body = JSON.parse(serialized);
  } catch {
    return null;
  }
  if (!isRecord(body)
    || Object.keys(body).length !== 2
    || (body.providerTerminalState !== "cancelled" && body.providerTerminalState !== "expired")
    || typeof body.providerEvidenceReference !== "string"
    || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/.test(body.providerEvidenceReference)) {
    return null;
  }
  return {
    providerTerminalState: body.providerTerminalState,
    providerEvidenceReference: body.providerEvidenceReference,
  };
}

function getRazorpayKeyId(env: WorkerEnvironment): string | null {
  const keyId = env.RAZORPAY_KEY_ID;
  return typeof keyId === "string"
    && keyId.startsWith("rzp_test_")
    && keyId.length > "rzp_test_".length
    ? keyId
    : null;
}

function getRazorpayKeySecret(env: WorkerEnvironment): string | null {
  const keySecret = env.RAZORPAY_KEY_SECRET;
  return typeof keySecret === "string" && keySecret.length > 0
    ? keySecret
    : null;
}

function isValidPlanForPayment(planId: string) {
  const plan = customerPlans.find((candidate) => candidate.id === planId);
  if (!plan
    || !Number.isSafeInteger(plan.priceMinorUnits)
    || plan.priceMinorUnits <= 0
    || plan.currency !== "INR"
    || !Number.isSafeInteger(plan.durationMonths)
    || plan.durationMonths <= 0) {
    return null;
  }
  return plan;
}

function isCheckoutPlanId(planId: string): boolean {
  return customerPlans.some((plan) => plan.id === planId);
}

function customerPlanFromRow(row: SubscriptionPlanRow): CustomerPlan | null {
  if (!isCheckoutPlanId(row.id)
    || typeof row.name !== "string"
    || row.name.trim().length === 0
    || !Number.isSafeInteger(row.price_paise)
    || row.price_paise <= 0
    || !Number.isSafeInteger(row.duration_months)
    || row.duration_months < 1
    || row.duration_months > 120
    || !Number.isSafeInteger(row.max_players)
    || row.max_players < 2
    || row.max_players > 20
    || (row.penalty_cards_enabled !== 0 && row.penalty_cards_enabled !== 1)
    || !["upgrade", "temporary"].includes(row.penalty_cards_restriction)
    || typeof row.description !== "string"
    || typeof row.badge !== "string") {
    return null;
  }

  let features: unknown;
  try {
    features = JSON.parse(row.features_json);
  } catch {
    return null;
  }
  if (!Array.isArray(features)
    || features.length > 20
    || !features.every((feature) => (
      typeof feature === "string" && feature.trim().length > 0 && feature.length <= 200
    ))) {
    return null;
  }

  return {
    id: row.id,
    name: row.name.trim(),
    priceMinorUnits: row.price_paise,
    currency: "INR",
    durationMonths: row.duration_months,
    maxPlayers: row.max_players,
    penaltyCardsEnabled: row.penalty_cards_enabled === 1,
    penaltyCardsRestriction: row.penalty_cards_restriction === "temporary" ? "temporary" : "upgrade",
    billingPeriod: row.duration_months === 1 ? "Per month" : `Every ${row.duration_months} months`,
    description: row.description,
    badge: row.badge,
    features,
  };
}

async function readActiveCustomerPlans(database: EntitlementDatabase): Promise<CustomerPlan[]> {
  const planIds = customerPlans.map((plan) => plan.id);
  const result = await database.prepare(`
    SELECT id, name, price_paise, duration_months, max_players,
           penalty_cards_enabled, penalty_cards_restriction, description, features_json, badge
    FROM subscription_plans
    WHERE id IN (${planIds.map(() => "?").join(", ")})
      AND active = 1 AND archived_at IS NULL
    ORDER BY display_order ASC, created_at ASC
  `).bind(...planIds).all<SubscriptionPlanRow>();
  const plans: CustomerPlan[] = [];
  for (const row of result.results) {
    const plan = customerPlanFromRow(row);
    if (!plan) {
      throw new Error("The active subscription plan catalogue is invalid.");
    }
    plans.push(plan);
  }
  return plans;
}

function getPaymentOrderDurationMonths(order: PaymentOrderRow): number | null {
  if (Number.isSafeInteger(order.plan_duration_months)
    && order.plan_duration_months >= 1
    && order.plan_duration_months <= 120) {
    return order.plan_duration_months;
  }
  return isValidPlanForPayment(order.plan_id)?.durationMonths ?? null;
}

async function getPaymentOrderByIdempotencyKey(
  database: EntitlementDatabase,
  idempotencyKey: string,
): Promise<PaymentOrderRow | null> {
  const statement = database.prepare(`
    SELECT id, idempotency_key, uid, plan_id, razorpay_order_id,
      amount_paise, currency, coupon_code, plan_duration_months,
      status, payment_status, active_attempt, updated_at
    FROM payment_orders
    WHERE idempotency_key = ?
  `).bind(idempotencyKey);
  if (!statement.first) {
    throw new Error("D1 does not support first-row queries.");
  }
  return statement.first<PaymentOrderRow>();
}

async function getPaymentOrderById(
  database: EntitlementDatabase,
  orderId: string,
): Promise<PaymentOrderRow | null> {
  const statement = database.prepare(`
    SELECT id, idempotency_key, uid, plan_id, razorpay_order_id,
      amount_paise, currency, coupon_code, plan_duration_months,
      status, payment_status, active_attempt, updated_at
    FROM payment_orders
    WHERE id = ?
  `).bind(orderId);
  if (!statement.first) {
    throw new Error("D1 does not support first-row queries.");
  }
  return statement.first<PaymentOrderRow>();
}

async function getPaymentOrderResolutionByOrder(
  database: EntitlementDatabase,
  orderId: string,
): Promise<PaymentOrderResolutionRow | null> {
  const statement = database.prepare(`
    SELECT id, payment_order_id, idempotency_key, razorpay_order_id, uid,
      plan_id, amount_paise, currency, provider_terminal_state,
      provider_evidence_reference, operator_uid, operator_role, resolved_at
    FROM payment_order_resolutions
    WHERE payment_order_id = ?
  `).bind(orderId);
  if (!statement.first) {
    throw new Error("D1 does not support first-row queries.");
  }
  return statement.first<PaymentOrderResolutionRow>();
}

async function getActivePaymentOrder(
  database: EntitlementDatabase,
  uid: string,
): Promise<PaymentOrderRow | null> {
  const statement = database.prepare(`
    SELECT id, idempotency_key, uid, plan_id, razorpay_order_id,
      amount_paise, currency, coupon_code, plan_duration_months,
      status, payment_status, active_attempt, updated_at
    FROM payment_orders
    WHERE uid = ? AND active_attempt = 1
  `).bind(uid);
  if (!statement.first) {
    throw new Error("D1 does not support first-row queries.");
  }
  return statement.first<PaymentOrderRow>();
}

async function hasCustomerPolicyConsent(database: EntitlementDatabase, uid: string): Promise<boolean> {
  const currentResult = await database.prepare(`
    SELECT policy_digest
    FROM customer_policy_current
    WHERE id = 1
    LIMIT 1
  `).bind().all<{ policy_digest: string }>();
  const current = currentResult.results[0];
  if (!current) return false;
  const result = await database.prepare(`
    SELECT id
    FROM customer_policy_consents
    WHERE uid = ? AND policy_digest = ?
    LIMIT 1
  `).bind(uid, current.policy_digest).all<{ id: string }>();
  return result.results.length > 0;
}

async function grantPrivateFreeSubscription(
  database: EntitlementDatabase,
  uid: string,
  plan: CustomerPlan,
  idempotencyKey: string,
  nowMs: number,
  idGenerator: () => string,
): Promise<{ kind: "granted"; grant: FreeSubscriptionGrantRow } | { kind: "conflict" }> {
  const existingOrder = await getPaymentOrderByIdempotencyKey(database, idempotencyKey);
  if (existingOrder) return { kind: "conflict" };

  const existingPaymentAttempt = await getActivePaymentOrder(database, uid);
  const existingGrantResult = await database.prepare(`
    SELECT id, idempotency_key, uid, plan_id, duration_months, starts_at_ms, expires_at_ms
    FROM customer_free_subscription_grants
    WHERE idempotency_key = ?
  `).bind(idempotencyKey).all<FreeSubscriptionGrantRow>();
  const existingGrant = existingGrantResult.results[0];
  if (existingGrant && (existingGrant.uid !== uid || existingGrant.plan_id !== plan.id)) {
    return { kind: "conflict" };
  }
  if (existingPaymentAttempt && !existingGrant) {
    return { kind: "conflict" };
  }
  if (!database.batch) {
    throw new Error("D1 transactional batches are required for free subscription grants.");
  }

  const activeEntitlementResult = await database.prepare(`
    SELECT MAX(expires_at_ms) AS latest_expires_at_ms
    FROM customer_entitlements
    WHERE uid = ? AND status = 'active' AND expires_at_ms > ?
      AND source IN ('razorpay', 'private_free_code')
  `).bind(uid, nowMs).all<{ latest_expires_at_ms: number | null }>();
  const latestExpiresAtMs = activeEntitlementResult.results[0]?.latest_expires_at_ms;
  const startsAtMs = typeof latestExpiresAtMs === "number" && Number.isSafeInteger(latestExpiresAtMs)
    ? Math.max(nowMs, latestExpiresAtMs)
    : nowMs;
  const expiresAtMs = addCalendarMonths(startsAtMs, plan.durationMonths);
  await database.batch([
    database.prepare(`
      INSERT INTO customer_free_subscription_grants (
        id, idempotency_key, uid, plan_id, duration_months, starts_at_ms, expires_at_ms
      )
      SELECT ?, ?, ?, ?, ?, ?, ?
      WHERE NOT EXISTS (
        SELECT 1 FROM payment_orders WHERE uid = ? AND active_attempt = 1
      )
      ON CONFLICT(idempotency_key) DO NOTHING
    `).bind(
      idGenerator(),
      idempotencyKey,
      uid,
      plan.id,
      plan.durationMonths,
      startsAtMs,
      expiresAtMs,
      uid,
    ),
    database.prepare(`
      INSERT INTO customer_entitlements (
        id, uid, plan_id, status, starts_at_ms, expires_at_ms, source, source_reference
      )
      SELECT id, uid, plan_id, 'active', starts_at_ms, expires_at_ms,
        'private_free_code', id
      FROM customer_free_subscription_grants
      WHERE idempotency_key = ? AND uid = ? AND plan_id = ?
      ON CONFLICT(source, source_reference) DO NOTHING
    `).bind(idempotencyKey, uid, plan.id),
  ]);

  const savedGrantResult = await database.prepare(`
    SELECT id, idempotency_key, uid, plan_id, duration_months, starts_at_ms, expires_at_ms
    FROM customer_free_subscription_grants
    WHERE idempotency_key = ?
  `).bind(idempotencyKey).all<FreeSubscriptionGrantRow>();
  const savedGrant = savedGrantResult.results[0];
  if (!savedGrant) {
    const activeAttempt = await getActivePaymentOrder(database, uid);
    if (activeAttempt) return { kind: "conflict" };
    throw new Error("The free subscription grant was not persisted.");
  }
  if (savedGrant.uid !== uid || savedGrant.plan_id !== plan.id) {
    return { kind: "conflict" };
  }

  const entitlementResult = await database.prepare(`
    SELECT id
    FROM customer_entitlements
    WHERE source = 'private_free_code' AND source_reference = ?
      AND uid = ? AND plan_id = ? AND status = 'active'
      AND starts_at_ms = ? AND expires_at_ms = ?
  `).bind(
    savedGrant.id,
    uid,
    plan.id,
    savedGrant.starts_at_ms,
    savedGrant.expires_at_ms,
  ).all<{ id: string }>();
  if (entitlementResult.results.length !== 1) {
    throw new Error("The free subscription entitlement could not be confirmed.");
  }
  return { kind: "granted", grant: savedGrant };
}

async function getLegacyPaymentOrders(
  database: EntitlementDatabase,
  uid: string,
): Promise<PaymentOrderRow[]> {
  const result = await database.prepare(`
    SELECT id, idempotency_key, uid, plan_id, razorpay_order_id,
      amount_paise, currency, coupon_code, plan_duration_months,
      status, payment_status, active_attempt, updated_at
    FROM payment_orders
    WHERE uid = ? AND active_attempt = 0 AND payment_status = 'uncertain'
    ORDER BY created_at ASC, id ASC
  `).bind(uid).all<PaymentOrderRow>();
  return result.results;
}

async function claimLegacyPaymentOrder(
  database: EntitlementDatabase,
  order: PaymentOrderRow,
): Promise<boolean> {
  const paymentStatus = order.razorpay_order_id && order.status === "created"
    ? "created"
    : "uncertain";
  return runPaymentOrderStatement(database, `
    UPDATE payment_orders
    SET active_attempt = 1, payment_status = ?
    WHERE id = ? AND idempotency_key = ? AND uid = ? AND plan_id = ?
      AND amount_paise = ? AND currency = ? AND active_attempt = 0
      AND payment_status = 'uncertain'
      AND updated_at <= datetime('now', '-${paymentOrderReservationStaleAfterSeconds} seconds')
  `, [
    paymentStatus,
    order.id,
    order.idempotency_key,
    order.uid,
    order.plan_id,
    order.amount_paise,
    order.currency,
  ]);
}

async function runPaymentOrderStatement(
  database: EntitlementDatabase,
  query: string,
  values: (number | string | null)[],
): Promise<boolean> {
  const statement = database.prepare(query).bind(...values);
  if (!statement.run) {
    throw new Error("D1 does not support write queries.");
  }
  const result = await statement.run();
  return result.success !== false && result.meta?.changes === 1;
}

async function updatePaymentOrderStatus(
  database: EntitlementDatabase,
  order: PaymentOrderBinding,
  expectedStatus: PaymentOrderLeaseStatus,
  nextStatus: PaymentOrderLeaseStatus | "unresolved",
): Promise<boolean> {
  return runPaymentOrderStatement(database, `
    UPDATE payment_orders
    SET status = ?, updated_at = datetime('now')
    WHERE id = ? AND uid = ? AND plan_id = ? AND amount_paise = ? AND currency = ?
      AND status = ? AND active_attempt = 1
  `, [
    nextStatus,
    order.id,
    order.uid,
    order.plan_id,
    order.amount_paise,
    order.currency,
    expectedStatus,
  ]);
}

async function claimStalePaymentOrder(
  database: EntitlementDatabase,
  order: PaymentOrderRow,
): Promise<boolean> {
  if (!["creating", "failed", "uncertain", "reconciling"].includes(order.status)) {
    return false;
  }
  return runPaymentOrderStatement(database, `
    UPDATE payment_orders
    SET status = 'reconciling', updated_at = datetime('now')
    WHERE id = ? AND uid = ? AND plan_id = ? AND amount_paise = ? AND currency = ?
      AND status = ?
      AND updated_at <= datetime('now', '-${paymentOrderReservationStaleAfterSeconds} seconds')
      AND active_attempt = 1
  `, [
    order.id,
    order.uid,
    order.plan_id,
    order.amount_paise,
    order.currency,
    order.status,
  ]);
}

async function persistPaymentOrder(
  database: EntitlementDatabase,
  order: PaymentOrderBinding,
  expectedStatus: "creating" | "reconciling",
  providerOrderId: string,
  nextStatus: "created" | "unresolved",
  paymentStatus: "created" | "uncertain",
): Promise<boolean> {
  return runPaymentOrderStatement(database, `
    UPDATE payment_orders
    SET razorpay_order_id = ?, status = ?, payment_status = ?, updated_at = datetime('now')
    WHERE id = ? AND uid = ? AND plan_id = ? AND amount_paise = ? AND currency = ?
      AND status = ? AND active_attempt = 1
  `, [
    providerOrderId,
    nextStatus,
    paymentStatus,
    order.id,
    order.uid,
    order.plan_id,
    order.amount_paise,
    order.currency,
    expectedStatus,
  ]);
}

function paymentOrderMatchesRequest(
  order: PaymentOrderRow,
  customer: FirebaseCustomerIdentity,
  plan: (typeof customerPlans)[number],
  expectedCouponCode: string | null = order.coupon_code,
  expectedAmountPaise: number = plan.priceMinorUnits,
): boolean {
  const hasTermsSnapshot = Number.isSafeInteger(order.plan_duration_months)
    && order.plan_duration_months >= 1
    && order.plan_duration_months <= 120;
  return order.uid === customer.uid
    && order.plan_id === plan.id
    && Number.isSafeInteger(order.amount_paise)
    && order.amount_paise > 0
    && (hasTermsSnapshot || order.amount_paise === expectedAmountPaise)
    && order.currency === plan.currency
    && order.coupon_code === expectedCouponCode;
}

function razorpayAuthorizationHeaders(keyId: string, keySecret: string): HeadersInit {
  return {
    authorization: `Basic ${btoa(`${keyId}:${keySecret}`)}`,
    "content-type": "application/json",
  };
}

type RazorpayJsonResult =
  | { kind: "ok"; value: unknown }
  | { kind: "unavailable" };

/** Call Razorpay over HTTPS without following redirects (Workers reject redirect: "error"). */
async function fetchRazorpayApiJson(
  fetchImpl: typeof fetch,
  url: string | URL,
  keyId: string,
  keySecret: string,
  options: { method?: "GET" | "POST"; body?: string } = {},
): Promise<RazorpayJsonResult> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: options.method ?? "GET",
      headers: razorpayAuthorizationHeaders(keyId, keySecret),
      ...(options.body !== undefined ? { body: options.body } : {}),
      redirect: "manual",
      signal: AbortSignal.timeout(razorpayRequestTimeoutMs),
    });
  } catch {
    return { kind: "unavailable" };
  }
  if (response.type === "opaqueredirect"
    || (response.status >= 300 && response.status < 400)
    || !response.ok) {
    return { kind: "unavailable" };
  }

  try {
    return { kind: "ok", value: await response.json() };
  } catch {
    return { kind: "unavailable" };
  }
}

async function findRazorpayOrderByReceipt(
  fetchImpl: typeof fetch,
  keyId: string,
  keySecret: string,
  receipt: string,
  expectedAmount: number,
  expectedCurrency: string,
): Promise<RazorpayOrderLookup> {
  const lookupUrl = new URL(razorpayOrdersUrl);
  lookupUrl.searchParams.set("receipt", receipt);
  lookupUrl.searchParams.set("count", "100");

  const result = await fetchRazorpayApiJson(fetchImpl, lookupUrl, keyId, keySecret);
  if (result.kind !== "ok") {
    return { kind: "unavailable" };
  }
  const payload = result.value;
  if (!isRecord(payload) || !Array.isArray(payload.items)) {
    return { kind: "unavailable" };
  }

  const matchingOrders = payload.items.filter(
    (item) => isRecord(item) && item.receipt === receipt,
  );
  if (matchingOrders.length === 0) {
    return { kind: "not-found" };
  }
  if (matchingOrders.length !== 1) {
    return { kind: "unavailable" };
  }

  const order = matchingOrders[0];
  if (!isRecord(order)
    || typeof order.id !== "string"
    || !order.id.startsWith("order_")
    || order.id.length > 128
    || order.amount !== expectedAmount
    || order.currency !== expectedCurrency
    || typeof order.status !== "string") {
    return { kind: "unavailable" };
  }
  return {
    kind: "found",
    order: {
      id: order.id,
      receipt,
      amount: order.amount,
      currency: order.currency,
      status: order.status,
    },
  };
}

async function fetchRazorpayJson(
  fetchImpl: typeof fetch,
  url: string | URL,
  keyId: string,
  keySecret: string,
): Promise<RazorpayJsonResult> {
  return fetchRazorpayApiJson(fetchImpl, url, keyId, keySecret);
}

async function fetchRazorpayOrder(
  fetchImpl: typeof fetch,
  keyId: string,
  keySecret: string,
  order: PaymentOrderBinding,
  providerOrderId: string,
): Promise<RazorpayOrderSummary | null> {
  const result = await fetchRazorpayJson(
    fetchImpl,
    `${razorpayOrdersUrl}/${encodeURIComponent(providerOrderId)}`,
    keyId,
    keySecret,
  );
  if (result.kind !== "ok"
    || !isRecord(result.value)
    || result.value.id !== providerOrderId
    || result.value.receipt !== order.id
    || result.value.amount !== order.amount_paise
    || result.value.currency !== order.currency
    || !["created", "attempted", "paid"].includes(String(result.value.status))
    || !Number.isSafeInteger(result.value.amount_paid)
    || Number(result.value.amount_paid) < 0) {
    return null;
  }
  return {
    id: providerOrderId,
    receipt: order.id,
    amount: order.amount_paise,
    currency: order.currency,
    status: String(result.value.status),
    amount_paid: Number(result.value.amount_paid),
  };
}

async function fetchRazorpayOrderPayments(
  fetchImpl: typeof fetch,
  keyId: string,
  keySecret: string,
  providerOrderId: string,
  expectedAmount: number,
  expectedCurrency: string,
  nowMs = Date.now(),
): Promise<RazorpayPaymentSummary[] | null> {
  const url = new URL(`${razorpayOrdersUrl}/${encodeURIComponent(providerOrderId)}/payments`);
  url.searchParams.set("count", "100");
  const result = await fetchRazorpayJson(fetchImpl, url, keyId, keySecret);
  if (result.kind !== "ok"
    || !isRecord(result.value)
    || !Array.isArray(result.value.items)
    || result.value.items.length > 100
    || (typeof result.value.count === "number"
      && result.value.count > result.value.items.length)) {
    return null;
  }

  const payments: RazorpayPaymentSummary[] = [];
  for (const item of result.value.items) {
    if (!isRecord(item)
      || typeof item.id !== "string"
      || !razorpayPaymentIdPattern.test(item.id)
      || item.order_id !== providerOrderId
      || item.amount !== expectedAmount
      || item.currency !== expectedCurrency
      || !["created", "authorized", "captured", "failed", "refunded"].includes(String(item.status))
      || typeof item.captured !== "boolean") {
      return null;
    }
    const providerCreatedAtMs = parseProviderCaptureTimeMs(item.created_at, nowMs) ?? undefined;
    payments.push({
      id: item.id,
      order_id: providerOrderId,
      amount: expectedAmount,
      currency: expectedCurrency,
      status: String(item.status),
      captured: item.captured,
      providerCreatedAtMs,
    });
  }
  return payments;
}

async function fetchRazorpayPayment(
  fetchImpl: typeof fetch,
  keyId: string,
  keySecret: string,
  paymentId: string,
  nowMs = Date.now(),
): Promise<RazorpayPaymentSummary | null> {
  const result = await fetchRazorpayJson(
    fetchImpl,
    `${razorpayPaymentsUrl}/${encodeURIComponent(paymentId)}`,
    keyId,
    keySecret,
  );
  if (result.kind !== "ok"
    || !isRecord(result.value)
    || result.value.id !== paymentId
    || typeof result.value.order_id !== "string"
    || !razorpayOrderIdPattern.test(result.value.order_id)
    || !Number.isSafeInteger(result.value.amount)
    || typeof result.value.currency !== "string"
    || !["created", "authorized", "captured", "failed", "refunded"].includes(String(result.value.status))
    || typeof result.value.captured !== "boolean") {
    return null;
  }
  const amountRefunded = result.value.amount_refunded;
  const rawRefundStatus = result.value.refund_status;
  if ((amountRefunded !== undefined
      && (!Number.isSafeInteger(amountRefunded)
        || Number(amountRefunded) < 0
        || Number(amountRefunded) > Number(result.value.amount)))
    || (rawRefundStatus !== undefined
      && rawRefundStatus !== null
      && rawRefundStatus !== "partial"
      && rawRefundStatus !== "full")
    || (result.value.status === "refunded"
      && (amountRefunded !== result.value.amount || rawRefundStatus !== "full"))) {
    return null;
  }
  const providerCreatedAtMs = parseProviderCaptureTimeMs(result.value.created_at, nowMs) ?? undefined;
  return {
    id: paymentId,
    order_id: result.value.order_id,
    amount: Number(result.value.amount),
    currency: result.value.currency,
    status: String(result.value.status),
    captured: result.value.captured,
    providerCreatedAtMs,
    amountRefunded: amountRefunded === undefined ? undefined : Number(amountRefunded),
    refundStatus: rawRefundStatus,
  };
}

function parseRazorpayRefund(value: unknown): RazorpayRefundSummary | null {
  if (!isRecord(value)
    || value.entity !== "refund"
    || typeof value.id !== "string"
    || !razorpayRefundIdPattern.test(value.id)
    || typeof value.payment_id !== "string"
    || !razorpayPaymentIdPattern.test(value.payment_id)
    || !Number.isSafeInteger(value.amount)
    || Number(value.amount) <= 0
    || typeof value.currency !== "string"
    || value.currency !== "INR"
    || !["pending", "processed", "failed"].includes(String(value.status))) {
    return null;
  }
  return {
    id: value.id,
    payment_id: value.payment_id,
    amount: Number(value.amount),
    currency: value.currency,
    status: String(value.status),
  };
}

async function fetchRazorpayPaymentRefunds(
  fetchImpl: typeof fetch,
  keyId: string,
  keySecret: string,
  paymentId: string,
): Promise<RazorpayRefundSummary[] | null> {
  const refunds: RazorpayRefundSummary[] = [];
  const seenIds = new Set<string>();
  for (let page = 0; page < maxRazorpayRefundPages; page += 1) {
    const url = new URL(`${razorpayPaymentsUrl}/${encodeURIComponent(paymentId)}/refunds`);
    url.searchParams.set("count", "100");
    url.searchParams.set("skip", String(page * 100));
    const result = await fetchRazorpayJson(fetchImpl, url, keyId, keySecret);
    if (result.kind !== "ok"
      || !isRecord(result.value)
      || result.value.entity !== "collection"
      || !Array.isArray(result.value.items)
      || result.value.items.length > 100
      || (result.value.count !== undefined
        && (!Number.isSafeInteger(result.value.count)
          || Number(result.value.count) < result.value.items.length))) {
      return null;
    }

    for (const item of result.value.items) {
      const refund = parseRazorpayRefund(item);
      if (!refund || refund.payment_id !== paymentId || seenIds.has(refund.id)) {
        return null;
      }
      seenIds.add(refund.id);
      refunds.push(refund);
    }

    if (result.value.items.length < 100) {
      return refunds;
    }
  }
  return null;
}

async function hmacSha256(secret: string, value: string | Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const message = typeof value === "string" ? new TextEncoder().encode(value) : value;
  const messageBuffer = new ArrayBuffer(message.byteLength);
  new Uint8Array(messageBuffer).set(message);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, messageBuffer));
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function constantTimeHexEquals(left: string, right: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(left) || !/^[0-9a-f]{64}$/i.test(right)) {
    return false;
  }
  let difference = 0;
  for (let index = 0; index < 64; index += 1) {
    difference |= left.toLowerCase().charCodeAt(index) ^ right.toLowerCase().charCodeAt(index);
  }
  return difference === 0;
}

function constantTimeStringEquals(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

function isPrivateFreeSubscriptionCode(candidate: string | null, configuredCode: string | undefined): boolean {
  const code = candidate?.trim().toUpperCase() ?? "";
  const secret = configuredCode?.trim().toUpperCase() ?? "";
  if (!/^[A-Z0-9_-]{32,50}$/.test(secret) || !/^[A-Z0-9_-]{32,50}$/.test(code)) {
    return false;
  }
  return constantTimeStringEquals(code, secret);
}

async function verifyCheckoutSignature(
  keySecret: string,
  orderId: string,
  paymentId: string,
  signature: string,
): Promise<boolean> {
  const expected = bytesToHex(await hmacSha256(keySecret, `${orderId}|${paymentId}`));
  return constantTimeHexEquals(expected, signature);
}

async function verifyWebhookSignature(
  secret: string,
  body: Uint8Array,
  signature: string,
): Promise<boolean> {
  const expected = bytesToHex(await hmacSha256(secret, body));
  return constantTimeHexEquals(expected, signature);
}

async function readPaymentVerificationInput(request: Request): Promise<{
  orderId: string;
  paymentId: string;
  signature: string;
} | null> {
  const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentType !== "application/json"
    || (Number.isFinite(contentLength) && contentLength > maxPaymentOrderBodyLength)) {
    return null;
  }

  let serialized: string;
  try {
    serialized = await request.text();
  } catch {
    return null;
  }
  if (serialized.length > maxPaymentOrderBodyLength) {
    return null;
  }

  let body: unknown;
  try {
    body = JSON.parse(serialized);
  } catch {
    return null;
  }
  if (!isRecord(body)
    || Object.keys(body).length !== 3
    || typeof body.orderId !== "string"
    || !razorpayOrderIdPattern.test(body.orderId)
    || typeof body.paymentId !== "string"
    || !razorpayPaymentIdPattern.test(body.paymentId)
    || typeof body.signature !== "string"
    || !razorpaySignaturePattern.test(body.signature)) {
    return null;
  }
  return {
    orderId: body.orderId,
    paymentId: body.paymentId,
    signature: body.signature,
  };
}

async function readLimitedBody(request: Request, maximumLength: number): Promise<Uint8Array | null> {
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > maximumLength) {
    return null;
  }
  if (!request.body) {
    return new Uint8Array();
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalLength = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      totalLength += value.length;
      if (totalLength > maximumLength) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.length;
  }
  return body;
}

async function getPaymentOrderByProviderId(
  database: EntitlementDatabase,
  uid: string | null,
  providerOrderId: string,
): Promise<PaymentOrderRow | null> {
  const query = uid
    ? `
    SELECT id, idempotency_key, uid, plan_id, razorpay_order_id,
      amount_paise, currency, coupon_code, plan_duration_months,
      status, payment_status, active_attempt, updated_at
    FROM payment_orders
    WHERE uid = ? AND razorpay_order_id = ?
  `
    : `
    SELECT id, idempotency_key, uid, plan_id, razorpay_order_id,
      amount_paise, currency, coupon_code, plan_duration_months,
      status, payment_status, active_attempt, updated_at
    FROM payment_orders
    WHERE razorpay_order_id = ?
  `;
  const statement = uid
    ? database.prepare(query).bind(uid, providerOrderId)
    : database.prepare(query).bind(providerOrderId);
  if (!statement.first) {
    throw new Error("D1 does not support first-row queries.");
  }
  return statement.first<PaymentOrderRow>();
}

async function getPaymentRecord(
  database: EntitlementDatabase,
  paymentId: string,
): Promise<{
  razorpay_payment_id: string;
  razorpay_order_id: string;
  uid: string;
  plan_id: string;
  amount_paise: number;
  currency: string;
  status: string;
} | null> {
  const statement = database.prepare(`
    SELECT razorpay_payment_id, razorpay_order_id, uid, plan_id,
      amount_paise, currency, status
    FROM payment_records
    WHERE razorpay_payment_id = ?
  `).bind(paymentId);
  if (!statement.first) {
    throw new Error("D1 does not support first-row queries.");
  }
  return statement.first();
}

async function getActiveEntitlementByPayment(
  database: EntitlementDatabase,
  paymentId: string,
  uid: string,
  planId: string,
): Promise<{ id: string; starts_at_ms: number; expires_at_ms: number } | null> {
  const statement = database.prepare(`
    SELECT id, starts_at_ms, expires_at_ms
    FROM customer_entitlements
    WHERE source = 'razorpay' AND source_reference = ?
      AND uid = ? AND plan_id = ? AND status = 'active'
  `).bind(paymentId, uid, planId);
  if (!statement.first) {
    throw new Error("D1 does not support first-row queries.");
  }
  return statement.first();
}

async function getEntitlementByPayment(
  database: EntitlementDatabase,
  paymentId: string,
): Promise<{
  id: string;
  uid: string;
  plan_id: string;
  status: string;
  source: string;
  source_reference: string;
} | null> {
  const statement = database.prepare(`
    SELECT id, uid, plan_id, status, source, source_reference
    FROM customer_entitlements
    WHERE source = 'razorpay' AND source_reference = ?
  `).bind(paymentId);
  if (!statement.first) {
    throw new Error("D1 does not support first-row queries.");
  }
  return statement.first();
}

function addCalendarMonths(timestamp: number, months: number): number {
  const date = new Date(timestamp);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth() + 1,
    0,
  )).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.getTime();
}

function parseProviderCaptureTimeMs(
  eventCreatedAtSeconds: unknown,
  now: number,
): number | null {
  if (typeof eventCreatedAtSeconds !== "number"
    || !Number.isSafeInteger(eventCreatedAtSeconds)
    || eventCreatedAtSeconds <= 0) {
    return null;
  }
  const timestampMs = eventCreatedAtSeconds * 1_000;
  if (!Number.isSafeInteger(timestampMs)
    || timestampMs > now + maxRazorpayEventClockSkewMs) {
    return null;
  }
  return timestampMs;
}

async function runPaymentBatch(
  database: EntitlementDatabase,
  statements: D1Query[],
): Promise<void> {
  if (!database.batch) {
    throw new Error("D1 does not support transactional batches.");
  }
  const results = await database.batch(statements);
  if (results.some((result) => result.success === false)) {
    throw new Error("D1 payment transaction failed.");
  }
}

function addWebhookEventStatement(
  database: EntitlementDatabase,
  eventId?: string,
  eventType?: string,
): D1Query[] {
  if (!eventId || !eventType) {
    return [];
  }
  return [database.prepare(`
    INSERT INTO webhook_events (event_id, event_type)
    VALUES (?, ?)
    ON CONFLICT(event_id) DO NOTHING
  `).bind(eventId, eventType)];
}

function addCapturedWebhookEventStatement(
  database: EntitlementDatabase,
  event: { id: string; type: string } | undefined,
  order: PaymentOrderRow,
  paymentId: string,
  startsAt: number,
  expiresAt: number,
): D1Query[] {
  if (!event) {
    return [];
  }
  return [database.prepare(`
    INSERT INTO webhook_events (event_id, event_type)
    SELECT ?, ?
    WHERE EXISTS (
      SELECT 1 FROM payment_orders
      WHERE id = ? AND idempotency_key = ? AND uid = ? AND plan_id = ?
        AND amount_paise = ? AND currency = ? AND razorpay_order_id = ?
        AND payment_status = 'verified' AND active_attempt = 0
    )
    AND EXISTS (
      SELECT 1 FROM payment_records
      WHERE razorpay_payment_id = ? AND razorpay_order_id = ?
        AND uid = ? AND plan_id = ? AND amount_paise = ?
        AND currency = ? AND status = 'captured'
    )
    AND EXISTS (
      SELECT 1 FROM customer_entitlements
      WHERE source = 'razorpay' AND source_reference = ?
        AND uid = ? AND plan_id = ? AND status = 'active'
        AND starts_at_ms = ? AND expires_at_ms = ?
    )
    ON CONFLICT(event_id) DO NOTHING
  `).bind(
    event.id,
    event.type,
    order.id,
    order.idempotency_key,
    order.uid,
    order.plan_id,
    order.amount_paise,
    order.currency,
    order.razorpay_order_id,
    paymentId,
    order.razorpay_order_id,
    order.uid,
    order.plan_id,
    order.amount_paise,
    order.currency,
    paymentId,
    order.uid,
    order.plan_id,
    startsAt,
    expiresAt,
  )];
}

function addProcessedRefundWebhookEventStatement(
  database: EntitlementDatabase,
  event: { id: string; type: string } | undefined,
  order: PaymentOrderRow,
  paymentId: string,
  refund: RazorpayRefundSummary,
  providerAmountRefunded: number,
): D1Query[] {
  if (!event) {
    return [];
  }
  return [database.prepare(`
    INSERT INTO webhook_events (event_id, event_type)
    SELECT ?, ?
    WHERE EXISTS (
      SELECT 1 FROM payment_orders
      WHERE id = ? AND idempotency_key = ? AND uid = ? AND plan_id = ?
        AND amount_paise = ? AND currency = ? AND razorpay_order_id = ?
    )
    AND EXISTS (
      SELECT 1 FROM payment_records
      WHERE razorpay_payment_id = ? AND razorpay_order_id = ?
        AND uid = ? AND plan_id = ? AND amount_paise = ?
        AND currency = ?
    )
    AND EXISTS (
      SELECT 1 FROM payment_refunds
      WHERE razorpay_refund_id = ? AND razorpay_payment_id = ?
        AND razorpay_order_id = ? AND uid = ? AND plan_id = ?
        AND amount_paise = ? AND currency = ?
    )
    AND (SELECT COALESCE(SUM(amount_paise), 0) FROM payment_refunds
      WHERE razorpay_payment_id = ?) >= ?
    AND (SELECT COALESCE(SUM(amount_paise), 0) FROM payment_refunds
      WHERE razorpay_payment_id = ?) <= ?
    AND (
      (
        (SELECT COALESCE(SUM(amount_paise), 0) FROM payment_refunds
          WHERE razorpay_payment_id = ?) = ?
        AND EXISTS (
          SELECT 1 FROM payment_orders
          WHERE id = ? AND idempotency_key = ? AND uid = ? AND plan_id = ?
            AND amount_paise = ? AND currency = ? AND razorpay_order_id = ?
            AND payment_status = 'refunded' AND active_attempt = 0
        )
        AND EXISTS (
          SELECT 1 FROM payment_records
          WHERE razorpay_payment_id = ? AND razorpay_order_id = ?
            AND uid = ? AND plan_id = ? AND amount_paise = ?
            AND currency = ? AND status = 'refunded'
        )
        AND EXISTS (
          SELECT 1 FROM customer_entitlements
          WHERE source = 'razorpay' AND source_reference = ?
            AND uid = ? AND plan_id = ? AND status = 'revoked'
        )
      )
      OR
      (
        (SELECT COALESCE(SUM(amount_paise), 0) FROM payment_refunds
          WHERE razorpay_payment_id = ?) < ?
        AND EXISTS (
          SELECT 1 FROM payment_orders
          WHERE id = ? AND idempotency_key = ? AND uid = ? AND plan_id = ?
            AND amount_paise = ? AND currency = ? AND razorpay_order_id = ?
            AND payment_status = 'verified' AND active_attempt = 0
        )
        AND EXISTS (
          SELECT 1 FROM payment_records
          WHERE razorpay_payment_id = ? AND razorpay_order_id = ?
            AND uid = ? AND plan_id = ? AND amount_paise = ?
            AND currency = ? AND status = 'captured'
        )
        AND EXISTS (
          SELECT 1 FROM customer_entitlements
          WHERE source = 'razorpay' AND source_reference = ?
            AND uid = ? AND plan_id = ? AND status = 'active'
        )
      )
    )
    ON CONFLICT(event_id) DO NOTHING
  `).bind(
    event.id,
    event.type,
    order.id,
    order.idempotency_key,
    order.uid,
    order.plan_id,
    order.amount_paise,
    order.currency,
    order.razorpay_order_id,
    paymentId,
    order.razorpay_order_id,
    order.uid,
    order.plan_id,
    order.amount_paise,
    order.currency,
    refund.id,
    paymentId,
    order.razorpay_order_id,
    order.uid,
    order.plan_id,
    refund.amount,
    refund.currency,
    paymentId,
    providerAmountRefunded,
    paymentId,
    order.amount_paise,
    paymentId,
    order.amount_paise,
    order.id,
    order.idempotency_key,
    order.uid,
    order.plan_id,
    order.amount_paise,
    order.currency,
    order.razorpay_order_id,
    paymentId,
    order.razorpay_order_id,
    order.uid,
    order.plan_id,
    order.amount_paise,
    order.currency,
    paymentId,
    order.uid,
    order.plan_id,
    paymentId,
    order.amount_paise,
    order.id,
    order.idempotency_key,
    order.uid,
    order.plan_id,
    order.amount_paise,
    order.currency,
    order.razorpay_order_id,
    paymentId,
    order.razorpay_order_id,
    order.uid,
    order.plan_id,
    order.amount_paise,
    order.currency,
    paymentId,
    order.uid,
    order.plan_id,
  )];
}

async function hasWebhookEvent(
  database: EntitlementDatabase,
  eventId: string,
): Promise<boolean> {
  const statement = database.prepare(`
    SELECT event_id FROM webhook_events WHERE event_id = ?
  `).bind(eventId);
  if (!statement.first) {
    throw new Error("D1 does not support first-row queries.");
  }
  return (await statement.first<{ event_id: string }>()) !== null;
}

async function getWebhookEvent(
  database: EntitlementDatabase,
  eventId: string,
): Promise<{ event_id: string; event_type: string } | null> {
  const statement = database.prepare(`
    SELECT event_id, event_type FROM webhook_events WHERE event_id = ?
  `).bind(eventId);
  if (!statement.first) {
    throw new Error("D1 does not support first-row queries.");
  }
  return statement.first();
}

async function commitCapturedPayment(
  database: EntitlementDatabase,
  order: PaymentOrderRow,
  payment: RazorpayPaymentSummary,
  idGenerator: () => string,
  webhookEvent?: { id: string; type: string },
): Promise<boolean> {
  const plan = isValidPlanForPayment(order.plan_id);
  const durationMonths = getPaymentOrderDurationMonths(order);
  const providerCaptureTimeMs = payment.providerCaptureTimeMs;
  if (!plan
    || !durationMonths
    || payment.status !== "captured"
    || !payment.captured
    || payment.order_id !== order.razorpay_order_id
    || payment.amount !== order.amount_paise
    || payment.currency !== order.currency) {
    return false;
  }

  const existingRecord = await getPaymentRecord(database, payment.id);
  if (existingRecord
    && (existingRecord.razorpay_order_id !== order.razorpay_order_id
      || existingRecord.uid !== order.uid
      || existingRecord.plan_id !== order.plan_id
      || existingRecord.amount_paise !== order.amount_paise
      || existingRecord.currency !== order.currency
      || existingRecord.status === "refunded")) {
    return false;
  }

  if (typeof providerCaptureTimeMs !== "number"
    || !Number.isSafeInteger(providerCaptureTimeMs)
    || providerCaptureTimeMs <= 0) {
    if (!existingRecord || existingRecord.status !== "captured") {
      return false;
    }
    const [savedEntitlement, savedOrder] = await Promise.all([
      getActiveEntitlementByPayment(database, payment.id, order.uid, order.plan_id),
      getPaymentOrderById(database, order.id),
    ]);
    return Boolean(savedEntitlement
      && Number.isSafeInteger(savedEntitlement.starts_at_ms)
      && savedEntitlement.starts_at_ms > 0
      && Number.isSafeInteger(savedEntitlement.expires_at_ms)
      && savedEntitlement.expires_at_ms
        === addCalendarMonths(savedEntitlement.starts_at_ms, durationMonths)
      && savedOrder
      && savedOrder.idempotency_key === order.idempotency_key
      && savedOrder.uid === order.uid
      && savedOrder.plan_id === order.plan_id
      && savedOrder.amount_paise === order.amount_paise
      && savedOrder.currency === order.currency
      && savedOrder.razorpay_order_id === order.razorpay_order_id
      && savedOrder.payment_status === "verified"
      && savedOrder.active_attempt === 0);
  }

  const startsAt = providerCaptureTimeMs;
  const expiresAt = addCalendarMonths(startsAt, durationMonths);
  const statements = [
    database.prepare(`
      INSERT INTO payment_records (
        id, razorpay_payment_id, razorpay_order_id, uid, plan_id,
        amount_paise, currency, status
      )
      SELECT ?, ?, ?, ?, ?, ?, ?, 'captured'
      WHERE EXISTS (
        SELECT 1 FROM payment_orders
        WHERE id = ? AND idempotency_key = ? AND uid = ? AND plan_id = ?
          AND amount_paise = ? AND currency = ? AND razorpay_order_id = ?
          AND active_attempt = 1
          AND payment_status NOT IN ('refunded', 'expired')
      )
      ON CONFLICT(razorpay_payment_id) DO NOTHING
    `).bind(
      idGenerator(),
      payment.id,
      order.razorpay_order_id,
      order.uid,
      order.plan_id,
      order.amount_paise,
      order.currency,
      order.id,
      order.idempotency_key,
      order.uid,
      order.plan_id,
      order.amount_paise,
      order.currency,
      order.razorpay_order_id,
    ),
    database.prepare(`
      INSERT INTO customer_entitlements (
        id, uid, plan_id, status, starts_at_ms, expires_at_ms,
        source, source_reference
      )
      SELECT ?, ?, ?, 'active', ?, ?, 'razorpay', ?
      WHERE EXISTS (
        SELECT 1 FROM payment_records
        WHERE razorpay_payment_id = ? AND razorpay_order_id = ?
          AND uid = ? AND plan_id = ? AND amount_paise = ?
          AND currency = ? AND status = 'captured'
      )
      AND EXISTS (
        SELECT 1 FROM payment_orders
        WHERE id = ? AND idempotency_key = ? AND uid = ? AND plan_id = ?
          AND amount_paise = ? AND currency = ? AND razorpay_order_id = ?
          AND active_attempt = 1
          AND payment_status NOT IN ('refunded', 'expired')
      )
      ON CONFLICT(source, source_reference) DO NOTHING
    `).bind(
      idGenerator(),
      order.uid,
      order.plan_id,
      startsAt,
      expiresAt,
      payment.id,
      payment.id,
      order.razorpay_order_id,
      order.uid,
      order.plan_id,
      order.amount_paise,
      order.currency,
      order.id,
      order.idempotency_key,
      order.uid,
      order.plan_id,
      order.amount_paise,
      order.currency,
      order.razorpay_order_id,
    ),
    database.prepare(`
      UPDATE payment_orders
      SET payment_status = 'verified', active_attempt = 0, updated_at = datetime('now')
      WHERE id = ? AND idempotency_key = ? AND uid = ? AND plan_id = ?
        AND amount_paise = ? AND currency = ? AND razorpay_order_id = ?
        AND active_attempt = 1
        AND payment_status NOT IN ('refunded', 'expired')
        AND EXISTS (
          SELECT 1 FROM payment_records
          WHERE razorpay_payment_id = ? AND razorpay_order_id = ?
            AND uid = ? AND plan_id = ? AND amount_paise = ?
            AND currency = ? AND status = 'captured'
        )
        AND EXISTS (
          SELECT 1 FROM customer_entitlements
          WHERE source = 'razorpay' AND source_reference = ?
            AND uid = ? AND plan_id = ? AND status = 'active'
            AND starts_at_ms = ? AND expires_at_ms = ?
        )
    `).bind(
      order.id,
      order.idempotency_key,
      order.uid,
      order.plan_id,
      order.amount_paise,
      order.currency,
      order.razorpay_order_id,
      payment.id,
      order.razorpay_order_id,
      order.uid,
      order.plan_id,
      order.amount_paise,
      order.currency,
      payment.id,
      order.uid,
      order.plan_id,
      startsAt,
      expiresAt,
    ),
    ...addCapturedWebhookEventStatement(
      database,
      webhookEvent,
      order,
      payment.id,
      startsAt,
      expiresAt,
    ),
  ];
  await runPaymentBatch(database, statements);

  const savedRecord = await getPaymentRecord(database, payment.id);
  const savedEntitlement = await getActiveEntitlementByPayment(
    database,
    payment.id,
    order.uid,
    order.plan_id,
  );
  const savedOrder = await getPaymentOrderById(database, order.id);
  const savedWebhookEvent = webhookEvent
    ? await getWebhookEvent(database, webhookEvent.id)
    : null;
  return Boolean(savedRecord
    && savedRecord.status === "captured"
    && savedRecord.razorpay_order_id === order.razorpay_order_id
    && savedRecord.uid === order.uid
    && savedRecord.plan_id === order.plan_id
    && savedRecord.amount_paise === order.amount_paise
    && savedRecord.currency === order.currency
    && savedEntitlement
    && savedEntitlement.starts_at_ms === startsAt
    && savedEntitlement.expires_at_ms === expiresAt
    && savedOrder
    && savedOrder.idempotency_key === order.idempotency_key
    && savedOrder.uid === order.uid
    && savedOrder.plan_id === order.plan_id
    && savedOrder.amount_paise === order.amount_paise
    && savedOrder.currency === order.currency
    && savedOrder.razorpay_order_id === order.razorpay_order_id
    && savedOrder.payment_status === "verified"
    && savedOrder.active_attempt === 0
    && (!webhookEvent
      || (savedWebhookEvent?.event_id === webhookEvent.id
        && savedWebhookEvent.event_type === webhookEvent.type)));
}

async function getProcessedRefund(
  database: EntitlementDatabase,
  refundId: string,
): Promise<{
  razorpay_refund_id: string;
  razorpay_payment_id: string;
  razorpay_order_id: string;
  uid: string;
  plan_id: string;
  amount_paise: number;
  currency: string;
} | null> {
  const statement = database.prepare(`
    SELECT razorpay_refund_id, razorpay_payment_id, razorpay_order_id,
      uid, plan_id, amount_paise, currency
    FROM payment_refunds
    WHERE razorpay_refund_id = ?
  `).bind(refundId);
  if (!statement.first) {
    throw new Error("D1 does not support first-row queries.");
  }
  return statement.first();
}

async function getProcessedRefundTotal(
  database: EntitlementDatabase,
  paymentId: string,
): Promise<number> {
  const statement = database.prepare(`
    SELECT COALESCE(SUM(amount_paise), 0) AS total
    FROM payment_refunds
    WHERE razorpay_payment_id = ?
  `).bind(paymentId);
  if (!statement.first) {
    throw new Error("D1 does not support first-row queries.");
  }
  const result = await statement.first<{ total: number }>();
  if (!result || !Number.isSafeInteger(result.total) || result.total < 0) {
    throw new Error("D1 returned an invalid processed-refund total.");
  }
  return result.total;
}

async function commitProcessedRefunds(
  database: EntitlementDatabase,
  order: PaymentOrderRow,
  payment: RazorpayPaymentSummary,
  refunds: RazorpayRefundSummary[],
  webhookEvent?: { id: string; type: string },
  requireExactProviderTotal = false,
): Promise<boolean> {
  const providerAmountRefunded = payment.amountRefunded;
  if (!["captured", "refunded"].includes(payment.status)
    || !payment.captured
    || payment.order_id !== order.razorpay_order_id
    || payment.amount !== order.amount_paise
    || payment.currency !== order.currency
    || !Number.isSafeInteger(providerAmountRefunded)
    || providerAmountRefunded === undefined
    || providerAmountRefunded <= 0
    || providerAmountRefunded > order.amount_paise
    || (providerAmountRefunded === order.amount_paise
      ? payment.refundStatus !== "full"
      : payment.refundStatus !== "partial")
    || (payment.status === "refunded" && providerAmountRefunded !== order.amount_paise)) {
    return false;
  }

  const processedRefunds = refunds.filter((refund) => refund.status === "processed");
  const incomingIds = new Set<string>();
  let incomingTotal = 0;
  for (const refund of processedRefunds) {
    if (!razorpayRefundIdPattern.test(refund.id)
      || refund.payment_id !== payment.id
      || !Number.isSafeInteger(refund.amount)
      || refund.amount <= 0
      || refund.currency !== order.currency
      || incomingIds.has(refund.id)) {
      return false;
    }
    incomingIds.add(refund.id);
    incomingTotal += refund.amount;
    if (!Number.isSafeInteger(incomingTotal) || incomingTotal > order.amount_paise) {
      return false;
    }
  }
  if (processedRefunds.length === 0
    || (requireExactProviderTotal && incomingTotal !== providerAmountRefunded)) {
    return false;
  }

  const [existingRecord, existingOrder] = await Promise.all([
    getPaymentRecord(database, payment.id),
    getPaymentOrderById(database, order.id),
  ]);
  if (!existingRecord
    || !["captured", "refunded"].includes(existingRecord.status)
    || existingRecord.razorpay_order_id !== order.razorpay_order_id
    || existingRecord.uid !== order.uid
    || existingRecord.plan_id !== order.plan_id
    || existingRecord.amount_paise !== order.amount_paise
    || existingRecord.currency !== order.currency
    || !existingOrder
    || !["verified", "refunded"].includes(existingOrder.payment_status)
    || existingOrder.active_attempt !== 0
    || existingOrder.idempotency_key !== order.idempotency_key
    || existingOrder.uid !== order.uid
    || existingOrder.plan_id !== order.plan_id
    || existingOrder.amount_paise !== order.amount_paise
    || existingOrder.currency !== order.currency
    || existingOrder.razorpay_order_id !== order.razorpay_order_id) {
    return false;
  }

  const statements: D1Query[] = processedRefunds.map((refund) => database.prepare(`
    INSERT INTO payment_refunds (
      razorpay_refund_id, razorpay_payment_id, razorpay_order_id,
      uid, plan_id, amount_paise, currency
    )
    SELECT ?, ?, ?, ?, ?, ?, ?
    WHERE EXISTS (
      SELECT 1 FROM payment_orders
      WHERE id = ? AND idempotency_key = ? AND uid = ? AND plan_id = ?
        AND amount_paise = ? AND currency = ? AND razorpay_order_id = ?
        AND payment_status IN ('verified', 'refunded') AND active_attempt = 0
    )
    AND EXISTS (
      SELECT 1 FROM payment_records
      WHERE razorpay_payment_id = ? AND razorpay_order_id = ?
        AND uid = ? AND plan_id = ? AND amount_paise = ?
        AND currency = ? AND status IN ('captured', 'refunded')
    )
    AND (SELECT COALESCE(SUM(amount_paise), 0) FROM payment_refunds
      WHERE razorpay_payment_id = ?) + ? <= ?
    ON CONFLICT(razorpay_refund_id) DO NOTHING
  `).bind(
    refund.id,
    payment.id,
    order.razorpay_order_id,
    order.uid,
    order.plan_id,
    refund.amount,
    refund.currency,
    order.id,
    order.idempotency_key,
    order.uid,
    order.plan_id,
    order.amount_paise,
    order.currency,
    order.razorpay_order_id,
    payment.id,
    order.razorpay_order_id,
    order.uid,
    order.plan_id,
    order.amount_paise,
    order.currency,
    payment.id,
    refund.amount,
    order.amount_paise,
  ));
  statements.push(
    database.prepare(`
      UPDATE customer_entitlements
      SET status = 'revoked'
      WHERE source = 'razorpay' AND source_reference = ?
        AND uid = ? AND plan_id = ? AND status = 'active'
        AND (SELECT COALESCE(SUM(amount_paise), 0) FROM payment_refunds
          WHERE razorpay_payment_id = ?) = ?
        AND EXISTS (
          SELECT 1 FROM payment_orders
          WHERE id = ? AND idempotency_key = ? AND uid = ? AND plan_id = ?
            AND amount_paise = ? AND currency = ? AND razorpay_order_id = ?
            AND payment_status IN ('verified', 'refunded') AND active_attempt = 0
        )
        AND EXISTS (
          SELECT 1 FROM payment_records
          WHERE razorpay_payment_id = ? AND razorpay_order_id = ?
            AND uid = ? AND plan_id = ? AND amount_paise = ?
            AND currency = ? AND status IN ('captured', 'refunded')
        )
    `).bind(
      payment.id,
      order.uid,
      order.plan_id,
      payment.id,
      order.amount_paise,
      order.id,
      order.idempotency_key,
      order.uid,
      order.plan_id,
      order.amount_paise,
      order.currency,
      order.razorpay_order_id,
      payment.id,
      order.razorpay_order_id,
      order.uid,
      order.plan_id,
      order.amount_paise,
      order.currency,
    ),
    database.prepare(`
      UPDATE payment_records
      SET status = 'refunded'
      WHERE razorpay_payment_id = ? AND razorpay_order_id = ?
        AND uid = ? AND plan_id = ? AND amount_paise = ?
        AND currency = ? AND status IN ('captured', 'refunded')
        AND (SELECT COALESCE(SUM(amount_paise), 0) FROM payment_refunds
          WHERE razorpay_payment_id = ?) = ?
        AND EXISTS (
          SELECT 1 FROM payment_orders
          WHERE id = ? AND idempotency_key = ? AND uid = ? AND plan_id = ?
            AND amount_paise = ? AND currency = ? AND razorpay_order_id = ?
            AND payment_status IN ('verified', 'refunded') AND active_attempt = 0
        )
        AND EXISTS (
          SELECT 1 FROM customer_entitlements
          WHERE source = 'razorpay' AND source_reference = ?
            AND uid = ? AND plan_id = ? AND status = 'revoked'
        )
    `).bind(
      payment.id,
      order.razorpay_order_id,
      order.uid,
      order.plan_id,
      order.amount_paise,
      order.currency,
      payment.id,
      order.amount_paise,
      order.id,
      order.idempotency_key,
      order.uid,
      order.plan_id,
      order.amount_paise,
      order.currency,
      order.razorpay_order_id,
      payment.id,
      order.uid,
      order.plan_id,
    ),
    database.prepare(`
      UPDATE payment_orders
      SET payment_status = 'refunded', active_attempt = 0, updated_at = datetime('now')
      WHERE id = ? AND idempotency_key = ? AND uid = ? AND plan_id = ?
        AND amount_paise = ? AND currency = ? AND razorpay_order_id = ?
        AND payment_status IN ('verified', 'refunded') AND active_attempt = 0
        AND (SELECT COALESCE(SUM(amount_paise), 0) FROM payment_refunds
          WHERE razorpay_payment_id = ?) = ?
        AND EXISTS (
          SELECT 1 FROM payment_records
          WHERE razorpay_payment_id = ? AND razorpay_order_id = ?
            AND uid = ? AND plan_id = ? AND amount_paise = ?
            AND currency = ? AND status = 'refunded'
        )
        AND EXISTS (
          SELECT 1 FROM customer_entitlements
          WHERE source = 'razorpay' AND source_reference = ?
            AND uid = ? AND plan_id = ? AND status = 'revoked'
        )
    `).bind(
      order.id,
      order.idempotency_key,
      order.uid,
      order.plan_id,
      order.amount_paise,
      order.currency,
      order.razorpay_order_id,
      payment.id,
      order.amount_paise,
      payment.id,
      order.razorpay_order_id,
      order.uid,
      order.plan_id,
      order.amount_paise,
      order.currency,
      payment.id,
      order.uid,
      order.plan_id,
    ),
    ...addProcessedRefundWebhookEventStatement(
      database,
      webhookEvent,
      order,
      payment.id,
      processedRefunds[0],
      providerAmountRefunded,
    ),
  );
  await runPaymentBatch(database, statements);

  for (const refund of processedRefunds) {
    const savedRefund = await getProcessedRefund(database, refund.id);
    if (!savedRefund
      || savedRefund.razorpay_payment_id !== payment.id
      || savedRefund.razorpay_order_id !== order.razorpay_order_id
      || savedRefund.uid !== order.uid
      || savedRefund.plan_id !== order.plan_id
      || savedRefund.amount_paise !== refund.amount
      || savedRefund.currency !== order.currency) {
      return false;
    }
  }

  const [processedTotal, savedRecord, savedEntitlement, savedOrder, savedWebhookEvent] =
    await Promise.all([
      getProcessedRefundTotal(database, payment.id),
      getPaymentRecord(database, payment.id),
      getEntitlementByPayment(database, payment.id),
      getPaymentOrderById(database, order.id),
      webhookEvent ? getWebhookEvent(database, webhookEvent.id) : Promise.resolve(null),
    ]);
  if (processedTotal < providerAmountRefunded
    || processedTotal > order.amount_paise
    || (requireExactProviderTotal && processedTotal !== providerAmountRefunded)) {
    return false;
  }

  const isFullyRefunded = processedTotal === order.amount_paise;
  const entitlementMatches = Boolean(savedEntitlement
    && savedEntitlement.uid === order.uid
    && savedEntitlement.plan_id === order.plan_id
    && savedEntitlement.status === (isFullyRefunded ? "revoked" : "active")
    && savedEntitlement.source === "razorpay"
    && savedEntitlement.source_reference === payment.id);
  const webhookEventMatches = !webhookEvent
    || (savedWebhookEvent?.event_id === webhookEvent.id
      && savedWebhookEvent.event_type === webhookEvent.type);
  return Boolean(savedRecord
    && savedRecord.status === (isFullyRefunded ? "refunded" : "captured")
    && savedRecord.razorpay_order_id === order.razorpay_order_id
    && savedRecord.uid === order.uid
    && savedRecord.plan_id === order.plan_id
    && savedRecord.amount_paise === order.amount_paise
    && savedRecord.currency === order.currency
    && entitlementMatches
    && savedOrder
    && savedOrder.idempotency_key === order.idempotency_key
    && savedOrder.uid === order.uid
    && savedOrder.plan_id === order.plan_id
    && savedOrder.amount_paise === order.amount_paise
    && savedOrder.currency === order.currency
    && savedOrder.razorpay_order_id === order.razorpay_order_id
    && savedOrder.payment_status === (isFullyRefunded ? "refunded" : "verified")
    && savedOrder.active_attempt === 0
    && webhookEventMatches);
}

async function updatePaymentAttemptState(
  database: EntitlementDatabase,
  order: PaymentOrderRow,
  nextStatus: "created" | "payment_pending" | "failed" | "uncertain",
  webhookEvent?: { id: string; type: string },
): Promise<void> {
  const statements = [
    ...addWebhookEventStatement(database, webhookEvent?.id, webhookEvent?.type),
    database.prepare(`
      UPDATE payment_orders
      SET payment_status = ?, updated_at = datetime('now')
      WHERE id = ? AND idempotency_key = ? AND uid = ? AND plan_id = ?
        AND amount_paise = ? AND currency = ? AND razorpay_order_id IS ?
        AND active_attempt = 1
        AND payment_status NOT IN ('verified', 'refunded', 'expired')
    `).bind(
      nextStatus,
      order.id,
      order.idempotency_key,
      order.uid,
      order.plan_id,
      order.amount_paise,
      order.currency,
      order.razorpay_order_id,
    ),
  ];
  await runPaymentBatch(database, statements);
}

async function resolvePaymentOrderWithOperator(
  database: EntitlementDatabase,
  order: PaymentOrderRow,
  input: PaymentOrderResolutionInput,
  operator: FirebaseAdminIdentity,
  idGenerator: () => string,
): Promise<boolean> {
  if (!order.razorpay_order_id
    || !["owner", "admin"].includes(operator.role)) {
    return false;
  }

  const resolutionId = idGenerator();
  await runPaymentBatch(database, [
    database.prepare(`
      INSERT INTO payment_order_resolutions (
        id, payment_order_id, idempotency_key, razorpay_order_id, uid, plan_id,
        amount_paise, currency, provider_terminal_state,
        provider_evidence_reference, operator_uid, operator_role
      )
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE EXISTS (
        SELECT 1 FROM payment_orders
        WHERE id = ? AND idempotency_key = ? AND razorpay_order_id = ?
          AND uid = ? AND plan_id = ? AND amount_paise = ? AND currency = ?
          AND active_attempt = 1
          AND payment_status IN ('created', 'payment_pending', 'failed', 'uncertain')
      )
      AND NOT EXISTS (
        SELECT 1 FROM payment_records WHERE razorpay_order_id = ?
      )
      ON CONFLICT(payment_order_id) DO NOTHING
    `).bind(
      resolutionId,
      order.id,
      order.idempotency_key,
      order.razorpay_order_id,
      order.uid,
      order.plan_id,
      order.amount_paise,
      order.currency,
      input.providerTerminalState,
      input.providerEvidenceReference,
      operator.uid,
      operator.role,
      order.id,
      order.idempotency_key,
      order.razorpay_order_id,
      order.uid,
      order.plan_id,
      order.amount_paise,
      order.currency,
      order.razorpay_order_id,
    ),
    database.prepare(`
      UPDATE payment_orders
      SET status = 'expired', payment_status = 'expired',
        active_attempt = 0, updated_at = datetime('now')
      WHERE id = ? AND idempotency_key = ? AND razorpay_order_id = ?
        AND uid = ? AND plan_id = ? AND amount_paise = ? AND currency = ?
        AND active_attempt = 1
        AND payment_status IN ('created', 'payment_pending', 'failed', 'uncertain')
        AND NOT EXISTS (
          SELECT 1 FROM payment_records WHERE razorpay_order_id = ?
        )
        AND EXISTS (
          SELECT 1 FROM payment_order_resolutions
          WHERE id = ? AND payment_order_id = ? AND idempotency_key = ?
            AND razorpay_order_id = ? AND uid = ? AND plan_id = ?
            AND amount_paise = ? AND currency = ?
            AND provider_terminal_state = ? AND provider_evidence_reference = ?
            AND operator_uid = ? AND operator_role = ?
        )
    `).bind(
      order.id,
      order.idempotency_key,
      order.razorpay_order_id,
      order.uid,
      order.plan_id,
      order.amount_paise,
      order.currency,
      order.razorpay_order_id,
      resolutionId,
      order.id,
      order.idempotency_key,
      order.razorpay_order_id,
      order.uid,
      order.plan_id,
      order.amount_paise,
      order.currency,
      input.providerTerminalState,
      input.providerEvidenceReference,
      operator.uid,
      operator.role,
    ),
  ]);

  const [resolvedOrder, resolution] = await Promise.all([
    getPaymentOrderById(database, order.id),
    getPaymentOrderResolutionByOrder(database, order.id),
  ]);
  return Boolean(resolvedOrder
    && resolvedOrder.idempotency_key === order.idempotency_key
    && resolvedOrder.razorpay_order_id === order.razorpay_order_id
    && resolvedOrder.uid === order.uid
    && resolvedOrder.plan_id === order.plan_id
    && resolvedOrder.amount_paise === order.amount_paise
    && resolvedOrder.currency === order.currency
    && resolvedOrder.status === "expired"
    && resolvedOrder.payment_status === "expired"
    && resolvedOrder.active_attempt === 0
    && resolution
    && resolution.id === resolutionId
    && resolution.payment_order_id === order.id
    && resolution.idempotency_key === order.idempotency_key
    && resolution.razorpay_order_id === order.razorpay_order_id
    && resolution.uid === order.uid
    && resolution.plan_id === order.plan_id
    && resolution.amount_paise === order.amount_paise
    && resolution.currency === order.currency
    && resolution.provider_terminal_state === input.providerTerminalState
    && resolution.provider_evidence_reference === input.providerEvidenceReference
    && resolution.operator_uid === operator.uid
    && resolution.operator_role === operator.role);
}

function paymentOrderResponse(
  orderId: string,
  amount: number,
  currency: string,
  keyId: string,
): Response {
  return jsonResponse({ orderId, amount, currency, keyId });
}

function responseForExistingPaymentOrder(
  order: PaymentOrderRow,
  customer: FirebaseCustomerIdentity,
  plan: (typeof customerPlans)[number],
  keyId: string,
  expectedCouponCode: string | null = order.coupon_code,
): Response {
  if (!paymentOrderMatchesRequest(order, customer, plan, expectedCouponCode)) {
    return jsonResponse({ error: "Idempotency key conflicts with an existing order." }, 409);
  }
  if (order.active_attempt !== 1) {
    return jsonResponse({ error: "This payment attempt is no longer active." }, 409);
  }
  if (order.status === "creating" || order.status === "reconciling") {
    return jsonResponse({ error: "An order with this idempotency key is already being processed." }, 409);
  }
  if (order.payment_status === "payment_pending" || order.payment_status === "uncertain") {
    return jsonResponse({ error: "The previous payment attempt is still being reconciled." }, 409);
  }
  if (!["created", "failed"].includes(order.payment_status)
    || !["created", "unresolved"].includes(order.status)
    || !order.razorpay_order_id) {
    return jsonResponse({ error: "The previous order attempt with this key did not complete." }, 409);
  }
  return paymentOrderResponse(
    order.razorpay_order_id,
    order.amount_paise,
    order.currency,
    keyId,
  );
}

async function createRazorpayOrder(
  fetchImpl: typeof fetch,
  keyId: string,
  keySecret: string,
  receipt: string,
  amount: number,
  currency: string,
): Promise<RazorpayOrderCreation> {
  const result = await fetchRazorpayApiJson(
    fetchImpl,
    razorpayOrdersUrl,
    keyId,
    keySecret,
    {
      method: "POST",
      body: JSON.stringify({ amount, currency, receipt }),
    },
  );
  if (result.kind !== "ok") {
    return { kind: "unavailable" };
  }
  const payload = result.value;
  if (!isRecord(payload)
    || typeof payload.id !== "string"
    || !payload.id.startsWith("order_")
    || payload.id.length > 128
    || payload.receipt !== receipt
    || payload.amount !== amount
    || payload.currency !== currency
    || payload.status !== "created") {
    return { kind: "unavailable" };
  }
  return {
    kind: "created",
    order: {
      id: payload.id,
      receipt,
      amount,
      currency,
      status: payload.status,
    },
  };
}

async function persistRazorpayOrderAndRespond(
  database: EntitlementDatabase,
  reservation: PaymentOrderBinding,
  customer: FirebaseCustomerIdentity,
  plan: (typeof customerPlans)[number],
  keyId: string,
  expectedStatus: "creating" | "reconciling",
  providerOrder: RazorpayOrderSummary,
): Promise<Response> {
  if (reservation.uid !== customer.uid
    || reservation.plan_id !== plan.id
    || reservation.amount_paise <= 0
    || reservation.currency !== plan.currency
    || reservation.plan_duration_months !== plan.durationMonths
    || providerOrder.receipt !== reservation.id
    || providerOrder.amount !== reservation.amount_paise
    || providerOrder.currency !== reservation.currency) {
    console.error("Payment order no longer matches its original reservation.");
    return jsonResponse({ error: "Payment order status is temporarily unavailable." }, 503);
  }

  const isCheckoutReady = providerOrder.status === "created";
  const paymentStatus = isCheckoutReady ? "created" : "uncertain";
  let persisted = false;
  try {
    persisted = await persistPaymentOrder(
      database,
      reservation,
      expectedStatus,
      providerOrder.id,
      isCheckoutReady ? "created" : "unresolved",
      paymentStatus,
    );
  } catch {
    console.error("Could not store created payment order.");
  }

  if (!persisted) {
    let existingOrder: PaymentOrderRow | null = null;
    try {
      existingOrder = await getPaymentOrderById(
        database,
        reservation.id,
      );
    } catch {
      // The response remains fail-closed when persistence cannot be confirmed.
    }
    if (existingOrder
      && existingOrder.id === reservation.id
      && existingOrder.uid === reservation.uid
      && existingOrder.plan_id === reservation.plan_id
      && existingOrder.amount_paise === reservation.amount_paise
      && existingOrder.currency === reservation.currency
      && existingOrder.active_attempt === 1
      && existingOrder.status === "created"
      && existingOrder.razorpay_order_id === providerOrder.id) {
      return paymentOrderResponse(
        providerOrder.id,
        reservation.amount_paise,
        reservation.currency,
        keyId,
      );
    }
    console.error("Could not confirm payment order persistence.");
    return jsonResponse({ error: "Payment order status is temporarily unavailable." }, 503);
  }

  if (!isCheckoutReady) {
    return jsonResponse({ error: "The payment order requires reconciliation." }, 409);
  }
  return paymentOrderResponse(
    providerOrder.id,
    reservation.amount_paise,
    reservation.currency,
    keyId,
  );
}

async function reconcileUnpersistedPaymentOrder(
  database: EntitlementDatabase,
  order: PaymentOrderRow,
  keyId: string,
  keySecret: string,
  fetchImpl: typeof fetch,
): Promise<PaymentOrderRow | null> {
  if (order.razorpay_order_id) {
    return order;
  }
  if (!["creating", "failed", "uncertain", "reconciling"].includes(order.status)) {
    return order;
  }

  let claimed: boolean;
  try {
    claimed = await claimStalePaymentOrder(database, order);
  } catch {
    console.error("Could not claim stale payment order for reconciliation.");
    return null;
  }
  if (!claimed) {
    try {
      return await getPaymentOrderById(database, order.id);
    } catch {
      console.error("Could not re-read payment order after reconciliation claim.");
      return null;
    }
  }

  const reconciledOrder = await findRazorpayOrderByReceipt(
    fetchImpl,
    keyId,
    keySecret,
    order.id,
    order.amount_paise,
    order.currency,
  );
  if (reconciledOrder.kind === "unavailable") {
    try {
      await updatePaymentOrderStatus(database, order, "reconciling", "uncertain");
      await updatePaymentAttemptState(database, order, "uncertain");
    } catch {
      console.error("Could not record uncertain payment order state.");
    }
    return null;
  }

  let providerOrder: RazorpayOrderSummary | null = null;
  if (reconciledOrder.kind === "found") {
    providerOrder = reconciledOrder.order;
  } else {
    const retriedOrder = await createRazorpayOrder(
      fetchImpl,
      keyId,
      keySecret,
      order.id,
      order.amount_paise,
      order.currency,
    );
    if (retriedOrder.kind === "unavailable") {
      try {
        await updatePaymentOrderStatus(database, order, "reconciling", "uncertain");
        await updatePaymentAttemptState(database, order, "uncertain");
      } catch {
        console.error("Could not record uncertain payment order state.");
      }
      return null;
    }
    providerOrder = retriedOrder.order;
  }

  const isCheckoutReady = providerOrder.status === "created";
  try {
    const persisted = await persistPaymentOrder(
      database,
      order,
      "reconciling",
      providerOrder.id,
      isCheckoutReady ? "created" : "unresolved",
      isCheckoutReady ? "created" : "uncertain",
    );
    if (!persisted) {
      console.error("Could not persist reconciled payment order.");
      return null;
    }
    return await getPaymentOrderById(database, order.id);
  } catch {
    console.error("Could not persist reconciled payment order.");
    return null;
  }
}

function canUseTestKeyPaymentTimestamp(env: WorkerEnvironment, keyId: string): boolean {
  return keyId.startsWith("rzp_test_")
    && (typeof env.RAZORPAY_WEBHOOK_SECRET !== "string" || env.RAZORPAY_WEBHOOK_SECRET.length === 0);
}

function withTestCaptureTimestamp(
  payment: RazorpayPaymentSummary,
  allowFallback: boolean,
): RazorpayPaymentSummary {
  if (!allowFallback
    || payment.providerCaptureTimeMs !== undefined
    || payment.providerCreatedAtMs === undefined) {
    return payment;
  }
  return {
    ...payment,
    providerCaptureTimeMs: payment.providerCreatedAtMs,
  };
}

async function reconcilePaymentOrder(
  database: EntitlementDatabase,
  order: PaymentOrderRow,
  keyId: string,
  keySecret: string,
  fetchImpl: typeof fetch,
  idGenerator: () => string,
  checkProviderPaymentStatus = true,
  nowMs = Date.now(),
  allowTestCaptureFallback = false,
): Promise<PaymentOrderRow | null> {
  let currentOrder = await reconcileUnpersistedPaymentOrder(
    database,
    order,
    keyId,
    keySecret,
    fetchImpl,
  );
  if (!currentOrder || currentOrder.active_attempt !== 1) {
    return currentOrder;
  }
  if (!currentOrder.razorpay_order_id) {
    return currentOrder;
  }
  if (!checkProviderPaymentStatus) {
    return currentOrder;
  }

  const binding: PaymentOrderBinding = currentOrder;
  const providerOrder = await fetchRazorpayOrder(
    fetchImpl,
    keyId,
    keySecret,
    binding,
    currentOrder.razorpay_order_id,
  );
  if (!providerOrder) {
    try {
      await updatePaymentAttemptState(database, currentOrder, "uncertain");
    } catch {
      console.error("Could not record uncertain provider order state.");
    }
    return { ...currentOrder, payment_status: "uncertain" };
  }

  const payments = await fetchRazorpayOrderPayments(
    fetchImpl,
    keyId,
    keySecret,
    providerOrder.id,
    currentOrder.amount_paise,
    currentOrder.currency,
    nowMs,
  );
  if (!payments) {
    try {
      await updatePaymentAttemptState(database, currentOrder, "uncertain");
    } catch {
      console.error("Could not record uncertain provider payment state.");
    }
    return { ...currentOrder, payment_status: "uncertain" };
  }

  const refunded = payments.filter((payment) => payment.status === "refunded");
  const captured = payments.filter(
    (payment) => payment.status === "captured" && payment.captured,
  );
  if (refunded.length === 1 && captured.length === 0) {
    const refundedPayment = await fetchRazorpayPayment(
      fetchImpl,
      keyId,
      keySecret,
      refunded[0].id,
      nowMs,
    );
    const refunds = refundedPayment
      ? await fetchRazorpayPaymentRefunds(fetchImpl, keyId, keySecret, refundedPayment.id)
      : null;
    const committed = refundedPayment && refunds
      ? await commitProcessedRefunds(
        database,
        currentOrder,
        refundedPayment,
        refunds,
        undefined,
        true,
      )
      : false;
    return committed
      ? { ...currentOrder, payment_status: "refunded", active_attempt: 0 }
      : { ...currentOrder, payment_status: "uncertain" };
  }

  if (captured.length === 1
    && refunded.length === 0
    && providerOrder.status === "paid"
    && providerOrder.amount_paid === currentOrder.amount_paise) {
    const committed = await commitCapturedPayment(
      database,
      currentOrder,
      withTestCaptureTimestamp(captured[0], allowTestCaptureFallback),
      idGenerator,
    );
    return committed
      ? { ...currentOrder, payment_status: "verified", active_attempt: 0 }
      : { ...currentOrder, payment_status: "uncertain" };
  }

  let nextStatus: "created" | "payment_pending" | "failed" | "uncertain";
  if (captured.length > 0
    || refunded.length > 0
    || providerOrder.status === "paid"
    || providerOrder.amount_paid !== 0) {
    nextStatus = "uncertain";
  } else if (payments.some((payment) => payment.status === "authorized")) {
    nextStatus = "payment_pending";
  } else if (payments.length > 0 && payments.every((payment) => payment.status === "failed")) {
    nextStatus = "failed";
  } else if (providerOrder.status === "created" && payments.length === 0) {
    nextStatus = "created";
  } else {
    nextStatus = "uncertain";
  }

  try {
    await updatePaymentAttemptState(database, currentOrder, nextStatus);
  } catch {
    console.error("Could not save provider payment status.");
    return null;
  }
  currentOrder = { ...currentOrder, payment_status: nextStatus };
  return currentOrder;
}

export function createWorker(
  authenticateCustomer: CustomerAuthenticator = authenticateFirebaseCustomerRequest,
  dependencies: WorkerDependencies = {},
) {
  const fetchImpl = dependencies.fetchImpl ?? fetch;
  const idGenerator = dependencies.idGenerator ?? (() => crypto.randomUUID());
  const now = dependencies.now ?? Date.now;
  const authenticateAdmin = dependencies.authenticateAdmin ?? authenticateFirebaseAdminRequest;
  const authenticateCustomerUnverified = dependencies.authenticateCustomerUnverified
    ?? authenticateFirebaseCustomerRequestAllowUnverified;

  const worker = {
    async fetch(request: Request, env: WorkerEnvironment): Promise<Response> {
      const { pathname } = new URL(request.url);
      const plannerItemMatch = adminPlannerItemPath.exec(pathname);
      const supportMessageItemMatch = adminSupportMessageItemPath.exec(pathname);
      const supportConversationMatch = adminSupportConversationPath.exec(pathname);
      const customerNotificationResendMatch = adminCustomerNotificationResendPath.exec(pathname);
      if (pathname === customerMarketingEmailUnsubscribePath) {
        if (request.method !== "GET") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }
        if (!env.DB) {
          return jsonResponse({ error: "Marketing email preferences are temporarily unavailable." }, 503);
        }
        const token = new URL(request.url).searchParams.get("token") ?? "";
        if (!/^[A-Za-z0-9_-]{20,128}$/.test(token)) {
          return new Response(
            "<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><title>JUDO email preferences</title><p>This unsubscribe link is invalid or has expired.</p></html>",
            { status: 400, headers: { "cache-control": "no-store", "content-type": "text/html; charset=utf-8" } },
          );
        }
        try {
          await unsubscribeCustomerMarketingEmail(env.DB, token, now());
          return new Response(
            "<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"><title>JUDO email preferences</title><main><h1>You’re unsubscribed</h1><p>Marketing emails from JUDO have been turned off for this address. You may still receive essential account and transaction messages.</p></main></html>",
            { headers: { "cache-control": "no-store", "content-type": "text/html; charset=utf-8" } },
          );
        } catch {
          console.error("Customer marketing email unsubscribe could not be saved.");
          return jsonResponse({ error: "Marketing email preferences are temporarily unavailable." }, 503);
        }
      }

      if (pathname === customerMarketingEmailPreferencesPath) {
        if (request.method !== "GET" && request.method !== "POST") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }
        if (!env.DB) {
          return jsonResponse({ error: "Marketing email preferences are temporarily unavailable." }, 503);
        }
        let customer: FirebaseCustomerIdentity;
        try {
          customer = await authenticateCustomerUnverified(request);
        } catch (error) {
          if (error instanceof FirebaseCustomerTokenError) {
            return jsonResponse({ error: "Firebase customer authentication failed." }, 401);
          }
          if (error instanceof FirebaseSigningKeyUnavailableError) {
            return jsonResponse({ error: "Customer authentication is temporarily unavailable." }, 503);
          }
          throw error;
        }
        let optedIn: boolean | undefined;
        if (request.method === "POST") {
          let body: unknown;
          try {
            body = await request.json();
          } catch {
            return jsonResponse({ error: "Marketing email preference is invalid." }, 400);
          }
          if (typeof body !== "object" || body === null || Array.isArray(body)
            || typeof (body as { optedIn?: unknown }).optedIn !== "boolean") {
            return jsonResponse({ error: "Marketing email preference is invalid." }, 400);
          }
          optedIn = (body as { optedIn: boolean }).optedIn;
        }
        try {
          const preference = optedIn === undefined
            ? await readCustomerMarketingEmailPreference(
              env.DB,
              customer,
              now(),
              idGenerator(),
            )
            : await updateCustomerMarketingEmailPreference(
              env.DB,
              customer,
              optedIn,
              now(),
              idGenerator(),
            );
          return jsonResponse(preference);
        } catch {
          console.error("Customer marketing email preference could not be saved.");
          return jsonResponse({ error: "Marketing email preferences are temporarily unavailable." }, 503);
        }
      }

      const marketingCampaignMatch = adminMarketingEmailCampaignItemPath.exec(pathname);
      if (pathname === adminMarketingEmailCampaignsPath
        || pathname === adminMarketingEmailCampaignAudiencePath
        || marketingCampaignMatch) {
        let operator: FirebaseAdminIdentity;
        try {
          operator = await authenticateAdmin(request);
        } catch (error) {
          if (error instanceof FirebaseAdminAuthenticationError) {
            return jsonResponse({ error: "Firebase admin authentication failed." }, 401);
          }
          if (error instanceof FirebaseAdminForbiddenError) {
            return jsonResponse({ error: "Administrator access is required." }, 403);
          }
          if (error instanceof FirebaseSigningKeyUnavailableError) {
            return jsonResponse({ error: "Admin authentication is temporarily unavailable." }, 503);
          }
          throw error;
        }
        if (operator.role !== "owner" && operator.role !== "admin") {
          return jsonResponse({ error: "Only owners and administrators can manage marketing campaigns." }, 403);
        }
        if (!env.DB) {
          return jsonResponse({ error: "Marketing campaign storage is unavailable." }, 503);
        }

        if (pathname === adminMarketingEmailCampaignAudiencePath) {
          if (request.method !== "GET") return jsonResponse({ error: "Method not allowed." }, 405);
          const url = new URL(request.url);
          const audience = url.searchParams.get("audience") ?? "";
          const planId = url.searchParams.get("planId") || null;
          if (!new Set([
            "all_customers",
            "new_customers",
            "active_customers",
            "inactive_customers",
            "trial_users",
            "active_subscribers",
            "expired_subscribers",
            "subscription_plan",
          ]).has(audience)
            || (audience === "subscription_plan" && !planId)
            || (audience !== "subscription_plan" && planId)) {
            return jsonResponse({ error: "Select a valid customer audience and subscription plan." }, 400);
          }
          try {
            const recipientUids = await resolveCustomerNotificationRecipients(
              env.DB,
              request,
              audience,
              planId,
              now(),
              fetchImpl,
            );
            const eligibleEmailCount = await countEligibleMarketingEmailRecipients(env.DB, recipientUids);
            return jsonResponse({
              recipientCount: recipientUids.length,
              eligibleEmailCount,
            });
          } catch (error) {
            const message = error instanceof Error ? error.message : "Customer records are temporarily unavailable.";
            if (message === "Select an available subscription plan.") {
              return jsonResponse({ error: message }, 400);
            }
            console.error("Could not estimate the marketing campaign audience.", message);
            return jsonResponse({ error: message }, 503);
          }
        }

        if (pathname === adminMarketingEmailCampaignsPath) {
          if (request.method === "GET") {
            try {
              const campaigns = await readMarketingEmailCampaignHistory(env.DB);
              return jsonResponse({
                campaigns,
                gatewayConfigured: Boolean(
                  env.EMAIL_GATEWAY_URL
                  && env.EMAIL_GATEWAY_SECRET
                  && isTrustedEmailGatewayUrl(env.EMAIL_GATEWAY_URL),
                ),
              });
            } catch {
              console.error("Marketing email campaign history could not be loaded.");
              return jsonResponse({ error: "Marketing campaign history is temporarily unavailable." }, 503);
            }
          }
          if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);
          const idempotencyKey = request.headers.get("idempotency-key") ?? "";
          if (!idempotencyKeyPattern.test(idempotencyKey)) {
            return jsonResponse({ error: "A valid campaign request key is required." }, 400);
          }
          let body: unknown;
          try {
            body = await request.json();
          } catch {
            return jsonResponse({ error: "Campaign details are invalid." }, 400);
          }
          const input = parseMarketingEmailCampaignInput(body, idempotencyKey, now());
          if (!input) {
            return jsonResponse({ error: "Enter valid campaign details, channel, audience, sender, and schedule." }, 400);
          }
          try {
            const recipientUids = await resolveCustomerNotificationRecipients(
              env.DB,
              request,
              input.audience,
              input.planId,
              now(),
              fetchImpl,
            );
            const eligibleEmailCount = await countCampaignEligibleEmails(env.DB, recipientUids);
            const result = await createMarketingEmailCampaign(
              env.DB,
              input,
              recipientUids,
              eligibleEmailCount,
              operator.uid,
              now(),
              idGenerator(),
            );
            return jsonResponse({
              campaign: result.campaign,
              duplicate: result.duplicate,
              recipientCount: result.recipientCount,
              eligibleEmailCount,
              gatewayConfigured: Boolean(
                env.EMAIL_GATEWAY_URL
                && env.EMAIL_GATEWAY_SECRET
                && isTrustedEmailGatewayUrl(env.EMAIL_GATEWAY_URL),
              ),
            }, result.duplicate ? 200 : 201);
          } catch (error) {
            if (error instanceof MarketingEmailCampaignConflictError) {
              return jsonResponse({ error: error.message }, 409);
            }
            if (error instanceof MarketingEmailCampaignEmptyAudienceError) {
              return jsonResponse({ error: error.message }, 400);
            }
            if (error instanceof Error && error.message === "Select an available subscription plan.") {
              return jsonResponse({ error: error.message }, 400);
            }
            console.error(
              "Marketing email campaign could not be created.",
              error instanceof Error ? error.message : "Unknown campaign error.",
            );
            return jsonResponse({ error: "Marketing campaign could not be processed." }, 503);
          }
        }

        if (!marketingCampaignMatch) return jsonResponse({ error: "Not found." }, 404);
        const [, campaignId, action] = marketingCampaignMatch;
        if (!action) return jsonResponse({ error: "Method not allowed." }, 405);
        if (action === "runs") {
          if (request.method !== "GET") return jsonResponse({ error: "Method not allowed." }, 405);
          try {
            return jsonResponse({ runs: await readMarketingEmailCampaignRuns(env.DB, campaignId) });
          } catch {
            console.error("Marketing campaign delivery report could not be loaded.");
            return jsonResponse({ error: "Marketing campaign delivery report is temporarily unavailable." }, 503);
          }
        }
        if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);
        if (action === "pause" || action === "resume") {
          try {
            const campaign = await setMarketingEmailCampaignState(env.DB, campaignId, action, now());
            return jsonResponse({ campaign });
          } catch (error) {
            if (error instanceof MarketingEmailCampaignNotFoundError) {
              return jsonResponse({ error: error.message }, 404);
            }
            if (error instanceof MarketingEmailCampaignStateError) {
              return jsonResponse({ error: error.message }, 400);
            }
            console.error("Marketing campaign state could not be changed.");
            return jsonResponse({ error: "Marketing campaign state could not be changed." }, 503);
          }
        }
        const resendIdempotencyKey = request.headers.get("idempotency-key") ?? "";
        if (!idempotencyKeyPattern.test(resendIdempotencyKey)) {
          return jsonResponse({ error: "A valid resend request key is required." }, 400);
        }
        let resendBody: unknown;
        try {
          resendBody = await request.json();
        } catch {
          return jsonResponse({ error: "Resend scope is invalid." }, 400);
        }
        if (typeof resendBody !== "object" || resendBody === null
          || !["everyone", "failed_only"].includes(String((resendBody as { scope?: unknown }).scope))) {
          return jsonResponse({ error: "Choose whether to resend to everyone or failed email recipients." }, 400);
        }
        try {
          const result = await createMarketingEmailCampaignResend(
            env.DB,
            campaignId,
            (resendBody as { scope: "everyone" | "failed_only" }).scope,
            resendIdempotencyKey,
            now(),
            idGenerator,
          );
          return jsonResponse(result, result.duplicate ? 200 : 201);
        } catch (error) {
          if (error instanceof MarketingEmailCampaignConflictError) {
            return jsonResponse({ error: error.message }, 409);
          }
          if (error instanceof MarketingEmailCampaignNotFoundError) {
            return jsonResponse({ error: error.message }, 404);
          }
          if (error instanceof MarketingEmailCampaignEmptyAudienceError
            || error instanceof MarketingEmailCampaignStateError) {
            return jsonResponse({ error: error.message }, 400);
          }
          console.error("Marketing campaign email resend could not be created.");
          return jsonResponse({ error: "Marketing campaign resend could not be created." }, 503);
        }
      }

      if (pathname === adminCustomerNotificationsPath
        || pathname === adminCustomerNotificationAudiencePath
        || customerNotificationResendMatch) {
        let operator: FirebaseAdminIdentity;
        try {
          operator = await authenticateAdmin(request);
        } catch (error) {
          if (error instanceof FirebaseAdminAuthenticationError) {
            return jsonResponse({ error: "Firebase admin authentication failed." }, 401);
          }
          if (error instanceof FirebaseAdminForbiddenError) {
            return jsonResponse({ error: "Administrator access is required." }, 403);
          }
          if (error instanceof FirebaseSigningKeyUnavailableError) {
            return jsonResponse({ error: "Admin authentication is temporarily unavailable." }, 503);
          }
          throw error;
        }
        if (operator.role !== "owner" && operator.role !== "admin") {
          return jsonResponse({ error: "Only owners and administrators can send customer notifications." }, 403);
        }
        if (!env.DB) {
          return jsonResponse({ error: "Customer notification storage is unavailable." }, 503);
        }

        if (pathname === adminCustomerNotificationAudiencePath) {
          if (request.method !== "GET") {
            return jsonResponse({ error: "Method not allowed." }, 405);
          }
          const url = new URL(request.url);
          const audience = url.searchParams.get("audience") ?? "";
          const planId = url.searchParams.get("planId") || null;
          const supportedAudiences = new Set([
            "all_customers",
            "new_customers",
            "active_customers",
            "inactive_customers",
            "trial_users",
            "active_subscribers",
            "expired_subscribers",
            "subscription_plan",
          ]);
          if (!supportedAudiences.has(audience)
            || (audience === "subscription_plan" && !planId)
            || (audience !== "subscription_plan" && planId)) {
            return jsonResponse({ error: "Select a valid customer audience and subscription plan." }, 400);
          }
          try {
            const recipientUids = await resolveCustomerNotificationRecipients(
              env.DB,
              request,
              audience,
              planId,
              now(),
              fetchImpl,
            );
            return jsonResponse({ recipientCount: recipientUids.length });
          } catch (error) {
            const message = error instanceof Error ? error.message : "Customer records are temporarily unavailable.";
            const invalidSelection = message === "Select an available subscription plan.";
            if (invalidSelection) {
              return jsonResponse({ error: message }, 400);
            }
            console.error("Could not estimate the customer notification audience.", message);
            return jsonResponse({ error: message }, 503);
          }
        }

        if (customerNotificationResendMatch) {
          if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);
          const idempotencyKey = request.headers.get("idempotency-key") ?? "";
          if (!idempotencyKeyPattern.test(idempotencyKey)) {
            return jsonResponse({ error: "A valid notification resend request key is required." }, 400);
          }
          let body: unknown;
          try {
            body = await request.json();
          } catch {
            return jsonResponse({ error: "Notification resend scope is invalid." }, 400);
          }
          if (typeof body !== "object" || body === null
            || !["everyone", "failed_only"].includes(String((body as { scope?: unknown }).scope))) {
            return jsonResponse({ error: "Choose whether to resend to everyone or failed in-app recipients." }, 400);
          }
          try {
            const result = await resendCustomerNotificationJob(
              env.DB,
              customerNotificationResendMatch[1],
              (body as { scope: "everyone" | "failed_only" }).scope,
              idempotencyKey,
              operator.uid,
              now(),
              idGenerator(),
            );
            return jsonResponse({
              job: result.job,
              duplicate: result.duplicate,
              delivery: "delivery" in result ? result.delivery : null,
            }, result.duplicate ? 200 : 201);
          } catch (error) {
            if (error instanceof CustomerNotificationEmptyAudienceError
              || error instanceof CustomerNotificationStateError) {
              return jsonResponse({ error: error.message }, error instanceof CustomerNotificationStateError
                && error.message === "The notification could not be found." ? 404 : 400);
            }
            if (error instanceof CustomerNotificationConflictError) {
              return jsonResponse({ error: error.message }, 409);
            }
            console.error("Customer notification resend could not be processed.");
            return jsonResponse({ error: "Customer notification resend could not be processed." }, 503);
          }
        }

        if (request.method === "GET") {
          try {
            const [options, history] = await Promise.all([
              readCustomerNotificationOptions(env.DB),
              readCustomerNotificationHistory(env.DB),
            ]);
            return jsonResponse({ ...options, history });
          } catch {
            console.error("Customer notification history could not be loaded.");
            return jsonResponse({ error: "Customer notification history is temporarily unavailable." }, 503);
          }
        }
        if (request.method !== "POST") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }
        const idempotencyKey = request.headers.get("idempotency-key") ?? "";
        if (!idempotencyKeyPattern.test(idempotencyKey)) {
          return jsonResponse({ error: "A valid notification send request key is required." }, 400);
        }
        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return jsonResponse({ error: "Notification details are invalid." }, 400);
        }
        const input = parseCustomerNotificationInput(body, idempotencyKey, now());
        if (!input) {
          return jsonResponse({ error: "Enter a valid title, message, audience, type, and future schedule time." }, 400);
        }
        try {
          const recipientUids = await resolveCustomerNotificationRecipients(
            env.DB,
            request,
            input.audience,
            input.planId,
            now(),
            fetchImpl,
          );
          const result = await createCustomerNotificationJob(
            env.DB,
            { ...input, id: idGenerator() },
            recipientUids,
            operator.uid,
            now(),
          );
          return jsonResponse({
            job: result.job,
            duplicate: result.duplicate,
            delivery: "delivery" in result ? result.delivery : null,
          }, result.duplicate ? 200 : 201);
        } catch (error) {
          if (error instanceof CustomerNotificationConflictError) {
            return jsonResponse({ error: error.message }, 409);
          }
          if (error instanceof CustomerNotificationEmptyAudienceError) {
            return jsonResponse({ error: error.message }, 400);
          }
          console.error(
            "Customer notification could not be created.",
            error instanceof Error ? error.message : "Unknown notification error.",
          );
          return jsonResponse({ error: "Customer notification could not be processed. No delivery was confirmed." }, 503);
        }
      }

      if (pathname === customerNotificationsPath) {
        if (!env.DB) {
          return jsonResponse({ error: "Customer notifications are temporarily unavailable." }, 503);
        }
        let customer: FirebaseCustomerIdentity;
        try {
          customer = await authenticateCustomer(request);
        } catch (error) {
          if (error instanceof FirebaseCustomerTokenError) {
            return jsonResponse({ error: "Firebase customer authentication failed." }, 401);
          }
          if (error instanceof FirebaseSigningKeyUnavailableError) {
            return jsonResponse({ error: "Customer authentication is temporarily unavailable." }, 503);
          }
          throw error;
        }
        if (request.method === "GET") {
          try {
            const notifications = await listCustomerInbox(env.DB, customer.uid);
            return jsonResponse({ notifications });
          } catch {
            console.error("Customer notification inbox could not be loaded.");
            return jsonResponse({ error: "Customer notifications are temporarily unavailable." }, 503);
          }
        }
        if (request.method !== "POST") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }
        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return jsonResponse({ error: "Notification read request is invalid." }, 400);
        }
        const notificationIds = body && typeof body === "object" && !Array.isArray(body)
          ? (body as Record<string, unknown>).notificationIds
          : null;
        if (!Array.isArray(notificationIds)
          || notificationIds.length < 1
          || notificationIds.length > 100
          || !notificationIds.every((id) => typeof id === "string")) {
          return jsonResponse({ error: "Select valid customer notifications to mark as read." }, 400);
        }
        try {
          const markedRead = await markCustomerInboxRead(
            env.DB,
            customer.uid,
            notificationIds as string[],
            now(),
          );
          return jsonResponse({ markedRead });
        } catch {
          return jsonResponse({ error: "Customer notifications could not be marked as read." }, 503);
        }
      }

      if (pathname === adminPlannerPath
        || plannerItemMatch
        || pathname === adminNotificationsPath
        || pathname === adminNotificationReadsPath
        || pathname === adminSystemHealthPath
        || pathname === adminActivityLogsPath
        || pathname === adminCurrentCustomerPolicyPath
        || pathname === adminSupportMessagesPath
        || supportMessageItemMatch
        || supportConversationMatch
        || pathname === adminPushConfigPath
        || pathname === adminPushSubscriptionsPath) {
        let operator: FirebaseAdminIdentity;
        try {
          operator = await authenticateAdmin(request);
        } catch (error) {
          if (error instanceof FirebaseAdminAuthenticationError) {
            return jsonResponse({ error: "Firebase admin authentication failed." }, 401);
          }
          if (error instanceof FirebaseAdminForbiddenError) {
            return jsonResponse({ error: "Administrator access is required." }, 403);
          }
          if (error instanceof FirebaseSigningKeyUnavailableError) {
            return jsonResponse({ error: "Admin authentication is temporarily unavailable." }, 503);
          }
          throw error;
        }
        if (pathname === adminCurrentCustomerPolicyPath) {
          if (operator.role !== "owner" && operator.role !== "admin") {
            return jsonResponse({ error: "Owner or administrator access is required." }, 403);
          }
          if (request.method !== "POST") {
            return jsonResponse({ error: "Method not allowed." }, 405);
          }
          if (!env.DB) {
            return jsonResponse({ error: "Policy consent settings are temporarily unavailable." }, 503);
          }
          const currentPolicy = await readCustomerPolicyConsentInput(request);
          if (!currentPolicy) {
            return jsonResponse({ error: "Current policy versions are invalid." }, 400);
          }
          try {
            const result = await env.DB.prepare(`
              INSERT INTO customer_policy_current
                (id, policy_digest, policy_versions_json, updated_at_ms)
              VALUES (1, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                policy_digest = excluded.policy_digest,
                policy_versions_json = excluded.policy_versions_json,
                updated_at_ms = excluded.updated_at_ms
            `).bind(
              currentPolicy.policyDigest,
              JSON.stringify(currentPolicy.policyVersions),
              now(),
            ).run?.();
            if (result?.meta?.changes !== 1) {
              throw new Error("Current policy versions were not synchronized.");
            }
            return jsonResponse({ synchronized: true });
          } catch {
            console.error("Current customer policy versions could not be synchronized.");
            return jsonResponse({ error: "Current policy versions could not be synchronized." }, 503);
          }
        }
        if (pathname === adminActivityLogsPath && request.method === "POST") {
          if (!env.DB) {
            return jsonResponse({ error: "Admin monitoring data is temporarily unavailable." }, 503);
          }
          const contentLength = Number(request.headers.get("content-length") ?? 0);
          if (contentLength > 1_024) {
            return jsonResponse({ error: "Activity log event is invalid." }, 400);
          }
          let body: unknown;
          try {
            const text = await request.text();
            if (text.length > 1_024) return jsonResponse({ error: "Activity log event is invalid." }, 400);
            body = JSON.parse(text);
          } catch {
            return jsonResponse({ error: "Activity log event is invalid." }, 400);
          }
          if (!body || typeof body !== "object"
            || !("action" in body)
            || (body.action !== "admin_login" && body.action !== "admin_logout")
            || Object.keys(body).some((key) => key !== "action")) {
            return jsonResponse({ error: "Only administrator login and logout events can be recorded." }, 400);
          }
          const id = idGenerator();
          try {
            const inserted = await env.DB.prepare(`
              INSERT INTO admin_audit_log
                (id, action, uid, operator_uid, operator_role, reason, metadata_json, created_at)
              VALUES (?, ?, NULL, ?, ?, '', '{}', datetime('now'))
            `).bind(id, body.action, operator.uid, operator.role).run?.();
            if (inserted?.meta?.changes !== 1) {
              throw new Error("Administrator activity event was not persisted.");
            }
            const record = await env.DB.prepare(`
              SELECT id, action, uid, operator_uid, operator_role, created_at
              FROM admin_audit_log
              WHERE id = ?
            `).bind(id).first?.<AdminAuditLogRow>();
            if (!record) {
              throw new Error("Persisted administrator activity event could not be verified.");
            }
            return jsonResponse({
              record: {
                id: record.id,
                action: record.action,
                affectedRecord: record.uid,
                adminUid: record.operator_uid,
                adminRole: record.operator_role,
                createdAt: record.created_at,
              },
            }, 201);
          } catch {
            console.error("Administrator login/logout activity could not be recorded.");
            return jsonResponse({ error: "Administrator activity could not be recorded." }, 503);
          }
        }
        if (operator.role !== "owner" && operator.role !== "admin") {
          return jsonResponse({ error: "Only owners and administrators can access system monitoring and admin management." }, 403);
        }
        if (pathname === adminSystemHealthPath && request.method === "GET") {
          const startedAt = now();
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 5_000);
          let website: {
            url: string;
            status: "operational" | "critical";
            checkedAt: string;
            responseTimeMs: number | null;
            httpStatus: number | null;
            https: true | null;
            error: string | null;
          };
          try {
            const response = await fetchImpl(officialWebsiteUrl, {
              method: "HEAD",
              cache: "no-store",
              signal: controller.signal,
            });
            website = {
              url: officialWebsiteUrl,
              status: response.ok ? "operational" : "critical",
              checkedAt: new Date(now()).toISOString(),
              responseTimeMs: Math.max(0, now() - startedAt),
              httpStatus: response.status,
              https: true,
              error: response.ok ? null : `Website returned HTTP ${response.status}.`,
            };
          } catch {
            website = {
              url: officialWebsiteUrl,
              status: "critical",
              checkedAt: new Date(now()).toISOString(),
              responseTimeMs: null,
              httpStatus: null,
              https: null,
              error: "The website probe could not connect.",
            };
          } finally {
            clearTimeout(timeout);
          }
          return jsonResponse({
            checkedAt: new Date(now()).toISOString(),
            website,
            paymentGateway: {
              name: "Razorpay",
              configured: Boolean(env.RAZORPAY_KEY_ID?.trim() && env.RAZORPAY_KEY_SECRET?.trim()),
              webhookConfigured: Boolean(env.RAZORPAY_WEBHOOK_SECRET?.trim()),
              connectionTested: false,
            },
          });
        }
        if (!env.DB) {
          return jsonResponse({ error: "Admin monitoring data is temporarily unavailable." }, 503);
        }
        if (pathname === adminActivityLogsPath && request.method === "GET") {
          try {
            const [result, summary] = await Promise.all([
              env.DB.prepare(`
              SELECT id, action, uid, operator_uid, operator_role, created_at
              FROM admin_audit_log
              WHERE created_at >= datetime('now', '-${adminActivityRetentionDays} days')
              ORDER BY created_at DESC, id DESC
              LIMIT 200
            `).all<AdminAuditLogRow>(),
              env.DB.prepare(`
              SELECT MIN(created_at) AS oldest_created_at
              FROM admin_audit_log
              WHERE created_at >= datetime('now', '-${adminActivityRetentionDays} days')
            `).first?.<AdminAuditLogSummaryRow>() ?? Promise.resolve(null),
            ]);
            const records = result.results
              .filter((row) => typeof row.id === "string"
                && typeof row.action === "string"
                && (row.uid === null || typeof row.uid === "string")
                && typeof row.operator_uid === "string"
                && typeof row.operator_role === "string"
                && typeof row.created_at === "string")
              .map((row) => ({
                id: row.id,
                action: row.action,
                affectedRecord: row.uid,
                adminUid: row.operator_uid,
                adminRole: row.operator_role,
                createdAt: row.created_at,
              }));
            return jsonResponse({
              records,
              retentionDays: adminActivityRetentionDays,
              oldestAvailableAt: summary?.oldest_created_at ?? null,
            });
          } catch {
            console.error("System activity logs could not be loaded.");
            return jsonResponse({ error: "System activity logs are temporarily unavailable." }, 503);
          }
        }
        if (pathname === adminPlannerPath && request.method === "GET") {
          try {
            return jsonResponse({ items: await listPlannerItems(env.DB) });
          } catch {
            console.error("Planner items could not be loaded.");
            return jsonResponse({ error: "Planner items are temporarily unavailable." }, 503);
          }
        }
        if (pathname === adminPlannerPath && request.method === "POST") {
          const contentLength = Number(request.headers.get("content-length") ?? 0);
          if (contentLength > 8_192) {
            return jsonResponse({ error: "Planner item is too large." }, 400);
          }
          let body: unknown;
          try {
            const text = await request.text();
            if (text.length > 8_192) return jsonResponse({ error: "Planner item is too large." }, 400);
            body = JSON.parse(text);
          } catch {
            return jsonResponse({ error: "Planner item is invalid." }, 400);
          }
          const input = parsePlannerItemInput(body);
          if (!input) return jsonResponse({ error: "Planner item is invalid." }, 400);
          try {
            const item = await savePlannerItem(env.DB, input, { uid: operator.uid, role: operator.role });
            return jsonResponse({ item }, 201);
          } catch {
            console.error("Planner item could not be created.");
            return jsonResponse({ error: "Planner item could not be created." }, 503);
          }
        }
        if (pathname === adminPlannerPath && request.method === "DELETE") {
          const itemIds = await readAdminDeleteIds(request);
          if (!itemIds) return jsonResponse({ error: "Select between 1 and 50 Planner items to delete." }, 400);
          try {
            const deleted = await deletePlannerItems(
              env.DB,
              itemIds,
              { uid: operator.uid, role: operator.role },
            );
            return deleted
              ? jsonResponse({ ok: true, deleted })
              : jsonResponse({ error: "One or more Planner items were not found." }, 404);
          } catch {
            console.error("Planner items could not be deleted.");
            return jsonResponse({ error: "Planner items could not be deleted." }, 503);
          }
        }
        if (plannerItemMatch && request.method === "PUT") {
          const contentLength = Number(request.headers.get("content-length") ?? 0);
          if (contentLength > 8_192) {
            return jsonResponse({ error: "Planner item is too large." }, 400);
          }
          let body: unknown;
          try {
            const text = await request.text();
            if (text.length > 8_192) return jsonResponse({ error: "Planner item is too large." }, 400);
            body = JSON.parse(text);
          } catch {
            return jsonResponse({ error: "Planner item is invalid." }, 400);
          }
          const input = parsePlannerItemInput(body);
          if (!input) return jsonResponse({ error: "Planner item is invalid." }, 400);
          try {
            const item = await savePlannerItem(env.DB, input, { uid: operator.uid, role: operator.role }, plannerItemMatch[1]);
            return jsonResponse({ item });
          } catch {
            console.error("Planner item could not be updated.");
            return jsonResponse({ error: "Planner item could not be updated." }, 503);
          }
        }
        if (plannerItemMatch && request.method === "DELETE") {
          try {
            const deleted = await deletePlannerItem(
              env.DB,
              plannerItemMatch[1],
              { uid: operator.uid, role: operator.role },
            );
            return deleted
              ? jsonResponse({ ok: true })
              : jsonResponse({ error: "Planner item was not found." }, 404);
          } catch {
            console.error("Planner item could not be deleted.");
            return jsonResponse({ error: "Planner item could not be deleted." }, 503);
          }
        }
        if (pathname === adminNotificationsPath && request.method === "GET") {
          try {
            return jsonResponse({ notifications: await listAdminNotificationEvents(env.DB, operator.uid) });
          } catch {
            console.error("Admin notifications could not be loaded.");
            return jsonResponse({ error: "Admin notifications are temporarily unavailable." }, 503);
          }
        }
        if (pathname === adminNotificationsPath && request.method === "DELETE") {
          const eventIds = await readAdminDeleteIds(request);
          if (!eventIds) return jsonResponse({ error: "Select between 1 and 50 notifications to delete." }, 400);
          try {
            const deleted = await deleteAdminNotificationEvents(
              env.DB,
              eventIds,
              { uid: operator.uid, role: operator.role },
            );
            return deleted
              ? jsonResponse({ ok: true, deleted })
              : jsonResponse({ error: "One or more notifications were not found." }, 404);
          } catch {
            console.error("Admin notifications could not be deleted.");
            return jsonResponse({ error: "Admin notifications could not be deleted." }, 503);
          }
        }
        if (pathname === adminSupportMessagesPath && request.method === "GET") {
          const query = new URL(request.url).searchParams;
          const search = (query.get("search") ?? "").trim().slice(0, 120);
          const status = query.get("status") ?? "";
          const category = query.get("category") ?? "";
          const priority = query.get("priority") ?? "";
          if ((status && !["open", "in_progress", "waiting_for_customer", "resolved", "closed"].includes(status))
            || (category && !["account", "subscription", "payment", "game", "technical", "other"].includes(category))
            || (priority && !["low", "medium", "high", "urgent"].includes(priority))) {
            return jsonResponse({ error: "Support request filters are invalid." }, 400);
          }
          try {
            const result = await env.DB.prepare(`
              SELECT id, uid, customer_name, customer_email, category, subject, message,
                priority, status, assigned_to, created_at, updated_at
              FROM customer_support_messages
              WHERE (? = '' OR status = ?)
                AND (? = '' OR category = ?)
                AND (? = '' OR priority = ?)
                AND (? = '' OR lower(customer_name || ' ' || customer_email || ' ' || subject || ' ' || message) LIKE lower(?))
              ORDER BY created_at DESC, id DESC
              LIMIT 200
            `).bind(
              status,
              status,
              category,
              category,
              priority,
              priority,
              search,
              `%${search}%`,
            ).all<{
              id: string;
              uid: string | null;
              customer_name: string;
              customer_email: string;
              category: string;
              subject: string;
              message: string;
              priority: string;
              status: string;
              assigned_to: string | null;
              created_at: string;
              updated_at: string;
            }>();
            return jsonResponse({
              messages: result.results.map((message) => ({
                id: message.id,
               uid: message.uid,
               customerName: message.customer_name,
                customerEmail: message.customer_email,
               category: message.category,
                subject: message.subject,
                message: message.message,
               priority: message.priority,
               status: message.status,
               assignedTo: message.assigned_to,
                createdAt: message.created_at,
               updatedAt: message.updated_at,
              })),
            });
          } catch {
            console.error("Admin support messages could not be loaded.");
            return jsonResponse({ error: "Support messages are temporarily unavailable." }, 503);
          }
        }
        if (supportMessageItemMatch && request.method === "GET") {
          const messageId = supportMessageItemMatch[1];
          try {
            const result = await env.DB.prepare(`
              SELECT id, uid, customer_name, customer_email, category, subject, message,
                priority, status, assigned_to, created_at, updated_at
              FROM customer_support_messages
              WHERE id = ?
              LIMIT 1
            `).bind(messageId).all<{
              id: string;
              uid: string | null;
              customer_name: string;
              customer_email: string;
              category: string;
              subject: string;
              message: string;
              priority: string;
              status: string;
              assigned_to: string | null;
              created_at: string;
              updated_at: string;
            }>();
            const ticket = result.results[0];
            if (!ticket) return jsonResponse({ error: "Support request was not found." }, 404);
            const conversation = await env.DB.prepare(`
              SELECT id, author_uid, author_email, author_role, visibility, body,
                delivery_status, created_at
              FROM customer_support_conversation
              WHERE ticket_id = ?
              ORDER BY created_at_ms ASC, id ASC
            `).bind(messageId).all<{
              id: string;
              author_uid: string;
              author_email: string;
              author_role: string;
              visibility: string;
              body: string;
              delivery_status: string | null;
              created_at: string;
            }>();
            return jsonResponse({
              ticket: {
                id: ticket.id,
                uid: ticket.uid,
                customerName: ticket.customer_name,
                customerEmail: ticket.customer_email,
                category: ticket.category,
                subject: ticket.subject,
                message: ticket.message,
                priority: ticket.priority,
                status: ticket.status,
                assignedTo: ticket.assigned_to,
                createdAt: ticket.created_at,
                updatedAt: ticket.updated_at,
              },
              conversation: conversation.results.map((entry) => ({
                id: entry.id,
                authorUid: entry.author_uid,
                authorEmail: entry.author_email,
                authorRole: entry.author_role,
                visibility: entry.visibility,
                body: entry.body,
                deliveryStatus: entry.delivery_status,
                createdAt: entry.created_at,
              })),
            });
          } catch {
            console.error("Admin support request details could not be loaded.");
            return jsonResponse({ error: "Support request details are temporarily unavailable." }, 503);
          }
        }
        if (supportConversationMatch && request.method === "POST") {
          if (operator.role !== "owner" && operator.role !== "admin") {
            return jsonResponse({ error: "Owner or administrator access is required to reply to customers." }, 403);
          }
          const ticketId = supportConversationMatch[1];
          const input = await readSupportConversationInput(request);
          if (!input) {
            return jsonResponse({ error: "Enter a valid support reply or internal note." }, 400);
          }
          try {
            const ticket = await env.DB.prepare(`
              SELECT id FROM customer_support_messages WHERE id = ? LIMIT 1
            `).bind(ticketId).all<{ id: string }>();
            if (!ticket.results.length) return jsonResponse({ error: "Support request was not found." }, 404);

            const conversationId = idGenerator();
            const createdAtMs = now();
            const insert = env.DB.prepare(`
              INSERT INTO customer_support_conversation
                (id, ticket_id, author_uid, author_email, author_role, visibility, body, delivery_status, created_at_ms)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).bind(
              conversationId,
              ticketId,
              operator.uid,
              operator.email,
              operator.role,
              input.visibility,
              input.body,
              input.visibility === "public" ? "pending" : null,
              createdAtMs,
            );
            const update = env.DB.prepare(`
              UPDATE customer_support_messages
              SET status = CASE WHEN ? = 'public' THEN 'waiting_for_customer' ELSE status END,
                updated_at = datetime('now'), updated_at_ms = ?
              WHERE id = ?
            `).bind(input.visibility, createdAtMs, ticketId);
            if (!env.DB.batch || !insert.run || !update.run) {
              return jsonResponse({ error: "Support conversation writes are temporarily unavailable." }, 503);
            }
            const results = await env.DB.batch([insert, update]);
            if (results[0]?.meta?.changes !== 1 || results[1]?.meta?.changes !== 1) {
              throw new Error("Support conversation could not be saved.");
            }
            return jsonResponse({
              entry: {
                id: conversationId,
                authorUid: operator.uid,
                authorEmail: operator.email,
                authorRole: operator.role,
                visibility: input.visibility,
                body: input.body,
                deliveryStatus: input.visibility === "public" ? "pending" : null,
                createdAt: new Date(createdAtMs).toISOString(),
              },
            }, 201);
          } catch {
            console.error("Support conversation entry could not be saved.");
            return jsonResponse({ error: "Support conversation is temporarily unavailable." }, 503);
          }
        }
        if (supportMessageItemMatch && request.method === "PATCH") {
          if (operator.role !== "owner" && operator.role !== "admin") {
            return jsonResponse({ error: "Owner or administrator access is required to manage support requests." }, 403);
          }
          const messageId = supportMessageItemMatch[1];
          const update = await readSupportTicketUpdateInput(request);
          if (!update) return jsonResponse({ error: "Support request changes are invalid." }, 400);
          try {
            const existing = await env.DB.prepare(`
              SELECT id FROM customer_support_messages WHERE id = ? LIMIT 1
            `).bind(messageId).all<{ id: string }>();
            if (!existing.results.length) return jsonResponse({ error: "Support request was not found." }, 404);

            const statements: D1Query[] = [];
            const metadata: string[] = [];
            const values: (number | string | null)[] = [];
            if (update.status !== undefined) {
              metadata.push("status = ?");
              values.push(update.status);
            }
            if (update.priority !== undefined) {
              metadata.push("priority = ?");
              values.push(update.priority);
            }
            if ("assignedTo" in update) {
              metadata.push("assigned_to = ?");
              values.push(update.assignedTo ?? null);
            }
            if (metadata.length) {
              metadata.push("updated_at = datetime('now')", "updated_at_ms = ?");
              values.push(now(), messageId);
              statements.push(env.DB.prepare(`
                UPDATE customer_support_messages
                SET ${metadata.join(", ")}
                WHERE id = ?
              `).bind(...values));
            }
            if (update.replyId && update.deliveryStatus) {
              statements.push(env.DB.prepare(`
                UPDATE customer_support_conversation
                SET delivery_status = ?
                WHERE id = ? AND ticket_id = ? AND visibility = 'public'
              `).bind(update.deliveryStatus, update.replyId, messageId));
            }
            if (!statements.length || statements.some((statement) => !statement.run)) {
              return jsonResponse({ error: "Support request changes are temporarily unavailable." }, 503);
            }
            let results: D1RunResult[];
            if (statements.length > 1) {
              if (!env.DB.batch) return jsonResponse({ error: "Support request changes are temporarily unavailable." }, 503);
              results = await env.DB.batch(statements);
            } else {
              results = [await statements[0].run!()];
            }
            if (results.some((result) => result.meta?.changes !== 1)) {
              return jsonResponse({ error: "One or more support request changes were not applied." }, 404);
            }
            return jsonResponse({ updated: true });
          } catch {
            console.error("Support request changes could not be saved.");
            return jsonResponse({ error: "Support request changes are temporarily unavailable." }, 503);
          }
        }
        if (pathname === adminSupportMessagesPath && request.method === "DELETE") {
          const messageIds = await readAdminDeleteIds(request);
          if (!messageIds) return jsonResponse({ error: "Select between 1 and 50 support messages to delete." }, 400);
          if (!env.DB.batch) {
            return jsonResponse({ error: "Support messages are temporarily unavailable." }, 503);
          }
          const placeholders = messageIds.map(() => "?").join(", ");
          try {
            const existing = await env.DB.prepare(`
              SELECT id FROM customer_support_messages WHERE id IN (${placeholders})
            `).bind(...messageIds).all<{ id: string }>();
            if (existing.results.length !== messageIds.length) {
              return jsonResponse({ error: "One or more support messages were not found." }, 404);
            }
            const results = await env.DB.batch([
              env.DB.prepare(`
                DELETE FROM customer_support_conversation WHERE ticket_id IN (${placeholders})
              `).bind(...messageIds),
              env.DB.prepare(`
                DELETE FROM admin_notification_events
                WHERE target_page = 'messages' AND target_id IN (${placeholders})
              `).bind(...messageIds),
              env.DB.prepare(`
                DELETE FROM customer_support_messages WHERE id IN (${placeholders})
              `).bind(...messageIds),
              env.DB.prepare(`
                INSERT INTO admin_audit_log
                  (id, action, uid, operator_uid, operator_role, reason, metadata_json, created_at)
                VALUES (?, 'support_messages_deleted', NULL, ?, ?, '', ?, datetime('now'))
              `).bind(
                crypto.randomUUID(),
                operator.uid,
                operator.role,
                JSON.stringify({ messageIds }),
              ),
            ]);
            if (results[2]?.meta?.changes !== messageIds.length || results[3]?.meta?.changes !== 1) {
              throw new Error("Support message deletion was incomplete.");
            }
            return jsonResponse({ ok: true, deleted: messageIds.length });
          } catch {
            console.error("Admin support messages could not be deleted.");
            return jsonResponse({ error: "Support messages could not be deleted." }, 503);
          }
        }
        if (pathname === adminNotificationReadsPath && request.method === "POST") {
          const contentLength = Number(request.headers.get("content-length") ?? 0);
          if (contentLength > 4_096) return jsonResponse({ error: "Notification update is invalid." }, 400);
          let body: unknown;
          try {
            const text = await request.text();
            if (text.length > 4_096) return jsonResponse({ error: "Notification update is invalid." }, 400);
            body = JSON.parse(text);
          } catch {
            return jsonResponse({ error: "Notification update is invalid." }, 400);
          }
          if (!body || typeof body !== "object" || Array.isArray(body)
            || Object.keys(body).length !== 1 || !("ids" in body)) {
            return jsonResponse({ error: "Notification update is invalid." }, 400);
          }
          try {
            const updated = await markAdminNotificationEventsRead(
              env.DB,
              operator.uid,
              (body as { ids: unknown }).ids,
            );
            return updated
              ? jsonResponse({ ok: true })
              : jsonResponse({ error: "Notification update is invalid." }, 400);
          } catch {
            console.error("Admin notification state could not be saved.");
            return jsonResponse({ error: "Notification state could not be saved." }, 503);
          }
        }
        if (pathname === adminPushConfigPath && request.method === "GET") {
          if (!env.ADMIN_VAPID_PUBLIC_KEY || !env.ADMIN_VAPID_PRIVATE_JWK || !env.ADMIN_VAPID_SUBJECT) {
            return jsonResponse({ error: "Web Push is not configured on this Worker." }, 503);
          }
          return jsonResponse({ publicKey: env.ADMIN_VAPID_PUBLIC_KEY });
        }
        if (pathname === adminPushSubscriptionsPath
          && (request.method === "POST" || request.method === "DELETE")) {
          const contentLength = Number(request.headers.get("content-length") ?? 0);
          if (contentLength > 4_096) return jsonResponse({ error: "Push subscription is invalid." }, 400);
          let body: unknown;
          try {
            const text = await request.text();
            if (text.length > 4_096) return jsonResponse({ error: "Push subscription is invalid." }, 400);
            body = JSON.parse(text);
          } catch {
            return jsonResponse({ error: "Push subscription is invalid." }, 400);
          }
          try {
            const valid = request.method === "POST"
              ? await savePushSubscription(env.DB, operator.uid, body)
              : await deletePushSubscription(
                env.DB,
                operator.uid,
                body && typeof body === "object" && !Array.isArray(body)
                  && Object.keys(body).length === 1 && "endpoint" in body
                  ? (body as { endpoint: unknown }).endpoint
                  : undefined,
              );
            return valid
              ? jsonResponse({ ok: true })
              : jsonResponse({ error: "Push subscription is invalid." }, 400);
          } catch {
            console.error("Push subscription could not be saved.");
            return jsonResponse({ error: "Push subscription could not be saved." }, 503);
          }
        }
        return jsonResponse({ error: "Method not allowed." }, 405);
      }

      if (pathname === customerPlansPath) {
        if (request.method !== "GET") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }
        if (!env.DB) {
          return jsonResponse({ error: "Subscription plans are temporarily unavailable." }, 503);
        }
        try {
          const plans = await readActiveCustomerPlans(env.DB);
          if (plans.length === 0) {
            return jsonResponse({ error: "No subscription plans are currently available." }, 503);
          }
          return jsonResponse({ plans });
        } catch {
          console.error("Could not load the customer subscription plans.");
          return jsonResponse({ error: "Subscription plans are temporarily unavailable." }, 503);
        }
      }

      if (pathname === freeTrialPath) {
        if (request.method !== "GET") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }
        if (!env.DB) {
          return jsonResponse({ error: "Free trial settings are temporarily unavailable." }, 503);
        }
        try {
          const settings = await readFreeTrialSettings(env.DB);
          if (!settings) {
            return jsonResponse({ error: "Free trial settings are temporarily unavailable." }, 503);
          }
          return jsonResponse(settings);
        } catch {
          return jsonResponse({ error: "Free trial settings are temporarily unavailable." }, 503);
        }
      }

      if (pathname === customerIdentityPath) {
        if (request.method !== "GET") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }

        try {
          const customer = await authenticateCustomer(request);
          if (env.DB) {
            const account = await env.DB.prepare(
              "SELECT status, reason FROM customer_account_status WHERE uid = ?",
            ).bind(customer.uid).first?.<{ status: string; reason: string }>();
            if (account?.status === "suspended" || account?.status === "delete_requested") {
              return jsonResponse({
                ...customer,
                accountStatus: account.status,
                accountReason: account.reason,
              }, 403);
            }
          }
          return jsonResponse({
            ...customer,
            accountStatus: "active",
          });
        } catch (error) {
          if (error instanceof FirebaseCustomerTokenError) {
            return jsonResponse({ error: "Firebase customer authentication failed." }, 401);
          }
          if (error instanceof FirebaseSigningKeyUnavailableError) {
            return jsonResponse({ error: "Customer authentication is temporarily unavailable." }, 503);
          }
          throw error;
        }
      }

      if (pathname === customerCouponPreviewPath) {
        if (request.method !== "POST") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }

        const previewInput = await readCouponPreviewRequest(request);
        if (!previewInput) {
          return jsonResponse({ error: "Enter a coupon code for your selected plan." }, 400);
        }
        const privateFreeAccessCode = isPrivateFreeSubscriptionCode(
          previewInput.couponCode,
          env.FREE_SUBSCRIPTION_ACCESS_CODE,
        );
        const normalizedCode = privateFreeAccessCode
          ? null
          : normalizeCouponCode(previewInput.couponCode);
        if (!privateFreeAccessCode && !normalizedCode) {
          return jsonResponse({ error: "Enter a valid coupon code (letters, numbers, - or _)." }, 400);
        }
        if (!env.DB) {
          return jsonResponse({ error: "Coupon validation is temporarily unavailable." }, 503);
        }
        let plan: CustomerPlan | undefined;
        try {
          plan = (await readActiveCustomerPlans(env.DB))
            .find((candidate) => candidate.id === previewInput.planId);
        } catch {
          console.error("Could not load a plan for coupon validation.");
          return jsonResponse({ error: "Coupon validation is temporarily unavailable." }, 503);
        }
        if (!plan) {
          return jsonResponse({ error: "The selected plan is unavailable." }, 400);
        }

        if (privateFreeAccessCode) {
          let customer: FirebaseCustomerIdentity;
          try {
            customer = await authenticateCustomer(request);
          } catch (error) {
            if (error instanceof FirebaseCustomerTokenError) {
              return jsonResponse({ error: "Sign in with a verified account to use this access code." }, 401);
            }
            if (error instanceof FirebaseSigningKeyUnavailableError) {
              return jsonResponse({ error: "Customer authentication is temporarily unavailable." }, 503);
            }
            throw error;
          }
          try {
            if (!await hasCustomerPolicyConsent(env.DB, customer.uid)) {
              return jsonResponse({ error: "Accept the current JUDO policies before using this access code." }, 428);
            }
          } catch {
            console.error("Customer policy consent could not be verified for free access.");
            return jsonResponse({ error: "Policy consent is temporarily unavailable." }, 503);
          }
          const code = previewInput.couponCode.trim().toUpperCase();
          return jsonResponse({
            valid: true,
            freeAccess: true,
            code,
            name: "Free subscription access",
            discountType: "percentage",
            discountValue: 100,
            originalAmount: plan.priceMinorUnits,
            discountAmount: plan.priceMinorUnits,
            finalAmount: 0,
            currency: plan.currency,
          });
        }

        let customerUid: string | null = null;
        if (request.headers.get("authorization")) {
          try {
            customerUid = (await authenticateCustomer(request)).uid;
          } catch {
            customerUid = null;
          }
        }

        if (!normalizedCode) {
          return jsonResponse({ error: "Enter a valid coupon code." }, 400);
        }
        try {
          const couponRow = await readPromoCouponRow(env.DB, normalizedCode);
          if (!couponRow) {
            return jsonResponse({ error: "Coupon code not found." }, 404);
          }
          const usage = await readPromoCouponUsage(env.DB, normalizedCode, customerUid);
          const evaluation = evaluateCouponForPlan(couponRow, plan, now(), usage);
          if (evaluation.kind === "invalid") {
            return jsonResponse({ error: evaluation.reason }, 400);
          }
          return jsonResponse({
            valid: true,
            code: evaluation.discount.code,
            name: evaluation.discount.name,
            discountType: evaluation.discount.discountType,
            discountValue: evaluation.discount.discountValue,
            originalAmount: evaluation.discount.originalAmountPaise,
            discountAmount: evaluation.discount.discountAmountPaise,
            finalAmount: evaluation.discount.finalAmountPaise,
            currency: plan.currency,
          });
        } catch {
          console.error("Coupon preview lookup failed.");
          return jsonResponse({ error: "Coupon validation is temporarily unavailable." }, 503);
        }
      }

      if (pathname === customerPaymentOrdersPath) {
        if (request.method !== "POST") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }

        let customer: FirebaseCustomerIdentity;
        try {
          customer = await authenticateCustomer(request);
        } catch (error) {
          if (error instanceof FirebaseCustomerTokenError) {
            return jsonResponse({ error: "Firebase customer authentication failed." }, 401);
          }
          if (error instanceof FirebaseSigningKeyUnavailableError) {
            return jsonResponse({ error: "Customer authentication is temporarily unavailable." }, 503);
          }
          throw error;
        }

        const idempotencyKey = request.headers.get("idempotency-key");
        if (!idempotencyKey || !idempotencyKeyPattern.test(idempotencyKey)) {
          return jsonResponse({ error: "A valid idempotency key is required." }, 400);
        }

        const orderRequest = await readPaymentOrderRequest(request);
        if (!orderRequest) {
          return jsonResponse({ error: "A valid plan ID is required." }, 400);
        }
        const privateFreeAccessCode = isPrivateFreeSubscriptionCode(
          orderRequest.couponCode,
          env.FREE_SUBSCRIPTION_ACCESS_CODE,
        );
        let requestedCouponCode: string | null = null;
        if (orderRequest.couponCode !== null && !privateFreeAccessCode) {
          requestedCouponCode = normalizeCouponCode(orderRequest.couponCode);
          if (!requestedCouponCode) {
            return jsonResponse({ error: "Enter a valid coupon code." }, 400);
          }
        }

        if (!env.DB) {
          return jsonResponse({ error: "Payment orders are temporarily unavailable." }, 503);
        }

        try {
          if (!await hasCustomerPolicyConsent(env.DB, customer.uid)) {
            return jsonResponse({ error: "Accept the current JUDO policies before starting checkout." }, 428);
          }
        } catch {
          console.error("Customer policy consent could not be verified before checkout.");
          return jsonResponse({ error: "Policy consent is temporarily unavailable." }, 503);
        }

        if (privateFreeAccessCode) {
          let plan: CustomerPlan | undefined;
          try {
            plan = (await readActiveCustomerPlans(env.DB))
              .find((candidate) => candidate.id === orderRequest.planId);
          } catch {
            console.error("Could not load a plan for free subscription access.");
            return jsonResponse({ error: "Subscription plans are temporarily unavailable." }, 503);
          }
          if (!plan) {
            return jsonResponse({ error: "The selected plan is unavailable." }, 400);
          }
          try {
            const result = await grantPrivateFreeSubscription(
              env.DB,
              customer.uid,
              plan,
              idempotencyKey,
              now(),
              idGenerator,
            );
            if (result.kind === "conflict") {
              return jsonResponse({
                error: "Resolve any active checkout attempt before using the free access code, or start a new checkout.",
              }, 409);
            }
            return jsonResponse({
              freeAccess: true,
              planId: plan.id,
              startsAt: result.grant.starts_at_ms,
              expiresAt: result.grant.expires_at_ms,
            });
          } catch {
            console.error("Private free subscription access could not be recorded.");
            return jsonResponse({ error: "Free subscription access is temporarily unavailable." }, 503);
          }
        }

        let existingOrder: PaymentOrderRow | null;
        try {
          existingOrder = await getPaymentOrderByIdempotencyKey(env.DB, idempotencyKey);
        } catch {
          console.error("Could not read payment order idempotency state.");
          return jsonResponse({ error: "Payment orders are temporarily unavailable." }, 503);
        }

        if (existingOrder
          && (existingOrder.uid !== customer.uid
            || existingOrder.plan_id !== orderRequest.planId
            || existingOrder.coupon_code !== requestedCouponCode)) {
          return jsonResponse({ error: "Idempotency key conflicts with an existing order." }, 409);
        }

        let plan: CustomerPlan | undefined;
        try {
          plan = (await readActiveCustomerPlans(env.DB))
            .find((candidate) => candidate.id === orderRequest.planId);
        } catch {
          console.error("Could not load a plan for payment.");
          return jsonResponse({ error: "Payment plans are temporarily unavailable." }, 503);
        }
        if (!plan && existingOrder) {
          const defaultPlan = isValidPlanForPayment(orderRequest.planId);
          const durationMonths = getPaymentOrderDurationMonths(existingOrder);
          if (defaultPlan && durationMonths) {
            plan = {
              ...defaultPlan,
              priceMinorUnits: existingOrder.amount_paise,
              durationMonths,
              billingPeriod: durationMonths === 1 ? "Per month" : `Every ${durationMonths} months`,
            };
          }
        }
        if (!plan) {
          return jsonResponse({ error: "The selected plan is unavailable." }, 400);
        }

        const keyId = getRazorpayKeyId(env);
        const keySecret = getRazorpayKeySecret(env);
        if (!keyId || !keySecret) {
          return jsonResponse({ error: "Test Mode payment orders are unavailable." }, 503);
        }

        let expectedAmountPaise = plan.priceMinorUnits;
        let appliedCouponCode: string | null = null;
        if (existingOrder) {
          expectedAmountPaise = existingOrder.amount_paise;
          appliedCouponCode = existingOrder.coupon_code;
        } else if (requestedCouponCode !== null) {
          try {
            const couponRow = await readPromoCouponRow(env.DB, requestedCouponCode);
            if (!couponRow) {
              return jsonResponse({ error: "Coupon code not found." }, 400);
            }
            const usage = await readPromoCouponUsage(env.DB, requestedCouponCode, customer.uid);
            const evaluation = evaluateCouponForPlan(couponRow, plan, now(), usage);
            if (evaluation.kind === "invalid") {
              return jsonResponse({ error: evaluation.reason }, 400);
            }
            expectedAmountPaise = evaluation.discount.finalAmountPaise;
            appliedCouponCode = evaluation.discount.code;
          } catch {
            console.error("Could not validate customer coupon code.");
            return jsonResponse({ error: "Coupon validation is temporarily unavailable." }, 503);
          }
        }

        if (existingOrder && !paymentOrderMatchesRequest(existingOrder, customer, plan, appliedCouponCode)) {
          return jsonResponse({ error: "Idempotency key conflicts with an existing order." }, 409);
        }

        if (existingOrder && existingOrder.active_attempt !== 1
          && existingOrder.payment_status === "uncertain") {
          let legacyOrders: PaymentOrderRow[];
          try {
            legacyOrders = await getLegacyPaymentOrders(env.DB, customer.uid);
          } catch {
            console.error("Could not inspect legacy payment attempts.");
            return jsonResponse({ error: "Payment orders are temporarily unavailable." }, 503);
          }
          if (legacyOrders.length > 1) {
            return jsonResponse({ error: "Earlier payment attempts require reconciliation." }, 409);
          }
          if (legacyOrders.length !== 1 || legacyOrders[0].id !== existingOrder.id) {
            return jsonResponse({ error: "This payment attempt is no longer active." }, 409);
          }
          try {
            const claimed = await claimLegacyPaymentOrder(env.DB, existingOrder);
            existingOrder = claimed
              ? await getPaymentOrderById(env.DB, existingOrder.id)
              : await getActivePaymentOrder(env.DB, customer.uid);
          } catch {
            console.error("Could not claim legacy payment attempt.");
            return jsonResponse({ error: "Payment order status is temporarily unavailable." }, 503);
          }
          if (!existingOrder) {
            return jsonResponse({ error: "An earlier payment attempt is still being processed." }, 409);
          }
          if (!paymentOrderMatchesRequest(existingOrder, customer, plan, appliedCouponCode)) {
            return jsonResponse({ error: "An earlier payment attempt for a different plan is unresolved." }, 409);
          }
        }

        if (!existingOrder) {
          try {
            existingOrder = await getActivePaymentOrder(env.DB, customer.uid);
          } catch {
            console.error("Could not read the customer's active payment attempt.");
            return jsonResponse({ error: "Payment orders are temporarily unavailable." }, 503);
          }
          if (existingOrder
            && existingOrder.uid === customer.uid
            && existingOrder.active_attempt === 1
            && ["created", "failed"].includes(existingOrder.payment_status)
            && (existingOrder.plan_id !== plan.id || existingOrder.coupon_code !== appliedCouponCode)) {
            let hasCapturedOrPendingPayment = false;
            if (existingOrder.razorpay_order_id) {
              const payments = await fetchRazorpayOrderPayments(
                fetchImpl,
                keyId,
                keySecret,
                existingOrder.razorpay_order_id,
                existingOrder.amount_paise,
                existingOrder.currency,
                now(),
              );
              if (payments === null) {
                return jsonResponse({ error: "Payment order status is temporarily unavailable." }, 503);
              }
              hasCapturedOrPendingPayment = payments.some((payment) =>
                payment.captured || payment.status === "captured" || payment.status === "authorized");
            }
            if (!hasCapturedOrPendingPayment) {
              const superseded = await supersedeUnpaidOrderForCouponChange(env.DB, existingOrder);
              if (superseded) {
                existingOrder = null;
              }
            }
          }
          if (existingOrder && !paymentOrderMatchesRequest(existingOrder, customer, plan, appliedCouponCode)) {
            return jsonResponse({ error: "An earlier payment attempt for a different plan is unresolved." }, 409);
          }
        }

        if (!existingOrder) {
          let legacyOrders: PaymentOrderRow[];
          try {
            legacyOrders = await getLegacyPaymentOrders(env.DB, customer.uid);
          } catch {
            console.error("Could not inspect legacy payment attempts.");
            return jsonResponse({ error: "Payment orders are temporarily unavailable." }, 503);
          }
          if (legacyOrders.length > 1) {
            return jsonResponse({ error: "Earlier payment attempts require reconciliation." }, 409);
          }
          if (legacyOrders.length === 1) {
            const legacyOrder = legacyOrders[0];
            if (!paymentOrderMatchesRequest(legacyOrder, customer, plan, appliedCouponCode)) {
              return jsonResponse({ error: "An earlier payment attempt for a different plan is unresolved." }, 409);
            }
            try {
              const claimed = await claimLegacyPaymentOrder(env.DB, legacyOrder);
              existingOrder = claimed
                ? await getPaymentOrderById(env.DB, legacyOrder.id)
                : await getActivePaymentOrder(env.DB, customer.uid);
            } catch {
              console.error("Could not claim legacy payment attempt.");
              return jsonResponse({ error: "Payment order status is temporarily unavailable." }, 503);
            }
            if (existingOrder && !paymentOrderMatchesRequest(existingOrder, customer, plan, appliedCouponCode)) {
              return jsonResponse({ error: "An earlier payment attempt for a different plan is unresolved." }, 409);
            }
            if (!existingOrder) {
              return jsonResponse({ error: "An earlier payment attempt is still being processed." }, 409);
            }
          }
        }

        if (existingOrder) {
          if (existingOrder.active_attempt !== 1) {
            return responseForExistingPaymentOrder(existingOrder, customer, plan, keyId, appliedCouponCode);
          }
          if (existingOrder.razorpay_order_id
            && ["created", "failed"].includes(existingOrder.payment_status)) {
            return responseForExistingPaymentOrder(existingOrder, customer, plan, keyId, appliedCouponCode);
          }
          let reconciledOrder: PaymentOrderRow | null;
          try {
            reconciledOrder = await reconcilePaymentOrder(
              env.DB,
              existingOrder,
              keyId,
              keySecret,
              fetchImpl,
              idGenerator,
              Boolean(existingOrder.razorpay_order_id),
              now(),
              canUseTestKeyPaymentTimestamp(env, keyId),
            );
          } catch {
            console.error("Could not reconcile the active payment attempt.");
            return jsonResponse({ error: "Payment order status is temporarily unavailable." }, 503);
          }
          if (!reconciledOrder) {
            return jsonResponse({ error: "Payment order status is temporarily unavailable." }, 503);
          }
          return responseForExistingPaymentOrder(reconciledOrder, customer, plan, keyId, appliedCouponCode);
        }

        const internalOrderId = idGenerator();
        const reservation: PaymentOrderBinding = {
          id: internalOrderId,
          uid: customer.uid,
          plan_id: plan.id,
          amount_paise: expectedAmountPaise,
          currency: plan.currency,
          plan_duration_months: plan.durationMonths,
        };
        let orderReserved = false;
        try {
          orderReserved = await runPaymentOrderStatement(env.DB, `
            INSERT INTO payment_orders (
              id, idempotency_key, uid, plan_id, amount_paise, currency,
              status, payment_status, active_attempt, coupon_code, plan_duration_months
            ) VALUES (?, ?, ?, ?, ?, ?, 'creating', 'uncertain', 1, ?, ?)
          `, [
            internalOrderId,
            idempotencyKey,
            customer.uid,
            plan.id,
            expectedAmountPaise,
            plan.currency,
            appliedCouponCode,
            plan.durationMonths,
          ]);
        } catch {
          let racedOrder: PaymentOrderRow | null;
          try {
            racedOrder = await getPaymentOrderByIdempotencyKey(env.DB, idempotencyKey)
              ?? await getActivePaymentOrder(env.DB, customer.uid);
          } catch {
            console.error("Could not resolve payment order reservation race.");
            return jsonResponse({ error: "Payment orders are temporarily unavailable." }, 503);
          }
          if (racedOrder) {
            if (!paymentOrderMatchesRequest(racedOrder, customer, plan, appliedCouponCode)) {
              return jsonResponse({ error: "An earlier payment attempt for a different plan is unresolved." }, 409);
            }
            return responseForExistingPaymentOrder(racedOrder, customer, plan, keyId, appliedCouponCode);
          }
          console.error("Could not reserve payment order.");
          return jsonResponse({ error: "Payment orders are temporarily unavailable." }, 503);
        }
        if (!orderReserved) {
          console.error("Could not reserve payment order.");
          return jsonResponse({ error: "Payment orders are temporarily unavailable." }, 503);
        }

        const providerOrder = await createRazorpayOrder(
          fetchImpl,
          keyId,
          keySecret,
          internalOrderId,
          expectedAmountPaise,
          plan.currency,
        );
        if (providerOrder.kind === "unavailable") {
          try {
            await updatePaymentOrderStatus(env.DB, reservation, "creating", "uncertain");
            const uncertainOrder = {
              ...reservation,
              idempotency_key: idempotencyKey,
              razorpay_order_id: null,
            } as PaymentOrderRow;
            await updatePaymentAttemptState(env.DB, uncertainOrder, "uncertain");
          } catch {
            console.error("Could not record uncertain payment order state.");
          }
          return jsonResponse({ error: "The payment provider outcome is uncertain; retry later." }, 503);
        }

        return persistRazorpayOrderAndRespond(
          env.DB,
          reservation,
          customer,
          plan,
          keyId,
          "creating",
          providerOrder.order,
        );
      }

      if (pathname === customerPaymentOrderStatusPath) {
        if (request.method !== "GET") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }

        let customer: FirebaseCustomerIdentity;
        try {
          customer = await authenticateCustomer(request);
        } catch (error) {
          if (error instanceof FirebaseCustomerTokenError) {
            return jsonResponse({ error: "Firebase customer authentication failed." }, 401);
          }
          if (error instanceof FirebaseSigningKeyUnavailableError) {
            return jsonResponse({ error: "Customer authentication is temporarily unavailable." }, 503);
          }
          throw error;
        }

        if (!env.DB) {
          return jsonResponse({ error: "Payment status is temporarily unavailable." }, 503);
        }

        let activeOrder: PaymentOrderRow | null;
        try {
          activeOrder = await getActivePaymentOrder(env.DB, customer.uid);
          if (!activeOrder) {
            const legacyOrders = await getLegacyPaymentOrders(env.DB, customer.uid);
            if (legacyOrders.length > 1) {
              return jsonResponse({ error: "Earlier payment attempts require reconciliation." }, 409);
            }
            if (legacyOrders.length === 1) {
              const claimed = await claimLegacyPaymentOrder(env.DB, legacyOrders[0]);
              activeOrder = claimed
                ? await getPaymentOrderById(env.DB, legacyOrders[0].id)
                : await getActivePaymentOrder(env.DB, customer.uid);
              if (!activeOrder) {
                return jsonResponse({ error: "An earlier payment attempt is still being processed." }, 409);
              }
            }
          }
        } catch {
          console.error("Could not read the customer's payment status.");
          return jsonResponse({ error: "Payment status is temporarily unavailable." }, 503);
        }
        if (!activeOrder) {
          return jsonResponse({ attempt: null });
        }

        const keyId = getRazorpayKeyId(env);
        const keySecret = getRazorpayKeySecret(env);
        if (!keyId || !keySecret) {
          return jsonResponse({
            error: "Razorpay Test Mode credentials are not configured for this Worker.",
            code: "razorpay-test-credentials-missing",
          }, 503);
        }

        let reconciledOrder: PaymentOrderRow | null;
        try {
          reconciledOrder = await reconcilePaymentOrder(
            env.DB,
            activeOrder,
            keyId,
            keySecret,
            fetchImpl,
            idGenerator,
            true,
            now(),
            canUseTestKeyPaymentTimestamp(env, keyId),
          );
        } catch {
          console.error("Could not reconcile the customer's payment status.");
          return jsonResponse({ error: "Payment status is temporarily unavailable." }, 503);
        }
        if (!reconciledOrder) {
          return jsonResponse({ error: "Payment status is temporarily unavailable." }, 503);
        }
        if (reconciledOrder.active_attempt !== 1) {
          return jsonResponse({ attempt: null });
        }
        return jsonResponse({
          attempt: {
            planId: reconciledOrder.plan_id,
            orderId: reconciledOrder.razorpay_order_id,
            amount: reconciledOrder.amount_paise,
            currency: reconciledOrder.currency,
            status: paymentStatuses.has(reconciledOrder.payment_status)
              ? reconciledOrder.payment_status
              : "uncertain",
          },
        });
      }

      if (pathname === customerPaymentVerificationsPath) {
        if (request.method !== "POST") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }

        let customer: FirebaseCustomerIdentity;
        try {
          customer = await authenticateCustomer(request);
        } catch (error) {
          if (error instanceof FirebaseCustomerTokenError) {
            return jsonResponse({ error: "Firebase customer authentication failed." }, 401);
          }
          if (error instanceof FirebaseSigningKeyUnavailableError) {
            return jsonResponse({ error: "Customer authentication is temporarily unavailable." }, 503);
          }
          throw error;
        }

        const input = await readPaymentVerificationInput(request);
        if (!input) {
          return jsonResponse({ error: "Payment verification data is invalid." }, 400);
        }
        const keyId = getRazorpayKeyId(env);
        const keySecret = getRazorpayKeySecret(env);
        if (!keyId || !keySecret || !env.DB) {
          return jsonResponse({ error: "Payment verification is temporarily unavailable." }, 503);
        }

        let order: PaymentOrderRow | null;
        try {
          order = await getPaymentOrderByProviderId(env.DB, customer.uid, input.orderId);
        } catch {
          console.error("Could not read payment order for verification.");
          return jsonResponse({ error: "Payment verification is temporarily unavailable." }, 503);
        }
        if (!order) {
          return jsonResponse({ error: "Payment order was not found for this customer." }, 404);
        }
        if (!await verifyCheckoutSignature(keySecret, input.orderId, input.paymentId, input.signature)) {
          return jsonResponse({ error: "Payment signature verification failed." }, 400);
        }

        const payment = await fetchRazorpayPayment(
          fetchImpl,
          keyId,
          keySecret,
          input.paymentId,
          now(),
        );
        if (!payment) {
          return jsonResponse({ error: "Payment status is temporarily unavailable." }, 503);
        }
        if (payment.order_id !== order.razorpay_order_id
          || payment.amount !== order.amount_paise
          || payment.currency !== order.currency) {
          return jsonResponse({ error: "Payment does not match the stored order." }, 409);
        }

        try {
          if (payment.status === "refunded"
            || (payment.amountRefunded !== undefined && payment.amountRefunded > 0)) {
            const refunds = await fetchRazorpayPaymentRefunds(
              fetchImpl,
              keyId,
              keySecret,
              payment.id,
            );
            if (!refunds) {
              return jsonResponse({ error: "Refund status is temporarily unavailable." }, 503);
            }
            const committed = await commitProcessedRefunds(
              env.DB,
              order,
              payment,
              refunds,
              undefined,
              true,
            );
            if (!committed) {
              return jsonResponse({ error: "Refund status could not be confirmed." }, 409);
            }
            return jsonResponse({
              status: payment.amountRefunded === order.amount_paise
                ? "refunded"
                : "partially_refunded",
            });
          }
          if (payment.status === "captured" && payment.captured) {
            const committed = await commitCapturedPayment(
              env.DB,
              order,
              withTestCaptureTimestamp(payment, canUseTestKeyPaymentTimestamp(env, keyId)),
              idGenerator,
            );
            if (!committed) {
              return jsonResponse({ error: "Payment could not be confirmed." }, 409);
            }
            return jsonResponse({ status: "verified" });
          }
          const nextStatus = payment.status === "failed"
            ? "failed"
            : payment.status === "authorized" || payment.status === "created"
              ? "payment_pending"
              : "uncertain";
          await updatePaymentAttemptState(env.DB, order, nextStatus);
          return jsonResponse({ status: nextStatus });
        } catch {
          console.error("Could not persist verified payment status.");
          return jsonResponse({ error: "Payment verification is temporarily unavailable." }, 503);
        }
      }

      if (pathname === razorpayWebhookPath) {
        if (request.method !== "POST") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }
        if (!env.DB || !getRazorpayKeyId(env)
          || typeof env.RAZORPAY_WEBHOOK_SECRET !== "string"
          || env.RAZORPAY_WEBHOOK_SECRET.length === 0) {
          return jsonResponse({ error: "Webhook processing is temporarily unavailable." }, 503);
        }

        const eventId = request.headers.get("x-razorpay-event-id");
        const signature = request.headers.get("x-razorpay-signature");
        if (!eventId || eventId.length > 128 || !/^[A-Za-z0-9_-]+$/.test(eventId)
          || !signature || !razorpaySignaturePattern.test(signature)) {
          return jsonResponse({ error: "Webhook authentication failed." }, 400);
        }
        const body = await readLimitedBody(request, maxWebhookBodyLength);
        if (!body || body.length === 0) {
          return jsonResponse({ error: "Webhook payload is invalid." }, 400);
        }
        if (!await verifyWebhookSignature(env.RAZORPAY_WEBHOOK_SECRET, body, signature)) {
          return jsonResponse({ error: "Webhook authentication failed." }, 400);
        }

        let payload: unknown;
        try {
          payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
        } catch {
          return jsonResponse({ error: "Webhook payload is invalid." }, 400);
        }
        if (!isRecord(payload) || typeof payload.event !== "string") {
          return jsonResponse({ error: "Webhook payload is invalid." }, 400);
        }

        const eventType = payload.event;
        const providerCaptureTimeMs = eventType === "payment.captured"
          ? parseProviderCaptureTimeMs(payload.created_at, now())
          : undefined;
        if (eventType === "payment.captured" && providerCaptureTimeMs === null) {
          return jsonResponse({ error: "Webhook capture timestamp is invalid." }, 400);
        }
        if (!["payment.captured", "payment.failed", "payment.authorized", "refund.processed"].includes(eventType)) {
          try {
            await runPaymentBatch(env.DB, addWebhookEventStatement(env.DB, eventId, eventType));
            return jsonResponse({ received: true });
          } catch {
            console.error("Could not store webhook event.");
            return jsonResponse({ error: "Webhook processing is temporarily unavailable." }, 503);
          }
        }
        if (!isRecord(payload.payload)
          || !isRecord(payload.payload.payment)
          || !isRecord(payload.payload.payment.entity)) {
          return jsonResponse({ error: "Webhook payload is invalid." }, 400);
        }
        const providerPayment = payload.payload.payment.entity;
        if (typeof providerPayment.id !== "string"
          || !razorpayPaymentIdPattern.test(providerPayment.id)
          || typeof providerPayment.order_id !== "string"
          || !razorpayOrderIdPattern.test(providerPayment.order_id)
          || !Number.isSafeInteger(providerPayment.amount)
          || typeof providerPayment.currency !== "string"
          || !["created", "authorized", "captured", "failed", "refunded"].includes(String(providerPayment.status))
          || typeof providerPayment.captured !== "boolean") {
          return jsonResponse({ error: "Webhook payload is invalid." }, 400);
        }
        let providerRefund: RazorpayRefundSummary | null = null;
        if (eventType === "refund.processed") {
          if (!isRecord(payload.payload.refund)
            || !isRecord(payload.payload.refund.entity)) {
            return jsonResponse({ error: "Webhook payload is invalid." }, 400);
          }
          providerRefund = parseRazorpayRefund(payload.payload.refund.entity);
          if (!providerRefund
            || providerRefund.status !== "processed"
            || providerRefund.payment_id !== providerPayment.id) {
            return jsonResponse({ error: "Webhook payload is invalid." }, 400);
          }
          const amountRefunded = providerPayment.amount_refunded;
          const refundStatus = providerPayment.refund_status;
          if (!Number.isSafeInteger(amountRefunded)
            || Number(amountRefunded) < providerRefund.amount
            || Number(amountRefunded) > Number(providerPayment.amount)
            || (Number(amountRefunded) === Number(providerPayment.amount)
              ? refundStatus !== "full"
              : refundStatus !== "partial")) {
            return jsonResponse({ error: "Webhook refund state is invalid." }, 400);
          }
        }

        let order: PaymentOrderRow | null;
        try {
          order = await getPaymentOrderByProviderId(env.DB, null, providerPayment.order_id);
        } catch {
          console.error("Could not read payment order for webhook.");
          return jsonResponse({ error: "Webhook processing is temporarily unavailable." }, 503);
        }
        if (!order) {
          return jsonResponse({ error: "Payment order is not yet available for reconciliation." }, 503);
        }

        const payment: RazorpayPaymentSummary = {
          id: providerPayment.id,
          order_id: providerPayment.order_id,
          amount: Number(providerPayment.amount),
          currency: providerPayment.currency,
          status: String(providerPayment.status),
          captured: providerPayment.captured,
          providerCaptureTimeMs: providerCaptureTimeMs ?? undefined,
          amountRefunded: Number.isSafeInteger(providerPayment.amount_refunded)
            ? Number(providerPayment.amount_refunded)
            : undefined,
          refundStatus: providerPayment.refund_status === "partial"
            || providerPayment.refund_status === "full"
            || providerPayment.refund_status === null
            ? providerPayment.refund_status
            : undefined,
        };
        const eventMatchesPayment = eventType === "payment.captured"
          ? payment.status === "captured" && payment.captured
          : eventType === "refund.processed"
            ? (payment.status === "captured" || payment.status === "refunded")
              && payment.captured
            : eventType === "payment.failed"
              ? payment.status === "failed" && !payment.captured
              : payment.status === "authorized" && !payment.captured;
        if (!eventMatchesPayment) {
          return jsonResponse({ error: "Webhook event does not match its payment state." }, 409);
        }
        try {
          const eventWasRecorded = await hasWebhookEvent(env.DB, eventId);
          if (eventType !== "refund.processed"
            && eventType !== "payment.captured"
            && eventWasRecorded) {
            return jsonResponse({ received: true, duplicate: true });
          }
          if (eventType === "payment.captured") {
            const committed = await commitCapturedPayment(
              env.DB,
              order,
              payment,
              idGenerator,
              { id: eventId, type: eventType },
            );
            if (!committed) {
              return jsonResponse({ error: "Webhook payment does not match its stored order." }, 409);
            }
          } else if (eventType === "refund.processed" && providerRefund) {
            const committed = await commitProcessedRefunds(
              env.DB,
              order,
              payment,
              [providerRefund],
              { id: eventId, type: eventType },
            );
            if (!committed) {
              return jsonResponse({ error: "Webhook refund does not match its stored payment." }, 409);
            }
          } else {
            const nextStatus = eventType === "payment.failed" ? "failed" : "payment_pending";
            await updatePaymentAttemptState(
              env.DB,
              order,
              nextStatus,
              { id: eventId, type: eventType },
            );
          }
          return jsonResponse(eventWasRecorded
            ? { received: true, duplicate: true }
            : { received: true });
        } catch {
          console.error("Could not reconcile Razorpay webhook.");
          return jsonResponse({ error: "Webhook processing is temporarily unavailable." }, 503);
        }
      }

      if (pathname === customerEntitlementsPath) {
        if (request.method !== "GET") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }

        let customer: FirebaseCustomerIdentity;
        try {
          customer = await authenticateCustomer(request);
        } catch (error) {
          if (error instanceof FirebaseCustomerTokenError) {
            return jsonResponse({ error: "Firebase customer authentication failed." }, 401);
          }
          if (error instanceof FirebaseSigningKeyUnavailableError) {
            return jsonResponse({ error: "Customer authentication is temporarily unavailable." }, 503);
          }
          throw error;
        }

        if (!env.DB) {
          return jsonResponse({ error: "Customer entitlements are temporarily unavailable." }, 503);
        }

        const now = Date.now();
        try {
          const result = await env.DB.prepare(`
            SELECT plan_id, starts_at_ms, expires_at_ms
            FROM customer_entitlements AS entitlement
            WHERE entitlement.uid = ?
              AND NOT EXISTS (
                SELECT 1
                FROM customer_account_status AS account
                WHERE account.uid = entitlement.uid
                  AND account.status IN ('suspended', 'delete_requested')
              )
              AND status = 'active'
              AND starts_at_ms <= ?
              AND (expires_at_ms IS NULL OR expires_at_ms > ?)
              AND source IN ('razorpay', 'private_free_code')
            ORDER BY expires_at_ms DESC
          `).bind(customer.uid, now, now).all<CustomerEntitlementRow>();

          const entitlements = result.results
            .filter((row) => (row.plan_id === "lifetime"
                || customerPlans.some((plan) => plan.id === row.plan_id))
              && Number.isSafeInteger(row.starts_at_ms)
              && row.starts_at_ms <= now
              && (row.expires_at_ms === null
                || (Number.isSafeInteger(row.expires_at_ms) && row.expires_at_ms > now)))
            .map((row) => ({
              planId: row.plan_id,
              startsAt: row.starts_at_ms,
              expiresAt: row.expires_at_ms,
            }));
          return jsonResponse({ entitlements });
        } catch {
          console.error("Customer entitlement lookup failed.");
          return jsonResponse({ error: "Customer entitlements are temporarily unavailable." }, 503);
        }
      }

      if (pathname === customerFreeTrialPath) {
        if (request.method !== "GET") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }

        let customer: FirebaseCustomerIdentity;
        try {
          customer = await authenticateCustomer(request);
        } catch (error) {
          if (error instanceof FirebaseCustomerTokenError) {
            return jsonResponse({ error: "Firebase customer authentication failed." }, 401);
          }
          if (error instanceof FirebaseSigningKeyUnavailableError) {
            return jsonResponse({ error: "Customer authentication is temporarily unavailable." }, 503);
          }
          throw error;
        }

        if (!env.DB) {
          return jsonResponse({ error: "Free trial access is temporarily unavailable." }, 503);
        }
        try {
          const account = await env.DB.prepare(`
            SELECT status
            FROM customer_account_status
            WHERE uid = ?
          `).bind(customer.uid).all<{ status: string }>();
          if (account.results.some((row) => row.status === "suspended" || row.status === "delete_requested")) {
            return jsonResponse({ error: "This account cannot access JUDO." }, 403);
          }
          const settings = await readFreeTrialSettings(env.DB);
          if (!settings) {
            return jsonResponse({ error: "Free trial access is temporarily unavailable." }, 503);
          }
          return jsonResponse(settings);
        } catch {
          return jsonResponse({ error: "Free trial access is temporarily unavailable." }, 503);
        }
      }

      if (pathname === customerGameCardsPath) {
        if (request.method !== "GET") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }
        const requestedAccessTypes = new URL(request.url).searchParams.getAll("accessType");
        if (requestedAccessTypes.length > 1
          || requestedAccessTypes.some((accessType) => accessType !== "trial")) {
          return jsonResponse({ error: "Requested game access type is invalid." }, 400);
        }
        const requestsTrial = requestedAccessTypes.length === 1;

        let customer: FirebaseCustomerIdentity;
        try {
          customer = await authenticateCustomer(request);
        } catch (error) {
          if (error instanceof FirebaseCustomerTokenError) {
            return jsonResponse({ error: "Firebase customer authentication failed." }, 401);
          }
          if (error instanceof FirebaseSigningKeyUnavailableError) {
            return jsonResponse({ error: "Customer authentication is temporarily unavailable." }, 503);
          }
          throw error;
        }

        if (!env.DB) {
          return jsonResponse({ error: "Game cards are temporarily unavailable." }, 503);
        }
        try {
          if (!await hasCustomerPolicyConsent(env.DB, customer.uid)) {
            return jsonResponse({ error: "Accept the current JUDO policies before playing JUDO." }, 428);
          }
          const account = await env.DB.prepare(`
            SELECT status
            FROM customer_account_status
            WHERE uid = ?
          `).bind(customer.uid).all<{ status: string }>();
          if (account.results.some((row) => row.status === "suspended" || row.status === "delete_requested")) {
            return jsonResponse({ error: "This account cannot access JUDO." }, 403);
          }

          const currentTime = now();
          const entitlementRows = await env.DB.prepare(`
            SELECT plan_id
            FROM customer_entitlements
            WHERE uid = ?
              AND status = 'active'
              AND starts_at_ms <= ?
              AND (expires_at_ms IS NULL OR expires_at_ms > ?)
              AND source IN ('razorpay', 'private_free_code')
            LIMIT 1
          `).bind(customer.uid, currentTime, currentTime).all<{ plan_id: string }>();
          const paidEntitlement = entitlementRows.results.find((row) => (
            row.plan_id === "lifetime"
            || customerPlans.some((plan) => plan.id === row.plan_id)
          ));
          const hasPaidEntitlement = Boolean(paidEntitlement);

          const state = await readTrialGameCardState(env.DB);
          if (!state) {
            return jsonResponse({ error: "Game cards are temporarily unavailable." }, 503);
          }
          if (state.cards.length === 0) {
            return jsonResponse({ error: "No active game cards are published." }, 503);
          }
          if (hasPaidEntitlement && !requestsTrial) {
            const planId = paidEntitlement?.plan_id;
            if (!planId) {
              return jsonResponse({ error: "Subscription player settings are temporarily unavailable." }, 503);
            }
            if (planId === "lifetime") {
              return jsonResponse({
                cards: state.cards,
                accessType: "subscription",
                planId,
                cardLimit: null,
                maxPlayers: 20,
              });
            }
            const planResult = await env.DB.prepare(`
              SELECT max_players
              FROM subscription_plans
              WHERE id = ?
            `).bind(planId).all<{ max_players: number }>();
            const maxPlayers = planResult.results[0]?.max_players;
            if (!Number.isSafeInteger(maxPlayers) || maxPlayers < 2 || maxPlayers > 20) {
              return jsonResponse({ error: "Subscription player settings are temporarily unavailable." }, 503);
            }
            return jsonResponse({
              cards: state.cards,
              accessType: "subscription",
              planId,
              cardLimit: null,
              maxPlayers,
            });
          }
          if (!state.published.enabled) {
            return jsonResponse({ error: "A subscription is required to play online." }, 403);
          }
          if (!isPublishedTrialSelectionReady(state)) {
            return jsonResponse({ error: "Trial game cards are not configured correctly." }, 503);
          }
          const cardsById = new Map(state.cards.map((card) => [card.id, card]));
          const selectedCards = state.published.selectedCardIds.map((id) => cardsById.get(id));
          if (selectedCards.some((card) => !card)) {
            return jsonResponse({ error: "Trial game cards are temporarily unavailable." }, 503);
          }
          return jsonResponse({
            cards: selectedCards,
            accessType: "trial",
            planId: "free-trial",
            cardLimit: state.published.cardLimit,
            maxPlayers: state.published.maxPlayers,
          });
        } catch {
          console.error("Customer game-card lookup failed.");
          return jsonResponse({ error: "Game cards are temporarily unavailable." }, 503);
        }
      }

      if (pathname === customerReviewLifecyclePath) {
        if (request.method !== "POST") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }

        let customer: FirebaseCustomerIdentity;
        try {
          customer = await authenticateCustomer(request);
        } catch (error) {
          if (error instanceof FirebaseCustomerTokenError) {
            return jsonResponse({ error: "Firebase customer authentication failed." }, 401);
          }
          if (error instanceof FirebaseSigningKeyUnavailableError) {
            return jsonResponse({ error: "Customer authentication is temporarily unavailable." }, 503);
          }
          throw error;
        }

        if (!env.DB) {
          return jsonResponse({ error: "Customer review status is temporarily unavailable." }, 503);
        }
        const lifecycleInput = await readCustomerReviewLifecycleInput(request, customer.email);
        if (!lifecycleInput) {
          return jsonResponse({ error: "The review journey status could not be saved." }, 400);
        }

        try {
          if (!env.DB.batch) {
            throw new Error("Review journey status requires atomic database writes.");
          }
          if (lifecycleInput.action === "complete") {
            const completedAtMs = now();
            await env.DB.batch([
              env.DB.prepare(`
                INSERT INTO customer_review_game_completions (
                  uid, game_id, access_type, plan_id, reviewer_name,
                  players_count, rounds_played, cards_completed, completed_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
                ON CONFLICT(uid, game_id) DO NOTHING
              `).bind(
                customer.uid,
                lifecycleInput.gameId,
                lifecycleInput.accessType,
                lifecycleInput.planId,
                lifecycleInput.reviewerName,
                lifecycleInput.playersCount,
                lifecycleInput.roundsPlayed,
                lifecycleInput.cardsCompleted,
              ),
              env.DB.prepare(`
                INSERT INTO customer_first_game_reviews (
                  uid, customer_email, reviewer_name, access_type, plan_id,
                  players_count, rounds_played, cards_completed, game_id,
                  completed_games_count
                )
                SELECT ?, ?, completion.reviewer_name, completion.access_type,
                  completion.plan_id, completion.players_count,
                  completion.rounds_played, completion.cards_completed,
                  completion.game_id, 1
                FROM customer_review_game_completions AS completion
                WHERE completion.uid = ? AND completion.game_id = ?
                  AND completion.lifecycle_applied = 0
                ON CONFLICT(uid) DO UPDATE SET
                  customer_email = excluded.customer_email,
                  reviewer_name = excluded.reviewer_name,
                  access_type = excluded.access_type,
                  plan_id = excluded.plan_id,
                  players_count = excluded.players_count,
                  rounds_played = excluded.rounds_played,
                  cards_completed = excluded.cards_completed,
                  game_id = excluded.game_id,
                  completed_games_count = customer_first_game_reviews.completed_games_count + 1
                WHERE EXISTS (
                  SELECT 1 FROM customer_review_game_completions AS completion
                  WHERE completion.uid = ? AND completion.game_id = ?
                    AND completion.lifecycle_applied = 0
                )
              `).bind(
                customer.uid,
                customer.email,
                customer.uid,
                lifecycleInput.gameId,
                customer.uid,
                lifecycleInput.gameId,
              ),
              env.DB.prepare(`
                UPDATE customer_review_game_completions
                SET lifecycle_applied = 1,
                  completed_games_count_at_completion = (
                    SELECT completed_games_count
                    FROM customer_first_game_reviews
                    WHERE uid = customer_review_game_completions.uid
                  )
                WHERE uid = ? AND game_id = ? AND lifecycle_applied = 0
                  AND EXISTS (
                    SELECT 1 FROM customer_first_game_reviews
                    WHERE uid = customer_review_game_completions.uid
                  )
              `).bind(customer.uid, lifecycleInput.gameId),
              env.DB.prepare(`
                UPDATE customer_first_game_reviews
                SET pending_prompt_game_id = ?,
                  prompt_lease_expires_at_ms = ?,
                  current_prompt_number = review_submission_count + 1,
                  last_review_prompt_at = datetime('now'),
                  review_request_count = review_request_count + 1,
                  status = 'pending',
                  dismissed_at = NULL,
                  journey_status = CASE
                    WHEN review_submission_count = 0 THEN 'first_pending'
                    ELSE 'second_pending'
                  END
                WHERE uid = ?
                  AND review_journey_completed = 0
                  AND (pending_prompt_game_id IS NULL
                    OR prompt_lease_expires_at_ms IS NULL
                    OR prompt_lease_expires_at_ms <= ?)
                  AND (
                    review_submission_count = 0
                    OR (
                      review_submission_count = 1
                      AND first_review_rating <= 3
                      AND next_review_eligible_game_count IS NOT NULL
                      AND completed_games_count >= next_review_eligible_game_count
                    )
                  )
                  AND EXISTS (
                    SELECT 1 FROM customer_review_game_completions AS completion
                    WHERE completion.uid = ? AND completion.game_id = ?
                      AND completion.prompt_evaluated = 0
                  )
              `).bind(
                lifecycleInput.gameId,
                completedAtMs + customerReviewPromptLeaseMs,
                customer.uid,
                completedAtMs,
                customer.uid,
                lifecycleInput.gameId,
              ),
              env.DB.prepare(`
                UPDATE customer_review_game_completions
                SET prompt_evaluated = 1
                WHERE uid = ? AND game_id = ? AND prompt_evaluated = 0
              `).bind(customer.uid, lifecycleInput.gameId),
            ]);
          } else {
            const [dismissalResult] = await env.DB.batch([
              env.DB.prepare(`
                UPDATE customer_first_game_reviews
                SET status = 'dismissed',
                  dismissed_at = datetime('now'),
                  journey_status = CASE
                    WHEN current_prompt_number = 1 THEN 'first_dismissed'
                    ELSE 'second_dismissed'
                  END,
                  pending_prompt_game_id = NULL,
                  prompt_lease_expires_at_ms = NULL,
                  current_prompt_number = NULL
                WHERE uid = ? AND pending_prompt_game_id = ?
                  AND current_prompt_number IN (1, 2)
                  AND review_journey_completed = 0
              `).bind(customer.uid, lifecycleInput.promptGameId),
            ]);
            if (dismissalResult?.meta?.changes !== 1) {
              const [review, lifecycle] = await Promise.all([
                readCustomerReviewByUid(env.DB, customer.uid),
                readCustomerFirstGameReviewByUid(env.DB, customer.uid),
              ]);
              return jsonResponse({
                error: "This review request is no longer active. Refresh and try again.",
                ...serializeCustomerReviewStatus(review, lifecycle),
              }, 409);
            }
          }

          const [review, lifecycle] = await Promise.all([
            readCustomerReviewByUid(env.DB, customer.uid),
            readCustomerFirstGameReviewByUid(env.DB, customer.uid),
          ]);
          const shouldPrompt = lifecycleInput.action === "complete"
            && lifecycle?.pending_prompt_game_id === lifecycleInput.gameId
            && lifecycle.current_prompt_number === lifecycle.review_submission_count + 1;
          return jsonResponse(serializeCustomerReviewStatus(review, lifecycle, {
            shouldPrompt,
            promptGameId: shouldPrompt ? lifecycleInput.gameId : null,
          }));
        } catch {
          console.error("Customer review journey status update failed.");
          return jsonResponse({ error: "Customer review status is temporarily unavailable." }, 503);
        }
      }

      if (pathname === customerReviewPath) {
        if (request.method !== "GET" && request.method !== "POST") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }

        let customer: FirebaseCustomerIdentity;
        try {
          customer = await authenticateCustomer(request);
        } catch (error) {
          if (error instanceof FirebaseCustomerTokenError) {
            return jsonResponse({ error: "Firebase customer authentication failed." }, 401);
          }
          if (error instanceof FirebaseSigningKeyUnavailableError) {
            return jsonResponse({ error: "Customer authentication is temporarily unavailable." }, 503);
          }
          throw error;
        }

        if (!env.DB) {
          return jsonResponse({ error: "Customer reviews are temporarily unavailable." }, 503);
        }

        if (request.method === "GET") {
          try {
            const [review, lifecycle] = await Promise.all([
              readCustomerReviewByUid(env.DB, customer.uid),
              readCustomerFirstGameReviewByUid(env.DB, customer.uid),
            ]);
            return jsonResponse(serializeCustomerReviewStatus(review, lifecycle));
          } catch {
            console.error("Customer review lookup failed.");
            return jsonResponse({ error: "Customer reviews are temporarily unavailable." }, 503);
          }
        }

        const reviewInput = await readCustomerReviewInput(request, customer.email);
        if (!reviewInput) {
          return jsonResponse({ error: "Choose a reaction between 1 and 5 and valid review text." }, 400);
        }

        try {
          const lifecycle = await readCustomerFirstGameReviewByUid(env.DB, customer.uid);
          if (!lifecycle
            || lifecycle.pending_prompt_game_id !== reviewInput.promptGameId
            || lifecycle.current_prompt_number !== lifecycle.review_submission_count + 1
            || lifecycle.review_journey_completed === 1) {
            const [existing, currentLifecycle] = await Promise.all([
              readCustomerReviewByUid(env.DB, customer.uid),
              readCustomerFirstGameReviewByUid(env.DB, customer.uid),
            ]);
            return jsonResponse({
              error: currentLifecycle?.review_journey_completed === 1
                ? "Your review journey is already complete."
                : "This review request is no longer active.",
              alreadySubmitted: Boolean(existing),
              ...serializeCustomerReviewStatus(existing, currentLifecycle),
            }, 409);
          }
          const reviewId = `rev_${idGenerator()}`;
          const createdAtMs = now();
          if (!env.DB.batch) {
            throw new Error("Customer review notifications require atomic database writes.");
          }
          const [insertResult, updateResult] = await env.DB.batch([
            env.DB.prepare(`
              INSERT INTO customer_reviews (
                id, uid, submission_number, customer_email, reviewer_name, rating, comment,
                players_count, rounds_played, cards_completed, access_type, plan_id,
                game_id, completed_games_count_at_submission
              )
              SELECT ?, first_game.uid, first_game.review_submission_count + 1,
                ?, ?, ?, ?, completion.players_count, completion.rounds_played,
                completion.cards_completed, completion.access_type, completion.plan_id,
                completion.game_id, first_game.completed_games_count
              FROM customer_first_game_reviews AS first_game
              JOIN customer_review_game_completions AS completion
                ON completion.uid = first_game.uid
                AND completion.game_id = first_game.pending_prompt_game_id
              WHERE first_game.uid = ?
                AND first_game.pending_prompt_game_id = ?
                AND first_game.current_prompt_number = first_game.review_submission_count + 1
                AND first_game.review_journey_completed = 0
                AND first_game.review_submission_count < 2
              ON CONFLICT(uid, submission_number) DO NOTHING
            `).bind(
              reviewId,
              customer.email,
              reviewInput.reviewerName,
              reviewInput.rating,
              reviewInput.comment,
              customer.uid,
              reviewInput.promptGameId,
            ),
            env.DB.prepare(`
              UPDATE customer_first_game_reviews
              SET review_submission_count = review_submission_count + 1,
                first_review_rating = CASE
                  WHEN review_submission_count = 0 THEN ?
                  ELSE first_review_rating
                END,
                second_review_rating = CASE
                  WHEN review_submission_count = 1 THEN ?
                  ELSE second_review_rating
                END,
                first_review_submitted_at = CASE
                  WHEN review_submission_count = 0 THEN datetime('now')
                  ELSE first_review_submitted_at
                END,
                second_review_submitted_at = CASE
                  WHEN review_submission_count = 1 THEN datetime('now')
                  ELSE second_review_submitted_at
                END,
                review_journey_completed = CASE
                  WHEN review_submission_count = 0 AND ? < 4 THEN 0
                  ELSE 1
                END,
                journey_status = CASE
                  WHEN review_submission_count = 0 AND ? < 4 THEN 'waiting_second'
                  ELSE 'completed'
                END,
                next_review_eligible_game_count = CASE
                  WHEN review_submission_count = 0 AND ? < 4
                    THEN completed_games_count + 3
                  ELSE NULL
                END,
                status = 'submitted',
                review_submitted_at = datetime('now'),
                pending_prompt_game_id = NULL,
                prompt_lease_expires_at_ms = NULL,
                current_prompt_number = NULL,
                dismissed_at = NULL
              WHERE uid = ? AND pending_prompt_game_id = ?
                AND current_prompt_number = review_submission_count + 1
                AND review_journey_completed = 0
                AND review_submission_count < 2
                AND EXISTS (SELECT 1 FROM customer_reviews WHERE id = ? AND uid = ?)
            `).bind(
              reviewInput.rating,
              reviewInput.rating,
              reviewInput.rating,
              reviewInput.rating,
              reviewInput.rating,
              customer.uid,
              reviewInput.promptGameId,
              reviewId,
              customer.uid,
            ),
            env.DB.prepare(`
              INSERT INTO admin_notification_events
                (id, dedupe_key, type, title, message, target_page, target_id, created_at_ms)
              SELECT ?, ?, 'new_review', 'New customer review',
                     'A customer submitted a JUDO review.', 'reviews', ?, ?
              WHERE EXISTS (
                SELECT 1 FROM customer_reviews WHERE id = ? AND uid = ?
              )
            `).bind(
              crypto.randomUUID(),
              `review:${reviewId}`,
              reviewId,
              createdAtMs,
              reviewId,
              customer.uid,
            ),
          ]);
          const existing = await readCustomerReviewByUid(env.DB, customer.uid);
          const currentLifecycle = await readCustomerFirstGameReviewByUid(env.DB, customer.uid);
          if (insertResult?.meta?.changes !== 1) {
            return jsonResponse({
              error: "This review request has already been submitted.",
              alreadySubmitted: true,
              ...serializeCustomerReviewStatus(existing, currentLifecycle),
            }, 409);
          }
          if (updateResult?.meta?.changes !== 1) {
            throw new Error("The review journey could not be updated after submission.");
          }

          return jsonResponse({
            ...serializeCustomerReviewStatus(existing, currentLifecycle),
            submitted: true,
            review: existing ? serializeCustomerReview(existing) : null,
          }, 201);
        } catch {
          console.error("Customer review submission failed.");
          return jsonResponse({ error: "Customer reviews are temporarily unavailable." }, 503);
        }
      }

      if (pathname === customerPolicyConsentPath) {
        if (request.method !== "GET" && request.method !== "POST") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }
        let customer: FirebaseCustomerIdentity;
        try {
          customer = await authenticateCustomer(request);
        } catch (error) {
          if (error instanceof FirebaseCustomerTokenError) {
            return jsonResponse({ error: "Firebase customer authentication failed." }, 401);
          }
          if (error instanceof FirebaseSigningKeyUnavailableError) {
            return jsonResponse({ error: "Customer authentication is temporarily unavailable." }, 503);
          }
          throw error;
        }
        if (!customer.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email)) {
          return jsonResponse({ error: "A verified customer email is required to record policy consent." }, 403);
        }
        if (!env.DB) {
          return jsonResponse({ error: "Policy consent is temporarily unavailable." }, 503);
        }

        try {
          if (request.method === "GET") {
            const currentResult = await env.DB.prepare(`
              SELECT policy_digest, policy_versions_json
              FROM customer_policy_current
              WHERE id = 1
              LIMIT 1
            `).bind().all<{
              policy_digest: string;
              policy_versions_json: string;
            }>();
            const current = currentResult.results[0];
            let row: {
              customer_email: string;
              policy_digest: string;
              policy_versions_json: string;
              accepted_at: string;
            } | null = null;
            if (current) {
              const result = await env.DB.prepare(`
                  SELECT customer_email, policy_digest, policy_versions_json, accepted_at
                  FROM customer_policy_consents
                  WHERE uid = ? AND policy_digest = ?
                  ORDER BY accepted_at_ms DESC, id DESC
                  LIMIT 1
                `).bind(customer.uid, current.policy_digest).all<{
                  customer_email: string;
                  policy_digest: string;
                  policy_versions_json: string;
                  accepted_at: string;
                }>();
              row = result.results[0] ?? null;
            }
            return jsonResponse({
              currentPolicyDigest: current?.policy_digest ?? null,
              currentPolicyVersions: current ? JSON.parse(current.policy_versions_json) : null,
              acceptance: row ? {
                customerEmail: row.customer_email,
                policyDigest: row.policy_digest,
                policyVersions: JSON.parse(row.policy_versions_json),
                acceptedAt: row.accepted_at,
              } : null,
            });
          }

          const consent = await readCustomerPolicyConsentInput(request);
          if (!consent) {
            return jsonResponse({ error: "The current policy agreement details are invalid." }, 400);
          }
          const currentResult = await env.DB.prepare(`
            SELECT policy_digest, policy_versions_json
            FROM customer_policy_current
            WHERE id = 1
            LIMIT 1
          `).bind().all<{
            policy_digest: string;
            policy_versions_json: string;
          }>();
          const current = currentResult.results[0];
          if (!current) {
            return jsonResponse({ error: "Current policy versions have not been synchronized." }, 503);
          }
          const currentVersions = JSON.parse(current.policy_versions_json) as CustomerPolicyConsentInput["policyVersions"];
          if (consent.policyDigest !== current.policy_digest
            || (["terms", "privacy", "community", "refund"] as const)
              .some((key) => consent.policyVersions[key] !== currentVersions[key])) {
            return jsonResponse({ error: "The published policies changed. Refresh and review the current versions." }, 409);
          }
          const acceptedAtMs = now();
          const insert = env.DB.prepare(`
            INSERT INTO customer_policy_consents
              (id, uid, customer_email, policy_digest, policy_versions_json, accepted_at_ms)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(uid, policy_digest) DO NOTHING
          `).bind(
            idGenerator(),
            customer.uid,
            customer.email,
            consent.policyDigest,
            JSON.stringify(consent.policyVersions),
            acceptedAtMs,
          );
          if (!insert.run) {
            throw new Error("D1 does not support policy consent writes.");
          }
          await insert.run();
          const result = await env.DB.prepare(`
            SELECT customer_email, policy_digest, policy_versions_json, accepted_at
            FROM customer_policy_consents
            WHERE uid = ? AND policy_digest = ?
            LIMIT 1
          `).bind(customer.uid, consent.policyDigest).all<{
            customer_email: string;
            policy_digest: string;
            policy_versions_json: string;
            accepted_at: string;
          }>();
          const row = result.results[0];
          if (!row) {
            throw new Error("Policy agreement could not be confirmed.");
          }
          return jsonResponse({
            recorded: true,
            acceptance: {
              customerEmail: row.customer_email,
              policyDigest: row.policy_digest,
              policyVersions: JSON.parse(row.policy_versions_json),
              acceptedAt: row.accepted_at,
            },
          }, 201);
        } catch {
          console.error("Customer policy consent could not be read or recorded.");
          return jsonResponse({ error: "Policy consent is temporarily unavailable." }, 503);
        }
      }

      if (pathname === customerSupportMessagesPath) {
        if (request.method !== "POST") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }

        if (!env.DB) {
          return jsonResponse({ error: "Support messages are temporarily unavailable." }, 503);
        }
        const messageInput = await readCustomerSupportMessageInput(request);
        if (!messageInput) {
          return jsonResponse({ error: "Enter a name, valid email address, category, subject, and message using the available character limits." }, 400);
        }

        let customerUid: string | null = null;
        let customerEmail = messageInput.customerEmail;
        if (request.headers.has("authorization")) {
          try {
            const customer = await authenticateCustomer(request);
            customerUid = customer.uid;
            customerEmail = customer.email;
          } catch (error) {
            if (error instanceof FirebaseCustomerTokenError) {
              return jsonResponse({ error: "Firebase customer authentication failed." }, 401);
            }
            if (error instanceof FirebaseSigningKeyUnavailableError) {
              return jsonResponse({ error: "Customer authentication is temporarily unavailable." }, 503);
            }
            throw error;
          }
        }

        try {
          if (!env.DB.batch) {
            throw new Error("Support message notifications require atomic database writes.");
          }
          const messageId = crypto.randomUUID();
          const createdAtMs = now();
          const windowStartedAtMs = Math.floor(createdAtMs / 3_600_000) * 3_600_000;
          const emailRateKey = await hashSupportRateKey(`email:${customerEmail.toLowerCase()}`);
          const clientIp = request.headers.get("CF-Connecting-IP")?.trim() ?? "";
          const ipRateKey = clientIp && clientIp.length <= 64
            ? await hashSupportRateKey(`ip:${clientIp}`)
            : "";
          const results = await env.DB.batch([
            env.DB.prepare(`
              DELETE FROM customer_support_rate_limits
              WHERE window_started_at_ms < ?
            `).bind(windowStartedAtMs - 86_400_000),
            env.DB.prepare(`
              INSERT INTO customer_support_messages
                  (id, uid, customer_name, customer_email, category, subject, message, updated_at_ms, updated_at)
                SELECT ?, ?, ?, ?, ?, ?, ?, ?, datetime('now')
              WHERE COALESCE((
                SELECT request_count
                FROM customer_support_rate_limits
                WHERE rate_key = ? AND window_started_at_ms = ?
              ), 0) < ?
              AND (? = '' OR COALESCE((
                SELECT request_count
                FROM customer_support_rate_limits
                WHERE rate_key = ? AND window_started_at_ms = ?
              ), 0) < ?)
            `).bind(
              messageId,
              customerUid,
              messageInput.customerName,
              customerEmail,
              messageInput.category,
              messageInput.subject,
              messageInput.message,
              createdAtMs,
              emailRateKey,
              windowStartedAtMs,
              supportEmailHourlyLimit,
              ipRateKey,
              ipRateKey,
              windowStartedAtMs,
              supportIpHourlyLimit,
            ),
            env.DB.prepare(`
              INSERT INTO customer_support_rate_limits
                (rate_key, window_started_at_ms, request_count)
              SELECT ?, ?, 1
              WHERE changes() = 1
              ON CONFLICT(rate_key, window_started_at_ms)
              DO UPDATE SET request_count = request_count + 1
            `).bind(emailRateKey, windowStartedAtMs),
            env.DB.prepare(`
              INSERT INTO customer_support_rate_limits
                (rate_key, window_started_at_ms, request_count)
              SELECT ?, ?, 1
              WHERE changes() = 1 AND ? <> ''
              ON CONFLICT(rate_key, window_started_at_ms)
              DO UPDATE SET request_count = request_count + 1
            `).bind(ipRateKey, windowStartedAtMs, ipRateKey),
            env.DB.prepare(`
              INSERT INTO admin_notification_events
                (id, dedupe_key, type, title, message, target_page, target_id, created_at_ms)
              SELECT ?, ?, 'new_message', 'New support message',
                     'A customer sent a support request. Open Customer Support to read it.',
                     'messages', ?, ?
              WHERE EXISTS (
                SELECT 1 FROM customer_support_messages WHERE id = ?
              )
            `).bind(
              crypto.randomUUID(),
              `message:${messageId}`,
              messageId,
              createdAtMs,
              messageId,
            ),
          ]);
          if (results[1]?.meta?.changes !== 1) {
            return jsonResponse({ error: "The support message limit has been reached. Try again in an hour." }, 429);
          }
          return jsonResponse({ submitted: true, id: messageId, customerEmail }, 201);
        } catch {
          console.error("Customer support message submission failed.");
          return jsonResponse({ error: "Support messages are temporarily unavailable." }, 503);
        }
      }

      const resolutionReadMatch = adminPaymentOrderResolutionsPath.exec(pathname);
      const resolutionWriteMatch = adminPaymentOrderResolutionPath.exec(pathname);
      if (resolutionReadMatch || resolutionWriteMatch) {
        const isWrite = Boolean(resolutionWriteMatch);
        if (request.method !== (isWrite ? "POST" : "GET")) {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }

        let operator: FirebaseAdminIdentity;
        try {
          operator = await authenticateAdmin(request);
        } catch (error) {
          if (error instanceof FirebaseAdminAuthenticationError) {
            return jsonResponse({ error: "Firebase admin authentication failed." }, 401);
          }
          if (error instanceof FirebaseAdminForbiddenError) {
            return jsonResponse({ error: "Administrator access is required." }, 403);
          }
          if (error instanceof FirebaseSigningKeyUnavailableError) {
            return jsonResponse({ error: "Admin authentication is temporarily unavailable." }, 503);
          }
          throw error;
        }
        if (operator.role !== "owner" && operator.role !== "admin") {
          return jsonResponse({ error: "Owner or administrator access is required." }, 403);
        }

        const providerOrderId = (resolutionWriteMatch ?? resolutionReadMatch)?.[1];
        if (!providerOrderId || !razorpayOrderIdPattern.test(providerOrderId)) {
          return jsonResponse({ error: "Razorpay order identifier is invalid." }, 400);
        }
        if (!env.DB) {
          return jsonResponse({ error: "Payment order resolution is temporarily unavailable." }, 503);
        }

        if (!isWrite) {
          try {
            const order = await getPaymentOrderByProviderId(env.DB, null, providerOrderId);
            if (!order) {
              return jsonResponse({ error: "Payment order was not found." }, 404);
            }
            const resolution = await getPaymentOrderResolutionByOrder(env.DB, order.id);
            return jsonResponse({
              resolutions: resolution ? [{
                id: resolution.id,
                paymentOrderId: resolution.payment_order_id,
                idempotencyKey: resolution.idempotency_key,
                razorpayOrderId: resolution.razorpay_order_id,
                uid: resolution.uid,
                planId: resolution.plan_id,
                amount: resolution.amount_paise,
                currency: resolution.currency,
                providerTerminalState: resolution.provider_terminal_state,
                providerEvidenceReference: resolution.provider_evidence_reference,
                operatorUid: resolution.operator_uid,
                operatorRole: resolution.operator_role,
                resolvedAt: resolution.resolved_at,
              }] : [],
            });
          } catch {
            console.error("Could not read payment-order resolution audit.");
            return jsonResponse({ error: "Payment order resolution is temporarily unavailable." }, 503);
          }
        }

        const resolutionInput = await readPaymentOrderResolutionInput(request);
        if (!resolutionInput) {
          return jsonResponse({ error: "Provider terminal evidence is invalid." }, 400);
        }

        let order: PaymentOrderRow | null;
        try {
          order = await getPaymentOrderByProviderId(env.DB, null, providerOrderId);
        } catch {
          console.error("Could not read payment order for operator resolution.");
          return jsonResponse({ error: "Payment order resolution is temporarily unavailable." }, 503);
        }
        if (!order) {
          return jsonResponse({ error: "Payment order was not found." }, 404);
        }
        if (order.active_attempt !== 1
          || !order.razorpay_order_id
          || !["created", "payment_pending", "failed", "uncertain"].includes(order.payment_status)) {
          return jsonResponse({
            error: "This payment attempt is not eligible for operator resolution.",
          }, 409);
        }

        try {
          const resolved = await resolvePaymentOrderWithOperator(
            env.DB,
            order,
            resolutionInput,
            operator,
            idGenerator,
          );
          if (!resolved) {
            return jsonResponse({
              error: "Provider terminal evidence could not be matched to an active payment attempt.",
            }, 409);
          }
          return jsonResponse({ resolved: true, paymentStatus: "expired" });
        } catch {
          console.error("Could not persist audited payment-order resolution.");
          return jsonResponse({ error: "Payment order resolution is temporarily unavailable." }, 503);
        }
      }

      const couponItemMatch = adminCouponItemPath.exec(pathname);
      if (pathname === adminCouponsPath || couponItemMatch) {
        if (pathname === adminCouponsPath && request.method !== "PUT") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }
        if (couponItemMatch && request.method !== "PUT" && request.method !== "DELETE") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }

        let operator: FirebaseAdminIdentity;
        try {
          operator = await authenticateAdmin(request);
        } catch (error) {
          if (error instanceof FirebaseAdminAuthenticationError) {
            return jsonResponse({ error: "Firebase admin authentication failed." }, 401);
          }
          if (error instanceof FirebaseAdminForbiddenError) {
            return jsonResponse({ error: "Administrator access is required." }, 403);
          }
          if (error instanceof FirebaseSigningKeyUnavailableError) {
            return jsonResponse({ error: "Admin authentication is temporarily unavailable." }, 503);
          }
          throw error;
        }
        if (operator.role !== "owner" && operator.role !== "admin") {
          return jsonResponse({ error: "Owner or administrator access is required." }, 403);
        }
        if (!env.DB) {
          return jsonResponse({ error: "Admin coupons are temporarily unavailable." }, 503);
        }

        if (couponItemMatch && request.method === "DELETE") {
          try {
            await env.DB.prepare("DELETE FROM promo_coupons WHERE id = ?")
              .bind(couponItemMatch[1])
              .run?.();
            return jsonResponse({ deleted: true });
          } catch {
            console.error("Admin coupon delete failed.");
            return jsonResponse({ error: "Could not delete coupon." }, 503);
          }
        }

        const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
        const contentLength = Number(request.headers.get("content-length") ?? 0);
        if (contentType !== "application/json"
          || (Number.isFinite(contentLength) && contentLength > maxCouponSyncBodyLength)) {
          return jsonResponse({ error: "Invalid coupon payload." }, 400);
        }

        let serialized: string;
        try {
          serialized = await request.text();
        } catch {
          return jsonResponse({ error: "Invalid coupon payload." }, 400);
        }
        if (serialized.length > maxCouponSyncBodyLength) {
          return jsonResponse({ error: "Coupon payload is too large." }, 400);
        }

        let rawBody: unknown;
        try {
          rawBody = JSON.parse(serialized);
        } catch {
          return jsonResponse({ error: "Invalid coupon JSON." }, 400);
        }

        if (couponItemMatch) {
          const valid = validatePromoCouponSyncInput({
            ...(isRecord(rawBody) ? rawBody : {}),
            id: couponItemMatch[1],
          });
          if (!valid) {
            return jsonResponse({ error: "Invalid coupon fields." }, 400);
          }
          try {
            await upsertPromoCoupon(env.DB, valid);
            return jsonResponse({ synced: 1 });
          } catch {
            console.error("Admin coupon upsert failed.");
            return jsonResponse({ error: "Could not save coupon." }, 503);
          }
        }

        if (!isRecord(rawBody) || !Array.isArray(rawBody.coupons) || rawBody.coupons.length > 100) {
          return jsonResponse({ error: "Invalid coupon batch payload." }, 400);
        }
        const validated = rawBody.coupons.map(validatePromoCouponSyncInput);
        if (validated.some((item) => item === null)) {
          return jsonResponse({ error: "One or more coupons in the batch are invalid." }, 400);
        }
        try {
          for (const item of validated) {
            if (item) {
              await upsertPromoCoupon(env.DB, item);
            }
          }
          return jsonResponse({ synced: validated.length });
        } catch {
          console.error("Admin coupon batch sync failed.");
          return jsonResponse({ error: "Could not sync coupons." }, 503);
        }
      }

      if (pathname === adminCustomerActionsPath) {
        if (request.method === "GET") {
          try {
            await authenticateAdmin(request);
          } catch (error) {
            if (error instanceof FirebaseAdminAuthenticationError) {
              return jsonResponse({ error: "Firebase admin authentication failed." }, 401);
            }

            if (error instanceof FirebaseAdminForbiddenError) {
              return jsonResponse({ error: "Administrator access is required." }, 403);
            }
            throw error;
          }
          if (!env.DB) {
            return jsonResponse({ error: "Customer account data is unavailable." }, 503);
          }

          const url = new URL(request.url);
          const rawUids = url.searchParams.getAll("uid");
          const uids = [...new Set(rawUids)];
          if (rawUids.length > 20 || uids.some((uid) => !uid || uid.length > 128)) {
            return jsonResponse({ error: "Provide at most 20 valid customer UIDs." }, 400);
          }

          try {
            const [suspendedCountResult, accountStatusesResult, entitlementsResult] = await Promise.all([
              env.DB.prepare(`
                SELECT COUNT(*) AS count
                FROM customer_account_status
                WHERE status = 'suspended'
              `).bind().all<{ count: number }>(),
              uids.length
                ? env.DB.prepare(`
                    SELECT uid, status, updated_at
                    FROM customer_account_status
                    WHERE uid IN (${uids.map(() => "?").join(", ")})
                  `).bind(...uids).all<{ uid: string; status: string; updated_at: string }>()
                : Promise.resolve({ results: [] as { uid: string; status: string; updated_at: string }[] }),
              uids.length
                ? env.DB.prepare(`
                    SELECT entitlement.uid, entitlement.plan_id, subscription_plans.name AS plan_name,
                           entitlement.status, entitlement.starts_at_ms, entitlement.expires_at_ms
                    FROM customer_entitlements AS entitlement
                    LEFT JOIN subscription_plans ON subscription_plans.id = entitlement.plan_id
                    WHERE entitlement.uid IN (${uids.map(() => "?").join(", ")})
                      AND entitlement.source IN ('razorpay', 'private_free_code')
                    ORDER BY entitlement.expires_at_ms DESC
                  `).bind(...uids).all<{
                    uid: string;
                    plan_id: string;
                    plan_name: string | null;
                    status: string;
                    starts_at_ms: number;
                    expires_at_ms: number | null;
                  }>()
                : Promise.resolve({ results: [] as {
                    uid: string;
                    plan_id: string;
                    plan_name: string | null;
                    status: string;
                    starts_at_ms: number;
                    expires_at_ms: number | null;
                  }[] }),
            ]);
            const accountStatuses = new Map(accountStatusesResult.results.map((row) => [row.uid, row]));
            const currentTime = now();
            const subscriptions = new Map<string, {
              status: "active" | "expired" | "cancelled" | "none";
              planId?: string;
              planName?: string;
              expiresAtMs?: number | null;
            }>();
            for (const row of entitlementsResult.results) {
              const status = row.status === "revoked"
                ? "cancelled"
                : row.starts_at_ms <= currentTime
                    && (row.expires_at_ms === null || row.expires_at_ms > currentTime)
                  ? "active"
                  : "expired";
              const current = subscriptions.get(row.uid);
              const priority = { active: 3, expired: 2, cancelled: 1, none: 0 } as const;
              if (!current || priority[status] > priority[current.status]) {
                subscriptions.set(row.uid, {
                  status,
                  planId: row.plan_id,
                  planName: row.plan_name || row.plan_id,
                  expiresAtMs: row.expires_at_ms,
                });
              }
            }
            return jsonResponse({
              suspendedCount: Number(suspendedCountResult.results[0]?.count ?? 0),
              customers: uids.map((uid) => {
                const account = accountStatuses.get(uid);
                return {
                  uid,
                  accountStatus: account?.status ?? "active",
                  accountStatusUpdatedAt: account?.updated_at ?? null,
                  subscription: subscriptions.get(uid) ?? { status: "none" as const },
                };
              }),
            });
          } catch (error) {
            console.error(
              "Admin customer account status lookup failed.",
              error instanceof Error ? error.message : "Unknown database error.",
            );
            return jsonResponse({ error: "Customer account data is temporarily unavailable." }, 503);
          }
        }

        if (request.method !== "POST") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }
        let operator: FirebaseAdminIdentity;
        try {
          operator = await authenticateAdmin(request);
        } catch (error) {
          if (error instanceof FirebaseAdminAuthenticationError) {
            return jsonResponse({ error: "Firebase admin authentication failed." }, 401);
          }
          if (error instanceof FirebaseAdminForbiddenError) {
            return jsonResponse({ error: "Administrator access is required." }, 403);
          }
          throw error;
        }
        if (operator.role !== "owner" && operator.role !== "admin") {
          return jsonResponse({ error: "Only owners and administrators can change customer accounts." }, 403);
        }
        if (!env.DB) {
          return jsonResponse({ error: "Customer account actions are unavailable." }, 503);
        }
        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return jsonResponse({ error: "Invalid request." }, 400);
        }
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return jsonResponse({ error: "Invalid request." }, 400);
        }
        const input = body as Record<string, unknown>;
        const uid = typeof input.uid === "string" ? input.uid.trim() : "";
        const action = input.action;
        const reason = typeof input.reason === "string" ? input.reason.trim() : "";
        if (!uid || uid.length > 128 || !["suspend", "restore", "delete_requested"].includes(String(action))
          || reason.length < 5 || reason.length > 1000) {
          return jsonResponse({ error: "Provide a valid UID, action, and reason of at least 5 characters." }, 400);
        }
        if (action === "restore" && reason.length === 0) {
          return jsonResponse({ error: "Provide a restoration reason." }, 400);
        }
        const actionId = crypto.randomUUID();
        const nextStatus = action === "restore" ? "active" : action === "delete_requested" ? "delete_requested" : "suspended";
        try {
          if (!env.DB.batch) {
            return jsonResponse({ error: "Atomic customer account updates are unavailable." }, 503);
          }
          await env.DB.batch([
            env.DB.prepare(`
              INSERT INTO customer_account_status (uid, status, reason, operator_uid, updated_at)
              VALUES (?, ?, ?, ?, datetime('now'))
              ON CONFLICT(uid) DO UPDATE SET
                status = excluded.status,
                reason = excluded.reason,
                operator_uid = excluded.operator_uid,
                updated_at = excluded.updated_at
            `).bind(uid, nextStatus, reason, operator.uid),
            env.DB.prepare(`
              INSERT INTO customer_account_actions
                (id, uid, action, reason, operator_uid, operator_role, created_at)
              VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
            `).bind(actionId, uid, String(action), reason, operator.uid, operator.role),
            env.DB.prepare(`
              INSERT INTO admin_audit_log
                (id, action, uid, operator_uid, operator_role, reason, metadata_json, created_at)
              VALUES (?, ?, ?, ?, ?, ?, '{}', datetime('now'))
            `).bind(crypto.randomUUID(), `customer_${String(action)}`, uid, operator.uid, operator.role, reason),
          ]);
          return jsonResponse({ ok: true, uid, status: nextStatus, actionId });
        } catch {
          console.error("Customer account action failed.");
          return jsonResponse({ error: "Could not update the customer account." }, 503);
        }
      }

      if (pathname === adminCustomerPasswordResetPath) {
        if (request.method !== "POST") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }

        let operator: FirebaseAdminIdentity;
        try {
          operator = await authenticateAdmin(request);
        } catch (error) {
          if (error instanceof FirebaseAdminAuthenticationError) {
            return jsonResponse({ error: "Firebase admin authentication failed." }, 401);
          }
          if (error instanceof FirebaseAdminForbiddenError) {
            return jsonResponse({ error: "Administrator access is required." }, 403);
          }
          if (error instanceof FirebaseSigningKeyUnavailableError) {
            return jsonResponse({ error: "Admin authentication is temporarily unavailable." }, 503);
          }
          throw error;
        }
        if (operator.role !== "owner" && operator.role !== "admin") {
          return jsonResponse({ error: "Only owners and administrators can generate password reset links." }, 403);
        }
        if (!env.DB) {
          return jsonResponse({ error: "Customer account audit storage is unavailable." }, 503);
        }

        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return jsonResponse({ error: "Provide a valid customer UID." }, 400);
        }
        if (typeof body !== "object"
          || body === null
          || Array.isArray(body)
          || !("uid" in body)
          || typeof body.uid !== "string"
          || !/^[A-Za-z0-9_-]{1,128}$/.test(body.uid)) {
          return jsonResponse({ error: "Provide a valid customer UID." }, 400);
        }

        try {
          const result = await generateCustomerPasswordResetLink(
            body.uid,
            request,
            env.FIREBASE_AUTH_SERVICE_ACCOUNT_JSON,
            fetchImpl,
            now(),
          );
          const auditStatement = env.DB.prepare(`
            INSERT INTO admin_audit_log (
              id, action, uid, operator_uid, operator_role, reason, metadata_json
            ) VALUES (?, 'customer_password_reset_link_generated', ?, ?, ?, '', '{}')
          `).bind(
            idGenerator(),
            body.uid,
            operator.uid,
            operator.role,
          );
          if (!auditStatement.run) {
            throw new Error("Customer password reset link audit is unavailable.");
          }
          const auditResult = await auditStatement.run();
          if (auditResult.meta?.changes !== 1) {
            throw new Error("Customer password reset link audit was not recorded.");
          }
          return jsonResponse(result);
        } catch (error) {
          if (error instanceof CustomerPasswordResetConfigurationError) {
            return jsonResponse({ error: error.message }, 503);
          }
          if (error instanceof CustomerPasswordResetProfileError) {
            return jsonResponse({ error: error.message }, 404);
          }
          if (error instanceof CustomerPasswordResetServiceError) {
            return jsonResponse({ error: error.message }, 503);
          }
          console.error("Could not audit customer password reset link generation.");
          return jsonResponse({ error: "Could not generate the password reset link." }, 503);
        }
      }

      if (pathname === adminBuiltInGameCardsPath) {
        if (request.method !== "GET") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }
        let operator: FirebaseAdminIdentity;
        try {
          operator = await authenticateAdmin(request);
        } catch (error) {
          if (error instanceof FirebaseAdminAuthenticationError) {
            return jsonResponse({ error: "Firebase admin authentication failed." }, 401);
          }
          if (error instanceof FirebaseAdminForbiddenError) {
            return jsonResponse({ error: "Administrator access is required." }, 403);
          }
          throw error;
        }
        if (operator.role !== "owner" && operator.role !== "admin") {
          return jsonResponse({ error: "Only owners and administrators can access built-in game cards." }, 403);
        }
        return jsonResponse({ cards: builtInChallenges });
      }

      if (pathname === adminGameCardCatalogPath
        || pathname === adminTrialGameCardsPath
        || pathname === adminTrialGameCardsPublishPath) {
        let operator: FirebaseAdminIdentity;
        try {
          operator = await authenticateAdmin(request);
        } catch (error) {
          if (error instanceof FirebaseAdminAuthenticationError) {
            return jsonResponse({ error: "Firebase admin authentication failed." }, 401);
          }
          if (error instanceof FirebaseAdminForbiddenError) {
            return jsonResponse({ error: "Administrator access is required." }, 403);
          }
          throw error;
        }
        if (operator.role !== "owner" && operator.role !== "admin") {
          return jsonResponse({ error: "Only owners and administrators can manage trial game cards." }, 403);
        }
        if (!env.DB) {
          return jsonResponse({ error: "Trial game cards are temporarily unavailable." }, 503);
        }

        if (pathname === adminTrialGameCardsPath && request.method === "GET") {
          try {
            const state = await readTrialGameCardState(env.DB);
            return state
              ? jsonResponse(state)
              : jsonResponse({ error: "Trial game cards are temporarily unavailable." }, 503);
          } catch {
            return jsonResponse({ error: "Trial game cards are temporarily unavailable." }, 503);
          }
        }

        if (pathname === adminTrialGameCardsPublishPath && request.method === "POST") {
          try {
            const published = await publishTrialGameCards(env.DB, {
              uid: operator.uid,
              role: operator.role,
            });
            return jsonResponse({ ok: true, published });
          } catch (error) {
            if (error instanceof GameCardsRequestError) {
              return jsonResponse({ error: error.message }, error.status);
            }
            console.error("Trial game-card publishing failed.");
            return jsonResponse({ error: "Could not publish trial game cards." }, 503);
          }
        }

        const isCatalogSync = pathname === adminGameCardCatalogPath;
        const expectedMethod = isCatalogSync ? "PUT" : pathname === adminTrialGameCardsPath ? "PUT" : "POST";
        if (request.method !== expectedMethod) {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }

        const maxBodyLength = isCatalogSync ? maxGameCardCatalogBodyLength : maxTrialGameCardBodyLength;
        const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
        const contentLength = Number(request.headers.get("content-length") ?? 0);
        if (contentType !== "application/json"
          || (Number.isFinite(contentLength) && contentLength > maxBodyLength)) {
          return jsonResponse({ error: "Invalid trial game-card payload." }, 400);
        }
        let body: unknown;
        try {
          const serialized = await request.text();
          if (serialized.length > maxBodyLength) {
            return jsonResponse({ error: "Invalid trial game-card payload." }, 400);
          }
          body = JSON.parse(serialized);
        } catch {
          return jsonResponse({ error: "Invalid trial game-card payload." }, 400);
        }

        try {
          if (isCatalogSync) {
            const result = await syncPublishedGameCards(env.DB, body, {
              uid: operator.uid,
              role: operator.role,
            });
            return jsonResponse({ ok: true, ...result });
          }
          const draft = await saveTrialGameCardDraft(env.DB, body, {
            uid: operator.uid,
            role: operator.role,
          });
          return jsonResponse({ ok: true, draft });
        } catch (error) {
          if (error instanceof GameCardsRequestError) {
            return jsonResponse({ error: error.message }, error.status);
          }
          console.error("Trial game-card update failed.");
          return jsonResponse({ error: "Could not save trial game cards." }, 503);
        }
      }

      if (pathname === adminFreeTrialPath) {
        let operator: FirebaseAdminIdentity;
        try {
          operator = await authenticateAdmin(request);
        } catch (error) {
          if (error instanceof FirebaseAdminAuthenticationError) {
            return jsonResponse({ error: "Firebase admin authentication failed." }, 401);
          }
          if (error instanceof FirebaseAdminForbiddenError) {
            return jsonResponse({ error: "Administrator access is required." }, 403);
          }
          throw error;
        }
        if (operator.role !== "owner" && operator.role !== "admin") {
          return jsonResponse({ error: "Only owners and administrators can manage free-trial settings." }, 403);
        }
        if (request.method !== "GET" && request.method !== "PUT") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }
        if (!env.DB) {
          return jsonResponse({ error: "Free trial settings are temporarily unavailable." }, 503);
        }
        if (request.method === "PUT") {
          let body: unknown;
          try {
            const serialized = await request.text();
            if (serialized.length > 1_024) {
              return jsonResponse({ error: "Invalid free-trial Penalty Card settings." }, 400);
            }
            body = JSON.parse(serialized);
          } catch {
            return jsonResponse({ error: "Invalid free-trial Penalty Card settings." }, 400);
          }
          if (!isRecord(body)
            || Object.keys(body).length !== 2
            || typeof body.penaltyCardsEnabled !== "boolean"
            || (body.penaltyCardsRestriction !== "upgrade" && body.penaltyCardsRestriction !== "temporary")) {
            return jsonResponse({ error: "Invalid free-trial Penalty Card settings." }, 400);
          }
          if (!env.DB.batch) {
            return jsonResponse({ error: "Free-trial Penalty Card settings are temporarily unavailable." }, 503);
          }
          try {
            const results = await env.DB.batch([
              env.DB.prepare(`
                UPDATE free_trial_settings
                SET penalty_cards_enabled = ?, penalty_cards_restriction = ?, updated_by = ?,
                    updated_at = datetime('now')
                WHERE id = 'global'
              `).bind(
                body.penaltyCardsEnabled ? 1 : 0,
                body.penaltyCardsRestriction,
                operator.uid,
              ),
              env.DB.prepare(`
                INSERT INTO admin_audit_log
                  (id, action, uid, operator_uid, operator_role, reason, metadata_json, created_at)
                VALUES (?, 'free_trial_penalty_access_updated', NULL, ?, ?, '', ?, datetime('now'))
              `).bind(
                crypto.randomUUID(),
                operator.uid,
                operator.role,
                JSON.stringify({
                  penaltyCardsEnabled: body.penaltyCardsEnabled,
                  penaltyCardsRestriction: body.penaltyCardsRestriction,
                }),
              ),
            ]);
            if (results.some((result) => result.meta?.changes !== 1)) {
              return jsonResponse({ error: "Free-trial Penalty Card settings could not be saved." }, 503);
            }
            return jsonResponse({ ok: true });
          } catch {
            console.error("Free-trial Penalty Card settings update failed.");
            return jsonResponse({ error: "Free-trial Penalty Card settings could not be saved." }, 503);
          }
        }
        try {
          const settings = await readFreeTrialSettings(env.DB);
          return settings
            ? jsonResponse(settings)
            : jsonResponse({ error: "Free trial settings are temporarily unavailable." }, 503);
        } catch {
          return jsonResponse({ error: "Free trial settings are temporarily unavailable." }, 503);
        }
      }

      if (pathname === adminPlansPath) {
        let operator: FirebaseAdminIdentity;
        try {
          operator = await authenticateAdmin(request);
        } catch (error) {
          if (error instanceof FirebaseAdminAuthenticationError) {
            return jsonResponse({ error: "Firebase admin authentication failed." }, 401);
          }
          if (error instanceof FirebaseAdminForbiddenError) {
            return jsonResponse({ error: "Administrator access is required." }, 403);
          }
          throw error;
        }
        if (!env.DB) {
          return jsonResponse({ error: "Subscription plan management is unavailable." }, 503);
        }
        if (request.method === "GET") {
          try {
            const result = await env.DB.prepare(`
              SELECT id, name, price_paise, duration_months, max_players, description, features_json,
                     penalty_cards_enabled, penalty_cards_restriction, active, display_order, badge,
                     purchase_count, created_at, updated_at, archived_at,
                     EXISTS(SELECT 1 FROM payment_orders WHERE plan_id = subscription_plans.id) AS has_orders,
                     EXISTS(SELECT 1 FROM payment_records WHERE plan_id = subscription_plans.id) AS has_payments,
                     EXISTS(SELECT 1 FROM customer_entitlements WHERE plan_id = subscription_plans.id) AS has_entitlements,
                     EXISTS(SELECT 1 FROM payment_refunds WHERE plan_id = subscription_plans.id) AS has_refunds
              FROM subscription_plans
              ORDER BY display_order ASC, created_at ASC
            `).all();
            if (result.results.length === 0) {
              const defaults: Array<[string, string, number, number, string, string[], string, number]> = [
                ["monthly", "Monthly", 8900, 1, "Flexible access for people who want to try JUDO.", ["Full JUDO access", "Unlimited games", "Standard support"], "", 1],
                ["quarterly", "Quarterly", 19900, 3, "Better value for regular players.", ["Full JUDO access", "Unlimited games", "Priority support", "3 months of access"], "Popular", 2],
                ["yearly", "Yearly", 49900, 12, "Long-term access at the lowest monthly equivalent.", ["Full JUDO access", "Unlimited games", "Priority support", "12 months of access", "Best annual value"], "Best value", 3],
              ];
              for (const [id, name, pricePaise, durationMonths, description, features, badge, displayOrder] of defaults) {
                await env.DB.prepare(`
                  INSERT INTO subscription_plans
                    (id, name, price_paise, duration_months, description, features_json, active, display_order, badge)
                  VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
                  ON CONFLICT(id) DO NOTHING
                `).bind(id, name, pricePaise, durationMonths, description, JSON.stringify(features), displayOrder, badge).run?.();
              }
              const seeded = await env.DB.prepare(`
                SELECT id, name, price_paise, duration_months, max_players, description, features_json,
                       penalty_cards_enabled, penalty_cards_restriction, active, display_order, badge,
                       purchase_count, created_at, updated_at, archived_at,
                       EXISTS(SELECT 1 FROM payment_orders WHERE plan_id = subscription_plans.id) AS has_orders,
                       EXISTS(SELECT 1 FROM payment_records WHERE plan_id = subscription_plans.id) AS has_payments,
                       EXISTS(SELECT 1 FROM customer_entitlements WHERE plan_id = subscription_plans.id) AS has_entitlements,
                       EXISTS(SELECT 1 FROM payment_refunds WHERE plan_id = subscription_plans.id) AS has_refunds
                FROM subscription_plans
                ORDER BY display_order ASC, created_at ASC
              `).all();
              return jsonResponse({ plans: seeded.results });
            }
            return jsonResponse({ plans: result.results });
          } catch {
            return jsonResponse({ error: "Could not load subscription plans." }, 503);
          }
        }
        if (!["POST", "PUT", "DELETE"].includes(request.method)) {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }
        if (operator.role !== "owner" && operator.role !== "admin") {
          return jsonResponse({ error: "Only owners and administrators can manage plans." }, 403);
        }
        if (request.method === "DELETE") {
          let body: unknown;
          try {
            const serialized = await request.text();
            if (serialized.length > 1_024) {
              return jsonResponse({ error: "Invalid plan request." }, 400);
            }
            body = JSON.parse(serialized);
          } catch {
            return jsonResponse({ error: "Invalid plan request." }, 400);
          }
          if (!isRecord(body)
            || Object.keys(body).length !== 1
            || typeof body.id !== "string"
            || !/^[A-Za-z0-9_-]{1,64}$/.test(body.id)) {
            return jsonResponse({ error: "Invalid plan ID." }, 400);
          }
          if (!env.DB.batch) {
            return jsonResponse({ error: "Plan deletion is temporarily unavailable." }, 503);
          }

          const planId = body.id;
          try {
            const existing = await env.DB.prepare(`
              SELECT id, name, active, archived_at
              FROM subscription_plans
              WHERE id = ?
            `).bind(planId).all<{
              id: string;
              name: string;
              active: number;
              archived_at: string | null;
            }>();
            const plan = existing.results[0];
            if (!plan) {
              return jsonResponse({ error: "The subscription plan was not found." }, 404);
            }
            if (plan.archived_at) {
              return jsonResponse({ ok: true, planId, archived: true });
            }
            if (plan.active === 1 && isCheckoutPlanId(planId)) {
              const activePlans = await readActiveCustomerPlans(env.DB);
              if (activePlans.length <= 1) {
                return jsonResponse({ error: "At least one customer checkout plan must remain active." }, 409);
              }
            }

            const archivedAt = new Date().toISOString();
            const statements = await env.DB.batch([
              env.DB.prepare(`
                UPDATE subscription_plans
                SET active = 0, archived_at = ?, updated_at = datetime('now')
                WHERE id = ? AND archived_at IS NULL
              `).bind(archivedAt, planId),
              env.DB.prepare(`
                INSERT INTO admin_audit_log
                  (id, action, uid, operator_uid, operator_role, reason, metadata_json, created_at)
                SELECT ?, 'plan_archived', NULL, ?, ?, '', ?, datetime('now')
                WHERE EXISTS (
                  SELECT 1 FROM subscription_plans
                  WHERE id = ? AND archived_at = ? AND active = 0
                )
              `).bind(
                crypto.randomUUID(),
                operator.uid,
                operator.role,
                JSON.stringify({ planId, name: plan.name }),
                planId,
                archivedAt,
              ),
            ]);
            if (statements[0]?.meta?.changes !== 1 || statements[1]?.meta?.changes !== 1) {
              return jsonResponse({ error: "This plan could not be archived safely. Try again." }, 409);
            }
            return jsonResponse({ ok: true, planId, archived: true });
          } catch {
            console.error("Subscription plan archive failed.");
            return jsonResponse({ error: "Could not archive the subscription plan." }, 503);
          }
        }
        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return jsonResponse({ error: "Invalid request." }, 400);
        }
        const input = body as Record<string, unknown>;
        const id = typeof input.id === "string" ? input.id.trim().slice(0, 64) : "";
        const name = typeof input.name === "string" ? input.name.trim().slice(0, 80) : "";
        const pricePaise = input.pricePaise;
        const durationMonths = input.durationMonths;
        const maxPlayers = input.maxPlayers === undefined ? 8 : input.maxPlayers;
        const description = typeof input.description === "string" ? input.description.trim().slice(0, 500) : "";
        const features = Array.isArray(input.features) ? input.features.slice(0, 20).filter((item) => typeof item === "string").map((item) => item.slice(0, 200)) : [];
        const active = input.active === true ? 1 : input.active === false ? 0 : 1;
        const displayOrder = Number.isSafeInteger(input.displayOrder) ? Number(input.displayOrder) : 0;
        const badge = typeof input.badge === "string" ? input.badge.trim().slice(0, 80) : "";
        const penaltyCardsEnabled = input.penaltyCardsEnabled === undefined
          ? 1
          : input.penaltyCardsEnabled === true ? 1 : input.penaltyCardsEnabled === false ? 0 : -1;
        const penaltyCardsRestriction = input.penaltyCardsRestriction === undefined
          ? "upgrade"
          : input.penaltyCardsRestriction;
        if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || !name || !Number.isSafeInteger(pricePaise)
          || Number(pricePaise) < 0
          || (isCheckoutPlanId(id) && active === 1 && Number(pricePaise) === 0)
          || !Number.isSafeInteger(durationMonths)
          || Number(durationMonths) < 1 || Number(durationMonths) > 120
          || !Number.isSafeInteger(maxPlayers)
          || Number(maxPlayers) < 2 || Number(maxPlayers) > 20 || displayOrder < 0
          || penaltyCardsEnabled < 0
          || (penaltyCardsRestriction !== "upgrade" && penaltyCardsRestriction !== "temporary")) {
          return jsonResponse({ error: "Invalid plan values. Price and duration must be valid." }, 400);
        }
        try {
          const currentResult = await env.DB.prepare(`
            SELECT name, price_paise, duration_months, max_players, description, features_json,
                   penalty_cards_enabled, penalty_cards_restriction, active, display_order, badge, archived_at
            FROM subscription_plans
            WHERE id = ?
          `).bind(id).all<{
            name: string;
            price_paise: number;
            duration_months: number;
            max_players: number;
            penalty_cards_enabled: number;
            penalty_cards_restriction: string;
            description: string;
            features_json: string;
            active: number;
            display_order: number;
            badge: string;
            archived_at: string | null;
          }>();
          const current = currentResult.results[0];
          if (current?.active === 1 && active === 0 && isCheckoutPlanId(id)) {
            const activePlans = await readActiveCustomerPlans(env.DB);
            if (activePlans.length <= 1) {
              return jsonResponse({ error: "At least one customer checkout plan must remain active." }, 409);
            }
          }
          const isRestoring = Boolean(current?.archived_at) && active === 1;
          if (current?.archived_at
            && (active !== 1
              || current.name !== name
              || current.price_paise !== Number(pricePaise)
              || current.duration_months !== Number(durationMonths)
              || current.max_players !== Number(maxPlayers)
              || current.description !== description
              || current.features_json !== JSON.stringify(features)
              || current.penalty_cards_enabled !== penaltyCardsEnabled
              || current.penalty_cards_restriction !== penaltyCardsRestriction
              || current.display_order !== displayOrder
              || current.badge !== badge)) {
            return jsonResponse({ error: "Archived plan details are locked. Restore the plan before editing it." }, 409);
          }
          await env.DB.prepare(`
            INSERT INTO subscription_plans
              (id, name, price_paise, duration_months, max_players, description, features_json,
               penalty_cards_enabled, penalty_cards_restriction, active, display_order, badge, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
            ON CONFLICT(id) DO UPDATE SET
              name = excluded.name,
              price_paise = excluded.price_paise,
              duration_months = excluded.duration_months,
              max_players = excluded.max_players,
              penalty_cards_enabled = excluded.penalty_cards_enabled,
              penalty_cards_restriction = excluded.penalty_cards_restriction,
              description = excluded.description,
              features_json = excluded.features_json,
              active = excluded.active,
              archived_at = CASE WHEN excluded.active = 1 THEN NULL ELSE subscription_plans.archived_at END,
              display_order = excluded.display_order,
              badge = excluded.badge,
              updated_at = excluded.updated_at
          `).bind(
            id,
            name,
            Number(pricePaise),
            Number(durationMonths),
            Number(maxPlayers),
            description,
            JSON.stringify(features),
            penaltyCardsEnabled,
            penaltyCardsRestriction,
            active,
            displayOrder,
            badge,
          ).run?.();
          await env.DB.prepare(`
            INSERT INTO admin_audit_log
              (id, action, uid, operator_uid, operator_role, reason, metadata_json, created_at)
            VALUES (?, ?, NULL, ?, ?, '', ?, datetime('now'))
          `).bind(crypto.randomUUID(), isRestoring ? "plan_restored" : "plan_updated", operator.uid, operator.role,
            JSON.stringify({ planId: id, name, pricePaise: Number(pricePaise), durationMonths: Number(durationMonths), maxPlayers: Number(maxPlayers), active: active === 1 })).run?.();
          return jsonResponse({ ok: true, planId: id });
        } catch {
          console.error("Subscription plan update failed.");
          return jsonResponse({ error: "Could not save the subscription plan." }, 503);
        }
      }

      if (pathname === adminNotificationSettingsPath) {
        let operator: FirebaseAdminIdentity;
        try {
          operator = await authenticateAdmin(request);
        } catch (error) {
          if (error instanceof FirebaseAdminAuthenticationError) {
            return jsonResponse({ error: "Firebase admin authentication failed." }, 401);
          }
          if (error instanceof FirebaseAdminForbiddenError) {
            return jsonResponse({ error: "Administrator access is required." }, 403);
          }
          throw error;
        }
        if (!env.DB) {
          return jsonResponse({ error: "Notification settings are unavailable." }, 503);
        }
        if (request.method === "GET") {
          const settings = await env.DB.prepare(`
            SELECT notification_type, enabled, email_subject, email_message,
                   in_app_message, timing_days, updated_at, updated_by
            FROM notification_settings
            ORDER BY notification_type
          `).all();
          const history = await env.DB.prepare(`
            SELECT id, notification_type, uid, channel, status, provider_reference,
                   error_message, created_at, delivered_at
            FROM notification_deliveries
            ORDER BY created_at DESC
            LIMIT 100
          `).all();
          return jsonResponse({ settings: settings.results, history: history.results });
        }
        if (request.method !== "PUT") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }
        if (operator.role !== "owner" && operator.role !== "admin") {
          return jsonResponse({ error: "Only owners and administrators can manage notifications." }, 403);
        }
        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return jsonResponse({ error: "Invalid request." }, 400);
        }
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return jsonResponse({ error: "Invalid request." }, 400);
        }
        const input = body as Record<string, unknown>;
        const type = input.type;
        const allowedTypes = new Set(["payment_success", "subscription_expiring", "subscription_expired", "post_expiry"]);
        if (typeof type !== "string" || !allowedTypes.has(type)) {
          return jsonResponse({ error: "Invalid notification type." }, 400);
        }
        const subject = typeof input.emailSubject === "string" ? input.emailSubject.trim().slice(0, 180) : "";
        const emailMessage = typeof input.emailMessage === "string" ? input.emailMessage.trim().slice(0, 4000) : "";
        const inAppMessage = typeof input.inAppMessage === "string" ? input.inAppMessage.trim().slice(0, 1000) : "";
        const enabled = input.enabled === false ? 0 : 1;
        const timingDays = Number.isSafeInteger(input.timingDays) ? Number(input.timingDays) : 0;
        if (!subject || !emailMessage || !inAppMessage || timingDays < -30 || timingDays > 30) {
          return jsonResponse({ error: "Complete valid subject and message fields." }, 400);
        }
        await env.DB.prepare(`
          INSERT INTO notification_settings
            (notification_type, enabled, email_subject, email_message, in_app_message, timing_days, updated_at, updated_by)
          VALUES (?, ?, ?, ?, ?, ?, datetime('now'), ?)
          ON CONFLICT(notification_type) DO UPDATE SET
            enabled = excluded.enabled,
            email_subject = excluded.email_subject,
            email_message = excluded.email_message,
            in_app_message = excluded.in_app_message,
            timing_days = excluded.timing_days,
            updated_at = excluded.updated_at,
            updated_by = excluded.updated_by
        `).bind(type, enabled, subject, emailMessage, inAppMessage, timingDays, operator.uid).run?.();
        return jsonResponse({ ok: true, type });
      }

      const financeRecordMatch = adminFinanceRecordPath.exec(pathname);
      if (pathname === adminFinancePath || financeRecordMatch) {
        let operator: FirebaseAdminIdentity;
        try {
          operator = await authenticateAdmin(request);
        } catch (error) {
          if (error instanceof FirebaseAdminAuthenticationError) {
            return jsonResponse({ error: "Firebase admin authentication failed." }, 401);
          }
          if (error instanceof FirebaseAdminForbiddenError) {
            return jsonResponse({ error: "Administrator access is required." }, 403);
          }
          if (error instanceof FirebaseSigningKeyUnavailableError) {
            return jsonResponse({ error: "Admin authentication is temporarily unavailable." }, 503);
          }
          throw error;
        }
        if (operator.role !== "owner" && operator.role !== "admin") {
          return jsonResponse({ error: "Finance access is restricted to owners and authorized admins." }, 403);
        }
        if (!env.DB) {
          return jsonResponse({ error: "Finance records are temporarily unavailable." }, 503);
        }
        if (pathname === adminFinancePath && request.method === "GET") {
          try {
            const finance = await readAdminFinance(env.DB, new URL(request.url));
            if (!finance) {
              return jsonResponse({ error: "Provide a valid Finance date range and category." }, 400);
            }
            return jsonResponse(finance);
          } catch {
            console.error("Admin Finance read failed.");
            return jsonResponse({ error: "Finance data is temporarily unavailable." }, 503);
          }
        }
        if (!financeRecordMatch || !["POST", "PUT", "DELETE"].includes(request.method)) {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }
        const entity = financeRecordMatch[1] as "expenses" | "investments";
        const recordId = financeRecordMatch[2] ?? null;
        const mutation = request.method === "POST" ? "create" : request.method === "PUT" ? "update" : "delete";
        if ((mutation === "create" && recordId) || (mutation !== "create" && !recordId)) {
          return jsonResponse({ error: "Invalid Finance record path." }, 400);
        }
        let body: unknown = null;
        if (mutation !== "delete") {
          const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
          const serialized = contentType === "application/json"
            ? await readLimitedBody(request, maxFinanceBodyLength)
            : null;
          if (!serialized || serialized.length === 0) {
            return jsonResponse({ error: "Invalid Finance record." }, 400);
          }
          try {
            body = JSON.parse(new TextDecoder().decode(serialized));
          } catch {
            return jsonResponse({ error: "Invalid Finance record." }, 400);
          }
        }
        try {
          const result = await mutateAdminFinance(
            env.DB,
            entity,
            mutation,
            recordId,
            body,
            { uid: operator.uid, role: operator.role },
          );
          if (!result.ok) {
            return jsonResponse({ error: result.error }, result.error === "Finance record not found." ? 404 : 400);
          }
          return jsonResponse({ ok: true, id: result.id });
        } catch {
          console.error("Admin Finance mutation failed.");
          return jsonResponse({ error: "Could not save Finance changes." }, 503);
        }
      }

      if (pathname === adminReviewsPath) {
        if (request.method !== "GET" && request.method !== "DELETE") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }

        let operator: FirebaseAdminIdentity;
        try {
          operator = await authenticateAdmin(request);
        } catch (error) {
          if (error instanceof FirebaseAdminAuthenticationError) {
            return jsonResponse({ error: "Firebase admin authentication failed." }, 401);
          }
          if (error instanceof FirebaseAdminForbiddenError) {
            return jsonResponse({ error: "Administrator access is required." }, 403);
          }
          if (error instanceof FirebaseSigningKeyUnavailableError) {
            return jsonResponse({ error: "Admin authentication is temporarily unavailable." }, 503);
          }
          throw error;
        }

        if (request.method === "DELETE" && operator.role !== "owner" && operator.role !== "admin") {
          return jsonResponse({ error: "Only owners and administrators can delete customer reviews." }, 403);
        }
        if (!env.DB) {
          return jsonResponse({ error: "Customer reviews are temporarily unavailable." }, 503);
        }

        if (request.method === "DELETE") {
          const reviewIds = await readAdminDeleteIds(request);
          if (!reviewIds) return jsonResponse({ error: "Select between 1 and 50 customer reviews to delete." }, 400);
          if (!env.DB.batch) {
            return jsonResponse({ error: "Customer reviews are temporarily unavailable." }, 503);
          }
          const placeholders = reviewIds.map(() => "?").join(", ");
          try {
            const existing = await env.DB.prepare(`
              SELECT id FROM customer_reviews WHERE id IN (${placeholders})
            `).bind(...reviewIds).all<{ id: string }>();
            if (existing.results.length !== reviewIds.length) {
              return jsonResponse({ error: "One or more customer reviews were not found." }, 404);
            }
            const results = await env.DB.batch([
              env.DB.prepare(`
                UPDATE customer_first_game_reviews
                SET customer_email = '', reviewer_name = '', plan_id = '',
                    players_count = 2, rounds_played = 1, cards_completed = 1, game_id = NULL
                WHERE uid IN (
                  SELECT uid FROM customer_reviews WHERE id IN (${placeholders})
                )
              `).bind(...reviewIds),
              env.DB.prepare(`
                DELETE FROM customer_reviews WHERE id IN (${placeholders})
              `).bind(...reviewIds),
              env.DB.prepare(`
                INSERT INTO admin_audit_log
                  (id, action, uid, operator_uid, operator_role, reason, metadata_json, created_at)
                VALUES (?, 'customer_reviews_deleted', NULL, ?, ?, '', ?, datetime('now'))
              `).bind(
                crypto.randomUUID(),
                operator.uid,
                operator.role,
                JSON.stringify({ reviewIds }),
              ),
            ]);
            if (results[1]?.meta?.changes !== reviewIds.length || results[2]?.meta?.changes !== 1) {
              throw new Error("Customer review deletion was incomplete.");
            }
            return jsonResponse({
              ok: true,
              deleted: reviewIds.length,
              lifecycleLocksRetained: true,
            });
          } catch {
            console.error("Admin customer reviews could not be deleted.");
            return jsonResponse({ error: "Customer reviews could not be deleted." }, 503);
          }
        }

        try {
          const reviewsPage = await readAdminReviews(env.DB, new URL(request.url));
          if (!reviewsPage) {
            return jsonResponse({ error: "Invalid review query." }, 400);
          }
          return jsonResponse(reviewsPage);
        } catch {
          console.error("Admin review lookup failed.");
          return jsonResponse({ error: "Customer reviews are temporarily unavailable." }, 503);
        }
      }

      if (pathname === adminPaymentsPath) {
        if (request.method !== "GET") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }

        try {
          await authenticateAdmin(request);
        } catch (error) {
          if (error instanceof FirebaseAdminAuthenticationError) {
            return jsonResponse({ error: "Firebase admin authentication failed." }, 401);
          }
          if (error instanceof FirebaseAdminForbiddenError) {
            return jsonResponse({ error: "Administrator access is required." }, 403);
          }
          if (error instanceof FirebaseSigningKeyUnavailableError) {
            return jsonResponse({ error: "Admin authentication is temporarily unavailable." }, 503);
          }
          throw error;
        }

        if (!env.DB) {
          return jsonResponse({ error: "Admin payments are temporarily unavailable." }, 503);
        }

        try {
          const payments = await readAdminPayments(env.DB, new URL(request.url));
          if (!payments) {
            return jsonResponse({ error: "Invalid payment query." }, 400);
          }
          return jsonResponse(payments);
        } catch {
          console.error("Admin payment lookup failed.");
          return jsonResponse({ error: "Admin payments are temporarily unavailable." }, 503);
        }
      }

      if (pathname === adminDashboardPath) {
        if (request.method !== "GET") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }

        try {
          await authenticateAdmin(request);
        } catch (error) {
          if (error instanceof FirebaseAdminAuthenticationError) {
            return jsonResponse({ error: "Firebase admin authentication failed." }, 401);
          }
          if (error instanceof FirebaseAdminForbiddenError) {
            return jsonResponse({ error: "Administrator access is required." }, 403);
          }
          if (error instanceof FirebaseSigningKeyUnavailableError) {
            return jsonResponse({ error: "Admin authentication is temporarily unavailable." }, 503);
          }
          throw error;
        }

        if (!env.DB) {
          return jsonResponse({ error: "Admin dashboard data is temporarily unavailable." }, 503);
        }

        try {
          const dashboard = await readAdminDashboard(env.DB, new URL(request.url), new Date(now()));
          if (!dashboard) {
            return jsonResponse({ error: "Invalid dashboard date range." }, 400);
          }
          return jsonResponse({
            ...dashboard,
            paymentGatewayConfigured: Boolean(env.RAZORPAY_KEY_ID?.trim() && env.RAZORPAY_KEY_SECRET?.trim()),
          });
        } catch {
          console.error("Admin dashboard analytics could not be loaded.");
          return jsonResponse({ error: "Admin dashboard analytics are temporarily unavailable." }, 503);
        }
      }

      return new Response("JUDO local Worker scaffold", {
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    },
    scheduled(
      controller: { scheduledTime: number },
      env: WorkerEnvironment,
      context: { waitUntil(promise: Promise<unknown>): void },
    ) {
      if (!env.DB) {
        console.error("Scheduled admin maintenance requires D1.");
        return;
      }
      context.waitUntil(Promise.allSettled([
        pruneExpiredAdminActivityLogs(env.DB)
          .then((deleted) => {
            if (deleted > 0) console.info(`Automatically deleted ${deleted} admin activity log(s) older than ${adminActivityRetentionDays} days.`);
          })
          .catch(() => {
            console.error("Expired administrator activity logs could not be pruned.");
          }),
        runScheduledAdminNotifications(env.DB, controller.scheduledTime || now(), env, fetchImpl)
          .then((result) => {
            if (!result.pushConfigured) {
              console.warn("Admin Web Push is not configured; scheduled notifications remain in the admin bell.");
            } else if (result.pushFailed > 0) {
              console.error(`Admin Web Push failed for ${result.pushFailed} delivery attempt(s).`);
            }
          })
          .catch(() => {
            console.error("Scheduled admin notifications could not be processed.");
          }),
        runDueCustomerNotifications(env.DB, controller.scheduledTime || now())
          .catch(() => {
            console.error("Scheduled customer notifications could not be processed.");
          }),
        runDueMarketingEmailCampaigns(
          env.DB,
          controller.scheduledTime || now(),
          env.EMAIL_GATEWAY_URL,
          env.EMAIL_GATEWAY_SECRET,
          fetchImpl,
          idGenerator,
        ).catch(() => {
          console.error("Scheduled marketing email campaigns could not be processed.");
        }),
      ]));
    },
  };
  return {
    ...worker,
    async fetch(request: Request, env: WorkerEnvironment): Promise<Response> {
      if (request.method === "OPTIONS") {
        return corsPreflightResponse(request);
      }
      return addCorsHeaders(request, await worker.fetch(request, env));
    },
  };
}

export default createWorker();
