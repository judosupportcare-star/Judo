import {
  createCustomerNotificationJob,
  type CustomerNotificationDatabase,
} from "./customer-notifications.ts";
import {
  countEligibleMarketingEmailRecipients,
  readEligibleMarketingEmailRecipient,
} from "./customer-marketing-preferences.ts";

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
const allowedChannels = new Set(["email", "in_app", "both"]);
const senderEmail = "judo.supportcare@gmail.com";
const trustedGatewayHostname = "script.google.com";
const officialWorkerHostname = "damp-morning-0d91judo-payment-api.shaikgraphix.workers.dev";
const campaignLeaseMs = 2 * 60_000;
const recipientLeaseMs = 90_000;
const maximumGatewayResponseBytes = 4_096;
const dayMs = 24 * 60 * 60 * 1_000;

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

export interface MarketingEmailDatabase {
  prepare(query: string): Statement;
  batch?(statements: Statement[]): Promise<RunResult[]>;
}

export interface MarketingEmailCampaignInput {
  idempotencyKey: string;
  name: string;
  subject: string;
  message: string;
  imageUrl: string | null;
  senderName: string;
  senderEmail: string;
  audience: string;
  planId: string | null;
  channels: "email" | "in_app" | "both";
  plannedAtMs: number | null;
  repeatEveryDays: number | null;
}

interface CampaignRow {
  id: string;
  idempotency_key: string;
  name: string;
  subject: string;
  message: string;
  image_url: string | null;
  sender_name: string;
  audience: string;
  plan_id: string | null;
  channels: "email" | "in_app" | "both";
  planned_at_ms: number;
  repeat_every_days: number | null;
  next_send_at_ms: number;
  status: string;
  created_by: string;
  created_at_ms: number;
  claimed_until_ms: number;
  run_number: number;
  current_run_id: string | null;
  pause_requested: number;
}

interface RunRow {
  id: string;
  campaign_id: string;
  run_number: number;
  run_type: string;
  channels: "email" | "in_app" | "both";
  scheduled_at_ms: number;
  started_at_ms: number;
  completed_at_ms: number | null;
  status: string;
  in_app_job_id: string | null;
  in_app_status: string;
}

interface DeliveryRow {
  uid: string;
  status: string;
  claimed_until_ms: number;
}

export class MarketingEmailCampaignConflictError extends Error {
  constructor() {
    super("This campaign request key was already used for a different campaign.");
    this.name = "MarketingEmailCampaignConflictError";
  }
}

export class MarketingEmailCampaignEmptyAudienceError extends Error {
  constructor(message = "There are no recipients in the selected audience.") {
    super(message);
    this.name = "MarketingEmailCampaignEmptyAudienceError";
  }
}

export class MarketingEmailCampaignNotFoundError extends Error {
  constructor() {
    super("The marketing campaign could not be found.");
    this.name = "MarketingEmailCampaignNotFoundError";
  }
}

export class MarketingEmailCampaignStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MarketingEmailCampaignStateError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function campaignInputMatches(
  existing: CampaignRow,
  input: MarketingEmailCampaignInput,
  nowMs: number,
  createdBy: string,
) {
  return existing.name === input.name
    && existing.subject === input.subject
    && existing.message === input.message
    && existing.image_url === input.imageUrl
    && existing.sender_name === input.senderName
    && existing.audience === input.audience
    && existing.plan_id === input.planId
    && existing.channels === input.channels
    && (input.plannedAtMs === null
      ? existing.planned_at_ms === existing.created_at_ms
      : existing.planned_at_ms === input.plannedAtMs)
    && existing.repeat_every_days === input.repeatEveryDays
    && existing.created_by === createdBy;
}

