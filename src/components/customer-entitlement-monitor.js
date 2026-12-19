import { hasActiveCustomerEntitlement } from "./customer-entitlements.js";

const entitlementPollIntervalMs = 60_000;
const maxTimerDelayMs = 2_147_483_647;

export function createCustomerEntitlementMonitor({
  fetchEntitlements,
  planIds,
  onAccessChange = () => {},
  onError = () => {},
  now = Date.now,
  setIntervalImpl = setInterval,
  clearIntervalImpl = clearInterval,
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
  pollIntervalMs = entitlementPollIntervalMs,
}) {
  let hasAccess = false;
  let pendingRequest = null;
  let requestVersion = 0;
  let pollTimer = null;
  let expiryTimer = null;

  function publishAccess(value) {
    if (hasAccess === value) {
      return;
    }
    hasAccess = value;
    onAccessChange(value);
  }

  function clearExpiryTimer() {
    if (expiryTimer !== null) {
      clearTimeoutImpl(expiryTimer);
      expiryTimer = null;
    }
  }

  function scheduleExpiry(entitlements, currentTime, version) {
    clearExpiryTimer();
    const nextExpiry = entitlements
      .filter((entitlement) => (
        entitlement
        && typeof entitlement === "object"
        && planIds.includes(entitlement.planId)
        && Number.isSafeInteger(entitlement.startsAt)
        && Number.isSafeInteger(entitlement.expiresAt)
        && entitlement.startsAt <= currentTime
        && entitlement.expiresAt > currentTime
      ))
      .reduce((earliest, entitlement) => Math.min(earliest, entitlement.expiresAt), Infinity);

    if (!Number.isFinite(nextExpiry)) {
      return;
    }

    const delay = Math.min(nextExpiry - currentTime + 1, maxTimerDelayMs);
    expiryTimer = setTimeoutImpl(() => {
      expiryTimer = null;
      if (version === requestVersion) {
        void refresh();
      }
    }, delay);
  }

  async function refresh() {
    if (pendingRequest) {
      return pendingRequest;
    }

    const version = requestVersion;
    const request = (async () => {
      let entitlements;
      try {
        entitlements = await fetchEntitlements();
      } catch (error) {
        if (version === requestVersion) {
          onError(error);
          clearExpiryTimer();
          publishAccess(false);
        }
        return false;
      }

      if (version !== requestVersion) {
        return false;
      }

      if (!Array.isArray(entitlements)) {
        onError(new Error("Customer entitlements response was malformed."));
        clearExpiryTimer();
        publishAccess(false);
        return false;
      }

      const currentTime = now();
      const unlocked = hasActiveCustomerEntitlement(entitlements, planIds, currentTime);
      publishAccess(unlocked);
      if (version === requestVersion) {
        scheduleExpiry(entitlements, currentTime, version);
      }
      return unlocked;
    })();

    pendingRequest = request;
    try {
      return await request;
    } finally {
      if (pendingRequest === request) {
        pendingRequest = null;
      }
    }
  }

  function invalidate() {
    requestVersion += 1;
    pendingRequest = null;
    clearExpiryTimer();
    publishAccess(false);
  }

  function start() {
    if (pollTimer === null) {
      pollTimer = setIntervalImpl(() => {
        void refresh();
      }, pollIntervalMs);
    }
  }

  function stop() {
    if (pollTimer !== null) {
      clearIntervalImpl(pollTimer);
      pollTimer = null;
    }
    invalidate();
  }

  return {
    refresh,
    invalidate,
    start,
    stop,
    get hasAccess() {
      return hasAccess;
    },
  };
}
