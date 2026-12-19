import assert from "node:assert/strict";
import { test } from "node:test";
import {
  customerPolicyConsentMarkup,
  hasReachedPolicyDocumentEnd,
  resolvePolicyAgreementToggle,
} from "./customer-policy-consent.js";

test("policy consent places all policies in one scroll box before one agreement checkbox", () => {
  const markup = customerPolicyConsentMarkup();
  const documentBoxIndex = markup.indexOf("data-policy-consent-documents");
  const checkboxIndex = markup.indexOf("data-policy-consent-checkbox");
  const emailIndex = markup.indexOf("data-policy-consent-email");
  const checkboxCount = [...markup.matchAll(/type="checkbox"/g)].length;

  assert.notEqual(documentBoxIndex, -1);
  assert.ok(checkboxIndex > documentBoxIndex);
  assert.ok(emailIndex > checkboxIndex);
  assert.equal(checkboxCount, 1);
  assert.equal([...markup.matchAll(/data-policy-consent-documents/g)].length, 1);
  assert.match(markup, /data-policy-consent-checkbox disabled/);
  assert.match(markup, /data-policy-consent-accept disabled/);
  assert.match(markup, /Scroll to the end before agreeing/);
  assert.doesNotMatch(markup, /data-legal-policy=|data-policy-consent-signout|>READ</);
});

test("policy agreement is enabled only after all overflowing policy text has been reached", () => {
  assert.equal(hasReachedPolicyDocumentEnd({ scrollTop: 0, clientHeight: 100, scrollHeight: 500 }), false);
  assert.equal(hasReachedPolicyDocumentEnd({ scrollTop: 392, clientHeight: 100, scrollHeight: 500 }), true);
  assert.equal(hasReachedPolicyDocumentEnd({ scrollTop: 0, clientHeight: 100, scrollHeight: 100 }), true);
});

test("clicking agreement before reading keeps it unchecked and shows the requested notice", () => {
  assert.deepEqual(resolvePolicyAgreementToggle(true, false), {
    checked: false,
    notice: "Please scroll through the policy before checking this box.",
  });
  assert.deepEqual(resolvePolicyAgreementToggle(true, true), { checked: true, notice: "" });
  assert.deepEqual(resolvePolicyAgreementToggle(false, false), { checked: false, notice: "" });
});
