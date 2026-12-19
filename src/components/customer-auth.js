import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  GoogleAuthProvider,
  browserLocalPersistence,
  deleteUser,
  getIdToken,
  onAuthStateChanged,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  setPersistence,
  signOut,
  updateProfile,
} from "firebase/auth";
import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import { customerDb } from "./firestore.js";
import { getCustomerAuth } from "./firebase.js";

export const CUSTOMER_CHECKOUT_AUTH_REQUEST_EVENT = "judo:customer-checkout-auth-request";
export const CUSTOMER_CHECKOUT_AUTH_READY_EVENT = "judo:customer-checkout-auth-ready";
export const CUSTOMER_EMAIL_VERIFIED_EVENT = "judo:customer-email-verified";
export const CUSTOMER_ENTRY_AUTH_REQUEST_EVENT = "judo:entry-auth-request";
export const CUSTOMER_ACCOUNT_DELETE_REQUEST_EVENT = "judo:customer-account-delete-request";
export const CUSTOMER_PROFILE_UPDATED_EVENT = "judo:customer-profile-updated";
export const CUSTOMER_ACCOUNT_SIGNOUT_REQUEST_EVENT = "judo:customer-account-signout-request";
export const CUSTOMER_ACCOUNT_SIGNOUT_RESULT_EVENT = "judo:customer-account-signout-result";

const checkoutIntentStorageKey = "judo.customer.checkout-intent.v1";
const entryAuthDismissedKey = "judo.customer.entry-auth-dismissed.v1";
const verificationResendCooldownMs = 30_000;
const customerAuthCleanupKey = Symbol.for("judo.customer-auth.cleanup");
const customerProfileSyncs = new Map();
const localCustomerIdentityEndpoint = "/__local-payment-api/v1/customer/identity";
const trustedCustomerIdentityHostname =
  "damp-morning-0d91judo-payment-api.shaikgraphix.workers.dev";
const trustedCustomerIdentityPath = "/v1/customer/identity";
const trustedCustomerIdentityEndpoint =
  `https://${trustedCustomerIdentityHostname}${trustedCustomerIdentityPath}`;

export function normalizeCustomerDisplayName(value) {
  const name = typeof value === "string" ? value.trim() : "";
  return name.length > 0 && name.length <= 120 ? name : null;
}

export function getCustomerDeletionReauthOptions(user) {
  const providerIds = new Set(
    Array.isArray(user?.providerData)
      ? user.providerData.map((provider) => provider?.providerId).filter(Boolean)
      : [],
  );
  return {
    password: providerIds.has("password") || (providerIds.size === 0 && Boolean(user?.email)),
    google: providerIds.has("google.com"),
  };
}

function ensureCustomerProfile(user, profileName = "") {
  if (!user?.uid || !user.email) {
    console.error("Could not synchronize the JUDO customer profile: the signed-in user has no email address.");
    return Promise.resolve(false);
  }
  const pendingSync = customerProfileSyncs.get(user.uid);
  if (pendingSync) {
    return pendingSync;
  }

  const sync = (async () => {
    const profileRef = doc(customerDb, "users", user.uid);
    const existingProfile = await getDoc(profileRef);
    if (existingProfile.exists()) {
      return true;
    }

    const profile = {
      email: user.email,
      createdAt: serverTimestamp(),
    };
    const name = profileName.trim()
      || (typeof user.displayName === "string" ? user.displayName.trim() : "");
    if (name) {
      profile.name = name.slice(0, 120);
    }
    await setDoc(profileRef, profile);
    return true;
  })().catch((error) => {
    console.error("Could not synchronize the JUDO customer profile.", error);
    customerProfileSyncs.delete(user.uid);
    return false;
  });
  customerProfileSyncs.set(user.uid, sync);
  return sync;
}

export function isCustomerSessionVerified(user) {
  return user?.emailVerified === true;
}

export class CustomerIdentityVerificationError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "CustomerIdentityVerificationError";
    this.code = code;
  }
}

export function getCustomerIdentityEndpoint({
  isDevelopment = import.meta.env?.DEV === true,
  configuredEndpoint = import.meta.env?.VITE_JUDO_CUSTOMER_IDENTITY_URL,
} = {}) {
  if (isDevelopment) {
    return localCustomerIdentityEndpoint;
  }

  if (typeof configuredEndpoint !== "string" || !configuredEndpoint.trim()) {
    throw new CustomerIdentityVerificationError(
      "Paid checkout is unavailable until secure customer verification is configured.",
      "endpoint-not-configured",
    );
  }

  let endpoint;
  try {
    endpoint = new URL(configuredEndpoint);
  } catch {
    throw new CustomerIdentityVerificationError(
      "Paid checkout is unavailable until secure customer verification is configured.",
      "endpoint-not-configured",
    );
  }
  if (endpoint.protocol !== "https:"
    || endpoint.hostname !== trustedCustomerIdentityHostname
    || endpoint.port
    || endpoint.pathname !== trustedCustomerIdentityPath
    || endpoint.username
    || endpoint.password
    || endpoint.search
    || endpoint.hash
    || endpoint.href !== configuredEndpoint
    || configuredEndpoint.includes("?")
    || configuredEndpoint.includes("#")) {
    throw new CustomerIdentityVerificationError(
      "Paid checkout is unavailable until secure customer verification is configured.",
      "endpoint-not-configured",
    );
  }

  return endpoint.toString();
}

function isAllowedCustomerIdentityEndpoint(endpoint) {
  return endpoint === localCustomerIdentityEndpoint
    || endpoint === trustedCustomerIdentityEndpoint;
}

export async function verifyCurrentCustomerWithLocalWorker(
  auth = getCustomerAuth(),
  {
    fetchImpl = fetch,
    getToken = getIdToken,
    endpoint = localCustomerIdentityEndpoint,
  } = {},
) {
  if (!isAllowedCustomerIdentityEndpoint(endpoint)) {
    throw new CustomerIdentityVerificationError(
      "Paid checkout is unavailable until secure customer verification is configured.",
      "endpoint-not-configured",
    );
  }

  const user = auth.currentUser;
  if (!user) {
    throw new CustomerIdentityVerificationError("Please sign in to continue.", "signed-out");
  }
  if (user.emailVerified !== true) {
    throw new CustomerIdentityVerificationError(
      "Please verify your email before continuing.",
      "email-not-verified",
    );
  }

  let token;
  try {
    token = await getToken(user, true);
  } catch {
    throw new CustomerIdentityVerificationError(
      "Your sign-in session could not be refreshed. Please sign in again.",
      "token-refresh-failed",
    );
  }
  if (!token || auth.currentUser?.uid !== user.uid) {
    throw new CustomerIdentityVerificationError(
      "Your sign-in changed during verification. Please try again.",
      "session-changed",
    );
  }

  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: "GET",
      headers: { authorization: `Bearer ${token}` },
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    });
  } catch {
    throw new CustomerIdentityVerificationError(
      "JUDO customer verification is temporarily unavailable. Please try again.",
      "service-unavailable",
    );
  }

  if (response.status === 401) {
    if (user.emailVerified !== true) {
      throw new CustomerIdentityVerificationError(
        "Please verify your email before continuing.",
        "email-not-verified",
      );
    }
    throw new CustomerIdentityVerificationError(
      "Your JUDO sign-in could not be verified. Sign out and sign in again, then retry.",
      "unauthorized",
    );
  }
  if (response.status === 403) {
    let restrictedBody = null;
    try {
      restrictedBody = await response.json();
    } catch {
      restrictedBody = null;
    }
    const statusLabel = restrictedBody?.accountStatus === "suspended"
      ? "suspended"
      : restrictedBody?.accountStatus === "delete_requested"
        ? "pending deletion"
        : "restricted";
    const reasonText = typeof restrictedBody?.accountReason === "string" && restrictedBody.accountReason.trim()
      ? ` (${restrictedBody.accountReason.trim()})`
      : "";
    throw new CustomerIdentityVerificationError(
      `This JUDO account is currently ${statusLabel}${reasonText}. Restore the account or contact JUDO Support before continuing.`,
      "account-restricted",
    );
  }
  if (!response.ok) {
    throw new CustomerIdentityVerificationError(
      "JUDO customer verification is temporarily unavailable. Please try again.",
      "service-unavailable",
    );
  }

  let identity;
  try {
    identity = await response.json();
  } catch {
    throw new CustomerIdentityVerificationError(
      "JUDO returned an invalid customer identity. Please try again.",
      "invalid-response",
    );
  }
  if (!identity || typeof identity !== "object"
    || identity.uid !== user.uid
    || typeof identity.email !== "string"
    || !identity.email.trim()
    || auth.currentUser?.uid !== user.uid) {
    throw new CustomerIdentityVerificationError(
      "JUDO could not confirm the signed-in customer. Please sign in again.",
      "identity-mismatch",
    );
  }

  return { uid: identity.uid, email: identity.email };
}

