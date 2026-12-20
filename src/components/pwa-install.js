const dismissedKey = "judo.pwa.install-dismissed.v1";
const installedKey = "judo.pwa.installed.v1";

export function pwaInstallDialogMarkup() {
  return `
    <dialog class="pwa-install-dialog" data-pwa-install-dialog aria-labelledby="pwa-install-title">
      <section class="pwa-install-panel">
        <button class="pwa-install-close" type="button" data-pwa-install-dismiss aria-label="Close install prompt">×</button>
        <img class="pwa-install-icon" src="/icons/judo-192.png" alt="" width="72" height="72">
        <p class="eyebrow"><span class="eyebrow-dot"></span> JUDO / TAKE IT WITH YOU</p>
        <h2 id="pwa-install-title">Make room for<br><em>more JUDO.</em></h2>
        <p class="pwa-install-copy">Install JUDO for a quick, full-screen way to get back to your games. Your subscription stays protected by your account.</p>
        <ol class="pwa-install-steps" data-pwa-install-steps hidden>
          <li>In Safari, tap the <strong>Share</strong> button.</li>
          <li>Select <strong>Add to Home Screen</strong>.</li>
          <li>Tap <strong>Add</strong>.</li>
        </ol>
        <p class="pwa-install-status" data-pwa-install-status role="status" aria-live="polite"></p>
        <div class="pwa-install-actions">
          <button class="buy-now-button" type="button" data-pwa-install-action>Install App</button>
          <button class="room-back-button" type="button" data-pwa-install-dismiss>Not Now</button>
        </div>
      </section>
    </dialog>
  `;
}

export async function registerJudoServiceWorker() {
  if (!window.isSecureContext || !("serviceWorker" in navigator)) {
    return null;
  }
  try {
    const registration = await navigator.serviceWorker.register("/service-worker.js", {
      scope: "/",
      updateViaCache: "none",
    });
    try {
      await registration.update();
    } catch (error) {
      console.warn("Could not check for a JUDO offline app update.", error);
    }
    return registration;
  } catch (error) {
    console.error("Could not register the JUDO offline app service worker.", error);
    return null;
  }
}

export async function registerJudoAdminServiceWorker() {
  if (!window.isSecureContext || !("serviceWorker" in navigator)) {
    return null;
  }
  try {
    const registration = await navigator.serviceWorker.register("/admin-service-worker.js", {
      scope: "/admin.html",
      updateViaCache: "none",
    });
    try {
      await registration.update();
    } catch (error) {
      console.warn("Could not check for a JUDO Admin offline app update.", error);
    }
    return registration;
  } catch (error) {
    console.error("Could not register the JUDO Admin offline app service worker.", error);
    return null;
  }
}

export function adminPwaInstallDialogMarkup() {
  return `
    <dialog class="admin-pwa-install-dialog" data-admin-pwa-install-dialog aria-labelledby="admin-pwa-install-title">
      <section class="admin-pwa-install-panel">
        <button class="admin-pwa-install-close" type="button" data-admin-pwa-install-dismiss aria-label="Close install prompt">×</button>
        <img src="/icons/judo-admin-192.png" alt="" width="64" height="64">
        <p class="admin-kicker">JUDO / ADMIN APP</p>
        <h2 id="admin-pwa-install-title">Your dashboard.<br><span>Always at hand.</span></h2>
        <p class="admin-pwa-install-copy">Install the JUDO Admin dashboard for quick, full-screen access. Your secure administrator sign-in is still required.</p>
        <ol class="admin-pwa-install-steps" data-admin-pwa-install-steps hidden>
          <li>In Safari, tap the <strong>Share</strong> button.</li>
          <li>Select <strong>Add to Home Screen</strong>.</li>
          <li>Tap <strong>Add</strong>.</li>
        </ol>
        <p class="admin-pwa-install-status" data-admin-pwa-install-status role="status" aria-live="polite"></p>
        <div class="admin-pwa-install-actions">
          <button class="admin-button" type="button" data-admin-pwa-install-action>Install Admin App</button>
          <button class="admin-link-button" type="button" data-admin-pwa-install-dismiss>Not now</button>
        </div>
      </section>
    </dialog>
  `;
}

