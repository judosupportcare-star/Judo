import { getIdToken, onAuthStateChanged } from "firebase/auth";
import {
  CUSTOMER_EMAIL_VERIFIED_EVENT,
  getCustomerIdentityEndpoint,
  isCustomerSessionVerified,
} from "./customer-auth.js";
import { getCustomerAuth } from "./firebase.js";
import {
  createPublishedPolicyBody,
  getCustomerPolicyContentSnapshot,
} from "./legal-policies.js";

const customerIdentityPath = "/v1/customer/identity";
const customerPolicyConsentPath = "/v1/customer/policy-consent";
const policyKeys = ["terms", "privacy", "community", "refund"];

export function hasReachedPolicyDocumentEnd({ scrollTop, clientHeight, scrollHeight }) {
  return scrollHeight <= clientHeight + 1 || scrollTop + clientHeight >= scrollHeight - 8;
}

export function resolvePolicyAgreementToggle(checked, hasReadCurrentPolicies) {
  if (checked && !hasReadCurrentPolicies) {
    return {
      checked: false,
      notice: "Please scroll through the policy before checking this box.",
    };
  }
  return { checked, notice: "" };
}

function getConsentEndpoint() {
  const identityEndpoint = getCustomerIdentityEndpoint();
  if (typeof identityEndpoint !== "string" || !identityEndpoint.endsWith(customerIdentityPath)) {
    throw new Error("The JUDO policy consent service is not configured.");
  }
  return `${identityEndpoint.slice(0, -customerIdentityPath.length)}${customerPolicyConsentPath}`;
}

async function digestPolicySnapshot(snapshot) {
  const serialized = JSON.stringify(snapshot);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(serialized));
  return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, "0")).join("");
}

export function customerPolicyConsentMarkup() {
  return `
    <dialog class="customer-policy-consent-dialog" data-customer-policy-consent aria-labelledby="customer-policy-consent-title">
      <section class="customer-policy-consent-panel">
        <p class="product-type">JUDO / ACCOUNT REQUIREMENT</p>
        <h2 id="customer-policy-consent-title">Please review our policies</h2>
        <p class="customer-policy-consent-copy">Read the current JUDO policies in the box below. Scroll to the end before agreeing.</p>
        <section class="customer-policy-consent-documents" data-policy-consent-documents tabindex="0" role="region" aria-label="Current JUDO legal policies"></section>
        <label class="customer-policy-consent-checkbox">
        <input type="checkbox" data-policy-consent-checkbox disabled>
          <span>I have read and agree to all JUDO policies above.</span>
        </label>
        <p class="customer-policy-consent-email">Account email <strong data-policy-consent-email></strong></p>
        <p class="customer-policy-consent-status" data-policy-consent-status role="status" aria-live="polite"></p>
        <div class="customer-policy-consent-actions">
          <button type="button" class="customer-policy-consent-retry" data-policy-consent-retry hidden>Retry</button>
          <button type="button" class="customer-policy-consent-accept" data-policy-consent-accept disabled>Confirm and continue</button>
        </div>
      </section>
    </dialog>
  `;
}

