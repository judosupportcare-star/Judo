import { getIdToken } from "firebase/auth";
import { getCustomerAuth } from "./firebase.js";
import { getCustomerIdentityEndpoint, isCustomerSessionVerified } from "./customer-auth.js";

const customerIdentityPath = "/v1/customer/identity";
const customerFreeTrialPath = "/v1/customer/free-trial";
const customerGameCardsPath = "/v1/customer/game-cards";
const allowedPlanIds = new Set(["monthly", "quarterly", "yearly", "lifetime"]);
const legacySubscriptionAccessKey = "judo.online.subscription-access.v1";

export class CustomerEntitlementsError extends Error {
  constructor(message, code, status) {
    super(message);
    this.name = "CustomerEntitlementsError";
    this.code = code;
    if (Number.isInteger(status)) {
      this.status = status;
    }
  }
}

export function clearLegacySubscriptionAccess(storage) {
  storage.removeItem(legacySubscriptionAccessKey);
}

function getWorkerEndpoint(path, resolveIdentityEndpoint) {
  const identityEndpoint = resolveIdentityEndpoint();
  if (typeof identityEndpoint !== "string" || !identityEndpoint.endsWith(customerIdentityPath)) {
    throw new CustomerEntitlementsError(
      "Customer verification is not configured.",
      "endpoint-not-configured",
    );
  }
  return `${identityEndpoint.slice(0, -customerIdentityPath.length)}${path}`;
}

async function fetchJson(path, {
  fetchImpl = fetch,
  resolveIdentityEndpoint = getCustomerIdentityEndpoint,
} = {}) {
  let response;
  try {
    response = await fetchImpl(getWorkerEndpoint(path, resolveIdentityEndpoint), {
      method: "GET",
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    });
  } catch {
    throw new CustomerEntitlementsError(
      "Customer access could not be verified right now.",
      "service-unavailable",
    );
  }

  if (!response.ok) {
    throw new CustomerEntitlementsError(
      response.status === 401
        ? "Sign in to verify your subscription."
        : "Customer access could not be verified right now.",
      response.status === 401 ? "unauthorized" : "service-unavailable",
      response.status,
    );
  }

  try {
    return { body: await response.json(), status: response.status };
  } catch {
    throw new CustomerEntitlementsError(
      "Customer access could not be verified right now.",
      "invalid-response",
      response.status,
    );
  }
}

function isValidPlan(plan) {
  return plan
    && typeof plan === "object"
    && allowedPlanIds.has(plan.id)
    && typeof plan.name === "string"
    && Number.isSafeInteger(plan.priceMinorUnits)
    && plan.priceMinorUnits >= 0
    && plan.currency === "INR"
    && Number.isSafeInteger(plan.durationMonths)
    && plan.durationMonths > 0
    && Number.isSafeInteger(plan.maxPlayers)
    && plan.maxPlayers >= 2
    && plan.maxPlayers <= 20
    && typeof plan.billingPeriod === "string"
    && typeof plan.description === "string"
    && typeof plan.badge === "string"
    && (plan.penaltyCardsEnabled === undefined || typeof plan.penaltyCardsEnabled === "boolean")
    && (plan.penaltyCardsRestriction === undefined
      || plan.penaltyCardsRestriction === "upgrade"
      || plan.penaltyCardsRestriction === "temporary")
    && (plan.features === undefined
      || (Array.isArray(plan.features)
        && plan.features.length <= 20
        && plan.features.every((feature) => (
          typeof feature === "string" && feature.trim().length > 0 && feature.length <= 200
        ))));
}

function isValidFreeTrialSettings(settings) {
  return settings
    && typeof settings === "object"
    && typeof settings.enabled === "boolean"
    && Number.isSafeInteger(settings.cardLimit)
    && settings.cardLimit >= 1
    && settings.cardLimit <= 1_000
    && typeof settings.penaltyCardsEnabled === "boolean"
    && (settings.penaltyCardsRestriction === "upgrade"
      || settings.penaltyCardsRestriction === "temporary")
    && Number.isSafeInteger(settings.maxPlayers)
    && settings.maxPlayers >= 2
    && settings.maxPlayers <= 20
    && typeof settings.name === "string"
    && settings.name.trim().length >= 1
    && settings.name.length <= 60
    && typeof settings.description === "string"
    && settings.description.length <= 280
    && Array.isArray(settings.features)
    && settings.features.length >= 1
    && settings.features.length <= 20
    && settings.features.every((feature) => (
      typeof feature === "string"
      && feature.trim().length >= 1
      && feature.length <= 160
    ))
    && new Set(settings.features.map((feature) => feature.trim().toLocaleLowerCase("en"))).size
      === settings.features.length;
}

