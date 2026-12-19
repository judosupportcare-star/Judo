import { getIdToken } from "firebase/auth";
import { getCustomerIdentityEndpoint } from "../components/customer-auth.js";

const currencyFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
});

function getEndpoint() {
  const identityEndpoint = getCustomerIdentityEndpoint();
  return `${identityEndpoint.slice(0, -"/v1/customer/identity".length)}/v1/admin/plans`;
}

function getFreeTrialEndpoint() {
  const identityEndpoint = getCustomerIdentityEndpoint();
  return `${identityEndpoint.slice(0, -"/v1/customer/identity".length)}/v1/admin/free-trial`;
}

export function initializeSubscriptionPlanManagement(root, { user, role }) {
  root.innerHTML = `
    <div class="dashboard-content subscriptions-management">
      <header class="dashboard-heading">      <div><p class="dashboard-eyebrow">CUSTOMER ACCESS</p><h1>Subscription Plans</h1><p class="dashboard-subtitle">Updates to the Monthly, Quarterly, and Yearly plans appear on the customer website and apply to new checkouts. Set player limits and Penalty Card access for each plan; existing payment orders keep their original price and duration.</p></div></header>
      <p class="payments-status" data-plans-status role="status"></p>
      <section class="dashboard-card">
        <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">PLANS</p><h2>Plan catalogue</h2></div><button class="dashboard-refresh" type="button" data-plan-new>Add plan</button></div>
        <p class="dashboard-data-note">Only the existing Monthly, Quarterly, and Yearly plan IDs can be purchased. Custom plan IDs are retained for admin previews only. Archived plans stay available in historical records.</p>
        <div class="dashboard-table-wrap"><table class="dashboard-table"><thead><tr><th>Plan</th><th>Price</th><th>Duration</th><th>Max players</th><th>Penalty Cards</th><th>Status</th><th>History</th><th>Updated</th><th>Action</th></tr></thead><tbody data-plans-body></tbody></table></div>
      </section>
      <section class="dashboard-card free-trial-penalty-access" aria-labelledby="free-trial-penalty-access-title">
        <div class="dashboard-card-heading">
          <div><p class="dashboard-eyebrow">TRIAL PLAN</p><h2 id="free-trial-penalty-access-title">Free Trial Penalty Card access</h2></div>
          <button type="button" class="policy-secondary-button" data-free-trial-access-refresh>Refresh</button>
        </div>
        <p class="dashboard-data-note">Configure Penalty Card access for free-trial players independently from paid plans. Trial availability and Truth/Dare card selection remain under Games → Trial Game Cards.</p>
        <div class="payments-filters free-trial-penalty-access-fields">
          <label class="payments-filter-field"><span>Penalty Card access</span><select data-free-trial-penalty-enabled><option value="enabled">Included</option><option value="disabled">Disabled</option></select></label>
          <label class="payments-filter-field"><span>When disabled</span><select data-free-trial-penalty-restriction><option value="upgrade">Not included in this plan — show upgrade message</option><option value="temporary">Temporarily unavailable — show temporary message</option></select></label>
        </div>
        <div class="free-trial-penalty-access-actions">
          <p class="payments-status" data-free-trial-access-status role="status" aria-live="polite">Loading Free Trial access…</p>
          <button type="button" class="dashboard-refresh" data-free-trial-access-save disabled>Save Free Trial access</button>
        </div>
      </section>
      <section class="dashboard-card plan-preview-card" aria-labelledby="plan-preview-title">
        <div class="dashboard-card-heading"><div><p class="dashboard-eyebrow">CUSTOMER WEBSITE PREVIEW</p><h2 id="plan-preview-title">Subscription cards</h2></div></div>
        <div class="subscription-plan-preview" data-plan-preview></div>
      </section>
      <dialog class="customer-profile-dialog" data-plan-dialog>
        <form class="customer-profile-panel plan-editor-panel" data-plan-form>
          <header class="plan-editor-header">
            <div>
              <p class="dashboard-eyebrow">PLAN EDITOR</p>
              <h2 data-plan-title>New plan</h2>
            </div>
            <button class="policy-dialog-close" type="button" data-plan-close aria-label="Close plan editor">×</button>
          </header>
          <div class="plan-editor-body">
          <div class="payments-filters plan-editor-fields">
            <label class="payments-filter-field"><span>Plan ID</span><input name="id" maxlength="64" required pattern="[A-Za-z0-9_-]{1,64}" placeholder="monthly"></label>
            <label class="payments-filter-field"><span>Name</span><input name="name" maxlength="80" required></label>
            <label class="payments-filter-field"><span>Price (INR)</span><input name="price" type="number" min="0" max="100000000" step="1" required></label>
            <label class="payments-filter-field"><span>Duration (months)</span><input name="duration" type="number" min="1" max="120" required></label>
            <label class="payments-filter-field"><span>Display order</span><input name="displayOrder" type="number" min="0" max="1000" value="0"></label>
            <label class="payments-filter-field"><span>Status</span><select name="active"><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
            <label class="payments-filter-field"><span>Maximum players (up to 20)</span><input name="maxPlayers" type="number" min="2" max="20" step="1" value="8" required></label>
            <label class="payments-filter-field"><span>Badge</span><input name="badge" maxlength="80"></label>
            <div class="plan-penalty-access-fields">
              <label class="payments-filter-field"><span>Penalty Card access</span><select name="penaltyCardsEnabled"><option value="enabled">Included</option><option value="disabled">Disabled</option></select></label>
              <label class="payments-filter-field"><span>When disabled</span><select name="penaltyCardsRestriction"><option value="upgrade">Not included in this plan — show upgrade message</option><option value="temporary">Temporarily unavailable — show temporary message</option></select></label>
            </div>
            <label class="payments-filter-field"><span>Description</span><textarea name="description" maxlength="500"></textarea></label>
            <label class="payments-filter-field"><span>Features (one per line)</span><textarea name="features" maxlength="4000"></textarea></label>
          </div>
          </div>
          <footer class="plan-editor-actions">
            <button class="policy-secondary-button" type="button" data-plan-cancel>Cancel</button>
            <button class="dashboard-refresh" type="submit">Save plan</button>
          </footer>
        </form>
      </dialog>
    </div>
  `;

  const body = root.querySelector("[data-plans-body]");
  const status = root.querySelector("[data-plans-status]");
  const dialog = root.querySelector("[data-plan-dialog]");
  const form = root.querySelector("[data-plan-form]");
  const cancelButton = root.querySelector("[data-plan-cancel]");
  const freeTrialPenaltyAccessInput = root.querySelector("[data-free-trial-penalty-enabled]");
  const freeTrialPenaltyRestrictionInput = root.querySelector("[data-free-trial-penalty-restriction]");
  const freeTrialAccessStatus = root.querySelector("[data-free-trial-access-status]");
  const freeTrialAccessSaveButton = root.querySelector("[data-free-trial-access-save]");
  const freeTrialAccessRefreshButton = root.querySelector("[data-free-trial-access-refresh]");
  const isManager = role === "owner" || role === "admin";
  freeTrialPenaltyAccessInput.disabled = true;
  freeTrialPenaltyRestrictionInput.disabled = true;
  let plans = [];

  async function request(method, payload, endpoint = getEndpoint()) {
    if (!user) throw new Error("Administrator sign-in is required.");
    if (role !== "owner" && role !== "admin") throw new Error("Only owner or admin accounts can manage plans.");
    const token = await getIdToken(user, true);
    const response = await fetch(endpoint, {
      method,
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: payload ? JSON.stringify(payload) : undefined,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Plan request failed.");
    return result;
  }

  function formatDate(value) {
    const date = new Date(String(value).includes("T") ? value : `${String(value).replace(" ", "T")}Z`);
    return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(date) : "—";
  }

  async function load() {
    status.textContent = "Loading plans...";
    try {
      const result = await request("GET");
      plans = result.plans;
      body.replaceChildren();
      const preview = root.querySelector("[data-plan-preview]");
      preview.replaceChildren();
      for (const plan of plans) {
        const features = (() => {
          try { return JSON.parse(plan.features_json || "[]"); } catch { return []; }
        })();
        const historyTypes = [
          Number(plan.purchase_count) > 0 && "purchases",
          Number(plan.has_orders) > 0 && "orders",
          Number(plan.has_payments) > 0 && "payments",
          Number(plan.has_entitlements) > 0 && "subscriptions",
          Number(plan.has_refunds) > 0 && "refunds",
        ].filter(Boolean);
        const row = document.createElement("tr");
        const values = [
          plan.name,
          currencyFormatter.format(plan.price_paise / 100),
          `${plan.duration_months} month${plan.duration_months === 1 ? "" : "s"}`,
          `${plan.max_players ?? 8} players`,
          Number(plan.penalty_cards_enabled ?? 1) === 1
            ? "Included"
            : plan.penalty_cards_restriction === "temporary" ? "Temporarily unavailable" : "Upgrade required",
          plan.archived_at ? "Archived" : plan.active === 1 ? "Active" : "Inactive",
          historyTypes.join(", ") || "None",
          formatDate(plan.updated_at),
        ];
        values.forEach((value) => {
          const cell = document.createElement("td");
          cell.textContent = value;
          row.append(cell);
        });
        const action = document.createElement("td");
        const actionGroup = document.createElement("div");
        actionGroup.className = "plan-actions";
        const edit = document.createElement("button");
        edit.type = "button";
        edit.className = "policy-secondary-button";
        edit.textContent = "Edit";
        edit.disabled = Boolean(plan.archived_at);
        if (edit.disabled) edit.title = "Restore this archived plan before editing it.";
        edit.addEventListener("click", () => openEditor({ ...plan, features }));
        const duplicate = document.createElement("button");
        duplicate.type = "button";
        duplicate.className = "policy-secondary-button";
        duplicate.textContent = "Duplicate";
        duplicate.disabled = Boolean(plan.archived_at);
        if (duplicate.disabled) duplicate.title = "Restore this archived plan before duplicating it.";
        duplicate.addEventListener("click", () => openEditor({ ...plan, features }, { duplicate: true }));
        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "policy-secondary-button";
        toggle.textContent = plan.archived_at ? "Restore" : plan.active === 1 ? "Deactivate" : "Activate";
        toggle.addEventListener("click", () => void togglePlan(plan));
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "policy-secondary-button";
        remove.textContent = "Archive";
        remove.hidden = Boolean(plan.archived_at);
        if (historyTypes.length > 0) {
          remove.title = `Archive safely: this plan has ${historyTypes.join(", ")} history. Its transaction records will be retained.`;
        } else {
          remove.title = "Archive this plan from the active catalogue. It can be restored later.";
        }
        remove.addEventListener("click", () => void archivePlan(plan));
        actionGroup.append(edit, duplicate, toggle, remove);
        action.append(actionGroup);
        row.append(action);
        body.append(row);

        if (plan.active === 1 && !plan.archived_at) {
          const card = document.createElement("article");
          card.className = `subscription-preview-card ${plan.id === "quarterly" ? "is-featured" : ""}`;
          const top = document.createElement("div");
          top.className = "subscription-preview-top";
          const badge = document.createElement("p");
          badge.className = "subscription-preview-name";
          badge.textContent = plan.badge || "JUDO";
          const price = document.createElement("p");
          price.className = "subscription-preview-price";
          price.append(document.createTextNode(currencyFormatter.format(plan.price_paise / 100)));
          const period = document.createElement("small");
          period.textContent = ` / ${plan.duration_months === 1 ? "month" : `${plan.duration_months} months`}`;
          price.append(period);
          const description = document.createElement("p");
          description.className = "subscription-preview-description";
          description.textContent = plan.description || "";
          const choose = document.createElement("button");
          choose.type = "button";
          choose.className = "subscription-preview-cta";
          choose.textContent = "Choose plan";
          top.append(badge, price, description, choose);
          const featureList = document.createElement("ul");
          featureList.className = "subscription-preview-features";
          for (const feature of features) {
            const item = document.createElement("li");
            item.textContent = feature;
            featureList.append(item);
          }
          const penaltyAccess = document.createElement("li");
          penaltyAccess.textContent = Number(plan.penalty_cards_enabled ?? 1) === 1
            ? "Penalty Cards included"
            : plan.penalty_cards_restriction === "temporary"
              ? "Penalty Cards temporarily unavailable"
              : "Penalty Cards require a plan upgrade";
          featureList.append(penaltyAccess);
          card.append(top, featureList);
          preview.append(card);
        }
      }
      status.textContent = `${plans.length} plans loaded.`;
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Could not load plans.";
      status.dataset.state = "error";
    }
  }

  async function loadFreeTrialPenaltyAccess() {
    freeTrialAccessSaveButton.disabled = true;
    freeTrialAccessStatus.textContent = "Loading Free Trial access…";
    freeTrialAccessStatus.dataset.state = "";
    try {
      const settings = await request("GET", undefined, getFreeTrialEndpoint());
      if (typeof settings.penaltyCardsEnabled !== "boolean"
        || (settings.penaltyCardsRestriction !== "upgrade"
          && settings.penaltyCardsRestriction !== "temporary")) {
        throw new Error("Free Trial Penalty Card settings returned an invalid response.");
      }
      freeTrialPenaltyAccessInput.value = settings.penaltyCardsEnabled ? "enabled" : "disabled";
      freeTrialPenaltyRestrictionInput.value = settings.penaltyCardsRestriction;
      freeTrialPenaltyAccessInput.disabled = !isManager;
      freeTrialPenaltyRestrictionInput.disabled = !isManager || settings.penaltyCardsEnabled;
      freeTrialAccessSaveButton.disabled = !isManager;
      freeTrialAccessStatus.textContent = "Free Trial Penalty Card access loaded.";
      freeTrialAccessStatus.dataset.state = "success";
    } catch (error) {
      freeTrialAccessStatus.textContent = error instanceof Error
        ? error.message
        : "Could not load Free Trial Penalty Card access.";
      freeTrialAccessStatus.dataset.state = "error";
    }
  }

  function createDuplicateId(id) {
    const rootId = `${id.slice(0, 56)}-copy`;
    let candidate = rootId;
    let suffix = 2;
    while (plans.some((plan) => plan.id === candidate)) {
      const ending = `-${suffix}`;
      candidate = `${rootId.slice(0, 64 - ending.length)}${ending}`;
      suffix += 1;
    }
    return candidate;
  }

  function openEditor(plan = null, { duplicate = false } = {}) {
    root.querySelector("[data-plan-title]").textContent = duplicate ? "Duplicate plan" : plan ? "Edit plan" : "New plan";
    form.elements.id.value = duplicate ? createDuplicateId(plan.id) : plan?.id || "";
    form.elements.id.disabled = Boolean(plan && !duplicate);
    form.elements.name.value = plan ? `${plan.name}${duplicate ? " (Copy)" : ""}`.slice(0, 80) : "";
    form.elements.price.value = plan ? String(Math.round(plan.price_paise / 100)) : "";
    form.elements.duration.value = plan?.duration_months || "";
    form.elements.maxPlayers.value = String(plan?.max_players ?? 8);
    form.elements.penaltyCardsEnabled.value = Number(plan?.penalty_cards_enabled ?? 1) === 1 ? "enabled" : "disabled";
    form.elements.penaltyCardsRestriction.value = plan?.penalty_cards_restriction === "temporary" ? "temporary" : "upgrade";
    form.elements.penaltyCardsRestriction.disabled = form.elements.penaltyCardsEnabled.value === "enabled";
    form.elements.displayOrder.value = (plan?.display_order || 0) + (duplicate ? 1 : 0);
    form.elements.badge.value = plan?.badge || "";
    form.elements.description.value = plan?.description || "";
    form.elements.features.value = Array.isArray(plan?.features) ? plan.features.join("\n") : "";
    form.elements.active.value = duplicate || plan?.active === 0 ? "inactive" : "active";
    dialog.showModal();
  }

  async function togglePlan(plan) {
    const restoring = Boolean(plan.archived_at);
    const nextActive = restoring || plan.active !== 1;
    const confirmation = restoring
      ? "Restore this archived plan? If it is one of the supported plans, it will return to customer checkout. Historical transactions remain unchanged."
      : "Deactivate this plan for new customer checkouts? Existing payment orders and subscriptions will not be cancelled.";
    if ((!nextActive || restoring) && !window.confirm(confirmation)) return;
    try {
      await request("PUT", {
        id: plan.id,
        name: plan.name,
        pricePaise: plan.price_paise,
        durationMonths: plan.duration_months,
        maxPlayers: plan.max_players ?? 8,
        penaltyCardsEnabled: Number(plan.penalty_cards_enabled ?? 1) === 1,
        penaltyCardsRestriction: plan.penalty_cards_restriction === "temporary" ? "temporary" : "upgrade",
        description: plan.description || "",
        features: (() => {
          try { return JSON.parse(plan.features_json || "[]"); } catch { return []; }
        })(),
        active: nextActive,
        displayOrder: plan.display_order,
        badge: plan.badge || "",
      });
      status.textContent = restoring
        ? `${plan.name} was restored to the admin catalogue.`
        : `${plan.name} ${nextActive ? "activated" : "deactivated"} in the admin catalogue.`;
      status.dataset.state = "success";
      await load();
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Could not change the plan status.";
      status.dataset.state = "error";
    }
  }

  async function archivePlan(plan) {
    const historyExists = Number(plan.purchase_count) > 0
      || Number(plan.has_orders) > 0
      || Number(plan.has_payments) > 0
      || Number(plan.has_entitlements) > 0
      || Number(plan.has_refunds) > 0;
    const confirmation = historyExists
      ? `Archive ${plan.name} from the active catalogue? Historical orders, payments, refunds, and subscriptions will be retained.`
      : `Archive ${plan.name} from the active catalogue? It can be restored later.`;
    if (!window.confirm(confirmation)) return;
    try {
      const result = await request("DELETE", { id: plan.id });
      status.textContent = result.archived
        ? `${plan.name} was archived; its historical records were retained.`
        : `${plan.name} was archived from the admin catalogue.`;
      status.dataset.state = "success";
      await load();
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Could not delete the plan.";
      status.dataset.state = "error";
    }
  }

  root.querySelector("[data-plan-new]").addEventListener("click", () => openEditor());
  form.elements.penaltyCardsEnabled.addEventListener("change", () => {
    form.elements.penaltyCardsRestriction.disabled = form.elements.penaltyCardsEnabled.value === "enabled";
  });
  freeTrialPenaltyAccessInput.addEventListener("change", () => {
    freeTrialPenaltyRestrictionInput.disabled = freeTrialPenaltyAccessInput.value === "enabled";
  });
  freeTrialAccessRefreshButton.addEventListener("click", () => void loadFreeTrialPenaltyAccess());
  freeTrialAccessSaveButton.addEventListener("click", async () => {
    freeTrialAccessSaveButton.disabled = true;
    freeTrialAccessStatus.textContent = "Saving Free Trial Penalty Card access…";
    freeTrialAccessStatus.dataset.state = "";
    try {
      const requestedSettings = {
        penaltyCardsEnabled: freeTrialPenaltyAccessInput.value === "enabled",
        penaltyCardsRestriction: freeTrialPenaltyRestrictionInput.value,
      };
      await request("PUT", {
        ...requestedSettings,
      }, getFreeTrialEndpoint());
      const savedSettings = await request("GET", undefined, getFreeTrialEndpoint());
      if (savedSettings.penaltyCardsEnabled !== requestedSettings.penaltyCardsEnabled
        || savedSettings.penaltyCardsRestriction !== requestedSettings.penaltyCardsRestriction) {
        throw new Error("The saved Free Trial Penalty Card settings did not match. Refresh and try again.");
      }
      freeTrialPenaltyAccessInput.value = savedSettings.penaltyCardsEnabled ? "enabled" : "disabled";
      freeTrialPenaltyRestrictionInput.value = savedSettings.penaltyCardsRestriction;
      freeTrialPenaltyRestrictionInput.disabled = savedSettings.penaltyCardsEnabled;
      freeTrialAccessStatus.textContent = "Free Trial Penalty Card access saved and verified.";
      freeTrialAccessStatus.dataset.state = "success";
    } catch (error) {
      freeTrialAccessStatus.textContent = error instanceof Error
        ? error.message
        : "Could not save Free Trial Penalty Card access.";
      freeTrialAccessStatus.dataset.state = "error";
    } finally {
      freeTrialAccessSaveButton.disabled = !isManager;
    }
  });
  root.querySelector("[data-plan-close]").addEventListener("click", () => dialog.close());
  cancelButton.addEventListener("click", () => dialog.close());
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = {
      id: form.elements.id.value.trim(),
      name: form.elements.name.value.trim(),
      pricePaise: Math.round(Number(form.elements.price.value) * 100),
      durationMonths: Number(form.elements.duration.value),
      maxPlayers: Number(form.elements.maxPlayers.value),
      penaltyCardsEnabled: form.elements.penaltyCardsEnabled.value === "enabled",
      penaltyCardsRestriction: form.elements.penaltyCardsRestriction.value,
      description: form.elements.description.value.trim(),
      features: form.elements.features.value.split("\n").map((item) => item.trim()).filter(Boolean),
      active: form.elements.active.value === "active",
      displayOrder: Number(form.elements.displayOrder.value),
      badge: form.elements.badge.value.trim(),
    };
    void request("PUT", data).then(() => {
      dialog.close();
      status.textContent = "Plan saved. Audit record created.";
      status.dataset.state = "success";
      void load();
    }).catch((error) => {
      status.textContent = error instanceof Error ? error.message : "Could not save plan.";
      status.dataset.state = "error";
    });
  });

  void load();
  void loadFreeTrialPenaltyAccess();
}
