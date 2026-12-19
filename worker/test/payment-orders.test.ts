import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorker } from "../src/index.ts";
import {
  FirebaseCustomerTokenError,
  type FirebaseCustomerIdentity,
} from "../src/auth/firebase-customer.ts";
import {
  FirebaseAdminAuthenticationError,
  type FirebaseAdminIdentity,
} from "../src/auth/firebase-admin.ts";
import { customerPlans } from "../src/plans.ts";

const customer: FirebaseCustomerIdentity = {
  uid: "verified-customer-uid",
  email: "customer@example.invalid",
};
const testKeyId = "rzp_test_unit_key";
const testKeySecret = "unit-test-only-secret";
const testWebhookSecret = "unit-test-webhook-secret";
const idempotencyKey = "123e4567-e89b-42d3-a456-426614174000";

interface StoredPaymentOrder {
  id: string;
  idempotency_key: string;
  uid: string;
  plan_id: string;
  razorpay_order_id: string | null;
  amount_paise: number;
  currency: string;
  coupon_code?: string | null;
  plan_duration_months?: number;
  status: string;
  payment_status?: string;
  active_attempt?: number;
  updated_at: string;
}

interface StoredPaymentOrderResolution {
  id: string;
  payment_order_id: string;
  idempotency_key: string;
  razorpay_order_id: string;
  uid: string;
  plan_id: string;
  amount_paise: number;
  currency: string;
  provider_terminal_state: string;
  provider_evidence_reference: string;
  operator_uid: string;
  operator_role: string;
  resolved_at: string;
}

class MemoryPaymentDatabase {
  orders: StoredPaymentOrder[] = [];
  paymentRecords: Array<Record<string, unknown>> = [];
  entitlements: Array<Record<string, unknown>> = [];
  webhookEvents: Array<{ event_id: string; event_type: string }> = [];
  paymentOrderResolutions: StoredPaymentOrderResolution[] = [];
  failReserve = false;
  failStatusUpdate = false;
  failFinalUpdate = false;
  failRefundEntitlementUpdate = false;
  failRefundOrderUpdate = false;
  beforeFinalUpdate?: () => void;

  private normalizeOrder(order: StoredPaymentOrder): StoredPaymentOrder {
    return {
      ...order,
      coupon_code: order.coupon_code ?? null,
      plan_duration_months: order.plan_duration_months ?? 0,
      payment_status: order.payment_status ?? "uncertain",
      active_attempt: order.active_attempt ?? 0,
    };
  }

  prepare(query: string) {
    return {
      bind: (...values: (string | number | null)[]) => ({
        query,
        values,
        all: async <T>() => {
        if (query.includes("FROM customer_policy_current")) {
          return { results: [{ policy_digest: "a".repeat(64) }] as T[] };
        }
          if (query.includes("FROM customer_policy_consents")) {
            return { results: [{ id: "test-consent" }] as T[] };
          }
          if (query.includes("FROM subscription_plans")) {
            return {
              results: customerPlans.map((plan, index) => ({
                id: plan.id,
                name: plan.name,
                price_paise: plan.priceMinorUnits,
                duration_months: plan.durationMonths,
                max_players: plan.maxPlayers,
                penalty_cards_enabled: Number(plan.penaltyCardsEnabled),
                penalty_cards_restriction: plan.penaltyCardsRestriction,
                description: plan.description,
                features_json: JSON.stringify(plan.features ?? []),
                badge: plan.badge,
                active: 1,
                archived_at: null,
                display_order: index + 1,
                created_at: "2026-01-01",
              })) as T[],
            };
          }
          if (query.includes("FROM payment_order_resolutions")) {
            const [orderId] = values;
            return {
              results: this.paymentOrderResolutions
                .filter((resolution) => resolution.payment_order_id === orderId) as T[],
            };
          }
          if (query.includes("FROM payment_orders")
            && query.includes("active_attempt = 0")) {
            const [uid] = values;
            return {
              results: this.orders
                .filter((order) => order.uid === uid
                  && (order.active_attempt ?? 0) === 0
                  && (order.payment_status ?? "uncertain") === "uncertain")
                .map((order) => this.normalizeOrder(order)) as T[],
            };
          }
          return { results: [] as T[] };
        },
        first: async <T>() => {
          let row: StoredPaymentOrder | undefined;
          if (query.includes("WHERE idempotency_key = ?")) {
            row = this.orders.find((order) => order.idempotency_key === values[0]);
          } else if (query.includes("WHERE id = ?")) {
            row = this.orders.find((order) => order.id === values[0]);
          } else if (query.includes("active_attempt = 1")) {
            row = this.orders.find((order) => order.uid === values[0]
              && (order.active_attempt ?? 0) === 1);
          } else if (query.includes("razorpay_order_id = ?")) {
            const orderId = query.includes("uid = ? AND razorpay_order_id = ?")
              ? values[1]
              : values[0];
            const uid = query.includes("uid = ? AND razorpay_order_id = ?")
              ? values[0]
              : null;
            row = this.orders.find((order) => order.razorpay_order_id === orderId
              && (uid === null || order.uid === uid));
          }
          if (query.includes("FROM payment_order_resolutions")) {
            const resolution = this.paymentOrderResolutions.find(
              (item) => item.payment_order_id === values[0],
            );
            return resolution ? { ...resolution } as T : null;
          }
          if (query.includes("FROM payment_records")) {
            const record = this.paymentRecords.find(
              (item) => item.razorpay_payment_id === values[0],
            );
            return record ? { ...record } as T : null;
          }
          if (query.includes("FROM customer_entitlements")) {
            const [paymentId, uid, planId] = values;
            const entitlement = this.entitlements.find((item) => item.source_reference === paymentId
              && item.uid === uid
              && item.plan_id === planId
              && item.status === "active");
            return entitlement ? {
              id: String(entitlement.id),
              starts_at_ms: Number(entitlement.starts_at_ms),
              expires_at_ms: Number(entitlement.expires_at_ms),
            } as T : null;
          }
          if (query.includes("FROM webhook_events")) {
            const event = this.webhookEvents.find((item) => item.event_id === values[0]);
            return event ? { event_id: event.event_id, event_type: event.event_type } as T : null;
          }
          return row ? this.normalizeOrder(row) as T : null;
        },
        run: async () => {
          const reservationWhere = query.replace(/\s+/g, " ").includes(
            "WHERE id = ? AND uid = ? AND plan_id = ? AND amount_paise = ? AND currency = ?",
          );
          if (query.includes("INSERT INTO payment_orders")) {
            if (this.failReserve) {
              throw new Error("local D1 insert failure");
            }
            const [id, key, uid, planId, amount, currency, couponCode, durationMonths] = values;
            if (this.orders.some((order) => order.idempotency_key === key)) {
              throw new Error("unique idempotency key");
            }
            this.orders.push({
              id: String(id),
              idempotency_key: String(key),
              uid: String(uid),
              plan_id: String(planId),
              razorpay_order_id: null,
              amount_paise: Number(amount),
              currency: String(currency),
              coupon_code: couponCode === null ? null : String(couponCode),
              plan_duration_months: Number(durationMonths),
              status: "creating",
              payment_status: "uncertain",
              active_attempt: 1,
              updated_at: new Date().toISOString().replace("T", " ").slice(0, 19),
            });
            if (this.orders.filter((order) => order.uid === uid
              && order.active_attempt === 1).length > 1) {
              this.orders.pop();
              throw new Error("unique active attempt");
            }
            return { success: true, meta: { changes: 1 } };
          }

          if (query.includes("SET active_attempt = 1, payment_status = ?")) {
            const [paymentStatus, id, key, uid, planId, amount, currency] = values;
            const order = this.orders.find((item) => item.id === id
              && item.idempotency_key === key
              && item.uid === uid
              && item.plan_id === planId
              && item.amount_paise === amount
              && item.currency === currency
              && (item.active_attempt ?? 0) === 0
              && (item.payment_status ?? "uncertain") === "uncertain"
              && Date.parse(`${item.updated_at.replace(" ", "T")}Z`) <= Date.now() - 30_000);
            if (!order || this.orders.some((item) => item.uid === uid && item.active_attempt === 1)) {
              return { success: true, meta: { changes: 0 } };
            }
            order.active_attempt = 1;
            order.payment_status = String(paymentStatus);
            return { success: true, meta: { changes: 1 } };
          }

          if (query.includes("SET status = 'reconciling'")) {
            assert.equal(reservationWhere, true);
            const order = this.orders.find((item) => item.id === values[0]
              && item.uid === values[1]
              && item.plan_id === values[2]
              && item.amount_paise === values[3]
              && item.currency === values[4]
              && item.status === values[5]);
            if (!order || Date.parse(`${order.updated_at.replace(" ", "T")}Z`)
              > Date.now() - 30_000) {
              return { success: true, meta: { changes: 0 } };
            }
            order.status = "reconciling";
            order.updated_at = new Date().toISOString().replace("T", " ").slice(0, 19);
            return { success: true, meta: { changes: 1 } };
          }

          if (query.includes("SET status = ?, updated_at = datetime('now')")) {
            assert.equal(reservationWhere, true);
            if (this.failStatusUpdate) {
              throw new Error("local D1 status update failure");
            }
            const [nextStatus, orderId, uid, planId, amount, currency, expectedStatus] = values;
            const order = this.orders.find((item) => item.id === orderId
              && item.uid === uid
              && item.plan_id === planId
              && item.amount_paise === amount
              && item.currency === currency
              && item.status === expectedStatus);
            if (!order) {
              return { success: true, meta: { changes: 0 } };
            }
            order.status = String(nextStatus);
            order.updated_at = new Date().toISOString().replace("T", " ").slice(0, 19);
            return { success: true, meta: { changes: 1 } };
          }

          if (query.includes("SET razorpay_order_id = ?, status = ?")) {
            assert.equal(reservationWhere, true);
            if (this.failFinalUpdate) {
              throw new Error("local D1 final update failure");
            }
            this.beforeFinalUpdate?.();
            const [
              providerOrderId,
              nextStatus,
              paymentStatus,
              orderId,
              uid,
              planId,
              amount,
              currency,
              expectedStatus,
            ] = values;
            const order = this.orders.find((item) => item.id === orderId
              && item.uid === uid
              && item.plan_id === planId
              && item.amount_paise === amount
              && item.currency === currency
              && item.status === expectedStatus);
            if (!order) {
              return { success: true, meta: { changes: 0 } };
            }
            order.razorpay_order_id = String(providerOrderId);
            order.status = String(nextStatus);
            order.payment_status = String(paymentStatus);
            order.updated_at = new Date().toISOString().replace("T", " ").slice(0, 19);
            return { success: true, meta: { changes: 1 } };
          }

          if (query.includes("UPDATE payment_orders")
            && query.includes("SET active_attempt = 0, payment_status = 'expired'")) {
            const [id, uid, planId] = values;
            const order = this.orders.find((item) => item.id === id
              && item.uid === uid
              && item.plan_id === planId
              && item.active_attempt === 1
              && ["created", "failed"].includes(String(item.payment_status)));
            if (!order) {
              return { success: true, meta: { changes: 0 } };
            }
            order.payment_status = "expired";
            order.active_attempt = 0;
            order.updated_at = new Date().toISOString().replace("T", " ").slice(0, 19);
            return { success: true, meta: { changes: 1 } };
          }

          throw new Error("Unexpected payment-order SQL.");
        },
      }),
    };
  }