export function parseMarketingEmailCampaignInput(
  value: unknown,
  idempotencyKey: string,
  nowMs: number,
): MarketingEmailCampaignInput | null {
  if (!isRecord(value)
    || typeof value.name !== "string"
    || typeof value.subject !== "string"
    || typeof value.message !== "string"
    || typeof value.senderName !== "string"
    || value.senderEmail !== senderEmail
    || typeof value.audience !== "string"
    || !(value.planId === null || typeof value.planId === "string")
    || !allowedChannels.has(String(value.channels))
    || !(value.plannedAtMs === null || Number.isSafeInteger(value.plannedAtMs))
    || !(value.repeatEveryDays === null || Number.isSafeInteger(value.repeatEveryDays))
    || !(value.imageUrl === null || typeof value.imageUrl === "string")
    || !audienceValues.has(value.audience)) {
    return null;
  }

  const name = value.name.trim();
  const subject = value.subject.trim();
  const message = value.message.trim();
  const senderName = value.senderName.trim();
  const imageUrl = typeof value.imageUrl === "string" && value.imageUrl.trim()
    ? value.imageUrl.trim()
    : null;
  const planId = value.planId;
  const plannedAtMs = value.plannedAtMs;
  const repeatEveryDays = value.repeatEveryDays;
  const channels = value.channels as MarketingEmailCampaignInput["channels"];
  if (name.length < 1 || name.length > 100
    || subject.length < 1 || subject.length > 180
    || message.length < 1 || message.length > 10_000
    || senderName.length < 1 || senderName.length > 100
    || (channels !== "email" && message.length > 1_000)
    || (value.audience === "subscription_plan"
      ? typeof planId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(planId)
      : planId !== null)
    || (plannedAtMs !== null
      && (typeof plannedAtMs !== "number" || plannedAtMs <= nowMs || plannedAtMs > Date.UTC(2100, 0, 1)))
    || (repeatEveryDays !== null
      && (typeof repeatEveryDays !== "number" || repeatEveryDays < 1 || repeatEveryDays > 365))
    || (imageUrl !== null && (!/^https:\/\//i.test(imageUrl) || imageUrl.length > 2_048))) {
    return null;
  }
  return {
    idempotencyKey,
    name,
    subject,
    message,
    imageUrl,
    senderName,
    senderEmail,
    audience: value.audience,
    planId,
    channels,
    plannedAtMs,
    repeatEveryDays,
  };
}

async function runStatement(database: MarketingEmailDatabase, statement: Statement) {
  if (!statement.run) {
    throw new Error("Marketing campaign storage is unavailable.");
  }
  return statement.run();
}

async function getCampaign(database: MarketingEmailDatabase, id: string) {
  const result = await database.prepare(`
    SELECT *
    FROM marketing_email_campaigns
    WHERE id = ?
  `).bind(id).all<CampaignRow>();
  return result.results[0] ?? null;
}

async function getRun(database: MarketingEmailDatabase, id: string) {
  const result = await database.prepare(`
    SELECT *
    FROM marketing_email_campaign_runs
    WHERE id = ?
  `).bind(id).all<RunRow>();
  return result.results[0] ?? null;
}

async function insertRecipients(
  database: MarketingEmailDatabase,
  runId: string,
  uids: string[],
) {
  for (let index = 0; index < uids.length; index += 90) {
    const statements = uids.slice(index, index + 90).map((uid) => database.prepare(`
      INSERT OR IGNORE INTO marketing_email_campaign_deliveries (run_id, uid)
      VALUES (?, ?)
    `).bind(runId, uid));
    if (database.batch) {
      await database.batch(statements);
    } else {
      for (const statement of statements) await runStatement(database, statement);
    }
  }
}

export async function createMarketingEmailCampaign(
  database: MarketingEmailDatabase,
  input: MarketingEmailCampaignInput,
  recipientUids: string[],
  eligibleEmailCount: number,
  createdBy: string,
  nowMs: number,
  id: string,
) {
  const existingResult = await database.prepare(`
    SELECT *
    FROM marketing_email_campaigns
    WHERE idempotency_key = ?
  `).bind(input.idempotencyKey).all<CampaignRow>();
  const existing = existingResult.results[0];
  if (existing) {
    if (!campaignInputMatches(existing, input, nowMs, createdBy)) {
      throw new MarketingEmailCampaignConflictError();
    }
    return { campaign: existing, duplicate: true, recipientCount: recipientUids.length };
  }
  if (recipientUids.length === 0) {
    throw new MarketingEmailCampaignEmptyAudienceError();
  }
  if (input.channels === "email" && eligibleEmailCount === 0) {
    throw new MarketingEmailCampaignEmptyAudienceError(
      "No verified, opted-in email addresses are in the selected audience.",
    );
  }

  const plannedAtMs = input.plannedAtMs ?? nowMs;
  const initialStatus = plannedAtMs > nowMs ? "scheduled" : "active";
  await runStatement(database, database.prepare(`
    INSERT INTO marketing_email_campaigns (
      id, idempotency_key, name, subject, message, image_url, sender_name,
      audience, plan_id, channels, planned_at_ms, repeat_every_days,
      next_send_at_ms, status, created_by, created_at_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    id,
    input.idempotencyKey,
    input.name,
    input.subject,
    input.message,
    input.imageUrl,
    input.senderName,
    input.audience,
    input.planId,
    input.channels,
    plannedAtMs,
    input.repeatEveryDays,
    plannedAtMs,
    initialStatus,
    createdBy,
    nowMs,
  ));
  for (let index = 0; index < recipientUids.length; index += 90) {
    const statements = recipientUids.slice(index, index + 90).map((uid) => database.prepare(`
      INSERT INTO marketing_email_campaign_recipients (campaign_id, uid)
      VALUES (?, ?)
    `).bind(id, uid));
    if (database.batch) {
      await database.batch(statements);
    } else {
      for (const statement of statements) await runStatement(database, statement);
    }
  }
  const campaign = await getCampaign(database, id);
  if (!campaign) throw new Error("Marketing campaign could not be loaded after creation.");
  return { campaign, duplicate: false, recipientCount: recipientUids.length };
}

export async function readMarketingEmailCampaignHistory(database: MarketingEmailDatabase) {
  const result = await database.prepare(`
    SELECT campaign.id, campaign.name, campaign.subject, campaign.audience, campaign.plan_id,
           campaign.channels, campaign.planned_at_ms, campaign.repeat_every_days,
           campaign.next_send_at_ms, campaign.status, campaign.created_at_ms,
           campaign.run_number, campaign.current_run_id,
           (SELECT COUNT(*) FROM marketing_email_campaign_recipients AS recipient
            WHERE recipient.campaign_id = campaign.id) AS recipient_count,
           (SELECT COUNT(*) FROM marketing_email_campaign_deliveries AS delivery
            JOIN marketing_email_campaign_runs AS run ON run.id = delivery.run_id
            WHERE run.campaign_id = campaign.id AND delivery.status = 'sent') AS email_sent_count,
           (SELECT COUNT(*) FROM marketing_email_campaign_deliveries AS delivery
            JOIN marketing_email_campaign_runs AS run ON run.id = delivery.run_id
            WHERE run.campaign_id = campaign.id AND delivery.status = 'failed') AS email_failed_count,
           (SELECT run.status FROM marketing_email_campaign_runs AS run
            WHERE run.campaign_id = campaign.id ORDER BY run.run_number DESC LIMIT 1) AS last_run_status,
           (SELECT run.id FROM marketing_email_campaign_runs AS run
            WHERE run.campaign_id = campaign.id ORDER BY run.run_number DESC LIMIT 1) AS last_run_id
    FROM marketing_email_campaigns AS campaign
    ORDER BY campaign.created_at_ms DESC
    LIMIT 100
  `).bind().all<Record<string, unknown>>();
  return result.results;
}

export async function readMarketingEmailCampaignRuns(
  database: MarketingEmailDatabase,
  campaignId: string,
) {
  const result = await database.prepare(`
    SELECT run.id, run.run_number, run.run_type, run.channels, run.scheduled_at_ms,
           run.started_at_ms, run.completed_at_ms, run.status, run.in_app_status,
           COUNT(delivery.uid) AS email_recipient_count,
           SUM(CASE WHEN delivery.status = 'sent' THEN 1 ELSE 0 END) AS email_sent_count,
           SUM(CASE WHEN delivery.status = 'failed' THEN 1 ELSE 0 END) AS email_failed_count,
           SUM(CASE WHEN delivery.status = 'skipped' THEN 1 ELSE 0 END) AS email_skipped_count,
           SUM(CASE WHEN delivery.status IN ('pending', 'sending', 'uncertain') THEN 1 ELSE 0 END) AS email_pending_count
    FROM marketing_email_campaign_runs AS run
    LEFT JOIN marketing_email_campaign_deliveries AS delivery ON delivery.run_id = run.id
    WHERE run.campaign_id = ?
    GROUP BY run.id
    ORDER BY run.run_number DESC
    LIMIT 100
  `).bind(campaignId).all<Record<string, unknown>>();
  return result.results;
}

export async function setMarketingEmailCampaignState(
  database: MarketingEmailDatabase,
  id: string,
  action: "pause" | "resume",
  nowMs: number,
) {
  const campaign = await getCampaign(database, id);
  if (!campaign) throw new MarketingEmailCampaignNotFoundError();
  if (action === "pause") {
    if (campaign.status === "completed" || campaign.status === "failed") {
      throw new MarketingEmailCampaignStateError("Completed campaigns cannot be paused.");
    }
    await runStatement(database, database.prepare(`
      UPDATE marketing_email_campaigns
      SET status = 'paused', pause_requested = 1, claimed_until_ms = 0
      WHERE id = ?
    `).bind(id));
  } else {
    if (campaign.status !== "paused"
      && campaign.status !== "paused_quota"
      && campaign.status !== "paused_error") {
      throw new MarketingEmailCampaignStateError("Only a paused campaign can be resumed.");
    }
    const nextSendAtMs = campaign.current_run_id
      ? nowMs
      : Math.max(campaign.next_send_at_ms, nowMs);
    const status = nextSendAtMs > nowMs ? "scheduled" : "active";
    await runStatement(database, database.prepare(`
      UPDATE marketing_email_campaigns
      SET status = ?, next_send_at_ms = ?, pause_requested = 0, claimed_until_ms = 0
      WHERE id = ?
    `).bind(status, nextSendAtMs, id));
  }
  const updated = await getCampaign(database, id);
  if (!updated) throw new Error("Marketing campaign state could not be reloaded.");
  return updated;
}

export async function createMarketingEmailCampaignResend(
  database: MarketingEmailDatabase,
  campaignId: string,
  scope: "everyone" | "failed_only",
  idempotencyKey: string,
  nowMs: number,
  idGenerator: () => string,
) {
  const existingResult = await database.prepare(`
    SELECT id, campaign_id, run_type
    FROM marketing_email_campaign_runs
    WHERE idempotency_key = ?
  `).bind(idempotencyKey).all<{ id: string; campaign_id: string; run_type: string }>();
  const existingRun = existingResult.results[0];
  if (existingRun) {
    const expectedType = scope === "failed_only" ? "resend_failed" : "resend_all";
    if (existingRun.campaign_id !== campaignId || existingRun.run_type !== expectedType) {
      throw new MarketingEmailCampaignConflictError();
    }
    const existingCampaign = await getCampaign(database, campaignId);
    const existingRecipients = await database.prepare(`
      SELECT COUNT(*) AS count
      FROM marketing_email_campaign_deliveries
      WHERE run_id = ?
    `).bind(existingRun.id).all<{ count: number }>();
    if (!existingCampaign) throw new MarketingEmailCampaignNotFoundError();
    return {
      campaign: existingCampaign,
      runId: existingRun.id,
      recipientCount: Number(existingRecipients.results[0]?.count ?? 0),
      duplicate: true,
    };
  }
  const campaign = await getCampaign(database, campaignId);
  if (!campaign) throw new MarketingEmailCampaignNotFoundError();
  if (campaign.channels === "in_app") {
    throw new MarketingEmailCampaignStateError("This campaign has no email channel to resend.");
  }
  if (["paused", "paused_quota", "paused_error", "sending"].includes(campaign.status)) {
    throw new MarketingEmailCampaignStateError("Pause or finish the current campaign run before resending.");
  }
  const latestRunResult = await database.prepare(`
    SELECT id
    FROM marketing_email_campaign_runs
    WHERE campaign_id = ?
    ORDER BY run_number DESC
    LIMIT 1
  `).bind(campaignId).all<{ id: string }>();
  const latestRunId = latestRunResult.results[0]?.id;
  let uids: string[];
  if (scope === "failed_only") {
    if (!latestRunId) throw new MarketingEmailCampaignStateError("There are no previous email failures to resend.");
    const failedResult = await database.prepare(`
      SELECT uid
      FROM marketing_email_campaign_deliveries
      WHERE run_id = ? AND status = 'failed'
      ORDER BY uid
    `).bind(latestRunId).all<{ uid: string }>();
    uids = failedResult.results.map(({ uid }) => uid);
  } else {
    const recipientResult = await database.prepare(`
      SELECT uid
      FROM marketing_email_campaign_recipients
      WHERE campaign_id = ?
      ORDER BY uid
    `).bind(campaignId).all<{ uid: string }>();
    uids = recipientResult.results.map(({ uid }) => uid);
  }
  if (uids.length === 0) {
    throw new MarketingEmailCampaignEmptyAudienceError(
      scope === "failed_only" ? "There are no failed email recipients to resend." : undefined,
    );
  }

  const runId = idGenerator();
  const nextRunNumber = campaign.run_number + 1;
  const runType = scope === "failed_only" ? "resend_failed" : "resend_all";
  const claim = await runStatement(database, database.prepare(`
    UPDATE marketing_email_campaigns
    SET run_number = ?, current_run_id = ?, status = 'active',
        next_send_at_ms = ?, pause_requested = 0, claimed_until_ms = 0
    WHERE id = ? AND run_number = ? AND current_run_id IS NULL
      AND status NOT IN ('sending', 'paused', 'paused_quota', 'paused_error')
  `).bind(nextRunNumber, runId, nowMs, campaignId, campaign.run_number));
  if (claim.meta?.changes !== 1) {
    throw new MarketingEmailCampaignStateError("The campaign changed while the resend was being created.");
  }
  const updated = await getCampaign(database, campaignId);
  if (!updated || updated.current_run_id !== runId) {
    throw new MarketingEmailCampaignStateError("The campaign changed while the resend was being created.");
  }
  await runStatement(database, database.prepare(`
    INSERT INTO marketing_email_campaign_runs (
      id, campaign_id, idempotency_key, run_number, run_type, channels, scheduled_at_ms,
      started_at_ms, status, in_app_status
    ) VALUES (?, ?, ?, ?, ?, 'email', ?, ?, 'sending', 'skipped')
  `).bind(runId, campaignId, idempotencyKey, nextRunNumber, runType, nowMs, nowMs));
  await insertRecipients(database, runId, uids);
  return { campaign: updated, runId, recipientCount: uids.length, duplicate: false };
}

function encodeBase64Url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function signGatewayPayload(secret: string, timestamp: string, payload: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${timestamp}.${payload}`),
  );
  return encodeBase64Url(new Uint8Array(signature));
}

export function isTrustedEmailGatewayUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      && url.hostname === trustedGatewayHostname
      && url.pathname.startsWith("/macros/s/")
      && url.pathname.endsWith("/exec")
      && !url.username
      && !url.password
      && !url.hash;
  } catch {
    return false;
  }
}

