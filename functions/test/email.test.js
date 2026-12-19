import test from "node:test";
import assert from "node:assert/strict";
import {
  createJudoEmailTransport,
  escapeHtml,
  JudoEmailConfigurationError,
  judoSupportEmail,
  normalizeReviewReply,
  validateCustomerContinueUrl,
} from "../src/email.js";

test("JUDO email transport authenticates as the configured support Gmail account", () => {
  let configuration;
  const transport = createJudoEmailTransport("abcd efgh", (options) => {
    configuration = options;
    return { sendMail() {} };
  });

  test("JUDO email transport reports a missing app password as a configuration error", () => {
    assert.throws(
      () => createJudoEmailTransport(""),
      JudoEmailConfigurationError,
    );
  });

  assert.ok(transport);
  assert.equal(configuration.service, "gmail");
  assert.equal(judoSupportEmail, "judo.supportcare@gmail.com");
  assert.deepEqual(configuration.auth, {
    user: judoSupportEmail,
    pass: "abcdefgh",
  });
});

test("review reply input rejects invalid addresses and header injection", () => {
  assert.throws(() => normalizeReviewReply({
    reviewId: "review_1",
    recipientEmail: "not-an-email",
    reviewerName: "Customer",
    subject: "Reply",
    message: "Thanks",
  }));
  assert.throws(() => normalizeReviewReply({
    reviewId: "review_1",
    recipientEmail: "customer@example.com",
    reviewerName: "Customer",
    subject: "Reply\r\nBcc: other@example.com",
    message: "Thanks",
  }));
});

test("review reply input trims bounded fields and rejects markup through escaped rendering", () => {
  const reply = normalizeReviewReply({
    reviewId: "review_1",
    recipientEmail: " customer@example.com ",
    reviewerName: " Customer ",
    subject: " Re: JUDO review ",
    message: "<hello>",
  });

  assert.equal(reply.recipientEmail, "customer@example.com");
  assert.equal(reply.reviewerName, "Customer");
  assert.equal(reply.subject, "Re: JUDO review");
  assert.equal(escapeHtml(reply.message), "&lt;hello&gt;");
});

test("verification continuation URLs must use the configured HTTPS origin", () => {
  assert.equal(
    validateCustomerContinueUrl(
      "https://judo-20058.web.app/?judoCustomerVerification=1",
      "https://judo-20058.web.app",
    ),
    "https://judo-20058.web.app/?judoCustomerVerification=1",
  );
  assert.throws(() => validateCustomerContinueUrl(
    "https://attacker.example/verify",
    "https://judo-20058.web.app",
  ));
  assert.throws(() => validateCustomerContinueUrl(
    "https://judo-20058.web.app/?judoCustomerVerification=1",
    "",
  ));
});
