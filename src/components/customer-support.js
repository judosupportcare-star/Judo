import { getIdToken, onAuthStateChanged } from "firebase/auth";
import { getCustomerAuth } from "./firebase.js";
import { getCustomerIdentityEndpoint, isCustomerSessionVerified } from "./customer-auth.js";

const customerIdentityPath = "/v1/customer/identity";
const supportMessagesPath = "/v1/customer/support-messages";

function getSupportMessagesEndpoint() {
  const identityEndpoint = getCustomerIdentityEndpoint();
  if (typeof identityEndpoint !== "string" || !identityEndpoint.endsWith(customerIdentityPath)) {
    throw new Error("The JUDO support form is not configured.");
  }
  return `${identityEndpoint.slice(0, -customerIdentityPath.length)}${supportMessagesPath}`;
}

export function initializeCustomerSupportForms() {
  const forms = [...document.querySelectorAll("[data-customer-support-form]")];
  if (forms.length !== 1) {
    throw new Error("JUDO support forms could not be initialized.");
  }

  for (const form of forms) {
    const status = form.querySelector("[data-customer-support-status]");
    const submitButton = form.querySelector("[data-customer-support-submit]");
    const emailInput = form.querySelector('[name="customerEmail"]');
    const nameInput = form.querySelector('[name="customerName"]');
    const categoryInput = form.querySelector('[name="category"]');
    if (!status || !submitButton || !emailInput || !nameInput || !categoryInput) {
      throw new Error("JUDO support form controls could not be initialized.");
    }

    const auth = getCustomerAuth();
    onAuthStateChanged(auth, (user) => {
      if (!isCustomerSessionVerified(user)) return;
      if (!emailInput.value) emailInput.value = user.email || "";
      if (!nameInput.value) nameInput.value = user.displayName || "";
    });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const formData = new FormData(form);
      const customerName = String(formData.get("customerName") ?? "").trim();
      const customerEmail = String(formData.get("customerEmail") ?? "").trim();
      const category = String(formData.get("category") ?? "");
      const subject = String(formData.get("subject") ?? "").trim();
      const message = String(formData.get("message") ?? "").trim();
      if (!customerName || customerName.length > 120) {
        status.textContent = "Enter your name so JUDO Support can identify your request.";
        nameInput.focus();
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail) || customerEmail.length > 254) {
        status.textContent = "Enter a valid email address so JUDO Support can reply.";
        emailInput.focus();
        return;
      }
      if (!["account", "subscription", "payment", "game", "technical", "other"].includes(category)
        || !subject || subject.length > 120 || !message || message.length > 4_000) {
        status.textContent = "Enter a category, subject, and message.";
        return;
      }

      submitButton.disabled = true;
      status.textContent = "Sending your message...";
      try {
        const user = auth.currentUser;
        const headers = { "content-type": "application/json" };
        if (isCustomerSessionVerified(user)) {
          headers.authorization = `Bearer ${await getIdToken(user)}`;
        }
        const response = await fetch(getSupportMessagesEndpoint(), {
          method: "POST",
          cache: "no-store",
          credentials: "omit",
          headers,
          body: JSON.stringify({ customerName, customerEmail, category, subject, message }),
        });
        let result;
        try {
          result = await response.json();
        } catch {
          throw new Error("The JUDO support service returned an invalid response.");
        }
        if (!response.ok) {
          throw new Error(result?.error || "Your message could not be sent.");
        }
        form.reset();
        if (isCustomerSessionVerified(auth.currentUser)) {
          nameInput.value = auth.currentUser.displayName || "";
          emailInput.value = auth.currentUser.email || "";
        }
        status.textContent = `Your support request was submitted${result?.customerEmail ? ` for ${result.customerEmail}` : ""}.`;
      } catch (error) {
        console.error("Could not submit a JUDO support message.", error);
        status.textContent = error instanceof Error ? error.message : "Your message could not be sent.";
      } finally {
        submitButton.disabled = false;
      }
    });
  }
}