  async batch(statements: Array<{
    query: string;
    values: (string | number | null)[];
  }>) {
    const results = [];
    for (const statement of statements) {
      const { query, values } = statement;
      if (query.includes("INSERT INTO webhook_events")) {
        const [eventId, eventType] = values;
        const isRefundEvent = query.includes("payment_status = 'refunded'");
        const order = query.includes("SELECT")
          ? this.orders.find((item) => item.id === values[2]
            && item.idempotency_key === values[3]
            && item.uid === values[4]
            && item.plan_id === values[5]
            && item.amount_paise === values[6]
            && item.currency === values[7]
            && item.razorpay_order_id === values[8]
            && item.payment_status === (isRefundEvent ? "refunded" : "verified")
            && item.active_attempt === 0)
          : true;
        const record = query.includes("SELECT")
          ? this.paymentRecords.find((item) => item.razorpay_payment_id === values[9]
            && item.razorpay_order_id === values[10]
            && item.uid === values[11]
            && item.plan_id === values[12]
            && item.amount_paise === values[13]
            && item.currency === values[14]
            && item.status === (isRefundEvent ? "refunded" : "captured"))
          : true;
        const entitlement = query.includes("SELECT")
          ? isRefundEvent
            ? !this.entitlements.some((item) => item.source_reference === values[15]
              && item.uid === values[16]
              && item.plan_id === values[17]
              && item.status === "active")
            : this.entitlements.find((item) => item.source_reference === values[15]
              && item.uid === values[16]
              && item.plan_id === values[17]
              && item.status === "active")
          : true;
        const captureEntitlementMatches = !query.includes("starts_at_ms = ?")
          || this.entitlements.some((item) => item.source_reference === values[15]
            && item.uid === values[16]
            && item.plan_id === values[17]
            && item.status === "active"
            && item.starts_at_ms === values[18]
            && item.expires_at_ms === values[19]);
        if (order && record && entitlement && captureEntitlementMatches
          && !this.webhookEvents.some((event) => event.event_id === eventId)) {
          this.webhookEvents.push({ event_id: String(eventId), event_type: String(eventType) });
        }
        results.push({ success: true, meta: { changes: 1 } });
      } else if (query.includes("INSERT INTO payment_order_resolutions")) {
        const [
          id, paymentOrderId, idempotencyKey, razorpayOrderId, uid, planId,
          amount, currency, terminalState, evidenceReference, operatorUid, operatorRole,
        ] = values;
        const order = this.orders.find((item) => item.id === values[12]
          && item.idempotency_key === values[13]
          && item.razorpay_order_id === values[14]
          && item.uid === values[15]
          && item.plan_id === values[16]
          && item.amount_paise === values[17]
          && item.currency === values[18]
          && item.active_attempt === 1
          && ["created", "payment_pending", "failed", "uncertain"].includes(
            String(item.payment_status),
          ));
        const hasPaymentRecord = this.paymentRecords.some(
          (item) => item.razorpay_order_id === values[19],
        );
        if (order && !hasPaymentRecord
          && !this.paymentOrderResolutions.some((item) => item.payment_order_id === paymentOrderId)) {
          this.paymentOrderResolutions.push({
            id: String(id),
            payment_order_id: String(paymentOrderId),
            idempotency_key: String(idempotencyKey),
            razorpay_order_id: String(razorpayOrderId),
            uid: String(uid),
            plan_id: String(planId),
            amount_paise: Number(amount),
            currency: String(currency),
            provider_terminal_state: String(terminalState),
            provider_evidence_reference: String(evidenceReference),
            operator_uid: String(operatorUid),
            operator_role: String(operatorRole),
            resolved_at: new Date().toISOString().replace("T", " ").slice(0, 19),
          });
        }
        results.push({ success: true, meta: { changes: 1 } });
      } else if (query.includes("INSERT INTO payment_records")) {
        const [id, paymentId, orderId, uid, planId, amount, currency] = values;
        const existing = this.paymentRecords.find((record) => record.razorpay_payment_id === paymentId);
        const isRefund = query.includes("DO UPDATE SET status = 'refunded'");
        const order = query.includes("SELECT")
          ? this.orders.find((item) => item.id === values[7]
            && item.idempotency_key === values[8]
            && item.uid === values[9]
            && item.plan_id === values[10]
            && item.amount_paise === values[11]
            && item.currency === values[12]
            && item.razorpay_order_id === values[13]
            && (isRefund
              || (item.active_attempt === 1
                && !["refunded", "expired"].includes(String(item.payment_status)))))
          : true;
        const activeEntitlement = isRefund && this.entitlements.some((item) =>
          item.source_reference === values[14]
          && item.uid === values[15]
          && item.plan_id === values[16]
          && item.status === "active");
        const hasConflictingRecord = isRefund && existing
          && (existing.razorpay_order_id !== orderId
            || existing.uid !== uid
            || existing.plan_id !== planId
            || existing.amount_paise !== amount
            || existing.currency !== currency);
        if (!existing && order && !activeEntitlement) {
          this.paymentRecords.push({
            id,
            razorpay_payment_id: paymentId,
            razorpay_order_id: orderId,
            uid,
            plan_id: planId,
            amount_paise: amount,
            currency,
            status: query.includes("VALUES (?, ?, ?, ?, ?, ?, ?, 'refunded')")
              ? "refunded"
              : isRefund ? "refunded"
              : "captured",
          });
        } else if (query.includes("DO UPDATE SET status = 'refunded'")
          && order
          && !activeEntitlement
          && !hasConflictingRecord
          && existing.razorpay_order_id === orderId
          && existing.uid === uid
          && existing.plan_id === planId
          && existing.amount_paise === amount
          && existing.currency === currency) {
          existing.status = "refunded";
        }
        results.push({ success: true, meta: { changes: 1 } });
      } else if (query.includes("INSERT INTO customer_entitlements")) {
        const [
          id, uid, planId, startsAt, expiresAt, paymentId,
          expectedPaymentId, orderId, expectedUid, expectedPlanId, amount, currency,
        ] = values;
        const record = this.paymentRecords.find((item) => item.razorpay_payment_id === expectedPaymentId
          && item.razorpay_order_id === orderId
          && item.uid === expectedUid
          && item.plan_id === expectedPlanId
          && item.amount_paise === amount
          && item.currency === currency
          && item.status === "captured");
        const order = this.orders.find((item) => item.id === values[12]
          && item.idempotency_key === values[13]
          && item.uid === values[14]
          && item.plan_id === values[15]
          && item.amount_paise === values[16]
          && item.currency === values[17]
          && item.razorpay_order_id === values[18]
          && item.active_attempt === 1
          && !["refunded", "expired"].includes(String(item.payment_status)));
        if (record && order && !this.entitlements.some((item) => item.source === "razorpay"
          && item.source_reference === paymentId)) {
          this.entitlements.push({
            id,
            uid,
            plan_id: planId,
            status: "active",
            starts_at_ms: startsAt,
            expires_at_ms: expiresAt,
            source: "razorpay",
            source_reference: paymentId,
          });
        }
        results.push({ success: true, meta: { changes: 1 } });
      } else if (query.includes("UPDATE customer_entitlements")) {
        const [paymentId, uid, planId] = values;
        const isRefund = query.includes("AND EXISTS");
        const order = isRefund && this.orders.find((item) => item.id === values[3]
          && item.idempotency_key === values[4]
          && item.uid === values[5]
          && item.plan_id === values[6]
          && item.amount_paise === values[7]
          && item.currency === values[8]
          && item.razorpay_order_id === values[9]);
        const hasConflictingRecord = isRefund && this.paymentRecords.some((item) =>
          item.razorpay_payment_id === values[10]
          && (item.razorpay_order_id !== values[11]
            || item.uid !== values[12]
            || item.plan_id !== values[13]
            || item.amount_paise !== values[14]
            || item.currency !== values[15]));
        if (!this.failRefundEntitlementUpdate && (!isRefund || (order && !hasConflictingRecord))) {
          for (const entitlement of this.entitlements) {
            if (entitlement.source_reference === paymentId
            && entitlement.uid === uid
              && entitlement.plan_id === planId
              && entitlement.status === "active") {
              entitlement.status = "revoked";
            }
          }
        }
        results.push({ success: true, meta: { changes: 1 } });
      } else if (query.includes("UPDATE payment_orders")) {
        if (query.includes("SET status = 'expired', payment_status = 'expired'")) {
          const [
            id, idempotencyKey, razorpayOrderId, uid, planId, amount, currency,
          ] = values;
          const order = this.orders.find((item) => item.id === id
            && item.idempotency_key === idempotencyKey
            && item.razorpay_order_id === razorpayOrderId
            && item.uid === uid
            && item.plan_id === planId
            && item.amount_paise === amount
            && item.currency === currency
            && item.active_attempt === 1
            && ["created", "payment_pending", "failed", "uncertain"].includes(
              String(item.payment_status),
            ));
          const resolution = this.paymentOrderResolutions.find((item) => item.id === values[8]
            && item.payment_order_id === values[9]
            && item.idempotency_key === values[10]
            && item.razorpay_order_id === values[11]
            && item.uid === values[12]
            && item.plan_id === values[13]
            && item.amount_paise === values[14]
            && item.currency === values[15]
            && item.provider_terminal_state === values[16]
            && item.provider_evidence_reference === values[17]
            && item.operator_uid === values[18]
            && item.operator_role === values[19]);
          const hasPaymentRecord = this.paymentRecords.some(
            (item) => item.razorpay_order_id === values[7],
          );
          if (order && resolution && !hasPaymentRecord) {
            order.status = "expired";
            order.payment_status = "expired";
            order.active_attempt = 0;
          }
        } else if (query.includes("SET active_attempt = 0, payment_status = 'expired'")) {
          const [id, uid, planId] = values;
          const order = this.orders.find((item) => item.id === id
            && item.uid === uid
            && item.plan_id === planId
            && item.active_attempt === 1
            && ["created", "failed"].includes(String(item.payment_status)));
          if (order) {
            order.payment_status = "expired";
            order.active_attempt = 0;
            results.push({ success: true, meta: { changes: 1 } });
          } else {
            results.push({ success: true, meta: { changes: 0 } });
          }
          continue;
        } else if (query.includes("SET payment_status = 'verified'")) {
          const [id, key, uid, planId, amount, currency, orderId, paymentId] = values;
          const order = this.orders.find((item) => item.id === id
            && item.idempotency_key === key
            && item.uid === uid
            && item.plan_id === planId
            && item.amount_paise === amount
            && item.currency === currency
            && item.razorpay_order_id === orderId
            && item.active_attempt === 1);
          const record = this.paymentRecords.find((item) => item.razorpay_payment_id === paymentId
            && item.razorpay_order_id === values[8]
            && item.uid === values[9]
            && item.plan_id === values[10]
            && item.amount_paise === values[11]
            && item.currency === values[12]
            && item.status === "captured");
          const entitlement = this.entitlements.find((item) => item.source_reference === values[13]
            && item.uid === values[14]
            && item.plan_id === values[15]
            && item.status === "active"
            && item.starts_at_ms === values[16]
            && item.expires_at_ms === values[17]);
          if (order && record && entitlement) {
            order.payment_status = "verified";
            order.active_attempt = 0;
          }
        } else if (query.includes("SET payment_status = 'refunded'")) {
          const [id, key, uid, planId, amount, currency, orderId] = values;
          const payment = this.paymentRecords.find((item) => item.razorpay_payment_id === values[7]
            && item.razorpay_order_id === values[8]
            && item.uid === values[9]
            && item.plan_id === values[10]
            && item.amount_paise === values[11]
            && item.currency === values[12]
            && item.status === "refunded");
          const hasActiveEntitlement = this.entitlements.some((item) =>
            item.source_reference === values[13]
            && item.uid === values[14]
            && item.plan_id === values[15]
            && item.status === "active");
          const order = this.orders.find((item) => item.id === id
            && item.idempotency_key === key
            && item.uid === uid
            && item.plan_id === planId
            && item.amount_paise === amount
            && item.currency === currency
            && item.razorpay_order_id === orderId);
          if (order && payment && !hasActiveEntitlement && !this.failRefundOrderUpdate) {
            order.payment_status = "refunded";
            order.active_attempt = 0;
          }
        } else if (query.includes("SET payment_status = ?")) {
          const [status, id, key, uid, planId, amount, currency, orderId] = values;
          const order = this.orders.find((item) => item.id === id
            && item.idempotency_key === key
            && item.uid === uid
            && item.plan_id === planId
            && item.amount_paise === amount
            && item.currency === currency
            && item.razorpay_order_id === orderId
            && item.active_attempt === 1);
          if (order && !["verified", "refunded", "expired"].includes(String(order.payment_status))) {
            order.payment_status = String(status);
          }
        }
        results.push({ success: true, meta: { changes: 1 } });
      } else {
        throw new Error(`Unexpected batch SQL: ${query}`);
      }
    }
    return results;
  }
}

