# JUDO Admin Panel — Customers, Orders, Payments, Notifications & Reviews

## Problem

The JUDO Admin Panel has read-only stubs for Customers and Payments, no dedicated
Orders page, no customer notification system, and no player review collection.
The customer website has no first-game feedback prompt. This specification
completes those five sections using the existing Firebase Auth, Firestore,
Cloudflare Worker (D1), and admin-panel architecture.

## Users

- **Admin users** (owner, admin, support) who manage customers, orders,
  payments, notifications, and reviews.
- **Customers** who receive in-app and email notifications and may submit a
  first-game review.

## Goals

1. Complete Customers with a full profile, suspend/restore/delete (backend-enforced), and account-status filtering.
2. Add a dedicated Orders page with summary cards, sales analytics, plan performance, and order details.
3. Enhance Payments with detail views, analytics, and richer filtering.
4. Add customer notifications (in-app + email) with admin-configurable templates and delivery tracking.
5. Add first-game player reviews (four reactions + optional text) with an admin review section.
6. Keep all existing customer checkout, payment verification, game flow, and admin styling intact.

## Non-Goals

- Changing the customer checkout or Razorpay payment flow.
- Deploying to production or touching live Firebase credentials.
- Creating fake customer, payment, order, or review data.
- Replacing the existing admin visual design.
- Modifying subscription/payment verification logic or D1 payment schema.

## Existing Architecture (reused)

### Frontend
- `src/admin/dashboard.js` — shell, routing, Overview, notification toast/chime.
- `src/admin/customer-management.js` — read-only `users` list.
- `src/admin/payments-management.js` — read-only D1 `payment_orders` + `payment_records`.
- `src/admin/customer-utils.js` — customer record normalization.
- `src/components/customer-auth.js`, `customer-entitlements.js`, `customer-payments.js` — customer flow.
- `src/game/gameplay.js` — Truth/Dare state with `isComplete`.

### Backend
- `worker/src/index.ts` — router; endpoints for identity, plans, entitlements, payment orders, verifications, Razorpay webhook, admin payments, order resolutions.
- `worker/src/admin/payments.ts` — admin payments D1 reader.
- `worker/src/auth/firebase-admin.ts` — admin token verification (no user-management calls yet).
- `worker/migrations/` — D1 tables: `payment_orders`, `payment_records`, `webhook_events`, `customer_entitlements`, `payment_order_resolutions`, `payment_refunds`.
- `functions/src/index.js` — Firebase Functions: `recordAdminSession`, `getDashboardOverview`.
- `functions/src/authz.js` — admin authorization.

### Firestore
- `users`, `orders`, `subscriptions`, `verifiedPayments`, `couponDefinitions`, `couponRedemptions`, `referralCodes`, `financeEntries`, `questionDrafts`, `publishedQuestions`, etc.
- Rules: `users`, `orders`, `subscriptions` are admin-read-only; no client writes.

### Email
- No custom email sender exists. Firebase `sendEmailVerification` / `sendPasswordResetEmail` only.

## Functional Requirements

### 1. Customers Management

**List** — show name, email, UID, registration date, email-verified flag (from `users` doc `emailVerified`), current subscription plan + status (joined from Firestore `subscriptions` and/or worker entitlements), account status (`active`/`suspended`), last login.

**Search & filters** — search by name/email/UID; filters by account status, subscription plan, registration date range; pagination (existing cursor style).

**Profile** — open a customer to show:
- Account info (name, email, UID, created, email verified, last login, account status).
- Subscription info (current plan, price, purchase/activation/expiry dates, status, history).
- Payment history (total verified amount, successful/failed/refunded counts, related order/payment IDs) from worker D1.
- Referral & coupon info used (from Firestore `couponRedemptions` / order docs).
- Activity (available login history, game activity, account status changes, admin action history).

**Actions** (owner/admin only):
- **Suspend** — require reason; save `suspended` reason, admin UID, timestamp in Firestore `users`; send email + in-app notification; backend blocks access.
- **Restore** — clear suspension; notify.
- **Delete** — require reason + confirmation; record admin UID/reason/timestamp; anonymize profile (do not delete financial records); notify where possible.

**Security** — suspension enforced in backend (worker/functions checks `users.suspended`), not only UI. No client can write payment or order records.

### 2. Orders Management

**Dedicated Orders page** replacing the placeholder.

**Summary cards** — total sales (verified only), total orders, successful/pending/failed orders, average order value.

**Sales analytics** — sales over time (daily/weekly/monthly/yearly), sales by plan, purchases per plan, most-purchased plan, highest-revenue plan, percentage per plan, date-range filtering. Reuse Overview chart components.

**Plan performance table** — plan name, order count, total sales, % of total orders.

**Orders table** — order ID, customer name/email, plan, original price, discount, final amount, created date, order status, payment status, actions. Search, date/plan/status filters, pagination.

**Order details** — customer, order fields, payment (ID, provider, status, verification date), discount (coupon/referral code, amount), subscription (related sub, activation/expiry, access activated), order timeline (created → payment initiated → completed/failed → verified → subscription activated → refund).

**Source of truth** — verified sales come from worker D1 `payment_records` (status `verified`) and Firestore `verifiedPayments`. Orders marked successful in Firestore are explicitly "unverified" and not counted as revenue.

### 3. Payments Management

**Separate from Orders.**

**Overview cards** — successful, pending, failed, refunded amounts; payment success rate.

