import nodemailer from "nodemailer";

export const judoSupportEmail = "judo.supportcare@gmail.com";

export class JudoEmailConfigurationError extends Error {
  constructor() {
    super("The JUDO Gmail app password is not configured.");
    this.name = "JudoEmailConfigurationError";
  }
}

export function createJudoEmailTransport(appPassword, createTransport = nodemailer.createTransport) {
  const password = typeof appPassword === "string" ? appPassword.replace(/\s/g, "") : "";
  if (!password) {
    throw new JudoEmailConfigurationError();
  }

  return createTransport({
    service: "gmail",
    auth: {
      user: judoSupportEmail,
      pass: password,
    },
  });
}

export function normalizeReviewReply(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Review reply details are required.");
  }

  const { reviewId, recipientEmail, reviewerName, subject, message } = data;
  const normalizedEmail = typeof recipientEmail === "string" ? recipientEmail.trim() : "";
  const normalizedSubject = typeof subject === "string" ? subject.trim() : "";
  const normalizedMessage = typeof message === "string" ? message.trim() : "";

  if (typeof reviewId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(reviewId)
    || !isValidEmail(normalizedEmail)
    || typeof reviewerName !== "string" || reviewerName.length > 120
    || !normalizedSubject || normalizedSubject.length > 180 || /[\r\n]/.test(normalizedSubject)
    || !normalizedMessage || normalizedMessage.length > 4000) {
    throw new Error("Review reply details are invalid.");
  }

  return {
    reviewId,
    recipientEmail: normalizedEmail,
    reviewerName: reviewerName.trim(),
    subject: normalizedSubject,
    message: normalizedMessage,
  };
}

export function isValidEmail(value) {
  return typeof value === "string"
    && value.length <= 254
    && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

export function validateCustomerContinueUrl(value, expectedOrigin) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("The customer app return URL is invalid.");
  }

  if (!expectedOrigin || url.protocol !== "https:" || url.origin !== expectedOrigin
    || url.username || url.password) {
    throw new Error("The customer app return URL is not allowed.");
  }
  return url.toString();
}