export async function fetchFreeTrialSettings(options = {}) {
  const { body } = await fetchJson("/v1/free-trial", options);
  if (!isValidFreeTrialSettings(body)) {
    throw new CustomerEntitlementsError(
      "Free trial availability could not be verified.",
      "invalid-response",
    );
  }
  return {
    enabled: body.enabled,
    cardLimit: body.cardLimit,
    penaltyCardsEnabled: body.penaltyCardsEnabled,
    penaltyCardsRestriction: body.penaltyCardsRestriction,
    maxPlayers: body.maxPlayers,
    name: body.name,
    description: body.description,
    features: [...body.features],
  };
}

export async function fetchCustomerPlans(options = {}) {
  const { body } = await fetchJson("/v1/plans", options);
  if (!Array.isArray(body?.plans)
    || body.plans.length < 1
    || body.plans.length > allowedPlanIds.size
    || !body.plans.every(isValidPlan)
    || new Set(body.plans.map((plan) => plan.id)).size !== body.plans.length) {
    throw new CustomerEntitlementsError(
      "Subscription plans could not be verified.",
      "invalid-response",
    );
  }
  return body.plans;
}

function isValidEntitlement(entitlement) {
  return entitlement
    && typeof entitlement === "object"
    && allowedPlanIds.has(entitlement.planId)
    && Number.isSafeInteger(entitlement.startsAt)
    && (entitlement.expiresAt === null
      || (Number.isSafeInteger(entitlement.expiresAt) && entitlement.expiresAt > entitlement.startsAt));
}

export async function fetchCustomerEntitlements({
  auth = getCustomerAuth(),
  getToken = getIdToken,
  fetchImpl = fetch,
  resolveIdentityEndpoint = getCustomerIdentityEndpoint,
} = {}) {
  const user = auth.currentUser;
  if (!user || !isCustomerSessionVerified(user)) {
    throw new CustomerEntitlementsError(
      "Sign in with a verified email to check your subscription.",
      "unauthorized",
    );
  }

  let token;
  try {
    token = await getToken(user, true);
  } catch {
    throw new CustomerEntitlementsError(
      "Customer access could not be verified right now.",
      "service-unavailable",
    );
  }
  if (!token || auth.currentUser?.uid !== user.uid) {
    throw new CustomerEntitlementsError(
      "Your sign-in changed during verification. Please try again.",
      "session-changed",
    );
  }

  const { body } = await fetchJson("/v1/customer/entitlements", {
    fetchImpl: (url, options) => fetchImpl(url, {
      ...options,
      headers: { authorization: `Bearer ${token}` },
    }),
    resolveIdentityEndpoint,
  });
  if (!Array.isArray(body?.entitlements) || !body.entitlements.every(isValidEntitlement)) {
    throw new CustomerEntitlementsError(
      "Customer access could not be verified right now.",
      "invalid-response",
    );
  }
  if (auth.currentUser?.uid !== user.uid) {
    throw new CustomerEntitlementsError(
      "Your sign-in changed during verification. Please try again.",
      "session-changed",
    );
  }
  return body.entitlements;
}

export async function fetchCustomerFreeTrialAccess({
  auth = getCustomerAuth(),
  getToken = getIdToken,
  fetchImpl = fetch,
  resolveIdentityEndpoint = getCustomerIdentityEndpoint,
} = {}) {
  const user = auth.currentUser;
  if (!user || !isCustomerSessionVerified(user)) {
    throw new CustomerEntitlementsError(
      "Sign in with a verified email to use the free trial.",
      "unauthorized",
    );
  }

  let token;
  try {
    token = await getToken(user, true);
  } catch {
    throw new CustomerEntitlementsError(
      "Free trial access could not be verified right now.",
      "service-unavailable",
    );
  }
  if (!token || auth.currentUser?.uid !== user.uid) {
    throw new CustomerEntitlementsError(
      "Your sign-in changed during verification. Please try again.",
      "session-changed",
    );
  }

  const { body } = await fetchJson(customerFreeTrialPath, {
    fetchImpl: (url, options) => fetchImpl(url, {
      ...options,
      headers: { authorization: `Bearer ${token}` },
    }),
    resolveIdentityEndpoint,
  });
  if (!isValidFreeTrialSettings(body)) {
    throw new CustomerEntitlementsError(
      "Free trial access could not be verified right now.",
      "invalid-response",
    );
  }
  if (auth.currentUser?.uid !== user.uid) {
    throw new CustomerEntitlementsError(
      "Your sign-in changed during verification. Please try again.",
      "session-changed",
    );
  }
  return { enabled: body.enabled, cardLimit: body.cardLimit, maxPlayers: body.maxPlayers };
}

