import { getApps, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { logger } from "firebase-functions";
import { defineSecret, defineString } from "firebase-functions/params";
import { authorizeAdmin } from "./authz.js";
import { getDashboardOverview as loadDashboardOverview } from "./dashboard-data.js";
import {
  createJudoEmailTransport,
  escapeHtml,
  isValidEmail,
  JudoEmailConfigurationError,
  judoSupportEmail,
  normalizeReviewReply,
  validateCustomerContinueUrl,
} from "./email.js";
if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();
const gmailAppPassword = defineSecret("JUDO_GMAIL_APP_PASSWORD");
const customerAppOrigin = defineString("JUDO_CUSTOMER_APP_ORIGIN");

function getConfiguredJudoEmailPassword() {
  let appPassword;
  try {
    appPassword = gmailAppPassword.value();
  } catch (error) {
    logger.error("The JUDO Gmail app password is unavailable.", {
      errorCode: error?.code || "unknown",
    });
    throw new HttpsError("failed-precondition", "The JUDO email sender is not configured.");
  }

  const normalizedPassword = typeof appPassword === "string" ? appPassword.replace(/\s/g, "") : "";
  if (!normalizedPassword) {
    logger.error("The JUDO Gmail app password is not configured.");
    throw new HttpsError("failed-precondition", "The JUDO email sender is not configured.");
  }
  return normalizedPassword;
}

function createConfiguredJudoEmailTransport() {
  try {
    return createJudoEmailTransport(getConfiguredJudoEmailPassword());
  } catch (error) {
    if (error instanceof HttpsError) {
      throw error;
    }
    if (error instanceof JudoEmailConfigurationError) {
      logger.error("The JUDO Gmail app password is not configured.");
      throw new HttpsError("failed-precondition", "The JUDO email sender is not configured.");
    }
    logger.error("Could not initialize the JUDO email sender.", {
      errorCode: error?.code || "unknown",
    });
    throw new HttpsError("internal", "Could not initialize the JUDO email sender.");
  }
}

function getCustomerAppOrigin() {
  let origin;
  try {
    origin = customerAppOrigin.value();
  } catch {
    origin = "";
  }
  if (!origin.trim()) {
    throw new HttpsError("failed-precondition", "The JUDO customer app origin is not configured.");
  }
  return origin.trim();
}

export const recordAdminSession = onCall(async (request) => {
  const actor = authorizeAdmin(request, "auth:session");

  try {
    await db.collection("adminLoginEvents").add({
      adminUid: actor.uid,
      role: actor.role,
      event: "session_started",
      createdAt: FieldValue.serverTimestamp(),
    });
    return { recorded: true };
  } catch (error) {
    logger.error("Could not record an authenticated admin session.", {
      adminUid: actor.uid,
      error,
    });
    throw new HttpsError("internal", "Could not record the administrator session.");
  }
});

export const getDashboardOverview = onCall(async (request) => {
  authorizeAdmin(request, "dashboard:read");

  try {
    return await loadDashboardOverview(db, request.data);
  } catch (error) {
    if (error instanceof HttpsError) {
      throw error;
    }
    logger.error("Could not load the JUDO admin dashboard.", { error });
    throw new HttpsError("internal", "Could not load dashboard data.");
  }
});

export const sendReviewReply = onCall({ secrets: [gmailAppPassword] }, async (request) => {
  const actor = authorizeAdmin(request, "reviews:reply");
  let reply;
  try {
    reply = normalizeReviewReply(request.data);
  } catch {
    throw new HttpsError("invalid-argument", "Enter a valid recipient, subject, and reply.");
  }

  const transport = createConfiguredJudoEmailTransport();
  const audit = db.collection("adminEmailEvents").doc();
  await audit.set({
    type: "review-reply",
    status: "sending",
    reviewId: reply.reviewId,
    recipientEmail: reply.recipientEmail,
    subject: reply.subject,
    adminUid: actor.uid,
    adminRole: actor.role,
    createdAt: FieldValue.serverTimestamp(),
  });

  try {
    const greeting = reply.reviewerName ? `Hi ${reply.reviewerName},` : "Hi,";
    const text = `${greeting}\n\n${reply.message}\n\nJUDO Support`;
    const html = `<p>${escapeHtml(greeting)}</p><p>${escapeHtml(reply.message).replace(/\n/g, "<br>")}</p><p>JUDO Support</p>`;
    await transport.sendMail({
      from: `"JUDO Support" <${judoSupportEmail}>`,
      to: reply.recipientEmail,
      replyTo: judoSupportEmail,
      subject: reply.subject,
      text,
      html,
    });
    await audit.update({ status: "sent", sentAt: FieldValue.serverTimestamp() });
    return { sent: true };
  } catch (error) {
    logger.error("Could not send an administrator review reply.", {
      adminUid: actor.uid,
      reviewId: reply.reviewId,
      errorCode: error?.code || "unknown",
    });
    await audit.update({
      status: "failed",
      failedAt: FieldValue.serverTimestamp(),
      errorCode: typeof error?.code === "string" ? error.code.slice(0, 80) : "unknown",
    });
    throw new HttpsError("internal", "JUDO could not send the reply. Please try again later.");
  }
});

export const sendCustomerSupportReply = onCall({ secrets: [gmailAppPassword] }, async (request) => {
  const actor = authorizeAdmin(request, "support:reply");
  const ticketId = request.data?.ticketId;
  const replyId = request.data?.replyId;
  if (typeof ticketId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(ticketId)
    || typeof replyId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(replyId)) {
    throw new HttpsError("invalid-argument", "Support reply identifiers are invalid.");
  }

  let reply;
  try {
    reply = normalizeReviewReply({
      reviewId: replyId,
      recipientEmail: request.data?.recipientEmail,
      reviewerName: request.data?.customerName,
      subject: request.data?.subject,
      message: request.data?.message,
    });
  } catch {
    throw new HttpsError("invalid-argument", "Enter a valid recipient, subject, and support reply.");
  }

  const transport = createConfiguredJudoEmailTransport();
  const audit = db.collection("adminEmailEvents").doc();
  await audit.set({
    type: "customer-support-reply",
    status: "sending",
    ticketId,
    replyId,
    recipientEmail: reply.recipientEmail,
    adminUid: actor.uid,
    adminRole: actor.role,
    createdAt: FieldValue.serverTimestamp(),
  });

  const greeting = reply.reviewerName ? `Hi ${reply.reviewerName},` : "Hi,";
  const text = `${greeting}\n\n${reply.message}\n\nJUDO Support`;
  const html = `<p>${escapeHtml(greeting)}</p><p>${escapeHtml(reply.message).replace(/\n/g, "<br>")}</p><p>JUDO Support</p>`;
  try {
    await transport.sendMail({
      from: `"JUDO Support" <${judoSupportEmail}>`,
      to: reply.recipientEmail,
      replyTo: judoSupportEmail,
      subject: reply.subject,
      text,
      html,
    });
  } catch (error) {
    logger.error("Could not send an administrator customer-support reply.", {
      adminUid: actor.uid,
      ticketId,
      replyId,
      errorCode: error?.code || "unknown",
    });
    try {
      await audit.update({
        status: "failed",
        failedAt: FieldValue.serverTimestamp(),
        errorCode: typeof error?.code === "string" ? error.code.slice(0, 80) : "unknown",
      });
    } catch (auditError) {
      logger.error("Could not record a failed customer-support email event.", {
        adminUid: actor.uid,
        ticketId,
        replyId,
        errorCode: auditError?.code || "unknown",
      });
    }
    throw new HttpsError("internal", "JUDO could not email the reply. The saved reply remains in the support conversation.");
  }

  try {
    await audit.update({ status: "sent", sentAt: FieldValue.serverTimestamp() });
    return { sent: true, auditRecorded: true };
  } catch (error) {
    logger.error("A customer-support email was accepted but its audit event could not be updated.", {
      adminUid: actor.uid,
      ticketId,
      replyId,
      errorCode: error?.code || "unknown",
    });
    return { sent: true, auditRecorded: false };
  }
});

export const sendCustomerVerificationEmail = onCall({ secrets: [gmailAppPassword] }, async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Sign-in is required.");
  }

  const uid = request.auth.uid;
  let user;
  let continueUrl;
  try {
    user = await getAuth().getUser(uid);
    continueUrl = validateCustomerContinueUrl(
      request.data?.continueUrl,
      getCustomerAppOrigin(),
    );
  } catch (error) {
    if (error instanceof HttpsError) {
      throw error;
    }
    if (error?.code === "auth/user-not-found") {
      throw new HttpsError("unauthenticated", "The customer account is no longer available.");
    }
    throw new HttpsError("invalid-argument", "The customer app return URL is invalid.");
  }

  if (!isValidEmail(user.email)) {
    throw new HttpsError("failed-precondition", "This customer account does not have a valid email address.");
  }
  if (user.emailVerified) {
    throw new HttpsError("failed-precondition", "This email address is already verified.");
  }

  const transport = createConfiguredJudoEmailTransport();
  const rateLimit = db.collection("customerVerificationRateLimits").doc(uid);
  const now = Date.now();
  await db.runTransaction(async (transaction) => {
    const previous = await transaction.get(rateLimit);
    const lastRequestedAt = previous.get("lastRequestedAt");
    if (typeof lastRequestedAt === "number" && now - lastRequestedAt < 30_000) {
      throw new HttpsError("resource-exhausted", "Please wait before requesting another verification email.");
    }
    transaction.set(rateLimit, { lastRequestedAt: now });
  });

  const audit = db.collection("customerEmailEvents").doc();
  await audit.set({
    type: "email-verification",
    status: "sending",
    customerUid: uid,
    recipientEmail: user.email,
    createdAt: FieldValue.serverTimestamp(),
  });

  try {
    const actionLink = await getAuth().generateEmailVerificationLink(user.email, {
      url: continueUrl,
      handleCodeInApp: false,
    });
    const text = `Please verify your JUDO email address by opening this link:\n\n${actionLink}\n\nIf you did not create a JUDO account, you can ignore this email.`;
    const html = `<p>Please verify your JUDO email address:</p><p><a href="${escapeHtml(actionLink)}">Verify my email</a></p><p>If you did not create a JUDO account, you can ignore this email.</p>`;
    await transport.sendMail({
      from: `"JUDO Support" <${judoSupportEmail}>`,
      to: user.email,
      replyTo: judoSupportEmail,
      subject: "Verify your JUDO email address",
      text,
      html,
    });
    await audit.update({ status: "sent", sentAt: FieldValue.serverTimestamp() });
    return { sent: true };
  } catch (error) {
    logger.error("Could not send a JUDO customer verification email.", {
      customerUid: uid,
      errorCode: error?.code || "unknown",
    });
    await audit.update({
      status: "failed",
      failedAt: FieldValue.serverTimestamp(),
      errorCode: typeof error?.code === "string" ? error.code.slice(0, 80) : "unknown",
    });
    throw new HttpsError("internal", "Could not send the verification email. Please try again later.");
  }
});

