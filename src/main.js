import { getIdToken, onAuthStateChanged } from "firebase/auth";
import { siteNav } from "./components/site-nav.js";
import { initInteractiveCards, interactiveCardsMarkup } from "./components/interactive-cards.js";
import {
  initLegalPolicies,
  legalPoliciesMarkup,
  setPublishedPolicies,
} from "./components/legal-policies.js";
import {
  customerPolicyConsentMarkup,
  initializeCustomerPolicyConsent,
} from "./components/customer-policy-consent.js";
import {
  initSubscriptionCheckout,
  readCachedActivePlanIds,
  renderPublicOffers,
  setActiveSubscriptionPlanIds,
  setFreeTrialSettings,
  setFreeTrialStatus,
  setPaidCheckoutStatus,
  setSubscriptionCheckoutBusy,
  setSubscriptionPlans,
  subscriptionPlans,
  subscriptionPricingMarkup,
  writeCachedActivePlanIds,
} from "./components/subscription-pricing.js";
import {
  clearCustomerPaymentIdempotencyKey,
  clearCustomerPaymentIdempotencyKeysForCustomer,
  createCustomerPaymentOrder,
  CustomerPaymentError,
  fetchCustomerPaymentOrderStatus,
  getCustomerPaymentIdempotencyKey,
  loadRazorpayCheckout,
  verifyCustomerPayment,
  withCustomerCheckoutLock,
} from "./components/customer-payments.js";
import {
  clearLegacySubscriptionAccess,
  CustomerEntitlementsError,
  fetchCustomerFreeTrialAccess,
  fetchCustomerGameCards,
  fetchCustomerEntitlements,
  fetchFreeTrialSettings,
  fetchCustomerPlans,
  hasActiveCustomerEntitlement,
} from "./components/customer-entitlements.js";
import {
  dismissCustomerFirstGameReview,
  fetchCustomerReviewStatus,
  recordCustomerFirstGameCompletion,
  submitCustomerReview,
} from "./components/customer-reviews.js";
import { createGameSoundEffects } from "./components/game-sounds.js";
import { createCustomerEntitlementMonitor } from "./components/customer-entitlement-monitor.js";
import {
  initializePwaInstallExperience,
  pwaInstallDialogMarkup,
} from "./components/pwa-install.js";
import { getCustomerAuth } from "./components/firebase.js";
import { initializeCustomerSupportForms } from "./components/customer-support.js";
import { initializeCustomerNotifications } from "./components/customer-notifications.js";
import { initializeCustomerWelcomeMessage } from "./components/customer-welcome.js";
import { customerDb } from "./components/firestore.js";
import { collection, doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import {
  createCustomerCheckoutIntent,
  CUSTOMER_CHECKOUT_AUTH_READY_EVENT,
  CUSTOMER_ACCOUNT_DELETE_REQUEST_EVENT,
  CUSTOMER_ACCOUNT_SIGNOUT_REQUEST_EVENT,
  CUSTOMER_ACCOUNT_SIGNOUT_RESULT_EVENT,
  CUSTOMER_ENTRY_AUTH_REQUEST_EVENT,
  CUSTOMER_EMAIL_VERIFIED_EVENT,
  CUSTOMER_PROFILE_UPDATED_EVENT,
  customerAuthenticationMarkup,
  initCustomerAuthentication,
  isCustomerSessionVerified,
} from "./components/customer-auth.js";
import { loadPublicContent, subscribeToPublishedPolicies } from "./components/public-content.js";
import {
  DEFAULT_HOW_TO_PLAY_CONTENT,
  renderHowToPlay,
} from "./components/how-to-play.js";
import {
  PENALTY_CARD_TEMPLATE_URL,
  renderPenaltyCardArtwork,
} from "./components/penalty-card-content.js";
import {
  createSocialLinkElement,
  DEFAULT_INSTAGRAM_URL,
} from "./components/social-links.js";
import {
  chooseGameCategory,
  confirmGameTurn,
  confirmPenaltyTurn,
  createGameState,
} from "./game/gameplay.js";
import { clearRoomSession, createRoomSession, readRoomSession, validatePlayerNames } from "./game/room-session.js";
import { getAllowedPlayerCounts } from "./game/room-player-count.js";

const app = document.querySelector("#app");
const validSubscriptionPlanIds = ["monthly", "quarterly", "yearly"];
const customerEntitlementPlanIds = [...validSubscriptionPlanIds, "lifetime"];
const siteThemePreferenceKey = "judo.site-theme";
const gameSoundEffects = createGameSoundEffects({ AudioConstructor: null });

function initializeSiteTheme() {
  const root = document.documentElement;
  const themeButtons = [...document.querySelectorAll("[data-account-theme]")];
  const themeColorMeta = document.querySelector('meta[name="theme-color"]');
  const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");
  let preference = "light";

  try {
    const storedPreference = window.localStorage.getItem(siteThemePreferenceKey);
    if (storedPreference === "system" || storedPreference === "light" || storedPreference === "dark") {
      preference = storedPreference;
    }
  } catch (error) {
    console.error("Could not read the saved JUDO theme preference.", error);
  }

  function applyPreference() {
    const effectiveTheme = preference === "system"
      ? (systemTheme.matches ? "dark" : "light")
      : preference;
    root.dataset.siteTheme = effectiveTheme;
    if (themeColorMeta) {
      themeColorMeta.content = effectiveTheme === "dark" ? "#131211" : "#FFF4E8";
    }
    themeButtons.forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.accountTheme === preference));
    });
  }

  themeButtons.forEach((button) => {
    button.addEventListener("click", () => {
      const selectedPreference = button.dataset.accountTheme;
      if (selectedPreference !== "system" && selectedPreference !== "light" && selectedPreference !== "dark") {
        return;
      }
      if (!customerPolicyConsent.requireAcceptance()) {
        setFreeTrialStatus("Review and accept the current JUDO policies before starting the free trial.");
        return;
      }

      preference = selectedPreference;
      applyPreference();
      try {
        window.localStorage.setItem(siteThemePreferenceKey, preference);
      } catch (error) {
        console.error("Could not save the JUDO theme preference.", error);
        const status = document.querySelector("[data-account-menu-status]");
        if (status) {
          status.textContent = "Your theme changed, but could not be saved for next time.";
          status.hidden = false;
        }
      }
    });
  });
  systemTheme.addEventListener("change", () => {
    if (preference === "system") {
      applyPreference();
    }
  });
  applyPreference();
}

function initializeCustomerAccountMenu(auth, pwaInstallExperience) {
  const wrapper = document.querySelector("[data-nav-account-wrap]");
  const button = wrapper?.querySelector("[data-nav-account]");
  const menu = wrapper?.querySelector("[data-account-menu]");
  const status = menu?.querySelector("[data-account-menu-status]");
  const plansLink = menu?.querySelector("[data-account-menu-plans]");
  const accountDetailsButton = menu?.querySelector("[data-account-menu-details]");
  const installAppButton = menu?.querySelector("[data-account-menu-install]");
  const policyButtons = menu?.querySelectorAll("[data-account-menu-policy]");
  const deleteButton = menu?.querySelector("[data-account-menu-delete]");
  const signOutButton = menu?.querySelector("[data-account-menu-signout]");
  if (!wrapper || !button || !menu || !status || !plansLink || !accountDetailsButton || !installAppButton
    || policyButtons?.length !== 2 || !deleteButton || !signOutButton) {
    throw new Error("JUDO customer account menu could not be initialized.");
  }

  let menuSignOutPending = false;
  function closePrimaryNav() {
    const navigation = document.querySelector(".primary-nav");
    const menuToggle = document.querySelector(".menu-toggle");
    navigation?.classList.remove("is-open");
    menuToggle?.setAttribute("aria-expanded", "false");
  }

  function setMenuOpen(isOpen) {
    const shouldOpen = isOpen && Boolean(auth.currentUser);
    menu.hidden = !shouldOpen;
    button.setAttribute("aria-expanded", String(shouldOpen));
    if (!shouldOpen) {
      status.hidden = true;
      status.textContent = "";
      signOutButton.disabled = false;
    }
  }

  button.addEventListener("click", () => {
    if (!auth.currentUser) {
      setMenuOpen(false);
      return;
    }
    status.hidden = true;
    status.textContent = "";
    setMenuOpen(menu.hidden);
  });
  plansLink.addEventListener("click", () => setMenuOpen(false));
  accountDetailsButton.addEventListener("click", () => {
    setMenuOpen(false);
    closePrimaryNav();
  });
  policyButtons.forEach((policyButton) => {
    policyButton.addEventListener("click", () => {
      setMenuOpen(false);
      closePrimaryNav();
    });
  });
  installAppButton.addEventListener("click", () => {
    setMenuOpen(false);
    closePrimaryNav();
    pwaInstallExperience.showFromAccountMenu();
  });
  deleteButton.addEventListener("click", () => {
    setMenuOpen(false);
    closePrimaryNav();
    window.dispatchEvent(new CustomEvent(CUSTOMER_ACCOUNT_DELETE_REQUEST_EVENT));
  });
  signOutButton.addEventListener("click", () => {
    menuSignOutPending = true;
    signOutButton.disabled = true;
    status.textContent = "Signing out…";
    status.hidden = false;
    window.dispatchEvent(new CustomEvent(CUSTOMER_ACCOUNT_SIGNOUT_REQUEST_EVENT));
  });
  document.addEventListener("click", (event) => {
    if (!wrapper.contains(event.target)) {
      setMenuOpen(false);
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !menu.hidden) {
      setMenuOpen(false);
      button.focus();
    }
  });
  window.addEventListener(CUSTOMER_ACCOUNT_SIGNOUT_RESULT_EVENT, (event) => {
    if (!menuSignOutPending) {
      return;
    }
    menuSignOutPending = false;
    if (event.detail?.success === true) {
      setMenuOpen(false);
      closePrimaryNav();
      return;
    }
    signOutButton.disabled = false;
    status.textContent = "Could not log out. Please try again.";
    status.hidden = false;
  });
}

