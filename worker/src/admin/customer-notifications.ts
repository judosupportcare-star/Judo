const firestoreUsersUrl =
  "https://firestore.googleapis.com/v1/projects/judo-20058/databases/(default)/documents/users";
const audienceValues = new Set([
  "all_customers",
  "new_customers",
  "active_customers",
  "inactive_customers",
  "trial_users",
  "active_subscribers",
  "expired_subscribers",
  "subscription_plan",
]);
const notificationTypes = new Set([
  "general_announcement",
  "promotional",
  "subscription",
  "payment",
  "game_update",
  "important_alert",
]);
const profilePageSize = 1_000;
const maximumProfilePages = 20;
const recentCustomerWindowMs = 30 * 24 * 60 * 60 * 1_000;

interface QueryResult<T> {
  results: T[];
}

interface RunResult {
  meta?: { changes?: number };
}

interface Statement {
  bind(...values: (string | number | null)[]): Statement;
  all<T>(): Promise<QueryResult<T>>;
  run?(): Promise<RunResult>;
}

export interface CustomerNotificationDatabase {
  prepare(query: string): Statement;
  batch?(statements: Statement[]): Promise<RunResult[]>;
}

interface FirestoreProfile {
  uid: string;
  createdAtMs: number | null;
}

interface Entitlement {
  uid: string;
  plan_id: string;
  starts_at_ms: number;
  expires_at_ms: number | null;
}

export interface CustomerNotificationInput {
  id: string;
  idempotencyKey: string;
  title: string;
  message: string;
  type: string;
  audience: string;
  planId: string | null;
  plannedAtMs: number | null;
}

export interface CustomerNotificationJob {
  id: string;
  title: string;
  message: string;
  notification_type: string;
  audience: string;
  plan_id: string | null;
  created_by: string;
  created_at_ms: number;
  planned_at_ms: number;
  status: string;
  total_recipients: number;
  sent_count: number;
  failed_count: number;
}

export class CustomerNotificationConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CustomerNotificationConflictError";
  }
}

export class CustomerNotificationEmptyAudienceError extends Error {
  constructor(message = "There are no eligible customers in the selected audience.") {
    super(message);
    this.name = "CustomerNotificationEmptyAudienceError";
  }
}

export class CustomerNotificationStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CustomerNotificationStateError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function firestoreTimestamp(value: unknown): number | null {
  if (!isRecord(value) || typeof value.timestampValue !== "string") {
    return null;
  }
  const parsed = Date.parse(value.timestampValue);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseFirestoreProfile(value: unknown): FirestoreProfile | null {
  if (!isRecord(value) || typeof value.name !== "string") {
    return null;
  }
  const uid = value.name.split("/").at(-1) ?? "";
  if (!uid || uid.length > 128) {
    return null;
  }
  const fields = isRecord(value.fields) ? value.fields : {};
  return {
    uid,
    createdAtMs: firestoreTimestamp(fields.createdAt),
  };
}

function getBearerToken(request: Request): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "");
  return match?.[1] ?? null;
}

async function listProfiles(
  token: string,
  fetchImpl: typeof fetch,
): Promise<FirestoreProfile[]> {
  const profiles: FirestoreProfile[] = [];
  let pageToken = "";
  for (let page = 0; page < maximumProfilePages; page += 1) {
    const url = new URL(firestoreUsersUrl);
    url.searchParams.set("pageSize", String(profilePageSize));
    if (pageToken) {
      url.searchParams.set("pageToken", pageToken);
    }

    let response: Response;
    try {
      response = await fetchImpl(url, {
        headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      });
    } catch {
      throw new Error("Registered customer records are temporarily unavailable.");
    }
    if (!response.ok) {
      throw new Error("Registered customer records are temporarily unavailable.");
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new Error("Registered customer records returned an invalid response.");
    }
    if (!isRecord(body) || (body.documents !== undefined && !Array.isArray(body.documents))) {
      throw new Error("Registered customer records returned an invalid response.");
    }
    for (const document of (body.documents ?? []) as unknown[]) {
      const profile = parseFirestoreProfile(document);
      if (profile) {
        profiles.push(profile);
      }
    }
    if (typeof body.nextPageToken !== "string" || !body.nextPageToken) {
      return profiles;
    }
    pageToken = body.nextPageToken;
  }
  throw new Error("The customer audience exceeds the safe processing limit.");
}

