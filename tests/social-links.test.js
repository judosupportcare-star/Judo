import assert from "node:assert/strict";
import test from "node:test";
import {
  SOCIAL_ICON_OPTIONS,
  isInstagramSocialLink,
  isSafeSocialUrl,
  isSocialIconKey,
  resolveSocialIconKey,
} from "../src/components/social-links.js";

test("social icons accept only the fixed allowlist", () => {
  for (const { key } of SOCIAL_ICON_OPTIONS) {
    assert.equal(isSocialIconKey(key), true);
  }
  assert.equal(isSocialIconKey("<svg onload=alert(1)>"), false);
  assert.equal(isSocialIconKey("javascript:alert(1)"), false);
});

test("social links accept HTTPS without embedded credentials only", () => {
  assert.equal(isSafeSocialUrl("https://example.com/judo"), true);
  assert.equal(isSafeSocialUrl("http://example.com/judo"), false);
  assert.equal(isSafeSocialUrl("https://user:pass@example.com/judo"), false);
  assert.equal(isSafeSocialUrl("javascript:alert(1)"), false);
});

test("Instagram records are recognized by fixed icon or platform name", () => {
  assert.equal(isInstagramSocialLink({ platformName: " Instagram " }), true);
  assert.equal(isInstagramSocialLink({ platformName: "JUDO", iconKey: "instagram" }), true);
  assert.equal(isInstagramSocialLink({ platformName: "YouTube", iconKey: "youtube" }), false);
});

test("legacy Instagram records use the default icon without overriding custom icons", () => {
  assert.equal(resolveSocialIconKey({ platformName: "Instagram" }), "instagram");
  assert.equal(resolveSocialIconKey({ platformName: "Instagram", iconKey: "youtube" }), "youtube");
  assert.equal(resolveSocialIconKey({ platformName: "YouTube" }), null);
});
