export function initializeMarketingManagement(root, { user, role }) {
  if (!root) {
    throw new Error("The JUDO Marketing page could not be initialized.");
  }
  if (role !== "owner" && role !== "admin") {
    root.innerHTML = `
      <section class="dashboard-placeholder">
        <p class="dashboard-eyebrow">JUDO ADMINISTRATION</p>
        <h1>Marketing access restricted</h1>
        <p>Only owner and admin accounts can manage Marketing.</p>
      </section>
    `;
    return { canLeave: () => true };
  }

  root.innerHTML = `
    <div class="dashboard-content marketing-management">
      <header class="dashboard-heading">
        <div>
          <p class="dashboard-eyebrow">JUDO ADMINISTRATION</p>
          <h1>Email</h1>
          <p class="dashboard-subtitle">Manage email templates and campaign drafts.</p>
        </div>
      </header>
      <section data-marketing-email-panel></section>
    </div>
  `;

  const panel = root.querySelector("[data-marketing-email-panel]");
  let canLeaveEmailManagement = () => true;
  let initialized = false;
  let initializationPromise = null;

  function showEmailManagementError() {
    panel.innerHTML = `
      <section class="dashboard-error">
        <h2>Email Management could not be loaded</h2>
        <p>Retry loading this section. No email data was changed.</p>
        <button type="button" class="dashboard-refresh" data-marketing-email-retry>Retry</button>
      </section>
    `;
    panel.querySelector("[data-marketing-email-retry]").addEventListener("click", () => {
      void loadEmailManagement();
    });
  }

  function loadEmailManagement() {
    if (initialized || initializationPromise) return initializationPromise;
    panel.innerHTML = '<p class="payments-status" role="status">Loading Email Management…</p>';
    initializationPromise = import("./email-management.js")
      .then(({ initializeEmailManagement }) => {
        const result = initializeEmailManagement(panel, { user, role });
        canLeaveEmailManagement = result?.canLeave || (() => true);
        initialized = true;
      })
      .catch((error) => {
        console.error("Could not initialize JUDO Email Management.", error);
        showEmailManagementError();
      })
      .finally(() => {
        initializationPromise = null;
      });
    return initializationPromise;
  }

  void loadEmailManagement();
  return {
    canLeave: () => canLeaveEmailManagement(),
  };
}