async function readSubscriptionPlans(database: CustomerNotificationDatabase) {
  const result = await database.prepare(`
    SELECT id, name
    FROM subscription_plans
    ORDER BY display_order, id
  `).bind().all<{ id: string; name: string }>();
  return result.results;
}

export async function readCustomerNotificationOptions(database: CustomerNotificationDatabase) {
  return { plans: await readSubscriptionPlans(database) };
}

export async function resolveCustomerNotificationRecipients(
  database: CustomerNotificationDatabase,
  request: Request,
  audience: string,
  planId: string | null,
  nowMs: number,
  fetchImpl: typeof fetch = fetch,
): Promise<string[]> {
  if (!audienceValues.has(audience)) {
    throw new Error("Select a valid customer audience.");
  }
  if (audience === "subscription_plan") {
    if (!planId || !(await readSubscriptionPlans(database)).some((plan) => plan.id === planId)) {
      throw new Error("Select an available subscription plan.");
    }
  } else if (planId) {
    throw new Error("A subscription plan is only valid for the selected-plan audience.");
  }

  const token = getBearerToken(request);
  if (!token) {
    throw new Error("Administrator authentication is required to load customer records.");
  }
  const profiles = await listProfiles(token, fetchImpl);
  if (profiles.length === 0) {
    return [];
  }

  const [accounts, entitlements, trials] = await Promise.all([
    database.prepare(`
      SELECT uid, status
      FROM customer_account_status
    `).bind().all<{ uid: string; status: string }>(),
    database.prepare(`
      SELECT uid, plan_id, starts_at_ms, expires_at_ms
      FROM customer_entitlements
      WHERE status != 'revoked'
    `).bind().all<Entitlement>(),
    database.prepare(`
      SELECT uid
      FROM customer_first_game_reviews
      WHERE access_type = 'trial'
    `).bind().all<{ uid: string }>(),
  ]);
  const accountStatusByUid = new Map(accounts.results.map((account) => [account.uid, account.status]));
  const activePlanUids = new Map<string, Set<string>>();
  const activeSubscribers = new Set<string>();
  const expiredSubscribers = new Set<string>();
  for (const entitlement of entitlements.results) {
    if (entitlement.starts_at_ms <= nowMs
      && (entitlement.expires_at_ms === null || entitlement.expires_at_ms > nowMs)) {
      activeSubscribers.add(entitlement.uid);
      const uidsForPlan = activePlanUids.get(entitlement.plan_id) ?? new Set<string>();
      uidsForPlan.add(entitlement.uid);
      activePlanUids.set(entitlement.plan_id, uidsForPlan);
    } else if (entitlement.expires_at_ms !== null && entitlement.expires_at_ms <= nowMs) {
      expiredSubscribers.add(entitlement.uid);
    }
  }
  for (const uid of activeSubscribers) {
    expiredSubscribers.delete(uid);
  }
  const trialUsers = new Set(trials.results.map((trial) => trial.uid));
  const newCustomerCutoff = nowMs - recentCustomerWindowMs;

  return [...new Set(profiles.filter((profile) => {
    const accountStatus = accountStatusByUid.get(profile.uid) ?? "active";
    const accountIsActive = accountStatus === "active";
    switch (audience) {
      case "all_customers":
        return true;
      case "new_customers":
        return accountIsActive && profile.createdAtMs !== null && profile.createdAtMs >= newCustomerCutoff;
      case "active_customers":
        return accountIsActive;
      case "inactive_customers":
        return accountStatus === "suspended" || accountStatus === "delete_requested";
      case "trial_users":
        return accountIsActive && trialUsers.has(profile.uid);
      case "active_subscribers":
        return accountIsActive && activeSubscribers.has(profile.uid);
      case "expired_subscribers":
        return accountIsActive && expiredSubscribers.has(profile.uid);
      case "subscription_plan":
        return accountIsActive && Boolean(planId && activePlanUids.get(planId)?.has(profile.uid));
      default:
        return false;
    }
  }).map((profile) => profile.uid))].sort();
}

