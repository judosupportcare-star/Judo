import { initializeCustomerNotificationManagement } from "./customer-notification-management.js";
import { initializeWebsiteSettingsManagement } from "./website-settings-management.js";
import { createUnsavedFormsGuard } from "./unsaved-forms.js";

export function initializeCommunicationsManagement(root, { user, role, initialSection = "communications" }) {
  if (!root) {
    throw new Error("The JUDO Communication & Announcements page could not be initialized.");
  }

  const canManageMarketing = role === "owner" || role === "admin";
  root.innerHTML = `
    <div class="dashboard-content communications-management">
      <header class="dashboard-heading">
        <div>
          <p class="dashboard-eyebrow">JUDO ADMINISTRATION</p>
          <h1>Communication &amp; Announcements</h1>
          <p class="dashboard-subtitle">Manage announcements, customer notifications, and email.</p>
        </div>
      </header>
      <p class="settings-unsaved" data-communications-unsaved role="status" hidden>Unsaved changes. Save or cancel them before leaving Communication &amp; Announcements.</p>
      <nav class="marketing-tabs communications-tabs" role="tablist" aria-label="Communication &amp; Announcements sections">
        <button type="button" role="tab" id="communications-content-tab" aria-selected="true" aria-controls="communications-content-panel" data-communications-tab="communications">Communication &amp; Announcements</button>
        ${canManageMarketing ? '<button type="button" role="tab" id="communications-marketing-tab" aria-selected="false" aria-controls="communications-marketing-panel" tabindex="-1" data-communications-tab="marketing">E-MAIL</button>' : ""}
      </nav>
      <section id="communications-content-panel" role="tabpanel" aria-labelledby="communications-content-tab" data-communications-panel="communications">
        <div class="communications-sections">
          <section data-communications-ticker></section>
          <section data-communications-notifications></section>
        </div>
      </section>
      ${canManageMarketing ? '<section id="communications-marketing-panel" role="tabpanel" aria-labelledby="communications-marketing-tab" data-communications-panel="marketing" hidden></section>' : ""}
    </div>
  `;

  initializeWebsiteSettingsManagement(root.querySelector("[data-communications-ticker]"), { user, role });
  initializeCustomerNotificationManagement(root.querySelector("[data-communications-notifications]"), { user, role });

  const tabs = [...root.querySelectorAll("[data-communications-tab]")];
  const panels = [...root.querySelectorAll("[data-communications-panel]")];
  let activeSection = "communications";
  let marketingCanLeave = () => true;
  let marketingInitialized = false;
  let marketingInitializationPromise = null;

  function loadMarketing() {
    if (marketingInitialized || marketingInitializationPromise) return;
    const panel = root.querySelector('[data-communications-panel="marketing"]');
    panel.innerHTML = '<p class="payments-status" role="status">Loading Marketing…</p>';
    marketingInitializationPromise = import("./marketing-management.js")
      .then(({ initializeMarketingManagement }) => {
        const marketingModule = initializeMarketingManagement(panel, {
          user,
          role,
        });
        marketingCanLeave = marketingModule.canLeave;
        marketingInitialized = true;
      })
      .catch((error) => {
        console.error("Could not initialize JUDO Marketing.", error);
        panel.innerHTML = `
          <section class="dashboard-error">
            <h2>Email could not be loaded</h2>
            <p>Retry loading Email Management. No Marketing data was changed.</p>
            <button type="button" class="dashboard-refresh" data-marketing-load-retry>Retry</button>
          </section>
        `;
        panel.querySelector("[data-marketing-load-retry]").addEventListener("click", loadMarketing);
      })
      .finally(() => {
        marketingInitializationPromise = null;
      });
  }

  function activateSection(section, focus = false) {
    const currentTab = tabs.find((tab) => tab.getAttribute("aria-selected") === "true");
    if (currentTab?.dataset.communicationsTab === section) return;
    if (activeSection === "marketing" && !marketingCanLeave()) return;

    const selectedTab = tabs.find((tab) => tab.dataset.communicationsTab === section);
    if (!selectedTab) return;
    activeSection = section;
    tabs.forEach((tab) => {
      const selected = tab === selectedTab;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
    });
    panels.forEach((panel) => {
      panel.hidden = panel.dataset.communicationsPanel !== section;
    });
    if (focus) selectedTab.focus();
    if (section === "marketing") loadMarketing();
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => activateSection(tab.dataset.communicationsTab));
    tab.addEventListener("keydown", (event) => {
      let nextIndex = index;
      if (event.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
      else if (event.key === "ArrowLeft") nextIndex = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === "Home") nextIndex = 0;
      else if (event.key === "End") nextIndex = tabs.length - 1;
      else return;
      event.preventDefault();
      activateSection(tabs[nextIndex].dataset.communicationsTab, true);
    });
  });
  if (initialSection === "marketing") {
    activateSection("marketing");
  }

  const unsavedGuard = createUnsavedFormsGuard(
    root,
    "Communication & Announcements",
    root.querySelector("[data-communications-unsaved]"),
  );
  return {
    canLeave() {
      return unsavedGuard.canLeave() && (activeSection !== "marketing" || marketingCanLeave());
    },
  };
}