async function callEmailGateway(
  endpoint: string,
  secret: string,
  payload: Record<string, string>,
  fetchImpl: typeof fetch,
  nowMs: number,
) {
  if (!isTrustedEmailGatewayUrl(endpoint) || secret.length < 32) {
    return { status: "configuration_error" as const };
  }
  const timestamp = String(nowMs);
  const serializedPayload = JSON.stringify(payload);
  const signature = await signGatewayPayload(secret, timestamp, serializedPayload);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ timestamp, payload: serializedPayload, signature }),
      cache: "no-store",
      redirect: "follow",
      signal: controller.signal,
    });
    const responseText = await response.text();
    if (!response.ok || responseText.length > maximumGatewayResponseBytes) {
      return { status: "uncertain" as const };
    }
    let result: unknown;
    try {
      result = JSON.parse(responseText);
    } catch {
      return { status: "uncertain" as const };
    }
    if (!isRecord(result) || typeof result.status !== "string") {
      return { status: "uncertain" as const };
    }
    if (result.status === "sent" || result.status === "already_sent") {
      return { status: "sent" as const };
    }
    if (result.status === "quota_exceeded") {
      return { status: "quota_exceeded" as const };
    }
    if (result.status === "failed") {
      return { status: "failed" as const };
    }
    return { status: "uncertain" as const };
  } catch {
    return { status: "uncertain" as const };
  } finally {
    clearTimeout(timeout);
  }
}

