import {
  CUSTOMER_CHECKOUT_AUTH_READY_EVENT,
  CUSTOMER_CHECKOUT_AUTH_REQUEST_EVENT,
  isCustomerSessionVerified,
} from "./customer-auth.js";
import { loadRazorpayCheckout, previewCustomerCoupon } from "./customer-payments.js";

const initializedPlanGrids = new WeakSet();

export let subscriptionPlans = [];
let paidSubscriptionPlans = [];
let freeTrialSettings = null;
let activeSubscriptionPlanIds = new Set();
let checkoutUiBusy = false;
let setCheckoutUiBusy = () => {};

function applyPlanButtonState(button, planId) {
  const isActive = activeSubscriptionPlanIds.has(planId);
  button.textContent = isActive ? "LET'S PLAY" : "UNLOCK JUDO";
  button.classList.toggle("is-active-plan", isActive);
  if (isActive) {
    button.dataset.playSubscription = planId;
    button.removeAttribute("aria-haspopup");
    button.removeAttribute("aria-controls");
  } else {
    delete button.dataset.playSubscription;
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-controls", "subscription-checkout");
  }
}

const activePlanCacheKey = "judo.active-plan-ui.v1";

export function readCachedActivePlanIds(uid, storage = globalThis.sessionStorage) {
  if (typeof uid !== "string" || !uid || !storage) {
    return null;
  }
  try {
    const raw = storage.getItem(activePlanCacheKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.uid !== uid || !Array.isArray(parsed.planIds)) {
      return null;
    }
    return parsed.planIds.filter((id) => typeof id === "string" && id.length > 0);
  } catch {
    return null;
  }
}

export function writeCachedActivePlanIds(uid, planIds, storage = globalThis.sessionStorage) {
  if (!storage) return;
  try {
    if (typeof uid !== "string" || !uid) {
      storage.removeItem(activePlanCacheKey);
      return;
    }
    storage.setItem(activePlanCacheKey, JSON.stringify({
      uid,
      planIds: Array.isArray(planIds) ? [...new Set(planIds)] : [],
    }));
  } catch {
    // Ignore storage quota or privacy-mode errors; live Worker checks remain authoritative.
  }
}

function updatePublicFinalCta() {
  const hasActiveSubscription = activeSubscriptionPlanIds.size > 0;
  const targets = [
    ...document.querySelectorAll("[data-public-final-cta], .nav-cta"),
  ];
  for (const button of targets) {
    const arrow = button.querySelector('span[aria-hidden="true"]');
    button.href = hasActiveSubscription ? "#online-room" : "#shop";
    button.classList.toggle("is-active-plan", hasActiveSubscription);
    button.setAttribute("aria-label", hasActiveSubscription ? "Play JUDO online" : "Find your JUDO");
    button.replaceChildren(document.createTextNode(`${hasActiveSubscription ? "PLAY NOW" : "Find your JUDO"} `));
    if (arrow) {
      button.append(arrow);
    }
  }
}

const includedFeatures = [
  "Unlimited game sessions during the subscription.",
  "Access to available Truth and Dare cards.",
  "Create and play rooms with friends.",
  "Access to the online JUDO game.",
];

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character]);
}

function penaltyCardAccessFeature(plan) {
  if (plan.penaltyCardsEnabled !== false) {
    return "Penalty Cards included.";
  }
  return plan.penaltyCardsRestriction === "temporary"
    ? "Penalty Cards are temporarily unavailable."
    : "Penalty Cards require a plan upgrade.";
}

