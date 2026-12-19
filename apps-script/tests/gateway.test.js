import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";

const source = readFileSync(new URL("../Code.gs", import.meta.url), "utf8");
const secret = "test-secret-value-that-is-at-least-32-characters";
const sender = "judo.supportcare@gmail.com";

function createHarness({ remaining = 100, effectiveUser = sender } = {}) {
  const properties = new Map([
    ["JUDO_GATEWAY_SECRET", secret],
    ["JUDO_SENDER_EMAIL", sender],
  ]);
  const rows = [["Delivery ID", "Status", "Updated (UTC ms)", "Error code"]];
  let sends = 0;
  let lockHeld = false;
  const sheet = {
    getLastRow: () => rows.length,
    getRange(row, column, rowCount = 1, columnCount = 1) {
      return {
        createTextFinder(value) {
          return {
            matchEntireCell() {
              return {
                findNext() {
                  const index = rows.findIndex((values, offset) => offset > 0 && values[0] === value);
                  return index < 0 ? null : { getRow: () => index + 1 };
                },
              };
            },
          };
        },
        getValues() {
          return [rows[row - 1].slice(column - 1, column - 1 + columnCount)];
        },
        setValues(values) {
          rows[row - 1] = values[0];
        },
      };
    },
    appendRow(row) {
      rows.push(row);
    },
    setName() {},
    setFrozenRows() {},
    getParent() {
      return { getUrl: () => "https://drive.google.com/spreadsheets/test" };
    },
  };
  const spreadsheet = {
    getId: () => "ledger-id",
    getSheets: () => [sheet],
  };
  const context = {
    Date,
    JSON,
    Math,
    Number,
    String,
    RegExp,
    Logger: { log() {} },
    ContentService: {
      MimeType: { JSON: "application/json" },
      createTextOutput(content) {
        return { content, setMimeType() { return this; } };
      },
    },
    PropertiesService: {
      getScriptProperties() {
        return {
          getProperty: (key) => properties.get(key) ?? null,
          setProperty: (key, value) => properties.set(key, value),
        };
      },
    },
    SpreadsheetApp: {
      create: () => spreadsheet,
      openById: () => spreadsheet,
    },
    Session: { getEffectiveUser: () => ({ getEmail: () => effectiveUser }) },
    MailApp: {
      getRemainingDailyQuota: () => remaining,
      sendEmail() { sends += 1; },
    },
    LockService: {
      getScriptLock: () => ({
        tryLock() {
          if (lockHeld) return false;
          lockHeld = true;
          return true;
        },
        releaseLock() { lockHeld = false; },
      }),
    },
    Utilities: {
      Charset: { UTF_8: "UTF-8" },
      computeHmacSha256Signature(value, key) {
        return [...createHmac("sha256", key).update(value).digest()];
      },
      base64EncodeWebSafe(bytes) {
        return Buffer.from(bytes).toString("base64url");
      },
    },
  };
  runInNewContext(source, context);

  function signedEvent(payload, timestamp = String(Date.now()), signingSecret = secret) {
    const serialized = JSON.stringify(payload);
    const signature = createHmac("sha256", signingSecret)
      .update(`${timestamp}.${serialized}`)
      .digest("base64url");
    return {
      postData: {
        contents: JSON.stringify({ timestamp, payload: serialized, signature }),
      },
    };
  }

  function result(event) {
    return JSON.parse(context.doPost(event).content);
  }

  return { context, properties, rows, result, signedEvent, get sends() { return sends; } };
}

function validPayload(overrides = {}) {
  return {
    deliveryId: "run-1:customer-1",
    to: "player@example.com",
    senderEmail: sender,
    senderName: "JUDO",
    subject: "A JUDO update",
    message: "There is a new JUDO update.",
    imageUrl: "",
    unsubscribeUrl: "https://worker.example/unsubscribe?token=long-token-value-123456789",
    ...overrides,
  };
}

test("sends a signed email once and treats a duplicate as already sent", () => {
  const harness = createHarness();
  const event = harness.signedEvent(validPayload());
  assert.deepEqual(harness.result(event), { status: "sent" });
  assert.deepEqual(harness.result(event), { status: "already_sent" });
  assert.equal(harness.sends, 1);
});

test("rejects altered, expired, malformed, and untrusted sender requests", () => {
  const harness = createHarness();
  const badSignature = harness.signedEvent(validPayload(), String(Date.now()), "wrong-secret");
  assert.deepEqual(harness.result(badSignature), { status: "rejected" });
  assert.deepEqual(harness.result(harness.signedEvent(validPayload({ to: "not-an-email" }))), { status: "rejected" });
  assert.deepEqual(harness.result(harness.signedEvent(validPayload({ senderEmail: "attacker@example.com" }))), { status: "rejected" });
  assert.equal(harness.sends, 0);

  const expired = harness.signedEvent(validPayload(), String(Date.now() - 10 * 60 * 1000));
  assert.deepEqual(harness.result(expired), { status: "rejected" });
});

test("stops at the Gmail quota and never attempts a send", () => {
  const harness = createHarness({ remaining: 0 });
  assert.deepEqual(harness.result(harness.signedEvent(validPayload())), { status: "quota_exceeded" });
  assert.equal(harness.sends, 0);
});

test("requires the configured Gmail account to be the web app execution account", () => {
  const harness = createHarness({ effectiveUser: "someone-else@example.com" });
  assert.deepEqual(harness.result(harness.signedEvent(validPayload())), { status: "configuration_error" });
  assert.equal(harness.sends, 0);
});

test("does not automatically retry an uncertain Gmail result", () => {
  const harness = createHarness();
  const event = harness.signedEvent(validPayload());
  const sheet = harness.context.getDeliveryLedger();
  sheet.appendRow(["run-1:customer-1", "uncertain", Date.now(), ""]);
  assert.deepEqual(harness.result(event), { status: "uncertain" });
  assert.equal(harness.sends, 0);
});
