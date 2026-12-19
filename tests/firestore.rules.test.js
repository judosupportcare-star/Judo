import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { after, before } from "node:test";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setLogLevel,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from "firebase/firestore";

let testEnv;
setLogLevel("silent");

const publishedSiteContent = {
  content: { heroTitle: "JUDO" },
  version: 1,
  publishedAt: Timestamp.fromDate(new Date("2026-01-01T00:00:00Z")),
  updatedAt: Timestamp.fromDate(new Date("2026-01-01T00:00:00Z")),
  updatedBy: "seed",
};

const orderRecord = {
  uid: "customer-1",
  paymentStatus: "successful",
  amountPaidPaise: 1000,
  createdAt: Timestamp.fromDate(new Date("2026-01-01T00:00:00Z")),
};

const validPlan = (uid) => ({
  name: "Monthly",
  priceMinorUnits: 8900,
  currency: "INR",
  durationMonths: 1,
  description: "Monthly JUDO access",
  features: ["Online game access"],
  active: true,
  displayOrder: 1,
  version: 1,
  publishedAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
  updatedBy: uid,
});

function validDraftData(publishedData, uid) {
  const { publishedAt, ...draftData } = publishedData;
  return {
    ...draftData,
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  };
}

async function publishPair(db, draftCollection, publishedCollection, id, publishedData, uid) {
  const batch = writeBatch(db);
  batch.set(
    doc(db, `${draftCollection}/${id}`),
    validDraftData(publishedData, uid),
  );
  batch.set(
    doc(db, `${publishedCollection}/${id}`),
    { ...publishedData, updatedAt: serverTimestamp(), updatedBy: uid },
  );
  await batch.commit();
}

const validSitePublication = (uid, content) => ({
  content,
  version: 1,
  publishedAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
  updatedBy: uid,
});

const validPublicSettings = (uid) => ({
  bannerText: "Welcome to JUDO",
  contactEmail: "support@example.com",
  instagramUrl: "https://instagram.com/judo",
  tickerAnimationEnabled: true,
  updatedAt: serverTimestamp(),
  updatedBy: uid,
});

const validHowToPlayContent = {
  heading: "How to play JUDO.",
  introduction: "Keep it fun and respectful.",
  steps: [{ id: "turn", title: "Take your turn", description: "Choose Truth or Dare." }],
  truthInstruction: "Answer honestly.",
  dareInstruction: "Try the challenge.",
  penaltyInstruction: "",
};

const validPenaltyCard = (uid, overrides = {}) => ({
  cardNumber: 1,
  challenges: ["Challenge one", "Challenge two", "Challenge three"],
  challengeFontScale: 100,
  active: true,
  version: 1,
  publishedAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
  updatedBy: uid,
  ...overrides,
});

async function publishPublicSettings(db, settingsId, settings, uid) {
  const batch = writeBatch(db);
  batch.set(
    doc(db, `publicSettingsDrafts/${settingsId}`),
    { ...settings, updatedAt: serverTimestamp(), updatedBy: uid },
  );
  batch.set(
    doc(db, `publicSettings/${settingsId}`),
    { ...settings, updatedAt: serverTimestamp(), updatedBy: uid },
  );
  await batch.commit();
}

const validOffer = (uid) => ({
  label: "Welcome offer",
  description: "A public offer description",
  code: "WELCOME20",
  discountValue: 20,
  startsAt: Timestamp.fromDate(new Date("2026-01-01T00:00:00Z")),
  expiresAt: Timestamp.fromDate(new Date("2027-01-01T00:00:00Z")),
  eligiblePlanIds: ["monthly"],
  enabled: true,
  displayOrder: 1,
  version: 1,
  publishedAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
  updatedBy: uid,
});

const validPolicy = (uid) => ({
  title: "JUDO Terms",
  introduction: "Read these terms.",
  body: "Plain text policy content.",
  version: 1,
  publishedAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
  updatedBy: uid,
});

const validMarketingCampaignDraft = (uid, overrides = {}) => ({
  name: "Winter campaign",
  description: "A draft for a future promotion.",
  campaignType: "promotional",
  notificationTitle: "A JUDO update",
  notificationMessage: "A campaign message for preview only.",
  imageUrl: "",
  actionUrl: "",
  audience: "all-customers",
  selectedPlanId: "",
  startDate: "",
  startTime: "",
  timeZone: "Asia/Kolkata",
  status: "draft",
  createdAt: serverTimestamp(),
  createdBy: uid,
  updatedAt: serverTimestamp(),
  updatedBy: uid,
  ...overrides,
});

const validMarketingEmailTemplate = (uid, overrides = {}) => ({
  name: "Spring offer",
  templateType: "promotional",
  subject: "A JUDO update",
  body: "A preview-only email template.",
  senderName: "JUDO",
  senderEmail: "marketing@example.com",
  createdAt: serverTimestamp(),
  createdBy: uid,
  updatedAt: serverTimestamp(),
  updatedBy: uid,
  ...overrides,
});

const validMarketingEmailCampaignDraft = (uid, overrides = {}) => ({
  name: "Spring email",
  templateId: "spring-template",
  audience: "all-customers",
  selectedPlanId: "",
  startDate: "",
  startTime: "",
  timeZone: "Asia/Kolkata",
  status: "draft",
  createdAt: serverTimestamp(),
  createdBy: uid,
  updatedAt: serverTimestamp(),
  updatedBy: uid,
  ...overrides,
});

const validMarketingSocialPost = (uid, overrides = {}) => ({
  name: "Launch teaser",
  platform: "instagram",
  otherPlatform: "",
  caption: "A JUDO teaser post.",
  hashtags: "#JUDO",
  assetUrl: "",
  campaignName: "Spring launch",
  publishDate: "2026-04-20",
  timeZone: "Asia/Kolkata",
  status: "ready",
  createdAt: serverTimestamp(),
  createdBy: uid,
  updatedAt: serverTimestamp(),
  updatedBy: uid,
  ...overrides,
});

const validMarketingSocialCampaign = (uid, overrides = {}) => ({
  name: "Spring social launch",
  platform: "instagram",
  campaignUrl: "https://example.com/spring",
  startDate: "2026-04-01",
  endDate: "2026-04-30",
  notes: "Manual tracking only.",
  createdAt: serverTimestamp(),
  createdBy: uid,
  updatedAt: serverTimestamp(),
  updatedBy: uid,
  ...overrides,
});

const validQuestion = (uid, overrides = {}) => ({
  setNumber: 1,
  truth: { text: "What is your biggest fear?", category: "Deep", active: true },
  dare: { text: "Do your best dance move.", category: "Party", active: true },
  order: 1,
  version: 1,
  publishedAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
  updatedBy: uid,
  ...overrides,
});

const validCardReport = (reportId, customerId, overrides = {}) => ({
  reportId,
  cardId: "question-set-classic-5",
  cardNumber: 5,
  category: "Truth",
  cardContent: "What is something you are proud of?",
  reason: "Incorrect or confusing question",
  comment: "",
  customerId,
  customerName: "JUDO player",
  gameId: "game-session-123",
  status: "new",
  submittedAt: serverTimestamp(),
  statusUpdatedAt: serverTimestamp(),
  statusUpdatedBy: customerId,
  lastStatusEventId: "",
  ...overrides,
});

const validSocialLink = (uid) => ({
  platformName: "JUDO on Example",
  url: "https://example.com/judo",
  enabled: true,
  version: 1,
  publishedAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
  updatedBy: uid,
});

async function publishSocialLink(db, linkId, publishedData, uid) {
  const batch = writeBatch(db);
  batch.set(
    doc(db, `socialLinkDrafts/${linkId}`),
    validDraftData(publishedData, uid),
  );
  batch.set(
    doc(db, `publishedSocialLinks/${linkId}`),
    { ...publishedData, updatedAt: serverTimestamp(), updatedBy: uid },
  );
  await batch.commit();
}

async function assertSocialLinkPublishMismatch(db, linkId, draftData, publishedData) {
  const batch = writeBatch(db);
  batch.set(doc(db, `socialLinkDrafts/${linkId}`), draftData);
  batch.set(doc(db, `publishedSocialLinks/${linkId}`), publishedData);
  await assertFails(batch.commit());
}

const validCoupon = (uid) => ({
  name: "Shans Cafe",
  code: "WELCOME10",
  discountType: "percentage",
  discountValue: 10,
  startsAt: Timestamp.fromDate(new Date("2026-01-01T00:00:00Z")),
  expiresAt: Timestamp.fromDate(new Date("2027-01-01T00:00:00Z")),
  eligiblePlanIds: ["monthly"],
  enabled: true,
  maximumTotalUses: 100,
  maximumUsesPerCustomer: 1,
  updatedAt: serverTimestamp(),
  updatedBy: uid,
});

const validReferralCode = (uid, overrides = {}) => ({
  referrerName: "Shans Cafe",
  code: "SHANSCAFE",
  validityType: "lifetime",
  enabled: true,
  createdAt: serverTimestamp(),
  createdBy: uid,
  updatedAt: serverTimestamp(),
  updatedBy: uid,
  ...overrides,
});

