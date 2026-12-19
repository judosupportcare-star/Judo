import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatCustomerWelcomeMessage,
  initializeCustomerWelcomeMessage,
} from "../src/components/customer-welcome.js";

class MockClassList {
  values = new Set();

  add(value) {
    this.values.add(value);
  }

  remove(value) {
    this.values.delete(value);
  }

  has(value) {
    return this.values.has(value);
  }
}

class MockWelcomeElement extends EventTarget {
  hidden = true;
  textContent = "";
  offsetWidth = 0;
  classList = new MockClassList();
}

test("formats a personalized welcome from the customer's display name", () => {
  assert.equal(formatCustomerWelcomeMessage("  JUDO   Player "), "Welcome to JUDO, JUDO Player!");
  assert.equal(formatCustomerWelcomeMessage(""), "Welcome to JUDO!");
});

test("shows the welcome animation and hides the message when it finishes", () => {
  const element = new MockWelcomeElement();
  const showWelcome = initializeCustomerWelcomeMessage(element);

  showWelcome("JUDO Player");
  assert.equal(element.hidden, false);
  assert.equal(element.textContent, "Welcome to JUDO, JUDO Player!");
  assert.equal(element.classList.has("is-visible"), true);

  element.dispatchEvent(new Event("animationend"));
  assert.equal(element.hidden, true);
  assert.equal(element.classList.has("is-visible"), false);
});