app.innerHTML = `
  ${siteNav()}
  <main id="main">
    <section class="hero" id="home" aria-labelledby="hero-title">
      <div class="hero-copy">
        <p class="eyebrow"><span class="eyebrow-dot"></span> A game for the plot</p>
        <h1 id="hero-title" data-public-hero-title>Make<br />a <span>little</span><br />trouble.</h1>
        <div class="hero-bottom">
            <div>
              <p data-public-hero-body>Less scrolling. More stories you’ll still be telling next year.</p>
              <div class="hero-actions">
                <a class="hero-action hero-action-primary" data-public-hero-cta href="#online-game">Play free trial <span aria-hidden="true">↗</span></a>
                <a class="hero-action" href="#how-it-works">How to play <span aria-hidden="true">↗</span></a>
              </div>
            </div>
        </div>
      </div>
      <div class="hero-art" aria-label="JUDO card artwork with illustrated Truth and Dare cards">
        <div class="hero-stamp">GOOD<br />CHOICES<br />NOT INCLUDED</div>
        <div class="art-spark art-spark-two" aria-hidden="true">✳</div>
        <div class="game-box">
          <img
            class="game-box-art"
            src="/images/judo-final-card-back.png"
            alt="JUDO Truth and Dare card artwork."
            width="556"
            height="768"
            fetchpriority="high"
            decoding="async"
          />
        </div>
        <article class="floating-card card-truth">
          <img
            class="floating-card-art"
            src="/500ppi/landing%20page/700ppi/f4.png"
            alt="Truth and Dare card: What is the first thing you would do once you turn legal? Use your best pickup line on someone in the group."
            width="1890"
            height="2607"
            fetchpriority="low"
            decoding="async"
          />
        </article>
        <article class="floating-card card-dare">
          <img
            class="floating-card-art"
            src="/500ppi/landing%20page/700ppi/f7.png"
            alt="Truth and Dare card: Have you ever flirted just for fun? Cry for a full minute while laughing."
            width="1889"
            height="2606"
            fetchpriority="low"
            decoding="async"
          />
        </article>
        <div class="hero-caption"><span>THE ORIGINAL ICEBREAKER</span><span>01 — 03</span></div>
      </div>
      <div class="hero-side-note" aria-hidden="true">A LITTLE LESS SMALL TALK</div>
    </section>

    <div class="ticker" data-public-ticker aria-label="JUDO, just do it">
      <div class="ticker-track" aria-hidden="true">
        <div class="ticker-group">
          <span data-public-notice>JUST DO IT</span><b>✳</b><span data-public-notice>JUST DO IT</span><b>✳</b><span data-public-notice>JUST DO IT</span><b>✳</b><span data-public-notice>JUST DO IT</span><b>✳</b><span data-public-notice>JUST DO IT</span><b>✳</b>
        </div>
        <div class="ticker-group">
          <span data-public-notice>JUST DO IT</span><b>✳</b><span data-public-notice>JUST DO IT</span><b>✳</b><span data-public-notice>JUST DO IT</span><b>✳</b><span data-public-notice>JUST DO IT</span><b>✳</b><span data-public-notice>JUST DO IT</span><b>✳</b>
        </div>
      </div>
    </div>

    <section class="how-to-section" id="how-it-works" aria-labelledby="how-to-title">
      <div class="section-kicker"><span>02</span> THE JUDO WAY</div>
      <div data-public-how-to-play-content></div>
      <div class="guide-closer">
        <div class="closer-story">
          <div class="section-kicker"><span>ONE LAST THING</span></div>
          <p class="closer-headline">There are no winners or losers in JUDO.</p>
          <p>Just good questions, bold challenges and moments you’ll probably talk about long after the game ends.</p>
        </div>
        <div class="closer-action">
          <p>SO, ARE YOU READY TO PLAY?</p>
          <a href="#shop">JUST DO IT. — JUDO. <span aria-hidden="true">↗</span></a>
        </div>
      </div>
    </section>

    <section class="shop-section" id="shop" aria-labelledby="shop-title">
      <div class="shop-heading section-wrap">
        <div class="section-kicker"><span>01</span> PICK YOUR JUDO</div>
        <h2 id="shop-title">Same energy.<br /><em>Your kind of night.</em></h2>
        <p>Play online with your group and let the questions, dares and chaos begin.</p>
      </div>
      ${subscriptionPricingMarkup()}
    </section>

    <dialog class="online-access" id="online-access" aria-label="Choose a JUDO plan">
      <button class="online-access-close" type="button" data-close-online-access aria-label="Close plan selection">
        <span aria-hidden="true">×</span>
      </button>
      <div class="online-access-panel">
        <div class="online-access-view" data-online-access-view>
          <p class="eyebrow"><span class="eyebrow-dot"></span> JUDO ONLINE / PICK A PLAN</p>
          <h2 id="online-access-title">Pick a plan.<br /><em>Then play.</em></h2>
          <p class="online-access-intro">Sign in and verify an active subscription to create an online room.</p>
          <p class="online-access-message" data-online-access-message role="status" aria-live="polite"></p>
          <a class="buy-now-button online-access-submit" href="#online-game" data-close-online-access>CHOOSE A PLAN</a>
        </div>
      </div>
    </dialog>

    ${interactiveCardsMarkup()}

    <section class="origin-story" id="story" aria-labelledby="origin-story-title">
      <div class="origin-story-art" aria-hidden="true">
        <div class="origin-story-checker"></div>
        <p>JUDO / THE STORY</p>
        <b>JUST<br />DO<br /><em>IT.</em></b>
        <small>NO FILTERS.<br />NO EXCUSES.</small>
      </div>
      <div class="origin-story-copy">
        <p class="eyebrow"><span class="eyebrow-dot"></span> JUDO STORY</p>
        <h2 id="origin-story-title">MOST PEOPLE<br />THINK.<br /><em>FEW ACTUALLY<br />DO.</em></h2>
        <p>JUDO WAS CREATED BY TWO FRIENDS WHO WERE TIRED OF HESITATION AND “MAYBE LATER.”</p>
        <div class="origin-story-rule">
          <p>SO THEY MADE A GAME WITH ONE RULE:</p>
          <strong>JUST DO IT.</strong>
          <p>NO FILTERS. NO EXCUSES.</p>
        </div>
        <p>A FUN PARTY CARD GAME THAT TESTS YOUR HONESTY AND COURAGE.</p>
        <p>ANSWER TRUTHFULLY… OR TAKE THE DARE.</p>
        <div class="origin-story-signoff">
          <p>BECAUSE THE BEST MOMENTS DON’T COME FROM THINKING.</p>
          <strong>THEY COME FROM DOING.</strong>
        </div>
      </div>
    </section>

    <section class="story-section" aria-labelledby="story-title">
      <div class="story-art">
        <div class="story-checker" aria-hidden="true"></div>
        <div class="story-card"><span>JUDO / MANIFESTO</span><b>THE<br />NIGHT IS<br /><i>YOUNG.</i></b><small>PUT YOUR PHONE DOWN.</small></div>
        <span class="story-doodle" aria-hidden="true">✳</span>
      </div>
      <div class="story-copy">
        <div class="section-kicker"><span>03</span> A NOTE FROM US</div>
        <h2 id="story-title" data-public-about-heading>For the nights<br />that turn into<br /><em>your stories.</em></h2>
        <p data-public-about-body>We made JUDO for the in-between moments. The first hangout with new friends. The last night before everyone moves. The random Tuesday that somehow becomes legendary.</p>
        <p>Because the best way to get closer is to get a little silly.</p>
        <a class="text-link" href="#shop">Let’s make a night of it <span aria-hidden="true">↗</span></a>
      </div>
    </section>

    <section class="final-cta">
      <p class="eyebrow"><span class="eyebrow-dot"></span> Your people are one text away</p>
      <h2>Okay, your<br />move.</h2>
      <a class="final-button" data-public-final-cta href="#shop">Find your JUDO <span aria-hidden="true">↗</span></a>
      <span class="final-star final-star-one" aria-hidden="true">✳</span>
      <span class="final-star final-star-two" aria-hidden="true">✳</span>
    </section>
  </main>
  <main class="online-room-page" id="online-room" hidden aria-labelledby="room-title">
    <p class="room-access-warning" data-room-access-warning hidden role="status" aria-live="polite"></p>
    <section class="room-panel room-setup-view" data-room-setup-view aria-labelledby="room-title">
      <p class="eyebrow"><span class="eyebrow-dot"></span> JUDO ONLINE / ROOM SETUP</p>
      <h1 id="room-title" tabindex="-1">WHO'S IN?</h1>
      <p class="room-intro">Your group chat, but IRL. Pick the crew, add your names, and let the night happen.</p>
      <aside class="room-vibe" aria-label="The group chat, but in real life">
        <span>JUDO ONLINE / THE LINEUP</span>
        <strong>THE GROUP<br />CHAT, BUT<br />IRL.</strong>
        <span data-room-player-range>02 PLAYERS SELECTED / UNLIMITED LORE</span>
      </aside>

      <form class="room-setup-form" data-room-setup-form novalidate>
        <div class="room-player-count">
          <span class="room-player-count-label" id="room-player-count-label">NUMBER OF PLAYERS</span>
          <div class="room-player-stepper" role="group" aria-labelledby="room-player-count-label">
            <button class="room-player-step-button" type="button" data-player-count-step="-1" aria-label="Remove one player" disabled>−</button>
            <output class="room-player-count-value" data-player-count-display aria-live="polite" aria-atomic="true">02</output>
            <span class="room-player-step-label">PLAYERS</span>
            <button class="room-player-step-button" type="button" data-player-count-step="1" aria-label="Add one player" disabled>+</button>
          </div>
          <select id="room-player-count" name="playerCount" aria-describedby="room-message" aria-hidden="true" tabindex="-1" hidden>
            <option value="2">2 PLAYERS</option>
          </select>
        </div>
        <fieldset class="room-player-list">
          <legend class="visually-hidden">Player names</legend>
          <div class="room-player-fields" data-room-player-fields></div>
        </fieldset>
        <p class="room-message" id="room-message" data-room-message role="status" aria-live="polite"></p>
        <button class="buy-now-button room-create-button" type="submit" data-create-room>CREATE ROOM</button>
      </form>
    </section>
    <section class="room-panel room-created-view" data-room-created-view hidden aria-labelledby="room-created-title">
      <p class="eyebrow"><span class="eyebrow-dot"></span> JUDO ONLINE / ROOM READY</p>
      <h1 id="room-created-title" tabindex="-1">THE ROOM'S READY.</h1>
      <p class="room-intro room-created-intro">Your people are in. Start when the group chat becomes a group activity.</p>
      <div class="room-created-id">
        <span class="product-type">ROOM ID</span>
        <code data-room-created-id></code>
      </div>
      <div class="room-created-count">
        <span class="product-type">TOTAL PLAYERS</span>
        <strong data-room-created-count></strong>
      </div>
      <ol class="room-player-summary" data-room-player-summary></ol>
      <div class="room-created-actions">
        <button class="buy-now-button room-start-button" type="button" data-start-game>START GAME</button>
        <button class="room-back-button" type="button" data-back-to-room><span aria-hidden="true">←</span> BACK TO ROOM</button>
      </div>
    </section>
    <section class="room-panel room-game-view" data-room-game-view hidden aria-labelledby="game-title">
      <p class="eyebrow"><span class="eyebrow-dot"></span> JUDO ONLINE / YOUR TURN</p>
      <h1 id="game-title" tabindex="-1">YOUR TURN</h1>
      <div class="game-current-player" aria-live="polite">
        <div class="game-turn-metadata">
          <span data-game-current-round></span>
          <span data-game-current-position></span>
        </div>
        <strong data-game-current-player></strong>
      </div>
      <div class="game-player-choice-stats" aria-live="polite">
        <p>THIS PLAYER'S TOTALS</p>
        <div class="game-player-choice-counts">
          <span>TRUTH <strong data-game-truth-count>0</strong></span>
          <span>DARE <strong data-game-dare-count>0</strong></span>
        </div>
        <p class="game-player-choice-guidance" data-game-choice-guidance></p>
      </div>
      <p class="game-card-status" data-game-card-status aria-live="polite"></p>
      <div class="game-choice-panel" data-game-choice-panel hidden>
        <p class="product-type">CHOOSE ONE: TRUTH OR DARE</p>
        <p class="game-rule-warning" data-game-rule-warning role="alert" hidden></p>
        <div class="game-choice-buttons">
          <button class="game-choice-button game-choice-truth" type="button" data-game-choice="TRUTH">
            <span class="game-choice-index" aria-hidden="true">01 / HONESTY</span>
            <strong>TRUTH</strong>
            <span class="game-choice-arrow" aria-hidden="true">↗</span>
          </button>
          <button class="game-choice-button game-choice-dare" type="button" data-game-choice="DARE">
            <span class="game-choice-index" aria-hidden="true">02 / BOLD MOVE</span>
            <strong>DARE</strong>
            <span class="game-choice-arrow" aria-hidden="true">↗</span>
          </button>
        </div>
      </div>
      <div class="game-card-stage">
        <div class="game-card-flip" data-game-card-flip>
          <button class="game-card-face game-card-back" type="button" data-game-card-back aria-label="Tap the card to reveal it">
            <img class="game-card-artwork" src="/images/judo-final-card-back.png" alt="" width="1601" height="2208" />
            <span class="game-card-hint" data-game-card-hint>TAP TO REVEAL</span>
          </button>
          <div class="game-card-face game-card-front" data-game-card-front aria-hidden="true">
            <div class="game-card-content" data-game-card-content>
              <img class="game-card-artwork" src="/images/judo-final-card-front.png" alt="" width="2969" height="4096" />
              <p class="game-card-prompt game-card-truth-prompt" data-game-truth-prompt></p>
              <p class="game-card-prompt game-card-dare-prompt" data-game-dare-prompt></p>
            </div>
          </div>
        </div>
      </div>
      <section class="game-pending-turn" data-game-pending hidden aria-labelledby="game-pending-title">
        <p class="product-type" id="game-pending-title" data-game-pending-category></p>
        <div class="game-pending-actions">
          <button class="buy-now-button game-confirm-turn" type="button" data-game-confirm-turn>CONFIRM COMPLETION</button>
        </div>
      </section>
      <div class="game-card-tools" data-game-card-tools hidden aria-label="Card and room actions">
        <button class="game-card-tool-button game-card-rotate-button" type="button" data-game-card-rotate aria-pressed="false" aria-label="Rotate card 180 degrees to read Dare" disabled>
          <span class="game-card-tool-icon" aria-hidden="true">↻</span>
          <span data-game-card-rotate-label>ROTATE</span>
        </button>
        <button class="game-card-tool-button game-penalty-card-button" type="button" data-game-penalty-card disabled aria-label="Penalty Card" title="Reveal the card to use the Penalty Card">
          <svg class="game-card-tool-penalty-icon" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
            <g stroke="#181817" stroke-linejoin="round" stroke-width="4">
              <rect x="29" y="11" width="28" height="42" rx="6" fill="#ffd42a"></rect>
              <rect x="13" y="11" width="28" height="42" rx="6" fill="#f21f35" transform="rotate(-30 27 32)"></rect>
            </g>
          </svg>
          <span>PENALTY CARD</span>
        </button>
        <button class="game-card-tool-button game-how-to-play-button" type="button" data-game-how-to-play aria-label="View rules and how to play">
          <span class="game-how-to-play-icon" aria-hidden="true">⋯</span>
          <span>HOW TO PLAY</span>
        </button>
        <button class="game-back-room game-card-tool-button" type="button" data-back-to-created><span aria-hidden="true">←</span> BACK TO ROOM</button>
        <button class="game-card-tool-button game-card-report-button" type="button" data-card-report-open hidden aria-label="Report this card">
          <svg class="game-card-tool-report-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M5 3v18M6 4h12l-2.5 4L18 12H6"></path>
          </svg>
          <span>REPORT</span>
        </button>
      </div>
    </section>
    <dialog class="game-penalty-dialog" data-game-penalty-dialog aria-labelledby="game-penalty-title">
      <div class="game-penalty-panel">
        <header class="game-penalty-header">
          <div>
            <p class="eyebrow"><span class="eyebrow-dot"></span> JUDO / PENALTY CARD</p>
            <h2 id="game-penalty-title">PENALTY CARD</h2>
          </div>
          <button class="game-penalty-close" type="button" data-game-penalty-close aria-label="Close penalty card"><span aria-hidden="true">×</span></button>
        </header>
        <p class="game-penalty-instruction">Complete one challenge on the card, then confirm to finish your turn.</p>
        <div class="game-penalty-artwork-wrap" data-game-penalty-card-display hidden></div>
        <p class="game-penalty-status" data-game-penalty-status role="status" aria-live="polite" hidden></p>
        <div class="game-penalty-actions">
          <button class="room-back-button" type="button" data-game-penalty-view-plans hidden>VIEW PLANS</button>
          <button class="buy-now-button" type="button" data-game-penalty-confirm>CONFIRM COMPLETION</button>
        </div>
      </div>
    </dialog>
    <dialog class="game-card-report-dialog" data-card-report-dialog aria-labelledby="card-report-title">
      <form class="game-card-report-panel" data-card-report-form novalidate>
        <p class="eyebrow"><span class="eyebrow-dot"></span> JUDO / CARD FEEDBACK</p>
        <h2 id="card-report-title">Report this card</h2>
        <p class="game-card-report-context" data-card-report-context></p>
        <fieldset class="game-card-report-reasons">
          <legend>What should we know?</legend>
          <label><input type="radio" name="reason" value="Incorrect or confusing question" required><span>Incorrect or confusing question</span></label>
          <label><input type="radio" name="reason" value="Inappropriate content"><span>Inappropriate content</span></label>
          <label><input type="radio" name="reason" value="Typo or grammatical mistake"><span>Typo or grammatical mistake</span></label>
          <label><input type="radio" name="reason" value="Repeated question"><span>Repeated question</span></label>
          <label><input type="radio" name="reason" value="Suggestion to improve this card"><span>Suggestion to improve this card</span></label>
          <label><input type="radio" name="reason" value="Something else"><span>Something else</span></label>
        </fieldset>
        <label class="game-card-report-comment" for="card-report-comment">
          <span>Additional details <small>(optional)</small></span>
          <textarea id="card-report-comment" name="comment" rows="3" maxlength="1000" placeholder="Tell us a little more about this issue..."></textarea>
        </label>
        <p class="game-card-report-status" data-card-report-status role="status" aria-live="polite" hidden></p>
        <div class="game-card-report-actions">
          <button class="room-back-button" type="button" data-card-report-cancel>Cancel</button>
          <button class="buy-now-button" type="submit" data-card-report-submit>Submit Report</button>
        </div>
      </form>
    </dialog>
    <div class="game-card-report-toast" data-card-report-toast role="status" aria-live="polite" aria-atomic="true" hidden>
      <strong>Thanks for helping us improve JUDO!</strong>
      <span>Your feedback has been submitted successfully.</span>
    </div>
    <section class="room-panel game-over-view" data-game-over-view hidden aria-labelledby="game-over-title">
      <p class="eyebrow"><span class="eyebrow-dot"></span> JUDO ONLINE / ALL CARDS USED</p>
      <h1 id="game-over-title" tabindex="-1">THAT'S A WRAP.</h1>
      <h2>YOU DID IT.</h2>
      <p class="game-over-summary">Every card used. Countless stories. A little more chaos than expected.</p>
      <div class="game-over-stamp">
        <span>JUDO ONLINE / COMPLETE</span>
        <strong>GAME OVER!</strong>
        <p>Thanks for playing JUDO. Until the next round.</p>
      </div>
      <div class="game-over-actions">
        <div class="game-over-action">
          <button class="buy-now-button" type="button" data-game-play-again>PLAY AGAIN</button>
          <p>Same team. Fresh chaos.</p>
        </div>
        <div class="game-over-action">
          <button class="room-back-button game-home-button" type="button" data-game-back-home>BACK TO HOME</button>
          <button class="room-back-button game-home-button" type="button" data-game-view-plans hidden>VIEW PLANS</button>
          <p data-game-home-copy>That's enough chaos for today.</p>
          <p data-game-plans-copy hidden>Explore a plan and keep the good times going.</p>
        </div>
      </div>
      <button class="room-back-button game-over-report-button" type="button" data-game-over-report>REPORT A CARD OR SHARE FEEDBACK</button>
      <p class="game-over-review-status" data-game-over-review-status role="status" aria-live="polite" hidden></p>
      <p class="game-over-tagline">JUDO — JUST DO IT.</p>
    </section>
  </main>
  <dialog class="how-to-play-dialog" data-how-to-play aria-labelledby="how-to-play-title">
    <div class="how-to-play-panel" data-how-to-play-panel>
      <p class="eyebrow"><span class="eyebrow-dot"></span> JUDO ONLINE / HOW TO PLAY</p>
      <div data-game-how-to-play-content></div>
      <button class="buy-now-button how-to-play-continue" type="button" data-how-to-play-continue autofocus>GOT IT — LET'S PLAY</button>
    </section>
  </dialog>
  <dialog class="first-play-review-dialog" data-first-play-review aria-labelledby="first-play-review-title">
    <div class="first-play-review-panel">
      <div class="review-sheet-handle" aria-hidden="true"></div>
      <div class="first-play-review-header">
        <p class="eyebrow"><span class="eyebrow-dot"></span> THE GAME CONTINUES</p>
      </div>
      <div class="first-play-review-ask" data-review-ask-view>
        <h2 id="first-play-review-title" data-review-ask-title tabindex="-1">So... how was your JUDO game? 👀</h2>
        <div class="first-play-review-copy">
          <p>You just finished a game of JUDO! We’d love to know what you thought. Your feedback helps us make JUDO even better. Tell us how it went — no filters, we’re listening.</p>
        </div>
        <form class="first-play-review-form" data-first-play-review-form novalidate>
          <fieldset class="review-moods-fieldset">
            <legend>CHOOSE YOUR REACTION</legend>
            <p class="review-mood-prompt" aria-hidden="true">CHOOSE YOUR REACTION</p>
            <div class="review-moods" role="group" aria-label="Choose your JUDO game reaction">
              <button class="review-mood-button" type="button" data-review-rating="1" aria-label="Very bad" aria-pressed="false">
                <svg viewBox="0 0 96 96" aria-hidden="true" focusable="false">
                  <circle class="review-face-head" cx="48" cy="45" r="33" />
                  <ellipse class="review-face-gloss" cx="37" cy="25" rx="14" ry="6" />
                  <path class="review-face-brow" d="M29 36 39 40M57 40 67 36" />
                  <ellipse class="review-face-eye" cx="37" cy="46" rx="3.3" ry="4.3" />
                  <ellipse class="review-face-eye" cx="59" cy="46" rx="3.3" ry="4.3" />
                  <path class="review-face-mouth" d="M35 69Q48 53 61 69" />
                  <ellipse class="review-face-cheek" cx="27" cy="57" rx="5" ry="3" />
                  <ellipse class="review-face-cheek" cx="69" cy="57" rx="5" ry="3" />
                </svg>
                <span>Very bad</span>
              </button>
              <button class="review-mood-button" type="button" data-review-rating="2" aria-label="Bad" aria-pressed="false">
                <svg viewBox="0 0 96 96" aria-hidden="true" focusable="false">
                  <circle class="review-face-head" cx="48" cy="45" r="33" />
                  <ellipse class="review-face-gloss" cx="37" cy="25" rx="14" ry="6" />
                  <path class="review-face-brow" d="M29 38 39 40M57 40 67 38" />
                  <ellipse class="review-face-eye" cx="37" cy="46" rx="3.3" ry="4.3" />
                  <ellipse class="review-face-eye" cx="59" cy="46" rx="3.3" ry="4.3" />
                  <path class="review-face-mouth" d="M36 65Q48 56 60 65" />
                  <ellipse class="review-face-cheek" cx="27" cy="57" rx="5" ry="3" />
                  <ellipse class="review-face-cheek" cx="69" cy="57" rx="5" ry="3" />
                </svg>
                <span>Bad</span>
              </button>
              <button class="review-mood-button" type="button" data-review-rating="3" aria-label="Okay" aria-pressed="false">
                <svg viewBox="0 0 96 96" aria-hidden="true" focusable="false">
                  <circle class="review-face-head" cx="48" cy="45" r="33" />
                  <ellipse class="review-face-gloss" cx="37" cy="25" rx="14" ry="6" />
                  <path class="review-face-brow" d="M29 38 39 37M57 37 67 38" />
                  <ellipse class="review-face-eye" cx="37" cy="46" rx="3.3" ry="4.3" />
                  <ellipse class="review-face-eye" cx="59" cy="46" rx="3.3" ry="4.3" />
                  <path class="review-face-mouth" d="M37 62H59" />
                  <ellipse class="review-face-cheek" cx="27" cy="57" rx="5" ry="3" />
                  <ellipse class="review-face-cheek" cx="69" cy="57" rx="5" ry="3" />
                </svg>
                <span>Okay</span>
              </button>
              <button class="review-mood-button" type="button" data-review-rating="4" aria-label="Good" aria-pressed="false">
                <svg viewBox="0 0 96 96" aria-hidden="true" focusable="false">
                  <circle class="review-face-head" cx="48" cy="45" r="33" />
                  <ellipse class="review-face-gloss" cx="37" cy="25" rx="14" ry="6" />
                  <path class="review-face-brow" d="M29 38 39 37M57 37 67 38" />
                  <ellipse class="review-face-eye" cx="37" cy="45" rx="3.3" ry="4.3" />
                  <ellipse class="review-face-eye" cx="59" cy="45" rx="3.3" ry="4.3" />
                  <path class="review-face-mouth" d="M34 59Q48 72 62 59" />
                  <ellipse class="review-face-cheek" cx="27" cy="57" rx="5" ry="3" />
                  <ellipse class="review-face-cheek" cx="69" cy="57" rx="5" ry="3" />
                </svg>
                <span>Good</span>
              </button>
              <button class="review-mood-button" type="button" data-review-rating="5" aria-label="Amazing" aria-pressed="false">
                <svg viewBox="0 0 96 96" aria-hidden="true" focusable="false">
                  <circle class="review-face-head" cx="48" cy="45" r="33" />
                  <ellipse class="review-face-gloss" cx="37" cy="25" rx="14" ry="6" />
                  <path class="review-face-brow" d="M29 36 39 37M57 37 67 36" />
                  <path class="review-face-eye" d="M32 46Q37 40 42 46M54 46Q59 40 64 46" />
                  <path class="review-face-mouth" d="M32 55Q48 79 64 55" />
                  <ellipse class="review-face-cheek" cx="26" cy="56" rx="6" ry="4" />
                  <ellipse class="review-face-cheek" cx="70" cy="56" rx="6" ry="4" />
                </svg>
                <span>Amazing</span>
              </button>
            </div>
            <p class="review-rating-caption" data-review-rating-caption>Tap how this game felt</p>
          </fieldset>
          <label class="review-field">
            <span>Want to tell us more?</span>
            <textarea name="comment" rows="2" maxlength="600" placeholder="What did you enjoy? What could we make better?" data-review-comment></textarea>
            <small class="review-char-count" data-review-char-count>0 / 600</small>
          </label>
          <p class="review-form-status" data-review-status role="status" aria-live="polite" hidden></p>
          <div class="review-form-actions">
            <button class="buy-now-button review-submit-button" type="submit" data-review-submit>Send Feedback</button>
            <button class="room-back-button review-skip-button" type="button" data-review-skip>Maybe Later</button>
          </div>
        </form>
      </div>
      <div class="first-play-review-outcome" data-review-outcome-view hidden>
        <div class="review-outcome-art" data-review-outcome-art data-tone="positive" aria-hidden="true">
          <span class="review-confetti review-confetti-one"></span>
          <span class="review-confetti review-confetti-two"></span>
          <span class="review-confetti review-confetti-three"></span>
          <span class="review-confetti review-confetti-four"></span>
          <svg viewBox="0 0 200 160" focusable="false">
            <ellipse class="review-character-shadow" cx="100" cy="145" rx="47" ry="8" />
            <path class="review-character-body" d="M56 139Q58 103 100 101Q142 103 144 139Z" />
            <circle class="review-character-head" cx="100" cy="65" r="45" />
            <ellipse class="review-character-gloss" cx="83" cy="38" rx="18" ry="8" />
            <path class="review-character-eye review-character-eye-happy" d="M77 63Q83 53 89 63M111 63Q117 53 123 63" />
            <ellipse class="review-character-eye review-character-eye-listening" cx="83" cy="63" rx="3.5" ry="5" />
            <ellipse class="review-character-eye review-character-eye-listening" cx="117" cy="63" rx="3.5" ry="5" />
            <path class="review-character-mouth review-character-mouth-happy" d="M80 79Q100 102 120 79" />
            <path class="review-character-mouth review-character-mouth-listening" d="M87 87Q100 83 113 87" />
            <ellipse class="review-character-cheek" cx="68" cy="76" rx="7" ry="4" />
            <ellipse class="review-character-cheek" cx="132" cy="76" rx="7" ry="4" />
          </svg>
        </div>
        <h2 id="first-play-review-outcome-title" data-review-outcome-title></h2>
        <div class="first-play-review-copy" data-review-outcome-body></div>
        <p class="review-form-status" data-review-outcome-status role="status" aria-live="polite" hidden></p>
        <div class="review-outcome-actions">
          <button class="buy-now-button review-share-button" type="button" data-review-share hidden>Send it to your friends</button>
          <button class="room-back-button review-done-button" type="button" data-review-done>Close</button>
        </div>
      </div>
    </div>
  </dialog>
  <footer class="site-footer">
    <div class="footer-panel">
      <div class="footer-intro">
        <a class="footer-wordmark" href="#home">JUDO.</a>
        <p>Most people think. Few actually do.</p>
      </div>
      <div class="footer-divider" aria-hidden="true"></div>
      <div class="footer-sections">
        <nav class="footer-section footer-navigation" aria-label="Explore">
          <h2>Explore</h2>
          <a href="#home">Home</a>
          <a href="#story">About JUDO</a>
          <a href="#how-it-works">How to Play</a>
          <a href="#online-game">Play Online</a>
          <a href="/admin.html">Admin</a>
        </nav>
        <section class="footer-section footer-social" aria-labelledby="footer-social-title">
          <h2 id="footer-social-title">Social</h2>
          <div class="footer-social-links" data-public-social-links></div>
          <a class="footer-instagram" data-public-instagram href="${DEFAULT_INSTAGRAM_URL}" target="_blank" rel="noopener noreferrer" aria-label="JUDO on Instagram">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <rect x="3" y="3" width="18" height="18" rx="5" />
              <circle cx="12" cy="12" r="4" />
              <circle class="footer-instagram-dot" cx="17.5" cy="6.5" r="1" />
            </svg>
            <span>Instagram</span>
            <span aria-hidden="true">↗</span>
          </a>
        </section>
        <section class="footer-section footer-support" data-public-support aria-labelledby="footer-support-title" hidden>
          <h2 id="footer-support-title" data-public-support-title></h2>
          <a class="footer-support-email" href="mailto:judo.supportcare@gmail.com">
            <span data-public-support-email>judo.supportcare@gmail.com</span>
          </a>
        </section>
        <section class="footer-section footer-legal" aria-labelledby="footer-legal-title">
          <h2 id="footer-legal-title">Legal</h2>
          <button class="footer-policy-link" type="button" data-legal-policy="terms">Terms &amp; Conditions</button>
          <button class="footer-policy-link" type="button" data-legal-policy="privacy">Privacy Policy</button>
          <button class="footer-policy-link" type="button" data-legal-policy="refund">Refund Policy</button>
          <button class="footer-policy-link" type="button" data-legal-policy="community">Community Guidelines</button>
        </section>
      </div>
      <div class="footer-divider footer-divider-bottom" aria-hidden="true"></div>
      <div class="footer-bottom">© <span data-current-year></span> JUDO. All rights reserved.</div>
    </div>
  </footer>
  ${legalPoliciesMarkup()}
  ${customerPolicyConsentMarkup()}
  ${customerAuthenticationMarkup()}
  ${pwaInstallDialogMarkup()}
`;

