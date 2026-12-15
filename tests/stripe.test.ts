import { describe, expect, it } from "vitest";
import {
  computeStripeWebhookSignature,
  DECLARE_STRIPE_APP,
  extractSubscriptionPeriodMs,
  inferPlanFromStripeSubscription,
  isDeclareStripeMetadata,
  verifyStripeWebhookSignature,
} from "../worker/lib/stripe";

describe("Stripe webhook signature & subscription mapping", () => {
  const secret = "whsec_test_declare_123456";
  const body = JSON.stringify({ id: "evt_1", type: "checkout.session.completed" });

  it("verifies valid Stripe-Signature headers and rejects tampered payloads or stale timestamps", async () => {
    const nowMs = 1_797_000_000_000;
    const ts = Math.floor(nowMs / 1000);
    const sig = await computeStripeWebhookSignature(secret, ts, body);

    expect(
      await verifyStripeWebhookSignature({
        rawBody: body,
        signatureHeader: `t=${ts},v1=${sig}`,
        webhookSecret: secret,
        nowMs,
      }),
    ).toBe(true);

    expect(
      await verifyStripeWebhookSignature({
        rawBody: `${body} `,
        signatureHeader: `t=${ts},v1=${sig}`,
        webhookSecret: secret,
        nowMs,
      }),
    ).toBe(false);

    expect(
      await verifyStripeWebhookSignature({
        rawBody: body,
        signatureHeader: `t=${ts - 600},v1=${await computeStripeWebhookSignature(secret, ts - 600, body)}`,
        webhookSecret: secret,
        nowMs,
      }),
    ).toBe(false);
  });

  it("infers plan from metadata or unit_amount and extracts period bounds", () => {
    expect(
      inferPlanFromStripeSubscription({
        id: "sub_1",
        customer: "cus_1",
        status: "active",
        metadata: { plan: "starter" },
      }),
    ).toBe("pro");

    expect(
      inferPlanFromStripeSubscription({
        id: "sub_2",
        customer: "cus_2",
        status: "active",
        items: { data: [{ price: { unit_amount: 500 } }] },
      }),
    ).toBe("pro");

    expect(
      extractSubscriptionPeriodMs({
        id: "sub_3",
        customer: "cus_3",
        status: "active",
        items: {
          data: [{ current_period_start: 1797000000, current_period_end: 1799600000 }],
        },
      }),
    ).toEqual({
      startMs: 1797000000000,
      endMs: 1799600000000,
    });
  });

  it("only accepts Stripe metadata tagged with app=declare so shared-account webhooks stay isolated", () => {
    expect(isDeclareStripeMetadata({ app: DECLARE_STRIPE_APP, plan: "starter" })).toBe(true);
    expect(isDeclareStripeMetadata({ app: "DECLARE" })).toBe(true);
    expect(isDeclareStripeMetadata({ app: "other-app", plan: "pro" })).toBe(false);
    expect(isDeclareStripeMetadata({ plan: "starter" })).toBe(false);
    expect(isDeclareStripeMetadata(undefined)).toBe(false);
    expect(isDeclareStripeMetadata(null)).toBe(false);
  });
});