export function parseCustomerNotificationInput(
  value: unknown,
  idempotencyKey: string,
  nowMs: number,
): Omit<CustomerNotificationInput, "id"> | null {
  if (!isRecord(value)
    || typeof value.title !== "string"
    || typeof value.message !== "string"
    || typeof value.type !== "string"
    || typeof value.audience !== "string"
    || !(value.planId === null || typeof value.planId === "string")
    || !(value.plannedAtMs === null || Number.isSafeInteger(value.plannedAtMs))
    || !notificationTypes.has(value.type)
    || !audienceValues.has(value.audience)) {
    return null;
  }
  const title = value.title.trim();
  const message = value.message.trim();
  const planId = value.planId;
  const plannedAtMs = value.plannedAtMs;
  if (title.length < 1 || title.length > 120
    || message.length < 1 || message.length > 1_000
    || (value.audience === "subscription_plan"
      ? typeof planId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(planId)
      : planId !== null)
    || (plannedAtMs !== null
      && (typeof plannedAtMs !== "number" || plannedAtMs <= nowMs || plannedAtMs > Date.UTC(2100, 0, 1)))) {
    return null;
  }
  return {
    idempotencyKey,
    title,
    message,
    type: value.type,
    audience: value.audience,
    planId,
    plannedAtMs,
  };
}

async function runStatement(statement: Statement) {
  if (!statement.run) {
    throw new Error("Customer notification storage is unavailable.");
  }
  return statement.run();
}

async function getJob(database: CustomerNotificationDatabase, id: string) {
  return database.prepare(`
    SELECT id, title, message, notification_type, audience, plan_id, created_by,
           created_at_ms, planned_at_ms, status, total_recipients, sent_count, failed_count
    FROM customer_notification_jobs
    WHERE id = ?
  `).bind(id).all<CustomerNotificationJob>().then((result) => result.results[0] ?? null);
}

async function updateJobDeliverySummary(database: CustomerNotificationDatabase, id: string) {
  const counts = await database.prepare(`
    SELECT COUNT(*) AS total,
           SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sent,
           SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
           SUM(CASE WHEN status = 'queued' THEN 1 ELSE 0 END) AS queued
    FROM customer_notification_recipients
    WHERE job_id = ?
  `).bind(id).all<{ total: number; sent: number | null; failed: number | null; queued: number | null }>();
  const row = counts.results[0];
  if (!row) {
    throw new Error("Customer notification delivery status could not be read.");
  }
  const total = Number(row.total ?? 0);
  const sent = Number(row.sent ?? 0);
  const failed = Number(row.failed ?? 0);
  const queued = Number(row.queued ?? 0);
  const status = queued > 0
    ? "sending"
    : total > 0 && sent === total
      ? "sent"
      : sent > 0
        ? "partially_sent"
        : "failed";
  await runStatement(database.prepare(`
    UPDATE customer_notification_jobs
    SET status = ?, sent_count = ?, failed_count = ?, claimed_until_ms = 0
    WHERE id = ?
  `).bind(status, sent, failed, id));
  return { status, sentCount: sent, failedCount: failed, totalAttempted: sent + failed };
}

