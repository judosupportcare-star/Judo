import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  serverTimestamp,
  setDoc,
  writeBatch,
} from "firebase/firestore";
import { db } from "../components/firestore.js";
import {
  deleteAdminCouponItem,
  serializeCouponDefinitionForWorker,
  serializeOfferForWorker,
  syncAdminCouponItem,
  syncAdminCouponsBatch,
} from "./coupons-sync.js";

const planIdPattern = /^[A-Za-z0-9_-]{1,64}$/;
const maxCodeLength = 50;

function isValidCode(value) {
  return typeof value === "string"
    && value.trim().length > 0
    && value.length <= maxCodeLength;
}

function isTimestamp(value) {
  return value && typeof value.toDate === "function" && Number.isFinite(value.toDate().getTime());
}

function timestampMillis(value) {
  if (value instanceof Date) return value.getTime();
  return isTimestamp(value) ? value.toDate().getTime() : 0;
}

function normalizeOffer(id, data, published) {
  const allowedFields = new Set([
    "label",
    "description",
    "code",
    "discountValue",
    "startsAt",
    "expiresAt",
    "eligiblePlanIds",
    "enabled",
    "displayOrder",
    "version",
    "updatedAt",
    "updatedBy",
    ...(published ? ["publishedAt"] : []),
  ]);
  if (typeof id !== "string"
    || !id
    || !data
    || Object.keys(data).some((key) => !allowedFields.has(key))
    || typeof data.label !== "string"
    || !data.label.trim()
    || data.label.length > 80
    || typeof data.description !== "string"
    || data.description.length > 500
    || !isTimestamp(data.startsAt)
    || (data.expiresAt !== undefined
      && (!isTimestamp(data.expiresAt) || timestampMillis(data.expiresAt) <= timestampMillis(data.startsAt)))
    || !Array.isArray(data.eligiblePlanIds)
    || data.eligiblePlanIds.length > 12
    || data.eligiblePlanIds.some((idValue) => typeof idValue !== "string" || !planIdPattern.test(idValue))
    || typeof data.enabled !== "boolean"
    || !Number.isInteger(data.displayOrder)
    || data.displayOrder < 0
    || !Number.isInteger(data.version)
    || data.version < 1
    || !isTimestamp(data.updatedAt)
    || typeof data.updatedBy !== "string"
    || !data.updatedBy
    || (published && !isTimestamp(data.publishedAt))
    || (data.code !== undefined && !isValidCode(data.code))
    || (data.discountValue !== undefined
      && (!Number.isInteger(data.discountValue) || data.discountValue < 1 || data.discountValue > 100))) {
    return null;
  }
  return {
    id,
    label: data.label,
    description: data.description,
    startsAt: data.startsAt,
    ...(data.expiresAt !== undefined ? { expiresAt: data.expiresAt } : {}),
    eligiblePlanIds: [...data.eligiblePlanIds],
    enabled: data.enabled,
    displayOrder: data.displayOrder,
    ...(data.code !== undefined ? { code: data.code } : {}),
    ...(data.discountValue !== undefined ? { discountValue: data.discountValue } : {}),
    version: data.version,
    updatedAt: data.updatedAt,
    updatedBy: data.updatedBy,
    ...(published ? { publishedAt: data.publishedAt } : {}),
  };
}

function normalizeCoupon(data) {
  const allowedFields = new Set([
    "name",
    "code",
    "discountType",
    "discountValue",
    "startsAt",
    "expiresAt",
    "enabled",
    "eligiblePlanIds",
    "minimumPurchaseMinorUnits",
    "maximumTotalUses",
    "maximumUsesPerCustomer",
    "updatedAt",
    "updatedBy",
  ]);
  if (!data
    || Object.keys(data).some((key) => !allowedFields.has(key))
    || typeof data.code !== "string"
    || !data.code.trim()
    || data.code.length > maxCodeLength
    || !["percentage", "fixed"].includes(data.discountType)
    || !Number.isInteger(data.discountValue)
    || data.discountValue < 1
    || (data.discountType === "percentage" && data.discountValue > 100)
    || (data.discountType === "fixed" && data.discountValue > 100000)
    || !isTimestamp(data.startsAt)
    || (data.expiresAt !== undefined
      && (!isTimestamp(data.expiresAt) || timestampMillis(data.expiresAt) <= timestampMillis(data.startsAt)))
    || typeof data.enabled !== "boolean"
    || !isTimestamp(data.updatedAt)
    || typeof data.updatedBy !== "string"
    || !data.updatedBy
    || (data.name !== undefined
      && (typeof data.name !== "string" || !data.name.trim() || data.name.length > 80))
    || (data.eligiblePlanIds !== undefined
      && (!Array.isArray(data.eligiblePlanIds)
        || data.eligiblePlanIds.length > 12
        || data.eligiblePlanIds.some((planId) => typeof planId !== "string" || !planIdPattern.test(planId))))
    || (data.minimumPurchaseMinorUnits !== undefined
      && (!Number.isInteger(data.minimumPurchaseMinorUnits)
        || data.minimumPurchaseMinorUnits < 0
        || data.minimumPurchaseMinorUnits > 100000000))
    || (data.maximumTotalUses !== undefined
      && (!Number.isInteger(data.maximumTotalUses)
        || data.maximumTotalUses < 1
        || data.maximumTotalUses > 1000000))
    || (data.maximumUsesPerCustomer !== undefined
      && (!Number.isInteger(data.maximumUsesPerCustomer)
        || data.maximumUsesPerCustomer < 1
        || data.maximumUsesPerCustomer > 1000))) {
    return null;
  }
  return {
    ...data,
    eligiblePlanIds: data.eligiblePlanIds ? [...data.eligiblePlanIds] : undefined,
  };
}

function makeRecordId(prefix) {
  const randomId = globalThis.crypto?.randomUUID?.()
    || `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}-${randomId}`;
}

function localDateInput(value) {
  const date = value instanceof Date ? value : isTimestamp(value) ? value.toDate() : null;
  if (!date) return "";
  const part = (number) => String(number).padStart(2, "0");
  return `${date.getFullYear()}-${part(date.getMonth() + 1)}-${part(date.getDate())}T${part(date.getHours())}:${part(date.getMinutes())}`;
}

function formatDate(value) {
  const milliseconds = timestampMillis(value);
  return milliseconds
    ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(milliseconds)
    : "Date unavailable";
}

function formatDateRange(start, end) {
  const startsAt = timestampMillis(start);
  const expiresAt = timestampMillis(end);
  if (!startsAt) return "Date unavailable";
  const formatter = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" });
  if (!expiresAt) return `${formatter.format(startsAt)} – No expiry`;
  return `${formatter.format(startsAt)} – ${formatter.format(expiresAt)}`;
}

function parseDate(value, label) {
  if (!value) throw new Error(`Enter a ${label.toLowerCase()}.`);
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error(`Enter a valid ${label.toLowerCase()}.`);
  return date;
}

function parsePlanIds(value) {
  const ids = value.split(/[,\n]/).map((id) => id.trim()).filter(Boolean);
  if (ids.length > 12 || ids.some((id) => !planIdPattern.test(id))) {
    throw new Error("Plan IDs must use 1–64 letters, numbers, underscores, or hyphens; enter at most 12.");
  }
  return ids;
}