async function createReferralCodePair(db, referralId, referralData, uid) {
  const batch = writeBatch(db);
  batch.set(
    doc(db, `referralCodeReservations/${referralData.code}`),
    {
      referralId,
      code: referralData.code,
      createdAt: serverTimestamp(),
      createdBy: uid,
    },
  );
  batch.set(doc(db, `referralCodes/${referralId}`), referralData);
  await batch.commit();
}

const validFinanceEntry = (uid, overrides = {}) => ({
  entryType: "expense",
  amountMinorUnits: 50000,
  currency: "INR",
  category: "Hosting",
  occurredAt: Timestamp.fromDate(new Date("2026-01-01T00:00:00Z")),
  memo: "Monthly hosting invoice",
  createdAt: serverTimestamp(),
  createdBy: uid,
  ...overrides,
});

before(async () => {
  const rules = await readFile(new URL("../firestore.rules", import.meta.url), "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: "judo-firestore-rules-tests",
    firestore: { rules },
  });

  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "publishedSiteContent/home"), publishedSiteContent);
    await setDoc(doc(db, "users/customer-1"), { name: "Test customer" });
    await setDoc(doc(db, "orders/order-1"), orderRecord);
    await setDoc(doc(db, "subscriptions/subscription-1"), { uid: "customer-1" });
    await setDoc(doc(db, "coupons/legacy-1"), { enabled: true });
    await setDoc(doc(db, "couponDefinitions/private-1"), { code: "PRIVATE" });
    await setDoc(doc(db, "siteContentDrafts/home"), { content: { heroTitle: "Draft" } });
  });
});

after(async () => {
  await testEnv?.cleanup();
});

function dbFor(role) {
  if (role === "unauthenticated") {
    return testEnv.unauthenticatedContext().firestore();
  }
  const claims = { admin: true };
  if (role) {
    claims.role = role;
  }
  return testEnv.authenticatedContext(`user-${role ?? "legacy"}`, claims).firestore();
}

test("visitors can read published content but not drafts or customer data", async () => {
  const db = dbFor("unauthenticated");

  await assertSucceeds(getDoc(doc(db, "publishedSiteContent/home")));
  await assertFails(setDoc(doc(db, "publishedSiteContent/visitor-write"), publishedSiteContent));
  await assertFails(getDoc(doc(db, "siteContentDrafts/home")));
  await assertFails(getDoc(doc(db, "users/customer-1")));
  await assertFails(getDoc(doc(db, "orders/order-1")));
});

test("customers can create, rename, and delete only their own minimal profile", async () => {
  const db = testEnv.authenticatedContext("customer-new", {
    email: "customer@example.com",
  }).firestore();
  const ownProfile = doc(db, "users/customer-new");

  await assertSucceeds(setDoc(ownProfile, {
    email: "customer@example.com",
    createdAt: serverTimestamp(),
  }));
  await assertSucceeds(getDoc(ownProfile));
  await assertSucceeds(updateDoc(ownProfile, {
    name: "Updated Customer",
    updatedAt: serverTimestamp(),
  }));
  assert.equal((await getDoc(ownProfile)).data().name, "Updated Customer");
  await assertFails(getDoc(doc(db, "users/customer-1")));
  await assertFails(setDoc(doc(db, "users/another-customer"), {
    email: "customer@example.com",
    createdAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(db, "users/customer-forged"), {
    email: "someone-else@example.com",
    createdAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(ownProfile, { email: "changed@example.com" }));
  await assertFails(updateDoc(ownProfile, {
    name: "",
    updatedAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(doc(db, "users/customer-1"), {
    name: "Changed by another customer",
    updatedAt: serverTimestamp(),
  }));
  await assertSucceeds(deleteDoc(ownProfile));
  await assertFails(setDoc(ownProfile, {
    email: "customer@example.com",
    createdAt: serverTimestamp(),
    admin: true,
  }));
});

test("owner, admin, and support can read dashboard records", async () => {
  for (const role of ["owner", "admin", "support"]) {
    const db = dbFor(role);
    await assertSucceeds(getDoc(doc(db, "users/customer-1")));
    await assertSucceeds(getDoc(doc(db, "orders/order-1")));
    await assertSucceeds(getDoc(doc(db, "subscriptions/subscription-1")));
    await assertSucceeds(getDoc(doc(db, "coupons/legacy-1")));
  }
});

test("customers can submit independent card reports but cannot read or alter report data", async () => {
  const customerDb = testEnv.authenticatedContext("customer-report-1").firestore();
  const reportRef = doc(customerDb, "cardReports/report-card-05-a");

  await assertSucceeds(setDoc(reportRef, validCardReport(reportRef.id, "customer-report-1")));
  const noCardReportRef = doc(customerDb, "cardReports/report-no-card-yet");
  await assertSucceeds(setDoc(noCardReportRef, validCardReport(
    noCardReportRef.id,
    "customer-report-1",
    { cardId: null, cardNumber: null, category: null, cardContent: null },
  )));
  await assertFails(setDoc(
    doc(customerDb, "cardReports/report-partial-card-context"),
    validCardReport("report-partial-card-context", "customer-report-1", { cardId: null }),
  ));
  await assertFails(getDoc(reportRef));
  await assertFails(updateDoc(reportRef, { status: "resolved" }));
  await assertFails(deleteDoc(reportRef));
  await assertFails(setDoc(
    doc(customerDb, "cardReports/report-forged-customer"),
    validCardReport("report-forged-customer", "someone-else"),
  ));
  await assertFails(setDoc(
    doc(dbFor("unauthenticated"), "cardReports/report-anonymous"),
    validCardReport("report-anonymous", "anonymous"),
  ));

  await assertSucceeds(getDoc(doc(dbFor("admin"), "cardReports/report-card-05-a")));
  await assertSucceeds(getDoc(doc(dbFor("admin"), "cardReports/report-no-card-yet")));
  await assertSucceeds(getDoc(doc(dbFor("support"), "cardReports/report-card-05-a")));
});

test("only owner/admin can change report status and each change has an immutable timestamped event", async () => {
  const reportId = "report-card-05-status";
  const customerDb = testEnv.authenticatedContext("customer-report-status").firestore();
  const customerReportRef = doc(customerDb, `cardReports/${reportId}`);
  await assertSucceeds(setDoc(
    customerReportRef,
    validCardReport(reportId, "customer-report-status"),
  ));

  const supportDb = dbFor("support");
  await assertFails(updateDoc(doc(supportDb, `cardReports/${reportId}`), {
    status: "resolved",
    statusUpdatedAt: serverTimestamp(),
    statusUpdatedBy: "user-support",
    lastStatusEventId: "event-support",
  }));

  const ownerDb = dbFor("owner");
  const reportRef = doc(ownerDb, `cardReports/${reportId}`);
  const eventRef = doc(ownerDb, `cardReports/${reportId}/statusHistory/event-review`);
  const batch = writeBatch(ownerDb);
  batch.update(reportRef, {
    status: "reviewing",
    statusUpdatedAt: serverTimestamp(),
    statusUpdatedBy: "user-owner",
    lastStatusEventId: eventRef.id,
  });
  batch.set(eventRef, {
    eventId: eventRef.id,
    reportId,
    previousStatus: "new",
    status: "reviewing",
    changedBy: "user-owner",
    changedAt: serverTimestamp(),
  });
  await assertSucceeds(batch.commit());
  await assertSucceeds(getDoc(eventRef));

  await assertFails(updateDoc(reportRef, {
    status: "resolved",
    statusUpdatedAt: serverTimestamp(),
    statusUpdatedBy: "user-owner",
    lastStatusEventId: "missing-status-event",
  }));
  await assertSucceeds(deleteDoc(eventRef));
});

test("only owner/admin can permanently delete a card report and its status history", async () => {
  const reportId = "report-card-12-delete";
  const customerDb = testEnv.authenticatedContext("customer-report-delete").firestore();
  await assertSucceeds(setDoc(
    doc(customerDb, `cardReports/${reportId}`),
    validCardReport(reportId, "customer-report-delete"),
  ));
  const adminDb = dbFor("admin");
  const reportRef = doc(adminDb, `cardReports/${reportId}`);
  const eventRef = doc(adminDb, `cardReports/${reportId}/statusHistory/event-delete-test`);
  const statusBatch = writeBatch(adminDb);
  statusBatch.update(reportRef, {
    status: "reviewing",
    statusUpdatedAt: serverTimestamp(),
    statusUpdatedBy: "user-admin",
    lastStatusEventId: eventRef.id,
  });
  statusBatch.set(eventRef, {
    eventId: eventRef.id,
    reportId,
    previousStatus: "new",
    status: "reviewing",
    changedBy: "user-admin",
    changedAt: serverTimestamp(),
  });
  await assertSucceeds(statusBatch.commit());

  const supportDb = dbFor("support");
  await assertFails(deleteDoc(doc(supportDb, `cardReports/${reportId}`)));
  await assertFails(deleteDoc(doc(supportDb, `cardReports/${reportId}/statusHistory/${eventRef.id}`)));
  const deleteBatch = writeBatch(adminDb);
  deleteBatch.delete(eventRef);
  deleteBatch.delete(reportRef);
  await assertSucceeds(deleteBatch.commit());
  const deletedReport = await assertSucceeds(getDoc(reportRef));
  assert.equal(deletedReport.exists(), false);
});

test("support cannot read drafts or private coupon definitions", async () => {
  const db = dbFor("support");

  await assertFails(getDoc(doc(db, "siteContentDrafts/home")));
  await assertFails(getDoc(doc(db, "couponDefinitions/private-1")));
  await assertFails(getDoc(doc(db, "verifiedPayments/private-1")));
  await assertFails(getDoc(doc(db, "financeEntries/private-1")));
});

test("only owner and admin can publish a valid plan", async () => {
  const ownerDb = dbFor("owner");
  const adminDb = dbFor("admin");
  const supportDb = dbFor("support");

  await assertFails(setDoc(
    doc(ownerDb, "publishedPlans/direct-write"),
    validPlan("user-owner"),
  ));
  await assertSucceeds(publishPair(
    ownerDb,
    "planDrafts",
    "publishedPlans",
    "owner-plan",
    validPlan("user-owner"),
    "user-owner",
  ));
  await assertSucceeds(publishPair(
    adminDb,
    "planDrafts",
    "publishedPlans",
    "admin-plan",
    validPlan("user-admin"),
    "user-admin",
  ));
  await assertFails(setDoc(
    doc(supportDb, "publishedPlans/support-plan"),
    validPlan("user-support"),
  ));
});

test("admin cannot create or update a published plan without updating its draft", async () => {
  const adminDb = dbFor("admin");

  await assertFails(setDoc(
    doc(adminDb, "publishedPlans/admin-direct-create"),
    validPlan("user-admin"),
  ));

  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), "publishedPlans/admin-direct-update"),
      validPlan("seed"),
    );
  });
  await assertFails(updateDoc(
    doc(adminDb, "publishedPlans/admin-direct-update"),
    {
      name: "Updated monthly",
      updatedAt: serverTimestamp(),
      updatedBy: "user-admin",
    },
  ));
});