function makeRequest({
  body = { planId: "monthly" },
  authorization = "Bearer test-firebase-token",
  key = idempotencyKey,
}: {
  body?: unknown;
  authorization?: string | null;
  key?: string | null;
} = {}): Request {
  const headers = new Headers({
    "content-type": "application/json",
  });
  if (authorization) {
    headers.set("authorization", authorization);
  }
  if (key) {
    headers.set("idempotency-key", key);
  }
  return new Request("https://worker.local/v1/customer/payment-orders", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

function makeEnvironment(database: MemoryPaymentDatabase) {
  return {
    DB: database,
    RAZORPAY_KEY_ID: testKeyId,
    RAZORPAY_KEY_SECRET: testKeySecret,
    RAZORPAY_WEBHOOK_SECRET: testWebhookSecret,
  };
}

test("payment order creation rejects missing or invalid Firebase bearer tokens", async () => {
  let providerCalls = 0;
  const database = new MemoryPaymentDatabase();
  const worker = createWorker(async () => {
    throw new FirebaseCustomerTokenError();
  }, {
    fetchImpl: async () => {
      providerCalls += 1;
      return Response.json({});
    },
  });

  for (const request of [
    makeRequest({ authorization: null }),
    makeRequest({ authorization: "Bearer invalid-token" }),
  ]) {
    const response = await worker.fetch(request, makeEnvironment(database));
    assert.equal(response.status, 401);
  }

  assert.equal(providerCalls, 0);
  assert.equal(database.orders.length, 0);
});

test("unverified Firebase customers cannot create payment orders", async () => {
  let providerCalls = 0;
  const database = new MemoryPaymentDatabase();
  const worker = createWorker(async () => {
    throw new FirebaseCustomerTokenError();
  }, {
    fetchImpl: async () => {
      providerCalls += 1;
      return Response.json({});
    },
  });

  const response = await worker.fetch(makeRequest(), makeEnvironment(database));

  assert.equal(response.status, 401);
  assert.equal(providerCalls, 0);
  assert.equal(database.orders.length, 0);
});

test("payment order creation rejects invalid plans and client-supplied payment fields", async () => {
  let providerCalls = 0;
  const database = new MemoryPaymentDatabase();
  const worker = createWorker(async () => customer, {
    fetchImpl: async () => {
      providerCalls += 1;
      return Response.json({});
    },
  });

  const invalidPlan = await worker.fetch(
    makeRequest({ body: { planId: "not-a-plan" } }),
    makeEnvironment(database),
  );
  const manipulatedFields = await worker.fetch(
    makeRequest({
      body: {
        planId: "monthly",
        amount: 1,
        currency: "USD",
        durationMonths: 99,
        expiresAt: 0,
        uid: "attacker-uid",
        email: "attacker@example.invalid",
      },
      key: "223e4567-e89b-42d3-a456-426614174000",
    }),
    makeEnvironment(database),
  );

  assert.equal(invalidPlan.status, 400);
  assert.equal(manipulatedFields.status, 400);
  assert.equal(providerCalls, 0);
  assert.equal(database.orders.length, 0);
});

test("payment order creation requires a valid idempotency key", async () => {
  let providerCalls = 0;
  const database = new MemoryPaymentDatabase();
  const worker = createWorker(async () => customer, {
    fetchImpl: async () => {
      providerCalls += 1;
      return Response.json({});
    },
  });

  const response = await worker.fetch(
    makeRequest({ key: "not-a-uuid" }),
    makeEnvironment(database),
  );

  assert.equal(response.status, 400);
  assert.equal(providerCalls, 0);
  assert.equal(database.orders.length, 0);
});

test("payment orders use Worker plan prices and persist verified customer and order details", async () => {
  const database = new MemoryPaymentDatabase();
  const providerRequests: Array<{ url: string; options: RequestInit }> = [];
  let currentCustomer = customer;
  let nextOrder = 0;
  let nextId = 0;
  const worker = createWorker(async () => currentCustomer, {
    idGenerator: () => `internal-order-${++nextId}`,
    fetchImpl: async (input, options) => {
      const requestOptions = options ?? {};
      providerRequests.push({ url: String(input), options: requestOptions });
      const orderInput = JSON.parse(String(requestOptions.body));
      return Response.json({
        id: `order_test_${++nextOrder}`,
        receipt: orderInput.receipt,
        amount: orderInput.amount,
        currency: orderInput.currency,
        status: "created",
      });
    },
  });
  assert.deepEqual(customerPlans.map((plan) => [
    plan.id,
    plan.priceMinorUnits,
    plan.currency,
    plan.durationMonths,
  ]), [
    ["monthly", 8_900, "INR", 1],
    ["quarterly", 19_900, "INR", 3],
    ["yearly", 49_900, "INR", 12],
  ]);

  for (const [index, plan] of customerPlans.entries()) {
    currentCustomer = {
      uid: `verified-customer-${plan.id}`,
      email: customer.email,
    };
    const key = `323e4567-e89b-42d3-a456-${String(index + 1).padStart(12, "0")}`;
    const response = await worker.fetch(
      makeRequest({ body: { planId: plan.id }, key }),
      makeEnvironment(database),
    );
    const result = await response.json() as Record<string, unknown>;

    assert.equal(
      response.status,
      200,
      `${JSON.stringify(result)} order=${JSON.stringify(database.orders[0])}`,
    );
    assert.deepEqual(result, {
      orderId: `order_test_${index + 1}`,
      amount: plan.priceMinorUnits,
      currency: plan.currency,
      keyId: testKeyId,
    });
    assert.deepEqual(Object.keys(result).sort(), ["amount", "currency", "keyId", "orderId"]);

    const storedOrder = database.orders[index];
    assert.equal(storedOrder.uid, currentCustomer.uid);
    assert.equal(storedOrder.plan_id, plan.id);
    assert.equal(storedOrder.amount_paise, plan.priceMinorUnits);
    assert.equal(storedOrder.currency, plan.currency);
    assert.equal(storedOrder.razorpay_order_id, `order_test_${index + 1}`);
    assert.equal(storedOrder.status, "created");

    const providerRequest = providerRequests[index];
    assert.equal(providerRequest.url, "https://api.razorpay.com/v1/orders");
    assert.equal(providerRequest.options.method, "POST");
    assert.equal(
      new Headers(providerRequest.options.headers).get("authorization"),
      `Basic ${btoa(`${testKeyId}:${testKeySecret}`)}`,
    );
    assert.deepEqual(JSON.parse(String(providerRequest.options.body)), {
      amount: plan.priceMinorUnits,
      currency: plan.currency,
      receipt: storedOrder.id,
    });
    assert.equal(plan.durationMonths, [1, 3, 12][index]);
    assert.equal(JSON.stringify(result).includes(testKeySecret), false);
  }
});

test("duplicate idempotency keys reuse the existing order and reject conflicting identities or plans", async () => {
  const database = new MemoryPaymentDatabase();
  let providerCalls = 0;
  let currentCustomer = customer;
  const worker = createWorker(async () => currentCustomer, {
    fetchImpl: async (_input, options) => {
      providerCalls += 1;
      return Response.json({
        id: "order_test_duplicate",
        receipt: JSON.parse(String(options?.body)).receipt,
        amount: JSON.parse(String(options?.body)).amount,
        currency: "INR",
        status: "created",
      });
    },
  });

  const first = await worker.fetch(makeRequest(), makeEnvironment(database));
  const duplicate = await worker.fetch(makeRequest(), makeEnvironment(database));
  const conflictingPlan = await worker.fetch(
    makeRequest({ body: { planId: "yearly" } }),
    makeEnvironment(database),
  );
  currentCustomer = { uid: "different-customer", email: "different@example.invalid" };
  const conflictingCustomer = await worker.fetch(makeRequest(), makeEnvironment(database));

  assert.equal(first.status, 200);
  assert.equal(duplicate.status, 200);
  assert.deepEqual(await duplicate.json(), await first.json());
  assert.equal(conflictingPlan.status, 409);
  assert.equal(conflictingCustomer.status, 409);
  assert.equal(providerCalls, 1);
  assert.equal(database.orders.length, 1);
});

test("a conflicting plan is rejected before stale reservation recovery or provider calls", async () => {
  const database = new MemoryPaymentDatabase();
  database.orders.push({
    id: "stale-monthly-receipt",
    idempotency_key: idempotencyKey,
    uid: customer.uid,
    plan_id: "monthly",
    razorpay_order_id: null,
    amount_paise: 8_900,
    currency: "INR",
    status: "creating",
    updated_at: "2000-01-01 00:00:00",
  });
  let providerCalls = 0;
  const worker = createWorker(async () => customer, {
    fetchImpl: async () => {
      providerCalls += 1;
      return Response.json({});
    },
  });

  const response = await worker.fetch(
    makeRequest({ body: { planId: "yearly" } }),
    makeEnvironment(database),
  );
  const responseBody = await response.json() as { error: string };

  assert.equal(response.status, 409);
  assert.match(responseBody.error, /conflicts/i);
  assert.equal(providerCalls, 0);
  assert.equal(database.orders[0].status, "creating");
  assert.equal(database.orders[0].plan_id, "monthly");
  assert.equal(database.orders[0].amount_paise, 8_900);
});

test("stale reservations with mismatched stored amount or currency are rejected before recovery", async () => {
  const mutations: Array<(order: StoredPaymentOrder) => void> = [
    (order) => { order.amount_paise = 8_901; },
    (order) => { order.currency = "USD"; },
  ];

  for (const mutateOrder of mutations) {
    const database = new MemoryPaymentDatabase();
    database.orders.push({
      id: "stale-payment-receipt",
      idempotency_key: idempotencyKey,
      uid: customer.uid,
      plan_id: "monthly",
      razorpay_order_id: null,
      amount_paise: 8_900,
      currency: "INR",
      status: "creating",
      updated_at: "2000-01-01 00:00:00",
    });
    mutateOrder(database.orders[0]);
    let providerCalls = 0;
    const worker = createWorker(async () => customer, {
      fetchImpl: async () => {
        providerCalls += 1;
        return Response.json({});
      },
    });

    const response = await worker.fetch(makeRequest(), makeEnvironment(database));

    assert.equal(response.status, 409);
    assert.equal(providerCalls, 0);
    assert.equal(database.orders[0].status, "creating");
    assert.equal(database.orders[0].razorpay_order_id, null);
  }
});

test("a different authenticated customer is rejected before stale reservation recovery", async () => {
  const database = new MemoryPaymentDatabase();
  database.orders.push({
    id: "stale-customer-receipt",
    idempotency_key: idempotencyKey,
    uid: customer.uid,
    plan_id: "monthly",
    razorpay_order_id: null,
    amount_paise: 8_900,
    currency: "INR",
    status: "uncertain",
    updated_at: "2000-01-01 00:00:00",
  });
  let providerCalls = 0;
  const worker = createWorker(async () => ({
    uid: "different-customer",
    email: "different@example.invalid",
  }), {
    fetchImpl: async () => {
      providerCalls += 1;
      return Response.json({});
    },
  });

  const response = await worker.fetch(makeRequest(), makeEnvironment(database));

  assert.equal(response.status, 409);
  assert.equal(providerCalls, 0);
  assert.equal(database.orders[0].status, "uncertain");
  assert.equal(database.orders[0].uid, customer.uid);
});

test("D1 persistence rejects mutations to the original customer, plan, amount, or currency", async () => {
  const mutations: Array<(order: StoredPaymentOrder) => void> = [
    (order) => { order.uid = "changed-customer"; },
    (order) => { order.plan_id = "yearly"; },
    (order) => { order.amount_paise = 49_900; },
    (order) => { order.currency = "USD"; },
  ];

  for (const mutateOrder of mutations) {
    const database = new MemoryPaymentDatabase();
    database.beforeFinalUpdate = () => mutateOrder(database.orders[0]);
    const worker = createWorker(async () => customer, {
      fetchImpl: async (_input, options) => {
        const orderInput = JSON.parse(String(options?.body));
        return Response.json({
          id: "order_test_persistence_mismatch",
          receipt: orderInput.receipt,
          amount: orderInput.amount,
          currency: orderInput.currency,
          status: "created",
        });
      },
    });

    const response = await worker.fetch(makeRequest(), makeEnvironment(database));
    const responseText = await response.text();

    assert.equal(response.status, 503);
    assert.equal(responseText.includes("order_test_persistence_mismatch"), false);
    assert.equal(database.orders[0].razorpay_order_id, null);
    assert.equal(database.orders[0].status, "creating");
  }
});

test("concurrent requests with one idempotency key cannot create multiple Razorpay orders", async () => {
  const database = new MemoryPaymentDatabase();
  let providerCalls = 0;
  const worker = createWorker(async () => customer, {
    fetchImpl: async (_input, options) => {
      providerCalls += 1;
      return Response.json({
        id: "order_test_concurrent",
        receipt: JSON.parse(String(options?.body)).receipt,
        amount: JSON.parse(String(options?.body)).amount,
        currency: "INR",
        status: "created",
      });
    },
  });

  const responses = await Promise.all([
    worker.fetch(makeRequest(), makeEnvironment(database)),
    worker.fetch(makeRequest(), makeEnvironment(database)),
  ]);
  const statuses = responses.map((response) => response.status).sort();

  assert.deepEqual(statuses, [200, 409]);
  assert.equal(providerCalls, 1);
  assert.equal(database.orders.length, 1);
});

test("a stale creating reservation is reconciled by its stable receipt without creating another order", async () => {
  const database = new MemoryPaymentDatabase();
  database.orders.push({
    id: "stable-receipt-id",
    idempotency_key: idempotencyKey,
    uid: customer.uid,
    plan_id: "monthly",
    razorpay_order_id: null,
    amount_paise: 8_900,
    currency: "INR",
    status: "creating",
    updated_at: "2000-01-01 00:00:00",
  });
  let lookupCalls = 0;
  let createCalls = 0;
  const worker = createWorker(async () => customer, {
    fetchImpl: async (input, options) => {
      if (options?.method === "GET") {
        lookupCalls += 1;
        const receipt = new URL(String(input)).searchParams.get("receipt");
        return Response.json({
          items: [{
            id: "order_test_recovered",
            receipt,
            amount: 8_900,
            currency: "INR",
            status: "created",
          }],
        });
      }
      createCalls += 1;
      return Response.json({});
    },
  });

  const response = await worker.fetch(makeRequest(), makeEnvironment(database));
  const result = await response.json() as { orderId: string };

  assert.equal(
    response.status,
    200,
    `${JSON.stringify(result)} order=${JSON.stringify(database.orders[0])}`,
  );
  assert.equal(result.orderId, "order_test_recovered");
  assert.equal(lookupCalls, 1);
  assert.equal(createCalls, 0);
  assert.equal(database.orders[0].status, "created");
  assert.equal(database.orders[0].razorpay_order_id, "order_test_recovered");
});

test("a stale uncertain reservation retries with the same receipt after reconciling no provider order", async () => {
  const database = new MemoryPaymentDatabase();
  const requestBodies: Array<Record<string, unknown>> = [];
  let fetchCalls = 0;
  const worker = createWorker(async () => customer, {
    fetchImpl: async (input, options) => {
      fetchCalls += 1;
      if (options?.method === "GET") {
        return Response.json({ items: [] });
      }
      const body = JSON.parse(String(options?.body)) as Record<string, unknown>;
      requestBodies.push(body);
      if (requestBodies.length === 1) {
        throw new Error("provider outcome unknown");
      }
      return Response.json({
        id: "order_test_after_retry",
        receipt: body.receipt,
        amount: body.amount,
        currency: body.currency,
        status: "created",
      });
    },
  });

  const initialResponse = await worker.fetch(makeRequest(), makeEnvironment(database));
  assert.equal(initialResponse.status, 503);
  assert.equal(database.orders[0].status, "uncertain");
  database.orders[0].updated_at = "2000-01-01 00:00:00";

  const retryResponse = await worker.fetch(makeRequest(), makeEnvironment(database));
  const retryBody = await retryResponse.json() as { orderId: string };

  assert.equal(retryResponse.status, 200);
  assert.equal(retryBody.orderId, "order_test_after_retry");
  assert.equal(fetchCalls, 3);
  assert.equal(requestBodies.length, 2);
  assert.equal(requestBodies[0].receipt, requestBodies[1].receipt);
  assert.equal(database.orders[0].status, "created");
});

test("multiple or mismatched receipt lookup results are not adopted or recreated", async () => {
  const lookupResponses: unknown[] = [
    {
      items: [
        { id: "order_test_first", receipt: "lookup-result-receipt", amount: 8_900, currency: "INR", status: "created" },
        { id: "order_test_second", receipt: "lookup-result-receipt", amount: 8_900, currency: "INR", status: "created" },
      ],
    },
    {
      items: [{ id: "order_test_wrong_amount", receipt: "lookup-result-receipt", amount: 19_900, currency: "INR", status: "created" }],
    },
    {
      items: [{ id: "order_test_wrong_currency", receipt: "lookup-result-receipt", amount: 8_900, currency: "USD", status: "created" }],
    },
  ];

  for (const lookupResponse of lookupResponses) {
    const database = new MemoryPaymentDatabase();
    database.orders.push({
      id: "lookup-result-receipt",
      idempotency_key: idempotencyKey,
      uid: customer.uid,
      plan_id: "monthly",
      razorpay_order_id: null,
      amount_paise: 8_900,
      currency: "INR",
      status: "uncertain",
      updated_at: "2000-01-01 00:00:00",
    });
    let providerCreates = 0;
    const worker = createWorker(async () => customer, {
      fetchImpl: async (_input, options) => {
        if (options?.method === "GET") {
          return Response.json(lookupResponse);
        }
        providerCreates += 1;
        return Response.json({});
      },
    });

    const response = await worker.fetch(makeRequest(), makeEnvironment(database));
    const responseBody = await response.text();

    assert.equal(response.status, 503);
    assert.equal(responseBody.includes("order_test_"), false);
    assert.equal(providerCreates, 0);
    assert.equal(database.orders[0].status, "uncertain");
    assert.equal(database.orders[0].razorpay_order_id, null);
  }
});

test("a receipt lookup for another receipt is ignored before creating the reserved receipt", async () => {
  const database = new MemoryPaymentDatabase();
  database.orders.push({
    id: "expected-receipt-only",
    idempotency_key: idempotencyKey,
    uid: customer.uid,
    plan_id: "monthly",
    razorpay_order_id: null,
    amount_paise: 8_900,
    currency: "INR",
    status: "uncertain",
    updated_at: "2000-01-01 00:00:00",
  });
  let providerCreates = 0;
  const worker = createWorker(async () => customer, {
    fetchImpl: async (input, options) => {
      if (options?.method === "GET") {
        return Response.json({
          items: [{
            id: "order_test_different_receipt",
            receipt: "different-receipt",
            amount: 8_900,
            currency: "INR",
            status: "created",
          }],
        });
      }
      providerCreates += 1;
      const body = JSON.parse(String(options?.body));
      return Response.json({
        id: "order_test_expected_receipt",
        receipt: body.receipt,
        amount: body.amount,
        currency: body.currency,
        status: "created",
      });
    },
  });

  const response = await worker.fetch(makeRequest(), makeEnvironment(database));
  const responseBody = await response.json() as { orderId: string };

  assert.equal(response.status, 200);
  assert.equal(responseBody.orderId, "order_test_expected_receipt");
  assert.equal(providerCreates, 1);
  assert.equal(database.orders[0].razorpay_order_id, "order_test_expected_receipt");
});

test("non-created receipt lookup statuses remain unresolved and return no order ID", async () => {
  for (const status of ["attempted", "paid"]) {
    const database = new MemoryPaymentDatabase();
    database.orders.push({
      id: "non-created-status-receipt",
      idempotency_key: idempotencyKey,
      uid: customer.uid,
      plan_id: "monthly",
      razorpay_order_id: null,
      amount_paise: 8_900,
      currency: "INR",
      status: "uncertain",
      updated_at: "2000-01-01 00:00:00",
    });
    let providerCreates = 0;
    const worker = createWorker(async () => customer, {
      fetchImpl: async (input, options) => {
        if (options?.method === "GET") {
          const receipt = new URL(String(input)).searchParams.get("receipt");
          return Response.json({
            items: [{
              id: `order_test_${status}`,
              receipt,
              amount: 8_900,
              currency: "INR",
              status,
            }],
          });
        }
        providerCreates += 1;
        return Response.json({});
      },
    });

    const response = await worker.fetch(makeRequest(), makeEnvironment(database));
    const responseBody = await response.text();

    assert.equal(response.status, 409);
    assert.equal(responseBody.includes(`order_test_${status}`), false);
    assert.equal(providerCreates, 0);
    assert.equal(database.orders[0].status, "unresolved");
    assert.equal(database.orders[0].razorpay_order_id, `order_test_${status}`);
  }
});

test("an unavailable receipt lookup prevents a second provider create", async () => {
  const database = new MemoryPaymentDatabase();
  database.orders.push({
    id: "uncertain-receipt",
    idempotency_key: idempotencyKey,
    uid: customer.uid,
    plan_id: "monthly",
    razorpay_order_id: null,
    amount_paise: 8_900,
    currency: "INR",
    status: "uncertain",
    updated_at: "2000-01-01 00:00:00",
  });
  let createCalls = 0;
  const worker = createWorker(async () => customer, {
    fetchImpl: async (_input, options) => {
      if (options?.method === "GET") {
        throw new Error("provider lookup unavailable");
      }
      createCalls += 1;
      return Response.json({});
    },
  });

  const response = await worker.fetch(makeRequest(), makeEnvironment(database));

  assert.equal(response.status, 503);
  assert.equal(createCalls, 0);
  assert.equal(database.orders[0].status, "uncertain");
});

test("concurrent retries can claim a stale reservation only once", async () => {
  const database = new MemoryPaymentDatabase();
  database.orders.push({
    id: "stale-concurrent-receipt",
    idempotency_key: idempotencyKey,
    uid: customer.uid,
    plan_id: "monthly",
    razorpay_order_id: null,
    amount_paise: 8_900,
    currency: "INR",
    status: "uncertain",
    updated_at: "2000-01-01 00:00:00",
  });
  let lookupCalls = 0;
  let createCalls = 0;
  const worker = createWorker(async () => customer, {
    fetchImpl: async (input, options) => {
      if (options?.method === "GET") {
        lookupCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 5));
        const receipt = new URL(String(input)).searchParams.get("receipt");
        return Response.json({
          items: [{
            id: "order_test_concurrent_recovery",
            receipt,
            amount: 8_900,
            currency: "INR",
            status: "created",
          }],
        });
      }
      createCalls += 1;
      return Response.json({});
    },
  });

  const responses = await Promise.all([
    worker.fetch(makeRequest(), makeEnvironment(database)),
    worker.fetch(makeRequest(), makeEnvironment(database)),
  ]);
  const statuses = responses.map((response) => response.status).sort();

  assert.deepEqual(statuses, [200, 409]);
  assert.equal(lookupCalls, 1);
  assert.equal(createCalls, 0);
  assert.equal(database.orders[0].status, "created");
});

