# JUDO Firestore schema and access model

This document describes the local Firestore Rules foundation. It does not create
Firestore documents or change the live Firebase project. Collections are created
when the first document is written.

## Administrator roles

Firestore Rules require the Firebase Authentication custom claim
`admin: true`. The `role` claim must be `owner`, `admin`, or `support`.
For compatibility with existing claims, an admin claim without a `role` is
treated as `admin`. Unknown roles are denied.

| Role | Read access | Client-side writes |
| --- | --- | --- |
| `owner` | Dashboard data, finance entries, admin profiles, and audit records | Manage drafts and publish website content, How to Play, Penalty Cards, plans, offers, policies, social links, settings, and game questions; manage coupons and referral codes; create append-only manual finance entries |
| `admin` | Dashboard data and content drafts | Manage drafts and publish website content, How to Play, Penalty Cards, plans, offers, policies, social links, settings, and game questions; manage coupon definitions and referral codes |
| `support` | Read-only dashboard, customer, order, subscription, card-report, legacy coupon, published site content, Penalty Cards, policies, policy versions, questions, and social links | None |

No role can write order/payment records, verified payments, subscription
entitlements, coupon redemptions, role claims, or trusted audit records from the
browser. Custom claims are managed through a trusted Admin SDK process, not
Firestore documents or the admin UI.

## Public website data

Public collections contain only data intended for every visitor. Drafts are in
separate admin-only collections; do not put drafts or private coupon limits in a
public document.

### `publishedSiteContent/{contentId}`

- `content`: map with optional string fields `heroTitle`, `heroBody`,
  `heroCtaLabel`, `heroCtaHref`, `aboutHeading`, `aboutBody`,
  and `noticeText`. The legacy `howToPlayIntro` field is no longer read by the
  website.
- `heroCtaHref`, when present, must be a same-page fragment (for example
  `#online-game`) or an HTTPS URL. Other schemes, including `javascript:` and
  `data:`, are rejected.
- `version`: positive integer.
- `publishedAt`: timestamp.
- `updatedAt`: server timestamp.
- `updatedBy`: publishing administrator UID.

Published site content, plans, offers, policies, and public settings cannot be
written directly. The admin must write the corresponding validated draft and
published document together in one atomic Firestore batch; Rules require the
published values to match the draft state after that batch. Drafts are stored
in `siteContentDrafts`, `planDrafts`, `offerDrafts`, `policyDrafts`, and
`publicSettingsDrafts`. This prevents a stale draft from being published
without an explicit draft update. Published site content, plans, policies, and
public settings cannot be deleted from the client; published offers and
published questions can be deleted by owner/admin (see below).

### `publishedPlans/{planId}`

- `name`, `description`, `currency` (`INR`), and optional `badge`.
- `priceMinorUnits`: non-negative integer in paise.
- `durationMonths`: integer from 1 to 60.
- `features`: list of up to 8 strings, each at most 160 characters.
- `active`: boolean; use this to deactivate a plan rather than deleting it.
- `displayOrder`: non-negative integer.
- `version`, `publishedAt`, `updatedAt`, and `updatedBy`.

### `publishedOffers/{offerId}`

- `label`, `description`, `startsAt`, `expiresAt`, and `enabled`.
- `eligiblePlanIds`: list of up to 12 plan IDs.
- Optional `code` (1–50 characters, any characters) and `discountValue` (integer 1–100). Both are display-only and
  were added after the first offers were published, so existing records without
  them remain valid; new and edited offers are required to set them.
- `displayOrder`, `version`, `publishedAt`, `updatedAt`, and `updatedBy`.
- Each plan ID must be a string containing 1–64 letters, digits, underscores,
  or hyphens.
- Owner/admin can delete an offer's draft and published documents; the admin
  deletes both together.

This is display data only. It does not prove that a coupon is valid or grant
subscription access. Offer `code` and `discountValue` are informational and do
not authorize payment or redemption.

### `publishedPolicies/{policyId}`

- `title`, `introduction`, `body`, `version`, `publishedAt`, `updatedAt`, and
  `updatedBy`.
