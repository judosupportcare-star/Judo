export function siteNav() {
  return `
    <a class="skip-link" href="#main">Skip to content</a>
    <header class="site-header">
      <a class="wordmark" href="#home" aria-label="JUDO home">
        <img src="/500ppi/logo/700ppi/judo-wordmark.png" alt="" width="2725" height="948" />
      </a>
      <button class="menu-toggle" type="button" aria-expanded="false" aria-controls="primary-nav">
        <span class="menu-toggle-label">Menu</span>
        <span class="menu-icon" aria-hidden="true"><span></span><span></span></span>
      </button>
      <nav class="primary-nav" id="primary-nav" aria-label="Main navigation">
        <a href="#shop">Pick your JUDO</a>
        <a href="#how-it-works">How to play</a>
        <a href="#story">Our story</a>
        <a class="nav-cta" href="#shop">Find your JUDO <span aria-hidden="true">↗</span></a>
        <div class="nav-account-wrap" data-nav-account-wrap>
          <button
            class="nav-account-button"
            type="button"
            data-customer-auth-account
            data-nav-account
            aria-haspopup="true"
            aria-controls="customer-account-menu"
            aria-expanded="false"
            aria-label="Sign in to your JUDO customer account"
          >
            <span class="nav-account-avatar" data-nav-account-avatar aria-hidden="true" hidden></span>
            <span class="nav-account-label" data-nav-account-label>Sign in</span>
            <svg class="nav-account-chevron" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
              <path d="m5 7.5 5 5 5-5"></path>
            </svg>
          </button>
          <div class="customer-account-menu" id="customer-account-menu" data-account-menu hidden>
            <div class="customer-account-menu-profile">
              <span class="customer-account-menu-avatar" data-account-menu-avatar aria-hidden="true"></span>
              <span class="customer-account-menu-identity">
                <strong data-account-menu-name></strong>
                <span data-account-menu-email></span>
              </span>
            </div>
            <button class="customer-account-menu-item" type="button" data-account-menu-details data-customer-auth-account>
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <circle cx="12" cy="8" r="3.5"></circle>
                <path d="M5 20c.5-3.5 3.1-5.5 7-5.5s6.5 2 7 5.5"></path>
              </svg>
              <span>Account details</span>
            </button>
            <a class="customer-account-menu-item" href="#shop" data-account-menu-plans>
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <rect x="3" y="5" width="18" height="14" rx="2"></rect>
                <path d="M3 10h18M7 15h4"></path>
              </svg>
              <span>Subscription plan</span>
              <span class="customer-account-menu-arrow" aria-hidden="true">↗</span>
            </a>
            <button class="customer-account-menu-item" type="button" data-account-menu-notifications hidden>
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"></path>
              </svg>
              <span>Notifications</span>
              <span class="customer-account-notification-count" data-account-menu-notification-count hidden></span>
            </button>
            <button class="customer-account-menu-item" type="button" data-account-menu-install>
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <rect x="5" y="3" width="14" height="18" rx="2"></rect>
                <path d="M12 7v7m-3-3 3 3 3-3m-6 4h6"></path>
              </svg>
              <span>Install JUDO app</span>
            </button>
            <button class="customer-account-menu-item" type="button" data-account-menu-policy data-legal-policy="community">
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="m12 3 7 3v5c0 4.7-3 8-7 10-4-2-7-5.3-7-10V6l7-3Z"></path>
                <path d="m9 12 2 2 4-4"></path>
              </svg>
              <span>Community Guidelines</span>
            </button>
            <button class="customer-account-menu-item" type="button" data-account-menu-policy data-legal-policy="support">
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <circle cx="12" cy="12" r="9"></circle>
                <path d="M9.6 9a2.5 2.5 0 1 1 4.3 1.8c-1.1 1.1-1.9 1.4-1.9 3"></path>
                <path d="M12 17.5v.1"></path>
              </svg>
              <span>Support</span>
            </button>
            <div class="customer-account-menu-theme">
              <span>Theme</span>
              <div class="customer-account-theme-options" role="group" aria-label="Theme preference">
                <button type="button" data-account-theme="system" aria-label="Use system theme" aria-pressed="false" title="System">
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                    <rect x="3" y="4" width="18" height="13" rx="2"></rect>
                    <path d="M8 21h8m-4-4v4"></path>
                  </svg>
                </button>
                <button type="button" data-account-theme="light" aria-label="Use light theme" aria-pressed="false" title="Light">
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                    <circle cx="12" cy="12" r="4"></circle>
                    <path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"></path>
                  </svg>
                </button>
                <button type="button" data-account-theme="dark" aria-label="Use dark theme" aria-pressed="false" title="Dark">
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                    <path d="M20.3 15.2A8.5 8.5 0 0 1 8.8 3.7 8.5 8.5 0 1 0 20.3 15.2Z"></path>
                  </svg>
                </button>
              </div>
            </div>
            <button class="customer-account-menu-item is-danger" type="button" data-account-menu-delete>
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M4 7h16m-10 4v7m4-7v7M6 7l1 14h10l1-14M9 7V4h6v3"></path>
              </svg>
              <span>Delete account</span>
            </button>
            <button class="customer-account-menu-item is-signout" type="button" data-account-menu-signout>
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M10 17l5-5-5-5m5 5H3m9-9h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7"></path>
              </svg>
              <span>Log out</span>
            </button>
            <p class="customer-account-menu-status" data-account-menu-status role="status" aria-live="polite" hidden></p>
          </div>
        </div>
      </nav>
      <div class="customer-welcome-message" data-customer-welcome role="status" aria-live="polite" hidden></div>
    </header>
  `;
}