async function readDeliveryRows(database: MarketingEmailDatabase, runId: string) {
  const result = await database.prepare(`
    SELECT uid, status, claimed_until_ms
    FROM marketing_email_campaign_deliveries
    WHERE run_id = ?
    ORDER BY uid
  `).bind(runId).all<DeliveryRow>();
  return result.results;
}

async function readDeliverySummary(database: MarketingEmailDatabase, runId: string) {
  const result = await database.prepare(`
    SELECT COUNT(*) AS total,
           SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sent,
           SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
           SUM(CASE WHEN status = 'skipped' THEN 1 ELSE 0 END) AS skipped,
           SUM(CASE WHEN status IN ('pending', 'sending', 'uncertain') THEN 1 ELSE 0 END) AS pending,
           SUM(CASE WHEN status = 'uncertain' THEN 1 ELSE 0 END) AS uncertain
    FROM marketing_email_campaign_deliveries
    WHERE run_id = ?
  `).bind(runId).all<{
    total: number;
    sent: number | null;
    failed: number | null;
    skipped: number | null;
    pending: number | null;
    uncertain: number | null;
  }>();
  const row = result.results[0];
  return {
    total: Number(row?.total ?? 0),
    sent: Number(row?.sent ?? 0),
    failed: Number(row?.failed ?? 0),
    skipped: Number(row?.skipped ?? 0),
    pending: Number(row?.pending ?? 0),
    uncertain: Number(row?.uncertain ?? 0),
  };
}