export function initializeCustomerPolicyConsent() {
  const dialog = document.querySelector("[data-customer-policy-consent]");
  const email = dialog?.querySelector("[data-policy-consent-email]");
  const documents = dialog?.querySelector("[data-policy-consent-documents]");
  const checkbox = dialog?.querySelector("[data-policy-consent-checkbox]");
  const status = dialog?.querySelector("[data-policy-consent-status]");
  const acceptButton = dialog?.querySelector("[data-policy-consent-accept]");
  const retryButton = dialog?.querySelector("[data-policy-consent-retry]");
  if (!dialog || !email || !documents || !checkbox || !status || !acceptButton || !retryButton) {
    throw new Error("The JUDO policy consent prompt could not be initialized.");
  }

  const auth = getCustomerAuth();
  let currentUid = null;
  let currentDigest = null;
  let currentVersions = null;
  let accepted = false;
  let checkSequence = 0;
  let checking = false;
  let policyContentReady = false;
  let hasReadCurrentPolicies = false;

  function updateConsentControls() {
    checkbox.disabled = !currentDigest || checking;
    acceptButton.disabled = checkbox.disabled || !checkbox.checked || !hasReadCurrentPolicies;
  }

  function updatePolicyReadState() {
    if (hasReachedPolicyDocumentEnd(documents)) {
      hasReadCurrentPolicies = true;
      if (status.dataset.state === "notice") {
        status.dataset.state = "";
        status.textContent = "";
      }
      updateConsentControls();
    }
  }

  function showPrompt(user) {
    email.textContent = user.email || "Email unavailable";
    if (!dialog.open) {
      dialog.showModal();
    }
  }

  function renderPolicyDocuments(snapshot) {
    const fragment = document.createDocumentFragment();
    for (const key of policyKeys) {
      const policy = snapshot[key];
      if (!policy || typeof policy.title !== "string" || typeof policy.body !== "string") {
        throw new Error("A current JUDO legal policy could not be displayed.");
      }

      const section = document.createElement("section");
      section.className = "customer-policy-consent-policy";
      const heading = document.createElement("h3");
      heading.textContent = policy.title;
      section.append(heading);
      if (policy.introduction) {
        const introduction = document.createElement("p");
        introduction.className = "customer-policy-consent-introduction";
        introduction.textContent = policy.introduction;
        section.append(introduction);
      }
      section.append(createPublishedPolicyBody(policy.body, { includeContact: false }));
      fragment.append(section);
    }
    documents.replaceChildren(fragment);
  }

  async function refresh(user = auth.currentUser) {
    const sequence = ++checkSequence;
    accepted = false;
    currentUid = user?.uid ?? null;
    currentDigest = null;
    currentVersions = null;
    hasReadCurrentPolicies = false;
    checkbox.checked = false;
    updateConsentControls();
    retryButton.hidden = true;
    status.dataset.state = "";
    status.textContent = "";

    if (!user || !isCustomerSessionVerified(user)) {
      if (dialog.open) dialog.close();
      return false;
    }
    if (!policyContentReady) {
      return false;
    }

    checking = true;
    updateConsentControls();
    if (dialog.open) {
      email.textContent = user.email || "Email unavailable";
      status.textContent = "Checking the current policy versions…";
    }
    try {
      const snapshot = getCustomerPolicyContentSnapshot();
      renderPolicyDocuments(snapshot);
      const digest = await digestPolicySnapshot(snapshot);
      const versions = Object.fromEntries(policyKeys.map((key) => [key, snapshot[key].version]));
      const token = await getIdToken(user, true);
      const response = await fetch(getConsentEndpoint(), {
        cache: "no-store",
        credentials: "omit",
        headers: { authorization: `Bearer ${token}` },
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result?.error || "Policy consent could not be checked.");
      }
      if (sequence !== checkSequence || auth.currentUser?.uid !== user.uid) {
        return false;
      }

      if (result?.currentPolicyDigest !== digest) {
        throw new Error("The current JUDO policy versions could not be verified. Reload the page and retry. If this keeps happening, contact JUDO Support.");
      }
      currentDigest = digest;
      currentVersions = versions;
      accepted = result?.acceptance?.policyDigest === digest;
      if (accepted) {
        status.textContent = "Your agreement is up to date.";
        status.dataset.state = "success";
        dialog.close();
        return true;
      }
      showPrompt(user);
      status.textContent = "Please review and accept the current policies before continuing.";
      updatePolicyReadState();
      return false;
    } catch (error) {
      if (sequence !== checkSequence) return false;
      console.error("Could not check JUDO policy consent.", error);
      showPrompt(user);
      status.dataset.state = "error";
      status.textContent = error instanceof Error ? error.message : "Policy consent could not be checked.";
      retryButton.hidden = false;
      return false;
    } finally {
      if (sequence === checkSequence) {
        checking = false;
        updateConsentControls();
      }
    }
  }

  async function acceptCurrentPolicies() {
    const user = auth.currentUser;
    if (!user || user.uid !== currentUid || !isCustomerSessionVerified(user)) {
      status.dataset.state = "error";
      status.textContent = "Sign in with a verified email before accepting the policies.";
      return;
    }
    if (!hasReadCurrentPolicies || !checkbox.checked || checkbox.disabled || !currentDigest || !currentVersions || checking) return;

    acceptButton.disabled = true;
    retryButton.hidden = true;
    status.dataset.state = "";
    status.textContent = "Saving your agreement…";
    try {
      const token = await getIdToken(user, true);
      const response = await fetch(getConsentEndpoint(), {
        method: "POST",
        cache: "no-store",
        credentials: "omit",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          policyDigest: currentDigest,
          policyVersions: currentVersions,
        }),
      });
      const result = await response.json();
      if (!response.ok || result?.acceptance?.policyDigest !== currentDigest) {
        throw new Error(result?.error || "Your agreement could not be saved.");
      }
      accepted = true;
      status.dataset.state = "success";
      status.textContent = "Your agreement has been recorded.";
      dialog.close();
      window.dispatchEvent(new CustomEvent("judo:customer-policy-consent-accepted"));
    } catch (error) {
      console.error("Could not save JUDO policy consent.", error);
      status.dataset.state = "error";
      status.textContent = error instanceof Error ? error.message : "Your agreement could not be saved.";
      retryButton.hidden = false;
    } finally {
      updateConsentControls();
    }
  }

  documents.addEventListener("scroll", updatePolicyReadState, { passive: true });
  checkbox.addEventListener("change", () => {
    const state = resolvePolicyAgreementToggle(checkbox.checked, hasReadCurrentPolicies);
    checkbox.checked = state.checked;
    if (state.notice) {
      status.dataset.state = "notice";
      status.textContent = state.notice;
    } else if (status.dataset.state === "notice") {
      status.dataset.state = "";
      status.textContent = "";
    }
    updateConsentControls();
  });
  acceptButton.addEventListener("click", () => void acceptCurrentPolicies());
  retryButton.addEventListener("click", () => void refresh());
  dialog.addEventListener("cancel", (event) => event.preventDefault());
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) event.preventDefault();
  });

  onAuthStateChanged(auth, (user) => {
    void refresh(user);
  });
  window.addEventListener(CUSTOMER_EMAIL_VERIFIED_EVENT, () => {
    void refresh(auth.currentUser);
  });

  return {
    refresh: () => refresh(auth.currentUser),
    requireAcceptance() {
      if (auth.currentUser?.uid === currentUid && accepted) return true;
      if (policyContentReady && isCustomerSessionVerified(auth.currentUser)) {
        if (!checking) {
          showPrompt(auth.currentUser);
          void refresh(auth.currentUser);
        }
      }
      return false;
    },
    isAccepted() {
      return Boolean(auth.currentUser?.uid && auth.currentUser.uid === currentUid && accepted);
    },
    markPolicyContentReady() {
      policyContentReady = true;
      return refresh(auth.currentUser);
    },
  };
}
