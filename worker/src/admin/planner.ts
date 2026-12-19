interface PlannerResult<T> {
  results: T[];
}

interface PlannerRunResult {
  meta?: { changes?: number };
}

interface PlannerStatement {
  bind(...values: (number | string | null)[]): PlannerStatement;
  all<T>(): Promise<PlannerResult<T>>;
  run?(): Promise<PlannerRunResult>;
}

export interface PlannerDatabase {
  prepare(query: string): PlannerStatement;
  batch?(statements: PlannerStatement[]): Promise<PlannerRunResult[]>;
}

export interface PlannerItemInput {
  title: string;
  notes: string;
  startsAtMs: number;
  reminderLeadMinutes: number;
}

export interface AdminPushEnvironment {
  ADMIN_VAPID_PUBLIC_KEY?: string;
  ADMIN_VAPID_PRIVATE_JWK?: string;
  ADMIN_VAPID_SUBJECT?: string;
}

interface PlannerOperator {
  uid: string;
  role: "owner" | "admin";
}

interface PushSubscriptionRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

interface PendingPushRow {
  event_id: string;
  type: string;
  title: string;
  message: string;
  target_page: string;
  target_id: string;
  subscription_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  attempts: number | null;
}

const plannerIdPattern = /^[0-9a-f-]{36}$/i;
const allowedReminderLeadMinutes = new Set([0, 15, 60]);
const maximumPlannerDateMs = Date.UTC(2100, 0, 1);
const encoder = new TextEncoder();

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

async function runStatement(statement: PlannerStatement) {
  if (!statement.run) {
    throw new Error("Planner database writes are unavailable.");
  }
  return statement.run();
}

export function parsePlannerItemInput(value: unknown): PlannerItemInput | null {
  if (!isRecord(value)
    || Object.keys(value).length !== 4
    || typeof value.title !== "string"
    || typeof value.notes !== "string"
    || !Number.isSafeInteger(value.startsAtMs)
    || !Number.isSafeInteger(value.reminderLeadMinutes)) {
    return null;
  }
  const title = value.title.trim();
  const notes = value.notes.trim();
  const startsAtMs = Number(value.startsAtMs);
  const reminderLeadMinutes = Number(value.reminderLeadMinutes);
  if (title.length < 1
    || title.length > 120
    || notes.length > 4_000
    || startsAtMs < 1
    || startsAtMs > maximumPlannerDateMs
    || !allowedReminderLeadMinutes.has(reminderLeadMinutes)) {
    return null;
  }
  return { title, notes, startsAtMs, reminderLeadMinutes };
}

export async function listPlannerItems(database: PlannerDatabase) {
  const result = await database.prepare(`
    SELECT id, title, notes, starts_at_ms, reminder_lead_minutes,
           created_by, updated_by, created_at, updated_at
    FROM admin_planner_items
    ORDER BY starts_at_ms ASC, created_at ASC
    LIMIT 500
  `).all<{
    id: string;
    title: string;
    notes: string;
    starts_at_ms: number;
    reminder_lead_minutes: number;
    created_by: string;
    updated_by: string;
    created_at: string;
    updated_at: string;
  }>();
  return result.results.map((item) => ({
    id: item.id,
    title: item.title,
    notes: item.notes,
    startsAtMs: item.starts_at_ms,
    reminderLeadMinutes: item.reminder_lead_minutes,
    createdBy: item.created_by,
    updatedBy: item.updated_by,
    createdAt: item.created_at,
    updatedAt: item.updated_at,
  }));
}