async function updateDelivery(
  database: MarketingEmailDatabase,
  runId: string,
  uid: string,
  status: string,
  nowMs: number,
  errorCode: string | null = null,
) {
  await runStatement(database, database.prepare(`
    UPDATE marketing_email_campaign_deliveries
    SET status = ?, claimed_until_ms = 0, last_error_code = ?,
        sent_at_ms = CASE WHEN ? = 'sent' THEN ? ELSE sent_at_ms END
    WHERE run_id = ? AND uid = ?
  `).bind(status, errorCode, status, nowMs, runId, uid));
}

async function createScheduledRun(
  database: MarketingEmailDatabase,
  campaign: CampaignRow,
  nowMs: number,
  idGenerator: () => string,
) {
  const runId = idGenerator();
  const runNumber = campaign.run_number + 1;
  await runStatement(database, database.prepare(`
    UPDATE marketing_email_campaigns
    SET run_number = ?, current_run_id = ?
    WHERE id = ? AND status = 'sending' AND run_number = ?
  `).bind(runNumber, runId, campaign.id, campaign.run_number));
  const updated = await getCampaign(database, campaign.id);
  if (!updated || updated.current_run_id !== runId) {
    throw new Error("Marketing campaign run could not be claimed.");
  }
  await runStatement(database, database.prepare(`
    INSERT INTO marketing_email_campaign_runs (
      id, campaign_id, run_number, run_type, channels, scheduled_at_ms,
      started_at_ms, status
    ) VALUES (?, ?, ?, 'scheduled', ?, ?, ?, 'sending')
  `).bind(
    runId,
    campaign.id,
    runNumber,
    campaign.channels,
    campaign.next_send_at_ms,
    nowMs,
  ));
  const recipients = await database.prepare(`
    SELECT uid
    FROM marketing_email_campaign_recipients
    WHERE campaign_id = ?
    ORDER BY uid
  `).bind(campaign.id).all<{ uid: string }>();
  await insertRecipients(database, runId, recipients.results.map(({ uid }) => uid));
  return getRun(database, runId);
}