export function initializeAdminPwaInstallExperience(root) {
  const dialog = document.querySelector("[data-admin-pwa-install-dialog]");
  const installButton = dialog?.querySelector("[data-admin-pwa-install-action]");
  const dismissButtons = dialog ? [...dialog.querySelectorAll("[data-admin-pwa-install-dismiss]")] : [];
  const instructions = dialog?.querySelector("[data-admin-pwa-install-steps]");
  const status = dialog?.querySelector("[data-admin-pwa-install-status]");

  if (!root || !dialog || !installButton || dismissButtons.length !== 2 || !instructions || !status) {
    throw new Error("The JUDO Admin install prompt could not be initialized.");
  }

  let deferredInstallPrompt = null;
  const installedKey = "judo.admin.pwa.installed.v1";
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isInstalled = () => {
    try {
      return navigator.standalone === true
        || window.matchMedia("(display-mode: standalone)").matches
        || localStorage.getItem(installedKey) === "true";
    } catch (error) {
      console.warn("Could not detect the JUDO Admin installed-app state.", error);
      return navigator.standalone === true
        || window.matchMedia("(display-mode: standalone)").matches;
    }
  };
  const saveInstalledState = () => {
    try {
      localStorage.setItem(installedKey, "true");
    } catch (error) {
      console.warn("Could not save the JUDO Admin installed-app state.", error);
    }
  };
  const installTriggers = () => [...root.querySelectorAll("[data-admin-pwa-install]")];

  function updateInstallTriggers() {
    const installed = isInstalled();
    installTriggers().forEach((trigger) => {
      trigger.hidden = installed;
    });
  }

  function renderInstructions(forIos) {
    const steps = forIos
      ? [
          ["In Safari, tap the ", "Share", " button."],
          ["Select ", "Add to Home Screen", "."],
          ["Tap ", "Add", "."],
        ]
      : [
          ["Open your browser menu."],
          ["Choose ", "Install app", " or ", "Add to Home Screen", "."],
        ];
    instructions.replaceChildren();
    steps.forEach((parts) => {
      const item = document.createElement("li");
      for (let index = 0; index < parts.length; index += 1) {
        const part = parts[index];
        if (index % 2 === 1) {
          const strong = document.createElement("strong");
          strong.textContent = part;
          item.append(strong);
        } else {
          item.append(document.createTextNode(part));
        }
      }
      instructions.append(item);
    });
  }

  root.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const trigger = event.target.closest("[data-admin-pwa-install]");
    if (!trigger) return;
    if (isInstalled()) {
      updateInstallTriggers();
      return;
    }
    instructions.hidden = true;
    status.textContent = "";
    installButton.textContent = isIos ? "Show Install Steps" : "Install Admin App";
    dialog.showModal();
  });

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
  });

  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    saveInstalledState();
    updateInstallTriggers();
    if (dialog.open) dialog.close();
  });

  installButton.addEventListener("click", async () => {
    if (isIos) {
      renderInstructions(true);
      instructions.hidden = false;
      status.textContent = "In Safari, use Share, choose Add to Home Screen, then tap Add.";
      return;
    }
    if (!deferredInstallPrompt) {
      renderInstructions(false);
      instructions.hidden = false;
      status.textContent = "Use your browser menu to install JUDO Admin or add it to your Home Screen.";
      return;
    }

    const installPrompt = deferredInstallPrompt;
    deferredInstallPrompt = null;
    installButton.disabled = true;
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice?.outcome === "accepted") {
        saveInstalledState();
        updateInstallTriggers();
        dialog.close();
      } else {
        status.textContent = "Installation was canceled. You can try again whenever you're ready.";
      }
    } catch (error) {
      console.error("The browser could not start JUDO Admin installation.", error);
      renderInstructions(false);
      instructions.hidden = false;
      status.textContent = "The browser could not start installation. Use the browser menu to install JUDO Admin.";
    } finally {
      installButton.disabled = false;
    }
  });

  dismissButtons.forEach((button) => button.addEventListener("click", () => dialog.close()));
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  updateInstallTriggers();

  return { updateInstallTriggers };
}