test("support cannot publish a plan by batching draft and published writes", async () => {
  const supportDb = dbFor("support");
  const plan = validPlan("user-support");
  const batch = writeBatch(supportDb);

  batch.set(
    doc(supportDb, "planDrafts/support-batch"),
    validDraftData(plan, "user-support"),
  );
  batch.set(
    doc(supportDb, "publishedPlans/support-batch"),
    { ...plan, updatedAt: serverTimestamp(), updatedBy: "user-support" },
  );

  await assertFails(batch.commit());
});

test("only owner and admin can publish valid offers and policies", async () => {
  const ownerDb = dbFor("owner");
  const adminDb = dbFor("admin");
  const supportDb = dbFor("support");

  await assertFails(setDoc(
    doc(adminDb, "publishedOffers/direct-write"),
    validOffer("user-admin"),
  ));
  await assertFails(setDoc(
    doc(adminDb, "publishedPolicies/direct-write"),
    validPolicy("user-admin"),
  ));
  await publishPair(
    ownerDb,
    "offerDrafts",
    "publishedOffers",
    "owner-offer",
    validOffer("user-owner"),
    "user-owner",
  );
  const policy = validPolicy("user-admin");
  const policyBatch = writeBatch(adminDb);
  policyBatch.set(
    doc(adminDb, "policyDrafts/terms"),
    {
      ...validDraftData(policy, "user-admin"),
      changeReason: "Initial publication",
    },
  );
  policyBatch.set(
    doc(adminDb, "publishedPolicies/terms"),
    { ...policy, updatedAt: serverTimestamp(), updatedBy: "user-admin" },
  );
  await assertSucceeds(policyBatch.commit());
  await assertFails(setDoc(
    doc(supportDb, "publishedOffers/support-offer"),
    validOffer("user-support"),
  ));
});

test("offer and policy validation rejects invalid dates and oversized policy text", async () => {
  const adminDb = dbFor("admin");
  const invalidOffer = {
    ...validOffer("user-admin"),
    startsAt: Timestamp.fromDate(new Date("2027-01-01T00:00:00Z")),
    expiresAt: Timestamp.fromDate(new Date("2026-01-01T00:00:00Z")),
  };
  const oversizedPolicy = {
    ...validPolicy("user-admin"),
    body: "x".repeat(60001),
  };

  await assertFails(publishPair(
    adminDb,
    "offerDrafts",
    "publishedOffers",
    "invalid-date",
    invalidOffer,
    "user-admin",
  ));
  await assertFails(publishPair(
    adminDb,
    "policyDrafts",
    "publishedPolicies",
    "oversized",
    oversizedPolicy,
    "user-admin",
  ));
  await assertFails(publishPair(
    adminDb,
    "offerDrafts",
    "publishedOffers",
    "invalid-plan-id",
    {
      ...validOffer("user-admin"),
      eligiblePlanIds: ["monthly", 7],
    },
    "user-admin",
  ));
  await assertFails(publishPair(
    adminDb,
    "offerDrafts",
    "publishedOffers",
    "too-many-plans",
    {
      ...validOffer("user-admin"),
      eligiblePlanIds: Array.from({ length: 13 }, (_, index) => `plan-${index}`),
    },
    "user-admin",
  ));
});

test("offers accept an optional code and discount but reject invalid values", async () => {
  const adminDb = dbFor("admin");
  const legacyOffer = {
    label: "Legacy offer",
    description: "An offer saved before code and discount were captured.",
    startsAt: Timestamp.fromDate(new Date("2026-01-01T00:00:00Z")),
    expiresAt: Timestamp.fromDate(new Date("2027-01-01T00:00:00Z")),
    eligiblePlanIds: ["monthly"],
    enabled: true,
    displayOrder: 2,
    version: 1,
    publishedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    updatedBy: "user-admin",
  };

  await assertSucceeds(publishPair(
    adminDb,
    "offerDrafts",
    "publishedOffers",
    "legacy-offer",
    legacyOffer,
    "user-admin",
  ));
  await assertSucceeds(publishPair(
    adminDb,
    "offerDrafts",
    "publishedOffers",
    "lowercase-code",
    { ...validOffer("user-admin"), code: "welcome20" },
    "user-admin",
  ));
  await assertFails(publishPair(
    adminDb,
    "offerDrafts",
    "publishedOffers",
    "blank-code",
    { ...validOffer("user-admin"), code: "   " },
    "user-admin",
  ));
  await assertFails(publishPair(
    adminDb,
    "offerDrafts",
    "publishedOffers",
    "oversized-code",
    { ...validOffer("user-admin"), code: "x".repeat(51) },
    "user-admin",
  ));
  await assertFails(publishPair(
    adminDb,
    "offerDrafts",
    "publishedOffers",
    "discount-above-limit",
    { ...validOffer("user-admin"), discountValue: 101 },
    "user-admin",
  ));
});

test("offers can be deleted by owner and admin only", async () => {
  const adminDb = dbFor("admin");
  const supportDb = dbFor("support");

  await publishPair(
    adminDb,
    "offerDrafts",
    "publishedOffers",
    "removable-offer",
    validOffer("user-admin"),
    "user-admin",
  );
  await assertFails(deleteDoc(doc(supportDb, "publishedOffers/removable-offer")));
  const batch = writeBatch(adminDb);
  batch.delete(doc(adminDb, "offerDrafts/removable-offer"));
  batch.delete(doc(adminDb, "publishedOffers/removable-offer"));
  await assertSucceeds(batch.commit());
});

test("policy history deletes only old versions and support cannot manage versions", async () => {
  const adminDb = dbFor("admin");
  const supportDb = dbFor("support");
  const policy = validPolicy("user-admin");
  const version = {
    ...policy,
    changeReason: "Make the requirement easier to understand.",
  };
  const batch = writeBatch(adminDb);
  batch.set(doc(adminDb, "policyDrafts/privacy"), {
    ...validDraftData(policy, "user-admin"),
    changeReason: version.changeReason,
  });
  batch.set(doc(adminDb, "publishedPolicies/privacy"), {
    ...policy,
    updatedAt: serverTimestamp(),
    updatedBy: "user-admin",
  });
  batch.set(doc(adminDb, "policyVersions/privacy/versions/1"), version);
  await assertSucceeds(batch.commit());

  await assertSucceeds(getDoc(doc(supportDb, "publishedPolicies/privacy")));
  const publicPolicy = await getDoc(doc(supportDb, "publishedPolicies/privacy"));
  const historyVersion = await getDoc(doc(supportDb, "policyVersions/privacy/versions/1"));
  assert.equal(publicPolicy.data().changeSummary, undefined);
  assert.equal(historyVersion.data().changeSummary, undefined);
  assert.equal(historyVersion.data().changeReason, version.changeReason);
  await assertFails(getDoc(doc(supportDb, "policyDrafts/privacy")));
  await assertFails(setDoc(
    doc(supportDb, "policyVersions/privacy/versions/2"),
    validPolicy("user-support"),
  ));
  await assertFails(setDoc(
    doc(adminDb, "policyVersions/privacy/versions/1"),
    policy,
  ));
  await assertFails(deleteDoc(doc(adminDb, "policyVersions/privacy/versions/1")));
  const newerPolicy = {
    ...policy,
    title: "Updated JUDO Terms",
    version: 2,
    publishedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    updatedBy: "user-admin",
  };
  const newerVersion = {
    ...newerPolicy,
    changeReason: "Clarify the latest requirement.",
  };
  const publishNewer = writeBatch(adminDb);
  publishNewer.set(doc(adminDb, "policyDrafts/privacy"), {
    ...validDraftData(newerPolicy, "user-admin"),
    changeReason: newerVersion.changeReason,
  });
  publishNewer.set(doc(adminDb, "publishedPolicies/privacy"), newerPolicy);
  publishNewer.set(doc(adminDb, "policyVersions/privacy/versions/2"), newerVersion);
  await assertSucceeds(publishNewer.commit());
  await assertFails(deleteDoc(doc(supportDb, "policyVersions/privacy/versions/1")));
  await assertFails(deleteDoc(doc(adminDb, "policyVersions/privacy/versions/2")));
  await assertSucceeds(deleteDoc(doc(adminDb, "policyVersions/privacy/versions/1")));
  await assertFails(setDoc(
    doc(adminDb, "policyDrafts/invalid-change-summary"),
    {
      ...validDraftData(policy, "user-admin"),
      changeSummary: "x".repeat(301),
      changeReason: "A valid reason",
    },
  ));
  await assertFails(setDoc(
    doc(adminDb, "policyDrafts/missing-change-reason"),
    validDraftData(policy, "user-admin"),
  ));
  await assertFails(setDoc(
    doc(adminDb, "policyVersions/privacy/versions/missing-change-reason"),
    policy,
  ));
});