async function pauseCampaignForDeliveryIssue(
  database: MarketingEmailDatabase,
  campaignId: string,
  runId: string,
  status: "paused_quota" | "paused_error",
  errorCode: string | null,
) {
  await runStatement(database, database.prepare(`
    UPDATE marketing_email_campaign_runs
    SET status = ?
    WHERE id = ?
  `).bind(status, runId));
  await runStatement(database, database.prepare(`
    UPDATE marketing_email_campaigns
    SET status = ?, claimed_until_ms = 0
    WHERE id = ?
  `).bind(status, campaignId));
  if (errorCode) {
    console.error(`Marketing email campaign paused: ${errorCode}.`);
  }
}

async function finishRun(
  database: MarketingEmailDatabase,
  campaign: CampaignRow,
  run: RunRow,
  nowMs: number,
) {
  const summary = await readDeliverySummary(database, run.id);
  if (summary.pending > 0) return;
  const status = summary.failed === 0
    ? "sent"
    : summary.sent > 0 || summary.skipped > 0
      ? "partially_sent"
      : "failed";
  await runStatement(database, database.prepare(`
    UPDATE marketing_email_campaign_runs
    SET status = ?, completed_at_ms = ?
    WHERE id = ?
  `).bind(status, nowMs, run.id));
  const repeatDays = campaign.repeat_every_days;
  const nextSendAtMs = repeatDays
    ? (run.scheduled_at_ms + repeatDays * dayMs > nowMs
      ? run.scheduled_at_ms + repeatDays * dayMs
      : nowMs + repeatDays * dayMs)
    : campaign.next_send_at_ms;
  await runStatement(database, database.prepare(`
    UPDATE marketing_email_campaigns
    SET status = ?, next_send_at_ms = ?, current_run_id = NULL,
        claimed_until_ms = 0, pause_requested = 0
    WHERE id = ? AND current_run_id = ?
  `).bind(repeatDays ? "active" : "completed", nextSendAtMs, campaign.id, run.id));
}