test("Razorpay network failures fail closed without leaking provider details", async () => {
  const database = new MemoryPaymentDatabase();
  let providerCalls = 0;
  const worker = createWorker(async () => customer, {
    fetchImpl: async () => {
      providerCalls += 1;
      throw new Error(testKeySecret);
    },
  });

  const response = await worker.fetch(makeRequest(), makeEnvironment(database));
  const responseText = await response.text();
  const retryResponse = await worker.fetch(makeRequest(), makeEnvironment(database));

  assert.equal(response.status, 503);
  assert.equal(retryResponse.status, 409);
  assert.equal(responseText.includes(testKeySecret), false);
  assert.equal(responseText.includes("rzp_test_unit_key"), false);
  assert.equal(providerCalls, 1);
  assert.equal(database.orders[0].status, "uncertain");
  assert.equal(database.orders[0].razorpay_order_id, null);
});

test("Razorpay API errors fail closed without exposing the provider response", async () => {
  const database = new MemoryPaymentDatabase();
  const worker = createWorker(async () => customer, {
    fetchImpl: async () => Response.json({
      error: { description: testKeySecret },
    }, { status: 500 }),
  });

  const response = await worker.fetch(makeRequest(), makeEnvironment(database));
  const responseText = await response.text();

  assert.equal(response.status, 503);
  assert.equal(responseText.includes(testKeySecret), false);
  assert.equal(database.orders[0].status, "uncertain");
  assert.equal(database.orders[0].razorpay_order_id, null);
});