export function initializePwaInstallExperience() {
  const dialog = document.querySelector("[data-pwa-install-dialog]");
  const installButton = dialog?.querySelector("[data-pwa-install-action]");
  const dismissButtons = dialog ? [...dialog.querySelectorAll("[data-pwa-install-dismiss]")] : [];
  const instructions = dialog?.querySelector("[data-pwa-install-steps]");
  const status = dialog?.querySelector("[data-pwa-install-status]");

  if (!dialog || !installButton || dismissButtons.length !== 2 || !instructions || !status) {
    throw new Error("The JUDO install prompt could not be initialized.");
  }

  let deferredInstallPrompt = null;
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const readPreference = (key) => {
    try {
      return localStorage.getItem(key);
    } catch (error) {
      console.warn("Could not read the JUDO app-install preference.", error);
      return null;
    }
  };
  const savePreference = (key) => {
    try {
      localStorage.setItem(key, "true");
    } catch (error) {
      console.warn("Could not save the JUDO app-install preference.", error);
    }
  };
  const isInstalled = () => {
    try {
      return navigator.standalone === true
        || window.matchMedia("(display-mode: standalone)").matches
        || readPreference(installedKey) === "true";
    } catch (error) {
      console.warn("Could not detect the JUDO installed-app state.", error);
      return navigator.standalone === true;
    }
  };

  function renderInstructions(forIos) {
    const steps = forIos
      ? [
          ["In Safari, tap the ", "Share", " button."],
          ["Select ", "Add to Home Screen", "."],
          ["Tap ", "Add", "."],
        ]
      : [
          ["Open your browser menu."],
          ["Choose ", "Install app", " or ", "Add to Home Screen", "."],
        ];
    instructions.replaceChildren();
    steps.forEach((parts) => {
      const item = document.createElement("li");
      for (let index = 0; index < parts.length; index += 1) {
        const part = parts[index];
        if (index % 2 === 1) {
          const strong = document.createElement("strong");
          strong.textContent = part;
          item.append(strong);
        } else {
          item.append(document.createTextNode(part));
        }
      }
      instructions.append(item);
    });
  }

  void registerJudoServiceWorker();

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
  });

  window.addEventListener("appinstalled", () => {
    savePreference(installedKey);
    if (dialog.open) dialog.close();
  });

  function dismiss() {
    savePreference(dismissedKey);
    if (dialog.open) dialog.close();
  }

  function showInstallDialog() {
    const installed = isInstalled();
    renderInstructions(isIos);
    instructions.hidden = installed || !isIos;
    status.textContent = installed
      ? "JUDO is already installed on this device."
      : isIos
        ? "Add JUDO from Safari's Share menu to install it on your iPhone."
        : "";
    installButton.textContent = installed ? "Already Installed" : isIos ? "Show Install Steps" : "Install App";
    installButton.disabled = installed;
    dialog.showModal();
  }

  function showAfterAccountVerification() {
    if (isInstalled() || readPreference(dismissedKey) === "true") {
      return false;
    }

    showInstallDialog();
    return true;
  }

  function showFromAccountMenu() {
    showInstallDialog();
    return true;
  }

  installButton.addEventListener("click", async () => {
    if (isIos) {
      instructions.hidden = false;
      status.textContent = "In Safari, use Share, choose Add to Home Screen, then tap Add.";
      return;
    }
    if (!deferredInstallPrompt) {
      status.textContent = "Open your browser menu and choose Install app or Add to Home Screen.";
      renderInstructions(false);
      instructions.hidden = false;
      return;
    }

    const installPrompt = deferredInstallPrompt;
    deferredInstallPrompt = null;
    installButton.disabled = true;
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice?.outcome === "accepted") {
        savePreference(installedKey);
        dialog.close();
      } else {
        dismiss();
      }
    } catch (error) {
      console.error("The browser could not start JUDO app installation.", error);
      status.textContent = "The browser could not start installation. Use the browser menu to add JUDO.";
    } finally {
      installButton.disabled = false;
    }
  });

  dismissButtons.forEach((button) => button.addEventListener("click", dismiss));
  dialog.addEventListener("cancel", () => {
    savePreference(dismissedKey);
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dismiss();
  });

  return { showAfterAccountVerification, showFromAccountMenu };
}
