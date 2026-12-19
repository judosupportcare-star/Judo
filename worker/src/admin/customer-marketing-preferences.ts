import type { CustomerNotificationDatabase } from "./customer-notifications.ts";

interface MarketingEmailPreference {
  uid: string;
  email: string;
  opted_in: number;
  email_verified: number;
  unsubscribe_token: string;
  updated_at_ms: number;
}

interface MarketingPreferenceIdentity {
  uid: string;
  email: string;
  emailVerified?: boolean;
}

async function runStatement(
  database: CustomerNotificationDatabase,
  statement: ReturnType<CustomerNotificationDatabase["prepare"]>,
) {
  if (!statement.run) {
    throw new Error("Marketing email preference storage is unavailable.");
  }
  return statement.run();
}

async function saveIdentity(
  database: CustomerNotificationDatabase,
  identity: MarketingPreferenceIdentity,
  nowMs: number,
  unsubscribeToken: string,
  optedIn?: boolean,
) {
  await runStatement(database, database.prepare(`
    INSERT INTO customer_marketing_email_preferences (
      uid, email, opted_in, email_verified, unsubscribe_token, updated_at_ms
    ) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(uid) DO UPDATE SET
      email = excluded.email,
      email_verified = excluded.email_verified,
      opted_in = COALESCE(?, customer_marketing_email_preferences.opted_in),
      updated_at_ms = excluded.updated_at_ms
  `).bind(
    identity.uid,
    identity.email.trim().toLowerCase(),
    optedIn === undefined ? 1 : Number(optedIn),
    Number(identity.emailVerified === true),
    unsubscribeToken,
    nowMs,
    optedIn === undefined ? null : Number(optedIn),
  ));
}

export async function readCustomerMarketingEmailPreference(
  database: CustomerNotificationDatabase,
  identity: MarketingPreferenceIdentity,
  nowMs: number,
  unsubscribeToken: string,
) {
  await saveIdentity(database, identity, nowMs, unsubscribeToken);
  const result = await database.prepare(`
    SELECT opted_in, email_verified, updated_at_ms
    FROM customer_marketing_email_preferences
    WHERE uid = ?
  `).bind(identity.uid).all<Pick<MarketingEmailPreference, "opted_in" | "email_verified" | "updated_at_ms">>();
  const preference = result.results[0];
  if (!preference) {
    throw new Error("Marketing email preference could not be loaded.");
  }
  return {
    optedIn: preference.opted_in === 1,
    emailVerified: preference.email_verified === 1,
    updatedAtMs: preference.updated_at_ms,
  };
}

export async function updateCustomerMarketingEmailPreference(
  database: CustomerNotificationDatabase,
  identity: MarketingPreferenceIdentity,
  optedIn: boolean,
  nowMs: number,
  unsubscribeToken: string,
) {
  await saveIdentity(database, identity, nowMs, unsubscribeToken, optedIn);
  return readCustomerMarketingEmailPreference(database, identity, nowMs, unsubscribeToken);
}

export async function unsubscribeCustomerMarketingEmail(
  database: CustomerNotificationDatabase,
  token: string,
  nowMs: number,
) {
  const result = await runStatement(database, database.prepare(`
    UPDATE customer_marketing_email_preferences
    SET opted_in = 0, updated_at_ms = ?
    WHERE unsubscribe_token = ? AND opted_in = 1
  `).bind(nowMs, token));
  return (result.meta?.changes ?? 0) > 0;
}

export async function countEligibleMarketingEmailRecipients(
  database: CustomerNotificationDatabase,
  uids: string[],
) {
  let count = 0;
  for (let index = 0; index < uids.length; index += 90) {
    const chunk = uids.slice(index, index + 90);
    if (chunk.length === 0) continue;
    const placeholders = chunk.map(() => "?").join(", ");
    const result = await database.prepare(`
      SELECT COUNT(*) AS count
      FROM customer_marketing_email_preferences
      WHERE uid IN (${placeholders}) AND opted_in = 1 AND email_verified = 1
    `).bind(...chunk).all<{ count: number }>();
    count += Number(result.results[0]?.count ?? 0);
  }
  return count;
}

export async function readEligibleMarketingEmailRecipient(
  database: CustomerNotificationDatabase,
  uid: string,
) {
  const result = await database.prepare(`
    SELECT uid, email, opted_in, email_verified, unsubscribe_token, updated_at_ms
    FROM customer_marketing_email_preferences
    WHERE uid = ? AND opted_in = 1 AND email_verified = 1
  `).bind(uid).all<MarketingEmailPreference>();
  return result.results[0] ?? null;
}