test("D1 reservation failures do not call Razorpay or expose credentials in logs", async () => {
  const database = new MemoryPaymentDatabase();
  database.failReserve = true;
  let providerCalls = 0;
  const originalError = console.error;
  const loggedMessages: string[] = [];
  console.error = (...values: unknown[]) => {
    loggedMessages.push(values.map(String).join(" "));
  };

  try {
    const worker = createWorker(async () => customer, {
      fetchImpl: async () => {
        providerCalls += 1;
        return Response.json({});
      },
    });
    const response = await worker.fetch(makeRequest(), makeEnvironment(database));
    const responseText = await response.text();

    assert.equal(response.status, 503);
    assert.equal(responseText.includes(testKeySecret), false);
    assert.equal(providerCalls, 0);
    assert.equal(loggedMessages.join(" ").includes(testKeySecret), false);
    assert.equal(loggedMessages.join(" ").includes(testKeyId), false);
  } finally {
    console.error = originalError;
  }
});

test("a D1 reservation status-update failure stays recoverable and does not expose errors", async () => {
  const database = new MemoryPaymentDatabase();
  database.failStatusUpdate = true;
  const originalError = console.error;
  const loggedMessages: string[] = [];
  let providerCreates = 0;
  let lookups = 0;
  console.error = (...values: unknown[]) => {
    loggedMessages.push(values.map(String).join(" "));
  };

  try {
    const worker = createWorker(async () => customer, {
      fetchImpl: async (input, options) => {
        if (options?.method === "GET") {
          lookups += 1;
          const receipt = new URL(String(input)).searchParams.get("receipt");
          return Response.json({
            items: [{
              id: "order_test_after_status_update_failure",
              receipt,
              amount: 8_900,
              currency: "INR",
              status: "created",
            }],
          });
        }
        providerCreates += 1;
        throw new Error(testKeySecret);
      },
    });

    const firstResponse = await worker.fetch(makeRequest(), makeEnvironment(database));
    const firstBody = await firstResponse.text();
    assert.equal(firstResponse.status, 503);
    assert.equal(firstBody.includes(testKeySecret), false);
    assert.equal(database.orders[0].status, "creating");
    assert.equal(providerCreates, 1);

    database.failStatusUpdate = false;
    database.orders[0].updated_at = "2000-01-01 00:00:00";
    const retryResponse = await worker.fetch(makeRequest(), makeEnvironment(database));
    const retryBody = await retryResponse.json() as { orderId: string };

    assert.equal(retryResponse.status, 200);
    assert.equal(retryBody.orderId, "order_test_after_status_update_failure");
    assert.equal(lookups, 1);
    assert.equal(providerCreates, 1);
    assert.equal(loggedMessages.join(" ").includes(testKeySecret), false);
    assert.equal(loggedMessages.join(" ").includes(testKeyId), false);
  } finally {
    console.error = originalError;
  }
});

test("D1 reservation status-update failure remains recoverable without exposing provider details", async () => {
  const database = new MemoryPaymentDatabase();
  database.failStatusUpdate = true;
  const originalError = console.error;
  const loggedMessages: string[] = [];
  let providerCreates = 0;
  let lookups = 0;
  console.error = (...values: unknown[]) => {
    loggedMessages.push(values.map(String).join(" "));
  };

  try {
    const worker = createWorker(async () => customer, {
      fetchImpl: async (input, options) => {
        if (options?.method === "GET") {
          lookups += 1;
          const receipt = new URL(String(input)).searchParams.get("receipt");
          return Response.json({
            items: [{
              id: "order_test_status_update_recovery",
              receipt,
              amount: 8_900,
              currency: "INR",
              status: "created",
            }],
          });
        }
        providerCreates += 1;
        throw new Error(testKeySecret);
      },
    });

    const firstResponse = await worker.fetch(makeRequest(), makeEnvironment(database));
    const firstBody = await firstResponse.text();
    assert.equal(firstResponse.status, 503);
    assert.equal(firstBody.includes(testKeySecret), false);
    assert.equal(database.orders[0].status, "creating");
    assert.equal(providerCreates, 1);

    database.failStatusUpdate = false;
    database.orders[0].updated_at = "2000-01-01 00:00:00";
    const retryResponse = await worker.fetch(makeRequest(), makeEnvironment(database));
    const retryBody = await retryResponse.json() as { orderId: string };

    assert.equal(retryResponse.status, 200);
    assert.equal(retryBody.orderId, "order_test_status_update_recovery");
    assert.equal(lookups, 1);
    assert.equal(providerCreates, 1);
    assert.equal(loggedMessages.join(" ").includes(testKeySecret), false);
    assert.equal(loggedMessages.join(" ").includes(testKeyId), false);
  } finally {
    console.error = originalError;
  }
});

