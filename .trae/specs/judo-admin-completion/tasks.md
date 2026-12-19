# Implementation Tasks — JUDO Admin Completion

Parent spec: `spec.md`

## Task 1: Firestore schema & rules for reviews, notifications, and user suspension

**Status:** pending
**Priority:** high
**Depends on:** none
**ACs:** AC1, AC4, AC5, AC13, AC16, AC17

### Work
- Add Firestore rules for `reviews/{reviewId}`, `customerNotifications/{uid}`, `notificationSettings/{id}`, and `customerGameActivity/{uid}`.
- Allow customers to create one review (enforced by `reviewCount` in `customerGameActivity` or a `hasSubmittedReview` flag).
- Allow the worker/functions (trusted backend) to write `users.suspended`, `users.suspensionReason`, `users.suspendedBy`, `users.suspendedAt`.
- Allow customers to read/write their own `customerNotifications` and `customerGameActivity`.
- Allow owner/admin to read all reviews, notifications, and notification settings.

### Test Requirements
- **rule** — Rules tests: a customer can create exactly one review; a second review is denied.
- **rule** — Rules tests: a suspended customer's `users.suspended` field is not client-writable.
- **rule** — Rules tests: owner/admin can read reviews/notifications; customer can only read/write their own notification docs.

## Task 2: Worker backend — customer suspend/restore/delete and email sender

**Status:** pending
**Priority:** high
**Depends on:** Task 1
**ACs:** AC4, AC5, AC6, AC15

### Work
- Add worker endpoints `/v1/admin/customers/{uid}/suspend`, `/restore`, `/delete` (admin-auth required).
- Suspend writes `suspended`, `suspensionReason`, `suspendedBy`, `suspendedAt` to Firestore `users` via Admin SDK or a trusted callable function.
- Restore clears those fields.
- Delete anonymizes the `users` doc (name/email redacted) but keeps `orders`, `subscriptions`, `verifiedPayments` records.
- Add a generic email sender module (`worker/src/email.ts`) using an HTTP email API (env-var key) with templates for payment-success, expiring, expired, suspended, deleted.
- Idempotency: store sent-email keys in D1 `notification_deliveries` (new migration) to prevent duplicates.

### Test Requirements
- **rule** — Unit tests for suspend/restore/delete endpoint authorization and field writing.
- **rule** — Email sender is a no-op without an API key (does not throw); with a configured key, builds the correct payload.
- **rule** — Idempotency: duplicate suspension webhook/event does not send a second email.

## Task 3: Worker backend — notifications and reviews endpoints

**Status:** pending
**Priority:** high
**Depends on:** Task 1, Task 2
**ACs:** AC13, AC14, AC15, AC16, AC17

### Work
- Add `/v1/customer/notifications` (GET) for the customer to fetch their notifications.
- Add `/v1/customer/notifications/{id}/dismiss` (POST) to mark read.
- Add `/v1/customer/reviews` (POST) to submit a review (backend enforces one-per-customer).
- Add `/v1/admin/reviews` (GET) for admin list with filters.
- Add `/v1/admin/notifications/settings` (GET/PUT) for admin notification settings.
- Add scheduled expiry-reminder check (cron or on-demand endpoint) that marks expiring/expired subscriptions and creates notifications.

### Test Requirements
- **rule** — Review submission returns 409 if the customer already has a review.
- **rule** — Dismiss endpoint marks the notification as read and is idempotent.
- **rule** — Admin settings PUT validates template fields and rejects empty subjects.

## Task 4: Customers management — enhanced list and profile

**Status:** pending
**Priority:** high
**Depends on:** Task 2
**ACs:** AC1, AC2, AC3, AC4, AC6, AC20

### Work
- Enhance `customer-management.js` list: add columns for email-verified, subscription plan/status, account status, last login.
- Add filters: account status, subscription plan, registration date range.
- Add a customer profile modal/panel (reuse the Games modal pattern) showing account info, subscription info (from Firestore `subscriptions` + worker entitlements), payment history (from worker `/v1/admin/payments` filtered by uid), referral/coupon info, and activity.
- Add Suspend/Restore/Delete actions (owner/admin only) calling the new worker endpoints.
- Update `customer-utils.js` to normalize the new fields.