export function subscriptionPricingMarkup() {
  const cards = subscriptionPlans.map((plan) => `
    <article class="subscription-card${plan.id === "quarterly" ? " subscription-card-featured" : ""}">
      <div class="subscription-card-top">
        ${plan.badge
          ? `<p class="subscription-badge">${escapeHtml(plan.badge)}</p>`
          : '<p class="subscription-badge subscription-badge-empty" aria-hidden="true">&nbsp;</p>'}
        <p class="subscription-plan-name">${escapeHtml(plan.name)}</p>
        <p class="subscription-price"><span aria-hidden="true">₹</span>${formatRupeePrice(plan.priceMinorUnits)}</p>
        <p class="subscription-period">${escapeHtml(plan.billingPeriod)}</p>
        <p class="subscription-description">${escapeHtml(plan.description)}</p>
        <button
          class="buy-now-button subscription-cta${activeSubscriptionPlanIds.has(plan.id) ? " is-active-plan" : ""}"
          type="button"
          ${plan.id === "free-trial"
            ? `data-start-free-trial${freeTrialSettings?.enabled ? "" : " disabled aria-disabled=\"true\""}`
            : `data-select-subscription="${plan.id}" ${activeSubscriptionPlanIds.has(plan.id)
              ? `data-play-subscription="${plan.id}"`
              : 'aria-haspopup="dialog" aria-controls="subscription-checkout"'}`}
        >${plan.id === "free-trial"
            ? freeTrialSettings?.enabled ? "START FREE TRIAL" : "CURRENTLY UNAVAILABLE"
            : activeSubscriptionPlanIds.has(plan.id) ? "LET'S PLAY" : "UNLOCK JUDO"}</button>
      </div>
      <ul class="subscription-features">
        ${(plan.features ?? includedFeatures)
          .filter((feature) => !/^up to \d+ players per game\.?$/i.test(feature.trim()))
          .map((feature) => `<li>${escapeHtml(feature)}</li>`).join("")}
        <li>Up to ${escapeHtml(plan.maxPlayers ?? 8)} players per game.</li>
        <li>${escapeHtml(penaltyCardAccessFeature(plan))}</li>
      </ul>
    </article>
  `).join("");

  return `
    <div class="subscription-grid" id="online-game">${cards || '<p class="subscription-plans-status" data-subscription-plans-status role="status">Loading plans…</p>'}</div>
    <p class="subscription-terms">Each plan is for its stated duration. Auto-renewal is not enabled.</p>
    <p class="subscription-existing-access" data-free-trial-message role="status" aria-live="polite" hidden></p>
    <p class="subscription-existing-access">
      A verified account and an active subscription or enabled free trial are required to play online.
    </p>
    <div class="subscription-existing-access" data-public-offers hidden></div>
    <dialog class="online-access subscription-checkout" id="subscription-checkout" aria-labelledby="subscription-checkout-title">
      <button class="online-access-close" type="button" data-close-subscription-checkout aria-label="Close checkout details">
        <span aria-hidden="true">×</span>
      </button>
      <div class="online-access-panel">
        <div class="online-access-view">
          <p class="eyebrow"><span class="eyebrow-dot"></span> JUDO ONLINE / PLAN DETAILS</p>
          <h2 id="subscription-checkout-title">Your plan.<br /><em>Your people.</em></h2>
          <div class="subscription-selection" data-subscription-selection aria-live="polite">
            <p data-selected-plan></p>
            <p class="subscription-selection-price" data-selected-price></p>
            <p class="subscription-selection-discount" data-selected-discount hidden></p>
            <p class="subscription-selection-duration" data-selected-duration></p>
          </div>
          <div class="subscription-coupon-box" data-subscription-coupon-box>
            <label for="subscription-coupon-input">COUPON CODE (OPTIONAL)</label>
            <div class="subscription-coupon-row">
              <input
                id="subscription-coupon-input"
                type="text"
                maxlength="50"
                autocomplete="off"
                placeholder="Enter coupon code"
                data-coupon-input
              >
              <button class="subscription-coupon-apply" type="button" data-coupon-apply>APPLY</button>
              <button class="subscription-coupon-remove" type="button" data-coupon-remove hidden>REMOVE</button>
            </div>
            <p class="subscription-coupon-message" data-coupon-message role="status" aria-live="polite" hidden></p>
          </div>
          <button
            class="buy-now-button online-access-submit"
            type="button"
            data-continue-to-checkout
            disabled
          >Continue to checkout</button>
          <p class="subscription-placeholder" data-subscription-checkout-status role="status" aria-live="polite">
            Test Mode only. JUDO verifies payment status with the Worker before activating subscription access.
          </p>
          <p class="subscription-renewal-note">The selected plan's access expires after its stated duration. No automatic renewal is enabled.</p>
        </div>
      </div>
    </dialog>
    <p
      class="subscription-existing-access subscription-checkout-status"
      data-future-paid-checkout-placeholder
      role="status"
      aria-live="polite"
      hidden
    ></p>
  `;
}

export function setSubscriptionCheckoutBusy(busy) {
  setCheckoutUiBusy(Boolean(busy));
}