export async function savePlannerItem(
  database: PlannerDatabase,
  input: PlannerItemInput,
  operator: PlannerOperator,
  itemId?: string,
) {
  if (!database.batch) {
    throw new Error("Planner changes cannot be saved.");
  }
  const id = itemId ?? crypto.randomUUID();
  const reminderAtMs = input.startsAtMs - input.reminderLeadMinutes * 60_000;
  const statements = itemId
    ? [
      database.prepare(`
        UPDATE admin_planner_items
        SET title = ?, notes = ?, starts_at_ms = ?, reminder_lead_minutes = ?,
            reminder_at_ms = ?, reminder_processed_at_ms = NULL,
            updated_by = ?, updated_at = datetime('now')
        WHERE id = ?
      `).bind(
        input.title,
        input.notes,
        input.startsAtMs,
        input.reminderLeadMinutes,
        reminderAtMs,
        operator.uid,
        id,
      ),
      database.prepare(`
        INSERT INTO admin_audit_log
          (id, action, uid, operator_uid, operator_role, reason, metadata_json, created_at)
        SELECT ?, 'planner_item_updated', NULL, ?, ?, '', ?, datetime('now')
        WHERE changes() = 1
      `).bind(
        crypto.randomUUID(),
        operator.uid,
        operator.role,
        JSON.stringify({ itemId: id, title: input.title, startsAtMs: input.startsAtMs }),
      ),
    ]
    : [
      database.prepare(`
        INSERT INTO admin_planner_items
          (id, title, notes, starts_at_ms, reminder_lead_minutes, reminder_at_ms, created_by, updated_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        id,
        input.title,
        input.notes,
        input.startsAtMs,
        input.reminderLeadMinutes,
        reminderAtMs,
        operator.uid,
        operator.uid,
      ),
      database.prepare(`
        INSERT INTO admin_audit_log
          (id, action, uid, operator_uid, operator_role, reason, metadata_json, created_at)
        VALUES (?, 'planner_item_created', NULL, ?, ?, '', ?, datetime('now'))
      `).bind(
        crypto.randomUUID(),
        operator.uid,
        operator.role,
        JSON.stringify({ itemId: id, title: input.title, startsAtMs: input.startsAtMs }),
      ),
    ];
  const results = await database.batch(statements);
  if (results.some((result) => result.meta?.changes !== 1)) {
    throw new Error(itemId ? "Planner item could not be updated." : "Planner item could not be created.");
  }
  return {
    id,
    ...input,
    reminderAtMs,
  };
}

export async function deletePlannerItem(
  database: PlannerDatabase,
  itemId: string,
  operator: PlannerOperator,
) {
  if (!database.batch) {
    throw new Error("Planner items cannot be deleted.");
  }
  const existing = await database.prepare(`
    SELECT id, title
    FROM admin_planner_items
    WHERE id = ?
  `).bind(itemId).all<{ id: string; title: string }>();
  const item = existing.results[0];
  if (!item) return false;
  const results = await database.batch([
    database.prepare("DELETE FROM admin_planner_items WHERE id = ?").bind(itemId),
    database.prepare(`
      INSERT INTO admin_audit_log
        (id, action, uid, operator_uid, operator_role, reason, metadata_json, created_at)
      VALUES (?, 'planner_item_deleted', NULL, ?, ?, '', ?, datetime('now'))
    `).bind(
      crypto.randomUUID(),
      operator.uid,
      operator.role,
      JSON.stringify({ itemId, title: item.title }),
    ),
  ]);
  if (results.some((result) => result.meta?.changes !== 1)) {
    throw new Error("Planner item could not be deleted.");
  }
  return true;
}

export async function deletePlannerItems(
  database: PlannerDatabase,
  itemIds: unknown,
  operator: PlannerOperator,
) {
  if (!Array.isArray(itemIds)
    || itemIds.length < 1
    || itemIds.length > 50
    || itemIds.some((id) => typeof id !== "string" || !plannerIdPattern.test(id))
    || new Set(itemIds).size !== itemIds.length) {
    return false;
  }
  if (!database.batch) {
    throw new Error("Planner items cannot be deleted.");
  }

  const placeholders = itemIds.map(() => "?").join(", ");
  const existing = await database.prepare(`
    SELECT id, title
    FROM admin_planner_items
    WHERE id IN (${placeholders})
  `).bind(...itemIds as string[]).all<{ id: string; title: string }>();
  if (existing.results.length !== itemIds.length) return false;

  const statements = existing.results.map(({ id }) => (
    database.prepare("DELETE FROM admin_planner_items WHERE id = ?").bind(id)
  ));
  statements.push(database.prepare(`
    INSERT INTO admin_audit_log
      (id, action, uid, operator_uid, operator_role, reason, metadata_json, created_at)
    VALUES (?, 'planner_items_deleted', NULL, ?, ?, '', ?, datetime('now'))
  `).bind(
    crypto.randomUUID(),
    operator.uid,
    operator.role,
    JSON.stringify({ itemIds: existing.results.map(({ id }) => id) }),
  ));
  const results = await database.batch(statements);
  if (results.slice(0, existing.results.length).some((result) => result.meta?.changes !== 1)
    || results[existing.results.length]?.meta?.changes !== 1) {
    throw new Error("Planner items could not be deleted.");
  }
  return existing.results.length;
}

export async function listAdminNotificationEvents(database: PlannerDatabase, adminUid: string) {
  const result = await database.prepare(`
    SELECT events.id, events.type, events.title, events.message, events.target_page,
           events.target_id, events.created_at_ms,
           CASE WHEN reads.admin_uid IS NULL THEN 0 ELSE 1 END AS is_read
    FROM admin_notification_events AS events
    LEFT JOIN admin_notification_reads AS reads
      ON reads.event_id = events.id AND reads.admin_uid = ?
    ORDER BY events.created_at_ms DESC
    LIMIT 50
  `).bind(adminUid).all<{
    id: string;
    type: string;
    title: string;
    message: string;
    target_page: string;
    target_id: string;
    created_at_ms: number;
    is_read: number;
  }>();
  return result.results.map((event) => ({
    id: event.id,
    type: event.type,
    title: event.title,
    message: event.message,
    targetPage: event.target_page,
    targetId: event.target_id,
    createdAtMs: event.created_at_ms,
    read: event.is_read === 1,
  }));
}

export async function deleteAdminNotificationEvents(
  database: PlannerDatabase,
  eventIds: unknown,
  operator: PlannerOperator,
) {
  if (!Array.isArray(eventIds)
    || eventIds.length < 1
    || eventIds.length > 50
    || eventIds.some((id) => typeof id !== "string" || !plannerIdPattern.test(id))
    || new Set(eventIds).size !== eventIds.length) {
    return false;
  }
  if (!database.batch) {
    throw new Error("Notifications cannot be deleted.");
  }
  const placeholders = eventIds.map(() => "?").join(", ");
  const existing = await database.prepare(`
    SELECT id
    FROM admin_notification_events
    WHERE id IN (${placeholders})
  `).bind(...eventIds as string[]).all<{ id: string }>();
  if (existing.results.length !== eventIds.length) return false;

  const statements = existing.results.map(({ id }) => (
    database.prepare("DELETE FROM admin_notification_events WHERE id = ?").bind(id)
  ));
  statements.push(database.prepare(`
    INSERT INTO admin_audit_log
      (id, action, uid, operator_uid, operator_role, reason, metadata_json, created_at)
    VALUES (?, 'admin_notifications_deleted', NULL, ?, ?, '', ?, datetime('now'))
  `).bind(
    crypto.randomUUID(),
    operator.uid,
    operator.role,
    JSON.stringify({ eventIds: existing.results.map(({ id }) => id) }),
  ));
  const results = await database.batch(statements);
  if (results.slice(0, existing.results.length).some((result) => result.meta?.changes !== 1)
    || results[existing.results.length]?.meta?.changes !== 1) {
    throw new Error("Notifications could not be deleted.");
  }
  return existing.results.length;
}

export async function markAdminNotificationEventsRead(
  database: PlannerDatabase,
  adminUid: string,
  eventIds: unknown,
) {
  if (!Array.isArray(eventIds)
    || eventIds.length > 50
    || eventIds.some((id) => typeof id !== "string" || !plannerIdPattern.test(id))) {
    return false;
  }
  if (!database.batch) {
    throw new Error("Notification state cannot be saved.");
  }
  if (eventIds.length === 0) return true;
  const statements = eventIds.map((id) => database.prepare(`
    INSERT OR IGNORE INTO admin_notification_reads (event_id, admin_uid)
    SELECT id, ? FROM admin_notification_events WHERE id = ?
  `).bind(adminUid, id as string));
  await database.batch(statements);
  return true;
}

function decodeBase64Url(value: string) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function encodeBase64Url(value: Uint8Array) {
  let binary = "";
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function concatenate(...parts: Uint8Array[]) {
  const output = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

function toArrayBuffer(value: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(value.length);
  new Uint8Array(buffer).set(value);
  return buffer;
}

function isAllowedPushEndpoint(endpoint: string) {
  try {
    const url = new URL(endpoint);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:"
      && (host === "fcm.googleapis.com"
        || host === "web.push.apple.com"
        || host.endsWith(".push.services.mozilla.com")
        || host.endsWith(".notify.windows.com"));
  } catch {
    return false;
  }
}

function isValidPushKey(value: unknown, expectedLength: number) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) return false;
  try {
    return decodeBase64Url(value).length === expectedLength;
  } catch {
    return false;
  }
}

export async function savePushSubscription(
  database: PlannerDatabase,
  adminUid: string,
  value: unknown,
) {
  if (!isRecord(value)
    || Object.keys(value).length !== 1
    || !isRecord(value.keys)
    || Object.keys(value.keys).length !== 2
    || typeof value.endpoint !== "string"
    || value.endpoint.length > 2_048
    || !isAllowedPushEndpoint(value.endpoint)
    || !isValidPushKey(value.keys.p256dh, 65)
    || !isValidPushKey(value.keys.auth, 16)) {
    return false;
  }
  const statement = database.prepare(`
    INSERT INTO admin_push_subscriptions
      (id, admin_uid, endpoint, p256dh, auth)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET
      admin_uid = excluded.admin_uid,
      p256dh = excluded.p256dh,
      auth = excluded.auth,
      updated_at = datetime('now')
  `).bind(
    crypto.randomUUID(),
    adminUid,
    value.endpoint,
    value.keys.p256dh as string,
    value.keys.auth as string,
  );
  await runStatement(statement);
  return true;
}

export async function deletePushSubscription(
  database: PlannerDatabase,
  adminUid: string,
  endpoint: unknown,
) {
  if (typeof endpoint !== "string" || endpoint.length > 2_048 || !isAllowedPushEndpoint(endpoint)) {
    return false;
  }
  const statement = database.prepare(`
    DELETE FROM admin_push_subscriptions
    WHERE admin_uid = ? AND endpoint = ?
  `).bind(adminUid, endpoint);
  await runStatement(statement);
  return true;
}

async function hmacSha256(keyBytes: Uint8Array, data: Uint8Array) {
  const key = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(keyBytes),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, toArrayBuffer(data)));
}

async function hkdfExpand(prk: Uint8Array, info: Uint8Array, length: number) {
  const output = new Uint8Array(length);
  let previous = new Uint8Array();
  let offset = 0;
  for (let counter = 1; offset < length; counter += 1) {
    previous = await hmacSha256(prk, concatenate(previous, info, new Uint8Array([counter])));
    const take = Math.min(previous.length, length - offset);
    output.set(previous.slice(0, take), offset);
    offset += take;
  }
  return output;
}

async function encryptPushPayload(
  subscription: PushSubscriptionRow,
  payload: Uint8Array,
) {
  const userPublicKeyBytes = decodeBase64Url(subscription.p256dh);
  const authSecret = decodeBase64Url(subscription.auth);
  const userPublicKey = await crypto.subtle.importKey(
    "raw",
    userPublicKeyBytes,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const ephemeral = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const senderPublicKey = new Uint8Array(await crypto.subtle.exportKey("raw", ephemeral.publicKey));
  const sharedSecret = new Uint8Array(await crypto.subtle.deriveBits(
    { name: "ECDH", public: userPublicKey },
    ephemeral.privateKey,
    256,
  ));
  const authPrk = await hmacSha256(authSecret, sharedSecret);
  const info = concatenate(
    encoder.encode("WebPush: info\u0000"),
    userPublicKeyBytes,
    senderPublicKey,
  );
  const inputKeyMaterial = await hkdfExpand(authPrk, info, 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cekPrk = await hmacSha256(salt, inputKeyMaterial);
  const contentEncryptionKey = await hkdfExpand(
    cekPrk,
    encoder.encode("Content-Encoding: aes128gcm\u0000"),
    16,
  );
  const nonce = await hkdfExpand(
    cekPrk,
    encoder.encode("Content-Encoding: nonce\u0000"),
    12,
  );
  const paddedPayload = concatenate(payload, new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey(
    "raw",
    contentEncryptionKey,
    "AES-GCM",
    false,
    ["encrypt"],
  );
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce },
    aesKey,
    paddedPayload,
  ));
  const recordSize = new Uint8Array([0, 0, 16, 0]);
  return concatenate(salt, recordSize, new Uint8Array([senderPublicKey.length]), senderPublicKey, ciphertext);
}

async function createVapidAuthorization(
  endpoint: string,
  env: AdminPushEnvironment,
) {
  if (!env.ADMIN_VAPID_PUBLIC_KEY || !env.ADMIN_VAPID_PRIVATE_JWK || !env.ADMIN_VAPID_SUBJECT) {
    throw new Error("Push notification credentials are not configured.");
  }
  const privateJwk = JSON.parse(env.ADMIN_VAPID_PRIVATE_JWK) as JsonWebKey;
  if (privateJwk.kty !== "EC" || privateJwk.crv !== "P-256" || !privateJwk.d || !privateJwk.x || !privateJwk.y) {
    throw new Error("Push notification credentials are invalid.");
  }
  const audience = new URL(endpoint).origin;
  const encodedHeader = encodeBase64Url(encoder.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const encodedPayload = encodeBase64Url(encoder.encode(JSON.stringify({
    aud: audience,
    exp: Math.floor(Date.now() / 1000) + 43_200,
    sub: env.ADMIN_VAPID_SUBJECT,
  })));
  const unsignedToken = `${encodedHeader}.${encodedPayload}`;
  const privateKey = await crypto.subtle.importKey(
    "jwk",
    privateJwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    privateKey,
    encoder.encode(unsignedToken),
  ));
  return `vapid t=${unsignedToken}.${encodeBase64Url(signature)}, k=${env.ADMIN_VAPID_PUBLIC_KEY}`;
}

async function sendWebPush(
  subscription: PushSubscriptionRow,
  notification: Record<string, string>,
  env: AdminPushEnvironment,
  fetchImpl: typeof fetch,
) {
  const endpointUrl = new URL(subscription.endpoint);
  const serializedPayload = encoder.encode(JSON.stringify(notification));
  const encrypted = await encryptPushPayload(subscription, serializedPayload);
  const authorization = await createVapidAuthorization(subscription.endpoint, env);
  const response = await fetchImpl(subscription.endpoint, {
    method: "POST",
    headers: {
      Authorization: authorization,
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "86400",
      Urgency: "normal",
    },
    body: encrypted,
  });
  return {
    sent: response.status === 201 || response.status === 202,
    expired: response.status === 404 || response.status === 410,
    error: response.ok ? "" : `Push service returned HTTP ${response.status}.`,
    endpointOrigin: endpointUrl.origin,
  };
}

async function createNotificationEvent(
  database: PlannerDatabase,
  event: {
    id: string;
    dedupeKey: string;
    type: "new_order" | "planner_reminder";
    title: string;
    message: string;
    targetPage: "orders" | "planner";
    targetId: string;
    createdAtMs: number;
  },
) {
  const statement = database.prepare(`
    INSERT OR IGNORE INTO admin_notification_events
      (id, dedupe_key, type, title, message, target_page, target_id, created_at_ms)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    event.id,
    event.dedupeKey,
    event.type,
    event.title,
    event.message,
    event.targetPage,
    event.targetId,
    event.createdAtMs,
  );
  const result = await runStatement(statement);
  return result.meta?.changes === 1;
}

export async function runScheduledAdminNotifications(
  database: PlannerDatabase,
  nowMs: number,
  env: AdminPushEnvironment,
  fetchImpl: typeof fetch = fetch,
) {
  const nowText = new Date(nowMs).toISOString().slice(0, 19).replace("T", " ");
  const state = await database.prepare(`
    SELECT value FROM admin_notification_state WHERE key = 'orders_scanned_after'
  `).all<{ value: string }>();
  const cursor = state.results[0]?.value ?? nowText;
  const newOrders = await database.prepare(`
    SELECT id FROM payment_orders
    WHERE created_at >= ?
    ORDER BY created_at ASC, id ASC
    LIMIT 500
  `).bind(cursor).all<{ id: string }>();
  let orderEventsCreated = 0;
  for (const order of newOrders.results) {
    const created = await createNotificationEvent(database, {
      id: crypto.randomUUID(),
      dedupeKey: `order:${order.id}`,
      type: "new_order",
      title: "New order received",
      message: "A new order was created. Open Orders to review its status.",
      targetPage: "orders",
      targetId: order.id,
      createdAtMs: nowMs,
    });
    if (created) orderEventsCreated += 1;
  }
  if (newOrders.results.length === 500) {
    const last = newOrders.results[newOrders.results.length - 1];
    const lastCreatedAt = await database.prepare(`
      SELECT created_at FROM payment_orders WHERE id = ?
    `).bind(last.id).all<{ created_at: string }>();
    await runStatement(database.prepare(`
      UPDATE admin_notification_state SET value = ? WHERE key = 'orders_scanned_after'
    `).bind(lastCreatedAt.results[0]?.created_at ?? nowText));
  } else {
    await runStatement(database.prepare(`
      UPDATE admin_notification_state SET value = ? WHERE key = 'orders_scanned_after'
    `).bind(nowText));
  }

  const dueItems = await database.prepare(`
    SELECT id, title FROM admin_planner_items
    WHERE reminder_at_ms <= ? AND reminder_processed_at_ms IS NULL
    ORDER BY reminder_at_ms ASC
    LIMIT 500
  `).bind(nowMs).all<{ id: string; title: string }>();
  let plannerEventsCreated = 0;
  for (const item of dueItems.results) {
    const created = await createNotificationEvent(database, {
      id: crypto.randomUUID(),
      dedupeKey: `planner:${item.id}`,
      type: "planner_reminder",
      title: `Planner reminder: ${item.title}`,
      message: "Your scheduled Planner item is due.",
      targetPage: "planner",
      targetId: item.id,
      createdAtMs: nowMs,
    });
    if (created) plannerEventsCreated += 1;
    await runStatement(database.prepare(`
      UPDATE admin_planner_items
      SET reminder_processed_at_ms = ?
      WHERE id = ? AND reminder_processed_at_ms IS NULL
    `).bind(nowMs, item.id));
  }

  const pushConfigured = Boolean(
    env.ADMIN_VAPID_PUBLIC_KEY && env.ADMIN_VAPID_PRIVATE_JWK && env.ADMIN_VAPID_SUBJECT,
  );
  let pushSent = 0;
  let pushFailed = 0;
  if (pushConfigured) {
    const pending = await database.prepare(`
      SELECT events.id AS event_id, events.type, events.title, events.message,
             events.target_page, events.target_id,
             subscriptions.id AS subscription_id, subscriptions.endpoint,
             subscriptions.p256dh, subscriptions.auth, deliveries.attempts
      FROM admin_notification_events AS events
      CROSS JOIN admin_push_subscriptions AS subscriptions
      LEFT JOIN admin_notification_push_deliveries AS deliveries
        ON deliveries.event_id = events.id
        AND deliveries.subscription_id = subscriptions.id
      WHERE events.created_at_ms >= ?
        AND (deliveries.status IS NULL OR (deliveries.status = 'failed' AND deliveries.attempts < 5))
      ORDER BY events.created_at_ms ASC
      LIMIT 200
    `).bind(nowMs - 7 * 24 * 60 * 60 * 1_000).all<PendingPushRow>();
    for (const delivery of pending.results) {
      let sent = false;
      let expired = false;
      let errorMessage = "";
      try {
        const result = await sendWebPush({
          id: delivery.subscription_id,
          endpoint: delivery.endpoint,
          p256dh: delivery.p256dh,
          auth: delivery.auth,
        }, {
          title: delivery.title,
          body: delivery.message,
          url: `/admin.html#${delivery.target_page}`,
        }, env, fetchImpl);
        sent = result.sent;
        expired = result.expired;
        errorMessage = result.error;
      } catch {
        errorMessage = "Push delivery failed.";
      }
      if (expired) {
        await runStatement(
          database.prepare("DELETE FROM admin_push_subscriptions WHERE id = ?")
            .bind(delivery.subscription_id),
        );
        continue;
      }
      await runStatement(database.prepare(`
        INSERT INTO admin_notification_push_deliveries
          (id, event_id, subscription_id, status, attempts, error_message, updated_at_ms)
        VALUES (?, ?, ?, ?, 1, ?, ?)
        ON CONFLICT(event_id, subscription_id) DO UPDATE SET
          status = excluded.status,
          attempts = admin_notification_push_deliveries.attempts + 1,
          error_message = excluded.error_message,
          updated_at_ms = excluded.updated_at_ms
      `).bind(
        crypto.randomUUID(),
        delivery.event_id,
        delivery.subscription_id,
        sent ? "sent" : "failed",
        errorMessage,
        nowMs,
      ));
      if (sent) pushSent += 1;
      else pushFailed += 1;
    }
  }
  return { orderEventsCreated, plannerEventsCreated, pushConfigured, pushSent, pushFailed };
}