test("social links publish atomically, validate HTTPS and icon allowlists, and remain manager-controlled", async () => {
  const adminDb = dbFor("admin");
  const ownerDb = dbFor("owner");
  const supportDb = dbFor("support");
  const visitorDb = dbFor("unauthenticated");
  const link = validSocialLink("user-admin");

  await assertFails(setDoc(doc(adminDb, "publishedSocialLinks/direct"), link));
  await publishSocialLink(adminDb, "example", link, "user-admin");
  await publishSocialLink(
    ownerDb,
    "owner-example",
    validSocialLink("user-owner"),
    "user-owner",
  );
  await assertSucceeds(getDoc(doc(ownerDb, "socialLinkDrafts/owner-example")));
  await assertSucceeds(getDoc(doc(visitorDb, "publishedSocialLinks/example")));
  await assertSucceeds(getDoc(doc(supportDb, "publishedSocialLinks/example")));
  await assertFails(getDoc(doc(visitorDb, "socialLinkDrafts/example")));
  await assertFails(getDoc(doc(supportDb, "socialLinkDrafts/example")));
  await assertFails(deleteDoc(doc(supportDb, "publishedSocialLinks/example")));
  await assertFails(deleteDoc(doc(visitorDb, "publishedSocialLinks/example")));
  await assertFails(setDoc(
    doc(supportDb, "socialLinkDrafts/support"),
    validDraftData(validSocialLink("user-support"), "user-support"),
  ));
  await assertFails(setDoc(
    doc(supportDb, "publishedSocialLinks/support"),
    validSocialLink("user-support"),
  ));

  await assertFails(publishSocialLink(
    adminDb,
    "unsafe-url",
    { ...validSocialLink("user-admin"), url: "javascript:alert(1)" },
    "user-admin",
  ));
  await assertFails(publishSocialLink(
    adminDb,
    "oversized-platform",
    { ...validSocialLink("user-admin"), platformName: "x".repeat(81) },
    "user-admin",
  ));
  await assertFails(publishSocialLink(
    adminDb,
    "invalid-icon",
    { ...validSocialLink("user-admin"), iconKey: "<svg>" },
    "user-admin",
  ));
  await assertFails(publishSocialLink(
    adminDb,
    "second-instagram",
    { ...validSocialLink("user-admin"), platformName: "Instagram", iconKey: "instagram" },
    "user-admin",
  ));
  await publishSocialLink(
    adminDb,
    "youtube-link",
    { ...validSocialLink("user-admin"), iconKey: "youtube" },
    "user-admin",
  );

  const legacyInstagram = {
    ...validSocialLink("user-admin"),
    platformName: "Instagram",
    url: "https://www.instagram.com/judo.ind/",
  };
  await publishSocialLink(adminDb, "legacy-instagram", legacyInstagram, "user-admin");
  await publishSocialLink(
    adminDb,
    "legacy-instagram",
    { ...legacyInstagram, iconKey: "instagram", version: 2 },
    "user-admin",
  );
  const preservedInstagram = await assertSucceeds(getDoc(doc(adminDb, "publishedSocialLinks/legacy-instagram")));
  assert.equal(preservedInstagram.data().iconKey, "instagram");

  const mismatchCases = [
    { field: "platformName", draft: { platformName: "Different platform" } },
    { field: "url", draft: { url: "https://different.example/judo" } },
    { field: "enabled", draft: { enabled: false } },
    { field: "iconKey", draft: { iconKey: "youtube" }, published: { iconKey: "facebook" } },
    { field: "iconKey presence", draft: { iconKey: "youtube" } },
    { field: "version", draft: { version: 2 } },
    {
      field: "updatedAt",
      draft: { updatedAt: Timestamp.fromDate(new Date("2026-01-01T00:00:00Z")) },
    },
    { field: "updatedBy", draft: { updatedBy: "user-other" } },
  ];
  for (const mismatch of mismatchCases) {
    const draftData = {
      ...validDraftData(link, "user-admin"),
      ...mismatch.draft,
    };
    const publishedData = {
      ...link,
      ...mismatch.published,
      updatedAt: serverTimestamp(),
      updatedBy: "user-admin",
    };
    await assertSocialLinkPublishMismatch(
      adminDb,
      `mismatch-${mismatch.field.replaceAll(" ", "-")}`,
      draftData,
      publishedData,
    );
  }

  const deleteBatch = writeBatch(adminDb);
  deleteBatch.delete(doc(adminDb, "socialLinkDrafts/example"));
  deleteBatch.delete(doc(adminDb, "publishedSocialLinks/example"));
  await assertSucceeds(deleteBatch.commit());
  const ownerDeleteBatch = writeBatch(ownerDb);
  ownerDeleteBatch.delete(doc(ownerDb, "socialLinkDrafts/owner-example"));
  ownerDeleteBatch.delete(doc(ownerDb, "publishedSocialLinks/owner-example"));
  await assertSucceeds(ownerDeleteBatch.commit());
  const legacyDeleteBatch = writeBatch(adminDb);
  legacyDeleteBatch.delete(doc(adminDb, "socialLinkDrafts/legacy-instagram"));
  legacyDeleteBatch.delete(doc(adminDb, "publishedSocialLinks/legacy-instagram"));
  await assertSucceeds(legacyDeleteBatch.commit());
  await publishSocialLink(
    adminDb,
    "instagram",
    { ...legacyInstagram, iconKey: "instagram", version: 1 },
    "user-admin",
  );
  const deletedSnapshot = await assertSucceeds(getDoc(doc(visitorDb, "publishedSocialLinks/example")));
  assert.equal(deletedSnapshot.exists(), false);
});

test("public settings require a matching draft in the same atomic batch", async () => {
  const adminDb = dbFor("admin");
  const settings = validPublicSettings("user-admin");

  await assertFails(setDoc(doc(adminDb, "publicSettings/direct-write"), settings));
  await publishPublicSettings(adminDb, "site", settings, "user-admin");
  await assertFails(publishPublicSettings(
    adminDb,
    "invalid-ticker",
    { ...validPublicSettings("user-admin"), tickerAnimationEnabled: "yes" },
    "user-admin",
  ));
  await publishPublicSettings(
    adminDb,
    "editable-ticker",
    { ...validPublicSettings("user-admin"), tickerText: "JUDO ALL NIGHT" },
    "user-admin",
  );
  await assertFails(publishPublicSettings(
    adminDb,
    "oversized-ticker",
    { ...validPublicSettings("user-admin"), tickerText: "x".repeat(81) },
    "user-admin",
  ));
  const editableTickerSnapshot = await assertSucceeds(
    getDoc(doc(dbFor("visitor"), "publicSettings/editable-ticker")),
  );
  assert.equal(editableTickerSnapshot.data().tickerText, "JUDO ALL NIGHT");
  const publicSettingsSnapshot = await assertSucceeds(getDoc(doc(dbFor("visitor"), "publicSettings/site")));
  assert.equal(publicSettingsSnapshot.data().tickerAnimationEnabled, true);
  const legacySettings = validPublicSettings("user-admin");
  delete legacySettings.tickerAnimationEnabled;
  await publishPublicSettings(adminDb, "legacy-site", legacySettings, "user-admin");

  const mismatch = writeBatch(adminDb);
  mismatch.set(
    doc(adminDb, "publicSettingsDrafts/mismatch"),
    { ...validPublicSettings("user-admin"), updatedAt: serverTimestamp() },
  );
  mismatch.set(
    doc(adminDb, "publicSettings/mismatch"),
    {
      ...validPublicSettings("user-admin"),
      bannerText: "Different published value",
    },
  );
  await assertFails(mismatch.commit());

  const tickerMismatch = writeBatch(adminDb);
  tickerMismatch.set(
    doc(adminDb, "publicSettingsDrafts/ticker-mismatch"),
    { ...validPublicSettings("user-admin"), tickerText: "Draft text", updatedAt: serverTimestamp() },
  );
  tickerMismatch.set(
    doc(adminDb, "publicSettings/ticker-mismatch"),
    { ...validPublicSettings("user-admin"), tickerText: "Published text" },
  );
  await assertFails(tickerMismatch.commit());
});