async function processJobTargets(database: CustomerNotificationDatabase, jobId: string, nowMs: number) {
  const result = await database.prepare(`
    SELECT uid
    FROM customer_notification_recipients
    WHERE job_id = ? AND status = 'queued'
    ORDER BY uid
  `).bind(jobId).all<{ uid: string }>();
  const targets = result.results;
  for (let index = 0; index < targets.length; index += 100) {
    const chunk = targets.slice(index, index + 100);
    const statements = chunk.map(({ uid }) => database.prepare(`
      UPDATE customer_notification_recipients
      SET status = 'sent', processed_at_ms = ?
      WHERE job_id = ? AND uid = ? AND status = 'queued'
    `).bind(nowMs, jobId, uid));
    try {
      if (database.batch) {
        await database.batch(statements);
      } else {
        for (const statement of statements) {
          await runStatement(statement);
        }
      }
    } catch {
      for (const { uid } of chunk) {
        try {
          await runStatement(database.prepare(`
            UPDATE customer_notification_recipients
            SET status = 'sent', processed_at_ms = ?
            WHERE job_id = ? AND uid = ? AND status = 'queued'
          `).bind(nowMs, jobId, uid));
        } catch {
          try {
            await runStatement(database.prepare(`
              UPDATE customer_notification_recipients
              SET status = 'failed', error_message = 'Could not save this in-app notification.',
                  processed_at_ms = ?
              WHERE job_id = ? AND uid = ? AND status = 'queued'
            `).bind(nowMs, jobId, uid));
          } catch {
            console.error("Could not persist a customer notification delivery result.");
          }
        }
      }
    }
  }
  return updateJobDeliverySummary(database, jobId);
}