export function setPaidCheckoutStatus(message, { isError = false } = {}) {
  const status = document.querySelector("[data-future-paid-checkout-placeholder]");
  const dialogStatus = document.querySelector("[data-subscription-checkout-status]");
  for (const element of [status, dialogStatus]) {
    if (!element) {
      continue;
    }
    element.textContent = message;
    element.dataset.state = isError ? "error" : "info";
    if (element === status) {
      element.hidden = !message;
    }
  }
}

function formatRupeePrice(priceMinorUnits) {
  if (!Number.isSafeInteger(priceMinorUnits) || priceMinorUnits < 0) {
    return "0";
  }

  const rupees = Math.floor(priceMinorUnits / 100);
  const paise = priceMinorUnits % 100;
  const formattedRupees = new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: 0,
  }).format(rupees);
  return paise === 0
    ? formattedRupees
    : `${formattedRupees}.${String(paise).padStart(2, "0")}`;
}

function createPlanCard(plan) {
  const isFreeTrial = plan.id === "free-trial";
  const card = document.createElement("article");
  card.className = `subscription-card${plan.id === "quarterly" ? " subscription-card-featured" : ""}${isFreeTrial ? " subscription-card-free-trial" : ""}`;
  const top = document.createElement("div");
  top.className = "subscription-card-top";

  const badge = document.createElement("p");
  badge.className = `subscription-badge${plan.badge ? "" : " subscription-badge-empty"}`;
  badge.textContent = plan.badge || "\u00a0";
  if (!plan.badge) {
    badge.setAttribute("aria-hidden", "true");
  }
  top.append(badge);

  const name = document.createElement("p");
  name.className = "subscription-plan-name";
  name.textContent = plan.name;
  top.append(name);

  const price = document.createElement("p");
  price.className = "subscription-price";
  const currency = document.createElement("span");
  currency.setAttribute("aria-hidden", "true");
  currency.textContent = "₹";
  if (isFreeTrial) {
    price.textContent = "FREE";
  } else {
    price.append(currency, document.createTextNode(formatRupeePrice(plan.priceMinorUnits)));
  }
  top.append(price);

  const period = document.createElement("p");
  period.className = "subscription-period";
  period.textContent = plan.billingPeriod;
  top.append(period);

  const description = document.createElement("p");
  description.className = "subscription-description";
  description.textContent = plan.description;
  top.append(description);

  const button = document.createElement("button");
  button.className = "buy-now-button subscription-cta";
  button.type = "button";
  if (isFreeTrial) {
    button.dataset.startFreeTrial = "";
    button.disabled = freeTrialSettings?.enabled !== true;
    button.setAttribute("aria-disabled", String(button.disabled));
    button.textContent = button.disabled ? "CURRENTLY UNAVAILABLE" : "START FREE TRIAL";
  } else {
    button.dataset.selectSubscription = plan.id;
    applyPlanButtonState(button, plan.id);
  }
  top.append(button);
  card.append(top);

  const features = document.createElement("ul");
  features.className = "subscription-features";
  plan.features.forEach((feature) => {
    const item = document.createElement("li");
    item.textContent = feature;
    features.append(item);
  });
  const capacity = document.createElement("li");
  capacity.textContent = `Up to ${plan.maxPlayers ?? 8} players per game.`;
  const penaltyCardAccess = document.createElement("li");
  penaltyCardAccess.textContent = penaltyCardAccessFeature(plan);
  features.append(capacity, penaltyCardAccess);
  card.append(features);

  return card;
}

export function setActiveSubscriptionPlanIds(planIds) {
  activeSubscriptionPlanIds = new Set(Array.isArray(planIds) ? planIds : []);
  updatePublicFinalCta();
  const grid = document.querySelector("#online-game");
  if (!grid) {
    return;
  }
  grid.querySelectorAll("[data-select-subscription]").forEach((button) => {
    applyPlanButtonState(button, button.dataset.selectSubscription);
  });
}