export function createCustomerCheckoutIntent(value, validPlanIds) {
  if (!value || typeof value.planId !== "string" || !Array.isArray(validPlanIds)
    || !new Set(validPlanIds).has(value.planId)) {
    return null;
  }
  if (value.code !== undefined && typeof value.code !== "string") {
    return null;
  }

  const intent = { planId: value.planId };
  if (value.code) {
    intent.code = value.code;
  }
  return intent;
}

export function storeCustomerCheckoutIntent(value, validPlanIds, storage) {
  const intent = createCustomerCheckoutIntent(value, validPlanIds);
  if (!intent) {
    throw new TypeError("The selected JUDO package is not available.");
  }
  storage.setItem(checkoutIntentStorageKey, JSON.stringify(intent));
  return intent;
}

export function readCustomerCheckoutIntent(validPlanIds, storage) {
  const serialized = storage.getItem(checkoutIntentStorageKey);
  if (serialized === null) {
    return { status: "empty", intent: null };
  }

  let stored;
  try {
    stored = JSON.parse(serialized);
  } catch {
    storage.removeItem(checkoutIntentStorageKey);
    return { status: "invalid", intent: null };
  }

  const allowedKeys = new Set(["planId", "code"]);
  if (!stored || typeof stored !== "object"
    || Object.keys(stored).some((key) => !allowedKeys.has(key))) {
    storage.removeItem(checkoutIntentStorageKey);
    return { status: "invalid", intent: null };
  }

  const intent = createCustomerCheckoutIntent(stored, validPlanIds);
  if (!intent) {
    storage.removeItem(checkoutIntentStorageKey);
    return { status: "invalid", intent: null };
  }
  return { status: "valid", intent };
}

export function clearCustomerCheckoutIntent(storage) {
  storage.removeItem(checkoutIntentStorageKey);
}

export function customerAuthenticationMarkup() {
  return `
    <dialog class="online-access customer-auth-dialog" id="customer-auth-dialog" aria-labelledby="customer-auth-title">
      <section class="online-access-panel customer-auth-panel">
        <button class="online-access-close" type="button" data-customer-auth-cancel aria-label="Close customer sign-in">
          <span aria-hidden="true">×</span>
        </button>
        <div class="customer-auth-layout">
          <div class="customer-auth-product">
            <picture class="customer-auth-cover">
              <source media="(max-width: 640px)" srcset="/images/judo-login-phone.jpg?v=4" />
              <img src="/images/judo-login-laptop.jpg?v=4" alt="JUDO campaign artwork with four friends and the JUDO tagline." />
            </picture>
          </div>
          <div class="customer-auth-content">
          <div class="online-access-view">
          <p class="eyebrow"><span class="eyebrow-dot"></span> JUDO / CUSTOMER ACCOUNT</p>
          <h2 id="customer-auth-title" data-customer-auth-title>Sign in to JUDO</h2>
          <p class="online-access-intro" data-customer-auth-intro></p>
          <p class="customer-auth-verification-email" data-customer-auth-verification-email hidden></p>
          <section class="customer-auth-account-details" data-customer-auth-account-details hidden>
            <p>Signed in as <strong data-customer-auth-email></strong></p>
            <p>Display name: <strong data-customer-auth-account-name></strong></p>
            <button class="online-access-back customer-auth-name-edit" type="button" data-customer-auth-name-edit>
              Change name
            </button>
            <section class="customer-auth-marketing-preferences" data-customer-marketing-preferences hidden>
              <h3>Email preferences</h3>
              <label>
                <input type="checkbox" data-customer-marketing-opt-in>
                Send me optional JUDO news, offers, and announcements.
              </label>
              <p data-customer-marketing-status role="status" aria-live="polite">
                You can unsubscribe at any time. Marketing emails are sent only to verified email addresses.
              </p>
              <button class="online-access-back" type="button" data-customer-marketing-save>
                Save email preference
              </button>
            </section>
          </section>
          <form class="customer-auth-profile-form" data-customer-auth-profile-form hidden>
            <label for="customer-auth-display-name">DISPLAY NAME</label>
            <input
              class="customer-auth-input"
              id="customer-auth-display-name"
              name="displayName"
              type="text"
              autocomplete="name"
              maxlength="120"
              required
            />
            <div class="customer-auth-profile-actions">
              <button class="buy-now-button customer-auth-action" type="submit" data-customer-auth-name-save>
                Save name
              </button>
              <button class="online-access-back" type="button" data-customer-auth-name-cancel>Cancel</button>
            </div>
          </form>
          <section class="customer-auth-plan-card" data-customer-auth-plan-card hidden aria-live="polite"></section>
          <section class="customer-auth-delete-warning" data-customer-auth-delete-warning hidden>
            <h3>Are you absolutely sure?</h3>
            <p>This action cannot be undone. You'll lose access to your JUDO customer account.</p>
            <p>Your orders, subscriptions, payment history, referral records, and records required for legal or financial retention will not be deleted as part of this action.</p>
            <p>Do you want to continue?</p>
            <button class="buy-now-button customer-auth-action customer-auth-delete-confirm" type="button" data-customer-auth-delete-confirm>
              DELETE MY ACCOUNT
            </button>
            <button class="online-access-back" type="button" data-customer-auth-delete-cancel>KEEP MY ACCOUNT</button>
          </section>
          <form class="online-access-form customer-auth-form" data-customer-auth-form>
            <div data-customer-auth-name-field hidden>
              <label for="customer-auth-name">FULL NAME</label>
              <input
                class="customer-auth-input"
                id="customer-auth-name"
                name="name"
                type="text"
                autocomplete="name"
                maxlength="120"
              />
            </div>
            <div data-customer-auth-email-field>
              <label for="customer-auth-email">EMAIL ADDRESS</label>
              <input
                class="customer-auth-input"
                id="customer-auth-email"
                name="email"
                type="email"
                autocomplete="email"
                required
              />
            </div>
            <div data-customer-auth-password-field>
              <label for="customer-auth-password">PASSWORD</label>
              <div class="customer-auth-password-control">
                <input
                  class="customer-auth-input"
                  id="customer-auth-password"
                  name="password"
                  type="password"
                  autocomplete="current-password"
                  required
                />
                <button
                  class="customer-auth-password-toggle"
                  type="button"
                  data-customer-auth-password-toggle="customer-auth-password"
                  data-customer-auth-password-label="password"
                  aria-label="Show password"
                  aria-controls="customer-auth-password"
                  aria-pressed="false"
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" data-password-eye>
                    <path d="M2.5 12s3.4-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.4 6.5-9.5 6.5S2.5 12 2.5 12Z"></path>
                    <circle cx="12" cy="12" r="2.6"></circle>
                  </svg>
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" data-password-eye-off>
                    <path d="m3 3 18 18"></path>
                    <path d="M10.6 10.6a2 2 0 0 0 2.8 2.8"></path>
                    <path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c6.1 0 9.5 7 9.5 7a16 16 0 0 1-3.2 4.1M6.2 6.2C3.9 7.7 2.5 12 2.5 12s3.4 6.5 9.5 6.5a10.5 10.5 0 0 0 4-.8"></path>
                  </svg>
                </button>
              </div>
            </div>
            <div data-customer-auth-confirm-field hidden>
              <label for="customer-auth-confirm-password">CONFIRM PASSWORD</label>
              <div class="customer-auth-password-control">
                <input
                  class="customer-auth-input"
                  id="customer-auth-confirm-password"
                  name="confirmPassword"
                  type="password"
                  autocomplete="new-password"
                />
                <button
                  class="customer-auth-password-toggle"
                  type="button"
                  data-customer-auth-password-toggle="customer-auth-confirm-password"
                  data-customer-auth-password-label="confirm password"
                  aria-label="Show confirm password"
                  aria-controls="customer-auth-confirm-password"
                  aria-pressed="false"
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" data-password-eye>
                    <path d="M2.5 12s3.4-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.4 6.5-9.5 6.5S2.5 12 2.5 12Z"></path>
                    <circle cx="12" cy="12" r="2.6"></circle>
                  </svg>
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" data-password-eye-off>
                    <path d="m3 3 18 18"></path>
                    <path d="M10.6 10.6a2 2 0 0 0 2.8 2.8"></path>
                    <path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c6.1 0 9.5 7 9.5 7a16 16 0 0 1-3.2 4.1M6.2 6.2C3.9 7.7 2.5 12 2.5 12s3.4 6.5 9.5 6.5a10.5 10.5 0 0 0 4-.8"></path>
                  </svg>
                </button>
              </div>
              <div class="customer-auth-marketing-signup" data-customer-marketing-signup hidden>
                <label>
                  <input type="checkbox" name="marketingEmailOptIn" data-customer-marketing-signup-opt-in>
                  Send me optional JUDO news, offers, and announcements. I can unsubscribe at any time.
                </label>
              </div>
            </div>
            <button class="buy-now-button online-access-submit customer-auth-submit" type="submit" data-customer-auth-submit>
              SIGN IN
            </button>
          </form>
          <div class="customer-auth-divider" data-customer-auth-google-divider hidden><span>OR</span></div>
          <button class="customer-auth-google" type="button" data-customer-auth-google hidden>
            <span class="customer-auth-google-mark" aria-hidden="true">G</span>
            Continue with Google
          </button>
          <form class="customer-auth-reauth-form" data-customer-auth-reauth-form hidden>
            <p>For security, enter your current password to confirm account deletion.</p>
            <label for="customer-auth-delete-password">CURRENT PASSWORD</label>
            <input
              class="customer-auth-input"
              id="customer-auth-delete-password"
              name="deletePassword"
              type="password"
              autocomplete="current-password"
              required
            />
            <button class="buy-now-button customer-auth-action customer-auth-delete-confirm" type="submit" data-customer-auth-reauth-submit>
              VERIFY &amp; DELETE ACCOUNT
            </button>
            <button class="online-access-back" type="button" data-customer-auth-reauth-cancel>Cancel</button>
          </form>
          <button class="customer-auth-google" type="button" data-customer-auth-reauth-google hidden>
            <span class="customer-auth-google-mark" aria-hidden="true">G</span>
            Confirm with Google to delete your account
          </button>
          <p class="customer-auth-support" data-customer-auth-reauth-unsupported hidden>
            This sign-in method cannot be confirmed here. Reach out to the JUDO Team for help deleting your account.
          </p>
          <div class="customer-auth-actions">
            <button class="online-access-back" type="button" data-customer-auth-switch></button>
            <button class="online-access-back" type="button" data-customer-auth-reset>Forgot password?</button>
            <button class="buy-now-button customer-auth-action" type="button" data-customer-auth-resend hidden>
              RESEND VERIFICATION EMAIL
            </button>
            <button class="online-access-back" type="button" data-customer-auth-signout hidden>Sign out</button>
            <button class="online-access-back customer-auth-delete-trigger" type="button" data-customer-auth-delete hidden>
              Delete Account
            </button>
          </div>
          <p class="online-access-message customer-auth-message" data-customer-auth-message role="status" aria-live="polite"></p>
          <p class="customer-auth-support">
            Need help? Contact the JUDO Team at
            <a href="mailto:judo.supportcare@gmail.com">judo.supportcare@gmail.com</a>.
          </p>
          <button class="online-access-back customer-auth-footer-action" type="button" data-customer-auth-guest>Continue as a guest</button>
        </div>
          </div>
        </div>
      </section>
    </dialog>
  `;
}

