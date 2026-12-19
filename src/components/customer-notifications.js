import { getIdToken, onAuthStateChanged } from "firebase/auth";
import { getCustomerAuth } from "./firebase.js";
import { getCustomerIdentityEndpoint, isCustomerSessionVerified } from "./customer-auth.js";

function getApiBase() {
  const identityEndpoint = getCustomerIdentityEndpoint();
  return identityEndpoint.slice(0, -"/v1/customer/identity".length);
}

function formatCreatedAt(value) {
  if (!Number.isFinite(value)) return "Recently";
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(new Date(value));
}

export function initializeCustomerNotifications() {
  const menuButton = document.querySelector("[data-account-menu-notifications]");
  const countBadge = document.querySelector("[data-account-menu-notification-count]");
  const accountMenu = document.querySelector("[data-account-menu]");
  if (!menuButton || !countBadge || !accountMenu) {
    throw new Error("The JUDO customer account menu is missing its notification entry.");
  }

  const dialog = document.createElement("dialog");
  dialog.className = "customer-notifications-dialog";
  dialog.setAttribute("aria-labelledby", "customer-notifications-heading");
  dialog.innerHTML = `
    <section class="customer-notifications-panel">
      <button class="customer-notifications-close" type="button" data-customer-notifications-close aria-label="Close notifications">×</button>
      <p class="customer-notifications-eyebrow">JUDO ACCOUNT</p>
      <h2 id="customer-notifications-heading">Notifications</h2>
      <p class="customer-notifications-status" data-customer-notifications-status role="status" aria-live="polite"></p>
      <div class="customer-notifications-list" data-customer-notifications-list></div>
    </section>
  `;
  document.body.append(dialog);
  const status = dialog.querySelector("[data-customer-notifications-status]");
  const list = dialog.querySelector("[data-customer-notifications-list]");
  const auth = getCustomerAuth();
  let currentUser = null;
  let requestNumber = 0;

  function setStatus(message, state = "") {
    status.textContent = message;
    status.dataset.state = state;
  }

  async function request(user, method = "GET", payload) {
    const token = await getIdToken(user, true);
    const headers = { authorization: `Bearer ${token}` };
    if (payload) headers["content-type"] = "application/json";
    const response = await fetch(`${getApiBase()}/v1/customer/notifications`, {
      method,
      headers,
      body: payload ? JSON.stringify(payload) : undefined,
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Customer notifications are temporarily unavailable.");
    return result;
  }

  function updateCount(count) {
    if (!currentUser) {
      menuButton.hidden = true;
      countBadge.hidden = true;
      return;
    }
    menuButton.hidden = false;
    countBadge.hidden = count < 1;
    countBadge.textContent = count > 99 ? "99+" : String(count);
    menuButton.setAttribute("aria-label", count > 0
      ? `Notifications, ${count} unread`
      : "Notifications");
  }

  function renderNotifications(notifications) {
    list.replaceChildren();
    if (notifications.length === 0) {
      const empty = document.createElement("p");
      empty.className = "customer-notifications-empty";
      empty.textContent = "You're all caught up. No notifications yet.";
      list.append(empty);
      updateCount(0);
      return;
    }

    for (const notification of notifications) {
      const item = document.createElement("article");
      item.className = `customer-notification-item${notification.read_at_ms === null ? " is-unread" : ""}`;
      const heading = document.createElement("h3");
      heading.textContent = notification.title;
      const type = document.createElement("span");
      type.className = "customer-notification-type";
      type.textContent = notification.notification_type.replaceAll("_", " ");
      const message = document.createElement("p");
      message.textContent = notification.message;
      const time = document.createElement("time");
      time.dateTime = new Date(notification.created_at_ms).toISOString();
      time.textContent = formatCreatedAt(notification.created_at_ms);
      item.append(heading, type, message, time);
      list.append(item);
    }
    updateCount(notifications.filter((notification) => notification.read_at_ms === null).length);
  }

  async function refreshUnreadCount() {
    const user = currentUser;
    if (!user || !isCustomerSessionVerified(user)) {
      updateCount(0);
      return;
    }
    try {
      const result = await request(user);
      if (currentUser?.uid !== user.uid || !Array.isArray(result.notifications)) return;
      updateCount(result.notifications.filter((notification) => notification.read_at_ms === null).length);
    } catch (error) {
      console.error("Could not load the JUDO customer notification count.", error);
    }
  }

  async function loadInbox() {
    const user = currentUser;
    const currentRequest = ++requestNumber;
    if (!user) {
      setStatus("Sign in to view your notifications.", "error");
      return;
    }
    if (!isCustomerSessionVerified(user)) {
      setStatus("Verify your email address to view customer notifications.", "error");
      list.replaceChildren();
      return;
    }
    list.replaceChildren();
    setStatus("Loading your notifications…");
    try {
      const result = await request(user);
      if (currentRequest !== requestNumber || currentUser?.uid !== user.uid) return;
      if (!Array.isArray(result.notifications)) {
        throw new Error("The notification inbox returned an invalid response.");
      }
      const unreadIds = result.notifications
        .filter((notification) => notification.read_at_ms === null)
        .map((notification) => notification.id);
      if (unreadIds.length > 0) {
        await request(user, "POST", { notificationIds: unreadIds });
        result.notifications.forEach((notification) => {
          if (unreadIds.includes(notification.id)) {
            notification.read_at_ms = Date.now();
          }
        });
      }
      if (currentRequest !== requestNumber || currentUser?.uid !== user.uid) return;
      renderNotifications(result.notifications);
      setStatus(result.notifications.length ? "Your notifications" : "No new notifications.");
    } catch (error) {
      if (currentRequest !== requestNumber) return;
      setStatus(error instanceof Error ? error.message : "Could not load your notifications.", "error");
    }
  }

  menuButton.addEventListener("click", () => {
    accountMenu.hidden = true;
    document.querySelector("[data-nav-account]")?.setAttribute("aria-expanded", "false");
    dialog.showModal();
    void loadInbox();
  });
  dialog.querySelectorAll("[data-customer-notifications-close]").forEach((button) => {
    button.addEventListener("click", () => dialog.close());
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });

  onAuthStateChanged(auth, (user) => {
    currentUser = user;
    updateCount(0);
    if (user) void refreshUnreadCount();
    if (!user && dialog.open) dialog.close();
  }, (error) => {
    console.error("Could not observe JUDO customer notification sign-in state.", error);
    currentUser = null;
    updateCount(0);
  });
}