test("failure to persist the provider order is recovered by receipt lookup before returning its ID", async () => {
  const database = new MemoryPaymentDatabase();
  database.failFinalUpdate = true;
  const originalError = console.error;
  const loggedMessages: string[] = [];
  let providerCreates = 0;
  console.error = (...values: unknown[]) => {
    loggedMessages.push(values.map(String).join(" "));
  };

  try {
    const worker = createWorker(async () => customer, {
      fetchImpl: async (input, options) => {
        if (options?.method === "GET") {
          const receipt = new URL(String(input)).searchParams.get("receipt");
          return Response.json({
            items: [{
              id: "order_test_not_persisted",
              receipt,
              amount: 8_900,
              currency: "INR",
              status: "created",
            }],
          });
        }
        providerCreates += 1;
        const orderInput = JSON.parse(String(options?.body));
        return Response.json({
          id: "order_test_not_persisted",
          receipt: orderInput.receipt,
          amount: 8_900,
          currency: "INR",
          status: "created",
        });
      },
    });
    const response = await worker.fetch(makeRequest(), makeEnvironment(database));
    const responseText = await response.text();

    assert.equal(response.status, 503);
    assert.equal(responseText.includes(testKeySecret), false);
    assert.equal(responseText.includes("order_test_not_persisted"), false);
    assert.equal(loggedMessages.join(" ").includes(testKeySecret), false);
    assert.equal(database.orders[0].status, "creating");

    database.orders[0].updated_at = "2000-01-01 00:00:00";
    database.failFinalUpdate = false;
    const recoveredResponse = await worker.fetch(makeRequest(), makeEnvironment(database));
    const recoveredBody = await recoveredResponse.json();

    assert.equal(recoveredResponse.status, 200);
    assert.equal((recoveredBody as { orderId: string }).orderId, "order_test_not_persisted");
    assert.equal(database.orders[0].status, "created");
    assert.equal(database.orders[0].razorpay_order_id, "order_test_not_persisted");
    assert.equal(providerCreates, 1);
  } finally {
    console.error = originalError;
  }
});

test("missing or non-Test-Mode credentials fail closed before creating an order", async () => {
  const database = new MemoryPaymentDatabase();
  let providerCalls = 0;
  const worker = createWorker(async () => customer, {
    fetchImpl: async () => {
      providerCalls += 1;
      return Response.json({});
    },
  });

  const missingSecret = await worker.fetch(makeRequest(), {
    ...makeEnvironment(database),
    RAZORPAY_KEY_SECRET: "",
  });
  const liveKeyId = await worker.fetch(makeRequest({
    key: "423e4567-e89b-42d3-a456-426614174000",
  }), {
    ...makeEnvironment(database),
    RAZORPAY_KEY_ID: "rzp_live_not-used",
  });

  assert.equal(missingSecret.status, 503);
  assert.equal(liveKeyId.status, 503);
  assert.equal(providerCalls, 0);
  assert.equal(database.orders.length, 0);
});

async function signHmac(secret: string, value: string | Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const message = typeof value === "string" ? new TextEncoder().encode(value) : value;
  const buffer = new ArrayBuffer(message.byteLength);
  new Uint8Array(buffer).set(message);
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, buffer));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function seedActivePaymentOrder(
  database: MemoryPaymentDatabase,
  overrides: Partial<StoredPaymentOrder> = {},
): StoredPaymentOrder {
  const order: StoredPaymentOrder = {
    id: "internal-active-order",
    idempotency_key: idempotencyKey,
    uid: customer.uid,
    plan_id: "monthly",
    razorpay_order_id: "order_test_active",
    amount_paise: 8_900,
    currency: "INR",
    status: "created",
    payment_status: "created",
    active_attempt: 1,
    updated_at: "2026-01-01 00:00:00",
    ...overrides,
  };
  database.orders.push(order);
  return order;
}

function makeStatusRequest(uid = customer.uid): Request {
  return new Request("https://worker.local/v1/customer/payment-orders/status", {
    method: "GET",
    headers: { authorization: `Bearer ${uid}` },
  });
}

function makeVerificationRequest(
  orderId: string,
  paymentId: string,
  signature: string,
  uid = customer.uid,
): Request {
  return new Request("https://worker.local/v1/customer/payment-verifications", {
    method: "POST",
    headers: {
      authorization: `Bearer ${uid}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ orderId, paymentId, signature }),
  });
}

function makeWebhookRequest(
  payload: unknown,
  eventId: string,
  secret = testWebhookSecret,
): Promise<Request> {
  return (async () => {
    const body = new TextEncoder().encode(JSON.stringify(payload));
    const signature = await signHmac(secret, body);
    return new Request("https://worker.local/v1/webhooks/razorpay", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-razorpay-event-id": eventId,
        "x-razorpay-signature": signature,
      },
      body,
    });
  })();
}

function makePaymentOrderResolutionRequest(
  method: "GET" | "POST",
  paymentOrderId: string,
  body?: unknown,
  authorization = "Bearer verified-admin-token",
): Request {
  const headers = new Headers({ authorization });
  if (method === "POST") {
    headers.set("content-type", "application/json");
  }
  return new Request(
    `https://worker.local/v1/admin/payment-orders/${paymentOrderId}/${method === "POST" ? "resolve" : "resolutions"}`,
    {
      method,
      headers,
      ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
    },
  );
}

function makeCapturedPaymentPayload(
  event: "payment.captured" = "payment.captured",
  eventCreatedAtSeconds: unknown = Date.UTC(2026, 0, 15) / 1_000,
) {
  return {
    event,
    created_at: eventCreatedAtSeconds,
    payload: {
      payment: {
        entity: {
          id: "pay_test_captured",
          order_id: "order_test_active",
          amount: 8_900,
          currency: "INR",
          status: "captured",
          captured: true,
        },
      },
    },
  };
}

test("status lookup returns no attempt without Razorpay credentials when no order exists", async () => {
  const database = new MemoryPaymentDatabase();
  const worker = createWorker(async () => customer);

  const response = await worker.fetch(makeStatusRequest(), { DB: database });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { attempt: null });
});

test("status reconciliation fails closed without Razorpay credentials for an active order", async () => {
  const database = new MemoryPaymentDatabase();
  seedActivePaymentOrder(database);
  let providerCalls = 0;
  const worker = createWorker(async () => customer, {
    fetchImpl: async () => {
      providerCalls += 1;
      return Response.json({});
    },
  });

  const response = await worker.fetch(makeStatusRequest(), { DB: database });

  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    error: "Razorpay Test Mode credentials are not configured for this Worker.",
    code: "razorpay-test-credentials-missing",
  });
  assert.equal(providerCalls, 0);
});

test("status reconciliation does not grant from captured payment data without a capture-event timestamp", async () => {
  const database = new MemoryPaymentDatabase();
  seedActivePaymentOrder(database);
  const providerCalls: string[] = [];
  const worker = createWorker(async (request) => ({
    uid: request.headers.get("authorization")?.replace("Bearer ", "") ?? customer.uid,
    email: customer.email,
  }), {
    now: () => Date.UTC(2026, 0, 15),
    idGenerator: (() => {
      let next = 0;
      return () => `lifecycle-id-${++next}`;
    })(),
    fetchImpl: async (input) => {
      const url = String(input);
      providerCalls.push(url);
      if (url.endsWith("/orders/order_test_active")) {
        return Response.json({
          id: "order_test_active",
          receipt: "internal-active-order",
          amount: 8_900,
          amount_paid: 8_900,
          currency: "INR",
          status: "paid",
        });
      }
      if (url.includes("/orders/order_test_active/payments")) {
        return Response.json({
          count: 1,
          items: [{
            id: "pay_test_captured",
            order_id: "order_test_active",
            amount: 8_900,
            currency: "INR",
            status: "captured",
            captured: true,
          }],
        });
      }
      throw new Error("Unexpected provider URL.");
    },
  });

  const otherCustomer = await worker.fetch(makeStatusRequest("different-uid"), makeEnvironment(database));
  assert.equal(otherCustomer.status, 200);
  assert.deepEqual(await otherCustomer.json(), { attempt: null });
  assert.equal(providerCalls.length, 0);

  const response = await worker.fetch(makeStatusRequest(), makeEnvironment(database));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    attempt: {
      planId: "monthly",
      orderId: "order_test_active",
      amount: 8_900,
      currency: "INR",
      status: "uncertain",
    },
  });
  assert.equal(providerCalls.length, 2);
  assert.equal(database.orders[0].payment_status, "created");
  assert.equal(database.orders[0].active_attempt, 1);
  assert.equal(database.paymentRecords.length, 0);
  assert.equal(database.entitlements.length, 0);
});

test("Checkout verification does not grant until a signed capture event supplies the provider timestamp", async () => {
  const database = new MemoryPaymentDatabase();
  seedActivePaymentOrder(database);
  let providerCalls = 0;
  const worker = createWorker(async () => customer, {
    now: () => Date.UTC(2026, 0, 15),
    idGenerator: (() => {
      let next = 0;
      return () => `verification-id-${++next}`;
    })(),
    fetchImpl: async () => {
      providerCalls += 1;
      return Response.json({
        id: "pay_test_captured",
        order_id: "order_test_active",
        amount: 8_900,
        currency: "INR",
        status: "captured",
        captured: true,
      });
    },
  });

  const invalid = await worker.fetch(
    makeVerificationRequest("order_test_active", "pay_test_captured", "0".repeat(64)),
    makeEnvironment(database),
  );
  assert.equal(invalid.status, 400);
  assert.equal(providerCalls, 0);
  assert.equal(database.entitlements.length, 0);

  const signature = await signHmac(
    testKeySecret,
    "order_test_active|pay_test_captured",
  );
  const response = await worker.fetch(
    makeVerificationRequest("order_test_active", "pay_test_captured", signature),
    makeEnvironment(database),
  );
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { error: "Payment could not be confirmed." });
  assert.equal(providerCalls, 1);
  assert.equal(database.paymentRecords.length, 0);
  assert.equal(database.entitlements.length, 0);

  const duplicate = await worker.fetch(
    makeVerificationRequest("order_test_active", "pay_test_captured", signature),
    makeEnvironment(database),
  );
  assert.equal(duplicate.status, 409);
  assert.equal(providerCalls, 2);
  assert.equal(database.paymentRecords.length, 0);
  assert.equal(database.entitlements.length, 0);
});

