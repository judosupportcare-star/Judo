import { auth } from "./components/firebase.js";
import {
  browserSessionPersistence,
  getIdToken,
  getIdTokenResult,
  onIdTokenChanged,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
} from "firebase/auth";
import { getFunctions, httpsCallable } from "firebase/functions";
import {
  adminPwaInstallDialogMarkup,
  initializeAdminPwaInstallExperience,
  registerJudoAdminServiceWorker,
} from "./components/pwa-install.js";
import { initializeAdminDashboard } from "./admin/dashboard.js";
import { getCustomerIdentityEndpoint } from "./components/customer-auth.js";

const app = document.querySelector("#admin-app");
void registerJudoAdminServiceWorker();

if (!app) {
  throw new Error("The JUDO admin application root was not found.");
}

let authReady = false;
let authTransition = 0;
let forcedRefreshUid = null;
let loginDisplayName = "";
let activeDashboardSession = null;

function setStatus(message, isError = false) {
  const status = document.querySelector("#admin-status");
  if (!status) {
    return;
  }
  status.textContent = message;
  status.dataset.state = isError ? "error" : "info";
}

function setLoginBusy(isBusy) {
  const signInButton = document.querySelector("#admin-sign-in");
  const resetPasswordButton = document.querySelector("#admin-reset-password");
  if (!signInButton || !resetPasswordButton) {
    return;
  }
  signInButton.disabled = isBusy || !authReady;
  resetPasswordButton.disabled = isBusy || !authReady;
  signInButton.textContent = isBusy ? "Signing in..." : "Sign in";
}

function getLoginErrorMessage(error) {
  if (error?.code === "auth/invalid-credential" || error?.code === "auth/wrong-password") {
    return "The email or password is incorrect.";
  }
  if (error?.code === "auth/too-many-requests") {
    return "Too many attempts. Please wait a while and try again.";
  }
  if (error?.code === "auth/network-request-failed") {
    return "Could not connect. Check your internet connection and try again.";
  }
  return "Could not sign in. Please try again.";
}

function renderLogin(message = "", isError = false) {
  activeDashboardSession = null;
  app.innerHTML = `
    <main class="admin-page">
      <section class="admin-panel" aria-labelledby="admin-title">
        <a class="admin-wordmark" href="/" aria-label="JUDO home">JUDO<span>.</span></a>
        <p class="admin-kicker">SECURE ADMINISTRATION</p>
        <h1 id="admin-title">Admin access</h1>
        <p class="admin-intro">Enter your name for the dashboard greeting, then sign in with an authorized JUDO administrator account.</p>

        <form class="admin-form" id="admin-login-form">
          <label for="admin-name">Name</label>
          <input id="admin-name" name="name" type="text" autocomplete="name" maxlength="80" required>

          <label for="admin-email">Email</label>
          <input id="admin-email" name="email" type="email" autocomplete="username" required>

          <label for="admin-password">Password</label>
          <div class="admin-password-field">
            <input id="admin-password" name="password" type="password" autocomplete="current-password" required>
            <button
              class="admin-password-toggle"
              id="admin-password-toggle"
              type="button"
              aria-label="Show password"
              aria-pressed="false"
              title="Show password"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"></path>
                <circle cx="12" cy="12" r="3"></circle>
                <path class="admin-eye-slash" d="m3 3 18 18"></path>
              </svg>
            </button>
          </div>

          <button class="admin-button" id="admin-sign-in" type="submit" disabled>Sign in</button>
          <button class="admin-link-button" id="admin-reset-password" type="button" disabled>
            Forgot password?
          </button>
        </form>

        <button class="admin-install-button" type="button" data-admin-pwa-install>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m0 0 4-4m-4 4-4-4M5 17v3h14v-3"></path></svg>
          Install JUDO Admin App
        </button>
        <p class="admin-status" id="admin-status" role="status" aria-live="polite"></p>
      </section>
    </main>
  `;

  adminPwaInstallExperience.updateInstallTriggers();
  setStatus(message, isError);
  const form = document.querySelector("#admin-login-form");
  const nameInput = document.querySelector("#admin-name");
  const emailInput = document.querySelector("#admin-email");
  const passwordInput = document.querySelector("#admin-password");
  const passwordToggle = document.querySelector("#admin-password-toggle");
  const resetPasswordButton = document.querySelector("#admin-reset-password");

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!authReady) {
      setStatus("Secure admin sign-in is still initializing. Please try again.", true);
      return;
    }

    setLoginBusy(true);
    setStatus("Signing in...");
    loginDisplayName = nameInput.value.trim().slice(0, 80);
    try {
      await signInWithEmailAndPassword(auth, emailInput.value.trim(), passwordInput.value);
    } catch (error) {
      loginDisplayName = "";
      console.error("JUDO admin sign-in failed.", error);
      setStatus(getLoginErrorMessage(error), true);
    } finally {
      setLoginBusy(false);
    }
  });

  resetPasswordButton.addEventListener("click", async () => {
    emailInput.value = emailInput.value.trim();
    if (!emailInput.reportValidity()) {
      emailInput.focus();
      return;
    }

    resetPasswordButton.disabled = true;
    setStatus("Sending password reset instructions...");
    try {
      await sendPasswordResetEmail(auth, emailInput.value);
      setStatus("If an account exists for that email, password reset instructions have been sent.");
    } catch (error) {
      console.error("JUDO admin password reset request failed.", error);
      setStatus("Could not send password reset instructions. Check the email and try again.", true);
    } finally {
      resetPasswordButton.disabled = !authReady;
    }
  });

  passwordToggle.addEventListener("click", () => {
    const isShowing = passwordInput.type === "password";
    const label = isShowing ? "Hide password" : "Show password";
    passwordInput.type = isShowing ? "text" : "password";
    passwordToggle.classList.toggle("is-visible", isShowing);
    passwordToggle.setAttribute("aria-label", label);
    passwordToggle.setAttribute("aria-pressed", String(isShowing));
    passwordToggle.title = label;
  });

  setLoginBusy(false);
}