renderHowToPlay(
  document.querySelector("[data-public-how-to-play-content]"),
  DEFAULT_HOW_TO_PLAY_CONTENT,
);
renderHowToPlay(
  document.querySelector("[data-game-how-to-play-content]"),
  DEFAULT_HOW_TO_PLAY_CONTENT,
  "dialog",
);
initializeCustomerSupportForms();
initializeCustomerNotifications();
initializeSiteTheme();
const pwaInstallExperience = initializePwaInstallExperience();

initLegalPolicies();
const customerPolicyConsent = initializeCustomerPolicyConsent();
let pwaInstallPendingConsentUid = null;
initSubscriptionCheckout({
  onPlayActivePlan: () => navigateToOnlineRoom(),
  onStartFreeTrial: startFreeTrial,
});
initCustomerAuthentication({
  getValidPlanIds: () => validSubscriptionPlanIds,
});
try {
  if (window.sessionStorage.getItem("judo-intro-v2-completed") === "true") {
    window.dispatchEvent(new Event(CUSTOMER_ENTRY_AUTH_REQUEST_EVENT));
  }
} catch (error) {
  console.error("Could not check whether the JUDO entry sign-in prompt was already completed.", error);
}
window.addEventListener(CUSTOMER_EMAIL_VERIFIED_EVENT, (event) => {
  const uid = event.detail?.uid;
  if (typeof uid === "string" && getCustomerAuth().currentUser?.uid === uid) {
    if (customerPolicyConsent.isAccepted()) {
      pwaInstallExperience.showAfterAccountVerification();
    } else {
      pwaInstallPendingConsentUid = uid;
    }
  }
});
window.addEventListener("judo:customer-policy-consent-accepted", () => {
  if (pendingPolicyCheckout) {
    const pendingCheckout = pendingPolicyCheckout;
    pendingPolicyCheckout = null;
    const user = getCustomerAuth().currentUser;
    if (user?.uid === pendingCheckout.uid && isCustomerSessionVerified(user)) {
      void beginPaidCheckout(pendingCheckout.intent);
    } else {
      setPaidCheckoutStatus("Your sign-in changed. Please select your plan again.", { isError: true });
    }
  }
  if (pwaInstallPendingConsentUid
    && getCustomerAuth().currentUser?.uid === pwaInstallPendingConsentUid) {
    pwaInstallPendingConsentUid = null;
    pwaInstallExperience.showAfterAccountVerification();
  }
});

const paidCheckoutHandoffKey = Symbol.for("judo.main.paid-checkout-handoff");
globalThis[paidCheckoutHandoffKey]?.abort();
const paidCheckoutHandoffController = new AbortController();
globalThis[paidCheckoutHandoffKey] = paidCheckoutHandoffController;
let paidCheckoutHandoffInProgress = false;
let activeRazorpayCheckout = null;
let pendingPolicyCheckout = null;
let requestedGameAccessType = null;
let planCardSyncToken = 0;
let lastConfirmedActivePlanUid = null;
let hasObservedInitialAuthState = false;
let lastEntitlementMonitorHadError = false;
let navigateToOnlineRoom = () => {
  window.location.hash = "#online-room";
};

async function syncActivePlanCards(auth = getCustomerAuth()) {
  const syncToken = ++planCardSyncToken;
  const user = auth.currentUser;
  if (!hasObservedInitialAuthState) {
    return;
  }
  if (!user || !isCustomerSessionVerified(user)) {
    lastConfirmedActivePlanUid = null;
    writeCachedActivePlanIds(null);
    setActiveSubscriptionPlanIds([]);
    return;
  }

  const cachedPlanIds = readCachedActivePlanIds(user.uid);
  if (lastConfirmedActivePlanUid !== user.uid && cachedPlanIds !== null) {
    setActiveSubscriptionPlanIds(cachedPlanIds);
  }

  try {
    const entitlements = await fetchCustomerEntitlements({ auth });
    if (syncToken !== planCardSyncToken || auth.currentUser?.uid !== user.uid) {
      return;
    }
    const now = Date.now();
    const activePlanIds = entitlements
      .filter((entitlement) => (
        customerEntitlementPlanIds.includes(entitlement.planId)
        && entitlement.startsAt <= now
        && (entitlement.expiresAt === null || entitlement.expiresAt > now)
      ))
      .flatMap((entitlement) => (
        entitlement.planId === "lifetime" ? validSubscriptionPlanIds : [entitlement.planId]
      ));
    lastConfirmedActivePlanUid = user.uid;
    writeCachedActivePlanIds(user.uid, activePlanIds);
    setActiveSubscriptionPlanIds(activePlanIds);
  } catch (error) {
    if (syncToken === planCardSyncToken && auth.currentUser?.uid === user.uid) {
      const code = error?.code;
      if (code === "unauthorized" || code === "forbidden" || code === "unauthenticated") {
        lastConfirmedActivePlanUid = null;
        writeCachedActivePlanIds(null);
        setActiveSubscriptionPlanIds([]);
      }
      // Keep the currently displayed button state on transient network/503 errors
      // so the gold LET'S PLAY / PLAY NOW button does not flicker back to red.
    }
  }
}

function openOnlineGameAfterPayment(verifiedPlanId = null) {
  const uid = getCustomerAuth().currentUser?.uid ?? null;
  if (verifiedPlanId && validSubscriptionPlanIds.includes(verifiedPlanId)) {
    if (uid) {
      lastConfirmedActivePlanUid = uid;
      writeCachedActivePlanIds(uid, [verifiedPlanId]);
    }
    setActiveSubscriptionPlanIds([verifiedPlanId]);
  }
  void syncActivePlanCards();
  for (const selector of ["#subscription-checkout", "#online-access", "#customer-auth-dialog"]) {
    const dialog = document.querySelector(selector);
    if (dialog?.open) {
      dialog.close();
    }
  }
}

function startFreeTrial() {
  const auth = getCustomerAuth();
  if (!auth.currentUser || !isCustomerSessionVerified(auth.currentUser)) {
    setFreeTrialStatus("Sign in with a verified email to start the free trial.");
    document.querySelector("[data-customer-auth-account]")?.click();
    return;
  }

  setFreeTrialStatus("Verifying free trial access…");
  void fetchCustomerFreeTrialAccess({ auth })
    .then((settings) => {
      if (!settings.enabled) {
        setFreeTrialStatus("The free trial is currently unavailable.");
        return;
      }
      setFreeTrialStatus("");
      requestedGameAccessType = "trial";
      navigateToOnlineRoom();
    })
    .catch((error) => {
      setFreeTrialStatus(error instanceof Error && error.message
        ? error.message
        : "Free trial access could not be verified right now.");
    });
}

function getCheckoutStatusMessage(error) {
  if (error instanceof CustomerPaymentError) {
    return error.message;
  }
  return "Checkout could not be started. Retry the same plan to safely check this attempt.";
}

async function getFreshCheckoutToken(auth, user, uid) {
  const token = await getIdToken(user, true);
  if (!token || auth.currentUser?.uid !== uid || !isCustomerSessionVerified(auth.currentUser)) {
    throw new CustomerPaymentError(
      "Your sign-in changed during checkout. Please sign in again before retrying.",
      "session-changed",
    );
  }
  return token;
}

function showPaymentAttemptStatus(attempt) {
  if (!attempt) {
    setPaidCheckoutStatus(
      "No unresolved payment attempt is recorded. Check your subscription access before trying again.",
    );
    return;
  }
  if (attempt.status === "verified") {
    const user = getCustomerAuth().currentUser;
    clearCustomerPaymentIdempotencyKey(user?.uid, attempt.planId);
    setPaidCheckoutStatus("Payment verified by JUDO. Your plan is now active.");
    openOnlineGameAfterPayment(attempt.planId);
    return;
  }
  if (attempt.status === "failed" || attempt.status === "created") {
    setPaidCheckoutStatus(
      "No captured payment is recorded. Select the same plan to retry the existing order.",
    );
    return;
  }
  if (attempt.status === "refunded" || attempt.status === "expired") {
    clearCustomerPaymentIdempotencyKey(getCustomerAuth().currentUser?.uid, attempt.planId);
    setPaidCheckoutStatus("This payment attempt is no longer active. Choose a plan to start a new order.");
    return;
  }
  setPaidCheckoutStatus(
    `Payment status is still being confirmed; no subscription is active yet. Retry the same plan later to recover this order; do not start a different payment. If it remains unresolved, contact JUDO support${attempt.orderId ? ` with Razorpay order ID ${attempt.orderId}` : ""}.`,
  );
}

async function checkPaymentAttempt(auth, user, uid) {
  const token = await getFreshCheckoutToken(auth, user, uid);
  return fetchCustomerPaymentOrderStatus({ token });
}