test("published site content requires a matching draft and rejects unsafe CTA schemes", async () => {
  const adminDb = dbFor("admin");
  const safeContent = {
    heroTitle: "JUDO",
    heroCtaHref: "#online-game",
  };
  const safePublication = validSitePublication("user-admin", safeContent);

  await assertFails(setDoc(
    doc(adminDb, "publishedSiteContent/direct-write"),
    safePublication,
  ));
  await publishPair(
    adminDb,
    "siteContentDrafts",
    "publishedSiteContent",
    "safe-home",
    safePublication,
    "user-admin",
  );
  await publishPair(
    adminDb,
    "siteContentDrafts",
    "publishedSiteContent",
    "safe-external-home",
    validSitePublication("user-admin", {
      heroTitle: "JUDO",
      heroCtaHref: "https://example.com/play",
    }),
    "user-admin",
  );

  for (const [id, href] of [
    ["unsafe-javascript", "javascript:alert(1)"],
    ["unsafe-data", "data:text/html,unsafe"],
  ]) {
    await assertFails(publishPair(
      adminDb,
      "siteContentDrafts",
      "publishedSiteContent",
      id,
      validSitePublication("user-admin", { heroTitle: "JUDO", heroCtaHref: href }),
      "user-admin",
    ));
  }
});

test("How to Play uses one validated published document and manager-only drafts", async () => {
  const adminDb = dbFor("admin");
  const visitorDb = dbFor("unauthenticated");
  const supportDb = dbFor("support");
  const publication = validSitePublication("user-admin", validHowToPlayContent);

  await assertSucceeds(publishPair(
    adminDb,
    "siteContentDrafts",
    "publishedSiteContent",
    "how-to-play",
    publication,
    "user-admin",
  ));
  await assertSucceeds(getDoc(doc(visitorDb, "publishedSiteContent/how-to-play")));
  await assertFails(getDoc(doc(supportDb, "siteContentDrafts/how-to-play")));

  const invalidContent = {
    ...validHowToPlayContent,
    steps: [{ id: "bad step", title: "Missing safe ID", description: "Invalid step." }],
  };
  await assertFails(publishPair(
    adminDb,
    "siteContentDrafts",
    "publishedSiteContent",
    "how-to-play",
    validSitePublication("user-admin", invalidContent),
    "user-admin",
  ));
  await assertFails(publishPair(
    supportDb,
    "siteContentDrafts",
    "publishedSiteContent",
    "how-to-play",
    validSitePublication("user-support", validHowToPlayContent),
    "user-support",
  ));
});

test("Penalty Cards require three challenges and owner/admin publication", async () => {
  const adminDb = dbFor("admin");
  const visitorDb = dbFor("unauthenticated");
  const supportDb = dbFor("support");
  const publication = validPenaltyCard("user-admin");

  await assertFails(setDoc(doc(adminDb, "publishedPenaltyCards/penalty-card-1"), publication));
  await assertSucceeds(publishPair(
    adminDb,
    "penaltyCardDrafts",
    "publishedPenaltyCards",
    "penalty-card-1",
    publication,
    "user-admin",
  ));
  await assertSucceeds(getDoc(doc(visitorDb, "publishedPenaltyCards/penalty-card-1")));
  await assertFails(getDoc(doc(supportDb, "penaltyCardDrafts/penalty-card-1")));
  const legacyCard = validPenaltyCard("user-admin");
  delete legacyCard.challengeFontScale;
  await assertSucceeds(publishPair(
    adminDb,
    "penaltyCardDrafts",
    "publishedPenaltyCards",
    "penalty-card-legacy",
    legacyCard,
    "user-admin",
  ));
  await assertFails(publishPair(
    supportDb,
    "penaltyCardDrafts",
    "publishedPenaltyCards",
    "penalty-card-2",
    validPenaltyCard("user-support"),
    "user-support",
  ));
  await assertFails(publishPair(
    adminDb,
    "penaltyCardDrafts",
    "publishedPenaltyCards",
    "penalty-card-invalid",
    validPenaltyCard("user-admin", { challenges: ["Only two", "Not three"] }),
    "user-admin",
  ));
  await assertFails(publishPair(
    adminDb,
    "penaltyCardDrafts",
    "publishedPenaltyCards",
    "penalty-card-invalid-font-scale",
    validPenaltyCard("user-admin", { challengeFontScale: 170 }),
    "user-admin",
  ));
});

test("published content cannot differ from its draft in the same batch", async () => {
  const adminDb = dbFor("admin");
  const batch = writeBatch(adminDb);
  const publishedPlan = validPlan("user-admin");
  const draftPlan = validDraftData(publishedPlan, "user-admin");

  batch.set(doc(adminDb, "planDrafts/mismatch"), draftPlan);
  batch.set(doc(adminDb, "publishedPlans/mismatch"), {
    ...publishedPlan,
    name: "Different public name",
  });
  await assertFails(batch.commit());
});

test("coupon definitions are private to owner and admin and validate discounts", async () => {
  const ownerDb = dbFor("owner");
  const adminDb = dbFor("admin");
  const supportDb = dbFor("support");
  const invalidPercentage = {
    ...validCoupon("user-admin"),
    discountValue: 101,
  };
  const invalidPlanId = {
    ...validCoupon("user-admin"),
    eligiblePlanIds: ["monthly", { id: "quarterly" }],
  };
  const tooManyPlanIds = {
    ...validCoupon("user-admin"),
    eligiblePlanIds: Array.from({ length: 13 }, (_, index) => `plan-${index}`),
  };
  const fixedAtLimit = {
    ...validCoupon("user-admin"),
    discountType: "fixed",
    discountValue: 100000,
  };
  const fixedAboveLimit = {
    ...validCoupon("user-admin"),
    discountType: "fixed",
    discountValue: 100001,
  };
  const blankName = {
    ...validCoupon("user-admin"),
    name: "   ",
  };

  await assertSucceeds(setDoc(
    doc(adminDb, "couponDefinitions/welcome"),
    validCoupon("user-admin"),
  ));
  await assertFails(setDoc(
    doc(adminDb, "couponDefinitions/invalid"),
    invalidPercentage,
  ));
  await assertFails(setDoc(
    doc(adminDb, "couponDefinitions/blank-name"),
    blankName,
  ));
  await assertFails(setDoc(
    doc(adminDb, "couponDefinitions/invalid-plan-id"),
    invalidPlanId,
  ));
  await assertFails(setDoc(
    doc(adminDb, "couponDefinitions/too-many-plan-ids"),
    tooManyPlanIds,
  ));
  await assertSucceeds(setDoc(
    doc(adminDb, "couponDefinitions/fixed-at-limit"),
    fixedAtLimit,
  ));
  await assertFails(setDoc(
    doc(adminDb, "couponDefinitions/fixed-above-limit"),
    fixedAboveLimit,
  ));
  await assertFails(getDoc(doc(supportDb, "couponDefinitions/private-1")));
  await assertSucceeds(getDoc(doc(ownerDb, "couponDefinitions/welcome")));
});

test("coupon definitions can be deleted by owner and admin only", async () => {
  const adminDb = dbFor("admin");
  const supportDb = dbFor("support");

  await assertSucceeds(setDoc(
    doc(adminDb, "couponDefinitions/removable"),
    validCoupon("user-admin"),
  ));
  await assertFails(deleteDoc(doc(supportDb, "couponDefinitions/removable")));
  await assertSucceeds(deleteDoc(doc(adminDb, "couponDefinitions/removable")));
});

test("referral codes and reservations are private and owner/admin managed", async () => {
  const ownerDb = dbFor("owner");
  const adminDb = dbFor("admin");
  const supportDb = dbFor("support");
  const visitorDb = dbFor("unauthenticated");

  await assertSucceeds(createReferralCodePair(
    adminDb,
    "referral-admin-1",
    validReferralCode("user-admin"),
    "user-admin",
  ));
  await assertSucceeds(getDoc(doc(ownerDb, "referralCodes/referral-admin-1")));
  await assertSucceeds(getDoc(doc(adminDb, "referralCodeReservations/SHANSCAFE")));
  await assertFails(getDoc(doc(supportDb, "referralCodes/referral-admin-1")));
  await assertFails(getDoc(doc(supportDb, "referralCodeReservations/SHANSCAFE")));
  await assertFails(getDoc(doc(visitorDb, "referralCodes/referral-admin-1")));
  await assertFails(getDoc(doc(visitorDb, "referralCodeReservations/SHANSCAFE")));
  await assertFails(deleteDoc(doc(supportDb, "referralCodes/referral-admin-1")));
  await assertFails(deleteDoc(doc(visitorDb, "referralCodes/referral-admin-1")));
  await assertFails(createReferralCodePair(
    supportDb,
    "referral-support",
    validReferralCode("user-support", { code: "SUPPORT1" }),
    "user-support",
  ));
  await assertFails(deleteDoc(doc(ownerDb, "referralCodes/referral-admin-1")));
  await assertFails(deleteDoc(doc(ownerDb, "referralCodeReservations/SHANSCAFE")));
});