function renderAuthStatus(message, isError = false) {
  activeDashboardSession = null;
  app.innerHTML = `
    <main class="admin-page">
      <section class="admin-panel" aria-labelledby="admin-auth-title">
        <a class="admin-wordmark" href="/" aria-label="JUDO home">JUDO<span>.</span></a>
        <p class="admin-kicker">SECURE ADMINISTRATION</p>
        <h1 id="admin-auth-title">Checking access</h1>
        <p class="admin-status" id="admin-auth-status" role="status" aria-live="polite"></p>
      </section>
    </main>
  `;
  const status = document.querySelector("#admin-auth-status");
  status.textContent = message;
  status.dataset.state = isError ? "error" : "info";
}

async function recordAdminAuthActivity(user, action) {
  try {
    const identityEndpoint = getCustomerIdentityEndpoint();
    const identityPath = "/v1/customer/identity";
    if (typeof identityEndpoint !== "string" || !identityEndpoint.endsWith(identityPath)) {
      throw new Error("Admin activity service is not configured.");
    }
    const token = await getIdToken(user, true);
    const response = await fetch(`${identityEndpoint.slice(0, -identityPath.length)}/v1/admin/activity-logs`, {
      method: "POST",
      cache: "no-store",
      credentials: "omit",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ action }),
    });
    if (!response.ok) {
      throw new Error(`Activity log request failed with HTTP ${response.status}.`);
    }
  } catch (error) {
    console.error("Could not record administrator authentication activity.", error?.code || "unknown");
  }
}

async function signOutAfterVerificationFailure(user) {
  if (auth.currentUser?.uid !== user.uid) {
    return;
  }
  try {
    await signOut(auth);
  } catch (error) {
    console.error("Could not sign out after admin verification failed.", error);
  }
}

