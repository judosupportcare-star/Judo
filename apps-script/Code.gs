const JUDO_SENDER_EMAIL = "judo.supportcare@gmail.com";
const JUDO_MAX_RECIPIENTS_PER_24_HOURS = 100;
const JUDO_MAX_REQUEST_AGE_MS = 5 * 60 * 1000;
const JUDO_LEDGER_PROPERTY = "JUDO_DELIVERY_LEDGER_ID";
const JUDO_QUOTA_START_PROPERTY = "JUDO_QUOTA_WINDOW_STARTED_AT_MS";
const JUDO_QUOTA_COUNT_PROPERTY = "JUDO_QUOTA_WINDOW_SENT_COUNT";

function jsonResponse(value) {
  return ContentService
    .createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}

function scriptProperties() {
  return PropertiesService.getScriptProperties();
}

function getDeliveryLedger() {
  const properties = scriptProperties();
  let spreadsheetId = properties.getProperty(JUDO_LEDGER_PROPERTY);
  let spreadsheet;
  if (spreadsheetId) {
    spreadsheet = SpreadsheetApp.openById(spreadsheetId);
  } else {
    spreadsheet = SpreadsheetApp.create("JUDO Marketing Email Delivery Ledger");
    properties.setProperty(JUDO_LEDGER_PROPERTY, spreadsheet.getId());
  }
  const sheet = spreadsheet.getSheets()[0];
  if (sheet.getLastRow() === 0) {
    sheet.setName("Deliveries");
    sheet.appendRow(["Delivery ID", "Status", "Updated (UTC ms)", "Error code"]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function setupJudoEmailGateway() {
  const properties = scriptProperties();
  const secret = properties.getProperty("JUDO_GATEWAY_SECRET") || "";
  const configuredSender = (properties.getProperty("JUDO_SENDER_EMAIL") || "").trim().toLowerCase();
  const effectiveUser = (Session.getEffectiveUser().getEmail() || "").trim().toLowerCase();
  if (secret.length < 32) {
    throw new Error("Set JUDO_GATEWAY_SECRET to a random value of at least 32 characters first.");
  }
  if (configuredSender !== JUDO_SENDER_EMAIL || effectiveUser !== JUDO_SENDER_EMAIL) {
    throw new Error("Run setup while signed in as judo.supportcare@gmail.com and set JUDO_SENDER_EMAIL to that address.");
  }
  const sheet = getDeliveryLedger();
  const quota = MailApp.getRemainingDailyQuota();
  Logger.log("JUDO Gmail gateway is configured. Remaining Apps Script recipient quota: %s", quota);
  Logger.log("Private delivery ledger: %s", sheet.getParent().getUrl());
  return { configured: true, remainingDailyQuota: quota };
}

function isValidEmail(value) {
  return typeof value === "string"
    && value.length <= 254
    && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function isHttpsUrl(value) {
  return typeof value === "string" && value.length <= 2048 && /^https:\/\/[^/]+/i.test(value);
}

function safePayload(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return typeof value.deliveryId === "string"
    && /^[A-Za-z0-9._:-]{1,260}$/.test(value.deliveryId)
    && isValidEmail(value.to)
    && value.senderEmail === JUDO_SENDER_EMAIL
    && typeof value.senderName === "string"
    && value.senderName.trim().length > 0
    && value.senderName.length <= 100
    && typeof value.subject === "string"
    && value.subject.trim().length > 0
    && value.subject.length <= 180
    && typeof value.message === "string"
    && value.message.trim().length > 0
    && value.message.length <= 10000
    && (value.imageUrl === "" || isHttpsUrl(value.imageUrl))
    && isHttpsUrl(value.unsubscribeUrl);
}

function toHex(bytes) {
  return bytes.map(function(byte) {
    const unsignedByte = byte < 0 ? byte + 256 : byte;
    return ("0" + unsignedByte.toString(16)).slice(-2);
  }).join("");
}

function constantTimeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || left.length !== right.length) {
    return false;
  }
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

function verifySignedRequest(event) {
  if (!event || !event.postData || typeof event.postData.contents !== "string"
    || event.postData.contents.length > 20000) {
    return null;
  }
  let envelope;
  try {
    envelope = JSON.parse(event.postData.contents);
  } catch (error) {
    return null;
  }
  if (!envelope || typeof envelope.timestamp !== "string"
    || typeof envelope.payload !== "string"
    || typeof envelope.signature !== "string"
    || !/^\d{13}$/.test(envelope.timestamp)) {
    return null;
  }
  const timestamp = Number(envelope.timestamp);
  if (!Number.isSafeInteger(timestamp)
    || Math.abs(Date.now() - timestamp) > JUDO_MAX_REQUEST_AGE_MS) {
    return null;
  }
  const secret = scriptProperties().getProperty("JUDO_GATEWAY_SECRET") || "";
  if (secret.length < 32) return null;
  const expected = Utilities.base64EncodeWebSafe(
    Utilities.computeHmacSha256Signature(
      envelope.timestamp + "." + envelope.payload,
      secret,
      Utilities.Charset.UTF_8
    )
  ).replace(/=+$/, "");
  if (!constantTimeEqual(expected, envelope.signature)) return null;
  let payload;
  try {
    payload = JSON.parse(envelope.payload);
  } catch (error) {
    return null;
  }
  return safePayload(payload) ? payload : null;
}

function findDelivery(sheet, deliveryId) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;
  const match = sheet.getRange(2, 1, lastRow - 1, 1)
    .createTextFinder(deliveryId)
    .matchEntireCell(true)
    .findNext();
  if (!match) return null;
  const row = match.getRow();
  const values = sheet.getRange(row, 1, 1, 4).getValues()[0];
  return { row: row, status: values[1] };
}

function writeDelivery(sheet, existing, deliveryId, status, errorCode) {
  const rowValues = [[deliveryId, status, Date.now(), errorCode || ""]];
  if (existing) {
    sheet.getRange(existing.row, 1, 1, 4).setValues(rowValues);
  } else {
    sheet.appendRow(rowValues[0]);
  }
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, function(character) {
    return {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      "\"": "&quot;",
      "'": "&#39;"
    }[character];
  });
}

function createHtmlBody(payload) {
  let body = payload.message.split(/\n{2,}/).map(function(paragraph) {
    return "<p>" + escapeHtml(paragraph).replace(/\n/g, "<br>") + "</p>";
  }).join("");
  if (payload.imageUrl) {
    body = '<p><img src="' + escapeHtml(payload.imageUrl)
      + '" alt="" style="max-width:100%;height:auto"></p>' + body;
  }
  body += '<hr><p><a href="' + escapeHtml(payload.unsubscribeUrl)
    + '">Unsubscribe from JUDO marketing emails</a></p>';
  return body;
}

function createTextBody(payload) {
  let body = payload.message;
  if (payload.imageUrl) body += "\n\nImage: " + payload.imageUrl;
  return body + "\n\nUnsubscribe from JUDO marketing emails: " + payload.unsubscribeUrl;
}

function getQuotaState(properties, now) {
  let startedAt = Number(properties.getProperty(JUDO_QUOTA_START_PROPERTY) || 0);
  let sentCount = Number(properties.getProperty(JUDO_QUOTA_COUNT_PROPERTY) || 0);
  if (!Number.isSafeInteger(startedAt) || !Number.isSafeInteger(sentCount)
    || startedAt <= 0 || sentCount < 0 || now - startedAt >= 24 * 60 * 60 * 1000) {
    startedAt = 0;
    sentCount = 0;
  }
  const remaining = Math.max(0, Math.min(
    JUDO_MAX_RECIPIENTS_PER_24_HOURS - sentCount,
    MailApp.getRemainingDailyQuota()
  ));
  return { startedAt: startedAt, sentCount: sentCount, remaining: remaining };
}

function doPost(event) {
  const payload = verifySignedRequest(event);
  if (!payload) return jsonResponse({ status: "rejected" });

  const properties = scriptProperties();
  const configuredSender = (properties.getProperty("JUDO_SENDER_EMAIL") || "").trim().toLowerCase();
  const effectiveUser = (Session.getEffectiveUser().getEmail() || "").trim().toLowerCase();
  if (configuredSender !== JUDO_SENDER_EMAIL || effectiveUser !== JUDO_SENDER_EMAIL) {
    return jsonResponse({ status: "configuration_error" });
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return jsonResponse({ status: "in_progress" });
  try {
    const sheet = getDeliveryLedger();
    let delivery = findDelivery(sheet, payload.deliveryId);
    if (delivery && delivery.status === "sent") {
      return jsonResponse({ status: "already_sent" });
    }
    if (delivery && (delivery.status === "sending" || delivery.status === "uncertain")) {
      return jsonResponse({ status: "uncertain" });
    }
    if (delivery && delivery.status === "failed") {
      return jsonResponse({ status: "failed" });
    }

    const now = Date.now();
    const quota = getQuotaState(properties, now);
    if (quota.remaining < 1) {
      writeDelivery(sheet, delivery, payload.deliveryId, "quota_exceeded", "");
      return jsonResponse({ status: "quota_exceeded" });
    }

    writeDelivery(sheet, delivery, payload.deliveryId, "sending", "");
    try {
      MailApp.sendEmail(payload.to, payload.subject, createTextBody(payload), {
        htmlBody: createHtmlBody(payload),
        name: payload.senderName,
        replyTo: JUDO_SENDER_EMAIL
      });
    } catch (error) {
      const quotaAfterFailure = getQuotaState(properties, Date.now());
      if (quotaAfterFailure.remaining < 1) {
        writeDelivery(sheet, delivery, payload.deliveryId, "quota_exceeded", "");
        return jsonResponse({ status: "quota_exceeded" });
      }
      writeDelivery(sheet, delivery, payload.deliveryId, "failed", "gmail_send_failed");
      return jsonResponse({ status: "failed" });
    }

    const windowStartedAt = quota.startedAt || now;
    properties.setProperty(JUDO_QUOTA_START_PROPERTY, String(windowStartedAt));
    properties.setProperty(JUDO_QUOTA_COUNT_PROPERTY, String(quota.sentCount + 1));
    delivery = findDelivery(sheet, payload.deliveryId);
    writeDelivery(sheet, delivery, payload.deliveryId, "sent", "");
    return jsonResponse({ status: "sent" });
  } finally {
    lock.releaseLock();
  }
}