test("referral code reservations are atomic, unique, and permanent", async () => {
  const adminDb = dbFor("admin");
  const originalCode = "ATOMICORIGINAL";
  await assertSucceeds(createReferralCodePair(
    adminDb,
    "referral-original",
    validReferralCode("user-admin", { code: originalCode }),
    "user-admin",
  ));

  const missingReservation = validReferralCode("user-admin", { code: "UNRESERVED" });
  await assertFails(setDoc(doc(adminDb, "referralCodes/referral-no-reservation"), missingReservation));
  await assertFails(setDoc(doc(adminDb, "referralCodeReservations/ORPHAN"), {
    referralId: "referral-no-reservation",
    code: "ORPHAN",
    createdAt: serverTimestamp(),
    createdBy: "user-admin",
  }));
  await assertFails(createReferralCodePair(
    adminDb,
    "referral-duplicate",
    validReferralCode("user-admin", { code: originalCode }),
    "user-admin",
  ));

  await assertFails(updateDoc(doc(adminDb, "referralCodes/referral-original"), {
    code: "CHANGED",
    updatedAt: serverTimestamp(),
    updatedBy: "user-admin",
  }));

  const changedCodeBatch = writeBatch(adminDb);
  changedCodeBatch.set(doc(adminDb, "referralCodeReservations/CHANGED"), {
    referralId: "referral-original",
    code: "CHANGED",
    createdAt: serverTimestamp(),
    createdBy: "user-admin",
  });
  changedCodeBatch.update(doc(adminDb, "referralCodes/referral-original"), {
    code: "CHANGED",
    updatedAt: serverTimestamp(),
    updatedBy: "user-admin",
  });
  await assertSucceeds(changedCodeBatch.commit());

  await assertSucceeds(getDoc(doc(adminDb, `referralCodeReservations/${originalCode}`)));
  await assertSucceeds(getDoc(doc(adminDb, "referralCodeReservations/CHANGED")));
  await assertFails(updateDoc(doc(adminDb, `referralCodeReservations/${originalCode}`), {
    referralId: "referral-duplicate",
  }));
  await assertFails(deleteDoc(doc(adminDb, `referralCodeReservations/${originalCode}`)));
  await assertFails(createReferralCodePair(
    adminDb,
    "referral-reuse-old",
    validReferralCode("user-admin", { code: originalCode }),
    "user-admin",
  ));
});

test("referral code fields validate and archived records cannot be deleted or restored", async () => {
  const ownerDb = dbFor("owner");
  const invalidLowercase = validReferralCode("user-owner", { code: "shanscafe" });
  const unknownField = validReferralCode("user-owner", { customerCount: 0 });
  const invalidExpiry = validReferralCode("user-owner", {
    validityType: "custom",
    expiresAt: "not-a-timestamp",
  });

  await assertFails(createReferralCodePair(
    ownerDb,
    "referral-lowercase",
    invalidLowercase,
    "user-owner",
  ));
  await assertFails(createReferralCodePair(
    ownerDb,
    "referral-unknown-field",
    unknownField,
    "user-owner",
  ));
  await assertFails(createReferralCodePair(
    ownerDb,
    "referral-invalid-expiry",
    invalidExpiry,
    "user-owner",
  ));

  await assertSucceeds(createReferralCodePair(
    ownerDb,
    "referral-long-punctuated-code",
    validReferralCode("user-owner", {
      code: "SHANS CAFE SPECIAL OFFER 2026! #1",
    }),
    "user-owner",
  ));

  const customExpiry = validReferralCode("user-owner", {
    code: "CUSTOM1",
    validityType: "custom",
    expiresAt: Timestamp.fromDate(new Date("2027-01-01T00:00:00Z")),
  });
  await assertSucceeds(createReferralCodePair(
    ownerDb,
    "referral-custom-expiry",
    customExpiry,
    "user-owner",
  ));

  const referralRef = doc(ownerDb, "referralCodes/referral-custom-expiry");
  await assertSucceeds(updateDoc(referralRef, {
    archivedAt: serverTimestamp(),
    archivedBy: "user-owner",
    updatedAt: serverTimestamp(),
    updatedBy: "user-owner",
  }));
  await assertFails(updateDoc(referralRef, {
    enabled: false,
    updatedAt: serverTimestamp(),
    updatedBy: "user-owner",
  }));
  await assertFails(setDoc(
    referralRef,
    validReferralCode("user-owner", {
      code: "CUSTOM1",
      validityType: "custom",
      expiresAt: Timestamp.fromDate(new Date("2027-01-01T00:00:00Z")),
    }),
  ));
  await assertFails(deleteDoc(referralRef));
  await assertFails(createReferralCodePair(
    ownerDb,
    "referral-reuse-custom",
    validReferralCode("user-owner", { code: "CUSTOM1" }),
    "user-owner",
  ));
});

test("referral referrer type and 2/3-month validity are validated without weakening security", async () => {
  const adminDb = dbFor("admin");

  for (const referrerType of ["cafe", "sponsor", "individual"]) {
    const code = `TYPE-${referrerType.toUpperCase()}`;
    await assertSucceeds(createReferralCodePair(
      adminDb,
      `referral-type-${referrerType}`,
      validReferralCode("user-admin", {
        code,
        referrerType,
        validityType: "2months",
        expiresAt: Timestamp.fromDate(new Date("2027-01-01T00:00:00Z")),
      }),
      "user-admin",
    ));
  }

  const threeMonths = validReferralCode("user-admin", {
    code: "THREEMONTHS",
    referrerType: "individual",
    validityType: "3months",
    expiresAt: Timestamp.fromDate(new Date("2027-01-01T00:00:00Z")),
  });
  await assertSucceeds(createReferralCodePair(
    adminDb,
    "referral-three-months",
    threeMonths,
    "user-admin",
  ));

  await assertFails(createReferralCodePair(
    adminDb,
    "referral-invalid-type",
    validReferralCode("user-admin", {
      code: "BADTYPE",
      referrerType: "customer",
      validityType: "2months",
      expiresAt: Timestamp.fromDate(new Date("2027-01-01T00:00:00Z")),
    }),
    "user-admin",
  ));
  await assertFails(createReferralCodePair(
    adminDb,
    "referral-missing-expiry",
    validReferralCode("user-admin", {
      code: "MISSINGEXP",
      referrerType: "cafe",
      validityType: "3months",
    }),
    "user-admin",
  ));
  await assertFails(createReferralCodePair(
    adminDb,
    "referral-unknown-validity",
    validReferralCode("user-admin", {
      code: "UNKNOWNVALID",
      referrerType: "cafe",
      validityType: "6months",
      expiresAt: Timestamp.fromDate(new Date("2027-01-01T00:00:00Z")),
    }),
    "user-admin",
  ));

  await assertSucceeds(createReferralCodePair(
    adminDb,
    "referral-legacy-lifetime",
    validReferralCode("user-admin", { code: "LEGACYLIFE" }),
    "user-admin",
  ));
});

test("content writes reject unknown fields and oversized values", async () => {
  const adminDb = dbFor("admin");
  const extraFieldContent = {
    ...validSitePublication("user-admin", { heroTitle: "JUDO" }),
    unexpected: "not allowed",
  };

  await assertFails(publishPair(
    adminDb,
    "siteContentDrafts",
    "publishedSiteContent",
    "extra",
    extraFieldContent,
    "user-admin",
  ));
  await assertFails(publishPair(
    adminDb,
    "siteContentDrafts",
    "publishedSiteContent",
    "oversized",
    validSitePublication("user-admin", { heroTitle: "x".repeat(161) }),
    "user-admin",
  ));
});

test("legacy admin claims without a role retain the existing admin permissions", async () => {
  const db = dbFor(null);

  await assertSucceeds(getDoc(doc(db, "orders/order-1")));
  await assertSucceeds(publishPair(
    db,
    "planDrafts",
    "publishedPlans",
    "legacy-admin-plan",
    validPlan("user-legacy"),
    "user-legacy",
  ));
});

test("unknown roles cannot read admin data", async () => {
  const db = testEnv.authenticatedContext("unknown-role", {
    admin: true,
    role: "unknown",
  }).firestore();

  await assertFails(getDoc(doc(db, "orders/order-1")));
});