- `body` is plain text content, not trusted HTML.

`policyDrafts/{policyId}` uses the same content fields without `publishedAt`.
Drafts may also contain `changeSummary` (optional, at most 300 characters) and
`changeReason` (required, 1–1,000 characters) when saved by the editor. Existing
drafts without notes remain valid until they are next saved.

`policyVersions/{policyId}/versions/{versionId}` stores append-only published
snapshots with the same optional `changeSummary` and required `changeReason`.
Change notes are not copied to the publicly readable
`publishedPolicies` documents. Owner/admin can create versions; owner/admin/
support can read them, including their change notes. This is a useful history,
not a tamper-proof audit system.

### Central How to Play content

- `publishedSiteContent/how-to-play` is the single published configuration
  used by both the public website and the in-game How to Play dialog.
- `siteContentDrafts/how-to-play` stores the editable draft. Customers read
  only the published document; owner/admin can read and write drafts and
  publish by atomically writing matching draft and published documents.
- `content` contains `heading`, `introduction`, `steps`, `truthInstruction`,
  `dareInstruction`, and `penaltyInstruction`. Each step has a stable `id`,
  `title`, and `description`; step ordering follows list order.
- Rules validate field lengths, step count (1–12), step fields, and
  publication metadata. The admin editor also validates unique step IDs.

### Penalty Cards

- `penaltyCardDrafts/{cardId}` is private to owner/admin. It contains
  `cardNumber` (1–100,000), `title` (1–120 characters), exactly three
  `challenges` (each 1–240 characters), `active`, `version`, `updatedAt`, and
  `updatedBy`.
- `publishedPenaltyCards/{cardId}` contains the same fields plus `publishedAt`.
  The game reads only published active cards. The card number and title are
  searchable in the admin library; each challenge is edited independently.
- Publishing requires matching draft and published documents in one batch.
  Published cards are public-read; draft read/write and published mutations
  require the owner/admin content-manager role. Both collections support
  owner/admin deletion, and the admin confirms before deleting both copies.
- The application does not seed challenge content; the admin enters all three
  challenges before saving or publishing a card.

### Subscription plan Penalty Card access

- D1 `subscription_plans` stores `penalty_cards_enabled` (0/1, default 1) and
  `penalty_cards_restriction` (`upgrade` or `temporary`, default `upgrade`).
- Migration `0025_penalty_card_plan_access.sql` adds the columns without
  changing existing plans' access.
- The admin plan editor manages these settings independently for every plan.
  Customer plan responses expose `penaltyCardsEnabled` and
  `penaltyCardsRestriction`; disabled plans show the corresponding upgrade or
  temporary-unavailability message in game.

### Truth or Dare questions

- Truth and Dare are managed as one mandatory **set**. A set always contains
  exactly one Truth and one Dare; a one-sided record is rejected by both the
  admin UI and the Firestore rules, so a standalone question can never be
  created, published, or deleted.
- `questionDrafts/{setId}` and `publishedQuestions/{setId}` share one document
  ID per set (`question-set-<uuid>`, or `question-set-classic-<id>` for built-in
  imports); a draft is optional and the published document is what the game
  reads.
- Fields: `setNumber` (integer 1–100,000), `order` (integer 0–100,000), positive
  integer `version`, `updatedAt`, `updatedBy`, and two maps `truth` and `dare`.
  Each of `truth` and `dare` has exactly `text` (1–280 characters), `category`
  (optional string, at most 60 characters; empty string is allowed), and
  `active` (boolean). Published documents also carry `publishedAt`.
- Firestore rules require both `truth` and `dare` on every write. `publishedQuestions`
  is publicly readable; drafts are readable only by owner/admin. Publishing
  requires an atomic draft-and-publish batch whose published values match the
  draft state; support cannot publish.