export async function fetchCustomerGameCards({
  accessType,
  auth = getCustomerAuth(),
  getToken = getIdToken,
  fetchImpl = fetch,
  resolveIdentityEndpoint = getCustomerIdentityEndpoint,
} = {}) {
  if (accessType !== undefined && accessType !== "trial") {
    throw new TypeError("JUDO game-card access type is invalid.");
  }

  const user = auth.currentUser;
  if (!user || !isCustomerSessionVerified(user)) {
    throw new CustomerEntitlementsError(
      "Sign in with a verified email to load game cards.",
      "unauthorized",
    );
  }

  let token;
  try {
    token = await getToken(user);
  } catch (error) {
    console.error("Could not retrieve the Firebase ID token for JUDO game cards.", error);
    throw new CustomerEntitlementsError(
      "Game cards could not be verified right now.",
      "service-unavailable",
    );
  }
  if (!token || auth.currentUser?.uid !== user.uid) {
    throw new CustomerEntitlementsError(
      "Your sign-in changed during verification. Please try again.",
      "session-changed",
    );
  }

  const gameCardsPath = accessType === "trial"
    ? `${customerGameCardsPath}?accessType=trial`
    : customerGameCardsPath;
  const { body, status } = await fetchJson(gameCardsPath, {
    fetchImpl: (url, options) => fetchImpl(url, {
      ...options,
      headers: { authorization: `Bearer ${token}` },
    }),
    resolveIdentityEndpoint,
  });
  const validCards = Array.isArray(body?.cards)
    && body.cards.length > 0
    && body.cards.length <= 1_000
    && body.cards.every((card) => card
      && typeof card === "object"
      && typeof card.id === "string"
      && card.id.length > 0
      && Number.isSafeInteger(card.setNumber)
      && card.setNumber >= 1
      && card.setNumber <= 100_000
      && typeof card.truth === "string"
      && card.truth.trim().length > 0
      && typeof card.dare === "string"
      && card.dare.trim().length > 0)
    && new Set(body.cards.map((card) => card.id)).size === body.cards.length;
  const planId = body?.accessType === "trial" && body.planId === undefined
    ? "free-trial"
    : body?.planId;
  const validAccess = body?.accessType === "trial"
    ? planId === "free-trial"
      && Number.isSafeInteger(body.cardLimit)
      && body.cardLimit >= 1
      && body.cardLimit <= 1_000
      && Number.isSafeInteger(body.maxPlayers)
      && body.maxPlayers >= 2
      && body.maxPlayers <= 20
    : body?.accessType === "subscription"
      && allowedPlanIds.has(planId)
      && body.cardLimit === null
      && Number.isSafeInteger(body.maxPlayers)
      && body.maxPlayers >= 2
      && body.maxPlayers <= 20;
  if (!validCards || !validAccess) {
    throw new CustomerEntitlementsError(
      "Game cards could not be verified right now.",
      "invalid-response",
      status,
    );
  }
  if (auth.currentUser?.uid !== user.uid) {
    throw new CustomerEntitlementsError(
      "Your sign-in changed during verification. Please try again.",
      "session-changed",
    );
  }
  return {
    cards: body.cards,
    isFreeTrial: body.accessType === "trial",
    planId,
    cardLimit: body.cardLimit,
    maxPlayers: body.maxPlayers,
  };
}

export function hasActiveCustomerEntitlement(entitlements, planIds, now = Date.now()) {
  if (!Array.isArray(entitlements) || !Array.isArray(planIds)) {
    return false;
  }
  const validPlanIds = new Set(planIds);
  return entitlements.some((entitlement) => (
    isValidEntitlement(entitlement)
    && validPlanIds.has(entitlement.planId)
    && entitlement.startsAt <= now
    && (entitlement.expiresAt === null || entitlement.expiresAt > now)
  ));
}