export async function createCustomerNotificationJob(
  database: CustomerNotificationDatabase,
  input: CustomerNotificationInput,
  recipientUids: string[],
  createdBy: string,
  nowMs: number,
) {
  const existingResult = await database.prepare(`
    SELECT id, title, message, notification_type, audience, plan_id, created_by,
           created_at_ms, planned_at_ms, status, total_recipients, sent_count, failed_count
    FROM customer_notification_jobs
    WHERE idempotency_key = ?
  `).bind(input.idempotencyKey).all<CustomerNotificationJob>();
  const existing = existingResult.results[0];
  if (existing) {
    const sameRequest = existing.title === input.title
      && existing.message === input.message
      && existing.notification_type === input.type
      && existing.audience === input.audience
      && existing.plan_id === input.planId
      && (input.plannedAtMs === null
        ? existing.planned_at_ms === existing.created_at_ms
        : existing.planned_at_ms === input.plannedAtMs)
      && existing.created_by === createdBy;
    if (!sameRequest) {
      throw new CustomerNotificationConflictError(
        "This send request key was already used for a different notification.",
      );
    }
    return { job: existing, duplicate: true };
  }
  if (recipientUids.length === 0) {
    throw new CustomerNotificationEmptyAudienceError();
  }

  const plannedAtMs = input.plannedAtMs ?? nowMs;
  const initialStatus = input.plannedAtMs === null ? "sending" : "scheduled";
  await runStatement(database.prepare(`
    INSERT INTO customer_notification_jobs (
      id, idempotency_key, title, message, notification_type, audience, plan_id,
      created_by, created_at_ms, planned_at_ms, status, total_recipients
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    input.id,
    input.idempotencyKey,
    input.title,
    input.message,
    input.type,
    input.audience,
    input.planId,
    createdBy,
    nowMs,
    plannedAtMs,
    initialStatus,
    recipientUids.length,
  ));

  for (let index = 0; index < recipientUids.length; index += 100) {
    const chunk = recipientUids.slice(index, index + 100);
    const statements = chunk.map((uid) => database.prepare(`
      INSERT INTO customer_notification_recipients (job_id, uid)
      VALUES (?, ?)
    `).bind(input.id, uid));
    if (database.batch) {
      await database.batch(statements);
    } else {
      for (const statement of statements) {
        await runStatement(statement);
      }
    }
  }

  if (input.plannedAtMs === null) {
    const delivery = await processJobTargets(database, input.id, nowMs);
    const job = await getJob(database, input.id);
    if (!job) throw new Error("Customer notification history could not be loaded.");
    return { job, duplicate: false, delivery };
  }

  const job = await getJob(database, input.id);
  if (!job) throw new Error("Scheduled customer notification could not be loaded.");
  return { job, duplicate: false };
}

export async function resendCustomerNotificationJob(
  database: CustomerNotificationDatabase,
  jobId: string,
  scope: "everyone" | "failed_only",
  idempotencyKey: string,
  createdBy: string,
  nowMs: number,
  newJobId: string,
) {
  const original = await getJob(database, jobId);
  if (!original) {
    throw new CustomerNotificationStateError("The notification could not be found.");
  }
  if (original.status === "scheduled" || original.status === "sending") {
    throw new CustomerNotificationStateError("Wait until the scheduled notification finishes before resending it.");
  }
  const recipients = await database.prepare(`
    SELECT uid
    FROM customer_notification_recipients
    WHERE job_id = ? AND (? = 'everyone' OR status = 'failed')
    ORDER BY uid
  `).bind(jobId, scope).all<{ uid: string }>();
  const recipientUids = recipients.results.map(({ uid }) => uid);
  if (recipientUids.length === 0) {
    throw new CustomerNotificationEmptyAudienceError(
      scope === "failed_only" ? "There are no failed in-app recipients to resend." : undefined,
    );
  }
  return createCustomerNotificationJob(
    database,
    {
      id: newJobId,
      idempotencyKey,
      title: original.title,
      message: original.message,
      type: original.notification_type,
      audience: original.audience,
      planId: original.plan_id,
      plannedAtMs: null,
    },
    recipientUids,
    createdBy,
    nowMs,
  );
}

export async function readCustomerNotificationHistory(database: CustomerNotificationDatabase) {
  const result = await database.prepare(`
    SELECT job.id, job.title, job.notification_type, job.audience, job.plan_id,
           job.created_at_ms, job.planned_at_ms, job.status, job.total_recipients,
           job.sent_count, job.failed_count
    FROM customer_notification_jobs AS job
    ORDER BY job.created_at_ms DESC
    LIMIT 100
  `).bind().all<Omit<CustomerNotificationJob, "message" | "created_by">>();
  return result.results;
}

export async function runDueCustomerNotifications(
  database: CustomerNotificationDatabase,
  nowMs: number,
) {
  const due = await database.prepare(`
    SELECT id
    FROM customer_notification_jobs
    WHERE (status = 'scheduled' AND planned_at_ms <= ?)
       OR (status = 'sending' AND claimed_until_ms < ?)
    ORDER BY planned_at_ms
    LIMIT 20
  `).bind(nowMs, nowMs).all<{ id: string }>();
  let processed = 0;
  for (const { id } of due.results) {
    const claim = await runStatement(database.prepare(`
      UPDATE customer_notification_jobs
      SET status = 'sending', claimed_until_ms = ?
      WHERE id = ?
        AND ((status = 'scheduled' AND planned_at_ms <= ?)
          OR (status = 'sending' AND claimed_until_ms < ?))
    `).bind(nowMs + 5 * 60_000, id, nowMs, nowMs));
    if (claim.meta?.changes !== 1) continue;
    await processJobTargets(database, id, nowMs);
    processed += 1;
  }
  return processed;
}

export async function listCustomerInbox(
  database: CustomerNotificationDatabase,
  uid: string,
) {
  const result = await database.prepare(`
    SELECT job.id, job.title, job.message, job.notification_type,
           job.created_at_ms, recipient.read_at_ms
    FROM customer_notification_recipients AS recipient
    JOIN customer_notification_jobs AS job ON job.id = recipient.job_id
    WHERE recipient.uid = ? AND recipient.status = 'sent'
    ORDER BY job.created_at_ms DESC
    LIMIT 100
  `).bind(uid).all<{
    id: string;
    title: string;
    message: string;
    notification_type: string;
    created_at_ms: number;
    read_at_ms: number | null;
  }>();
  return result.results;
}

export async function markCustomerInboxRead(
  database: CustomerNotificationDatabase,
  uid: string,
  notificationIds: string[],
  nowMs: number,
) {
  if (notificationIds.length < 1 || notificationIds.length > 100
    || notificationIds.some((id) => !/^[A-Za-z0-9_-]{1,128}$/.test(id))) {
    throw new Error("Select valid customer notifications to mark as read.");
  }
  const placeholders = notificationIds.map(() => "?").join(", ");
  const result = await runStatement(database.prepare(`
    UPDATE customer_notification_recipients
    SET read_at_ms = COALESCE(read_at_ms, ?)
    WHERE uid = ? AND status = 'sent' AND job_id IN (${placeholders})
  `).bind(nowMs, uid, ...notificationIds));
  return result.meta?.changes ?? 0;
}