async function beginPaidCheckout(intent) {
  if (paidCheckoutHandoffInProgress || activeRazorpayCheckout) {
    return;
  }

  const plan = subscriptionPlans.find((candidate) => candidate.id === intent.planId);
  if (!plan) {
    setPaidCheckoutStatus("This plan is not currently available. Please choose another plan.", {
      isError: true,
    });
    return;
  }

  paidCheckoutHandoffInProgress = true;
  setSubscriptionCheckoutBusy(true);
  setPaidCheckoutStatus("Checking your sign-in and preparing a Test Mode payment order.");

  try {
    const auth = getCustomerAuth();
    const user = auth.currentUser;
    if (!user || !isCustomerSessionVerified(user)) {
      throw new CustomerPaymentError(
        "Sign in with a verified email before starting checkout.",
        "unauthorized",
      );
    }
    const uid = user.uid;
    if (!customerPolicyConsent.requireAcceptance()) {
      pendingPolicyCheckout = { intent, uid };
      setPaidCheckoutStatus(
        "Review and accept the current JUDO policies. Checkout will continue after you confirm.",
      );
      void customerPolicyConsent.refresh().then((accepted) => {
        if (accepted && pendingPolicyCheckout?.uid === uid
          && pendingPolicyCheckout.intent === intent) {
          pendingPolicyCheckout = null;
          void beginPaidCheckout(intent);
        }
      });
      return;
    }

    setPaidCheckoutStatus("Waiting for any checkout already open for this account.");
    await withCustomerCheckoutLock(uid, async () => {
      if (auth.currentUser?.uid !== uid || !isCustomerSessionVerified(auth.currentUser)) {
        throw new CustomerPaymentError(
          "Your sign-in changed while checkout was waiting. Please try again.",
          "session-changed",
        );
      }

      const razorpayPromise = loadRazorpayCheckout();
      const token = await getIdToken(user);
      if (!token || auth.currentUser?.uid !== uid || !isCustomerSessionVerified(auth.currentUser)) {
        throw new CustomerPaymentError(
          "Your sign-in changed during checkout. Please try again.",
          "session-changed",
        );
      }

      const currentAttempt = await fetchCustomerPaymentOrderStatus({ token });
      if (auth.currentUser?.uid !== uid || !isCustomerSessionVerified(auth.currentUser)) {
        throw new CustomerPaymentError(
          "Your sign-in changed during checkout. Please try again.",
          "session-changed",
        );
      }
      if (!currentAttempt) {
        clearCustomerPaymentIdempotencyKeysForCustomer(uid);
      }
      if (currentAttempt && ["payment_pending", "uncertain"].includes(currentAttempt.status)) {
        showPaymentAttemptStatus(currentAttempt);
        return;
      }
      if (currentAttempt && currentAttempt.planId !== plan.id
        && !["created", "failed"].includes(currentAttempt.status)) {
        showPaymentAttemptStatus(currentAttempt);
        return;
      }

      const couponCode = typeof intent.code === "string" ? intent.code : "";
      const idempotencyKey = getCustomerPaymentIdempotencyKey(uid, plan.id, couponCode);
      const order = await createCustomerPaymentOrder({
        planId: plan.id,
        couponCode,
        token,
        idempotencyKey,
      });

      if (auth.currentUser?.uid !== uid || !isCustomerSessionVerified(auth.currentUser)) {
        throw new CustomerPaymentError(
          "Your sign-in changed during checkout. Please sign in again before retrying.",
          "session-changed",
        );
      }
      if (order.freeAccess) {
        const entitlements = await fetchCustomerEntitlements({ auth });
        const now = Date.now();
        const grantIsActive = entitlements.some((entitlement) => (
          entitlement.planId === plan.id
          && entitlement.startsAt <= now
          && entitlement.expiresAt > now
          && order.startsAt === entitlement.startsAt
          && order.expiresAt === entitlement.expiresAt
        ));
        if (grantIsActive) {
          clearCustomerPaymentIdempotencyKey(uid, plan.id, couponCode);
          setPaidCheckoutStatus("Free subscription activated. Your plan is now active.");
          openOnlineGameAfterPayment(plan.id);
          return;
        }
        if (order.startsAt > now && entitlements.some((entitlement) => (
          entitlement.startsAt <= now && entitlement.expiresAt > now
        ))) {
          clearCustomerPaymentIdempotencyKey(uid, plan.id, couponCode);
          setPaidCheckoutStatus("Free subscription added. It will start after your current subscription ends.");
          return;
        }
        throw new CustomerPaymentError(
          "The free subscription is still being confirmed. Retry the same plan to safely check access.",
          "free-access-unconfirmed",
        );
      }
      if (order.amount < 100
        || order.amount > plan.priceMinorUnits
        || (!couponCode && order.amount !== plan.priceMinorUnits)
        || order.currency !== plan.currency) {
        throw new CustomerPaymentError(
          "The payment order does not match the selected plan. No checkout window was opened.",
          "order-plan-mismatch",
        );
      }

      setPaidCheckoutStatus("Opening secure Razorpay Test Mode checkout.");
      const Razorpay = await razorpayPromise;
      if (auth.currentUser?.uid !== uid || !isCustomerSessionVerified(auth.currentUser)) {
        throw new CustomerPaymentError(
          "Your sign-in changed during checkout. Please sign in again before retrying.",
          "session-changed",
        );
      }

      await new Promise((resolve, reject) => {
        let settled = false;
        let callbackPromise = null;
        const settle = () => {
          if (!settled) {
            settled = true;
            resolve();
          }
        };
        const reconcileAndShowStatus = async () => {
          try {
            const attempt = await checkPaymentAttempt(auth, user, uid);
            if (auth.currentUser?.uid !== uid || !isCustomerSessionVerified(auth.currentUser)) {
              throw new CustomerPaymentError(
                "Your sign-in changed during payment verification. Please sign in again.",
                "session-changed",
              );
            }
            if (!attempt) {
              try {
                const entitlements = await fetchCustomerEntitlements({ auth });
                if (hasActiveCustomerEntitlement(entitlements, customerEntitlementPlanIds)) {
                  const now = Date.now();
                  const activeEntitlement = entitlements.find((item) => (
                    customerEntitlementPlanIds.includes(item.planId)
                    && item.startsAt <= now
                    && (item.expiresAt === null || item.expiresAt > now)
                  ));
                  const activePlanId = activeEntitlement?.planId === "lifetime"
                    ? plan.id
                    : activeEntitlement?.planId ?? plan.id;
                  clearCustomerPaymentIdempotencyKey(uid, plan.id, couponCode);
                  setPaidCheckoutStatus("Payment verified by JUDO. Your plan is now active.");
                  openOnlineGameAfterPayment(activePlanId);
                  return;
                }
              } catch {
                // Fall through to status display when entitlement lookup is unavailable.
              }
            }
            showPaymentAttemptStatus(attempt);
          } catch (error) {
            setPaidCheckoutStatus(getCheckoutStatusMessage(error), { isError: true });
          }
        };
        const options = {
          key: order.keyId,
          amount: order.amount,
          currency: order.currency,
          name: "JUDO",
          description: `${plan.name} subscription`,
          order_id: order.orderId,
          handler: (result) => {
            callbackPromise = (async () => {
              setPaidCheckoutStatus("Checking payment details with JUDO's payment service.");
              try {
                if (!result
                  || result.razorpay_order_id !== order.orderId
                  || typeof result.razorpay_payment_id !== "string"
                  || typeof result.razorpay_signature !== "string") {
                  await reconcileAndShowStatus();
                  return;
                }
                const freshToken = await getFreshCheckoutToken(auth, user, uid);
                const paymentStatus = await verifyCustomerPayment({
                  orderId: order.orderId,
                  paymentId: result.razorpay_payment_id,
                  signature: result.razorpay_signature,
                  token: freshToken,
                });
                if (paymentStatus === "verified") {
                  clearCustomerPaymentIdempotencyKey(uid, plan.id, couponCode);
                  setPaidCheckoutStatus("Payment verified by JUDO. Your plan is now active.");
                  openOnlineGameAfterPayment(plan.id);
                } else if (paymentStatus === "failed") {
                  setPaidCheckoutStatus(
                    "The payment was not captured. Select the same plan to retry the existing order.",
                    { isError: true },
                  );
                } else if (paymentStatus === "refunded" || paymentStatus === "expired") {
                  clearCustomerPaymentIdempotencyKey(uid, plan.id, couponCode);
                  setPaidCheckoutStatus("This payment attempt is no longer active. Choose a plan to start a new order.");
                } else {
                  await reconcileAndShowStatus();
                }
              } catch (error) {
                setPaidCheckoutStatus(getCheckoutStatusMessage(error), { isError: true });
                await reconcileAndShowStatus();
              } finally {
                settle();
              }
            })();
            return callbackPromise;
          },
          modal: {
            ondismiss: async () => {
              activeRazorpayCheckout = null;
              if (callbackPromise) {
                await callbackPromise;
              } else {
                await reconcileAndShowStatus();
              }
              settle();
            },
          },
        };

        try {
          const checkout = new Razorpay(options);
          activeRazorpayCheckout = checkout;
          checkout.on("payment.failed", () => {
            void reconcileAndShowStatus();
          });
          checkout.open();
        } catch {
          void reconcileAndShowStatus();
          reject(new CustomerPaymentError(
            "Checkout could not be opened safely. Its outcome is unresolved; no new payment will be started.",
            "checkout-outcome-uncertain",
          ));
        }
      });
    });
  } catch (error) {
    setPaidCheckoutStatus(getCheckoutStatusMessage(error), { isError: true });
  } finally {
    paidCheckoutHandoffInProgress = false;
    activeRazorpayCheckout = null;
    setSubscriptionCheckoutBusy(false);
  }
}

window.addEventListener(CUSTOMER_CHECKOUT_AUTH_READY_EVENT, (event) => {
  const intent = createCustomerCheckoutIntent(
    event.detail,
    validSubscriptionPlanIds,
  );
  if (!intent) {
    setPaidCheckoutStatus("The selected plan is unavailable. Please choose a plan again.", {
      isError: true,
    });
    return;
  }
  void beginPaidCheckout(intent);
}, { signal: paidCheckoutHandoffController.signal });

function setPlainTextWithLineBreaks(element, text) {
  const fragment = document.createDocumentFragment();
  text.split("\n").forEach((line, index) => {
    if (index > 0) {
      fragment.append(document.createElement("br"));
    }
    fragment.append(document.createTextNode(line));
  });
  element.replaceChildren(fragment);
}

function isSafePublicHref(href) {
  if (typeof href !== "string") {
    return false;
  }
  if (/^#[A-Za-z0-9_-]{1,64}$/.test(href)) {
    return true;
  }
  try {
    const url = new URL(href);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

function renderPublicSupport(support) {
  const section = document.querySelector("[data-public-support]");
  if (!section) return;
  const title = section.querySelector("[data-public-support-title]");
  const email = section.querySelector("[data-public-support-email]");
  if (!support || typeof support.body !== "string") {
    section.hidden = true;
    return;
  }

  const supportEmail = support.body.trim();
  title.textContent = "Support";
  email.href = `mailto:${supportEmail}`;
  email.textContent = supportEmail;
  section.hidden = false;
}

let publishedOffers = [];
let publishedPenaltyCards = [];
let isPenaltyCardTemplatePreloadStarted = false;
let subscriptionPlanCatalogLoaded = false;

function applyPublicContent(content) {
  const siteContent = content.siteContent;
  const textTargets = [
    ["[data-public-hero-body]", siteContent.heroBody],
    ["[data-public-about-heading]", siteContent.aboutHeading],
    ["[data-public-about-body]", siteContent.aboutBody],
  ];
  textTargets.forEach(([selector, value]) => {
    const target = document.querySelector(selector);
    if (target && typeof value === "string" && value.trim()) {
      target.textContent = value;
    }
  });
  renderHowToPlay(
    document.querySelector("[data-public-how-to-play-content]"),
    content.howToPlayContent,
  );
  renderHowToPlay(
    document.querySelector("[data-game-how-to-play-content]"),
    content.howToPlayContent,
    "dialog",
  );

  const heroTitle = document.querySelector("[data-public-hero-title]");
  if (heroTitle && typeof siteContent.heroTitle === "string" && siteContent.heroTitle.trim()) {
    setPlainTextWithLineBreaks(heroTitle, siteContent.heroTitle);
  }

  const heroCta = document.querySelector("[data-public-hero-cta]");
  if (heroCta && typeof siteContent.heroCtaLabel === "string" && siteContent.heroCtaLabel.trim()) {
    const arrow = heroCta.querySelector("span");
    heroCta.replaceChildren(document.createTextNode(`${siteContent.heroCtaLabel} `));
    if (arrow) {
      heroCta.append(arrow);
    }
  }
  if (heroCta && isSafePublicHref(siteContent.heroCtaHref)) {
    heroCta.href = siteContent.heroCtaHref;
  }

  const ticker = document.querySelector("[data-public-ticker]");
  const noticeText = content.settings.tickerText || siteContent.noticeText || content.settings.bannerText;
  if (typeof noticeText === "string" && noticeText.trim()) {
    document.querySelectorAll("[data-public-notice]").forEach((item) => {
      item.textContent = noticeText;
    });
    ticker?.setAttribute("aria-label", `JUDO ticker: ${noticeText}`);
  }
  if (ticker && typeof content.settings.tickerAnimationEnabled === "boolean") {
    ticker.classList.toggle("is-animation-paused", !content.settings.tickerAnimationEnabled);
  }

  const instagramLink = document.querySelector("[data-public-instagram]");
  if (instagramLink && typeof content.settings.instagramUrl === "string") {
    try {
      const url = new URL(content.settings.instagramUrl);
      if (url.protocol === "https:" && ["instagram.com", "www.instagram.com"].includes(url.hostname)) {
        instagramLink.href = url.href;
      }
    } catch {
      console.warn("Ignoring invalid published Instagram URL; the current site link remains in place.");
    }
  }

  const socialContainer = document.querySelector("[data-public-social-links]");
  if (socialContainer && content.socialLinksAvailable) {
    socialContainer.replaceChildren();
    for (const socialLink of content.socialLinks) {
      const link = createSocialLinkElement(socialLink);
      if (link) {
        socialContainer.append(link);
      }
    }
    if (instagramLink) {
      instagramLink.hidden = content.instagramManaged;
    }
  }

  publishedOffers = content.offers;
  publishedPenaltyCards = content.penaltyCards;
  renderPublicOffers(publishedOffers, subscriptionPlans);
  setPublishedPolicies(content.policies);
  renderPublicSupport(content.policies.support);
}

let publicContentRefreshPromise = null;
let lastPublicContentRefreshAt = 0;

function refreshPublicContent(force = false) {
  if (publicContentRefreshPromise) return publicContentRefreshPromise;
  if (!force && Date.now() - lastPublicContentRefreshAt < 5_000) {
    return Promise.resolve();
  }
  lastPublicContentRefreshAt = Date.now();
  publicContentRefreshPromise = loadPublicContent()
    .then(applyPublicContent)
    .catch(() => {
      console.warn("Could not apply published JUDO content; the current site content remains visible.");
    })
    .finally(() => {
      publicContentRefreshPromise = null;
    });
  return publicContentRefreshPromise;
}

void refreshPublicContent(true).then(() => {
  void customerPolicyConsent.markPolicyContentReady();
  subscribeToPublishedPolicies((policies) => {
    setPublishedPolicies(policies);
    void customerPolicyConsent.refresh();
    renderPublicSupport(policies.support);
  });
});
window.addEventListener("focus", () => void refreshPublicContent());
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    void refreshPublicContent();
  }
});

void fetchCustomerPlans()
  .then((plans) => {
    subscriptionPlanCatalogLoaded = true;
    setSubscriptionPlans(plans);
    renderPublicOffers(publishedOffers, plans);
    void syncActivePlanCards();
  })
  .catch(() => {
    subscriptionPlanCatalogLoaded = false;
    setSubscriptionPlans([]);
    console.warn("Could not load subscription plans from the Worker.");
  });

void fetchFreeTrialSettings()
  .then((settings) => setFreeTrialSettings(settings))
  .catch((error) => {
    setFreeTrialSettings(null);
    console.warn("Could not verify free trial settings.", error);
  });

const pickJudoSection = app.querySelector("#shop");
const howToSection = app.querySelector("#how-it-works");
if (!pickJudoSection || !howToSection) {
  throw new Error("JUDO landing page sections could not be reordered.");
}
howToSection.before(pickJudoSection);

initInteractiveCards();

function initHeroCardMotion() {
  const card = document.querySelector(".game-box");
  if (!card) {
    throw new Error("JUDO hero card could not be initialized.");
  }

  function resetMotion() {
    card.style.setProperty("--hero-card-x", "0px");
    card.style.setProperty("--hero-card-y", "0px");
    card.style.setProperty("--hero-card-tilt-x", "0deg");
    card.style.setProperty("--hero-card-tilt-y", "0deg");
  }

  card.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch") {
      return;
    }

    const bounds = card.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / bounds.width - 0.5;
    const y = (event.clientY - bounds.top) / bounds.height - 0.5;

    card.style.setProperty("--hero-card-x", `${(x * 10).toFixed(2)}px`);
    card.style.setProperty("--hero-card-y", `${(y * 10).toFixed(2)}px`);
    card.style.setProperty("--hero-card-tilt-x", `${(y * -10).toFixed(2)}deg`);
    card.style.setProperty("--hero-card-tilt-y", `${(x * 10).toFixed(2)}deg`);
  });
  card.addEventListener("pointerenter", (event) => {
    if (event.pointerType !== "touch") {
      card.classList.add("is-hovered");
    }
  });
  card.addEventListener("pointerleave", () => {
    resetMotion();
    card.classList.remove("is-hovered");
  });
}

initHeroCardMotion();