test("only owner and admin can create, edit, read, and delete valid marketing campaign drafts", async () => {
  const adminDb = dbFor("admin");
  const ownerDb = dbFor("owner");
  const supportDb = dbFor("support");
  const customerDb = testEnv.authenticatedContext("marketing-customer").firestore();
  const campaignPath = "marketingCampaignDrafts/winter-campaign";
  const adminCampaign = doc(adminDb, campaignPath);

  await assertSucceeds(setDoc(adminCampaign, validMarketingCampaignDraft("user-admin")));
  await assertSucceeds(getDoc(adminCampaign));
  const savedCampaign = (await getDoc(adminCampaign)).data();
  await assertSucceeds(setDoc(doc(ownerDb, campaignPath), validMarketingCampaignDraft("user-owner", {
    name: "Updated winter campaign",
    createdAt: savedCampaign.createdAt,
    createdBy: savedCampaign.createdBy,
  })));
  await assertFails(setDoc(doc(adminDb, campaignPath), validMarketingCampaignDraft("user-admin", {
    status: "scheduled",
    createdAt: savedCampaign.createdAt,
  })));
  await assertFails(setDoc(doc(adminDb, "marketingCampaignDrafts/invalid-plan"), validMarketingCampaignDraft("user-admin", {
    audience: "selected-plan",
    selectedPlanId: "",
  })));
  await assertFails(getDoc(doc(supportDb, campaignPath)));
  await assertFails(setDoc(doc(supportDb, "marketingCampaignDrafts/support-campaign"), validMarketingCampaignDraft("user-support")));
  await assertFails(getDoc(doc(customerDb, campaignPath)));
  await assertFails(setDoc(doc(customerDb, "marketingCampaignDrafts/customer-campaign"), validMarketingCampaignDraft("marketing-customer")));
  await assertSucceeds(deleteDoc(doc(ownerDb, campaignPath)));
});

test("marketing email templates and campaign drafts are private admin-only drafts", async () => {
  const adminDb = dbFor("admin");
  const ownerDb = dbFor("owner");
  const supportDb = dbFor("support");
  const customerDb = testEnv.authenticatedContext("marketing-email-customer").firestore();
  const templatePath = "marketingEmailTemplates/spring-template";
  const campaignPath = "marketingEmailCampaignDrafts/spring-campaign";
  const template = doc(adminDb, templatePath);

  await assertSucceeds(setDoc(template, validMarketingEmailTemplate("user-admin")));
  const savedTemplate = (await getDoc(template)).data();
  await assertSucceeds(setDoc(doc(ownerDb, templatePath), validMarketingEmailTemplate("user-owner", {
    subject: "Updated JUDO update",
    createdAt: savedTemplate.createdAt,
    createdBy: savedTemplate.createdBy,
  })));
  await assertFails(setDoc(doc(adminDb, "marketingEmailTemplates/invalid-template"), validMarketingEmailTemplate("user-admin", {
    templateType: "payment-confirmation",
  })));
  await assertFails(setDoc(doc(adminDb, "marketingEmailTemplates/with-extra-data"), validMarketingEmailTemplate("user-admin", {
    providerCredentials: "not-allowed",
  })));

  const campaign = doc(adminDb, campaignPath);
  await assertSucceeds(setDoc(campaign, validMarketingEmailCampaignDraft("user-admin")));
  const savedCampaign = (await getDoc(campaign)).data();
  await assertSucceeds(setDoc(doc(ownerDb, campaignPath), validMarketingEmailCampaignDraft("user-owner", {
    name: "Updated spring email",
    createdAt: savedCampaign.createdAt,
    createdBy: savedCampaign.createdBy,
  })));
  await assertFails(setDoc(doc(adminDb, "marketingEmailCampaignDrafts/invalid-status"), validMarketingEmailCampaignDraft("user-admin", {
    status: "scheduled",
  })));
  await assertFails(setDoc(doc(adminDb, "marketingEmailCampaignDrafts/invalid-plan"), validMarketingEmailCampaignDraft("user-admin", {
    audience: "selected-plan",
    selectedPlanId: "",
  })));
  for (const db of [supportDb, customerDb]) {
    await assertFails(getDoc(doc(db, templatePath)));
    await assertFails(setDoc(doc(db, "marketingEmailTemplates/unauthorized"), validMarketingEmailTemplate(db === supportDb ? "user-support" : "marketing-email-customer")));
    await assertFails(getDoc(doc(db, campaignPath)));
    await assertFails(setDoc(doc(db, "marketingEmailCampaignDrafts/unauthorized"), validMarketingEmailCampaignDraft(db === supportDb ? "user-support" : "marketing-email-customer")));
  }
  await assertSucceeds(deleteDoc(doc(ownerDb, templatePath)));
  await assertSucceeds(deleteDoc(doc(ownerDb, campaignPath)));
});

test("social content and tracking records are private owner/admin planning data", async () => {
  const adminDb = dbFor("admin");
  const ownerDb = dbFor("owner");
  const supportDb = dbFor("support");
  const customerDb = testEnv.authenticatedContext("marketing-social-customer").firestore();
  const postPath = "marketingSocialPosts/launch-teaser";
  const campaignPath = "marketingSocialCampaigns/spring-launch";
  const post = doc(adminDb, postPath);

  await assertSucceeds(setDoc(post, validMarketingSocialPost("user-admin")));
  const savedPost = (await getDoc(post)).data();
  await assertSucceeds(setDoc(doc(ownerDb, postPath), validMarketingSocialPost("user-owner", {
    status: "published",
    createdAt: savedPost.createdAt,
    createdBy: savedPost.createdBy,
  })));
  await assertFails(setDoc(doc(adminDb, "marketingSocialPosts/invalid-status"), validMarketingSocialPost("user-admin", {
    status: "scheduled",
  })));
  await assertFails(setDoc(doc(adminDb, "marketingSocialPosts/invalid-asset"), validMarketingSocialPost("user-admin", {
    assetUrl: "http://example.com/asset.png",
  })));
  await assertFails(setDoc(doc(adminDb, "marketingSocialPosts/invalid-platform"), validMarketingSocialPost("user-admin", {
    platform: "other",
    otherPlatform: "",
  })));

  const campaign = doc(adminDb, campaignPath);
  await assertSucceeds(setDoc(campaign, validMarketingSocialCampaign("user-admin")));
  const savedCampaign = (await getDoc(campaign)).data();
  await assertSucceeds(setDoc(doc(ownerDb, campaignPath), validMarketingSocialCampaign("user-owner", {
    endDate: "",
    createdAt: savedCampaign.createdAt,
    createdBy: savedCampaign.createdBy,
  })));
  await assertFails(setDoc(doc(adminDb, "marketingSocialCampaigns/invalid-dates"), validMarketingSocialCampaign("user-admin", {
    endDate: "2026-03-31",
  })));
  for (const db of [supportDb, customerDb]) {
    await assertFails(getDoc(doc(db, postPath)));
    await assertFails(setDoc(doc(db, "marketingSocialPosts/unauthorized"), validMarketingSocialPost(db === supportDb ? "user-support" : "marketing-social-customer")));
    await assertFails(getDoc(doc(db, campaignPath)));
    await assertFails(setDoc(doc(db, "marketingSocialCampaigns/unauthorized"), validMarketingSocialCampaign(db === supportDb ? "user-support" : "marketing-social-customer")));
  }
  await assertSucceeds(deleteDoc(doc(ownerDb, postPath)));
  await assertSucceeds(deleteDoc(doc(ownerDb, campaignPath)));
});

test("no admin role can write orders, subscriptions, verified payments, or audit logs", async () => {
  for (const role of ["owner", "admin", "support"]) {
    const db = dbFor(role);
    await assertFails(setDoc(doc(db, `orders/new-${role}`), orderRecord));
    await assertFails(setDoc(doc(db, `subscriptions/new-${role}`), { uid: "customer-1" }));
    await assertFails(setDoc(doc(db, `verifiedPayments/new-${role}`), { amountMinorUnits: 1000 }));
    await assertFails(setDoc(doc(db, `adminAuditLogs/new-${role}`), { action: "fake" }));
    await assertFails(setDoc(doc(db, `couponRedemptions/new-${role}`), { couponId: "welcome" }));
    await assertFails(setDoc(doc(db, `adminProfiles/new-${role}`), { role: "owner" }));
  }
});

test("only the owner can create valid append-only finance entries", async () => {
  const ownerDb = dbFor("owner");
  const adminDb = dbFor("admin");
  const supportDb = dbFor("support");

  await assertSucceeds(setDoc(
    doc(ownerDb, "financeEntries/owner-expense"),
    validFinanceEntry("user-owner"),
  ));
  await assertFails(setDoc(
    doc(adminDb, "financeEntries/admin-expense"),
    validFinanceEntry("user-admin"),
  ));
  await assertFails(setDoc(
    doc(supportDb, "financeEntries/support-expense"),
    validFinanceEntry("user-support"),
  ));
  await assertFails(updateDoc(doc(ownerDb, "financeEntries/owner-expense"), {
    memo: "Edited after creation",
  }));
  await assertFails(deleteDoc(doc(ownerDb, "financeEntries/owner-expense")));
});