### Test Requirements
- **rule** — Customer list renders all required columns from a normalized record.
- **rule** — Profile modal shows subscription, payment, and coupon sections.
- **rubric** — Visual consistency with existing admin modals (scale 0-2, threshold ≥1.5).

## Task 5: Orders management page

**Status:** pending
**Priority:** high
**Depends on:** none (reads existing Firestore `orders` + D1 `payment_orders`)
**ACs:** AC7, AC8, AC9, AC20

### Work
- Create `src/admin/orders-management.js` with summary cards, sales-over-time chart (reuse Overview chart helpers), plan performance table, and orders table.
- Wire it into `dashboard.js` routing (replace the Orders placeholder).
- Add order details modal showing customer, order, payment, discount, subscription, and timeline.
- Verified sales come from worker D1 `payment_records` (status `verified`); Firestore `orders` marked successful are labeled unverified.
- Add search, date/plan/status filters, pagination.

### Test Requirements
- **rule** — Summary cards count only verified `payment_records` for revenue.
- **rule** — Order details modal joins order + payment + subscription data.
- **rubric** — Sales chart uses existing Overview chart components without duplication (scale 0-2, threshold ≥1.5).

## Task 6: Payments management — details and analytics

**Status:** pending
**Priority:** medium
**Depends on:** Task 5 (shares data fetching patterns)
**ACs:** AC10, AC11, AC12, AC20

### Work
- Enhance `payments-management.js`: add overview cards (successful/pending/failed/refunded, success rate).
- Add payment details modal with Razorpay reference, status, verification dates, failure reason, refund info.
- Add date and payment-method filters; payment ID search.
- Add analytics section (revenue by method, success/fail rates).
- Ensure no "mark successful" button exists.

### Test Requirements
- **rule** — No DOM element allows setting payment status to successful manually.
- **rule** — Payment details show refund ID/amount when a refund record exists.
- **rule** — Overview success rate = verified / (verified + failed).

## Task 7: Notifications — in-app UI and admin settings

**Status:** pending
**Priority:** medium
**Depends on:** Task 3
**ACs:** AC13, AC14, AC15, AC20

### Work
- Add a customer-side in-app notification component (`src/components/customer-notifications.js`) that fetches and displays popups, dismissible, with read/unread.
- Add admin notification settings under the Settings page: type toggles, email subject/body editors, in-app message editors, expiry-reminder timing, template preview, delivery history.
- Wire email sending on trusted events: payment verified → success email; suspension → suspended email; etc.

### Test Requirements
- **rule** — Dismissed notification does not reappear on reload (marked read in Firestore).
- **rule** — Admin settings preview renders the template with sample data.
- **rule** — Payment-success email is only sent from the verified-payment webhook path.

## Task 8: Player reviews — customer prompt and admin section

**Status:** pending
**Priority:** medium
**Depends on:** Task 3
**ACs:** AC16, AC17, AC18, AC20

### Work
- Add game-completion tracking: when `gameplay.js` sets `isComplete`, write to Firestore `customerGameActivity/{uid}` (increment `completedGames`).
- Add a review prompt component (`src/components/review-prompt.js`) shown after the first completed game, with four reactions + optional text + submit/skip.
- Create `src/admin/reviews-management.js` with the review list, filters (reaction, date), search, mark-reviewed, and link to customer profile.
- Wire reviews page into `dashboard.js` nav (under a Reviews section or within existing Reviews & Feedback).
- Add Firestore rules for one-review-per-customer (Task 1).

### Test Requirements
- **rule** — Review prompt appears only when `completedGames === 1` and no review exists.
- **rule** — Submitting a review sets `hasSubmittedReview = true`; a second submit is rejected.
- **rule** — Admin reviews list filters by reaction and links to the customer profile.

## Task 9: Build, tests, and verification

**Status:** pending
**Priority:** high
**Depends on:** Tasks 1–8
**ACs:** AC19, AC21, AC22

### Work
- Run `npm run build`.
- Run worker `tsc --noEmit`.
- Run all existing tests + new tests.
- Run Firestore rules tests (emulator if available).
- Fix any failures.

### Test Requirements
- **rule** — `npm run build` exits 0.
- **rule** — Worker `tsc --noEmit` exits 0.
- **rule** — All new and existing unit tests pass.
- **rubric** — Backend enforcement verified by rules/unit tests (scale 0-2, threshold ≥1.5).
- **rubric** — Test coverage for new modules (scale 0-2, threshold ≥1.5).