function showDashboard(user, role, displayName) {
  activeDashboardSession = { uid: user.uid, role };
  const root = document.createElement("div");
  root.className = "admin-dashboard-root";
  app.replaceChildren(root);
  initializeAdminDashboard(root, {
    user,
    role,
    displayName,
    getOverview: async (filters) => {
      const [{ db }, { getDashboardOverview }] = await Promise.all([
        import("./components/firestore.js"),
        import("./admin/dashboard-data.js"),
      ]);
      const identityEndpoint = getCustomerIdentityEndpoint();
      const identityPath = "/v1/customer/identity";
      if (typeof identityEndpoint !== "string" || !identityEndpoint.endsWith(identityPath)) {
        throw new Error("The admin dashboard service is not configured.");
      }
      const query = new URLSearchParams({
        startAt: filters.startAt,
        endAt: filters.endAt,
        previousStartAt: filters.previousStartAt,
        previousEndAt: filters.previousEndAt,
        timezoneOffsetMinutes: String(filters.timeZoneOffsetMinutes),
      });
      const token = await getIdToken(user, true);
      const response = await fetch(
        `${identityEndpoint.slice(0, -identityPath.length)}/v1/admin/dashboard?${query}`,
        {
          cache: "no-store",
          credentials: "omit",
          headers: { authorization: `Bearer ${token}` },
        },
      );
      let report;
      try {
        report = await response.json();
      } catch {
        throw new Error("The admin dashboard service returned an invalid response.");
      }
      if (!response.ok) {
        throw new Error(report?.error || "Admin dashboard report could not be loaded.");
      }
      return getDashboardOverview(db, filters, report);
    },
    getPayments: async (filters) => {
      const { fetchAdminPayments } = await import("./admin/payments-data.js");
      return fetchAdminPayments({ user, filters });
    },
    getReviews: async (filters) => {
      const { fetchAdminReviews } = await import("./admin/reviews-data.js");
      return fetchAdminReviews({ user, filters });
    },
    sendReviewReply: async (reply) => {
      const sendReply = httpsCallable(getFunctions(auth.app), "sendReviewReply");
      return (await sendReply(reply)).data;
    },
    sendCustomerSupportReply: async (reply) => {
      const sendReply = httpsCallable(getFunctions(auth.app), "sendCustomerSupportReply");
      return (await sendReply(reply)).data;
    },
    onSignOut: async () => {
      try {
        let activityTimeout;
        try {
          await Promise.race([
            recordAdminAuthActivity(user, "admin_logout"),
            new Promise((resolve) => {
              activityTimeout = window.setTimeout(resolve, 1_500);
            }),
          ]);
        } finally {
          window.clearTimeout(activityTimeout);
        }
        await signOut(auth);
      } catch (error) {
        console.error("JUDO admin sign-out failed.", error);
        const status = root.querySelector("#dashboard-status");
        status.textContent = "Could not sign out. Please try again.";
        status.dataset.state = "error";
      }
    },
  });
  adminPwaInstallExperience.updateInstallTriggers();
}

async function handleAuthenticatedUser(user, transition, forceRefresh) {
  const isMountedForUser = activeDashboardSession?.uid === user.uid;
  if (!isMountedForUser) {
    renderAuthStatus("Verifying your administrator account...");
  }
  let token;
  try {
    token = await getIdTokenResult(user, forceRefresh);
  } catch (error) {
    if (transition !== authTransition) {
      return;
    }
    console.error("JUDO admin access could not be verified.", error);
    await signOutAfterVerificationFailure(user);
    if (transition !== authTransition) {
      return;
    }
    renderLogin("Could not verify administrator access. Please sign in again.", true);
    return;
  }

  if (transition !== authTransition || auth.currentUser?.uid !== user.uid) {
    return;
  }

  const role = typeof token.claims.role === "string" ? token.claims.role : "admin";
  if (token.claims.admin !== true || !["owner", "admin", "support"].includes(role)) {
    await signOutAfterVerificationFailure(user);
    if (transition !== authTransition) {
      return;
    }
    renderLogin("Access denied. An administrator account is required.", true);
    return;
  }
  if (isMountedForUser && activeDashboardSession?.role === role) {
    return;
  }
  const isFreshSignIn = Boolean(loginDisplayName);
  showDashboard(user, role, loginDisplayName);
  if (isFreshSignIn) {
    loginDisplayName = "";
    void recordAdminAuthActivity(user, "admin_login");
  }
}

document.body.insertAdjacentHTML("beforeend", adminPwaInstallDialogMarkup());
const adminPwaInstallExperience = initializeAdminPwaInstallExperience(app);
renderLogin();

async function initializeAdminAuth() {
  try {
    await setPersistence(auth, browserSessionPersistence);
    onIdTokenChanged(
      auth,
      (user) => {
        const transition = ++authTransition;
        if (!user) {
          forcedRefreshUid = null;
          loginDisplayName = "";
          renderLogin();
          return;
        }
        const forceRefresh = forcedRefreshUid !== user.uid;
        forcedRefreshUid = user.uid;
        void handleAuthenticatedUser(user, transition, forceRefresh);
      },
      (error) => {
        authTransition += 1;
        console.error("JUDO admin authentication state could not be read.", error);
        renderLogin("Could not verify your sign-in. Please refresh and try again.", true);
      },
    );
    authReady = true;
    setLoginBusy(false);
  } catch (error) {
    console.error("Could not configure secure JUDO admin session persistence.", error);
    setStatus("Secure admin sign-in could not be initialized.", true);
  }
}

void initializeAdminAuth();