export function getAuthErrorMessage(error, operation) {
  const code = error?.code;
  if (operation === "reauth-google") {
    if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
      return "Google account confirmation was cancelled. Try again to continue.";
    }
    if (code === "auth/popup-blocked") {
      return "Allow pop-ups for JUDO to confirm your Google account.";
    }
    return "Could not confirm your Google account. Please try again.";
  }
  if (code === "auth/popup-closed-by-user") {
    return "Google sign-in was cancelled.";
  }
  if (code === "auth/popup-blocked") {
    return "Allow pop-ups for JUDO to continue with Google.";
  }
  if (code === "auth/account-exists-with-different-credential") {
    return "This email already uses another sign-in method. Sign in with email and password.";
  }
  if (code === "auth/email-already-in-use") {
    return "An account already uses this email. Sign in instead.";
  }
  if (code === "auth/operation-not-allowed" && operation === "google") {
    return "Google sign-in is not enabled in JUDO's Firebase settings yet. Please use email sign-in or contact JUDO Support.";
  }
  if (code === "auth/operation-not-allowed") {
    return "This sign-in option is not enabled right now. Please try another method.";
  }
  if (operation === "reauth" && code === "auth/wrong-password") {
    return "The current password is incorrect. Please try again.";
  }
  if (operation === "reauth" && ["auth/invalid-credential", "auth/invalid-login-credentials"].includes(code)) {
    return "Firebase could not verify this password. Check that it is the current password for this JUDO account.";
  }
  if (code === "auth/invalid-email") {
    return "Enter a valid email address.";
  }
  if (code === "auth/weak-password") {
    return "Choose a password that meets the account requirements.";
  }
  if (code === "auth/invalid-credential" || code === "auth/wrong-password"
    || code === "auth/user-not-found") {
    return "The email or password is incorrect.";
  }
  if (code === "auth/too-many-requests") {
    return "Too many attempts. Please wait a while and try again.";
  }
  if (operation === "verification" && code === "auth/quota-exceeded") {
    return "Firebase has reached its verification email limit. Please try again later.";
  }
  if (operation === "verification"
    && ["auth/invalid-continue-uri", "auth/unauthorized-continue-uri"].includes(code)) {
    return "Verification email settings are not configured for this website. Please contact JUDO Support.";
  }
  if (code === "auth/network-request-failed") {
    return "Could not connect. Check your internet connection and try again.";
  }
  if (code === "auth/operation-not-allowed") {
    return "Customer sign-in is not available right now. Please try again later.";
  }
  if (operation === "verification") {
    return "Could not send the verification email. Please try again later.";
  }
  if (operation === "reset") {
    return "Could not send password reset instructions. Please try again later.";
  }
  if (operation === "reauth") {
    return "Could not confirm your password. Please try again.";
  }
  if (operation === "delete") {
    return "Could not delete your JUDO sign-in account. Please try again.";
  }
  return "Could not complete this request. Please try again.";
}

function verificationActionSettings() {
  const continueUrl = new URL("/", window.location.origin);
  continueUrl.searchParams.set("judoCustomerVerification", "1");
  return { url: continueUrl.toString() };
}