test("signed webhook capture is idempotent and agrees with payment verification", async () => {
  const database = new MemoryPaymentDatabase();
  seedActivePaymentOrder(database);
  const worker = createWorker(async () => customer, {
    idGenerator: (() => {
      let next = 0;
      return () => `webhook-id-${++next}`;
    })(),
    now: () => Date.UTC(2026, 1, 1),
    fetchImpl: async (input) => {
      assert.equal(String(input), "https://api.razorpay.com/v1/payments/pay_test_captured");
      return Response.json({
        id: "pay_test_captured",
        order_id: "order_test_active",
        amount: 8_900,
        currency: "INR",
        status: "captured",
        captured: true,
      });
    },
  });

  const captureRequest = await makeWebhookRequest(
    makeCapturedPaymentPayload(),
    "evt_capture_1",
  );
  const checkoutSignature = await signHmac(
    testKeySecret,
    "order_test_active|pay_test_captured",
  );
  const checkoutBeforeCaptureEvent = await worker.fetch(
    makeVerificationRequest(
      "order_test_active",
      "pay_test_captured",
      checkoutSignature,
    ),
    makeEnvironment(database),
  );
  assert.equal(checkoutBeforeCaptureEvent.status, 409);
  assert.equal(database.paymentRecords.length, 0);
  assert.equal(database.entitlements.length, 0);

  const captureResponse = await worker.fetch(captureRequest, makeEnvironment(database));
  assert.equal(captureResponse.status, 200);
  assert.equal(database.entitlements[0].status, "active");
  assert.equal(database.entitlements[0].starts_at_ms, Date.UTC(2026, 0, 15));
  assert.equal(database.entitlements[0].expires_at_ms, Date.UTC(2026, 1, 15));
  assert.equal(database.orders[0].payment_status, "verified");
  assert.equal(database.orders[0].active_attempt, 0);

  const checkoutResponse = await worker.fetch(
    makeVerificationRequest(
      "order_test_active",
      "pay_test_captured",
      checkoutSignature,
    ),
    makeEnvironment(database),
  );
  assert.equal(checkoutResponse.status, 200);
  assert.deepEqual(await checkoutResponse.json(), { status: "verified" });
  assert.equal(database.entitlements[0].starts_at_ms, Date.UTC(2026, 0, 15));
  assert.equal(database.entitlements[0].expires_at_ms, Date.UTC(2026, 1, 15));

  const duplicateResponse = await worker.fetch(
    await makeWebhookRequest(makeCapturedPaymentPayload(), "evt_capture_1"),
    makeEnvironment(database),
  );
  assert.equal(duplicateResponse.status, 200);
  assert.deepEqual(await duplicateResponse.json(), { received: true, duplicate: true });
  assert.equal(database.paymentRecords.length, 1);
  assert.equal(database.entitlements.length, 1);

  const duplicateEventIdResponse = await worker.fetch(
    await makeWebhookRequest(makeCapturedPaymentPayload(), "evt_capture_1"),
    makeEnvironment(database),
  );
  assert.equal(duplicateEventIdResponse.status, 200);
  assert.deepEqual(await duplicateEventIdResponse.json(), {
    received: true,
    duplicate: true,
  });
  assert.equal(database.entitlements[0].starts_at_ms, Date.UTC(2026, 0, 15));
  assert.equal(database.entitlements[0].expires_at_ms, Date.UTC(2026, 1, 15));

  const duplicatePaymentResponse = await worker.fetch(
    await makeWebhookRequest(makeCapturedPaymentPayload(), "evt_capture_2"),
    makeEnvironment(database),
  );
  assert.equal(duplicatePaymentResponse.status, 200);
  assert.equal(database.entitlements.length, 1);
  assert.equal(database.entitlements[0].starts_at_ms, Date.UTC(2026, 0, 15));
  assert.equal(database.entitlements[0].expires_at_ms, Date.UTC(2026, 1, 15));
});

test("captured webhook requires a valid signed provider event timestamp", async () => {
  const database = new MemoryPaymentDatabase();
  seedActivePaymentOrder(database);
  const worker = createWorker(async () => customer, {
    now: () => Date.UTC(2026, 0, 15),
  });
  const { created_at: _createdAt, ...payloadWithoutTimestamp } =
    makeCapturedPaymentPayload();

  const missingTimestampResponse = await worker.fetch(
    await makeWebhookRequest(payloadWithoutTimestamp, "evt_capture_without_timestamp"),
    makeEnvironment(database),
  );
  assert.equal(missingTimestampResponse.status, 400);
  assert.equal(database.webhookEvents.length, 0);
  assert.equal(database.paymentRecords.length, 0);
  assert.equal(database.entitlements.length, 0);

  const futureTimestamp = Date.UTC(2026, 0, 15, 1) / 1_000;
  const futureTimestampResponse = await worker.fetch(
    await makeWebhookRequest(
      makeCapturedPaymentPayload("payment.captured", futureTimestamp),
      "evt_capture_with_future_timestamp",
    ),
    makeEnvironment(database),
  );
  assert.equal(futureTimestampResponse.status, 400);
  assert.equal(database.webhookEvents.length, 0);
  assert.equal(database.paymentRecords.length, 0);
  assert.equal(database.entitlements.length, 0);

  for (const [index, invalidTimestamp] of [
    0,
    1.5,
    "1768435200",
    Number.MAX_SAFE_INTEGER,
  ].entries()) {
    const invalidDatabase = new MemoryPaymentDatabase();
    seedActivePaymentOrder(invalidDatabase);
    const invalidResponse = await worker.fetch(
      await makeWebhookRequest(
        makeCapturedPaymentPayload("payment.captured", invalidTimestamp),
        `evt_capture_invalid_timestamp_${index}`,
      ),
      makeEnvironment(invalidDatabase),
    );
    assert.equal(invalidResponse.status, 400);
    assert.equal(invalidDatabase.webhookEvents.length, 0);
    assert.equal(invalidDatabase.paymentRecords.length, 0);
    assert.equal(invalidDatabase.entitlements.length, 0);
  }
});

test("delayed capture events preserve calendar-month expiry from the provider timestamp", async () => {
  const database = new MemoryPaymentDatabase();
  seedActivePaymentOrder(database);
  const worker = createWorker(async () => customer, {
    now: () => Date.UTC(2026, 2, 10),
  });
  const captureAtSeconds = Date.UTC(2026, 0, 31) / 1_000;
  const response = await worker.fetch(
    await makeWebhookRequest(
      makeCapturedPaymentPayload("payment.captured", captureAtSeconds),
      "evt_capture_month_end",
    ),
    makeEnvironment(database),
  );

  assert.equal(response.status, 200);
  assert.equal(database.entitlements[0].starts_at_ms, Date.UTC(2026, 0, 31));
  assert.equal(database.entitlements[0].expires_at_ms, Date.UTC(2026, 1, 28));
});

test("capture reconciliation rejects an entitlement with mismatched provider dates", async () => {
  const database = new MemoryPaymentDatabase();
  seedActivePaymentOrder(database);
  const worker = createWorker(async () => customer, {
    now: () => Date.UTC(2026, 1, 1),
  });

  const firstCapture = await worker.fetch(
    await makeWebhookRequest(makeCapturedPaymentPayload(), "evt_capture_original"),
    makeEnvironment(database),
  );
  assert.equal(firstCapture.status, 200);
  database.entitlements[0].starts_at_ms = Date.UTC(2026, 0, 14);

  const replay = await worker.fetch(
    await makeWebhookRequest(makeCapturedPaymentPayload(), "evt_capture_original"),
    makeEnvironment(database),
  );
  assert.equal(replay.status, 409);
  assert.equal(database.entitlements[0].starts_at_ms, Date.UTC(2026, 0, 14));
});

test("invalid Razorpay webhook signatures cannot create payment records or entitlements", async () => {
  const database = new MemoryPaymentDatabase();
  seedActivePaymentOrder(database);
  const worker = createWorker(async () => customer);
  const validRequest = await makeWebhookRequest(makeCapturedPaymentPayload(), "evt_invalid");
  const body = await validRequest.text();
  const response = await worker.fetch(new Request(validRequest.url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-razorpay-event-id": "evt_invalid",
      "x-razorpay-signature": "0".repeat(64),
    },
    body,
  }), makeEnvironment(database));

  assert.equal(response.status, 400);
  assert.equal(database.webhookEvents.length, 0);
  assert.equal(database.paymentRecords.length, 0);
  assert.equal(database.entitlements.length, 0);
});

test("concurrent idempotency keys are blocked and switching plans supersedes only unpaid orders", async () => {
  const database = new MemoryPaymentDatabase();
  let providerCreates = 0;
  let hasCapturedPayment = false;
  const worker = createWorker(async () => customer, {
    idGenerator: (() => {
      let next = 0;
      return () => `concurrent-id-${++next}`;
    })(),
    fetchImpl: async (input, options) => {
      const url = String(input);
      if (url.includes("/payments")) {
        return Response.json({
          items: hasCapturedPayment
            ? [{
                id: "pay_test_captured",
                order_id: "order_test_single_active_2",
                amount: 49900,
                currency: "INR",
                status: "captured",
                captured: true,
              }]
            : [],
        });
      }
      providerCreates += 1;
      const body = JSON.parse(String(options?.body));
      return Response.json({
        id: `order_test_single_active_${providerCreates}`,
        receipt: body.receipt,
        amount: body.amount,
        currency: body.currency,
        status: "created",
      });
    },
  });

  const [first, second] = await Promise.all([
    worker.fetch(makeRequest(), makeEnvironment(database)),
    worker.fetch(makeRequest({
      key: "223e4567-e89b-42d3-a456-426614174000",
    }), makeEnvironment(database)),
  ]);
  assert.deepEqual([first.status, second.status].sort(), [200, 409]);
  assert.equal(providerCreates, 1);
  assert.equal(database.orders.length, 1);

  const switchedPlan = await worker.fetch(
    makeRequest({
      body: { planId: "yearly" },
      key: "323e4567-e89b-42d3-a456-426614174000",
    }),
    makeEnvironment(database),
  );
  assert.equal(switchedPlan.status, 200);
  assert.equal(providerCreates, 2);
  assert.equal(database.orders[0].payment_status, "expired");
  assert.equal(database.orders[0].active_attempt, 0);

  hasCapturedPayment = true;
  const blockedPlan = await worker.fetch(
    makeRequest({
      body: { planId: "quarterly" },
      key: "423e4567-e89b-42d3-a456-426614174000",
    }),
    makeEnvironment(database),
  );
  assert.equal(blockedPlan.status, 409);
  assert.equal(providerCreates, 2);
});

