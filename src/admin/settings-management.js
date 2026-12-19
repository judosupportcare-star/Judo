import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  sendPasswordResetEmail,
  updatePassword,
} from "firebase/auth";
import { auth } from "../components/firebase.js";
import { createUnsavedFormsGuard } from "./unsaved-forms.js";

const settingsTabs = [
  ["general", "General"],
  ["website", "Website"],
  ["game", "Game"],
  ["account", "Account & Security"],
  ["notifications", "Notifications"],
  ["legal", "Legal & Policy"],
  ["preferences", "Data & Preferences"],
];

export function initializeSettingsManagement(root, { user, role, onNavigate }) {
  if (!root) {
    throw new Error("The JUDO Settings panel could not be initialized.");
  }

  root.innerHTML = `
    <div class="dashboard-content settings-management">
      <header class="dashboard-heading">
        <div>
          <p class="dashboard-eyebrow">JUDO ADMINISTRATION</p>
          <h1>Settings</h1>
          <p class="dashboard-subtitle">Manage the options available to this JUDO installation. Unsupported settings are identified clearly.</p>
        </div>
      </header>
      <p class="settings-unsaved" data-settings-unsaved role="status" hidden>Unsaved changes. Save or cancel them before leaving Settings.</p>
      <nav class="settings-tabs" role="tablist" aria-label="Settings categories">
        ${settingsTabs.map(([id, label], index) => `
          <button
            type="button"
            role="tab"
            id="settings-tab-${id}"
            aria-controls="settings-panel-${id}"
            aria-selected="${index === 0}"
            tabindex="${index === 0 ? 0 : -1}"
            data-settings-tab="${id}"
          >${label}</button>
        `).join("")}
      </nav>

      <section id="settings-panel-general" class="settings-panel" role="tabpanel" aria-labelledby="settings-tab-general" data-settings-panel="general">
        <div class="settings-card-grid">
          <article class="dashboard-card settings-info-card">
            <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">SITE IDENTITY</p><h2>Brand and regional defaults</h2></div><span class="settings-availability">Not configurable</span></div>
            <p>Website name, logo, favicon, admin panel name, website description, default language, time zone, and date format are currently part of the static site or have no settings storage and runtime support. No non-functional edit controls are shown.</p>
          </article>
          <article class="dashboard-card settings-info-card">
            <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">CONTACT INFORMATION</p><h2>Support details</h2></div><span class="settings-availability">Existing Footer controls</span></div>
            <p>Support contact details and policy content are managed with the existing Footer policy pages. This avoids creating a second copy of the legal contact information.</p>
            <button type="button" class="policy-secondary-button" data-settings-navigate="footer">Open Footer policies</button>
          </article>
        </div>
      </section>

      <section id="settings-panel-website" class="settings-panel" role="tabpanel" aria-labelledby="settings-tab-website" data-settings-panel="website" hidden>
        <div class="settings-card-grid">
          <article class="dashboard-card settings-info-card">
            <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">SITE AVAILABILITY</p><h2>Maintenance and visibility</h2></div><span class="settings-availability">Not available</span></div>
            <p>The current site has no maintenance-mode or visibility gate. Adding a switch without changing the public-site and server request paths would not actually take the site offline, so these controls are not offered.</p>
          </article>
          <article class="dashboard-card settings-info-card">
            <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">WEBSITE FEATURES</p><h2>Feature controls</h2></div><span class="settings-availability">Not available</span></div>
            <p>Feature availability is managed by the existing feature-specific pages. No general website feature-switch configuration is currently connected.</p>
          </article>
        </div>
      </section>

      <section id="settings-panel-game" class="settings-panel" role="tabpanel" aria-labelledby="settings-tab-game" data-settings-panel="game" hidden>
        <div class="settings-card-grid">
          <article class="dashboard-card settings-info-card">
            <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">PLAYER LIMITS</p><h2>Existing plan-specific limits</h2></div><span class="settings-availability is-available">Customer-enforced</span></div>
            <p>Maximum players are configured per paid subscription plan and for the free trial. The customer game reads these limits and prevents larger rooms; use the existing controls rather than creating a second, conflicting limit.</p>
            <div class="settings-actions">
              <button type="button" class="policy-secondary-button" data-settings-navigate="subscriptions">Manage paid plan limits</button>
              <button type="button" class="policy-secondary-button" data-settings-navigate="questions">Manage free-trial limit</button>
            </div>
          </article>
          <article class="dashboard-card settings-info-card">
            <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">GAME RULES</p><h2>Current supported behavior</h2></div><span class="settings-availability">Partly configurable</span></div>
            <ul class="settings-facts">
              <li>Minimum players: 2, enforced by the game.</li>
              <li>Inactive cards are excluded from new published games.</li>
              <li>Default rounds, global default rules, and a global player limit are not configurable.</li>
            </ul>
            <p>Card activity and trial card selection remain in Games. No separate controls are added here for settings the game does not read.</p>
            <button type="button" class="policy-secondary-button" data-settings-navigate="questions">Open Games</button>
          </article>
        </div>
      </section>

      <section id="settings-panel-account" class="settings-panel" role="tabpanel" aria-labelledby="settings-tab-account" data-settings-panel="account" hidden>
        <div class="settings-card-grid">
          <article class="dashboard-card settings-info-card">
            <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">ACCOUNT ACCESS</p><h2>Signed-in administrator</h2></div></div>
            <dl class="settings-account-details">
              <div><dt>Email</dt><dd data-settings-account-email></dd></div>
              <div><dt>Role</dt><dd data-settings-account-role></dd></div>
              <div><dt>Session</dt><dd>Browser-session only; persistence is set by the existing secure sign-in flow.</dd></div>
            </dl>
            <p class="settings-limitation">Multi-factor and session-duration controls are not configured in the current Firebase Authentication setup.</p>
          </article>
          <article class="dashboard-card settings-info-card">
            <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">PASSWORD</p><h2>Change your password</h2></div></div>
            <p data-settings-password-unavailable hidden>This account does not use email/password sign-in. Manage its credentials with the account provider.</p>
            <form class="settings-password-form" data-settings-password-form>
              <label class="settings-field"><span>Current password</span><input type="password" autocomplete="current-password" data-current-password required></label>
              <label class="settings-field"><span>New password</span><input type="password" autocomplete="new-password" minlength="6" data-new-password required></label>
              <label class="settings-field"><span>Confirm new password</span><input type="password" autocomplete="new-password" minlength="6" data-confirm-password required></label>
              <div class="settings-actions">
                <button class="dashboard-refresh" type="submit" data-password-save>Save Changes</button>
                <button class="policy-secondary-button" type="reset">Cancel</button>
              </div>
              <p class="payments-status" data-password-status role="status" aria-live="polite"></p>
            </form>
            <button type="button" class="policy-secondary-button" data-settings-password-reset>Send password reset email</button>
            <p class="settings-limitation">Passwords are handled by Firebase Authentication and are never saved in Firestore.</p>
          </article>
        </div>
      </section>

      <section id="settings-panel-notifications" class="settings-panel" role="tabpanel" aria-labelledby="settings-tab-notifications" data-settings-panel="notifications" hidden>
        <div class="dashboard-card settings-info-card settings-admin-alerts">
          <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">ADMIN ALERTS</p><h2>Registration, order, payment, subscription, card-report and support alerts</h2></div><span class="settings-availability">Not configurable</span></div>
          <p>The dashboard has an activity notification view, but per-event admin notification preferences and a verified delivery channel for these alerts are not available. No non-working email or notification toggles are provided.</p>
        </div>
        <article class="dashboard-card settings-info-card">
          <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">CUSTOMER NOTIFICATION TEMPLATES</p><h2>Existing customer messages</h2></div><span class="settings-availability is-available">Existing control</span></div>
          <p>Customer transaction and expiry templates, plus their delivery history, remain in Communication &amp; Announcements. They are not duplicated here.</p>
          <button type="button" class="policy-secondary-button" data-settings-navigate="communications">Open Communication &amp; Announcements</button>
        </article>
      </section>

      <section id="settings-panel-legal" class="settings-panel" role="tabpanel" aria-labelledby="settings-tab-legal" data-settings-panel="legal" hidden>
        <article class="dashboard-card settings-info-card">
          <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">EXISTING POLICY PAGES</p><h2>Privacy, terms and refund policies</h2></div><span class="settings-availability is-available">Managed in Footer</span></div>
          <p>Privacy Policy, Terms and Conditions, Refund Policy, and related legal content use the existing Footer policy editor. Settings does not create duplicate policy records.</p>
          <button type="button" class="policy-secondary-button" data-settings-navigate="footer">Open Footer policies</button>
        </article>
      </section>

      <section id="settings-panel-preferences" class="settings-panel" role="tabpanel" aria-labelledby="settings-tab-preferences" data-settings-panel="preferences" hidden>
        <div class="settings-card-grid">
          <article class="dashboard-card settings-info-card">
            <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">PAYMENT DEFAULTS</p><h2>Currency and country</h2></div><span class="settings-availability is-available">Existing configuration</span></div>
            <ul class="settings-facts">
              <li>Default currency: INR (₹), used by existing pricing and payment flows.</li>
              <li>Default country: India, used by the current JUDO service configuration.</li>
            </ul>
            <p>These are not editable admin preferences in the current payment integration.</p>
          </article>
          <article class="dashboard-card settings-info-card">
            <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">DISPLAY</p><h2>Admin theme</h2></div><span class="settings-availability is-available">Saved in this browser</span></div>
            <p data-settings-theme-label></p>
            <button type="button" class="policy-secondary-button" data-settings-theme-toggle>Toggle admin theme</button>
          </article>
          <article class="dashboard-card settings-info-card">
            <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">DASHBOARD DATA</p><h2>Range and table preferences</h2></div><span class="settings-availability">Not configurable</span></div>
            <p>The dashboard currently defaults to the last 30 days. Table column and pagination preferences are not saved as account settings.</p>
          </article>
          <article class="dashboard-card settings-info-card">
            <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">BACKUPS</p><h2>Data export and recovery</h2></div><span class="settings-availability">No backup control</span></div>
            <p>No backup or restore control is offered here. The current Firebase Spark setup does not provide a verified automated backup configuration.</p>
          </article>
        </div>
      </section>
    </div>
  `;

  const unsavedMessage = root.querySelector("[data-settings-unsaved]");
  const panels = [...root.querySelectorAll("[data-settings-panel]")];
  const tabs = [...root.querySelectorAll("[data-settings-tab]")];
  const passwordForm = root.querySelector("[data-settings-password-form]");
  const passwordStatus = root.querySelector("[data-password-status]");
  const passwordSave = root.querySelector("[data-password-save]");
  const hasPasswordProvider = user?.providerData?.some((provider) => provider.providerId === "password") === true;
  const unsavedGuard = createUnsavedFormsGuard(root, "Settings", unsavedMessage);

  function activateTab(tabId, focus = false) {
    tabs.forEach((tab) => {
      const selected = tab.dataset.settingsTab === tabId;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      if (selected && focus) tab.focus();
    });
    panels.forEach((panel) => {
      panel.hidden = panel.dataset.settingsPanel !== tabId;
    });
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => activateTab(tab.dataset.settingsTab));
    tab.addEventListener("keydown", (event) => {
      let nextIndex = index;
      if (event.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
      else if (event.key === "ArrowLeft") nextIndex = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === "Home") nextIndex = 0;
      else if (event.key === "End") nextIndex = tabs.length - 1;
      else return;
      event.preventDefault();
      activateTab(tabs[nextIndex].dataset.settingsTab, true);
    });
  });

  root.querySelectorAll("[data-settings-navigate]").forEach((button) => {
    button.addEventListener("click", () => onNavigate?.(button.dataset.settingsNavigate));
  });

  const accountEmail = root.querySelector("[data-settings-account-email]");
  const accountRole = root.querySelector("[data-settings-account-role]");
  accountEmail.textContent = user?.email || "Unavailable";
  accountRole.textContent = role || "Unavailable";
  root.querySelector("[data-settings-password-unavailable]").hidden = hasPasswordProvider;
  passwordForm.hidden = !hasPasswordProvider;
  root.querySelector("[data-settings-password-reset]").hidden = !hasPasswordProvider;

  function setPasswordStatus(message, state = "info") {
    passwordStatus.textContent = message;
    passwordStatus.dataset.state = state;
  }

  passwordForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!hasPasswordProvider || !user?.email) {
      setPasswordStatus("Password change is unavailable for this sign-in provider.", "error");
      return;
    }
    const currentPassword = passwordForm.querySelector("[data-current-password]").value;
    const newPassword = passwordForm.querySelector("[data-new-password]").value;
    const confirmPassword = passwordForm.querySelector("[data-confirm-password]").value;
    if (newPassword !== confirmPassword) {
      setPasswordStatus("The new password and confirmation do not match.", "error");
      passwordForm.querySelector("[data-confirm-password]").focus();
      return;
    }
    if (newPassword === currentPassword) {
      setPasswordStatus("Choose a new password different from your current password.", "error");
      passwordForm.querySelector("[data-new-password]").focus();
      return;
    }
    if (!window.confirm("Update the password for this administrator account?")) return;

    passwordSave.disabled = true;
    setPasswordStatus("Verifying your current password…");
    try {
      const credential = EmailAuthProvider.credential(user.email, currentPassword);
      await reauthenticateWithCredential(user, credential);
      await updatePassword(user, newPassword);
      passwordForm.reset();
      passwordForm.dispatchEvent(new CustomEvent("settings:saved", { bubbles: true }));
      setPasswordStatus("Password updated securely with Firebase Authentication.", "success");
    } catch (error) {
      console.error("Could not update the administrator password.", error);
      const message = error?.code === "auth/wrong-password" || error?.code === "auth/invalid-credential"
        ? "The current password could not be verified."
        : error?.code === "auth/weak-password"
          ? "The new password does not meet Firebase Authentication requirements."
          : error?.code === "auth/requires-recent-login"
            ? "Please sign in again, then retry changing your password."
            : "Could not update the password. Check your connection and try again.";
      setPasswordStatus(message, "error");
    } finally {
      passwordSave.disabled = false;
    }
  });

  root.querySelector("[data-settings-password-reset]").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    if (!user?.email || !hasPasswordProvider) {
      setPasswordStatus("Password reset is unavailable for this sign-in provider.", "error");
      return;
    }
    if (!window.confirm(`Send password reset instructions to ${user.email}?`)) return;
    button.disabled = true;
    setPasswordStatus("Sending password reset instructions…");
    try {
      await sendPasswordResetEmail(auth, user.email);
      setPasswordStatus("If the account is eligible, password reset instructions have been sent.", "success");
    } catch (error) {
      console.error("Could not send administrator password reset email.", error);
      setPasswordStatus("Could not send password reset instructions. Check the email and try again.", "error");
    } finally {
      button.disabled = false;
    }
  });

  const themeLabel = root.querySelector("[data-settings-theme-label]");
  const themeButton = root.querySelector("#dashboard-theme-button");
  function updateThemeLabel() {
    const isLight = root.closest(".dashboard-shell")?.classList.contains("is-light-theme") === true;
    themeLabel.textContent = `The ${isLight ? "light" : "dark"} theme is saved in this browser.`;
  }
  root.querySelector("[data-settings-theme-toggle]").addEventListener("click", () => {
    themeButton?.click();
    updateThemeLabel();
  });
  updateThemeLabel();

  return { canLeave: unsavedGuard.canLeave };
}