function renderSubscriptionPlans() {
  const trialPlan = [{
      id: "free-trial",
      name: freeTrialSettings?.name ?? "Free Trial",
      priceMinorUnits: 0,
      currency: "INR",
      durationMonths: 0,
      maxPlayers: freeTrialSettings?.maxPlayers ?? 8,
      penaltyCardsEnabled: freeTrialSettings?.penaltyCardsEnabled,
      penaltyCardsRestriction: freeTrialSettings?.penaltyCardsRestriction,
      billingPeriod: freeTrialSettings?.enabled
        ? `Unlimited games · up to ${freeTrialSettings.cardLimit} cards each`
        : "Trial access is not available yet",
      description: freeTrialSettings?.description
        ?? "Free trial access is temporarily unavailable.",
      badge: "FREE TRIAL",
      features: freeTrialSettings?.enabled
        ? freeTrialSettings.features.map((feature) => (
          feature
            .replaceAll("{cardLimit}", String(freeTrialSettings.cardLimit))
            .replaceAll("{maxPlayers}", String(freeTrialSettings.maxPlayers))
        ))
        : ["The trial-card selection has not been published yet."],
    }];
  subscriptionPlans = [...trialPlan, ...paidSubscriptionPlans];
  const grid = document.querySelector("#online-game");
  if (!grid) {
    return;
  }
  if (subscriptionPlans.length === 0) {
    const status = document.createElement("p");
    status.className = "subscription-plans-status";
    status.dataset.subscriptionPlansStatus = "";
    status.setAttribute("role", "status");
    status.textContent = "Subscription plans are temporarily unavailable.";
    grid.replaceChildren(status);
    return;
  }
  grid.replaceChildren(...subscriptionPlans.map(createPlanCard));
}

export function setFreeTrialSettings(settings) {
  if (settings !== null
    && (!settings || typeof settings.enabled !== "boolean"
      || !Number.isSafeInteger(settings.cardLimit)
      || settings.cardLimit < 1
      || settings.cardLimit > 1_000
      || typeof settings.penaltyCardsEnabled !== "boolean"
      || (settings.penaltyCardsRestriction !== "upgrade"
        && settings.penaltyCardsRestriction !== "temporary")
      || !Number.isSafeInteger(settings.maxPlayers)
      || settings.maxPlayers < 2
      || settings.maxPlayers > 20
      || typeof settings.name !== "string"
      || settings.name.trim().length < 1
      || settings.name.length > 60
      || typeof settings.description !== "string"
      || settings.description.length > 280
      || !Array.isArray(settings.features)
      || settings.features.length < 1
      || settings.features.length > 20
      || settings.features.some((feature) => (
        typeof feature !== "string"
        || feature.trim().length < 1
        || feature.length > 160
      ))
      || new Set(settings.features.map((feature) => feature.trim().toLocaleLowerCase("en"))).size
        !== settings.features.length)) {
    throw new TypeError("JUDO free trial settings are invalid.");
  }
  freeTrialSettings = settings;
  setFreeTrialStatus(settings
    ? settings.enabled ? "" : "The free trial is currently unavailable."
    : "Free trial availability could not be verified. Please try again later.");
  renderSubscriptionPlans();
}

export function setFreeTrialStatus(messageText) {
  const message = document.querySelector("[data-free-trial-message]");
  if (!message) return;
  message.textContent = messageText;
  message.hidden = !messageText;
}

export function setSubscriptionPlans(plans) {
  if (!Array.isArray(plans)) {
    throw new TypeError("JUDO subscription plans must be an array.");
  }
  paidSubscriptionPlans = plans.map((plan) => ({
    ...plan,
    features: Array.isArray(plan.features) ? [...plan.features] : [...includedFeatures],
  }));
  renderSubscriptionPlans();
}

export function renderPublicOffers(offers, plans) {
  const container = document.querySelector("[data-public-offers]");
  if (!container) {
    return;
  }

  const planNames = new Map(plans.map((plan) => [plan.id, plan.name]));
  const offerElements = offers.map((offer) => {
    const item = document.createElement("p");
    const label = document.createElement("strong");
    label.textContent = offer.label;
    item.append(label);
    if (offer.description) {
      item.append(document.createTextNode(` — ${offer.description}`));
    }
    const eligiblePlans = offer.eligiblePlanIds
      .map((id) => planNames.get(id))
      .filter(Boolean);
    if (eligiblePlans.length > 0) {
      item.append(document.createTextNode(` (For ${eligiblePlans.join(", ")})`));
    }
    return item;
  });
  container.replaceChildren(...offerElements);
  container.hidden = offers.length === 0;
}