test("operator resolution is owner/admin-only, evidence-bound, and auditable", async () => {
  const database = new MemoryPaymentDatabase();
  seedActivePaymentOrder(database);
  const operator: FirebaseAdminIdentity = {
    uid: "verified-operator-uid",
    email: "operator@example.invalid",
    role: "admin",
  };
  let generatedIds = 0;
  const worker = createWorker(async () => customer, {
    authenticateAdmin: async () => operator,
    idGenerator: () => `operator-generated-${++generatedIds}`,
    fetchImpl: async (_input, options) => {
      const requestBody = JSON.parse(String(options?.body));
      return Response.json({
        id: "order_after_operator_resolution",
        receipt: requestBody.receipt,
        amount: requestBody.amount,
        currency: requestBody.currency,
        status: "created",
      });
    },
  });
  const body = {
    providerTerminalState: "expired",
    providerEvidenceReference: "provider-case-2026-123",
  };

  const response = await worker.fetch(
    makePaymentOrderResolutionRequest("POST", "order_test_active", body),
    makeEnvironment(database),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { resolved: true, paymentStatus: "expired" });
  assert.equal(database.orders[0].status, "expired");
  assert.equal(database.orders[0].payment_status, "expired");
  assert.equal(database.orders[0].active_attempt, 0);
  assert.equal(database.paymentRecords.length, 0);
  assert.equal(database.entitlements.length, 0);
  assert.deepEqual(database.paymentOrderResolutions, [{
    id: "operator-generated-1",
    payment_order_id: "internal-active-order",
    idempotency_key: idempotencyKey,
    razorpay_order_id: "order_test_active",
    uid: customer.uid,
    plan_id: "monthly",
    amount_paise: 8_900,
    currency: "INR",
    provider_terminal_state: "expired",
    provider_evidence_reference: "provider-case-2026-123",
    operator_uid: operator.uid,
    operator_role: operator.role,
    resolved_at: database.paymentOrderResolutions[0].resolved_at,
  }]);

  const auditResponse = await worker.fetch(
    makePaymentOrderResolutionRequest("GET", "order_test_active"),
    makeEnvironment(database),
  );
  assert.equal(auditResponse.status, 200);
  assert.deepEqual(await auditResponse.json(), {
    resolutions: [{
      id: "operator-generated-1",
      paymentOrderId: "internal-active-order",
      idempotencyKey,
      razorpayOrderId: "order_test_active",
      uid: customer.uid,
      planId: "monthly",
      amount: 8_900,
      currency: "INR",
      providerTerminalState: "expired",
      providerEvidenceReference: "provider-case-2026-123",
      operatorUid: operator.uid,
      operatorRole: "admin",
      resolvedAt: database.paymentOrderResolutions[0].resolved_at,
    }],
  });

  const duplicateResolution = await worker.fetch(
    makePaymentOrderResolutionRequest("POST", "order_test_active", body),
    makeEnvironment(database),
  );
  assert.equal(duplicateResolution.status, 409);
  assert.equal(database.paymentOrderResolutions.length, 1);

  const newAttempt = await worker.fetch(
    makeRequest({ key: "223e4567-e89b-42d3-a456-426614174000" }),
    makeEnvironment(database),
  );
  assert.equal(newAttempt.status, 200);
  assert.equal(database.orders.length, 2);
  assert.equal(database.orders[0].active_attempt, 0);
  assert.equal(database.orders[1].active_attempt, 1);
  assert.equal(database.orders[1].razorpay_order_id, "order_after_operator_resolution");
});

test("operator resolution rejects customers, support, invalid evidence, and captured orders", async () => {
  const database = new MemoryPaymentDatabase();
  seedActivePaymentOrder(database);
  const customerWorker = createWorker(async () => customer, {
    authenticateAdmin: async () => {
      throw new FirebaseAdminAuthenticationError();
    },
  });
  const unauthorized = await customerWorker.fetch(
    makePaymentOrderResolutionRequest("POST", "order_test_active", {
      providerTerminalState: "expired",
      providerEvidenceReference: "provider-case-2026-123",
    }),
    makeEnvironment(database),
  );
  assert.equal(unauthorized.status, 401);
  assert.equal(database.orders[0].active_attempt, 1);

  const supportWorker = createWorker(async () => customer, {
    authenticateAdmin: async () => ({
      uid: "support-operator-uid",
      email: "support@example.invalid",
      role: "support",
    }),
  });
  const forbidden = await supportWorker.fetch(
    makePaymentOrderResolutionRequest("POST", "order_test_active", {
      providerTerminalState: "expired",
      providerEvidenceReference: "provider-case-2026-123",
    }),
    makeEnvironment(database),
  );
  assert.equal(forbidden.status, 403);
  assert.equal(database.orders[0].active_attempt, 1);

  const adminWorker = createWorker(async () => customer, {
    authenticateAdmin: async () => ({
      uid: "verified-admin-uid",
      email: "admin@example.invalid",
      role: "admin",
    }),
  });
  const invalidEvidence = await adminWorker.fetch(
    makePaymentOrderResolutionRequest("POST", "order_test_active", {
      providerTerminalState: "failed",
      providerEvidenceReference: "https://provider.example/case",
      uid: customer.uid,
    }),
    makeEnvironment(database),
  );
  assert.equal(invalidEvidence.status, 400);
  assert.equal(database.orders[0].active_attempt, 1);

  database.paymentRecords.push({
    id: "already-captured-record",
    razorpay_payment_id: "pay_test_captured",
    razorpay_order_id: "order_test_active",
    uid: customer.uid,
    plan_id: "monthly",
    amount_paise: 8_900,
    currency: "INR",
    status: "captured",
  });
  const capturedOrder = await adminWorker.fetch(
    makePaymentOrderResolutionRequest("POST", "order_test_active", {
      providerTerminalState: "cancelled",
      providerEvidenceReference: "provider-case-2026-124",
    }),
    makeEnvironment(database),
  );
  assert.equal(capturedOrder.status, 409);
  assert.equal(database.orders[0].active_attempt, 1);
  assert.equal(database.paymentOrderResolutions.length, 0);
});

test("elapsed time, cancellation, and inconclusive provider state do not release an attempt", async () => {
  const database = new MemoryPaymentDatabase();
  seedActivePaymentOrder(database, {
    updated_at: "2020-01-01 00:00:00",
  });
  const worker = createWorker(async () => customer, {
    now: () => Date.UTC(2030, 0, 1),
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.endsWith("/orders/order_test_active")) {
        return Response.json({
          id: "order_test_active",
          receipt: "internal-active-order",
          amount: 8_900,
          amount_paid: 0,
          currency: "INR",
          status: "created",
        });
      }
      if (url.includes("/orders/order_test_active/payments?")) {
        return Response.json({ count: 0, items: [] });
      }
      throw new Error("Unexpected provider URL.");
    },
  });

  const response = await worker.fetch(
    makeStatusRequest(),
    makeEnvironment(database),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    attempt: {
      planId: "monthly",
      orderId: "order_test_active",
      amount: 8_900,
      currency: "INR",
      status: "created",
    },
  });
  assert.equal(database.orders[0].active_attempt, 1);
  assert.equal(database.orders[0].payment_status, "created");
  assert.equal(database.paymentOrderResolutions.length, 0);
});

test("Razorpay API fetches use manual redirect mode and reject redirect responses", async () => {
  const database = new MemoryPaymentDatabase();
  const redirectModes: Array<RequestRedirect | undefined> = [];
  const worker = createWorker(async () => customer, {
    fetchImpl: async (_input, options) => {
      redirectModes.push(options?.redirect);
      return new Response(null, {
        status: 302,
        headers: { location: "https://untrusted.example/redirect" },
      });
    },
  });

  const response = await worker.fetch(makeRequest(), makeEnvironment(database));
  assert.equal(response.status, 503);
  assert.deepEqual(redirectModes, ["manual"]);
  assert.equal(database.orders[0].razorpay_order_id, null);
});

test("Test Mode verification grants entitlement from Razorpay created_at when webhook secret is unset", async () => {
  const database = new MemoryPaymentDatabase();
  seedActivePaymentOrder(database);
  const captureSeconds = Date.UTC(2026, 0, 15) / 1_000;
  const worker = createWorker(async () => customer, {
    now: () => Date.UTC(2026, 0, 15, 0, 1),
    idGenerator: (() => {
      let next = 0;
      return () => `test-mode-id-${++next}`;
    })(),
    fetchImpl: async () => Response.json({
      id: "pay_test_captured",
      order_id: "order_test_active",
      amount: 8_900,
      currency: "INR",
      status: "captured",
      captured: true,
      created_at: captureSeconds,
    }),
  });

  const signature = await signHmac(
    testKeySecret,
    "order_test_active|pay_test_captured",
  );
  const strictEnv = makeEnvironment(database);
  const blockedWhenWebhookConfigured = await worker.fetch(
    makeVerificationRequest("order_test_active", "pay_test_captured", signature),
    strictEnv,
  );
  assert.equal(blockedWhenWebhookConfigured.status, 409);
  assert.equal(database.entitlements.length, 0);

  const testKeysOnlyEnv = {
    DB: strictEnv.DB,
    RAZORPAY_KEY_ID: strictEnv.RAZORPAY_KEY_ID,
    RAZORPAY_KEY_SECRET: strictEnv.RAZORPAY_KEY_SECRET,
  };
  const response = await worker.fetch(
    makeVerificationRequest("order_test_active", "pay_test_captured", signature),
    testKeysOnlyEnv,
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "verified" });
  assert.equal(database.entitlements.length, 1);
  assert.equal(database.entitlements[0].starts_at_ms, Date.UTC(2026, 0, 15));
  assert.equal(database.entitlements[0].expires_at_ms, Date.UTC(2026, 1, 15));
  assert.equal(database.orders[0].payment_status, "verified");
  assert.equal(database.orders[0].active_attempt, 0);
});