async function processCampaignRun(
  database: MarketingEmailDatabase,
  campaignId: string,
  endpoint: string,
  secret: string,
  nowMs: number,
  fetchImpl: typeof fetch,
  idGenerator: () => string,
) {
  let campaign = await getCampaign(database, campaignId);
  if (!campaign || campaign.status !== "sending" || campaign.pause_requested === 1) return;
  let run = campaign.current_run_id ? await getRun(database, campaign.current_run_id) : null;
  if (!run) {
    run = await createScheduledRun(database, campaign, nowMs, idGenerator);
    campaign = await getCampaign(database, campaignId);
    if (!run || !campaign) throw new Error("Marketing campaign run could not be initialized.");
  }

  if ((run.channels === "in_app" || run.channels === "both")
    && run.in_app_status !== "sent"
    && run.in_app_status !== "partially_sent") {
    const recipients = await database.prepare(`
      SELECT uid
      FROM marketing_email_campaign_recipients
      WHERE campaign_id = ?
      ORDER BY uid
    `).bind(campaign.id).all<{ uid: string }>();
    try {
      const result = await createCustomerNotificationJob(
        database as CustomerNotificationDatabase,
        {
          id: idGenerator(),
          idempotencyKey: run.id,
          title: campaign.subject.slice(0, 120),
          message: campaign.message.slice(0, 1_000),
          type: "promotional",
          audience: campaign.audience,
          planId: campaign.plan_id,
          plannedAtMs: null,
        },
        recipients.results.map(({ uid }) => uid),
        campaign.created_by,
        nowMs,
      );
      const inAppStatus = result.job.status === "sent" ? "sent"
        : result.job.status === "partially_sent" ? "partially_sent" : "failed";
      await runStatement(database, database.prepare(`
        UPDATE marketing_email_campaign_runs
        SET in_app_job_id = ?, in_app_status = ?
        WHERE id = ?
      `).bind(result.job.id, inAppStatus, run.id));
      run = await getRun(database, run.id) ?? run;
    } catch {
      await runStatement(database, database.prepare(`
        UPDATE marketing_email_campaign_runs
        SET in_app_status = 'failed'
        WHERE id = ?
      `).bind(run.id));
      console.error("Marketing campaign in-app notifications could not be processed.");
    }
  }

  if (run.channels === "email" || run.channels === "both") {
    if (!isTrustedEmailGatewayUrl(endpoint) || secret.length < 32) {
      await pauseCampaignForDeliveryIssue(database, campaign.id, run.id, "paused_error", "gateway_not_configured");
      return;
    }
    const deliveries = await readDeliveryRows(database, run.id);
    for (const delivery of deliveries) {
      if (delivery.status === "sent" || delivery.status === "skipped" || delivery.status === "failed"
        || delivery.status === "uncertain") continue;
      if (delivery.status === "sending" && delivery.claimed_until_ms >= nowMs) continue;

      campaign = await getCampaign(database, campaign.id);
      if (!campaign || campaign.status !== "sending" || campaign.pause_requested === 1) {
        await runStatement(database, database.prepare(`
          UPDATE marketing_email_campaign_runs SET status = 'paused' WHERE id = ?
        `).bind(run.id));
        return;
      }

      const preference = await readEligibleMarketingEmailRecipient(database, delivery.uid);
      if (!preference) {
        await updateDelivery(database, run.id, delivery.uid, "skipped", nowMs, "not_opted_in_or_verified");
        continue;
      }

      const claim = await runStatement(database, database.prepare(`
        UPDATE marketing_email_campaign_deliveries
        SET status = 'sending', attempts = attempts + 1, claimed_until_ms = ?
        WHERE run_id = ? AND uid = ?
          AND (status = 'pending' OR (status = 'sending' AND claimed_until_ms < ?))
      `).bind(nowMs + recipientLeaseMs, run.id, delivery.uid, nowMs));
      if (claim.meta?.changes !== 1) continue;

      const unsubscribeUrl = `https://${officialWorkerHostname}/v1/customer/marketing-email-unsubscribe?token=${encodeURIComponent(preference.unsubscribe_token)}`;
      const gatewayResult = await callEmailGateway(endpoint, secret, {
        deliveryId: `${run.id}:${delivery.uid}`,
        to: preference.email,
        senderEmail,
        senderName: campaign.sender_name,
        subject: campaign.subject,
        message: campaign.message,
        imageUrl: campaign.image_url ?? "",
        unsubscribeUrl,
      }, fetchImpl, nowMs);

      if (gatewayResult.status === "sent") {
        await updateDelivery(database, run.id, delivery.uid, "sent", nowMs);
      } else if (gatewayResult.status === "quota_exceeded") {
        await updateDelivery(database, run.id, delivery.uid, "pending", nowMs, "gmail_quota_exceeded");
        await pauseCampaignForDeliveryIssue(database, campaign.id, run.id, "paused_quota", "gmail_daily_quota_reached");
        return;
      } else if (gatewayResult.status === "failed") {
        await updateDelivery(database, run.id, delivery.uid, "failed", nowMs, "gmail_send_failed");
      } else {
        await updateDelivery(
          database,
          run.id,
          delivery.uid,
          "uncertain",
          nowMs,
          gatewayResult.status === "configuration_error" ? "gateway_not_configured" : "gateway_result_unknown",
        );
        await pauseCampaignForDeliveryIssue(database, campaign.id, run.id, "paused_error", "gateway_result_unknown");
        return;
      }
    }
  }

  campaign = await getCampaign(database, campaign.id);
  run = await getRun(database, run.id);
  if (!campaign || !run || campaign.status !== "sending" || campaign.pause_requested === 1) return;
  await finishRun(database, campaign, run, nowMs);
}