export function initSubscriptionCheckout({
  onPlayActivePlan = () => {},
  onStartFreeTrial = () => {},
} = {}) {
  const dialog = document.querySelector("#subscription-checkout");
  const planGrid = document.querySelector("#online-game");
  const planLabel = dialog?.querySelector("[data-selected-plan]");
  const priceLabel = dialog?.querySelector("[data-selected-price]");
  const discountLabel = dialog?.querySelector("[data-selected-discount]");
  const durationLabel = dialog?.querySelector("[data-selected-duration]");
  const couponInput = dialog?.querySelector("[data-coupon-input]");
  const couponApplyButton = dialog?.querySelector("[data-coupon-apply]");
  const couponRemoveButton = dialog?.querySelector("[data-coupon-remove]");
  const couponMessage = dialog?.querySelector("[data-coupon-message]");
  const continueButton = dialog?.querySelector("[data-continue-to-checkout]");
  const closeButtons = dialog ? [...dialog.querySelectorAll("[data-close-subscription-checkout]")] : [];
  const customerAuthDialog = document.querySelector("#customer-auth-dialog");

  if (!dialog || !planGrid || !planLabel || !priceLabel || !discountLabel || !durationLabel
    || !couponInput || !couponApplyButton || !couponRemoveButton || !couponMessage
    || !continueButton || !customerAuthDialog || closeButtons.length === 0) {
    throw new Error("JUDO subscription checkout could not be initialized.");
  }
  if (initializedPlanGrids.has(planGrid)) {
    return;
  }
  initializedPlanGrids.add(planGrid);
  document.querySelector("[data-public-hero-cta]")?.addEventListener("click", (event) => {
    event.preventDefault();
    onStartFreeTrial();
  });

  let selectedPlan = null;
  let appliedCoupon = null;
  let couponCheckPending = false;
  let checkoutRequestPending = false;

  const setCouponStatus = (text = "", state = "") => {
    couponMessage.textContent = text;
    couponMessage.hidden = !text;
    if (state) {
      couponMessage.dataset.state = state;
    } else {
      delete couponMessage.dataset.state;
    }
  };

  const renderPlanSummary = () => {
    if (!selectedPlan) {
      return;
    }
    planLabel.textContent = selectedPlan.name;
    if (appliedCoupon) {
      priceLabel.textContent = `Plan price: ₹${formatRupeePrice(appliedCoupon.finalAmount)} INR`;
      discountLabel.textContent = `Original: ₹${formatRupeePrice(appliedCoupon.originalAmount)} INR · Saved ₹${formatRupeePrice(appliedCoupon.discountAmount)} INR (${appliedCoupon.code})`;
      discountLabel.hidden = false;
    } else {
      priceLabel.textContent = `Plan price: ₹${formatRupeePrice(selectedPlan.priceMinorUnits)} INR`;
      discountLabel.textContent = "";
      discountLabel.hidden = true;
    }
    durationLabel.textContent = `${selectedPlan.billingPeriod} · ${selectedPlan.durationMonths} month${selectedPlan.durationMonths === 1 ? "" : "s"}`;
  };

  const resetCouponState = () => {
    appliedCoupon = null;
    couponCheckPending = false;
    couponInput.value = "";
    couponInput.readOnly = false;
    couponApplyButton.hidden = false;
    couponApplyButton.textContent = "APPLY";
    couponApplyButton.disabled = false;
    couponRemoveButton.hidden = true;
    setCouponStatus("");
    renderPlanSummary();
  };

  const updateBusyState = (busy) => {
    checkoutUiBusy = busy;
    planGrid.querySelectorAll("[data-select-subscription]").forEach((button) => {
      button.disabled = busy;
    });
    planGrid.querySelectorAll("[data-start-free-trial]").forEach((button) => {
      button.disabled = busy || freeTrialSettings?.enabled !== true;
      button.setAttribute("aria-disabled", String(button.disabled));
    });
    couponApplyButton.disabled = busy || couponCheckPending || checkoutRequestPending || !selectedPlan;
    couponRemoveButton.disabled = busy || couponCheckPending || checkoutRequestPending;
    continueButton.disabled = busy || couponCheckPending || checkoutRequestPending || !selectedPlan;
  };
  setCheckoutUiBusy = updateBusyState;

  const handleApplyCoupon = async () => {
    if (!selectedPlan || couponCheckPending || checkoutUiBusy) {
      return;
    }
    const rawCode = couponInput.value.trim();
    if (!rawCode) {
      setCouponStatus("Enter a coupon code first.", "error");
      couponInput.focus();
      return;
    }

    couponCheckPending = true;
    couponApplyButton.textContent = "APPLYING...";
    setCouponStatus("");
    updateBusyState(checkoutUiBusy);

    try {
      let token = "";
      try {
        const [{ getIdToken }, { getCustomerAuth }] = await Promise.all([
          import("firebase/auth"),
          import("./firebase.js"),
        ]);
        const currentUser = getCustomerAuth().currentUser;
        if (isCustomerSessionVerified(currentUser)) {
          token = await getIdToken(currentUser);
        }
      } catch {
        token = "";
      }

      const preview = await previewCustomerCoupon({
        planId: selectedPlan.id,
        couponCode: rawCode,
        token,
      });
      appliedCoupon = preview;
      couponInput.value = preview.code;
      couponInput.readOnly = true;
      couponApplyButton.hidden = true;
      couponRemoveButton.hidden = false;
      setCouponStatus(
        preview.freeAccess
          ? `Free access applied — ${selectedPlan.name} is free.`
          : `Coupon ${preview.code} applied — you save ₹${formatRupeePrice(preview.discountAmount)}!`,
        "success",
      );
      renderPlanSummary();
    } catch (error) {
      appliedCoupon = null;
      couponInput.readOnly = false;
      couponApplyButton.hidden = false;
      couponRemoveButton.hidden = true;
      setCouponStatus(
        error instanceof Error && error.message
          ? error.message
          : "This coupon code could not be applied.",
        "error",
      );
      renderPlanSummary();
    } finally {
      couponCheckPending = false;
      couponApplyButton.textContent = "APPLY";
      updateBusyState(checkoutUiBusy);
    }
  };

  couponApplyButton.addEventListener("click", () => {
    void handleApplyCoupon();
  });
  couponInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      if (appliedCoupon) {
        return;
      }
      void handleApplyCoupon();
    }
  });
  couponRemoveButton.addEventListener("click", () => {
    resetCouponState();
    couponInput.focus();
  });

  planGrid.addEventListener("click", (event) => {
    if (checkoutUiBusy) {
      return;
    }
    const trialButton = event.target instanceof Element
      ? event.target.closest("[data-start-free-trial]")
      : null;
    if (trialButton && planGrid.contains(trialButton)) {
      if (freeTrialSettings?.enabled !== true) {
        setFreeTrialStatus("Free trial access is temporarily unavailable.");
        return;
      }
      onStartFreeTrial();
      return;
    }
    const button = event.target instanceof Element ? event.target.closest("[data-select-subscription]") : null;
    if (!button || !planGrid.contains(button)) {
      return;
    }
    selectedPlan = subscriptionPlans.find((plan) => plan.id === button.dataset.selectSubscription);
    if (!selectedPlan) {
      throw new Error(`Unknown JUDO subscription plan: ${button.dataset.selectSubscription}`);
    }
    if (activeSubscriptionPlanIds.has(selectedPlan.id)) {
      onPlayActivePlan(selectedPlan.id);
      return;
    }

    checkoutRequestPending = false;
    resetCouponState();
    continueButton.disabled = false;
    dialog.dataset.planId = selectedPlan.id;
    renderPlanSummary();
    void loadRazorpayCheckout().catch(() => {});
    dialog.showModal();
  });

  continueButton.addEventListener("click", () => {
    if (!selectedPlan || couponCheckPending || checkoutRequestPending || checkoutUiBusy) {
      return;
    }

    checkoutRequestPending = true;
    updateBusyState(false);
    dialog.close();
    window.dispatchEvent(new CustomEvent(CUSTOMER_CHECKOUT_AUTH_REQUEST_EVENT, {
      detail: {
        planId: selectedPlan.id,
        ...(appliedCoupon ? { code: appliedCoupon.code } : {}),
      },
    }));
  });

  const resetCheckoutRequest = () => {
    checkoutRequestPending = false;
    updateBusyState(checkoutUiBusy);
  };
  customerAuthDialog.addEventListener("close", resetCheckoutRequest);
  window.addEventListener(CUSTOMER_CHECKOUT_AUTH_READY_EVENT, resetCheckoutRequest);

  closeButtons.forEach((button) => {
    button.addEventListener("click", () => dialog.close());
  });
}
