import {
  doc,
  getDoc,
  serverTimestamp,
  writeBatch,
} from "firebase/firestore";
import { db } from "../components/firestore.js";

const tickerSettingsId = "ticker-animation";
const preservedSettingFields = ["bannerText", "contactEmail", "instagramUrl", "tickerAnimationEnabled", "tickerText"];

function getErrorMessage(error) {
  if (error?.code === "permission-denied") {
    return "You do not have permission to change website settings.";
  }
  if (error?.code === "unavailable" || error?.code === "deadline-exceeded") {
    return "Firestore is unavailable. Check your connection and try again.";
  }
  return error instanceof Error && error.message
    ? error.message
    : "Could not update the website ticker setting.";
}

export function initializeWebsiteSettingsManagement(root, { user, role }) {
  if (!root) {
    throw new Error("The JUDO website settings panel could not be initialized.");
  }

  root.innerHTML = `
    <div class="dashboard-content website-settings-management">
      <header class="dashboard-heading">
        <div>
          <p class="dashboard-eyebrow">WEBSITE SETTINGS</p>
          <h2>Homepage ticker</h2>
          <p class="dashboard-subtitle">Edit the message and control the moving ticker on the homepage.</p>
        </div>
      </header>
      <form class="dashboard-card" data-website-ticker-form>
        <div class="dashboard-card-heading">
          <div>
            <p class="dashboard-eyebrow">HOMEPAGE TICKER</p>
            <h2>Ticker settings</h2>
          </div>
        </div>
        <label class="website-ticker-field">
          <span>Ticker message</span>
          <input type="text" data-website-ticker-text maxlength="80" required disabled>
        </label>
        <p class="website-ticker-help">Enter a message up to 80 characters. It repeats continuously across the homepage.</p>
        <label class="website-ticker-toggle">
          <input type="checkbox" data-website-ticker-toggle disabled>
          <span>Run the ticker animation</span>
        </label>
        <p class="website-ticker-help">When enabled, the ticker scrolls continuously. The public website uses reduced motion settings when a visitor has requested less animation.</p>
        <div class="settings-actions">
          <button class="dashboard-refresh" type="submit" data-website-ticker-save disabled>Save Changes</button>
          <button class="policy-secondary-button" type="button" data-website-ticker-cancel>Cancel</button>
        </div>
        <p class="payments-status" data-website-ticker-status role="status" aria-live="polite">Loading published website settings…</p>
      </form>
    </div>
  `;

  const form = root.querySelector("[data-website-ticker-form]");
  const tickerText = root.querySelector("[data-website-ticker-text]");
  const toggle = root.querySelector("[data-website-ticker-toggle]");
  const saveButton = root.querySelector("[data-website-ticker-save]");
  const cancelButton = root.querySelector("[data-website-ticker-cancel]");
  const status = root.querySelector("[data-website-ticker-status]");
  const isManager = role === "owner" || role === "admin";
  let publishedSettings = {};
  let isReady = false;

  function setStatus(message, state = "info") {
    status.textContent = message;
    status.dataset.state = state;
  }

  async function loadSettings() {
    try {
      const [snapshot, siteContentSnapshot] = await Promise.all([
        getDoc(doc(db, `publicSettings/${tickerSettingsId}`)),
        getDoc(doc(db, "publishedSiteContent/home")),
      ]);
      const data = snapshot.exists() ? snapshot.data() : {};
      if (data.tickerAnimationEnabled !== undefined && typeof data.tickerAnimationEnabled !== "boolean") {
        throw new Error("The published ticker setting is invalid. No changes were made.");
      }
      if (data.tickerText !== undefined
        && (typeof data.tickerText !== "string" || data.tickerText.length > 80)) {
        throw new Error("The published ticker message is invalid. No changes were made.");
      }

      const siteContentNotice = siteContentSnapshot.exists()
        ? siteContentSnapshot.data()?.content?.noticeText
        : undefined;
      tickerText.value = typeof data.tickerText === "string" && data.tickerText.trim()
        ? data.tickerText
        : typeof siteContentNotice === "string" && siteContentNotice.trim()
          ? siteContentNotice
          : typeof data.bannerText === "string" && data.bannerText.trim()
            ? data.bannerText
            : "JUST DO IT";
      publishedSettings = Object.fromEntries(
        preservedSettingFields
          .filter((field) => data[field] !== undefined)
          .map((field) => [field, data[field]]),
      );
      toggle.checked = data.tickerAnimationEnabled !== false;
      tickerText.defaultValue = tickerText.value;
      toggle.defaultChecked = toggle.checked;
      isReady = true;
      tickerText.disabled = !isManager;
      toggle.disabled = !isManager;
      saveButton.disabled = !isManager;
      setStatus(isManager
        ? `Ticker animation is ${toggle.checked ? "running" : "paused"}. Edit the message or animation, then save to publish.`
        : "Only owner or admin accounts can change this setting.");
    } catch (error) {
      console.error("Could not load the published JUDO ticker setting.", error);
      tickerText.disabled = true;
      toggle.disabled = true;
      saveButton.disabled = true;
      setStatus(getErrorMessage(error), "error");
    }
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!isReady) {
      setStatus("Website settings are still loading. Try again shortly.", "error");
      return;
    }
    if (!isManager || !user?.uid) {
      setStatus("Only owner or admin accounts can change this setting.", "error");
      return;
    }
    const nextTickerText = tickerText.value.trim();
    if (!nextTickerText || nextTickerText.length > 80) {
      setStatus("Enter a ticker message between 1 and 80 characters.", "error");
      tickerText.focus();
      return;
    }
    if (!window.confirm("Publish these homepage ticker changes?")) {
      setStatus("Publishing was canceled. Your edits are still unsaved.");
      return;
    }

    const buttonText = saveButton.textContent;
    saveButton.disabled = true;
    saveButton.textContent = "Publishing…";
    setStatus("Publishing the homepage ticker settings…");
    const nextSettings = {
      ...publishedSettings,
      tickerText: nextTickerText,
      tickerAnimationEnabled: toggle.checked,
      updatedAt: serverTimestamp(),
      updatedBy: user.uid,
    };
    const batch = writeBatch(db);
    batch.set(doc(db, `publicSettingsDrafts/${tickerSettingsId}`), nextSettings);
    batch.set(doc(db, `publicSettings/${tickerSettingsId}`), nextSettings);
    try {
      await batch.commit();
      publishedSettings = {
        ...publishedSettings,
        tickerText: nextTickerText,
        tickerAnimationEnabled: toggle.checked,
      };
      tickerText.defaultValue = tickerText.value;
      toggle.defaultChecked = toggle.checked;
      form.dispatchEvent(new CustomEvent("settings:saved", { bubbles: true }));
      setStatus("Ticker message and animation published. Refresh the public site to apply them.", "success");
    } catch (error) {
      console.error("Could not publish the JUDO ticker settings.", error);
      setStatus(getErrorMessage(error), "error");
    } finally {
      saveButton.textContent = buttonText;
      saveButton.disabled = !isManager || !isReady;
    }
  });

  cancelButton.addEventListener("click", () => {
    form.reset();
    setStatus("Unsaved ticker changes were canceled.");
  });

  void loadSettings();
}