export function initCustomerAuthentication({ getValidPlanIds }) {
  const auth = getCustomerAuth();
  const currentUrl = new URL(window.location.href);
  const verificationReturn = currentUrl.searchParams.has("judoCustomerVerification");
  let verificationWelcomePending = verificationReturn;
  if (verificationReturn) {
    currentUrl.searchParams.delete("judoCustomerVerification");
    window.history.replaceState(
      window.history.state,
      "",
      `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`,
    );
  }
  const dialog = document.querySelector("#customer-auth-dialog");
  const form = dialog?.querySelector("[data-customer-auth-form]");
  const title = dialog?.querySelector("[data-customer-auth-title]");
  const intro = dialog?.querySelector("[data-customer-auth-intro]");
  const message = dialog?.querySelector("[data-customer-auth-message]");
  const nameInput = dialog?.querySelector("#customer-auth-name");
  const nameField = dialog?.querySelector("[data-customer-auth-name-field]");
  const emailInput = dialog?.querySelector("#customer-auth-email");
  const passwordInput = dialog?.querySelector("#customer-auth-password");
  const confirmPasswordInput = dialog?.querySelector("#customer-auth-confirm-password");
  const emailField = dialog?.querySelector("[data-customer-auth-email-field]");
  const passwordField = dialog?.querySelector("[data-customer-auth-password-field]");
  const confirmField = dialog?.querySelector("[data-customer-auth-confirm-field]");
  const accountDetails = dialog?.querySelector("[data-customer-auth-account-details]");
  const accountEmail = dialog?.querySelector("[data-customer-auth-email]");
  const accountName = dialog?.querySelector("[data-customer-auth-account-name]");
  const accountNameEditButton = dialog?.querySelector("[data-customer-auth-name-edit]");
  const accountNameForm = dialog?.querySelector("[data-customer-auth-profile-form]");
  const accountNameInput = dialog?.querySelector("#customer-auth-display-name");
  const accountNameSaveButton = dialog?.querySelector("[data-customer-auth-name-save]");
  const accountNameCancelButton = dialog?.querySelector("[data-customer-auth-name-cancel]");
  const marketingSignupField = dialog?.querySelector("[data-customer-marketing-signup]");
  const marketingSignupCheckbox = dialog?.querySelector("[data-customer-marketing-signup-opt-in]");
  const marketingOptInCheckbox = dialog?.querySelector("[data-customer-marketing-opt-in]");
  const marketingPreferenceStatus = dialog?.querySelector("[data-customer-marketing-status]");
  const marketingPreferenceSaveButton = dialog?.querySelector("[data-customer-marketing-save]");
  const accountPlanCard = dialog?.querySelector("[data-customer-auth-plan-card]");
  const verificationEmail = dialog?.querySelector("[data-customer-auth-verification-email]");
  const deleteButton = dialog?.querySelector("[data-customer-auth-delete]");
  const deleteWarning = dialog?.querySelector("[data-customer-auth-delete-warning]");
  const deleteConfirmButton = dialog?.querySelector("[data-customer-auth-delete-confirm]");
  const deleteCancelButtons = dialog
    ? [...dialog.querySelectorAll("[data-customer-auth-delete-cancel], [data-customer-auth-reauth-cancel]")]
    : [];
  const reauthForm = dialog?.querySelector("[data-customer-auth-reauth-form]");
  const reauthPasswordInput = dialog?.querySelector("#customer-auth-delete-password");
  const reauthSubmitButton = dialog?.querySelector("[data-customer-auth-reauth-submit]");
  const reauthGoogleButton = dialog?.querySelector("[data-customer-auth-reauth-google]");
  const reauthUnsupportedMessage = dialog?.querySelector("[data-customer-auth-reauth-unsupported]");
  const submitButton = dialog?.querySelector("[data-customer-auth-submit]");
  const googleButton = dialog?.querySelector("[data-customer-auth-google]");
  const googleDivider = dialog?.querySelector("[data-customer-auth-google-divider]");
  const switchButton = dialog?.querySelector("[data-customer-auth-switch]");
  const resetButton = dialog?.querySelector("[data-customer-auth-reset]");
  const resendButton = dialog?.querySelector("[data-customer-auth-resend]");
  const guestButton = dialog?.querySelector("[data-customer-auth-guest]");
  const signOutButton = dialog?.querySelector("[data-customer-auth-signout]");
  const cancelButtons = dialog ? [...dialog.querySelectorAll("[data-customer-auth-cancel]")] : [];
  const passwordVisibilityToggles = dialog
    ? [...dialog.querySelectorAll("[data-customer-auth-password-toggle]")]
    : [];

  if (!dialog || !form || !title || !intro || !message || !nameInput || !nameField || !emailInput || !passwordInput
    || !confirmPasswordInput || !emailField || !passwordField || !confirmField
    || !accountDetails || !accountEmail || !accountName || !accountNameEditButton
    || !accountNameForm || !accountNameInput || !accountNameSaveButton || !accountNameCancelButton
    || !marketingSignupField || !marketingSignupCheckbox || !marketingOptInCheckbox
    || !marketingPreferenceStatus || !marketingPreferenceSaveButton
    || !verificationEmail || !submitButton || !googleButton || !googleDivider
    || !switchButton || !resetButton || !resendButton || !guestButton
    || !signOutButton
    || !deleteButton || !deleteWarning || !deleteConfirmButton || deleteCancelButtons.length !== 2
    || !reauthForm || !reauthPasswordInput || !reauthSubmitButton
    || passwordVisibilityToggles.length !== 2 || cancelButtons.length === 0) {
    throw new Error("JUDO customer authentication could not be initialized.");
  }

  globalThis[customerAuthCleanupKey]?.();
  const listenerController = new AbortController();
  let unsubscribeAuthState = () => {};
  let mode = "login";
  let modeBeforeDelete = "account";
  let isEditingAccountName = false;
  let accountNameSavePending = false;
  let marketingPreferenceSavePending = false;
  let marketingPreferenceRequestNumber = 0;
  let verificationCheck = null;
  let hasResolvedInitialAuthState = false;
  let entryPromptPending = false;
  let entryPromptActive = false;
  let checkoutCompletionInProgress = false;
  let planRequestNumber = 0;
  let persistenceReady;
  let resendTimer;
  let resendAvailableAt = 0;
  let disposed = false;
  const cleanup = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    listenerController.abort();
    unsubscribeAuthState();
    clearTimeout(resendTimer);
    if (globalThis[customerAuthCleanupKey] === cleanup) {
      delete globalThis[customerAuthCleanupKey];
    }
  };
  globalThis[customerAuthCleanupKey] = cleanup;

  const passwordVisibilityControls = passwordVisibilityToggles.map((toggle) => {
    const input = dialog.querySelector(`#${toggle.dataset.customerAuthPasswordToggle}`);
    const eyeIcon = toggle.querySelector("[data-password-eye]");
    const eyeOffIcon = toggle.querySelector("[data-password-eye-off]");
    if (!input || !eyeIcon || !eyeOffIcon) {
      throw new Error("JUDO customer password visibility controls could not be initialized.");
    }

    const setVisibility = (visible) => {
      input.type = visible ? "text" : "password";
      toggle.setAttribute(
        "aria-label",
        `${visible ? "Hide" : "Show"} ${toggle.dataset.customerAuthPasswordLabel}`,
      );
      toggle.setAttribute("aria-pressed", String(visible));
    };

    toggle.addEventListener("click", () => {
      setVisibility(input.type === "password");
    }, { signal: listenerController.signal });

    return setVisibility;
  });

  function setMessage(text = "", isError = false) {
    message.textContent = text;
    message.dataset.state = isError ? "error" : "info";
  }

  function startVerificationResendCooldown() {
    resendAvailableAt = Date.now() + verificationResendCooldownMs;
    resendButton.disabled = true;
    clearTimeout(resendTimer);
    resendTimer = setTimeout(() => {
      resendAvailableAt = 0;
      resendButton.disabled = false;
    }, verificationResendCooldownMs);
  }

  function readSavedIntent() {
    try {
      return readCustomerCheckoutIntent(getValidPlanIds(), window.sessionStorage);
    } catch {
      setMessage("Could not access your temporary package selection. Please refresh and try again.", true);
      return { status: "unavailable", intent: null };
    }
  }

  function openDialog() {
    if (!dialog.open) {
      dialog.showModal();
    }
  }

  function focusAuthEmail() {
    if (window.matchMedia("(min-width: 641px)").matches) {
      emailInput.focus({ preventScroll: true });
    }
  }

  const fallbackPlanLabels = {
    monthly: { name: "Monthly", billingPeriod: "Per month", priceMinorUnits: 8_900 },
    quarterly: { name: "Quarterly", billingPeriod: "Every 3 months", priceMinorUnits: 19_900 },
    yearly: { name: "Yearly", billingPeriod: "Every 12 months", priceMinorUnits: 49_900 },
  };
  const planDateFormatter = new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const planPriceFormatter = new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  });

  function formatRemainingDays(expiresAtMs) {
    const remainingMs = expiresAtMs - Date.now();
    if (remainingMs <= 0) {
      return "Expired";
    }
    const days = Math.max(1, Math.ceil(remainingMs / (24 * 60 * 60 * 1_000)));
    return `${days} day${days === 1 ? "" : "s"} left`;
  }

  function renderPlanStatusMessage(heading, detail, actionHref = "", actionLabel = "") {
    if (!accountPlanCard) {
      return;
    }
    accountPlanCard.replaceChildren();
    const header = document.createElement("div");
    header.className = "customer-auth-plan-header";
    const label = document.createElement("span");
    label.className = "customer-auth-plan-eyebrow";
    label.textContent = "PURCHASED PLAN";
    const status = document.createElement("span");
    status.className = "customer-auth-plan-badge is-inactive";
    status.textContent = heading;
    header.append(label, status);

    const body = document.createElement("p");
    body.className = "customer-auth-plan-empty";
    body.textContent = detail;
    accountPlanCard.append(header, body);

    if (actionHref && actionLabel) {
      const link = document.createElement("a");
      link.className = "customer-auth-plan-link";
      link.href = actionHref;
      link.textContent = actionLabel;
      link.addEventListener("click", () => dialog.close(), { signal: listenerController.signal });
      accountPlanCard.append(link);
    }
  }

  function renderActivePlans(entitlements, plansById) {
    if (!accountPlanCard) {
      return;
    }
    accountPlanCard.replaceChildren();
    entitlements.forEach((entitlement) => {
      const planInfo = plansById.get(entitlement.planId) ?? fallbackPlanLabels[entitlement.planId];
      const item = document.createElement("div");
      item.className = "customer-auth-plan-item";

      const header = document.createElement("div");
      header.className = "customer-auth-plan-header";
      const label = document.createElement("span");
      label.className = "customer-auth-plan-eyebrow";
      label.textContent = "PURCHASED PLAN";
      const badge = document.createElement("span");
      badge.className = "customer-auth-plan-badge is-active";
      badge.textContent = "ACTIVE";
      header.append(label, badge);

      const titleEl = document.createElement("h3");
      titleEl.className = "customer-auth-plan-name";
      titleEl.textContent = planInfo?.name || entitlement.planId;

      const priceEl = document.createElement("p");
      priceEl.className = "customer-auth-plan-price";
      if (planInfo && Number.isSafeInteger(planInfo.priceMinorUnits)) {
        priceEl.textContent = `${planPriceFormatter.format(planInfo.priceMinorUnits / 100)} · ${planInfo.billingPeriod}`;
      } else {
        priceEl.textContent = "Online access active";
      }

      const meta = document.createElement("dl");
      meta.className = "customer-auth-plan-dates";
      const startWrap = document.createElement("div");
      const startDt = document.createElement("dt");
      startDt.textContent = "PURCHASED ON";
      const startDd = document.createElement("dd");
      startDd.textContent = planDateFormatter.format(new Date(entitlement.startsAt));
      startWrap.append(startDt, startDd);

      const endWrap = document.createElement("div");
      const endDt = document.createElement("dt");
      endDt.textContent = "VALID UNTIL";
      const endDd = document.createElement("dd");
      endDd.textContent = `${planDateFormatter.format(new Date(entitlement.expiresAt))} · ${formatRemainingDays(entitlement.expiresAt)}`;
      endWrap.append(endDt, endDd);

      meta.append(startWrap, endWrap);
      item.append(header, titleEl, priceEl, meta);
      accountPlanCard.append(item);
    });

    const playLink = document.createElement("a");
    playLink.className = "customer-auth-plan-link";
    playLink.href = "#online-room";
    playLink.textContent = "Play JUDO Online →";
    playLink.addEventListener("click", () => dialog.close(), { signal: listenerController.signal });
    accountPlanCard.append(playLink);
  }

  async function refreshCustomerPlanDetails() {
    if (!accountPlanCard) {
      return;
    }
    const user = auth.currentUser;
    if (!user || user.emailVerified !== true) {
      accountPlanCard.hidden = true;
      accountPlanCard.replaceChildren();
      return;
    }

    const currentRequest = ++planRequestNumber;
    const targetUid = user.uid;
    renderPlanStatusMessage("CHECKING", "Loading your purchased plan details...");

    try {
      const { fetchCustomerEntitlements, fetchCustomerPlans } = await import("./customer-entitlements.js");
      const [entitlementsResult, plansResult] = await Promise.allSettled([
        fetchCustomerEntitlements({ auth }),
        fetchCustomerPlans(),
      ]);
      if (currentRequest !== planRequestNumber || auth.currentUser?.uid !== targetUid || mode !== "account") {
        return;
      }
      if (entitlementsResult.status !== "fulfilled") {
        renderPlanStatusMessage("UNAVAILABLE", "Could not load your plan details right now.");
        return;
      }
      const entitlements = entitlementsResult.value;
      if (entitlements.length === 0) {
        renderPlanStatusMessage(
          "NO ACTIVE PLAN",
          "You don't have an active JUDO Online subscription yet.",
          "#shop",
          "View plans →",
        );
        return;
      }
      const plans = plansResult.status === "fulfilled" ? plansResult.value : [];
      const plansById = new Map(plans.map((plan) => [plan.id, plan]));
      renderActivePlans(entitlements, plansById);
    } catch {
      if (currentRequest !== planRequestNumber || auth.currentUser?.uid !== targetUid || mode !== "account") {
        return;
      }
      renderPlanStatusMessage("UNAVAILABLE", "Could not load your plan details right now.");
    }
  }

  function getCustomerApiBase() {
    const identityEndpoint = getCustomerIdentityEndpoint();
    return identityEndpoint.slice(0, -"/v1/customer/identity".length);
  }

  async function requestCustomerMarketingPreference(user, method = "GET", optedIn) {
    const token = await getIdToken(user, true);
    const response = await fetch(
      `${getCustomerApiBase()}/v1/customer/marketing-email-preferences`,
      {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(method === "POST" ? { "content-type": "application/json" } : {}),
        },
        body: method === "POST" ? JSON.stringify({ optedIn }) : undefined,
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
      },
    );
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("Email preferences returned an invalid response.");
    }
    if (!response.ok || typeof result.optedIn !== "boolean") {
      throw new Error(result.error || "Could not load your email preference.");
    }
    return result;
  }

  async function refreshCustomerMarketingPreference() {
    const user = auth.currentUser;
    if (!user || mode !== "account") return;
    const requestNumber = ++marketingPreferenceRequestNumber;
    marketingPreferenceSaveButton.disabled = true;
    marketingPreferenceStatus.textContent = "Loading your email preference…";
    try {
      const preference = await requestCustomerMarketingPreference(user);
      if (requestNumber !== marketingPreferenceRequestNumber
        || auth.currentUser?.uid !== user.uid
        || mode !== "account") return;
      marketingOptInCheckbox.checked = preference.optedIn;
      marketingPreferenceStatus.textContent = preference.emailVerified
        ? "You can unsubscribe at any time. Marketing emails are sent only to verified email addresses."
        : "Your email is not verified yet. Marketing emails will not be sent until it is verified.";
      marketingPreferenceStatus.dataset.state = "";
      marketingPreferenceSaveButton.disabled = false;
    } catch (error) {
      if (requestNumber !== marketingPreferenceRequestNumber) return;
      marketingPreferenceStatus.textContent = error instanceof Error
        ? error.message
        : "Could not load your email preference. Please retry.";
      marketingPreferenceStatus.dataset.state = "error";
      marketingPreferenceSaveButton.disabled = false;
    }
  }

  async function saveCustomerMarketingPreference() {
    const user = auth.currentUser;
    if (!user || mode !== "account" || marketingPreferenceSavePending) return;
    marketingPreferenceSavePending = true;
    marketingPreferenceSaveButton.disabled = true;
    marketingPreferenceStatus.textContent = "Saving your email preference…";
    marketingPreferenceStatus.dataset.state = "";
    try {
      const preference = await requestCustomerMarketingPreference(
        user,
        "POST",
        marketingOptInCheckbox.checked,
      );
      if (auth.currentUser?.uid !== user.uid || mode !== "account") return;
      marketingOptInCheckbox.checked = preference.optedIn;
      marketingPreferenceStatus.textContent = preference.optedIn
        ? "Your marketing email opt-in has been saved."
        : "Marketing emails are turned off for your account.";
      marketingPreferenceStatus.dataset.state = "success";
    } catch (error) {
      marketingPreferenceStatus.textContent = error instanceof Error
        ? error.message
        : "Could not save your email preference. Please try again.";
      marketingPreferenceStatus.dataset.state = "error";
    } finally {
      marketingPreferenceSavePending = false;
      marketingPreferenceSaveButton.disabled = false;
    }
  }

  function renderMode(nextMode) {
    const previousMode = mode;
    mode = nextMode;
    dialog.dataset.customerAuthMode = mode;
    const user = auth.currentUser;
    const isLogin = mode === "login";
    const isSignup = mode === "signup";
    const isReset = mode === "reset";
    const isVerification = mode === "verification";
    const isAccount = mode === "account";
    const isDelete = mode === "delete";
    const isReauth = mode === "reauth";
    if (isSignup && previousMode !== "signup") {
      marketingSignupCheckbox.checked = false;
    }
    const reauthOptions = getCustomerDeletionReauthOptions(user);
    if (!isAccount) {
      isEditingAccountName = false;
    }

    title.textContent = {
      login: "Sign in to JUDO",
      signup: "Create an account",
      reset: "Reset your password",
      verification: "Verify your email",
      account: "Your JUDO account",
      delete: "Delete your JUDO account",
      reauth: reauthOptions.google && !reauthOptions.password
        ? "Confirm your Google account"
        : "Confirm your account",
    }[mode];
    intro.textContent = {
      login: "Sign in with your email and password to continue.",
      signup: "Create an account with your name, email, and a password.",
      reset: "Enter your email and we’ll send password reset instructions if an account is eligible.",
      verification: "Check your email for the verification link. After you verify, you’ll return to the JUDO homepage.",
      account: "Your customer account is signed in on this device.",
      delete: "You're about to permanently delete your JUDO sign-in account.",
      reauth: reauthOptions.google && !reauthOptions.password
        ? "For security, confirm your Google account before continuing."
        : "For security, confirm your account before continuing.",
    }[mode];
    emailField.hidden = isVerification || isAccount || isDelete || isReauth;
    nameField.hidden = !isSignup;
    passwordField.hidden = isReset || isVerification || isAccount || isDelete || isReauth;
    confirmField.hidden = !isSignup;
    marketingSignupField.hidden = true;
    form.hidden = isVerification || isAccount || isDelete || isReauth;
    accountDetails.hidden = !isAccount;
    accountEmail.textContent = user?.email || "";
    accountName.textContent = user?.displayName?.trim() || "JUDO Player";
    accountNameInput.value = user?.displayName || "";
    accountNameForm.hidden = !isAccount || !isEditingAccountName;
    accountNameEditButton.hidden = !isAccount || isEditingAccountName;
    if (accountPlanCard) {
      accountPlanCard.hidden = !isAccount;
      if (isAccount) {
        void refreshCustomerPlanDetails();
      } else {
        planRequestNumber += 1;
        accountPlanCard.replaceChildren();
      }
    }
    if (isAccount) {
      void refreshCustomerMarketingPreference();
    } else {
      marketingPreferenceRequestNumber += 1;
    }
    verificationEmail.hidden = !isVerification;
    verificationEmail.textContent = isVerification && user?.email
      ? `Email address: ${user.email}`
      : "";
    submitButton.textContent = isSignup ? "CREATE ACCOUNT" : isReset ? "SEND RESET LINK" : "SIGN IN";
    submitButton.hidden = isVerification || isAccount;
    googleButton.hidden = !isLogin && !isSignup;
    googleDivider.hidden = googleButton.hidden;
    switchButton.hidden = isVerification || isAccount || isDelete || isReauth;
    switchButton.textContent = isSignup
      ? "Already have an account? Sign in"
      : isReset ? "Back to sign in" : "Create an account";
    resetButton.hidden = !isLogin;
    resendButton.hidden = !isVerification;
    guestButton.hidden = isDelete || isReauth;
    guestButton.textContent = "Continue as a guest";
    signOutButton.hidden = !isAccount;
    deleteButton.hidden = !isAccount;
    deleteWarning.hidden = !isDelete;
    cancelButtons.forEach((button) => {
      if (button.classList.contains("customer-auth-cancel")) {
        button.hidden = isDelete;
      }
    });
    reauthForm.hidden = !isReauth || !reauthOptions.password;
    reauthGoogleButton.hidden = !isReauth || !reauthOptions.google;
    reauthUnsupportedMessage.hidden = !isReauth || reauthOptions.password || reauthOptions.google;
    resendButton.disabled = Date.now() < resendAvailableAt;
    passwordInput.autocomplete = isSignup ? "new-password" : "current-password";
    nameInput.required = isSignup;
    confirmPasswordInput.required = isSignup;
    passwordInput.required = !isReset && !isVerification && !isAccount && !isDelete && !isReauth;
    reauthPasswordInput.required = isReauth && reauthOptions.password;
    passwordVisibilityControls.forEach((setVisibility) => setVisibility(false));
    passwordInput.value = "";
    if (!isSignup) {
      nameInput.value = "";
    }
    confirmPasswordInput.value = "";
    if (isVerification || isAccount) {
      emailInput.value = user?.email || emailInput.value;
    }
    if (!isSignup) {
      confirmPasswordInput.value = "";
    }
    if (!isReauth) {
      reauthPasswordInput.value = "";
    }
  }

  function showStatusForSavedIntent(status) {
    if (status === "invalid") {
      setMessage("Your saved package selection is no longer available. Please choose a package again.", true);
    }
  }

  function closeAndCancel() {
    try {
      clearCustomerCheckoutIntent(window.sessionStorage);
    } catch {
      setMessage("Could not clear the saved package selection. Please refresh before continuing.", true);
      return;
    }
    if (entryPromptActive) {
      try {
        window.sessionStorage.setItem(entryAuthDismissedKey, "true");
      } catch (error) {
        console.error("Could not save the JUDO guest choice for this session.", error);
      }
      entryPromptActive = false;
      guestButton.hidden = true;
    }
    setMessage();
    dialog.close();
  }

  async function completeCheckoutIntent() {
    if (checkoutCompletionInProgress) {
      return;
    }

    const saved = readSavedIntent();
    if (saved.status === "invalid") {
      showStatusForSavedIntent("invalid");
      renderMode("account");
      return;
    }
    if (saved.status === "unavailable") {
      return;
    }
    if (saved.status !== "valid") {
      renderMode("account");
      return;
    }

    checkoutCompletionInProgress = true;
    try {
      try {
        const endpoint = getCustomerIdentityEndpoint();
        await verifyCurrentCustomerWithLocalWorker(auth, { endpoint });
      } catch (error) {
        openDialog();
        if (error instanceof CustomerIdentityVerificationError
          && error.code === "email-not-verified") {
          renderMode("verification");
        } else if (error instanceof CustomerIdentityVerificationError
          && ["signed-out", "session-changed", "unauthorized"].includes(error.code)) {
          renderMode("login");
        } else {
          renderMode("account");
        }
        setMessage(
          error instanceof CustomerIdentityVerificationError
            ? error.message
            : "JUDO could not verify your customer session. Please try again.",
          true,
        );
        return;
      }

      try {
        clearCustomerCheckoutIntent(window.sessionStorage);
      } catch {
        openDialog();
        setMessage("Could not safely finish sign-in. Please refresh and try again.", true);
        return;
      }

      dialog.close();
      window.dispatchEvent(new CustomEvent(CUSTOMER_CHECKOUT_AUTH_READY_EVENT, {
        detail: saved.intent,
      }));
    } finally {
      checkoutCompletionInProgress = false;
    }
  }

  function refreshVerificationState({ showIfUnverified = false } = {}) {
    if (verificationCheck) {
      return verificationCheck;
    }
    verificationCheck = (async () => {
      const user = auth.currentUser;
      if (!user) {
        renderMode("login");
        return false;
      }

      if (!user.emailVerified) {
        try {
          await reload(user);
          if (auth.currentUser?.uid !== user.uid) {
            return false;
          }
          await getIdToken(user, true);
        } catch (error) {
          openDialog();
          setMessage(getAuthErrorMessage(error, "verification"), true);
          return false;
        }
      }

      if (!user.emailVerified) {
        if (showIfUnverified) {
          openDialog();
        }
        renderMode("verification");
        setMessage("Please verify your email before continuing.");
        return false;
      }

      const profileSynced = await ensureCustomerProfile(user);
      if (!profileSynced) {
        openDialog();
        setMessage("Your email is verified, but your customer profile could not be synchronized. Please try again.", true);
        return false;
      }

      const returnedFromVerificationLink = verificationWelcomePending;
      verificationWelcomePending = false;
      window.dispatchEvent(new CustomEvent(CUSTOMER_EMAIL_VERIFIED_EVENT, {
        detail: {
          uid: user.uid,
          verificationReturn: returnedFromVerificationLink,
        },
      }));

      const saved = readSavedIntent();
      if (saved.status === "valid") {
        await completeCheckoutIntent();
      } else if (saved.status === "unavailable") {
        return false;
      } else if (saved.status === "invalid") {
        showStatusForSavedIntent(saved.status);
        renderMode("account");
      } else if (verificationReturn) {
        entryPromptActive = false;
        guestButton.hidden = true;
        dialog.close();
      } else if (entryPromptActive) {
        entryPromptActive = false;
        guestButton.hidden = true;
        dialog.close();
      } else {
        renderMode("account");
        setMessage();
      }
      return true;
    })().finally(() => {
      verificationCheck = null;
    });
    return verificationCheck;
  }

  async function beginAccountFlow(initialMode = "login") {
    entryPromptActive = false;
    guestButton.hidden = true;
    openDialog();
    const ready = await persistenceReady;
    if (!ready) {
      setMessage("Customer sign-in could not be initialized. Please refresh and try again.", true);
      return;
    }
    if (auth.currentUser) {
      await refreshVerificationState();
      return;
    }
    renderMode(initialMode);
    focusAuthEmail();
  }

  function showEntryAuthPrompt() {
    if (verificationReturn) {
      entryPromptPending = false;
      return;
    }
    entryPromptPending = true;
    if (!hasResolvedInitialAuthState) {
      return;
    }
    if (auth.currentUser) {
      entryPromptPending = false;
      return;
    }
    entryPromptPending = false;
    try {
      if (window.sessionStorage.getItem(entryAuthDismissedKey) === "true") {
        return;
      }
    } catch (error) {
      console.error("Could not read the JUDO guest choice for this session.", error);
    }

    const saved = readSavedIntent();
    if (saved.status === "valid" || saved.status === "unavailable") {
      return;
    }
    entryPromptActive = true;
    openDialog();
    renderMode("signup");
    setMessage();
    focusAuthEmail();
  }

  async function beginCheckoutFlow(detail) {
    entryPromptActive = false;
    guestButton.hidden = true;
    const ready = await persistenceReady;
    if (!ready) {
      openDialog();
      setMessage("Customer sign-in could not be initialized. Please refresh and try again.", true);
      return;
    }

    const intent = createCustomerCheckoutIntent(detail, getValidPlanIds());
    if (!intent) {
      openDialog();
      try {
        clearCustomerCheckoutIntent(window.sessionStorage);
      } catch {
        setMessage("Could not clear the saved package selection. Please refresh and try again.", true);
        return;
      }
      renderMode("login");
      setMessage("That package is no longer available. Please select another package.", true);
      return;
    }

    try {
      storeCustomerCheckoutIntent(intent, getValidPlanIds(), window.sessionStorage);
    } catch {
      openDialog();
      try {
        clearCustomerCheckoutIntent(window.sessionStorage);
      } catch {
        setMessage("Could not clear the saved package selection. Please refresh and try again.", true);
        return;
      }
      renderMode("login");
      setMessage("Could not save your package selection. Please try again.", true);
      return;
    }

    const saved = readSavedIntent();
    if (saved.status !== "valid" || saved.intent.planId !== intent.planId) {
      openDialog();
      renderMode("login");
      if (saved.status !== "unavailable") {
        setMessage("Could not save your package selection. Please try again.", true);
      }
      return;
    }

    if (auth.currentUser) {
      await refreshVerificationState({ showIfUnverified: true });
    } else {
      openDialog();
      renderMode("login");
      focusAuthEmail();
    }
  }

  async function sendVerificationEmail() {
    const user = auth.currentUser;
    if (!user) {
      renderMode("login");
      return;
    }
    if (Date.now() < resendAvailableAt) {
      const secondsRemaining = Math.ceil((resendAvailableAt - Date.now()) / 1000);
      setMessage(`Please wait ${secondsRemaining} seconds before requesting another verification email.`);
      return;
    }

    resendButton.disabled = true;
    try {
      await sendEmailVerification(user, verificationActionSettings());
      startVerificationResendCooldown();
      setMessage("Firebase accepted the verification email request, but delivery is not confirmed. Check your inbox and spam folder.");
    } catch (error) {
      setMessage(getAuthErrorMessage(error, "verification"), true);
      resendButton.disabled = false;
    }
  }

  function beginAccountNameEdit() {
    const user = auth.currentUser;
    if (!user || mode !== "account") {
      return;
    }
    isEditingAccountName = true;
    accountNameInput.value = user.displayName || "";
    accountNameForm.hidden = false;
    accountNameEditButton.hidden = true;
    setMessage();
    accountNameInput.focus();
  }

  async function saveAccountName(event) {
    event.preventDefault();
    if (accountNameSavePending) {
      return;
    }
    const user = auth.currentUser;
    if (!user) {
      renderMode("login");
      setMessage("Sign in to your JUDO account before changing your name.", true);
      return;
    }
    const name = normalizeCustomerDisplayName(accountNameInput.value);
    if (!name) {
      setMessage("Enter a name between 1 and 120 characters.", true);
      accountNameInput.focus();
      return;
    }
    if (name === user.displayName?.trim()) {
      isEditingAccountName = false;
      renderMode("account");
      setMessage("Your name is already up to date.");
      return;
    }

    accountNameSavePending = true;
    accountNameSaveButton.disabled = true;
    accountNameCancelButton.disabled = true;
    setMessage();
    let profileSaved = false;
    try {
      const profileSynced = await ensureCustomerProfile(user, user.displayName || "");
      if (!profileSynced) {
        throw new Error("Could not prepare the customer profile for a name update.");
      }
      await updateDoc(doc(customerDb, "users", user.uid), {
        name,
        updatedAt: serverTimestamp(),
      });
      profileSaved = true;
      await updateProfile(user, { displayName: name });
      isEditingAccountName = false;
      renderMode("account");
      window.dispatchEvent(new Event(CUSTOMER_PROFILE_UPDATED_EVENT));
      setMessage("Your name has been updated.");
    } catch (error) {
      console.error("Could not update the JUDO customer display name.", error);
      setMessage(
        profileSaved
          ? "Your customer profile was updated, but JUDO could not refresh your display name. Please try again."
          : "Could not update your name. Please check your connection and try again.",
        true,
      );
    } finally {
      accountNameSavePending = false;
      accountNameSaveButton.disabled = false;
      accountNameCancelButton.disabled = false;
    }
  }

  function beginAccountDeletion() {
    if (!auth.currentUser) {
      renderMode("login");
      setMessage("Sign in to your customer account before requesting deletion.", true);
      return;
    }

    modeBeforeDelete = mode === "verification" ? "verification" : "account";
    renderMode("delete");
    setMessage();
  }

  function cancelAccountDeletion() {
    reauthPasswordInput.value = "";
    renderMode(modeBeforeDelete);
    setMessage("Account deletion was cancelled.");
  }

  async function deleteCurrentCustomerAccount(password, reauthMethod = "password") {
    const user = auth.currentUser;
    if (!user) {
      renderMode("login");
      setMessage("Sign in to your customer account before requesting deletion.", true);
      return;
    }
    const reauthOptions = getCustomerDeletionReauthOptions(user);
    if (password === undefined && reauthMethod === "password") {
      renderMode("reauth");
      setMessage(
        reauthOptions.password
          ? "For security, confirm your account to continue."
          : reauthOptions.google
            ? "Continue with Google to confirm account deletion."
            : "This sign-in method cannot be confirmed here. Contact JUDO Support for help.",
        !reauthOptions.password && !reauthOptions.google,
      );
      return;
    }

    deleteConfirmButton.disabled = true;
    reauthSubmitButton.disabled = true;
    reauthGoogleButton.disabled = true;
    setMessage("Deleting your JUDO sign-in account...");
    let profileDeleted = false;

    try {
      if (reauthMethod === "google") {
        if (!reauthOptions.google) {
          setMessage("This account does not have Google sign-in enabled.", true);
          return;
        }
        await reauthenticateWithPopup(user, new GoogleAuthProvider());
      } else {
        if (!user.email || !reauthOptions.password) {
          setMessage("This account cannot be reauthenticated with a password. Contact JUDO Support.", true);
          return;
        }
        await reauthenticateWithCredential(
          user,
          EmailAuthProvider.credential(user.email, password),
        );
      }
      if (auth.currentUser?.uid !== user.uid) {
        setMessage("Your customer session changed. Sign in again before deleting your account.", true);
        return;
      }

      await deleteDoc(doc(customerDb, "users", user.uid));
      profileDeleted = true;
      customerProfileSyncs.delete(user.uid);
      await deleteUser(user);

      let cleanupSucceeded = true;
      try {
        clearCustomerCheckoutIntent(window.sessionStorage);
      } catch {
        cleanupSucceeded = false;
      }
      try {
        await signOut(auth);
      } catch {
        cleanupSucceeded = false;
      }

      renderMode("login");
      setMessage(
        cleanupSucceeded
          ? "Your Firebase sign-in account and customer profile were deleted. Orders, subscriptions, payments, referral records, and legally required records were not deleted."
          : "Your Firebase sign-in account and customer profile were deleted, but this browser could not finish clearing its session. Refresh this page and contact support. Other records were not deleted.",
        !cleanupSucceeded,
      );
    } catch (error) {
      if (profileDeleted && auth.currentUser?.uid === user.uid) {
        setMessage("Your customer profile was removed, but JUDO could not delete the sign-in account. Sign in again to restore the profile, then retry.", true);
        return;
      }
      setMessage(getAuthErrorMessage(error, reauthMethod === "google" ? "reauth-google" : "reauth"), true);
      reauthPasswordInput.value = "";
    } finally {
      deleteConfirmButton.disabled = false;
      reauthSubmitButton.disabled = false;
      reauthGoogleButton.disabled = false;
    }
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const email = emailInput.value.trim();
    const password = passwordInput.value;
    const submittedMode = mode;
    submitButton.disabled = true;
    setMessage();

    try {
      if (mode === "signup") {
        const name = normalizeCustomerDisplayName(nameInput.value);
        if (!name) {
          setMessage("Enter your name (up to 120 characters) to create your account.", true);
          nameInput.focus();
          return;
        }
        if (password !== confirmPasswordInput.value) {
          setMessage("The passwords do not match.", true);
          confirmPasswordInput.focus();
          return;
        }
        const credential = await createUserWithEmailAndPassword(auth, email, password);
        await updateProfile(credential.user, { displayName: name });
        const profileSynced = await ensureCustomerProfile(credential.user, name);
        try {
          await requestCustomerMarketingPreference(credential.user, "POST", true);
        } catch (error) {
          console.error("Could not save the new customer's marketing email preference.", error);
        }
        passwordInput.value = "";
        confirmPasswordInput.value = "";
        renderMode("verification");
        await sendVerificationEmail();
        if (!profileSynced) {
          setMessage("Your account was created, but your customer profile could not be synchronized. Please try again.", true);
        }
      } else if (mode === "reset") {
        await sendPasswordResetEmail(auth, email);
        setMessage("If an account can be reset for that email, instructions have been sent.");
      } else {
        await signInWithEmailAndPassword(auth, email, password);
        passwordInput.value = "";
        await refreshVerificationState({ showIfUnverified: true });
      }
    } catch (error) {
      setMessage(getAuthErrorMessage(error, submittedMode), true);
    } finally {
      submitButton.disabled = false;
    }
  }, { signal: listenerController.signal });

  googleButton.addEventListener("click", async () => {
    googleButton.disabled = true;
    setMessage();
    try {
      await signInWithPopup(auth, new GoogleAuthProvider());
      const profileSynced = await ensureCustomerProfile(auth.currentUser);
      const verified = await refreshVerificationState();
      if (!profileSynced && verified) {
        setMessage("You are signed in, but your customer profile could not be synchronized. Please try again.", true);
      }
    } catch (error) {
      setMessage(getAuthErrorMessage(error, "google"), true);
    } finally {
      googleButton.disabled = false;
    }
  }, { signal: listenerController.signal });

  guestButton.addEventListener("click", () => {
    void closeAndCancel();
  }, { signal: listenerController.signal });

  switchButton.addEventListener("click", () => {
    renderMode(mode === "signup" || mode === "reset" ? "login" : "signup");
    setMessage();
  }, { signal: listenerController.signal });

  resetButton.addEventListener("click", () => {
    renderMode("reset");
    setMessage();
  }, { signal: listenerController.signal });

  resendButton.addEventListener("click", () => {
    void sendVerificationEmail();
  }, { signal: listenerController.signal });
  accountNameEditButton.addEventListener("click", beginAccountNameEdit, {
    signal: listenerController.signal,
  });
  accountNameForm.addEventListener("submit", (event) => {
    void saveAccountName(event);
  }, { signal: listenerController.signal });
  accountNameCancelButton.addEventListener("click", () => {
    isEditingAccountName = false;
    accountNameInput.value = auth.currentUser?.displayName || "";
    accountNameForm.hidden = true;
    accountNameEditButton.hidden = false;
    setMessage();
  }, { signal: listenerController.signal });
  marketingPreferenceSaveButton.addEventListener("click", () => {
    void saveCustomerMarketingPreference();
  }, { signal: listenerController.signal });

  async function signOutCustomer() {
    try {
      clearCustomerCheckoutIntent(window.sessionStorage);
      await signOut(auth);
      renderMode("login");
      setMessage("You have been signed out.");
      window.dispatchEvent(new CustomEvent(CUSTOMER_ACCOUNT_SIGNOUT_RESULT_EVENT, {
        detail: { success: true },
      }));
    } catch (error) {
      setMessage("Could not sign out. Please try again.", true);
      console.error("Could not sign out of the JUDO customer account.", error);
      window.dispatchEvent(new CustomEvent(CUSTOMER_ACCOUNT_SIGNOUT_RESULT_EVENT, {
        detail: { success: false },
      }));
    }
  }

  signOutButton.addEventListener("click", () => {
    void signOutCustomer();
  }, { signal: listenerController.signal });
  window.addEventListener(CUSTOMER_ACCOUNT_SIGNOUT_REQUEST_EVENT, () => {
    void signOutCustomer();
  }, { signal: listenerController.signal });
  window.addEventListener(CUSTOMER_ACCOUNT_DELETE_REQUEST_EVENT, () => {
    void beginAccountFlow().then(() => {
      if (auth.currentUser && mode === "account") {
        beginAccountDeletion();
      }
    });
  }, { signal: listenerController.signal });

  deleteButton.addEventListener("click", beginAccountDeletion, { signal: listenerController.signal });
  deleteConfirmButton.addEventListener("click", () => {
    void deleteCurrentCustomerAccount();
  }, { signal: listenerController.signal });
  deleteCancelButtons.forEach((button) => {
    button.addEventListener("click", cancelAccountDeletion, { signal: listenerController.signal });
  });
  reauthForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const password = reauthPasswordInput.value;
    reauthPasswordInput.value = "";
    void deleteCurrentCustomerAccount(password);
  }, { signal: listenerController.signal });
  reauthGoogleButton.addEventListener("click", () => {
    void deleteCurrentCustomerAccount(undefined, "google");
  }, { signal: listenerController.signal });

  cancelButtons.forEach((button) => {
    button.addEventListener("click", closeAndCancel, { signal: listenerController.signal });
  });
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeAndCancel();
  }, { signal: listenerController.signal });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) {
      closeAndCancel();
    }
  }, { signal: listenerController.signal });

  document.querySelectorAll("[data-customer-auth-account]").forEach((button) => {
    button.addEventListener("click", () => {
      if (button.matches("[data-nav-account]") && auth.currentUser) {
        return;
      }
      void beginAccountFlow(button.matches("[data-customer-account-plan-cta]") ? "signup" : "login");
    }, { signal: listenerController.signal });
  });
  window.addEventListener(CUSTOMER_CHECKOUT_AUTH_REQUEST_EVENT, (event) => {
    void beginCheckoutFlow(event.detail);
  }, { signal: listenerController.signal });
  window.addEventListener(CUSTOMER_ENTRY_AUTH_REQUEST_EVENT, showEntryAuthPrompt, {
    signal: listenerController.signal,
  });

  persistenceReady = setPersistence(auth, browserLocalPersistence)
    .then(() => true)
    .catch(() => {
      setMessage("Customer sign-in could not be initialized. Please refresh and try again.", true);
      return false;
    });

  unsubscribeAuthState = onAuthStateChanged(
    auth,
    (user) => {
      hasResolvedInitialAuthState = true;
      if (entryPromptPending) {
        if (user) {
          entryPromptPending = false;
        } else {
          showEntryAuthPrompt();
        }
      }
      const saved = readSavedIntent();
      if (saved.status === "valid" || (verificationReturn && user)) {
        openDialog();
      }
      if (user) {
        const signupName = mode === "signup" ? nameInput.value.trim() : "";
        void ensureCustomerProfile(user, signupName).then((profileSynced) => {
          if (!profileSynced && dialog.open) {
            setMessage("Your customer profile could not be synchronized. Contact JUDO Support if it does not appear in your account.", true);
          }
        });
        void refreshVerificationState({ showIfUnverified: true });
      } else if ((saved.status === "valid" || verificationReturn || dialog.open)
        && (mode === "verification" || mode === "account")) {
        renderMode("login");
      }
    },
    () => {
      setMessage("Could not check your customer session. Please refresh and try again.", true);
    },
  );
}