function parseOptionalInteger(value, label, min, max) {
  if (value === "") return undefined;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${label} must be a whole number from ${min.toLocaleString("en-IN")} to ${max.toLocaleString("en-IN")}.`);
  }
  return parsed;
}

function readOfferForm(root) {
  const label = root.querySelector("#offer-label").value;
  const description = root.querySelector("#offer-description").value;
  const code = root.querySelector("#offer-code").value.trim();
  const discountValue = Number(root.querySelector("#offer-discount").value);
  const startsAt = parseDate(root.querySelector("#offer-starts").value, "start date and time");
  const noExpiry = root.querySelector("#offer-no-expiry").checked;
  const expiresAt = noExpiry ? undefined : parseDate(root.querySelector("#offer-expires").value, "expiry date and time");
  const eligiblePlanIds = parsePlanIds(root.querySelector("#offer-plan-ids").value);
  const displayOrder = Number(root.querySelector("#offer-display-order").value);
  if (!label.trim() || label.length > 80) throw new Error("Offer name must contain 1–80 characters.");
  if (description.length > 500) throw new Error("Offer description must be no longer than 500 characters.");
  if (!code.trim() || code.length > maxCodeLength) throw new Error(`Offer code must contain 1–${maxCodeLength} characters.`);
  if (!Number.isSafeInteger(discountValue) || discountValue < 1 || discountValue > 100) {
    throw new Error("Discount percentage must be a whole number from 1 to 100.");
  }
  if (expiresAt && expiresAt.getTime() <= startsAt.getTime()) throw new Error("Expiry must be later than the start date.");
  if (!Number.isSafeInteger(displayOrder) || displayOrder < 0) throw new Error("Display order must be a non-negative whole number.");
  return {
    label,
    description,
    code,
    discountValue,
    startsAt,
    ...(expiresAt !== undefined ? { expiresAt } : {}),
    eligiblePlanIds,
    enabled: root.querySelector("#offer-enabled").checked,
    displayOrder,
  };
}

function readCouponForm(root) {
  const name = root.querySelector("#coupon-name").value.trim();
  const code = root.querySelector("#coupon-code").value.trim();
  const discountType = root.querySelector("#coupon-discount-type").value;
  const discountValue = Number(root.querySelector("#coupon-discount-value").value);
  const startsAt = parseDate(root.querySelector("#coupon-starts").value, "start date and time");
  const noExpiry = root.querySelector("#coupon-no-expiry").checked;
  const expiresAt = noExpiry ? undefined : parseDate(root.querySelector("#coupon-expires").value, "expiry date and time");
  const planIdsText = [...root.querySelectorAll('[name="coupon-plan-id"]:checked')]
    .map((input) => input.value)
    .join(", ");
  const eligiblePlanIds = parsePlanIds(planIdsText);
  const minimumPurchaseMinorUnits = parseOptionalInteger(
    root.querySelector("#coupon-minimum-purchase").value,
    "Minimum purchase (paise)",
    0,
    100000000,
  );
  const maximumTotalUses = parseOptionalInteger(
    root.querySelector("#coupon-maximum-uses").value,
    "Maximum total uses",
    1,
    1000000,
  );
  const maximumUsesPerCustomer = parseOptionalInteger(
    root.querySelector("#coupon-per-customer").value,
    "Maximum uses per customer",
    1,
    1000,
  );
  if (!name || name.length > 80) throw new Error("Coupon name must contain 1–80 characters.");
  if (!code || code.length > maxCodeLength) throw new Error(`Coupon code must contain 1–${maxCodeLength} characters.`);
  if (!["percentage", "fixed"].includes(discountType)) throw new Error("Choose a supported discount type.");
  if (!Number.isSafeInteger(discountValue)
    || discountValue < 1
    || (discountType === "percentage" && discountValue > 100)
    || (discountType === "fixed" && discountValue > 100000)) {
    throw new Error(discountType === "percentage"
      ? "Percentage discount must be a whole number from 1 to 100."
      : "Fixed discount must be a whole number from 1 to 100,000 paise.");
  }
  if (expiresAt && expiresAt.getTime() <= startsAt.getTime()) throw new Error("Expiry must be later than the start date.");
  return {
    name,
    code,
    discountType,
    discountValue,
    startsAt,
    ...(expiresAt !== undefined ? { expiresAt } : {}),
    enabled: root.querySelector("#coupon-enabled").checked,
    ...(eligiblePlanIds.length ? { eligiblePlanIds } : {}),
    ...(minimumPurchaseMinorUnits !== undefined ? { minimumPurchaseMinorUnits } : {}),
    ...(maximumTotalUses !== undefined ? { maximumTotalUses } : {}),
    ...(maximumUsesPerCustomer !== undefined ? { maximumUsesPerCustomer } : {}),
  };
}

function preserveOfferTimestampPrecision(root, content, baseline) {
  for (const field of ["startsAt", "expiresAt"]) {
    const input = root.querySelector(`#offer-${field === "startsAt" ? "starts" : "expires"}`);
    if (baseline?.[field] && input.value === localDateInput(baseline[field])) {
      content[field] = baseline[field];
    }
  }
  return content;
}

function preserveCouponTimestampPrecision(root, content, baseline) {
  for (const field of ["startsAt", "expiresAt"]) {
    const input = root.querySelector(`#coupon-${field === "startsAt" ? "starts" : "expires"}`);
    if (baseline?.[field] && input.value === localDateInput(baseline[field])) {
      content[field] = baseline[field];
    }
  }
  return content;
}

function offerContent(data) {
  if (!data) return null;
  return {
    label: data.label,
    description: data.description,
    startsAt: data.startsAt,
    ...(data.expiresAt !== undefined ? { expiresAt: data.expiresAt } : {}),
    eligiblePlanIds: [...data.eligiblePlanIds],
    enabled: data.enabled,
    displayOrder: data.displayOrder,
    ...(data.code ? { code: data.code } : {}),
    ...(Number.isInteger(data.discountValue) ? { discountValue: data.discountValue } : {}),
  };
}

function sameOffer(first, second) {
  return first?.label === second?.label
    && first?.description === second?.description
    && first?.code === second?.code
    && first?.discountValue === second?.discountValue
    && timestampMillis(first?.startsAt) === timestampMillis(second?.startsAt)
    && timestampMillis(first?.expiresAt) === timestampMillis(second?.expiresAt)
    && JSON.stringify(first?.eligiblePlanIds) === JSON.stringify(second?.eligiblePlanIds)
    && first?.enabled === second?.enabled
    && first?.displayOrder === second?.displayOrder;
}

function cleanPayload(data) {
  const payload = {};
  for (const [key, value] of Object.entries(data)) {
    if (value !== undefined) payload[key] = value;
  }
  return payload;
}

function offerErrorMessage(error) {
  if (error?.code === "permission-denied") return "You do not have permission to manage offers.";
  if (error?.code === "unavailable" || error?.code === "deadline-exceeded") return "Firestore is unavailable. Check your connection and try again.";
  return "Could not complete the offer request. Check the connection and your access.";
}

function couponErrorMessage(error) {
  if (error?.code === "permission-denied") return "You do not have permission to manage coupons.";
  if (error?.code === "unavailable" || error?.code === "deadline-exceeded") return "Firestore is unavailable. Check your connection and try again.";
  return "Could not complete the coupon request. Check the connection and your access.";
}