**Payments table** — payment ID, order ID, customer name/email, amount, currency, payment method, provider, status, date, actions. Filters: date, method, customer search, payment ID search; pagination.

**Payment details** — payment ID, order ID, customer, amount/currency, method, Razorpay reference, status, creation/verification dates, failure reason, refund ID/amount/status, verification history.

**Analytics** — successful amount, failed rate, refund amount, success rate, revenue by method.

**Security** — no manual "mark successful" action. Status comes from trusted verification. No provider secrets exposed.

### 4. Customer Notifications

**Channels** — email + in-app popup.

**Types** — payment successful, subscription expiring (3d/1d), subscription expired, account suspended, account deleted, other.

**Email** — sender "JUDO Team", support `judo.supportcare@gmail.com`. Use a worker email sender (Cloudflare Email Workers / HTTP email API) with templates for plan, amount, activation, expiry. Email only on trusted backend events (payment verified, suspension, etc.).

**In-app** — Firestore `customerNotifications/{uid}` collection; popup UI on the customer site; dismissible; read/unread; no repeat after dismiss.

**Admin settings** (Settings section) — enable/disable types, edit email subject + body templates, edit in-app messages, configure expiry reminder timings, preview templates, view delivery history + failures.

**Technical** — idempotent (webhook retries don't duplicate), scheduled expiry-reminder processing, delivery status tracked, no PII in logs.

### 5. Player Reviews (First Game)

**Trigger** — after first completed game (track game completion per customer in Firestore `customerGameActivity`).

**UI** — four reactions: 🔥 Absolutely loved it, 😄 It was fun, 🙂 It was okay, 😕 Needs improvement. Optional text field "Tell us more. What did you think about JUDO?" + Submit. Skip allowed. One review per customer (enforced backend).

**Admin Reviews section** — list with customer name/email/UID, reaction, text, date, completed-game count, actions. Filter by reaction, search customer, filter by date, mark reviewed, export if appropriate. Link to customer profile.

**Security** — auth required, UID-bound, one-time rule enforced in Firestore, data validated, no cross-customer edits, no public publishing without approval.

## Non-Functional Requirements

- Follow existing admin design (theme.css, admin.css components).
- All admin writes protected by role checks (owner/admin).
- No production deployment; no secrets in code.
- Tests for new logic (rules tests where applicable).
- Build passes (`npm run build`, `tsc` for worker).

## Constraints & Dependencies

- Firestore `users` is client-read-only; suspension fields require a trusted backend write (worker or Functions).
- Email sending requires an email provider/API key configured in the worker environment.
- Account disable (Firebase Auth) requires Admin SDK; if unavailable, use Firestore `suspended` flag enforced at the entitlement/identity endpoint.
- Game completion must be persisted to Firestore to gate the one-time review.
- Orders and subscriptions data lives partly in Firestore and partly in D1; the UI joins both.

## Open Questions

1. Which email provider should the worker use? (Assume a generic HTTP email API with env-var key; configurable.)
2. Should account deletion hard-delete the Firebase Auth user or anonymize + disable? (Assume anonymize + Firestore disabled flag; Auth deletion requires Admin SDK.)
3. Should the first-game review replace or complement the existing game-results screen? (Complement — show after results, dismissible.)

## Acceptance Criteria

### Rule ACs

1. **rule** — Customers list displays name, email, UID, registration date, email-verified, subscription plan, subscription status, account status, last login.
2. **rule** — Customers search works by name, email, or UID; account-status and subscription-plan filters are present.
3. **rule** — Customer profile shows account info, subscription info, payment history, referral/coupon info, and activity sections.
4. **rule** — Suspend requires a reason and stores reason, admin UID, and timestamp; an in-app notification is created.
5. **rule** — Suspended customers are blocked by the backend (entitlement/identity endpoint rejects with suspended reason).
6. **rule** — Restore clears suspension; Delete requires reason + confirmation and preserves financial records.
7. **rule** — Orders page shows summary cards (total sales, total orders, successful/pending/failed, AOV) where sales count only verified payments.
8. **rule** — Orders page includes sales-over-time chart, plan performance table, and a filterable/paginated orders table.
9. **rule** — Order details show customer, order, payment, discount, subscription, and timeline sections.
10. **rule** — Payments page shows overview cards (successful/pending/failed/refunded, success rate) and a filterable payments table.
11. **rule** — Payment details show Razorpay reference, status, verification dates, failure reason, and refund info.
12. **rule** — No admin action can manually mark a payment as successful.
13. **rule** — In-app notifications are stored per-customer, dismissible, and not repeated after dismissal.
14. **rule** — Admin Settings has notification-type toggles, email/in-app template editors, and expiry-reminder timing config.
15. **rule** — Email is sent only on trusted backend events; webhook retries do not create duplicate emails.
16. **rule** — First-game review prompt appears after the first completed game only, with four reactions and optional text.
17. **rule** — One review per customer is enforced in Firestore rules.
18. **rule** — Admin Reviews section lists reviews with filter/search/mark-reviewed actions and a link to the customer profile.
19. **rule** — `npm run build` passes; worker `tsc --noEmit` passes; new tests pass.

### Rubric ACs

20. **rubric** — Admin visual consistency (existing theme.css/admin.css reused, no redesign). Scale 0-2, threshold ≥1.5.
21. **rubric** — Backend enforcement quality (suspension, one-review, no payment tampering enforced server-side). Scale 0-2, threshold ≥1.5.
22. **rubric** — Test coverage for new modules (rules + unit tests for key logic). Scale 0-2, threshold ≥1.5.