- Unlike the other published content collections, owner/admin can delete question
  sets (used by the editor's Delete action), so a complete set can be removed
  from the game. Both sides are always written, published, and deleted together
  in a single batch, so a partial set cannot be created.
- The admin view has an owner/admin-only **Import existing questions** action
  that loads the built-in Truth/Dare pairs from the game data and writes them as
  sets using deterministic IDs (`question-set-classic-<id>`). Re-importing
  overwrites those IDs instead of duplicating them.
- A **Migrate legacy questions** action recombines pre-existing per-question
  records (IDs shaped `question-classic-<id>-truth|dare`) into paired sets with
  IDs `question-set-classic-<id>`, preserving text, category, active state, and
  display order, then replaces the legacy draft/published records in the same
  batch. Legacy questions that do not form a complete Truth/Dare pair are left
  untouched and reported.
- The game currently ships hardcoded questions; wiring it to read
  `publishedQuestions` is a separate, later change.

### Public social links

- `socialLinkDrafts/{linkId}` contains `platformName` (1–80 characters),
  `url` (HTTPS, at most 2048 characters), `enabled`, positive integer `version`,
  `updatedAt`, and `updatedBy`. Optional `iconKey` must be one of `instagram`,
  `youtube`, `facebook`, `tiktok`, `linkedin`, `x`, or `website`.
- `publishedSocialLinks/{linkId}` contains the same fields plus `publishedAt`.
- The website reads only `publishedSocialLinks` and displays only enabled,
  validated links. Drafts are readable and writable only by owner/admin.
- A recognized Instagram record without `iconKey` renders with the fixed
  Instagram icon; this does not add or modify a stored field.
- Publishing requires an atomic write of the matching draft and published
  document, including a matching optional `iconKey`. Owner/admin can delete
  draft and published links; support can only read published links. Social
  links are display data and do not grant access.
- The public site keeps its hardcoded Instagram fallback (with the published
  `publicSettings.instagramUrl` override when valid) until it reads exactly one
  valid published Instagram manager record. A valid disabled manager record
  intentionally hides Instagram; an unreadable or invalid record does not.
- The Social Media Manager detects duplicate Instagram records and conflicting
  `publicSettings.instagramUrl` values and blocks Instagram writes rather than
  choosing a record. If no manager record exists, the explicit “Manage current
  Instagram fallback” action stages a record with ID `instagram`; nothing is
  migrated or published automatically. Existing record IDs are retained when
  editing. New Instagram records with `iconKey: instagram` must use that stable
  ID; edits to existing documents at their existing IDs remain allowed.
- Firestore Rules validate the `iconKey` allowlist and require draft/published
  matching. The manager's duplicate check is client-side and only covers
  readable records; it is not a global Firestore uniqueness guarantee.
  Concurrent or direct manager-authorized writes can still create duplicate
  Instagram records. Rules do not enforce global uniqueness across the
  collection.

### Other public content

- `publicSettings/{settingsId}`: optional public banner text, contact email, and
  Instagram URL, plus `updatedAt` and `updatedBy`; its draft is stored in
  `publicSettingsDrafts/{settingsId}`.
- Public collections are readable without authentication. Publishing requires
  an `owner` or `admin` claim, an atomic draft-and-publish batch, and
  field/type/size validation in Rules.
- Render Firestore strings as text, not raw HTML. Link values must also be
  checked by the website before being used as `href` values.

## Admin and operational data

| Collection | Intended fields/use | Client access |
| --- | --- | --- |
| `users/{uid}` | Customer profile and registration metadata | Owner/admin/support read; no client writes |
| `orders/{orderId}` | Order and historical product snapshot | Owner/admin/support read; no client writes |
| `subscriptions/{id}` | Subscription status and expiry | Owner/admin/support read; no client writes |
| `coupons/{couponId}` | Legacy dashboard coupon summary | Owner/admin/support read; owner/admin create or update; no delete |
| `couponDefinitions/{couponId}` | Optional `name` (1–80 characters), coupon `code`, discount, schedule, limits, and eligible plans | Owner/admin read, create/update, and delete; support denied |
| `couponRedemptions/{id}` | Individual coupon usage | Owner/admin read; trusted backend writes only |
| `verifiedPayments/{paymentId}` | Provider-confirmed amount, currency, provider reference, order ID, and verification timestamp | Owner/admin read; trusted backend writes only |
| `financeEntries/{entryId}` | Manual `expense`, `investment`, or signed `adjustment` entry in INR minor units | Owner read and create only; no update/delete |
| `adminProfiles/{uid}` | Non-authoritative administrator display metadata | Owner read; trusted process writes |
| `adminAuditLogs/{id}` | Security-relevant administrator actions | Owner read; trusted backend writes only |
| `adminLoginEvents/{id}` | Administrator session events | Owner read; trusted backend writes only |
| `adminActivityLogs/{id}` | Retired client-side activity log collection | Client reads and writes denied; new activity is stored in Worker D1 |
| `privateSettings/{id}` | Non-public operational settings only | Owner read; no client writes |
| `cardReports/{reportId}` | One immutable customer submission per report, including a card-content snapshot and current moderation status | Authenticated customer creates a report for their own UID; owner/admin/support read; owner/admin update status only; no deletion |
| `cardReports/{reportId}/statusHistory/{eventId}` | Append-only status transitions with previous/new status, administrator UID, and server timestamp | Owner/admin/support read; owner/admin create only as part of the matching parent status update; no update/deletion |

The current dashboard labels amounts from orders marked `successful` as
unverified. They must not be counted as verified revenue. Only records in
`verifiedPayments`, written by a trusted payment-verification backend, can
support verified-revenue reporting. Manual `financeEntries` are separate
bookkeeping records and never establish revenue or subscription access.

The Activity Logs view reads only the Worker D1 `admin_audit_log` table.
Cloudflare's existing scheduled Worker job removes rows older than 60 days and
the authenticated read endpoint also filters to the same fixed window. The
database server supplies activity timestamps. This retention applies only to
that audit table; it never deletes orders, payments, subscriptions, health
errors, or other business records. Firebase's retired `adminActivityLogs`
collection is no longer surfaced or writable by the app; Firestore TTL requires
billing and is not used on the Spark plan. The Activity Logs view does not
include legacy Firestore events or client-side changes that do not create a
Worker audit row; those actions require separate audit instrumentation before
they can appear in the centralized history.

### Card reports

- Every customer submission is a separate `cardReports/{reportId}` document.
  `reportId` matches its document ID; `cardId` is the permanent question-set ID,
  and `cardNumber` and `category` identify the displayed Truth or Dare side.
- `cardContent` is a bounded snapshot of the exact displayed question, so the
  report remains understandable if its source card is edited or removed.
  `reason` must be one of the six customer-facing report reasons; `comment` is
  optional and limited to 1,000 characters.
- `customerId` must match the authenticated Firebase UID. `customerName` is an
  optional display name (empty when unavailable), and `gameId` references the
  active game session. `submittedAt` is server time.
- New reports begin with status `new`. Owner/admin status changes are committed
  atomically with a `statusHistory` event, preserving every individual
  transition. Statuses are `new`, `reviewing`, `resolved`, and `dismissed`.
- Customers can create but cannot read, update, or delete reports. Support can
  review reports and their history but cannot change status. Owner/admin can
  change status, but cannot delete reports or history events.

Coupon `eligiblePlanIds`, when present, must contain at most 12 valid plan IDs
using the same ID format above. Percentage discounts are limited to 1–100%;
fixed discounts are positive paise amounts capped at 100,000 paise (INR 1,000).
Minimum purchase, total-use, and per-customer limits are also bounded by Rules.
Coupon `name` is optional so legacy records stay valid. Owner/admin can delete a
coupon definition; the legacy `coupons` summary collection remains undeletable.

Coupon and offer **usage counts are not tracked**. No trusted redemption
backend is deployed, and `couponRedemptions` is read-only for clients, so the
Coupons & Offers admin tables show usage as "Not tracked" rather than any
derived or estimated number.

## Private referral-code management (Phase 1)

Referral Codes is management-only and does not redeem codes, apply discounts,
verify first purchases, grant subscriptions, or record usage statistics. Usage
statistics are unavailable until a trusted redemption backend exists.

| Collection | Fields/use | Client access |
| --- | --- | --- |
| `referralCodes/{referralId}` | Stable random ID independent of the current code; `referrerName` (1–120 characters), optional `referrerType` (`cafe`/`sponsor`/`individual`; absent on legacy records), normalized uppercase `code` (no application-level character-set or length limit), `validityType` (`2months`/`3months`/`custom`, plus legacy `lifetime`), `expiresAt` (timestamp required for every value except `lifetime`), `enabled`, optional paired `archivedAt`/`archivedBy`, and `createdAt`/`createdBy`/`updatedAt`/`updatedBy` metadata | Owner/admin read, create, and update; no public/support access; no deletion |
| `referralCodeReservations/{NORMALIZED_CODE}` | Permanent reservation whose document ID and `code` are the normalized uppercase code; `referralId` points to the stable referral record; `createdAt` and `createdBy` record reservation creation | Owner/admin read and create; no public/support access; no update or deletion |

Creating a referral record and reserving its code, or changing the code and
reserving the replacement, must happen atomically. Rules require a matching
reservation document after the write; deterministic reservation document IDs
prevent two records from reserving the same code, including concurrent writes.
Old reservations are retained when codes change. Referral records cannot be
deleted, and an archived record cannot be edited or restored, so an archived
code is never reusable. The reservation and referral documents contain private
administrative data and are not readable by the public. Codes are normalized
to uppercase. Because a code is also used directly as a Firestore document ID,
Firestore's technical document-ID limits apply: it must be non-empty, cannot
contain `/`, cannot be `.` or `..`, cannot match the reserved `__.*__` form,
and cannot exceed Firestore's 1,500-byte document-ID limit. Other characters
and lengths have no application-imposed format limit.

The stable `referralId` represents one managed referrer record, and the admin
form blocks a normalized-name duplicate across every managed record — active,
disabled, expired, and archived — so the same referrer name cannot create a
second code even after its first code is archived. A
display name is not a verified person or organization identity, so that
client-side name check cannot globally guarantee that the same real-world
referrer is not entered under a different name or through a direct authorized
client. Rules guarantee code reservation uniqueness, not real-world referrer
identity uniqueness. No customer eligibility or redemption data is stored in
these collections.

Manual finance entries are limited to less than 1,000,000,000 paise (INR 1 crore)
in absolute value. `expense` and `investment` amounts must be positive.
`adjustment` amounts must be nonzero and may be positive or negative, but must
refer to an existing expense or investment created by the same owner, in the
same currency. An adjustment cannot target another adjustment. These records
are append-only and are not verified revenue.

The public website currently has no customer registration flow. Customer
management can only show profile documents that exist; listing Firebase Auth
users and enforcing account suspension require a trusted Admin SDK environment.
The admin **Customers** page is a read-only view of `users/{uid}` profiles
(browse by registration date, or search by exact UID, exact email, or name
prefix). It performs no writes.

## Trusted-backend-only operations

The following must not be implemented as browser writes:

- Payment verification and creation of `verifiedPayments`.
- Order payment-status changes and subscription activation, extension, or
  revocation.
- Coupon and offer redemption, usage counting, and usage-limit enforcement.
- Customer Auth disable/enable operations.
- Custom-claim assignment and revocation.
- Email delivery and tamper-resistant audit logging.

The Firebase Admin SDK bypasses Firestore Rules. Any future backend using it
must perform its own authentication, authorization, input validation, and
logging.

## Index review

The current dashboard uses the existing composite indexes for
`orders(paymentStatus, paidAt)` in ascending and descending `paidAt` order, and
`subscriptions(status, expiresAt)` in ascending `expiresAt` order. Its
`createdAt` ordering and single-field filters use Firestore single-field
indexes. The Stage 1 public documents are fetched by document ID or ordered by
one field, so no additional composite indexes are required at this stage.
Revisit indexes when later admin queries are implemented.

## Local Rules tests

Run `npm run test:rules` to execute the Rules tests in the Firestore Emulator.
The command uses Firebase CLI 15.37.0 and requires a Java 21 runtime. It starts
only the local Firestore Emulator; it does not deploy or connect to the live
project.