test("finance entries reject zero amounts and revenue-shaped fields", async () => {
  const ownerDb = dbFor("owner");

  await assertFails(setDoc(doc(ownerDb, "financeEntries/zero"), {
    ...validFinanceEntry("user-owner"),
    amountMinorUnits: 0,
  }));
  await assertFails(setDoc(doc(ownerDb, "financeEntries/negative-expense"), {
    ...validFinanceEntry("user-owner"),
    amountMinorUnits: -1,
  }));
  await assertFails(setDoc(doc(ownerDb, "financeEntries/negative-investment"), {
    ...validFinanceEntry("user-owner", { entryType: "investment" }),
    amountMinorUnits: -1,
  }));
  await assertFails(setDoc(doc(ownerDb, "financeEntries/too-large"), {
    ...validFinanceEntry("user-owner"),
    amountMinorUnits: 1000000000,
  }));
  await assertFails(setDoc(doc(ownerDb, "financeEntries/revenue"), {
    ...validFinanceEntry("user-owner"),
    verifiedRevenue: true,
  }));
});

test("expenses and investments are positive; signed adjustments reference an original entry", async () => {
  const ownerDb = dbFor("owner");
  await setDoc(
    doc(ownerDb, "financeEntries/adjustment-target"),
    validFinanceEntry("user-owner"),
  );

  await assertSucceeds(setDoc(
    doc(ownerDb, "financeEntries/positive-investment"),
    validFinanceEntry("user-owner", {
      entryType: "investment",
      amountMinorUnits: 100000,
    }),
  ));
  await assertSucceeds(setDoc(
    doc(ownerDb, "financeEntries/negative-adjustment"),
    validFinanceEntry("user-owner", {
      entryType: "adjustment",
      amountMinorUnits: -1000,
      adjustsEntryId: "adjustment-target",
    }),
  ));
  await assertSucceeds(setDoc(
    doc(ownerDb, "financeEntries/positive-adjustment"),
    validFinanceEntry("user-owner", {
      entryType: "adjustment",
      amountMinorUnits: 1000,
      adjustsEntryId: "adjustment-target",
    }),
  ));
  await assertFails(setDoc(
    doc(ownerDb, "financeEntries/unlinked-adjustment"),
    validFinanceEntry("user-owner", {
      entryType: "adjustment",
      amountMinorUnits: -1000,
    }),
  ));
  await assertFails(setDoc(
    doc(ownerDb, "financeEntries/missing-target-adjustment"),
    validFinanceEntry("user-owner", {
      entryType: "adjustment",
      amountMinorUnits: -1000,
      adjustsEntryId: "not-created",
    }),
  ));
  await assertFails(setDoc(
    doc(ownerDb, "financeEntries/zero-adjustment"),
    validFinanceEntry("user-owner", {
      entryType: "adjustment",
      amountMinorUnits: 0,
      adjustsEntryId: "adjustment-target",
    }),
  ));
});

test("published questions are staff-readable and question drafts remain manager-only", async () => {
  const ownerDb = dbFor("owner");
  const adminDb = dbFor("admin");
  const supportDb = dbFor("support");
  const visitorDb = dbFor("unauthenticated");

  await assertSucceeds(publishPair(
    adminDb,
    "questionDrafts",
    "publishedQuestions",
    "q-public",
    validQuestion("user-admin"),
    "user-admin",
  ));
  await assertFails(getDoc(doc(visitorDb, "publishedQuestions/q-public")));
  await assertSucceeds(getDoc(doc(adminDb, "publishedQuestions/q-public")));
  await assertSucceeds(getDoc(doc(supportDb, "publishedQuestions/q-public")));
  await assertSucceeds(getDoc(doc(ownerDb, "questionDrafts/q-public")));
  await assertFails(getDoc(doc(supportDb, "questionDrafts/q-public")));
  await assertFails(getDoc(doc(visitorDb, "questionDrafts/q-public")));

  await assertFails(setDoc(
    doc(adminDb, "publishedQuestions/q-direct"),
    validQuestion("user-admin"),
  ));
  await assertFails(publishPair(
    supportDb,
    "questionDrafts",
    "publishedQuestions",
    "q-support",
    validQuestion("user-support"),
    "user-support",
  ));

  const mismatch = writeBatch(adminDb);
  mismatch.set(
    doc(adminDb, "questionDrafts/q-mismatch"),
    validDraftData(validQuestion("user-admin"), "user-admin"),
  );
  mismatch.set(
    doc(adminDb, "publishedQuestions/q-mismatch"),
    {
      ...validQuestion("user-admin"),
      truth: { text: "Different published text", category: "Deep", active: true },
      updatedAt: serverTimestamp(),
      updatedBy: "user-admin",
    },
  );
  await assertFails(mismatch.commit());

  await assertFails(publishPair(
    adminDb,
    "questionDrafts",
    "publishedQuestions",
    "q-empty-truth",
    validQuestion("user-admin", { truth: { text: "", category: "Deep", active: true } }),
    "user-admin",
  ));
  await assertFails(publishPair(
    adminDb,
    "questionDrafts",
    "publishedQuestions",
    "q-oversized-truth",
    validQuestion("user-admin", { truth: { text: "x".repeat(281), category: "Deep", active: true } }),
    "user-admin",
  ));
  await assertFails(publishPair(
    adminDb,
    "questionDrafts",
    "publishedQuestions",
    "q-long-dare-category",
    validQuestion("user-admin", { dare: { text: "A dare", category: "x".repeat(61), active: true } }),
    "user-admin",
  ));
  await assertFails(publishPair(
    adminDb,
    "questionDrafts",
    "publishedQuestions",
    "q-standalone",
    {
      setNumber: 1,
      truth: { text: "Only a truth, no dare.", category: "", active: true },
      order: 1,
      version: 1,
      publishedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      updatedBy: "user-admin",
    },
    "user-admin",
  ));
  await assertFails(publishPair(
    adminDb,
    "questionDrafts",
    "publishedQuestions",
    "q-bad-set-number",
    validQuestion("user-admin", { setNumber: 0 }),
    "user-admin",
  ));
  await assertFails(publishPair(
    adminDb,
    "questionDrafts",
    "publishedQuestions",
    "q-negative-order",
    validQuestion("user-admin", { order: -1 }),
    "user-admin",
  ));
  await assertFails(publishPair(
    adminDb,
    "questionDrafts",
    "publishedQuestions",
    "q-over-max-order",
    validQuestion("user-admin", { order: 100001 }),
    "user-admin",
  ));
  await assertFails(publishPair(
    adminDb,
    "questionDrafts",
    "publishedQuestions",
    "q-unknown",
    { ...validQuestion("user-admin"), surprise: true },
    "user-admin",
  ));

  await assertFails(deleteDoc(doc(supportDb, "publishedQuestions/q-public")));
  await assertFails(deleteDoc(doc(visitorDb, "publishedQuestions/q-public")));
  const deleteBatch = writeBatch(adminDb);
  deleteBatch.delete(doc(adminDb, "questionDrafts/q-public"));
  deleteBatch.delete(doc(adminDb, "publishedQuestions/q-public"));
  await assertSucceeds(deleteBatch.commit());
});

test("unmatched collection paths remain denied", async () => {
  const ownerDb = dbFor("owner");

  await assertFails(getDoc(doc(ownerDb, "unmodeledCollection/document-1")));
});

test("system health errors are manager-only, schema-limited, and resolvable", async () => {
  const adminDb = dbFor("admin");
  const supportDb = dbFor("support");
  const visitorDb = dbFor("unauthenticated");
  const errorRef = doc(adminDb, "systemHealthErrors/health-1");

  const errorRecord = {
    checkId: "check-1",
    service: "firestore",
    severity: "critical",
    title: "Cloud Firestore: Critical",
    description: "The read-only health check was denied.",
    errorCode: "permission-denied",
    status: "open",
    read: false,
    createdBy: "user-admin",
    createdAt: serverTimestamp(),
  };
  await assertSucceeds(setDoc(errorRef, errorRecord));
  await assertSucceeds(getDoc(errorRef));
  await assertFails(getDoc(doc(supportDb, "systemHealthErrors/health-1")));
  await assertFails(setDoc(doc(visitorDb, "systemHealthErrors/visitor"), errorRecord));
  await assertFails(setDoc(doc(adminDb, "systemHealthErrors/with-secret"), {
    ...errorRecord,
    password: "must-not-be-logged",
  }));
  await assertFails(updateDoc(errorRef, { description: "Changed after check", updatedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(errorRef, {
    status: "resolved",
    read: true,
    updatedAt: serverTimestamp(),
  }));
  await assertSucceeds(deleteDoc(errorRef));
});

test("admin activity logs cannot bypass the retained D1 audit log", async () => {
  const ownerDb = dbFor("owner");
  const supportDb = dbFor("support");
  const visitorDb = dbFor("unauthenticated");
  const legacyRecord = {
    action: "admin_login",
    adminUid: "user-owner",
    adminRole: "owner",
    affectedRecord: null,
    createdAt: serverTimestamp(),
  };

  await assertFails(getDoc(doc(ownerDb, "adminActivityLogs/legacy")));
  await assertFails(setDoc(doc(ownerDb, "adminActivityLogs/new-admin-write"), legacyRecord));
  await assertFails(setDoc(doc(supportDb, "adminActivityLogs/support-write"), legacyRecord));
  await assertFails(setDoc(doc(visitorDb, "adminActivityLogs/visitor-write"), legacyRecord));
});