function formatCouponDiscount(data) {
  if (!data || !Number.isInteger(data.discountValue)) return "—";
  if (data.discountType === "fixed") {
    return `₹${(data.discountValue / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  }
  return `${data.discountValue}%`;
}

function formatOfferDiscount(data) {
  return Number.isInteger(data?.discountValue) ? `${data.discountValue}%` : "—";
}

function couponFormValues(root) {
  return {
    name: root.querySelector("#coupon-name").value,
    code: root.querySelector("#coupon-code").value,
    discountType: root.querySelector("#coupon-discount-type").value,
    discountValue: root.querySelector("#coupon-discount-value").value,
    startsAt: root.querySelector("#coupon-starts").value,
    expiresAt: root.querySelector("#coupon-expires").value,
    noExpiry: root.querySelector("#coupon-no-expiry").checked,
    eligiblePlanIds: [...root.querySelectorAll('[name="coupon-plan-id"]:checked')]
      .map((input) => input.value)
      .join(", "),
    minimumPurchaseMinorUnits: root.querySelector("#coupon-minimum-purchase").value,
    maximumTotalUses: root.querySelector("#coupon-maximum-uses").value,
    maximumUsesPerCustomer: root.querySelector("#coupon-per-customer").value,
    enabled: root.querySelector("#coupon-enabled").checked,
  };
}

function couponBaselineForm(saved) {
  return {
    name: saved.name ?? "",
    code: saved.code,
    discountType: saved.discountType,
    discountValue: String(saved.discountValue),
    startsAt: localDateInput(saved.startsAt),
    expiresAt: localDateInput(saved.expiresAt),
    noExpiry: saved.expiresAt === undefined,
    eligiblePlanIds: saved.eligiblePlanIds?.join(", ") || "",
    minimumPurchaseMinorUnits: saved.minimumPurchaseMinorUnits === undefined ? "" : String(saved.minimumPurchaseMinorUnits),
    maximumTotalUses: saved.maximumTotalUses === undefined ? "" : String(saved.maximumTotalUses),
    maximumUsesPerCustomer: saved.maximumUsesPerCustomer === undefined ? "" : String(saved.maximumUsesPerCustomer),
    enabled: saved.enabled,
  };
}

function offerWebsiteStatus(entry) {
  const data = entry.content || entry.draft || entry.published;
  if (!data) return { label: "Unavailable", variant: "off" };
  if (!entry.published) return { label: "Not published", variant: "off" };
  if (!data.enabled) return { label: "Hidden — deactivated", variant: "off" };
  const now = Date.now();
  const startsAt = timestampMillis(data.startsAt);
  const expiresAt = timestampMillis(data.expiresAt);
  if (startsAt && now < startsAt) return { label: "Hidden — not started", variant: "warn" };
  if (expiresAt && now >= expiresAt) return { label: "Hidden — expired", variant: "warn" };
  return { label: "Displayed", variant: "on" };
}

export function initializeCouponOfferManagement(root, { role, user }) {
  const isManager = role === "owner" || role === "admin";
  root.innerHTML = `
    <div class="dashboard-content commerce-management">
      <header class="dashboard-heading">
        <div>
          <p class="dashboard-eyebrow">JUDO ADMINISTRATION</p>
          <h1>Coupons &amp; Offers</h1>
          <p class="dashboard-subtitle">Manage discount coupons and the offers shown on the public website.</p>
        </div>
      </header>
      <p class="commerce-status" role="status" aria-live="polite"></p>
      <div class="commerce-tabs" role="tablist" aria-label="Coupon and offer management">
        ${isManager ? '<button type="button" class="commerce-tab is-active" data-commerce-tab="coupons" role="tab" aria-selected="true">Coupons</button>' : ""}
        <button type="button" class="commerce-tab${isManager ? "" : " is-active"}" data-commerce-tab="offers" role="tab" aria-selected="${isManager ? "false" : "true"}">Offers</button>
      </div>
      ${isManager ? `
        <section class="commerce-panel" data-commerce-panel="coupons" role="tabpanel">
          <div class="dashboard-heading commerce-subheading">
            <div><p class="dashboard-eyebrow">PRIVATE DEFINITIONS</p><h2>Coupons</h2></div>
            <button type="button" class="dashboard-refresh" data-coupon-add>Add coupon</button>
          </div>
          <p class="dashboard-notice">Coupons are private definitions, not redemption records. Editing a coupon does not verify payment or grant access. Coupon usage is not tracked because no trusted redemption backend is deployed, so usage counts show as "Not tracked".</p>
          <p class="commerce-state" data-coupon-status role="status" aria-live="polite"></p>
          <button type="button" class="policy-secondary-button" data-coupon-retry hidden>Retry loading coupons</button>
          <div class="commerce-stack">
            <section class="dashboard-card dashboard-table-card" aria-labelledby="coupon-list-title">
              <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">SAVED RECORDS</p><h3 id="coupon-list-title">Coupon list</h3></div><span class="dashboard-data-note" data-coupon-count>Loading coupons…</span></div>
              <div class="dashboard-table-wrap">
                <table class="dashboard-table">
                  <thead>
                    <tr>
                      <th>Name</th><th>Coupon code</th><th>Discount</th><th>Usage count</th><th>Status</th><th>Actions</th>
                    </tr>
                  </thead>
                  <tbody data-coupon-rows></tbody>
                </table>
              </div>
              <p class="dashboard-empty" data-coupon-empty hidden>No coupon definitions exist yet.</p>
            </section>
            <section class="dashboard-card commerce-editor" aria-labelledby="coupon-editor-title">
              <div class="dashboard-card-heading">
                <div><p class="dashboard-eyebrow">COUPON DEFINITION</p><h3 id="coupon-editor-title">Select a coupon</h3></div>
                <span class="policy-state-badge" data-coupon-badge>Not saved</span>
              </div>
              <p class="commerce-record-id" data-coupon-id>No coupon selected.</p>
              <div class="commerce-form">
                <label for="coupon-name">Name <span>(café, referrer, or recipient)</span></label><input id="coupon-name" type="text" maxlength="80" autocomplete="off">
                <label for="coupon-code">Coupon code <span>(1–50 characters)</span></label><input id="coupon-code" type="text" maxlength="50" autocomplete="off">
                <div class="commerce-date-grid">
                  <label for="coupon-discount-type">Discount type<select id="coupon-discount-type"><option value="percentage">Percentage</option><option value="fixed">Fixed amount</option></select></label>
                  <label for="coupon-discount-value">Discount value<input id="coupon-discount-value" type="number" min="1" step="1"></label>
                </div>
                <p class="commerce-field-note" data-coupon-units>Percentage is 1–100.</p>
                <div class="commerce-date-grid">
                  <label for="coupon-starts">Starts<input id="coupon-starts" type="datetime-local"></label>
                  <label for="coupon-expires">Expires<input id="coupon-expires" type="datetime-local"></label>
                </div>
                <label class="commerce-checkbox" for="coupon-no-expiry"><input id="coupon-no-expiry" type="checkbox"> No expiry (valid until deactivated)</label>
                <fieldset class="coupon-plan-selector">
                  <legend>Eligible plans <span>(optional; leave all unchecked to allow every plan)</span></legend>
                  <div data-coupon-plan-options>
                    <label><input class="coupon-plan-option" type="checkbox" name="coupon-plan-id" value="monthly"> Monthly</label>
                    <label><input class="coupon-plan-option" type="checkbox" name="coupon-plan-id" value="quarterly"> Quarterly</label>
                    <label><input class="coupon-plan-option" type="checkbox" name="coupon-plan-id" value="yearly"> Yearly</label>
                  </div>
                </fieldset>
                <label for="coupon-minimum-purchase">Minimum purchase (paise; optional)<input id="coupon-minimum-purchase" type="number" min="0" step="1"></label>
                <div class="commerce-date-grid">
                  <label for="coupon-maximum-uses">Maximum total uses<input id="coupon-maximum-uses" type="number" min="1" step="1" placeholder="Unlimited"></label>
                  <label for="coupon-per-customer">Maximum uses per customer<input id="coupon-per-customer" type="number" min="1" step="1" placeholder="Unlimited"></label>
                </div>
                <label class="commerce-checkbox" for="coupon-enabled"><input id="coupon-enabled" type="checkbox" checked> Active</label>
              </div>
              <div class="commerce-actions"><button type="button" class="dashboard-refresh" data-coupon-save disabled>Save coupon</button></div>
              <p class="commerce-form-note">Coupon definitions are stored privately. Coupon codes must be unique.</p>
            </section>
          </div>
        </section>
      ` : ""}
      <section class="commerce-panel" data-commerce-panel="offers" role="tabpanel"${isManager ? " hidden" : ""}>
        <div class="dashboard-heading commerce-subheading">
          <div>
            <p class="dashboard-eyebrow">PUBLIC DISPLAY ONLY</p>
            <h2>Offers</h2>
          </div>
          ${isManager ? '<button type="button" class="dashboard-refresh" data-offer-add>Add offer</button>' : ""}
        </div>
        <p class="dashboard-notice">Offers are shown on the public website and are display-only. Discount percentage and offer code are informational and do not authorize payment, redemption, or subscription access. Offer usage is not tracked because no trusted redemption backend is deployed, so usage counts show as "Not tracked".</p>
        <p class="commerce-state" data-offer-status role="status" aria-live="polite"></p>
        <button type="button" class="policy-secondary-button" data-offer-retry hidden>Retry loading offers</button>
        <div class="commerce-stack">
          <section class="dashboard-card dashboard-table-card" aria-labelledby="offer-list-title">
            <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">SAVED RECORDS</p><h3 id="offer-list-title">Offer list</h3></div></div>
            <div class="dashboard-table-wrap">
              <table class="dashboard-table">
                <thead>
                  <tr>
                    <th>Offer name</th><th>Discount</th><th>Offer code</th><th>Offer date</th><th>Usage count</th><th>Website display</th><th>Status</th><th>Actions</th>
                  </tr>
                </thead>
                <tbody data-offer-rows></tbody>
              </table>
            </div>
            <p class="dashboard-empty" data-offer-empty hidden>No offer records exist yet.</p>
          </section>
          <section class="dashboard-card commerce-editor" aria-labelledby="offer-editor-title">
            <div class="dashboard-card-heading">
              <div><p class="dashboard-eyebrow">OFFER CONTENT</p><h3 id="offer-editor-title">Select an offer</h3></div>
              <span class="policy-state-badge" data-offer-badge>Not published</span>
            </div>
            <p class="commerce-record-id" data-offer-id>No offer selected.</p>
            <div class="commerce-form">
              <label for="offer-label">Offer name</label><input id="offer-label" type="text" maxlength="80" ${isManager ? "" : "readonly"}>
              <div class="commerce-date-grid">
                <label for="offer-code">Offer code<input id="offer-code" type="text" maxlength="50" autocomplete="off" ${isManager ? "" : "readonly"}></label>
                <label for="offer-discount">Discount percentage<input id="offer-discount" type="number" min="1" max="100" step="1" ${isManager ? "" : "readonly"}></label>
              </div>
              <label for="offer-description">Description</label><textarea id="offer-description" rows="3" maxlength="500" ${isManager ? "" : "readonly"}></textarea>
              <div class="commerce-date-grid">
                <label for="offer-starts">Starts<input id="offer-starts" type="datetime-local" ${isManager ? "" : "readonly"}></label>
                <label for="offer-expires">Expires<input id="offer-expires" type="datetime-local" ${isManager ? "" : "readonly"}></label>
              </div>
              <label class="commerce-checkbox" for="offer-no-expiry"><input id="offer-no-expiry" type="checkbox" ${isManager ? "" : "disabled"}> No expiry (shown until deactivated)</label>
              <label for="offer-plan-ids">Eligible plan IDs <span>(comma- or line-separated; blank means all plans)</span></label>
              <textarea id="offer-plan-ids" rows="2" ${isManager ? "" : "readonly"}></textarea>
              <label for="offer-display-order">Display order</label><input id="offer-display-order" type="number" min="0" step="1" ${isManager ? "" : "readonly"}>
              <label class="commerce-checkbox" for="offer-enabled"><input id="offer-enabled" type="checkbox" ${isManager ? "" : "disabled"}> Active and shown on the public website</label>
            </div>
            ${isManager ? '<div class="commerce-actions"><button type="button" class="policy-secondary-button" data-offer-save disabled>Save Draft</button><button type="button" class="dashboard-refresh" data-offer-publish disabled>Publish</button></div>' : ""}
            <p class="commerce-form-note">Saving a draft does not change the public website. Publishing updates the same offer ID atomically.</p>
          </section>
        </div>
      </section>
    </div>
  `;

  const status = root.querySelector(".commerce-status");
  const offerEntries = new Map();
  const couponEntries = new Map();
  const offerRows = root.querySelector("[data-offer-rows]");
  const offerEmpty = root.querySelector("[data-offer-empty]");
  const offerStatus = root.querySelector("[data-offer-status]");
  const offerRetry = root.querySelector("[data-offer-retry]");
  const offerTitle = root.querySelector("#offer-editor-title");
  const offerIdLabel = root.querySelector("[data-offer-id]");
  const offerBadge = root.querySelector("[data-offer-badge]");
  const offerSave = root.querySelector("[data-offer-save]");
  const offerPublish = root.querySelector("[data-offer-publish]");
  const offerAdd = root.querySelector("[data-offer-add]");
  const couponRows = root.querySelector("[data-coupon-rows]");
  const couponCount = root.querySelector("[data-coupon-count]");
  const couponEmpty = root.querySelector("[data-coupon-empty]");
  const couponStatus = root.querySelector("[data-coupon-status]");
  const couponRetry = root.querySelector("[data-coupon-retry]");
  const couponTitle = root.querySelector("#coupon-editor-title");
  const couponIdLabel = root.querySelector("[data-coupon-id]");
  const couponBadge = root.querySelector("[data-coupon-badge]");
  const couponSave = root.querySelector("[data-coupon-save]");
  const couponAdd = root.querySelector("[data-coupon-add]");
  const couponDiscountType = root.querySelector("#coupon-discount-type");
  const couponUnits = root.querySelector("[data-coupon-units]");
  let selectedOfferId = null;
  let selectedCouponId = null;
  let offersLoaded = false;
  let couponsLoaded = false;
  let offerSequence = 0;
  let couponSequence = 0;
  const offerFormSelectors = ["#offer-label", "#offer-code", "#offer-discount", "#offer-description", "#offer-starts", "#offer-expires", "#offer-no-expiry", "#offer-plan-ids", "#offer-display-order", "#offer-enabled"];
  const couponFormSelectors = ["#coupon-name", "#coupon-code", "#coupon-discount-type", "#coupon-discount-value", "#coupon-starts", "#coupon-expires", "#coupon-no-expiry", ".coupon-plan-option", "#coupon-minimum-purchase", "#coupon-maximum-uses", "#coupon-per-customer", "#coupon-enabled"];

  function setStatus(message, state = "") {
    status.textContent = message;
    status.dataset.state = state;
  }

  function setPanelStatus(element, message, state = "") {
    if (!element) return;
    element.textContent = message;
    element.dataset.state = state;
  }

  function setCommerceTab(name) {
    root.querySelectorAll("[data-commerce-tab]").forEach((button) => {
      const active = button.dataset.commerceTab === name;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", String(active));
    });
    if (couponCount) {
      couponCount.textContent = `${ordered.length} ${ordered.length === 1 ? "coupon" : "coupons"}`;
    }
    root.querySelectorAll("[data-commerce-panel]").forEach((panel) => {
      panel.hidden = panel.dataset.commercePanel !== name;
    });
  }

  root.querySelectorAll("[data-commerce-tab]").forEach((button) => {
    button.addEventListener("click", () => setCommerceTab(button.dataset.commerceTab));
  });

  function updateCouponUnitHint() {
    if (couponUnits) {
      couponUnits.textContent = couponDiscountType.value === "fixed"
        ? "Fixed amount is an integer in paise (1–100,000 paise; maximum INR 1,000)."
        : "Percentage is a whole number from 1 to 100.";
    }
  }

  couponDiscountType?.addEventListener("change", updateCouponUnitHint);

  function chip(label, variant) {
    const span = document.createElement("span");
    span.className = "table-status";
    if (variant === "on") span.classList.add("table-status-successful");
    if (variant === "warn") span.classList.add("table-status-pending");
    if (variant === "off") span.classList.add("table-status-muted");
    span.textContent = label;
    return span;
  }

  function actionButton(label, attribute, id, disabled) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "commerce-edit-button";
    button.setAttribute(attribute, id);
    button.textContent = label;
    button.disabled = Boolean(disabled);
    return button;
  }

  function textCell(text, className) {
    const cell = document.createElement("td");
    if (className) cell.className = className;
    cell.textContent = text;
    return cell;
  }

  function offerRecordStatus(entry) {
    if (entry.invalid) return "Invalid record";
    if (entry.dirty) return "Unsaved changes";
    if (entry.source === "draft") return "Saved draft";
    if (entry.source === "published") return "Published";
    return "New offer";
  }

  function renderOfferTable() {
    offerRows.replaceChildren();
    const ordered = [...offerEntries.values()].sort((first, second) => {
      const firstData = first.content || first.draft || first.published;
      const secondData = second.content || second.draft || second.published;
      const firstOrder = firstData?.displayOrder ?? 0;
      const secondOrder = secondData?.displayOrder ?? 0;
      return firstOrder - secondOrder
        || (firstData?.label || "").localeCompare(secondData?.label || "")
        || first.id.localeCompare(second.id);
    });
    offerEmpty.hidden = ordered.length > 0;
    offerEmpty.textContent = offersLoaded ? "No offer records exist yet." : "Offer records are loading.";
    for (const entry of ordered) {
      const data = entry.content || entry.draft || entry.published;
      const row = document.createElement("tr");
      row.classList.toggle("is-selected", entry.id === selectedOfferId);

      const nameCell = document.createElement("td");
      const namePrimary = document.createElement("span");
      namePrimary.className = "table-primary";
      namePrimary.textContent = data?.label || `Invalid offer (${entry.id})`;
      const nameSecondary = document.createElement("span");
      nameSecondary.className = "table-secondary";
      nameSecondary.textContent = offerRecordStatus(entry);
      nameCell.append(namePrimary, nameSecondary);

      const website = offerWebsiteStatus(entry);
      const actions = document.createElement("div");
      actions.className = "commerce-table-actions";
      if (isManager) {
        actions.append(
          actionButton("Edit", "data-offer-edit", entry.id, !offersLoaded || entry.invalid),
          actionButton(data?.enabled ? "Deactivate" : "Activate", "data-offer-toggle", entry.id, !offersLoaded || entry.invalid || (!entry.draft && !entry.published)),
          actionButton("Delete", "data-offer-delete", entry.id, !offersLoaded || (!entry.draft && !entry.published)),
        );
      }
      const actionsCell = document.createElement("td");
      actionsCell.append(actions);

      const statusCell = document.createElement("td");
      statusCell.append(chip(data?.enabled ? "Active" : "Deactivated", data?.enabled ? "on" : "off"));

      const websiteCell = document.createElement("td");
      websiteCell.append(chip(website.label, website.variant));

      row.append(
        nameCell,
        textCell(formatOfferDiscount(data)),
        textCell(data?.code || "—"),
        textCell(formatDateRange(data?.startsAt, data?.expiresAt)),
        textCell("Not tracked"),
        websiteCell,
        statusCell,
        actionsCell,
      );
      offerRows.append(row);
    }
  }

  function renderOfferEditor() {
    const entry = selectedOfferId ? offerEntries.get(selectedOfferId) : null;
    const data = entry?.content || entry?.draft || entry?.published;
    const canEdit = isManager && offersLoaded && Boolean(entry) && !entry.invalid;
    offerTitle.textContent = data?.label || (selectedOfferId ? "New offer" : "Select an offer");
    offerIdLabel.textContent = selectedOfferId
      ? `${entry?.published || entry?.draft || entry?.invalid ? "Record" : "New record"} ID: ${selectedOfferId}`
      : "No offer selected.";
    root.querySelector("#offer-label").value = data?.label || "";
    root.querySelector("#offer-code").value = data?.code || "";
    root.querySelector("#offer-discount").value = Number.isInteger(data?.discountValue) ? data.discountValue : "";
    root.querySelector("#offer-description").value = data?.description || "";
    root.querySelector("#offer-starts").value = localDateInput(data?.startsAt);
    const offerNoExpiry = data?.expiresAt === undefined;
    root.querySelector("#offer-no-expiry").checked = offerNoExpiry;
    root.querySelector("#offer-expires").value = offerNoExpiry ? "" : localDateInput(data?.expiresAt);
    root.querySelector("#offer-expires").disabled = offerNoExpiry || !canEdit;
    root.querySelector("#offer-plan-ids").value = data?.eligiblePlanIds?.join(", ") || "";
    root.querySelector("#offer-display-order").value = data?.displayOrder ?? 0;
    root.querySelector("#offer-enabled").checked = data?.enabled ?? true;
    offerBadge.textContent = entry ? offerRecordStatus(entry) : offersLoaded ? "Not published" : "Loading";
    offerBadge.dataset.state = entry?.dirty ? "unsaved" : entry?.source === "draft" ? "draft" : entry?.source === "published" ? "published" : "empty";
    if (offerSave) offerSave.disabled = !canEdit;
    if (offerPublish) offerPublish.disabled = !canEdit;
    if (offerAdd) offerAdd.disabled = !offersLoaded;
    for (const selector of offerFormSelectors) {
      const input = root.querySelector(selector);
      if (input) input.disabled = !canEdit;
    }
    renderOfferTable();
  }

  function updateOfferWorkingContent() {
    const entry = offerEntries.get(selectedOfferId);
    if (!entry || !isManager || !offersLoaded || entry.invalid) return;
    try {
      entry.content = preserveOfferTimestampPrecision(root, readOfferForm(root), entry.baseline);
    } catch {
      entry.content = {
        label: root.querySelector("#offer-label").value,
        description: root.querySelector("#offer-description").value,
        code: root.querySelector("#offer-code").value,
        discountValue: Number(root.querySelector("#offer-discount").value),
        startsAt: root.querySelector("#offer-starts").value ? new Date(root.querySelector("#offer-starts").value) : null,
        expiresAt: root.querySelector("#offer-expires").value ? new Date(root.querySelector("#offer-expires").value) : null,
        eligiblePlanIds: root.querySelector("#offer-plan-ids").value.split(/[,\n]/).map((id) => id.trim()).filter(Boolean),
        enabled: root.querySelector("#offer-enabled").checked,
        displayOrder: Number(root.querySelector("#offer-display-order").value),
      };
    }
    entry.dirty = !sameOffer(entry.content, entry.baseline);
    offerBadge.textContent = offerRecordStatus(entry);
    offerBadge.dataset.state = entry.dirty ? "unsaved" : entry.source === "draft" ? "draft" : entry.source === "published" ? "published" : "empty";
    renderOfferTable();
  }

  async function loadOffers() {
    const currentSequence = ++offerSequence;
    offersLoaded = false;
    offerRetry.hidden = true;
    setPanelStatus(offerStatus, "Loading published offers...");
    renderOfferEditor();
    try {
      const reads = [getDocs(collection(db, "publishedOffers"))];
      if (isManager) reads.push(getDocs(collection(db, "offerDrafts")));
      const [publishedSnapshot, draftSnapshot] = await Promise.all(reads);
      if (currentSequence !== offerSequence) return;
      const previousEntries = new Map(offerEntries);
      offerEntries.clear();
      let invalidCount = 0;
      for (const snapshot of publishedSnapshot.docs) {
        const published = normalizeOffer(snapshot.id, snapshot.data(), true);
        if (!published) {
          offerEntries.set(snapshot.id, { id: snapshot.id, invalid: true, draft: null, published: null });
          invalidCount += 1;
          continue;
        }
        const previous = previousEntries.get(snapshot.id);
        const baseline = offerContent(published);
        const content = previous?.dirty ? previous.content : baseline;
        offerEntries.set(snapshot.id, {
          id: snapshot.id,
          published,
          draft: null,
          content,
          baseline,
          source: "published",
          dirty: previous?.dirty ? !sameOffer(content, baseline) : false,
        });
      }
      if (draftSnapshot) {
        for (const snapshot of draftSnapshot.docs) {
          const draft = normalizeOffer(snapshot.id, snapshot.data(), false);
          const entry = offerEntries.get(snapshot.id) || { id: snapshot.id, published: null, draft: null };
          if (!draft) {
            entry.invalid = true;
            offerEntries.set(snapshot.id, entry);
            invalidCount += 1;
            continue;
          }
          const previous = previousEntries.get(snapshot.id);
          const baseline = offerContent(draft);
          const content = previous?.dirty ? previous.content : baseline;
          entry.draft = draft;
          entry.content = content;
          entry.baseline = baseline;
          entry.source = "draft";
          entry.dirty = previous?.dirty ? !sameOffer(content, baseline) : false;
          offerEntries.set(snapshot.id, entry);
        }
      }
      if (selectedOfferId && !offerEntries.has(selectedOfferId)) selectedOfferId = null;
      if (!selectedOfferId) selectedOfferId = offerEntries.keys().next().value || null;
      offersLoaded = true;
      renderOfferEditor();
      if (isManager) {
        const codedOffers = [...offerEntries.values()]
          .map((item) => (item.published ? serializeOfferForWorker(item.id, item.published) : null))
          .filter(Boolean);
        void syncAdminCouponsBatch({ user, coupons: codedOffers });
      }
      if (invalidCount) {
        setPanelStatus(offerStatus, `${invalidCount} offer record${invalidCount === 1 ? "" : "s"} failed validation and are read-only.`, "error");
      } else {
        setPanelStatus(offerStatus, "Offer records loaded.");
      }
    } catch (error) {
      if (currentSequence !== offerSequence) return;
      console.warn("Could not load JUDO offer records.");
      setPanelStatus(offerStatus, offerErrorMessage(error), "error");
      offersLoaded = false;
      renderOfferEditor();
      offerEmpty.textContent = "Offer records could not be loaded.";
      offerEmpty.hidden = false;
      offerRetry.hidden = false;
    }
  }

  function couponRecordStatus(entry) {
    if (entry.invalid) return "Invalid record";
    if (!entry.saved) return "New record";
    if (entry.dirty) return "Unsaved changes";
    return "Saved record";
  }

  function renderCouponTable() {
    couponRows.replaceChildren();
    const ordered = [...couponEntries.values()].sort((first, second) => {
      const firstData = first.content || first.saved;
      const secondData = second.content || second.saved;
      return (firstData?.name || "").localeCompare(secondData?.name || "")
        || (firstData?.code || first.id).localeCompare(secondData?.code || second.id)
        || first.id.localeCompare(second.id);
    });
    couponEmpty.hidden = ordered.length > 0;
    couponEmpty.textContent = couponsLoaded ? "No coupon definitions exist yet." : "Coupon definitions are loading.";
    for (const entry of ordered) {
      const data = entry.content || entry.saved;
      const row = document.createElement("tr");
      row.classList.toggle("is-selected", entry.id === selectedCouponId);

      const nameCell = document.createElement("td");
      const namePrimary = document.createElement("span");
      namePrimary.className = "table-primary";
      namePrimary.textContent = data?.name || `Coupon (${data?.code || entry.id})`;
      const nameSecondary = document.createElement("span");
      nameSecondary.className = "table-secondary";
      nameSecondary.textContent = couponRecordStatus(entry);
      nameCell.append(namePrimary, nameSecondary);

      const actions = document.createElement("div");
      actions.className = "commerce-table-actions";
      if (isManager) {
        actions.append(
          actionButton("Edit", "data-coupon-edit", entry.id, !couponsLoaded || entry.invalid),
          actionButton(data?.enabled ? "Deactivate" : "Activate", "data-coupon-toggle", entry.id, !couponsLoaded || entry.invalid || !entry.saved),
          actionButton("Delete", "data-coupon-delete", entry.id, !couponsLoaded || !entry.saved),
        );
      }
      const actionsCell = document.createElement("td");
      actionsCell.append(actions);

      const statusCell = document.createElement("td");
      statusCell.append(chip(data?.enabled ? "Active" : "Deactivated", data?.enabled ? "on" : "off"));

      row.append(
        nameCell,
        textCell(data?.code || "—"),
        textCell(formatCouponDiscount(data)),
        textCell("Not tracked"),
        statusCell,
        actionsCell,
      );
      couponRows.append(row);
    }
  }

  function renderCouponEditor() {
    if (!isManager) return;
    const entry = selectedCouponId ? couponEntries.get(selectedCouponId) : null;
    const data = entry?.content || entry?.saved;
    const values = entry?.formValues;
    const canEdit = couponsLoaded && Boolean(entry) && !entry.invalid;
    couponTitle.textContent = (values?.name || data?.name || data?.code) || (selectedCouponId ? "New coupon" : "Select a coupon");
    couponIdLabel.textContent = selectedCouponId
      ? `${entry?.saved || entry?.invalid ? "Record" : "New record"} ID: ${selectedCouponId}`
      : "No coupon selected.";
    root.querySelector("#coupon-name").value = values ? values.name : (data?.name ?? "");
    root.querySelector("#coupon-code").value = values ? values.code : (data?.code ?? "");
    root.querySelector("#coupon-discount-type").value = values ? values.discountType : (data?.discountType ?? "percentage");
    root.querySelector("#coupon-discount-value").value = values ? values.discountValue : (data?.discountValue ?? "");
    root.querySelector("#coupon-starts").value = values ? values.startsAt : localDateInput(data?.startsAt);
    root.querySelector("#coupon-expires").value = values ? values.expiresAt : localDateInput(data?.expiresAt);
    const selectedPlanIds = (values ? values.eligiblePlanIds : (data?.eligiblePlanIds?.join(", ") ?? ""))
      .split(/[,\n]/).map((id) => id.trim()).filter(Boolean);
    root.querySelectorAll('[name="coupon-plan-id"]').forEach((input) => {
      input.checked = selectedPlanIds.includes(input.value);
    });
    root.querySelector("#coupon-minimum-purchase").value = values ? values.minimumPurchaseMinorUnits : (data?.minimumPurchaseMinorUnits ?? "");
    root.querySelector("#coupon-maximum-uses").value = values ? values.maximumTotalUses : (data?.maximumTotalUses ?? "");
    root.querySelector("#coupon-per-customer").value = values ? values.maximumUsesPerCustomer : (data?.maximumUsesPerCustomer ?? "");
    root.querySelector("#coupon-enabled").checked = values ? values.enabled : (data?.enabled ?? true);
    couponBadge.textContent = entry ? couponRecordStatus(entry) : couponsLoaded ? "Not saved" : "Loading";
    couponBadge.dataset.state = entry?.dirty ? "unsaved" : entry?.saved ? "saved" : "empty";
    if (couponSave) couponSave.disabled = !canEdit;
    if (couponAdd) couponAdd.disabled = !couponsLoaded;
    for (const selector of couponFormSelectors) {
      root.querySelectorAll(selector).forEach((input) => {
        input.disabled = !canEdit;
      });
    }
    updateCouponUnitHint();
    renderCouponTable();
  }

  function updateCouponWorkingContent() {
    const entry = couponEntries.get(selectedCouponId);
    if (!entry || !couponsLoaded || entry.invalid) return;
    entry.formValues = couponFormValues(root);
    entry.dirty = JSON.stringify(entry.formValues) !== JSON.stringify(entry.baselineForm);
    couponBadge.textContent = couponRecordStatus(entry);
    couponBadge.dataset.state = entry.dirty ? "unsaved" : entry.saved ? "saved" : "empty";
    renderCouponTable();
  }

  async function loadCoupons() {
    if (!isManager) return;
    const currentSequence = ++couponSequence;
    couponsLoaded = false;
    couponRetry.hidden = true;
    setPanelStatus(couponStatus, "Loading private coupon definitions...");
    renderCouponEditor();
    try {
      const snapshot = await getDocs(collection(db, "couponDefinitions"));
      if (currentSequence !== couponSequence) return;
      const previousEntries = new Map(couponEntries);
      couponEntries.clear();
      let invalidCount = 0;
      for (const documentSnapshot of snapshot.docs) {
        const saved = normalizeCoupon(documentSnapshot.data());
        if (!saved) {
          couponEntries.set(documentSnapshot.id, { id: documentSnapshot.id, invalid: true, saved: null });
          invalidCount += 1;
          continue;
        }
        const previous = previousEntries.get(documentSnapshot.id);
        const baselineForm = couponBaselineForm(saved);
        const formValues = previous?.dirty ? previous.formValues : baselineForm;
        couponEntries.set(documentSnapshot.id, {
          id: documentSnapshot.id,
          saved,
          content: saved,
          baselineForm,
          formValues,
          dirty: JSON.stringify(formValues) !== JSON.stringify(baselineForm),
        });
      }
      if (selectedCouponId && !couponEntries.has(selectedCouponId)) selectedCouponId = null;
      if (!selectedCouponId) selectedCouponId = couponEntries.keys().next().value || null;
      couponsLoaded = true;
      renderCouponEditor();
      const validCoupons = [...couponEntries.values()]
        .map((item) => (item.saved ? serializeCouponDefinitionForWorker(item.id, item.saved) : null))
        .filter(Boolean);
      void syncAdminCouponsBatch({ user, coupons: validCoupons });
      if (invalidCount) {
        setPanelStatus(couponStatus, `${invalidCount} coupon definition${invalidCount === 1 ? "" : "s"} failed validation and cannot be edited.`, "error");
      } else {
        setPanelStatus(couponStatus, "Private coupon definitions loaded.");
      }
    } catch (error) {
      if (currentSequence !== couponSequence) return;
      console.warn("Could not load private JUDO coupon definitions.");
      setPanelStatus(couponStatus, couponErrorMessage(error), "error");
      couponsLoaded = false;
      renderCouponEditor();
      couponEmpty.textContent = "Coupon definitions could not be loaded.";
      couponEmpty.hidden = false;
      couponRetry.hidden = false;
    }
  }

  function confirmDelete(what) {
    if (typeof globalThis.confirm !== "function") return true;
    return globalThis.confirm(`Delete this ${what} permanently? This cannot be undone.`);
  }

  offerRows.addEventListener("click", (event) => {
    const edit = event.target.closest("[data-offer-edit]");
    const toggle = event.target.closest("[data-offer-toggle]");
    const remove = event.target.closest("[data-offer-delete]");
    if (edit) {
      selectedOfferId = edit.dataset.offerEdit;
      renderOfferEditor();
      root.querySelector("#offer-label").focus();
    } else if (toggle) {
      void toggleOffer(toggle.dataset.offerToggle);
    } else if (remove) {
      void deleteOffer(remove.dataset.offerDelete);
    }
  });

  couponRows?.addEventListener("click", (event) => {
    const edit = event.target.closest("[data-coupon-edit]");
    const toggle = event.target.closest("[data-coupon-toggle]");
    const remove = event.target.closest("[data-coupon-delete]");
    if (edit) {
      selectedCouponId = edit.dataset.couponEdit;
      renderCouponEditor();
      root.querySelector("#coupon-name").focus();
    } else if (toggle) {
      void toggleCoupon(toggle.dataset.couponToggle);
    } else if (remove) {
      void deleteCoupon(remove.dataset.couponDelete);
    }
  });

  for (const selector of offerFormSelectors) {
    root.querySelector(selector)?.addEventListener("input", updateOfferWorkingContent);
    root.querySelector(selector)?.addEventListener("change", updateOfferWorkingContent);
  }
  for (const selector of couponFormSelectors) {
    root.querySelectorAll(selector).forEach((input) => {
      input.addEventListener("input", updateCouponWorkingContent);
      input.addEventListener("change", updateCouponWorkingContent);
    });
  }

  offerRetry.addEventListener("click", () => void loadOffers());
  couponRetry?.addEventListener("click", () => void loadCoupons());

  async function toggleOffer(offerId) {
    const entry = offerEntries.get(offerId);
    const current = entry?.published || entry?.draft;
    if (!entry || !current) return;
    const content = offerContent(current);
    content.enabled = !current.enabled;
    try {
      const version = Math.max((entry.published?.version || 0) + 1, (entry.draft?.version || 0) + 1);
      const draft = { ...content, version, updatedAt: serverTimestamp(), updatedBy: user.uid };
      const published = { ...content, version, publishedAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: user.uid };
      const batch = writeBatch(db);
      batch.set(doc(db, `offerDrafts/${offerId}`), draft);
      batch.set(doc(db, `publishedOffers/${offerId}`), published);
      await batch.commit();
      const now = new Date();
      entry.draft = { ...content, version, updatedAt: now, updatedBy: user.uid };
      entry.published = { ...content, version, publishedAt: now, updatedAt: now, updatedBy: user.uid };
      entry.content = content;
      entry.baseline = content;
      entry.source = "published";
      entry.dirty = false;
      renderOfferEditor();
      const syncedOffer = serializeOfferForWorker(offerId, entry.published);
      if (syncedOffer) {
        void syncAdminCouponItem({ user, coupon: syncedOffer });
      } else {
        void deleteAdminCouponItem({ user, couponId: offerId });
      }
      setPanelStatus(offerStatus, content.enabled ? "Offer activated and published." : "Offer deactivated.");
    } catch (error) {
      setPanelStatus(offerStatus, offerErrorMessage(error), "error");
    }
  }

  async function deleteOffer(offerId) {
    if (!confirmDelete("offer")) return;
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, `offerDrafts/${offerId}`));
      batch.delete(doc(db, `publishedOffers/${offerId}`));
      await batch.commit();
      offerEntries.delete(offerId);
      if (selectedOfferId === offerId) selectedOfferId = null;
      renderOfferEditor();
      void deleteAdminCouponItem({ user, couponId: offerId });
      setPanelStatus(offerStatus, "Offer deleted.");
    } catch (error) {
      setPanelStatus(offerStatus, offerErrorMessage(error), "error");
    }
  }

  async function toggleCoupon(couponId) {
    const entry = couponEntries.get(couponId);
    if (!entry?.saved) return;
    const payload = cleanPayload(entry.saved);
    try {
      const next = {
        ...payload,
        enabled: !entry.saved.enabled,
        updatedAt: serverTimestamp(),
        updatedBy: user.uid,
      };
      await setDoc(doc(db, `couponDefinitions/${couponId}`), next);
      const now = new Date();
      entry.saved = { ...payload, enabled: next.enabled, updatedAt: now, updatedBy: user.uid };
      entry.content = entry.saved;
      entry.baselineForm = couponBaselineForm(entry.saved);
      if (!entry.dirty) entry.formValues = entry.baselineForm;
      renderCouponEditor();
      const syncedCoupon = serializeCouponDefinitionForWorker(couponId, entry.saved);
      if (syncedCoupon) {
        void syncAdminCouponItem({ user, coupon: syncedCoupon });
      }
      setPanelStatus(couponStatus, next.enabled ? "Coupon activated." : "Coupon deactivated.");
    } catch (error) {
      setPanelStatus(couponStatus, couponErrorMessage(error), "error");
    }
  }

  async function deleteCoupon(couponId) {
    if (!confirmDelete("coupon")) return;
    try {
      await deleteDoc(doc(db, `couponDefinitions/${couponId}`));
      couponEntries.delete(couponId);
      if (selectedCouponId === couponId) selectedCouponId = null;
      renderCouponEditor();
      void deleteAdminCouponItem({ user, couponId });
      setPanelStatus(couponStatus, "Coupon deleted.");
    } catch (error) {
      setPanelStatus(couponStatus, couponErrorMessage(error), "error");
    }
  }

  if (isManager) {
    offerAdd.addEventListener("click", () => {
      selectedOfferId = makeRecordId("offer");
      offerEntries.set(selectedOfferId, {
        id: selectedOfferId,
        content: {
          label: "",
          description: "",
          code: "",
          discountValue: undefined,
          startsAt: null,
          expiresAt: null,
          eligiblePlanIds: [],
          enabled: true,
          displayOrder: 0,
        },
        baseline: null,
        source: "new",
        dirty: false,
        draft: null,
        published: null,
      });
      renderOfferEditor();
      root.querySelector("#offer-label").focus();
    });

    offerSave.addEventListener("click", async () => {
      const offerId = selectedOfferId;
      const entry = offerEntries.get(offerId);
      let content;
      try {
        if (!entry || !offerId) throw new Error("Select or add an offer first.");
        content = preserveOfferTimestampPrecision(root, readOfferForm(root), entry.baseline);
      } catch (error) {
        setPanelStatus(offerStatus, error.message, "error");
        return;
      }
      offerSave.disabled = true;
      offerPublish.disabled = true;
      try {
        const version = Math.max((entry.draft?.version || 0) + 1, (entry.published?.version || 0) + 1);
        await setDoc(doc(db, `offerDrafts/${offerId}`), {
          ...content,
          version,
          updatedAt: serverTimestamp(),
          updatedBy: user.uid,
        });
        const now = new Date();
        entry.draft = { ...content, version, updatedAt: now, updatedBy: user.uid };
        entry.content = content;
        entry.baseline = content;
        entry.source = "draft";
        entry.dirty = false;
        renderOfferEditor();
        setPanelStatus(offerStatus, "Offer draft saved successfully.");
      } catch (error) {
        setPanelStatus(offerStatus, offerErrorMessage(error), "error");
      } finally {
        offerSave.disabled = false;
        offerPublish.disabled = false;
        renderOfferEditor();
      }
    });

    offerPublish.addEventListener("click", async () => {
      const offerId = selectedOfferId;
      const entry = offerEntries.get(offerId);
      let content;
      try {
        if (!entry || !offerId) throw new Error("Select or add an offer first.");
        content = preserveOfferTimestampPrecision(root, readOfferForm(root), entry.baseline);
      } catch (error) {
        setPanelStatus(offerStatus, error.message, "error");
        return;
      }
      offerSave.disabled = true;
      offerPublish.disabled = true;
      try {
        const version = Math.max((entry.published?.version || 0) + 1, entry.draft?.version || 1);
        const draft = {
          ...content,
          version,
          updatedAt: serverTimestamp(),
          updatedBy: user.uid,
        };
        const published = {
          ...content,
          version,
          publishedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          updatedBy: user.uid,
        };
        const batch = writeBatch(db);
        batch.set(doc(db, `offerDrafts/${offerId}`), draft);
        batch.set(doc(db, `publishedOffers/${offerId}`), published);
        await batch.commit();
        const now = new Date();
        entry.draft = { ...content, version, updatedAt: now, updatedBy: user.uid };
        entry.published = { ...content, version, publishedAt: now, updatedAt: now, updatedBy: user.uid };
        entry.content = content;
        entry.baseline = content;
        entry.source = "published";
        entry.dirty = false;
        renderOfferEditor();
        const syncedOffer = serializeOfferForWorker(offerId, entry.published);
        if (syncedOffer) {
          void syncAdminCouponItem({ user, coupon: syncedOffer });
        } else {
          void deleteAdminCouponItem({ user, couponId: offerId });
        }
        setPanelStatus(offerStatus, "Offer published successfully.");
      } catch (error) {
        setPanelStatus(offerStatus, offerErrorMessage(error), "error");
      } finally {
        offerSave.disabled = false;
        offerPublish.disabled = false;
        renderOfferEditor();
      }
    });

    couponAdd.addEventListener("click", () => {
      selectedCouponId = makeRecordId("coupon");
      couponEntries.set(selectedCouponId, {
        id: selectedCouponId,
        content: { name: "", code: "", discountType: "percentage", discountValue: "", enabled: true },
        baselineForm: null,
        formValues: null,
        saved: null,
        dirty: false,
      });
      renderCouponEditor();
      root.querySelector("#coupon-name").focus();
    });

    couponSave.addEventListener("click", async () => {
      const couponId = selectedCouponId;
      const entry = couponEntries.get(couponId);
      let content;
      try {
        if (!entry || !couponId) throw new Error("Select or add a coupon first.");
        content = preserveCouponTimestampPrecision(root, readCouponForm(root), entry.saved);
        const duplicate = [...couponEntries.values()].find((candidate) =>
          candidate.id !== couponId
          && (candidate.content || candidate.saved)?.code === content.code);
        if (duplicate) throw new Error("That coupon code is already present in another saved record.");
      } catch (error) {
        setPanelStatus(couponStatus, error.message, "error");
        return;
      }
      couponSave.disabled = true;
      try {
        await setDoc(doc(db, `couponDefinitions/${couponId}`), {
          ...content,
          updatedAt: serverTimestamp(),
          updatedBy: user.uid,
        });
        const now = new Date();
        const saved = { ...content, updatedAt: now, updatedBy: user.uid };
        entry.saved = saved;
        entry.content = saved;
        entry.baselineForm = couponFormValues(root);
        entry.formValues = entry.baselineForm;
        entry.dirty = false;
        renderCouponEditor();
        const syncedCoupon = serializeCouponDefinitionForWorker(couponId, saved);
        if (syncedCoupon) {
          void syncAdminCouponItem({ user, coupon: syncedCoupon });
        }
        setPanelStatus(couponStatus, "Coupon saved successfully.");
      } catch (error) {
        setPanelStatus(couponStatus, couponErrorMessage(error), "error");
      } finally {
        couponSave.disabled = false;
        renderCouponEditor();
      }
    });
  }

  renderOfferEditor();
  renderCouponEditor();
  updateCouponUnitHint();
  void loadOffers();
  if (isManager) void loadCoupons();
  setStatus(isManager
    ? "Manage coupons and the offers shown on the public website. Published offer content is display-only."
    : "Support accounts can view published offers only.");
}