export async function runDueMarketingEmailCampaigns(
  database: MarketingEmailDatabase,
  nowMs: number,
  gatewayUrl: string | undefined,
  gatewaySecret: string | undefined,
  fetchImpl: typeof fetch = fetch,
  idGenerator: () => string = () => crypto.randomUUID(),
) {
  const due = await database.prepare(`
    SELECT id
    FROM marketing_email_campaigns
    WHERE ((status IN ('scheduled', 'active') AND next_send_at_ms <= ?)
       OR (status = 'sending' AND claimed_until_ms < ?))
      AND pause_requested = 0
    ORDER BY next_send_at_ms
    LIMIT 10
  `).bind(nowMs, nowMs).all<{ id: string }>();
  let processed = 0;
  for (const { id } of due.results) {
    const claim = await runStatement(database, database.prepare(`
      UPDATE marketing_email_campaigns
      SET status = 'sending', claimed_until_ms = ?
      WHERE id = ?
        AND pause_requested = 0
        AND ((status IN ('scheduled', 'active') AND next_send_at_ms <= ?)
          OR (status = 'sending' AND claimed_until_ms < ?))
    `).bind(nowMs + campaignLeaseMs, id, nowMs, nowMs));
    if (claim.meta?.changes !== 1) continue;
    await processCampaignRun(
      database,
      id,
      gatewayUrl ?? "",
      gatewaySecret ?? "",
      nowMs,
      fetchImpl,
      idGenerator,
    );
    processed += 1;
  }
  return processed;
}

export async function countCampaignEligibleEmails(
  database: MarketingEmailDatabase,
  recipientUids: string[],
) {
  return countEligibleMarketingEmailRecipients(database, recipientUids);
}