function initOnlineAccess() {
  const accessSection = document.querySelector("#online-access");
  const accessMessage = accessSection?.querySelector("[data-online-access-message]");
  const closeButtons = accessSection ? [...accessSection.querySelectorAll("[data-close-online-access]")] : [];
  const choosePlanLink = accessSection?.querySelector("[data-close-online-access][href]");
  const homePage = document.querySelector("#main");
  const roomPage = document.querySelector("#online-room");
  const siteHeader = document.querySelector(".site-header");
  const roomSetupView = roomPage?.querySelector("[data-room-setup-view]");
  const roomCreatedView = roomPage?.querySelector("[data-room-created-view]");
  const roomTitle = document.querySelector("#room-title");
  const roomCreatedTitle = roomPage?.querySelector("#room-created-title");
  const siteFooter = document.querySelector(".site-footer");
  const skipLink = document.querySelector(".skip-link");
  const roomForm = roomPage?.querySelector("[data-room-setup-form]");
  const playerCount = roomPage?.querySelector("#room-player-count");
  const playerCountDisplay = roomPage?.querySelector("[data-player-count-display]");
  const playerCountStepButtons = roomPage
    ? [...roomPage.querySelectorAll("[data-player-count-step]")]
    : [];
  const playerRange = roomPage?.querySelector("[data-room-player-range]");
  const playerFields = roomPage?.querySelector("[data-room-player-fields]");
  const roomMessage = roomPage?.querySelector("[data-room-message]");
  const roomCreateButton = roomPage?.querySelector("[data-create-room]");
  const roomAccessWarning = roomPage?.querySelector("[data-room-access-warning]");
  const createdRoomId = roomPage?.querySelector("[data-room-created-id]");
  const createdPlayerCount = roomPage?.querySelector("[data-room-created-count]");
  const roomPlayerSummary = roomPage?.querySelector("[data-room-player-summary]");
  const backToRoomButton = roomPage?.querySelector("[data-back-to-room]");
  const startGameButton = roomPage?.querySelector("[data-start-game]");
  const gameView = roomPage?.querySelector("[data-room-game-view]");
  const gameTitle = roomPage?.querySelector("#game-title");
  const gameCurrentRound = roomPage?.querySelector("[data-game-current-round]");
  const gameCurrentPosition = roomPage?.querySelector("[data-game-current-position]");
  const gameCurrentPlayer = roomPage?.querySelector("[data-game-current-player]");
  const gameTruthCount = roomPage?.querySelector("[data-game-truth-count]");
  const gameDareCount = roomPage?.querySelector("[data-game-dare-count]");
  const gameChoiceGuidance = roomPage?.querySelector("[data-game-choice-guidance]");
  const gameCardStage = roomPage?.querySelector(".game-card-stage");
  const gameCardTools = roomPage?.querySelector("[data-game-card-tools]");
  const gameCardFlip = roomPage?.querySelector("[data-game-card-flip]");
  const gameCardBack = roomPage?.querySelector("[data-game-card-back]");
  const gameCardHint = roomPage?.querySelector("[data-game-card-hint]");
  const gameCardFront = roomPage?.querySelector("[data-game-card-front]");
  const gameCardContent = roomPage?.querySelector("[data-game-card-content]");
  const gameCardRotateButton = roomPage?.querySelector("[data-game-card-rotate]");
  const gameCardRotateLabel = roomPage?.querySelector("[data-game-card-rotate-label]");
  const gamePenaltyCardButton = roomPage?.querySelector("[data-game-penalty-card]");
  const gamePenaltyDialog = roomPage?.querySelector("[data-game-penalty-dialog]");
  const gamePenaltyCloseButton = roomPage?.querySelector("[data-game-penalty-close]");
  const gamePenaltyConfirmButton = roomPage?.querySelector("[data-game-penalty-confirm]");
  const gamePenaltyViewPlansButton = roomPage?.querySelector("[data-game-penalty-view-plans]");
  const gamePenaltyStatus = roomPage?.querySelector("[data-game-penalty-status]");
  const gamePenaltyArtworkWrap = roomPage?.querySelector("[data-game-penalty-card-display]");
  const gameOverReportButton = roomPage?.querySelector("[data-game-over-report]");
  const gameCardStatus = roomPage?.querySelector("[data-game-card-status]");
  const gameTruthPrompt = roomPage?.querySelector("[data-game-truth-prompt]");
  const gameDarePrompt = roomPage?.querySelector("[data-game-dare-prompt]");
  const gameChoicePanel = roomPage?.querySelector("[data-game-choice-panel]");
  const gameRuleWarning = roomPage?.querySelector("[data-game-rule-warning]");
  const gameChoiceButtons = gameView ? [...gameView.querySelectorAll("[data-game-choice]")] : [];
  const gamePendingPanel = roomPage?.querySelector("[data-game-pending]");
  const gamePendingCategory = roomPage?.querySelector("[data-game-pending-category]");
  const cardReportOpenButton = roomPage?.querySelector("[data-card-report-open]");
  const cardReportDialog = roomPage?.querySelector("[data-card-report-dialog]");
  const cardReportForm = roomPage?.querySelector("[data-card-report-form]");
  const cardReportStatus = roomPage?.querySelector("[data-card-report-status]");
  const cardReportContext = roomPage?.querySelector("[data-card-report-context]");
  const cardReportSubmitButton = roomPage?.querySelector("[data-card-report-submit]");
  const cardReportCancelButtons = roomPage ? [...roomPage.querySelectorAll("[data-card-report-cancel]")] : [];
  const cardReportToast = roomPage?.querySelector("[data-card-report-toast]");
  const gameConfirmTurnButton = roomPage?.querySelector("[data-game-confirm-turn]");
  const gameBackButton = roomPage?.querySelector("[data-back-to-created]");
  const gameHowToPlayButton = roomPage?.querySelector("[data-game-how-to-play]");
  const gameOverView = roomPage?.querySelector("[data-game-over-view]");
  const gameOverTitle = roomPage?.querySelector("#game-over-title");
  const gamePlayAgainButton = roomPage?.querySelector("[data-game-play-again]");
  const gameBackHomeButton = roomPage?.querySelector("[data-game-back-home]");
  const gameViewPlansButton = roomPage?.querySelector("[data-game-view-plans]");
  const gameHomeCopy = roomPage?.querySelector("[data-game-home-copy]");
  const gamePlansCopy = roomPage?.querySelector("[data-game-plans-copy]");
  const gameOverReviewStatus = roomPage?.querySelector("[data-game-over-review-status]");
  const howToPlayDialog = document.querySelector("[data-how-to-play]");
  const howToPlayPanel = howToPlayDialog?.querySelector("[data-how-to-play-panel]");
  const howToPlayContinueButton = howToPlayDialog?.querySelector("[data-how-to-play-continue]");
  const firstPlayReviewDialog = document.querySelector("[data-first-play-review]");
  const reviewAskView = firstPlayReviewDialog?.querySelector("[data-review-ask-view]");
  const reviewAskTitle = firstPlayReviewDialog?.querySelector("[data-review-ask-title]");
  const firstPlayReviewForm = firstPlayReviewDialog?.querySelector("[data-first-play-review-form]");
  const reviewSkipButton = firstPlayReviewDialog?.querySelector("[data-review-skip]");
  const reviewSubmitButton = firstPlayReviewDialog?.querySelector("[data-review-submit]");
  const reviewRatingButtons = firstPlayReviewDialog ? [...firstPlayReviewDialog.querySelectorAll("[data-review-rating]")] : [];
  const reviewRatingCaption = firstPlayReviewDialog?.querySelector("[data-review-rating-caption]");
  const reviewCommentInput = firstPlayReviewDialog?.querySelector("[data-review-comment]");
  const reviewCharCount = firstPlayReviewDialog?.querySelector("[data-review-char-count]");
  const reviewStatus = firstPlayReviewDialog?.querySelector("[data-review-status]");
  const reviewOutcomeView = firstPlayReviewDialog?.querySelector("[data-review-outcome-view]");
  const reviewOutcomeArt = firstPlayReviewDialog?.querySelector("[data-review-outcome-art]");
  const reviewOutcomeTitle = firstPlayReviewDialog?.querySelector("[data-review-outcome-title]");
  const reviewOutcomeBody = firstPlayReviewDialog?.querySelector("[data-review-outcome-body]");
  const reviewOutcomeStatus = firstPlayReviewDialog?.querySelector("[data-review-outcome-status]");
  const reviewShareButton = firstPlayReviewDialog?.querySelector("[data-review-share]");
  const reviewDoneButton = firstPlayReviewDialog?.querySelector("[data-review-done]");

  if (!accessSection || !accessMessage || !choosePlanLink || closeButtons.length === 0
    || !homePage || !roomPage || !siteHeader || !roomSetupView || !roomCreatedView || !roomTitle || !roomCreatedTitle
    || !siteFooter || !skipLink || !roomForm || !playerCount || !playerCountDisplay
    || playerCountStepButtons.length !== 2 || !playerRange || !playerFields || !roomMessage
    || !roomCreateButton
    || !roomAccessWarning || !createdRoomId || !createdPlayerCount || !roomPlayerSummary || !backToRoomButton
    || !startGameButton || !gameView || !gameTitle || !gameCurrentRound || !gameCurrentPosition || !gameCurrentPlayer
    || !gameTruthCount || !gameDareCount || !gameChoiceGuidance
    || !gameCardStage || !gameCardTools || !gameCardFlip || !gameCardBack || !gameCardHint || !gameCardFront
    || !gameCardContent || !gameCardRotateButton || !gameCardRotateLabel || !gamePenaltyCardButton
    || !gamePenaltyDialog || !gamePenaltyCloseButton || !gamePenaltyConfirmButton || !gamePenaltyViewPlansButton || !gamePenaltyStatus
    || !gamePenaltyArtworkWrap
    || !gameOverReportButton
    || !gameCardStatus || !gameTruthPrompt || !gameDarePrompt || !gameChoicePanel
    || !gameRuleWarning || gameChoiceButtons.length !== 2
    || !gamePendingPanel || !gamePendingCategory || !cardReportOpenButton
    || !cardReportDialog || !cardReportForm || !cardReportStatus || !cardReportContext || !cardReportSubmitButton
    || cardReportCancelButtons.length !== 1 || !cardReportToast
    || !gameConfirmTurnButton || !gameBackButton || !gameHowToPlayButton || !gameOverView || !gameOverTitle
    || !gamePlayAgainButton || !gameBackHomeButton || !gameViewPlansButton
    || !gameHomeCopy || !gamePlansCopy
    || !howToPlayDialog || !howToPlayPanel || !howToPlayContinueButton) {
    throw new Error("JUDO Online access could not be initialized.");
  }

  try {
    clearLegacySubscriptionAccess(window.localStorage);
  } catch {
    console.warn("Could not clear obsolete browser subscription data.");
  }

  let roomViewInitialized = false;
  let gameState = null;
  let activeGameAccess = null;
  let activePenaltyCard = null;
  let isCheckingPenaltyAccess = false;
  let activeGameRoomId = null;
  let activeGameId = null;
  let isStartingGame = false;
  let isGameCardRevealed = false;
  let isGameCardRotated = false;
  let isHowToPlayClosing = false;
  let howToPlayReturnFocus = null;
  let routeRenderToken = 0;
  let selectedReviewRating = 0;
  let isSubmittingReview = false;
  let isDismissingReview = false;
  let isReviewDialogClosing = false;
  let activeReportCard = null;
  let lastPlayedCard = null;
  let isSubmittingCardReport = false;
  let cardReportToastTimeout = null;
  const reviewState = {
    uid: null,
    checked: false,
    hasReviewed: false,
    hasCompletedFirstGame: false,
    dismissed: false,
    reviewJourneyCompleted: false,
    completedGamesCount: 0,
    reviewRequestCount: 0,
    reviewSubmissionCount: 0,
    pendingPromptGameId: null,
    accessType: null,
    planId: null,
    inFlight: null,
  };

  function capturePlayMetrics() {
    if (!gameState) {
      return { playersCount: 2, roundsPlayed: 1, cardsCompleted: 1 };
    }
    return {
      playersCount: Math.min(20, Math.max(2, gameState.players.length || 2)),
      roundsPlayed: Math.max(1, gameState.round || 1),
      cardsCompleted: Math.max(1, gameState.usedChallengeIds.length || 1),
    };
  }

  function applyCustomerReviewStatus(result) {
    reviewState.checked = true;
    reviewState.hasReviewed = result.hasReviewed;
    reviewState.hasCompletedFirstGame = result.hasCompletedFirstGame;
    reviewState.dismissed = result.dismissed;
    reviewState.reviewJourneyCompleted = result.reviewJourneyCompleted;
    reviewState.completedGamesCount = result.completedGamesCount;
    reviewState.reviewRequestCount = result.reviewRequestCount;
    reviewState.reviewSubmissionCount = result.reviewSubmissionCount;
    reviewState.pendingPromptGameId = result.shouldPrompt ? result.promptGameId : null;
    reviewState.accessType = result.accessType;
    reviewState.planId = result.planId;
  }

  function setReviewRating(rating) {
    selectedReviewRating = rating;
    reviewRatingButtons.forEach((button) => {
      const value = Number(button.dataset.reviewRating);
      const isSelected = value === rating;
      button.classList.toggle("is-selected", isSelected);
      button.setAttribute("aria-pressed", String(isSelected));
    });
    if (reviewRatingCaption) {
      reviewRatingCaption.textContent = "Tap how this game felt";
    }
  }

  function setReviewFormStatus(message = "", state = "") {
    if (!reviewStatus) {
      return;
    }
    reviewStatus.textContent = message;
    reviewStatus.hidden = !message;
    if (state) {
      reviewStatus.dataset.state = state;
    } else {
      delete reviewStatus.dataset.state;
    }
  }

  async function refreshCustomerReviewStatus(user, force = false) {
    if (!user || !isCustomerSessionVerified(user)) {
      reviewState.uid = null;
      reviewState.checked = false;
      reviewState.hasReviewed = false;
      reviewState.hasCompletedFirstGame = false;
      reviewState.dismissed = false;
      reviewState.reviewJourneyCompleted = false;
      reviewState.completedGamesCount = 0;
      reviewState.reviewRequestCount = 0;
      reviewState.reviewSubmissionCount = 0;
      reviewState.pendingPromptGameId = null;
      reviewState.accessType = null;
      reviewState.planId = null;
      reviewState.inFlight = null;
      return;
    }

    if (!force && reviewState.uid === user.uid && reviewState.checked) {
      return;
    }
    if (reviewState.uid === user.uid && reviewState.inFlight) {
      return reviewState.inFlight;
    }

    const targetUid = user.uid;
    reviewState.uid = targetUid;
    reviewState.checked = false;
    reviewState.hasReviewed = false;
    reviewState.hasCompletedFirstGame = false;
    reviewState.dismissed = false;
    reviewState.reviewJourneyCompleted = false;
    reviewState.completedGamesCount = 0;
    reviewState.reviewRequestCount = 0;
    reviewState.reviewSubmissionCount = 0;
    reviewState.pendingPromptGameId = null;
    reviewState.accessType = null;
    reviewState.planId = null;

    const promise = (async () => {
      try {
        const result = await fetchCustomerReviewStatus({ user });
        if (reviewState.uid !== targetUid) {
          return;
        }
        applyCustomerReviewStatus(result);
      } catch (error) {
        if (reviewState.uid !== targetUid) {
          return;
        }
        console.warn("Could not check customer first-play review status.", error);
      } finally {
        if (reviewState.uid === targetUid) {
          reviewState.inFlight = null;
        }
      }
    })();

    reviewState.inFlight = promise;
    return promise;
  }

  function showReviewOutcome(rating) {
    if (!reviewAskView || !reviewOutcomeView || !reviewOutcomeArt
      || !reviewOutcomeTitle || !reviewOutcomeBody || !reviewShareButton || !reviewDoneButton) {
      closeFirstPlayReviewDialog(false);
      return;
    }

    const isPositive = rating >= 4;
    const headline = isPositive ? "Glad you had a good time! ❤️" : "We hear you. ❤️";
    const lines = isPositive
      ? [
        "Good games are even better when shared.",
        "Know someone who'd love JUDO? Bring your friends, family or your entire gang into the fun.",
        "Share JUDO with them and let the good times roll!",
      ]
      : [
        "Thanks for being honest with us.",
        "We're always looking to make JUDO better, and your feedback genuinely helps.",
        "We'll keep working on it. No filter, no excuses.",
      ];

    reviewOutcomeTitle.textContent = headline;
    reviewOutcomeArt.dataset.tone = isPositive ? "positive" : "listening";
    firstPlayReviewDialog.setAttribute("aria-labelledby", "first-play-review-outcome-title");
    reviewOutcomeBody.replaceChildren(...lines.map((line) => {
      const paragraph = document.createElement("p");
      paragraph.textContent = line;
      return paragraph;
    }));
    reviewShareButton.textContent = "Send it to your friends";
    reviewShareButton.hidden = !isPositive;
    reviewDoneButton.hidden = false;
    reviewDoneButton.textContent = "Close";
    if (reviewOutcomeStatus) {
      reviewOutcomeStatus.textContent = "";
      reviewOutcomeStatus.hidden = true;
      delete reviewOutcomeStatus.dataset.state;
    }

    reviewAskView.hidden = true;
    reviewOutcomeView.hidden = false;
    requestAnimationFrame(() => {
      (isPositive ? reviewShareButton : reviewDoneButton)?.focus({ preventScroll: true });
    });
  }

  function openFirstPlayReviewDialog() {
    if (!firstPlayReviewDialog || firstPlayReviewDialog.open || isReviewDialogClosing) {
      return;
    }
    firstPlayReviewDialog.setAttribute("aria-labelledby", "first-play-review-title");
    setReviewRating(0);
    setReviewFormStatus("");
    if (reviewAskView) {
      reviewAskView.hidden = false;
    }
    if (reviewOutcomeView) {
      reviewOutcomeView.hidden = true;
    }
    if (reviewShareButton) {
      reviewShareButton.hidden = true;
    }
    if (reviewCommentInput) {
      reviewCommentInput.value = "";
    }
    if (reviewCharCount) {
      reviewCharCount.textContent = "0 / 600";
    }
    if (reviewSubmitButton) {
      reviewSubmitButton.disabled = false;
      reviewSubmitButton.textContent = "Send Feedback";
    }
    if (reviewSkipButton) {
      reviewSkipButton.disabled = false;
      reviewSkipButton.textContent = "Maybe Later";
    }
    if (!firstPlayReviewDialog.open) {
      firstPlayReviewDialog.showModal();
    }
    requestAnimationFrame(() => reviewAskTitle?.focus({ preventScroll: true }));
  }

  function closeReviewDialogWithAnimation(afterClose) {
    if (!firstPlayReviewDialog?.open) {
      afterClose?.();
      return;
    }

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      firstPlayReviewDialog.close();
      afterClose?.();
      return;
    }

    isReviewDialogClosing = true;
    firstPlayReviewDialog.classList.add("is-closing");
    window.setTimeout(() => {
      firstPlayReviewDialog.close();
      firstPlayReviewDialog.classList.remove("is-closing");
      isReviewDialogClosing = false;
      if (!afterClose && !gameOverView.hidden) {
        requestAnimationFrame(() => gameOverTitle.focus({ preventScroll: true }));
      }
      afterClose?.();
    }, 380);
  }

  async function closeFirstPlayReviewDialog(markDismissed = true, afterClose = null) {
    if (isSubmittingReview || isDismissingReview || isReviewDialogClosing) {
      return;
    }
    if (markDismissed
      && !reviewState.reviewJourneyCompleted
      && reviewState.pendingPromptGameId) {
      const user = getCustomerAuth().currentUser;
      if (!isCustomerSessionVerified(user) || user.uid !== reviewState.uid) {
        setReviewFormStatus("Sign in again to save your choice.", "error");
        return;
      }

      isDismissingReview = true;
      if (reviewSkipButton) {
        reviewSkipButton.disabled = true;
      }
      try {
        const status = await dismissCustomerFirstGameReview({
          user,
          promptGameId: reviewState.pendingPromptGameId,
        });
        if (getCustomerAuth().currentUser?.uid !== user.uid) {
          throw new Error("Your sign-in changed before the review choice was saved.");
        }
        applyCustomerReviewStatus(status);
        if (!status.dismissed && !status.reviewJourneyCompleted) {
          throw new Error("Your review choice was not saved. Please try again.");
        }
      } catch (error) {
        if (error?.code === "conflict") {
          await refreshCustomerReviewStatus(user, true);
          if (reviewState.checked && reviewState.uid === user.uid) {
            closeReviewDialogWithAnimation(afterClose);
            return;
          }
        }
        setReviewFormStatus(
          error instanceof Error && error.message
            ? error.message
            : "Could not save your choice. Please try again.",
          "error",
        );
        return;
      } finally {
        isDismissingReview = false;
        if (reviewSkipButton) {
          reviewSkipButton.disabled = false;
        }
      }
    }
    closeReviewDialogWithAnimation(afterClose);
  }

  const entitlementMonitor = createCustomerEntitlementMonitor({
    fetchEntitlements: () => {
      lastEntitlementMonitorHadError = false;
      return fetchCustomerEntitlements();
    },
    planIds: customerEntitlementPlanIds,
    onError: () => {
      lastEntitlementMonitorHadError = true;
    },
    onAccessChange: (unlocked) => {
      if (unlocked) {
        lastEntitlementMonitorHadError = false;
        void syncActivePlanCards(getCustomerAuth());
        return;
      }
      if (!lastEntitlementMonitorHadError) {
        lastConfirmedActivePlanUid = getCustomerAuth().currentUser?.uid ?? null;
        writeCachedActivePlanIds(lastConfirmedActivePlanUid, []);
        setActiveSubscriptionPlanIds([]);
      }
      if (window.location.hash === "#online-room") {
        void fetchCustomerFreeTrialAccess()
          .then((settings) => {
            if (!settings.enabled && !roomPage.hidden && window.location.hash === "#online-room") {
              lockRoom({
                unlocked: false,
                message: "Sign in and verify an active subscription or enabled free trial to continue playing.",
              });
            }
          })
          .catch(() => {
            if (!roomPage.hidden && window.location.hash === "#online-room") {
              lockRoom({
                unlocked: false,
                message: "Customer access could not be verified. Sign in again to continue playing.",
              });
            }
          });
      }
    },
    onError: (error) => {
      console.warn("Could not verify customer subscription access.", error);
    },
  });

  async function getAccessStatus() {
    if (requestedGameAccessType !== "trial" && await entitlementMonitor.refresh()) {
      return { unlocked: true, isFreeTrial: false, cardLimit: null, message: "" };
    }

    try {
      const settings = await fetchCustomerFreeTrialAccess();
      if (settings.enabled) {
        return {
          unlocked: true,
          isFreeTrial: true,
          cardLimit: settings.cardLimit,
          maxPlayers: settings.maxPlayers,
          message: "",
        };
      }
      return {
        unlocked: false,
        message: "Sign in and verify an active subscription or enabled free trial to create an online room.",
      };
    } catch (error) {
      return {
        unlocked: false,
        message: error instanceof Error && error.message
          ? error.message
          : "Customer access could not be verified right now.",
      };
    }
  }

  function applyRoomPlayerLimit(maxPlayers, names = null) {
    if (!Number.isSafeInteger(maxPlayers) || maxPlayers < 2 || maxPlayers > 20) {
      throw new Error("The maximum player setting is invalid.");
    }
    const previousNames = names
      ?? [...playerFields.querySelectorAll("[data-player-name]")].map((input) => input.value);
    const previousCount = Number(playerCount.value) || 2;
    const requestedCount = names ? names.length : previousCount;
    const selectedCount = Math.max(2, Math.min(requestedCount, maxPlayers));
    playerCount.replaceChildren(...getAllowedPlayerCounts(maxPlayers).map((count) => {
      const option = document.createElement("option");
      option.value = String(count);
      option.textContent = `${count} PLAYERS`;
      return option;
    }));
    playerCount.value = String(selectedCount);
    if (names || previousCount > maxPlayers) {
      renderPlayerFields(previousNames.slice(0, selectedCount));
    }
    updatePlayerCountDisplay();
  }

  function updatePlayerCountDisplay() {
    const count = Number(playerCount.value);
    const maximum = Number(playerCount.options[playerCount.options.length - 1]?.value);
    playerCountDisplay.textContent = String(count).padStart(2, "0");
    playerCountDisplay.setAttribute("aria-label", `${count} players selected`);
    playerRange.textContent = `${String(count).padStart(2, "0")} PLAYERS SELECTED / UNLIMITED LORE`;
    playerCountStepButtons.forEach((button) => {
      button.disabled = Number(button.dataset.playerCountStep) < 0
        ? count <= 2
        : count >= maximum;
    });
  }

  function renderPlayerFields(names = []) {
    const count = Number(playerCount.value);
    const fields = document.createDocumentFragment();

    for (let index = 0; index < count; index += 1) {
      const field = document.createElement("div");
      field.className = "room-player-field";

      const label = document.createElement("label");
      label.htmlFor = `room-player-name-${index + 1}`;
      label.textContent = `PLAYER ${String(index + 1).padStart(2, "0")} NAME`;

      const input = document.createElement("input");
      input.className = "online-access-input room-player-input";
      input.id = label.htmlFor;
      input.name = `player-${index + 1}`;
      input.type = "text";
      input.autocomplete = "off";
      input.value = typeof names[index] === "string" ? names[index] : "";
      input.setAttribute("data-player-name", "");
      input.setAttribute("aria-describedby", "room-message");
      input.addEventListener("input", () => {
        input.removeAttribute("aria-invalid");
        roomMessage.textContent = "";
      });

      field.append(label, input);
      fields.append(field);
    }

    playerFields.replaceChildren(fields);
    updatePlayerCountDisplay();
  }

  function renderRoomCreated(session, focusTitle = true) {
    createdRoomId.textContent = session.roomId;
    createdPlayerCount.textContent = `${session.playerCount} ${session.playerCount === 1 ? "PLAYER" : "PLAYERS"}`;
    roomPlayerSummary.replaceChildren();

    session.players.forEach((name, index) => {
      const player = document.createElement("li");
      const position = document.createElement("span");
      position.className = "room-player-number";
      position.textContent = `PLAYER ${String(index + 1).padStart(2, "0")}`;
      const playerName = document.createElement("strong");
      playerName.textContent = name;
      player.append(position, playerName);
      roomPlayerSummary.append(player);
    });

    roomSetupView.hidden = true;
    roomCreatedView.hidden = false;
    gameView.hidden = true;
    gameOverView.hidden = true;
    roomPage.setAttribute("aria-labelledby", "room-created-title");
    skipLink.href = "#room-created-title";
    if (focusTitle) {
      requestAnimationFrame(() => roomCreatedTitle.focus({ preventScroll: true }));
    }
  }

  function showRoomSetup() {
    roomCreatedView.hidden = true;
    gameView.hidden = true;
    gameOverView.hidden = true;
    roomSetupView.hidden = false;
    roomPage.setAttribute("aria-labelledby", "room-title");
    skipLink.href = "#room-title";
    requestAnimationFrame(() => playerFields.querySelector("[data-player-name]")?.focus({ preventScroll: true }));
  }

  function renderGameTurn() {
    if (!isPenaltyCardTemplatePreloadStarted) {
      const penaltyCardTemplate = new Image();
      penaltyCardTemplate.fetchPriority = "low";
      penaltyCardTemplate.src = PENALTY_CARD_TEMPLATE_URL;
      isPenaltyCardTemplatePreloadStarted = true;
    }

    const playerIndex = gameState.currentPlayerIndex;
    const pendingChoice = gameState.pendingChoice;
    const currentChallenge = gameState.challengeDeck[gameState.challengeIndex];
    document.title = "ROOM — JUDO";
    gameCurrentRound.textContent = `ROUND ${String(gameState.round).padStart(2, "0")}`;
    gameCurrentPosition.textContent = `PLAYER ${String(playerIndex + 1).padStart(2, "0")} OF ${gameState.players.length}`;
    gameCurrentPlayer.textContent = gameState.players[playerIndex];
    const choiceCounts = gameState.playerChoiceCounts[playerIndex];
    const previousChoices = gameState.playerHistories[playerIndex];
    gameTruthCount.textContent = String(choiceCounts.truth);
    gameDareCount.textContent = String(choiceCounts.dare);
    if (previousChoices.length === 2 && previousChoices[0] === previousChoices[1]) {
      const requiredChoice = previousChoices[0] === "TRUTH" ? "DARE" : "TRUTH";
      gameChoiceGuidance.textContent = `YOU CHOSE ${previousChoices[0]} TWICE IN A ROW. CHOOSE ${requiredChoice} THIS TURN.`;
    } else {
      gameChoiceGuidance.textContent = "CHOOSE TRUTH OR DARE. YOU CAN'T PICK THE SAME CATEGORY THREE TIMES IN A ROW.";
    }
    gameCardStatus.textContent = `${gameState.usedChallengeIds.length} OF ${gameState.challengeDeck.length} CARDS USED`;
    gameTruthPrompt.textContent = currentChallenge.truth;
    gameDarePrompt.textContent = currentChallenge.dare;
    gameCardContent.classList.toggle("is-rotated", isGameCardRotated);
    gameCardRotateButton.setAttribute("aria-pressed", String(isGameCardRotated));
    const rotateToCategory = isGameCardRotated ? "TRUTH" : "DARE";
    gameCardRotateLabel.textContent = `ROTATE TO READ ${rotateToCategory}`;
    gameCardRotateButton.setAttribute("aria-label", `Rotate card 180 degrees to read ${rotateToCategory.toLowerCase()}`);
    gameTruthPrompt.classList.remove("is-selected");
    gameDarePrompt.classList.remove("is-selected");
    gameView.hidden = false;
    roomSetupView.hidden = true;
    roomCreatedView.hidden = true;
    gameOverView.hidden = true;
    roomPage.setAttribute("aria-labelledby", "game-title");
    skipLink.href = "#game-title";
    gameCardStage.hidden = false;
    gameCardTools.hidden = false;
    gameConfirmTurnButton.disabled = !pendingChoice;
    gameCardRotateButton.disabled = !isGameCardRevealed;
    gamePenaltyCardButton.disabled = gameCardRotateButton.disabled || !currentChallenge || gameState.isComplete;
    gamePenaltyCardButton.title = gamePenaltyCardButton.disabled
      ? "Reveal the card to use the Penalty Card"
      : "Open the Penalty Card";
    gameCardFlip.classList.toggle("is-revealed", isGameCardRevealed);
    gameCardBack.disabled = isGameCardRevealed;
    if (isGameCardRevealed) {
      gameCardBack.setAttribute("aria-hidden", "true");
      gameCardFront.removeAttribute("aria-hidden");
    } else {
      gameCardBack.removeAttribute("aria-hidden");
      gameCardFront.setAttribute("aria-hidden", "true");
    }
    gameCardHint.textContent = "TAP TO REVEAL";
    gameCardBack.setAttribute("aria-label", "Tap the card to reveal it");
    gameChoicePanel.hidden = !isGameCardRevealed || Boolean(pendingChoice);
    gamePendingPanel.hidden = !pendingChoice;
    cardReportOpenButton.hidden = false;
    gameRuleWarning.hidden = true;
    gameRuleWarning.textContent = "";
    gameChoiceButtons.forEach((button) => button.classList.remove("is-required"));
    if (pendingChoice) {
      gamePendingCategory.textContent = `${pendingChoice} SELECTED`;
    }
    requestAnimationFrame(() => {
      const currentFocusTarget = pendingChoice
        ? gameConfirmTurnButton
        : isGameCardRevealed ? gameChoiceButtons[0] : gameCardBack;
      currentFocusTarget.focus({ preventScroll: true });
    });
  }

  function openCardReport() {
    if (!activeGameId) {
      cardReportStatus.textContent = "This game could not be identified. Sign in again and retry.";
      cardReportStatus.hidden = false;
      return;
    }

    activeReportCard = lastPlayedCard;
    cardReportForm.reset();
    cardReportStatus.textContent = "";
    cardReportStatus.hidden = true;
    cardReportContext.textContent = activeReportCard
      ? `Card ${String(activeReportCard.cardNumber).padStart(2, "0")} · ${activeReportCard.category}`
      : "No card selected";
    cardReportDialog.showModal();
    requestAnimationFrame(() => cardReportForm.querySelector('input[name="reason"]')?.focus({ preventScroll: true }));
  }

  function showCardReportToast() {
    window.clearTimeout(cardReportToastTimeout);
    cardReportToast.hidden = false;
    cardReportToastTimeout = window.setTimeout(() => {
      cardReportToast.hidden = true;
      cardReportToastTimeout = null;
    }, 3_000);
  }

  async function submitCardReport(event) {
    event.preventDefault();
    if (isSubmittingCardReport) return;
    const selectedReason = cardReportForm.querySelector('input[name="reason"]:checked');
    const commentInput = cardReportForm.elements.comment;
    const user = getCustomerAuth().currentUser;
    if (!selectedReason) {
      cardReportStatus.textContent = "Choose a reason before submitting your report.";
      cardReportStatus.hidden = false;
      return;
    }
    if (!user?.uid || !isCustomerSessionVerified(user) || !activeGameId) {
      cardReportStatus.textContent = "Your report could not be linked to this game. Sign in again and retry.";
      cardReportStatus.hidden = false;
      return;
    }

    isSubmittingCardReport = true;
    cardReportSubmitButton.disabled = true;
    cardReportCancelButtons.forEach((button) => { button.disabled = true; });
    cardReportStatus.textContent = "Submitting report...";
    cardReportStatus.hidden = false;
    try {
      const reportRef = doc(collection(customerDb, "cardReports"));
      await setDoc(reportRef, {
        reportId: reportRef.id,
        cardId: activeReportCard?.cardId ?? null,
        cardNumber: activeReportCard?.cardNumber ?? null,
        category: activeReportCard?.category ?? null,
        cardContent: activeReportCard?.content ?? null,
        reason: selectedReason.value,
        comment: commentInput.value.trim(),
        customerId: user.uid,
        customerName: (user.displayName || "").trim().slice(0, 120),
        gameId: activeGameId,
        status: "new",
        submittedAt: serverTimestamp(),
        statusUpdatedAt: serverTimestamp(),
        statusUpdatedBy: user.uid,
        lastStatusEventId: "",
      });
      cardReportDialog.close();
      activeReportCard = null;
      cardReportForm.reset();
      cardReportStatus.textContent = "";
      cardReportStatus.hidden = true;
      showCardReportToast();
    } catch (error) {
      console.error("Could not save a JUDO card report.", error);
      cardReportStatus.textContent = "Could not submit your report. Check your connection and try again.";
      cardReportStatus.hidden = false;
    } finally {
      isSubmittingCardReport = false;
      cardReportSubmitButton.disabled = false;
      cardReportCancelButtons.forEach((button) => { button.disabled = false; });
    }
  }

  async function withVerifiedRoomAccess(startAction) {
    if (isStartingGame) {
      return;
    }

    isStartingGame = true;
    startGameButton.disabled = true;
    try {
      const accessStatus = await getAccessStatus();
      if (!accessStatus.unlocked || window.location.hash !== "#online-room" || roomPage.hidden) {
        if (!accessStatus.unlocked && window.location.hash === "#online-room") {
          lockRoom(accessStatus);
        }
        return;
      }

      let customerGameCards;
      try {
        customerGameCards = await fetchCustomerGameCards({
          accessType: accessStatus.isFreeTrial ? "trial" : undefined,
        });
      } catch (error) {
        const code = error instanceof CustomerEntitlementsError
          ? error.code
          : "unexpected-error";
        const status = error instanceof CustomerEntitlementsError
          ? error.status
          : undefined;
        const diagnostic = status ? `HTTP ${status}` : code;
        console.warn("Could not load customer JUDO game cards.", { code, status });
        roomAccessWarning.hidden = false;
        roomAccessWarning.textContent = `Game cards could not be loaded (${diagnostic}). Check your connection and try again.`;
        return;
      }
      roomAccessWarning.hidden = true;
      roomAccessWarning.textContent = "";
      startAction({
        ...accessStatus,
        isFreeTrial: customerGameCards.isFreeTrial,
        planId: customerGameCards.planId,
        cardLimit: customerGameCards.cardLimit,
        maxPlayers: customerGameCards.maxPlayers,
      }, customerGameCards.cards);
    } finally {
      isStartingGame = false;
      startGameButton.disabled = false;
    }
  }

  function startGame() {
    return withVerifiedRoomAccess(startGameWithAccess);
  }

  function startGameWithAccess(accessStatus, availableCards) {
    const savedRoom = readRoomSession();
    if (savedRoom.kind !== "active") {
      roomAccessWarning.hidden = false;
      roomAccessWarning.textContent = "This room is no longer active. Create it again before starting.";
      showRoomSetup();
      return;
    }
    if (savedRoom.session.playerCount > accessStatus.maxPlayers) {
      applyRoomPlayerLimit(accessStatus.maxPlayers, savedRoom.session.players);
      roomMessage.textContent = `This access allows up to ${accessStatus.maxPlayers} players. Update the room lineup before starting.`;
      showRoomSetup();
      return;
    }
    applyRoomPlayerLimit(accessStatus.maxPlayers, savedRoom.session.players);

    activeGameAccess = {
      accessType: accessStatus.isFreeTrial ? "trial" : "subscription",
      planId: accessStatus.planId,
    };
    activePenaltyCard = null;
    gamePenaltyArtworkWrap.replaceChildren();
    gamePenaltyArtworkWrap.hidden = true;
    if (!gameState || activeGameRoomId !== savedRoom.session.roomId) {
      try {
        gameState = createGameState(
          savedRoom.session.players,
          accessStatus?.isFreeTrial ? accessStatus.cardLimit : undefined,
          availableCards,
          !accessStatus?.isFreeTrial,
        );
        lastPlayedCard = null;
        activeGameRoomId = savedRoom.session.roomId;
        activeGameId = globalThis.crypto?.randomUUID?.()
          ?? `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
      } catch (error) {
        console.error("Could not start the JUDO Online game.", error);
        roomAccessWarning.hidden = false;
        roomAccessWarning.textContent = error instanceof Error
          ? error.message
          : "The room players or game cards could not be loaded. Create the room again before starting.";
        showRoomSetup();
        return;
      }
    }

    roomAccessWarning.hidden = true;
    roomAccessWarning.textContent = "";
    renderGameTurn();
  }

  async function recordCompletedGameForReview(completedGame, completedRoomId, completedGameId) {
    const user = getCustomerAuth().currentUser;
    if (!isCustomerSessionVerified(user)) {
      return;
    }

    await refreshCustomerReviewStatus(user);
    if (gameState !== completedGame
      || activeGameRoomId !== completedRoomId
      || activeGameId !== completedGameId
      || gameOverView.hidden
      || getCustomerAuth().currentUser?.uid !== user.uid) {
      return;
    }

    if (!completedGameId || !activeGameAccess?.accessType || !activeGameAccess.planId) {
      console.error("Could not save the completed-game review status: game access details are missing.");
      if (gameOverReviewStatus) {
        gameOverReviewStatus.textContent = "We couldn't save your review status. Please try again after checking your connection.";
        gameOverReviewStatus.hidden = false;
      }
      return;
    }

    try {
      const metrics = capturePlayMetrics();
      const status = await recordCustomerFirstGameCompletion({
        user,
        accessType: activeGameAccess.accessType,
        planId: activeGameAccess.planId,
        reviewerName: user.displayName ?? "",
        playersCount: metrics.playersCount,
        roundsPlayed: metrics.roundsPlayed,
        cardsCompleted: metrics.cardsCompleted,
        gameId: completedGameId,
      });
      if (gameState !== completedGame
        || activeGameRoomId !== completedRoomId
        || activeGameId !== completedGameId
        || gameOverView.hidden
        || getCustomerAuth().currentUser?.uid !== user.uid) {
        return;
      }
      reviewState.uid = user.uid;
      applyCustomerReviewStatus(status);
      if (gameOverReviewStatus) {
        gameOverReviewStatus.textContent = "";
        gameOverReviewStatus.hidden = true;
      }
      if (status.shouldPrompt
        && status.promptGameId === completedGameId
        && !status.reviewJourneyCompleted) {
        openFirstPlayReviewDialog();
      }
    } catch (error) {
      console.error("Could not save customer review status.", error);
      if (gameOverReviewStatus) {
        gameOverReviewStatus.textContent = "Your game is complete, but we couldn't save the review status. Please check your connection and play again to retry.";
        gameOverReviewStatus.hidden = false;
      }
    }
  }

  function renderGameOver() {
    gameSoundEffects.play("gameOver");
    roomSetupView.hidden = true;
    roomCreatedView.hidden = true;
    gameView.hidden = true;
    gameOverView.hidden = false;
    const isFreeTrial = activeGameAccess?.accessType === "trial";
    gameBackHomeButton.hidden = isFreeTrial;
    gameViewPlansButton.hidden = !isFreeTrial;
    gameHomeCopy.hidden = isFreeTrial;
    gamePlansCopy.hidden = !isFreeTrial;
    roomPage.setAttribute("aria-labelledby", "game-over-title");
    skipLink.href = "#game-over-title";
    document.title = "GAME OVER — JUDO";
    const completedGame = gameState;
    const completedRoomId = activeGameRoomId;
    const completedGameId = activeGameId;
    if (gameOverReviewStatus) {
      gameOverReviewStatus.textContent = "";
      gameOverReviewStatus.hidden = true;
    }
    void recordCompletedGameForReview(completedGame, completedRoomId, completedGameId);
    requestAnimationFrame(() => gameOverTitle.focus({ preventScroll: true }));
  }

  function playAgain() {
    return withVerifiedRoomAccess(playAgainWithAccess);
  }

  function playAgainWithAccess(accessStatus, availableCards) {
    const savedRoom = readRoomSession();
    if (savedRoom.kind !== "active") {
      gameOverView.hidden = true;
      roomAccessWarning.hidden = false;
      roomAccessWarning.textContent = "This room is no longer active. Create it again before starting.";
      showRoomSetup();
      return;
    }
    if (savedRoom.session.playerCount > accessStatus.maxPlayers) {
      applyRoomPlayerLimit(accessStatus.maxPlayers, savedRoom.session.players);
      roomMessage.textContent = `This access allows up to ${accessStatus.maxPlayers} players. Update the room lineup before starting again.`;
      showRoomSetup();
      return;
    }
    applyRoomPlayerLimit(accessStatus.maxPlayers, savedRoom.session.players);

    activeGameAccess = {
      accessType: accessStatus.isFreeTrial ? "trial" : "subscription",
      planId: accessStatus.planId,
    };
    activePenaltyCard = null;
    gamePenaltyArtworkWrap.replaceChildren();
    gamePenaltyArtworkWrap.hidden = true;
    try {
      gameState = createGameState(
        savedRoom.session.players,
        accessStatus?.isFreeTrial ? accessStatus.cardLimit : undefined,
        availableCards,
        !accessStatus?.isFreeTrial,
      );
      lastPlayedCard = null;
      activeGameRoomId = savedRoom.session.roomId;
      activeGameId = globalThis.crypto?.randomUUID?.()
        ?? `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
      isGameCardRevealed = false;
      isGameCardRotated = false;
    } catch (error) {
      console.error("Could not start a new JUDO Online game.", error);
      gameOverView.hidden = true;
      roomAccessWarning.hidden = false;
      roomAccessWarning.textContent = error instanceof Error
        ? error.message
        : "The players or game cards could not be loaded. Create the room again before starting.";
      showRoomSetup();
      return;
    }

    roomAccessWarning.hidden = true;
    roomAccessWarning.textContent = "";
    renderGameTurn();
  }

  function chooseCategory(category) {
    const result = chooseGameCategory(gameState, category);
    if (!result.allowed) {
      gameSoundEffects.play(result.requiredChoice ? "repeatedTruthOrDare" : "selectableButton");
      gameRuleWarning.textContent = result.message;
      gameRuleWarning.hidden = false;
      gameChoiceButtons.forEach((button) => {
        button.classList.toggle("is-required", button.dataset.gameChoice === result.requiredChoice);
      });
      return;
    }

    gameSoundEffects.play("selectableButton");
    gameRuleWarning.hidden = true;
    gameRuleWarning.textContent = "";
    gameChoiceButtons.forEach((button) => button.classList.remove("is-required"));
    gameTruthPrompt.classList.toggle("is-selected", category === "TRUTH");
    gameDarePrompt.classList.toggle("is-selected", category === "DARE");
    gamePendingCategory.textContent = `${category} SELECTED`;
    gameChoicePanel.hidden = true;
    gamePendingPanel.hidden = false;
    gameConfirmTurnButton.disabled = false;
    cardReportOpenButton.hidden = false;
    requestAnimationFrame(() => gameConfirmTurnButton.focus({ preventScroll: true }));
  }

  function rememberPlayedCard(challenge, category) {
    if (challenge
      && (category === "TRUTH" || category === "DARE")
      && typeof challenge.id === "string"
      && Number.isSafeInteger(challenge.setNumber)
      && challenge.setNumber > 0) {
      lastPlayedCard = {
        cardId: challenge.id,
        cardNumber: challenge.setNumber,
        category: category === "TRUTH" ? "Truth" : "Dare",
        content: category === "TRUTH" ? challenge.truth : challenge.dare,
      };
    }
  }

  function revealGameCard() {
    if (isGameCardRevealed || gameState.pendingChoice) {
      return;
    }

    gameSoundEffects.play("cardFlip");
    isGameCardRevealed = true;
    gameCardRotateButton.disabled = true;
    gamePenaltyCardButton.disabled = true;
    gamePenaltyCardButton.title = "Wait for the card to reveal";
    gameCardFlip.classList.add("is-revealed");
    gameCardTools.hidden = false;
    gameCardBack.disabled = true;
    gameCardBack.setAttribute("aria-hidden", "true");
    gameCardFront.removeAttribute("aria-hidden");
    gameChoicePanel.hidden = false;
    gamePendingPanel.hidden = true;
    gameRuleWarning.hidden = true;
    gameRuleWarning.textContent = "";
    requestAnimationFrame(() => gameChoiceButtons[0].focus({ preventScroll: true }));
  }

  function openHowToPlay() {
    if (howToPlayDialog.open) {
      return;
    }

    howToPlayReturnFocus = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    isHowToPlayClosing = false;
    howToPlayDialog.classList.remove("is-closing");
    howToPlayPanel.classList.remove("is-closing");
    howToPlayDialog.showModal();
    requestAnimationFrame(() => howToPlayContinueButton.focus({ preventScroll: true }));
  }

  function restoreHowToPlayFocus() {
    const target = howToPlayReturnFocus?.isConnected && !howToPlayReturnFocus.closest("[hidden]")
      ? howToPlayReturnFocus
      : gameView.hidden ? roomCreatedTitle : gameTitle;
    target.focus({ preventScroll: true });
    howToPlayReturnFocus = null;
  }

  function closeHowToPlay() {
    if (!howToPlayDialog.open || isHowToPlayClosing) {
      return;
    }

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      howToPlayDialog.close();
      restoreHowToPlayFocus();
      return;
    }

    isHowToPlayClosing = true;
    howToPlayDialog.classList.add("is-closing");
    howToPlayPanel.classList.add("is-closing");
    window.setTimeout(() => {
      howToPlayDialog.close();
      howToPlayDialog.classList.remove("is-closing");
      howToPlayPanel.classList.remove("is-closing");
      isHowToPlayClosing = false;
      restoreHowToPlayFocus();
    }, 210);
  }

  function initializeRoomView() {
    if (roomViewInitialized) {
      return;
    }

    const savedRoom = readRoomSession();
    if (savedRoom.kind === "active") {
      playerCount.value = String(savedRoom.session.playerCount);
      renderPlayerFields(savedRoom.session.players);
      renderRoomCreated(savedRoom.session);
    } else {
      renderPlayerFields();
      roomCreatedView.hidden = true;
      gameView.hidden = true;
      gameOverView.hidden = true;
      roomSetupView.hidden = false;
      roomPage.setAttribute("aria-labelledby", "room-title");
      if (savedRoom.kind === "invalid") {
        roomMessage.textContent = "Saved room data was invalid. Enter the players again to create a new room.";
      }
    }

    roomViewInitialized = true;
  }

  async function renderRoute() {
    const renderToken = ++routeRenderToken;
    const isRoomRoute = window.location.hash === "#online-room";

    if (isRoomRoute && !customerPolicyConsent.isAccepted()) {
      customerPolicyConsent.requireAcceptance();
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
      return;
    }

    if (!isRoomRoute) {
      requestedGameAccessType = null;
      entitlementMonitor.stop();
      siteHeader.classList.remove("is-room-theme");
      clearRoomSession();
      roomViewInitialized = false;
      gameState = null;
      lastPlayedCard = null;
      activeGameAccess = null;
      activeGameRoomId = null;
      activeGameId = null;
      isGameCardRevealed = false;
      isGameCardRotated = false;
      gameOverView.hidden = true;
      homePage.hidden = false;
      roomPage.hidden = true;
      siteFooter.hidden = false;
      skipLink.href = "#main";
      document.title = "JUDO — Just Do It";
      return;
    }

    void refreshCustomerReviewStatus(getCustomerAuth().currentUser);
    const accessStatus = await getAccessStatus();
    if (renderToken !== routeRenderToken || window.location.hash !== "#online-room") {
      return;
    }
    if (!accessStatus.unlocked) {
      lockRoom(accessStatus);
      return;
    }

    let maxPlayers = accessStatus.maxPlayers;
    let playerLimitError = null;
    if (!Number.isSafeInteger(maxPlayers)) {
      try {
        maxPlayers = (await fetchCustomerGameCards({
          accessType: accessStatus.isFreeTrial ? "trial" : undefined,
        })).maxPlayers;
      } catch (error) {
        playerLimitError = error;
      }
    }
    if (renderToken !== routeRenderToken || window.location.hash !== "#online-room") {
      return;
    }

    entitlementMonitor.start();
    homePage.hidden = true;
    roomPage.hidden = false;
    siteHeader.classList.add("is-room-theme");
    siteFooter.hidden = true;
    document.title = "ROOM — JUDO";

    applyRoomPlayerLimit(Number.isSafeInteger(maxPlayers) ? maxPlayers : 2);
    initializeRoomView();
    if (Number.isSafeInteger(maxPlayers)) {
      roomCreateButton.disabled = false;
      roomAccessWarning.hidden = true;
      roomAccessWarning.textContent = "";
    } else {
      roomCreateButton.disabled = true;
      playerCountStepButtons.forEach((button) => { button.disabled = true; });
      roomAccessWarning.hidden = false;
      roomAccessWarning.textContent = `Your plan's player limit could not be verified. ${
        playerLimitError instanceof Error && playerLimitError.message
          ? playerLimitError.message
          : "Reload the page and try again."
      }`;
    }
    const currentTitle = !gameView.hidden ? gameTitle : roomCreatedView.hidden ? roomTitle : roomCreatedTitle;
    skipLink.href = `#${currentTitle.id}`;
    requestAnimationFrame(() => {
      currentTitle.focus({ preventScroll: true });
    });
  }

  function lockRoom(accessStatus) {
    routeRenderToken += 1;
    if (window.location.hash === "#online-room") {
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    }
    entitlementMonitor.stop();
    siteHeader.classList.remove("is-room-theme");
    clearRoomSession();
    roomViewInitialized = false;
    gameState = null;
    lastPlayedCard = null;
    activeGameRoomId = null;
    activeGameId = null;
    isGameCardRevealed = false;
    isGameCardRotated = false;
    gameOverView.hidden = true;
    homePage.hidden = false;
    roomPage.hidden = true;
    siteFooter.hidden = false;
    skipLink.href = "#main";
    document.title = "JUDO — Just Do It";
    openAccessDialog(accessStatus);
  }

  function openAccessDialog(accessStatus) {
    if (accessStatus.unlocked) {
      navigateToRoom();
      return;
    }

    accessMessage.textContent = accessStatus.message || "An active subscription is required to play JUDO online.";
    if (!accessSection.open) {
      accessSection.showModal();
    }
    requestAnimationFrame(() => {
      if (!accessSection.open) {
        return;
      }
      choosePlanLink.focus({ preventScroll: true });
    });
  }

  function navigateToRoom() {
    if (!customerPolicyConsent.requireAcceptance()) {
      return;
    }
    if (window.location.hash === "#online-room") {
      renderRoute();
      return;
    }
    window.location.hash = "#online-room";
  }

  function navigateToPlans() {
    if (window.location.hash === "#shop") {
      document.querySelector("#shop")?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }

    window.location.hash = "#shop";
    window.setTimeout(() => {
      document.querySelector("#shop")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 0);
  }

  navigateToOnlineRoom = navigateToRoom;

  closeButtons.forEach((button) => {
    button.addEventListener("click", () => accessSection.close());
  });
  accessSection.addEventListener("click", (event) => {
    if (event.target === accessSection) {
      accessSection.close();
    }
  });
  accessSection.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      accessSection.close();
    }
  });

  playerCount.addEventListener("change", () => {
    const previousNames = [...playerFields.querySelectorAll("[data-player-name]")].map((input) => input.value);
    renderPlayerFields(previousNames);
    roomMessage.textContent = "";
  });
  playerCountStepButtons.forEach((button) => {
    button.addEventListener("click", () => {
      const currentCount = Number(playerCount.value);
      const minimum = Number(playerCount.options[0]?.value);
      const maximum = Number(playerCount.options[playerCount.options.length - 1]?.value);
      const nextCount = Math.max(
        minimum,
        Math.min(maximum, currentCount + Number(button.dataset.playerCountStep)),
      );
      if (nextCount === currentCount) return;
      playerCount.value = String(nextCount);
      playerCount.dispatchEvent(new Event("change", { bubbles: true }));
    });
  });

  roomForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const inputs = [...playerFields.querySelectorAll("[data-player-name]")];
    const validation = validatePlayerNames(inputs.map((input) => input.value));
    inputs.forEach((input) => input.removeAttribute("aria-invalid"));

    if (!validation.valid) {
      if (inputs.some((input) => !input.value.trim())) {
        gameSoundEffects.play("repeatedTruthOrDare");
      }
      validation.invalidIndices.forEach((index) => inputs[index]?.setAttribute("aria-invalid", "true"));
      roomMessage.textContent = validation.message;
      inputs[validation.invalidIndices[0] ?? 0]?.focus();
      return;
    }

    roomCreateButton.disabled = true;
    roomMessage.textContent = "Verifying the player limit for your plan...";
    let customerGameCards;
    try {
      customerGameCards = await fetchCustomerGameCards({
        accessType: requestedGameAccessType === "trial" ? "trial" : undefined,
      });
    } catch (error) {
      roomMessage.textContent = error instanceof Error && error.message
        ? error.message
        : "Your plan's player limit could not be verified.";
      roomCreateButton.disabled = false;
      return;
    }
    if (validation.names.length > customerGameCards.maxPlayers) {
      applyRoomPlayerLimit(customerGameCards.maxPlayers, validation.names);
      roomMessage.textContent = `This plan allows up to ${customerGameCards.maxPlayers} players. We adjusted the lineup; review it and create the room again.`;
      roomCreateButton.disabled = false;
      return;
    }
    applyRoomPlayerLimit(customerGameCards.maxPlayers, validation.names);
    const result = createRoomSession(validation.names);
    if (!result.ok) {
      roomMessage.textContent = result.message;
      roomCreateButton.disabled = false;
      return;
    }

    gameState = null;
    lastPlayedCard = null;
    activeGameRoomId = null;
    activeGameId = null;
    isGameCardRevealed = false;
    isGameCardRotated = false;
    renderRoomCreated(result.session, false);
    openHowToPlay();
    roomCreateButton.disabled = false;
  });

  backToRoomButton.addEventListener("click", showRoomSetup);
  startGameButton.addEventListener("click", startGame);
  roomPage.addEventListener("click", (event) => {
    const button = event.target instanceof Element
      ? event.target.closest("button:not(:disabled)")
      : null;
    if (!button
      || !roomPage.contains(button)
      || button.matches(
        "[data-game-choice], [data-game-card-back], [data-game-card-rotate], [data-game-confirm-turn], [data-game-penalty-confirm]",
      )) {
      return;
    }
    gameSoundEffects.play("selectableButton");
  }, true);
  gameCardBack.addEventListener("click", revealGameCard);
  cardReportOpenButton.addEventListener("click", openCardReport);
  gameOverReportButton.addEventListener("click", openCardReport);
  cardReportForm.addEventListener("submit", (event) => { void submitCardReport(event); });
  cardReportCancelButtons.forEach((button) => {
    button.addEventListener("click", () => {
      if (!isSubmittingCardReport && cardReportDialog.open) {
        cardReportDialog.close();
        activeReportCard = null;
      }
    });
  });
  cardReportDialog.addEventListener("cancel", (event) => {
    if (isSubmittingCardReport) {
      event.preventDefault();
      return;
    }
    activeReportCard = null;
  });
  cardReportDialog.addEventListener("click", (event) => {
    if (event.target === cardReportDialog && !isSubmittingCardReport) {
      cardReportDialog.close();
      activeReportCard = null;
    }
  });
  gamePenaltyCardButton.addEventListener("click", async () => {
    if (gamePenaltyCardButton.disabled || isCheckingPenaltyAccess
      || !isGameCardRevealed || !gameState || gameState.isComplete) {
      return;
    }

    gamePenaltyStatus.textContent = "";
    gamePenaltyStatus.hidden = true;
    gamePenaltyArtworkWrap.hidden = true;
    gamePenaltyViewPlansButton.hidden = true;
    gamePenaltyConfirmButton.hidden = false;
    gamePenaltyConfirmButton.disabled = false;
    let activePlan = subscriptionPlans.find((plan) => plan.id === activeGameAccess?.planId);
    if (activeGameAccess?.accessType === "trial"
      && typeof activePlan?.penaltyCardsEnabled !== "boolean") {
      isCheckingPenaltyAccess = true;
      try {
        setFreeTrialSettings(await fetchFreeTrialSettings());
        activePlan = subscriptionPlans.find((plan) => plan.id === activeGameAccess?.planId);
      } catch (error) {
        console.warn("Could not refresh Free Trial Penalty Card access.", error);
        gamePenaltyStatus.textContent = "Could not verify Penalty Card access right now. Please try again later.";
        gamePenaltyStatus.hidden = false;
        gamePenaltyConfirmButton.disabled = true;
        gamePenaltyConfirmButton.hidden = true;
        gamePenaltyDialog.showModal();
        return;
      } finally {
        isCheckingPenaltyAccess = false;
      }
    }
    const planAccessType = activeGameAccess?.accessType === "subscription"
      || activeGameAccess?.accessType === "trial";
    if ((activeGameAccess?.accessType === "subscription"
      && !activePlan
      && !subscriptionPlanCatalogLoaded)
      || (activeGameAccess?.accessType === "trial"
        && typeof activePlan?.penaltyCardsEnabled !== "boolean")) {
      gamePenaltyStatus.textContent = "Could not verify Penalty Card access right now. Please try again later.";
      gamePenaltyStatus.hidden = false;
      gamePenaltyConfirmButton.disabled = true;
      gamePenaltyConfirmButton.hidden = true;
      gamePenaltyDialog.showModal();
      return;
    }
    if (planAccessType
      && activePlan
      && activePlan.penaltyCardsEnabled === false) {
      activePenaltyCard = null;
      gamePenaltyStatus.textContent = activePlan.penaltyCardsRestriction === "temporary"
        ? "Penalty Cards are temporarily unavailable. Please try again later."
        : "Penalty Cards are not included in this plan. Upgrade your plan to access them.";
      gamePenaltyStatus.hidden = false;
      gamePenaltyConfirmButton.disabled = true;
      gamePenaltyConfirmButton.hidden = true;
      gamePenaltyViewPlansButton.hidden = activePlan.penaltyCardsRestriction === "temporary";
      gamePenaltyDialog.showModal();
      return;
    }

    if (!activePenaltyCard) {
      const activeCards = publishedPenaltyCards.filter((card) => card.active);
      if (activeCards.length === 0) {
        gamePenaltyStatus.textContent = "No Penalty Cards are available right now. Please try again later.";
        gamePenaltyStatus.hidden = false;
        gamePenaltyConfirmButton.disabled = true;
        gamePenaltyConfirmButton.hidden = true;
        gamePenaltyDialog.showModal();
        return;
      }
      activePenaltyCard = activeCards[Math.floor(Math.random() * activeCards.length)];
    }

    renderPenaltyCardArtwork(gamePenaltyArtworkWrap, activePenaltyCard, "game-penalty-card-artwork");
    gamePenaltyArtworkWrap.hidden = false;
    gamePenaltyConfirmButton.hidden = false;
    gamePenaltyConfirmButton.disabled = false;
    gamePenaltyDialog.showModal();
  });
  gamePenaltyViewPlansButton.addEventListener("click", () => {
    gamePenaltyDialog.close();
    navigateToPlans();
  });
  gamePenaltyCloseButton.addEventListener("click", () => gamePenaltyDialog.close());
  gamePenaltyDialog.addEventListener("click", (event) => {
    if (event.target === gamePenaltyDialog) {
      gamePenaltyDialog.close();
    }
  });
  gamePenaltyConfirmButton.addEventListener("click", () => {
    gamePenaltyConfirmButton.disabled = true;
    const playedChallenge = gameState?.challengeDeck[gameState.challengeIndex];
    const playedCategory = gameState?.pendingChoice;
    const result = confirmPenaltyTurn(gameState);
    if (!result.ok) {
      gamePenaltyStatus.textContent = result.message;
      gamePenaltyStatus.hidden = false;
      gamePenaltyConfirmButton.disabled = false;
      return;
    }

    gamePenaltyDialog.close();
    activePenaltyCard = null;
    gamePenaltyArtworkWrap.replaceChildren();
    gamePenaltyArtworkWrap.hidden = true;
    rememberPlayedCard(playedChallenge, playedCategory);
    if (result.isComplete) {
      renderGameOver();
      return;
    }

    gameSoundEffects.play("penaltyComplete");
    isGameCardRevealed = false;
    isGameCardRotated = false;
    renderGameTurn();
  });
  gameCardRotateButton.addEventListener("click", () => {
    if (!isGameCardRevealed || gameCardRotateButton.disabled) {
      return;
    }

    gameSoundEffects.play("cardRotate");
    isGameCardRotated = !isGameCardRotated;
    gameCardContent.classList.toggle("is-rotated", isGameCardRotated);
    gameCardRotateButton.setAttribute("aria-pressed", String(isGameCardRotated));
    const rotateToCategory = isGameCardRotated ? "TRUTH" : "DARE";
    gameCardRotateLabel.textContent = `ROTATE TO READ ${rotateToCategory}`;
    gameCardRotateButton.setAttribute("aria-label", `Rotate card 180 degrees to read ${rotateToCategory.toLowerCase()}`);
  });
  gameCardFlip.addEventListener("transitionend", (event) => {
    if (event.target === gameCardFlip && event.propertyName === "transform" && isGameCardRevealed) {
      gameCardRotateButton.disabled = false;
      gamePenaltyCardButton.disabled = false;
      gamePenaltyCardButton.title = "Open the Penalty Card";
    }
  });
  gameChoiceButtons.forEach((button) => {
    button.addEventListener("click", () => chooseCategory(button.dataset.gameChoice));
  });
  gameConfirmTurnButton.addEventListener("click", () => {
    gameConfirmTurnButton.disabled = true;
    const playedChallenge = gameState?.challengeDeck[gameState.challengeIndex];
    const playedCategory = gameState?.pendingChoice;
    const result = confirmGameTurn(gameState);
    if (!result.ok) {
      gamePendingPanel.hidden = true;
      gameChoicePanel.hidden = false;
      gameRuleWarning.textContent = result.message;
      gameRuleWarning.hidden = false;
      return;
    }

    activePenaltyCard = null;
    gamePenaltyArtworkWrap.replaceChildren();
    gamePenaltyArtworkWrap.hidden = true;
    rememberPlayedCard(playedChallenge, playedCategory);

    if (result.isComplete) {
      renderGameOver();
      return;
    }

    gameSoundEffects.play("confirmComplete");
    isGameCardRevealed = false;
    isGameCardRotated = false;
    renderGameTurn();
  });
  gamePlayAgainButton.addEventListener("click", playAgain);
  gameBackHomeButton.addEventListener("click", () => {
    if (!window.confirm("Are you sure you want to go back to the home page?")) {
      return;
    }
    window.location.hash = "#home";
  });
  gameViewPlansButton.addEventListener("click", () => {
    navigateToPlans();
  });
  gameBackButton.addEventListener("click", () => {
    if (!window.confirm("Leave this game and return to the room? Your current game progress will be lost.")) {
      return;
    }
    const savedRoom = readRoomSession();
    if (savedRoom.kind === "active") {
      renderRoomCreated(savedRoom.session);
    } else {
      showRoomSetup();
    }
  });
  gameHowToPlayButton.addEventListener("click", openHowToPlay);
  reviewRatingButtons.forEach((button) => {
    button.addEventListener("click", () => {
      const rating = Number(button.dataset.reviewRating);
      if (Number.isSafeInteger(rating) && rating >= 1 && rating <= 5) {
        setReviewRating(rating);
        setReviewFormStatus("");
      }
    });
  });
  reviewCommentInput?.addEventListener("input", () => {
    if (reviewCharCount) {
      reviewCharCount.textContent = `${reviewCommentInput.value.length} / 600`;
    }
  });
  reviewSkipButton?.addEventListener("click", () => void closeFirstPlayReviewDialog(true));
  reviewDoneButton?.addEventListener("click", () => closeFirstPlayReviewDialog(false));
  async function copyShareText(text) {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }

    const temporaryInput = document.createElement("textarea");
    temporaryInput.value = text;
    temporaryInput.setAttribute("readonly", "");
    temporaryInput.style.position = "fixed";
    temporaryInput.style.opacity = "0";
    document.body.append(temporaryInput);
    temporaryInput.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } finally {
      temporaryInput.remove();
    }
    return copied;
  }

  async function shareJudo(statusNode) {
    const shareUrl = `${window.location.origin}/`;
    const shareText = "Just played JUDO — Truth or Dare! You should try it with your friends. No filter, no excuses. Join here:";
    const sharePayload = {
      title: "JUDO — Truth or Dare",
      text: shareText,
      url: shareUrl,
    };

    if (typeof navigator.share === "function") {
      try {
        await navigator.share(sharePayload);
        if (statusNode) {
          statusNode.textContent = "Thanks for sharing JUDO!";
          statusNode.dataset.state = "success";
          statusNode.hidden = false;
        }
        return;
      } catch (error) {
        if (error?.name === "AbortError") {
          return;
        }
      }
    }

    try {
      if (await copyShareText(`${shareText} ${shareUrl}`)) {
        if (statusNode) {
          statusNode.textContent = "Link copied! Share JUDO with your gang.";
          statusNode.dataset.state = "success";
          statusNode.hidden = false;
        }
        return;
      }
    } catch (error) {
      console.warn("Could not copy the JUDO share link.", error);
    }
    if (statusNode) {
      statusNode.textContent = `Copy this link to share JUDO: ${shareUrl}`;
      delete statusNode.dataset.state;
      statusNode.hidden = false;
    }
  }
  reviewShareButton?.addEventListener("click", () => void shareJudo(reviewOutcomeStatus));
  firstPlayReviewDialog?.addEventListener("cancel", (event) => {
    event.preventDefault();
    void closeFirstPlayReviewDialog(true);
  });
  firstPlayReviewDialog?.addEventListener("click", (event) => {
    if (event.target === firstPlayReviewDialog) {
      void closeFirstPlayReviewDialog(true);
    }
  });
  firstPlayReviewForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (isSubmittingReview) {
      return;
    }
    if (!Number.isSafeInteger(selectedReviewRating) || selectedReviewRating < 1 || selectedReviewRating > 5) {
      setReviewFormStatus("Please choose how this JUDO game felt before submitting.", "error");
      reviewRatingButtons[0]?.focus();
      return;
    }

    const user = getCustomerAuth().currentUser;
    if (!user || !isCustomerSessionVerified(user)) {
      setReviewFormStatus("Sign in with your verified account before submitting a review.", "error");
      return;
    }

    isSubmittingReview = true;
    if (reviewSubmitButton) {
      reviewSubmitButton.disabled = true;
      reviewSubmitButton.textContent = "Submitting...";
    }
    if (reviewSkipButton) {
      reviewSkipButton.disabled = true;
    }
    setReviewFormStatus("");

    try {
      const submittedRating = selectedReviewRating;
      const submission = await submitCustomerReview({
        user,
        rating: submittedRating,
        comment: reviewCommentInput?.value ?? "",
        reviewerName: user.displayName ?? "",
        promptGameId: reviewState.pendingPromptGameId,
      });
      applyCustomerReviewStatus(submission);
      if (!submission.submitted) {
        setReviewFormStatus(
          submission.alreadySubmitted
            ? "This review request was already submitted in another session."
            : "This review request is no longer active. Close this message and continue playing.",
          "notice",
        );
        if (reviewSubmitButton) {
          reviewSubmitButton.disabled = true;
          reviewSubmitButton.textContent = submission.alreadySubmitted ? "Review Already Saved" : "Request Expired";
        }
        if (reviewSkipButton) {
          reviewSkipButton.disabled = false;
          reviewSkipButton.textContent = "Close";
        }
        return;
      }
      if (reviewShareButton) {
        reviewShareButton.disabled = false;
      }
      if (reviewDoneButton) {
        reviewDoneButton.disabled = false;
      }
      showReviewOutcome(submittedRating);
    } catch (error) {
      setReviewFormStatus(
        error instanceof Error && error.message
          ? error.message
          : "Could not submit your review right now. Please try again.",
        "error",
      );
      if (reviewSubmitButton) {
        reviewSubmitButton.disabled = false;
        reviewSubmitButton.textContent = "Send Feedback";
      }
      if (reviewSkipButton) {
        reviewSkipButton.disabled = false;
      }
    } finally {
      isSubmittingReview = false;
    }
  });
  howToPlayContinueButton.addEventListener("click", closeHowToPlay);
  howToPlayDialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeHowToPlay();
  });
  howToPlayDialog.addEventListener("click", (event) => {
    if (event.target === howToPlayDialog) {
      closeHowToPlay();
    }
  });

  let observedCustomerUid = null;
  let observedCustomerVerified = false;
  const customerAuth = getCustomerAuth();
  initializeCustomerAccountMenu(customerAuth, pwaInstallExperience);
  function updateNavAccountButton(user) {
    const button = document.querySelector("[data-nav-account]");
    const avatar = button?.querySelector("[data-nav-account-avatar]");
    const label = button?.querySelector("[data-nav-account-label]");
    const menu = document.querySelector("[data-account-menu]");
    const menuAvatar = menu?.querySelector("[data-account-menu-avatar]");
    const menuName = menu?.querySelector("[data-account-menu-name]");
    const menuEmail = menu?.querySelector("[data-account-menu-email]");
    if (!button || !avatar || !label) {
      return;
    }

    if (!user) {
      button.classList.remove("is-signed-in");
      button.setAttribute("aria-label", "Sign in to your JUDO customer account");
      button.setAttribute("aria-expanded", "false");
      avatar.hidden = true;
      avatar.textContent = "";
      label.textContent = "Sign in";
      if (menu) {
        menu.hidden = true;
      }
      if (menuAvatar) {
        menuAvatar.textContent = "";
      }
      if (menuName) {
        menuName.textContent = "";
      }
      if (menuEmail) {
        menuEmail.textContent = "";
      }
      return;
    }

    const displayName = typeof user.displayName === "string" ? user.displayName.trim() : "";
    const email = typeof user.email === "string" ? user.email.trim() : "";
    const emailHandle = email ? email.split("@")[0] : "";
    const profileLabel = displayName || emailHandle || "Profile";
    const initial = (displayName || email || "P").charAt(0).toUpperCase();

    button.classList.add("is-signed-in");
    button.setAttribute("aria-label", email ? `Open profile for ${email}` : "Open customer profile");
    avatar.textContent = initial;
    avatar.hidden = false;
    label.textContent = profileLabel;
    if (menuAvatar) {
      menuAvatar.textContent = initial;
    }
    if (menuName) {
      menuName.textContent = displayName || emailHandle || "JUDO Player";
    }
    if (menuEmail) {
      menuEmail.textContent = email;
    }
  }

  window.addEventListener(CUSTOMER_PROFILE_UPDATED_EVENT, () => {
    updateNavAccountButton(customerAuth.currentUser);
  });

  const showCustomerWelcome = initializeCustomerWelcomeMessage(
    document.querySelector("[data-customer-welcome]"),
  );
  window.addEventListener(CUSTOMER_EMAIL_VERIFIED_EVENT, (event) => {
    if (event.detail?.verificationReturn !== true) {
      return;
    }
    const user = customerAuth.currentUser;
    const uid = event.detail.uid;
    if (!user || user.uid !== uid) {
      return;
    }
    void (async () => {
      let customerName = user.displayName || "";
      try {
        const profileSnapshot = await getDoc(doc(customerDb, "users", uid));
        if (profileSnapshot.exists()) {
          customerName = profileSnapshot.data()?.name || customerName;
        }
      } catch (error) {
        console.error("Could not load the customer name for the verification welcome.", error);
      }
      if (customerAuth.currentUser?.uid === uid) {
        showCustomerWelcome(customerName);
      }
    })();
  });

  onAuthStateChanged(customerAuth, (user) => {
    updateNavAccountButton(user);
    document.querySelectorAll("[data-customer-account-plan-cta]").forEach((button) => {
      button.hidden = Boolean(user);
    });
    void refreshCustomerReviewStatus(user);
    const uid = user?.uid ?? null;
    const isVerified = isCustomerSessionVerified(user);
    if (!hasObservedInitialAuthState) {
      hasObservedInitialAuthState = true;
      observedCustomerUid = uid;
      observedCustomerVerified = isVerified;
      void syncActivePlanCards(customerAuth);
      return;
    }
    if (uid === observedCustomerUid && isVerified === observedCustomerVerified) {
      return;
    }

    const uidChanged = uid !== observedCustomerUid;
    observedCustomerUid = uid;
    observedCustomerVerified = isVerified;
    if (uidChanged) {
      lastConfirmedActivePlanUid = null;
      writeCachedActivePlanIds(null);
    }
    void syncActivePlanCards(customerAuth);
    if (!uidChanged) {
      return;
    }

    entitlementMonitor.invalidate();
    if (window.location.hash === "#online-room") {
      lockRoom({
        unlocked: false,
        message: "Your sign-in changed. Sign in again and verify an active subscription to continue playing.",
      });
    }
  }, (error) => {
    console.warn("Could not observe customer sign-in changes.", error);
    hasObservedInitialAuthState = true;
    updateNavAccountButton(null);
    document.querySelectorAll("[data-customer-account-plan-cta]").forEach((button) => {
      button.hidden = false;
    });
    lastConfirmedActivePlanUid = null;
    writeCachedActivePlanIds(null);
    setActiveSubscriptionPlanIds([]);
    entitlementMonitor.invalidate();
    if (window.location.hash === "#online-room") {
      lockRoom({
        unlocked: false,
        message: "Your sign-in could not be verified. Sign in again to continue playing.",
      });
    }
  });

  const recheckVisibleRoom = () => {
    if (window.location.hash === "#online-room" && !roomPage.hidden) {
      void entitlementMonitor.refresh();
    }
  };
  window.addEventListener("focus", recheckVisibleRoom);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      recheckVisibleRoom();
    }
  });
  window.addEventListener("hashchange", renderRoute);
  window.addEventListener("beforeunload", (event) => {
    if (roomPage.hidden) {
      return;
    }

    event.preventDefault();
    event.returnValue = "Refreshing may leave this room or game. Do you want to continue?";
  });
  const navigationEntry = window.performance.getEntriesByType("navigation")[0];
  if (window.location.hash === "#online-room" && navigationEntry?.type === "reload") {
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
  }
  renderRoute();
}

initOnlineAccess();

const menuToggle = document.querySelector(".menu-toggle");
const primaryNav = document.querySelector(".primary-nav");
document.querySelector("[data-current-year]").textContent = new Date().getFullYear();

menuToggle.addEventListener("click", () => {
  const isExpanded = menuToggle.getAttribute("aria-expanded") === "true";
  menuToggle.setAttribute("aria-expanded", String(!isExpanded));
  primaryNav.classList.toggle("is-open", !isExpanded);
});

primaryNav.addEventListener("click", (event) => {
  const accountMenuAction = event.target.closest("[data-nav-account-wrap]");
  if (accountMenuAction && !event.target.closest("[data-account-menu-plans]")) {
    return;
  }
  if (event.target.closest("a, button")) {
    menuToggle.setAttribute("aria-expanded", "false");
    primaryNav.classList.remove("is-open");
  }
});
