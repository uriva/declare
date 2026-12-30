import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../worker/index";
import type { Env } from "../worker/types";
import {
  computeStripeWebhookSignature,
  DECLARE_STRIPE_APP,
  extractSubscriptionPeriodMs,
  inferPlanFromStripeSubscription,
  isDeclareStripeMetadata,
  verifyStripeWebhookSignature,
  type StripeSubscriptionObject,
} from "../worker/lib/stripe";

interface CapturedEvent {
  api_key: string;
  event: string;
  distinct_id: string;
  properties: Record<string, unknown>;
}

interface MockUserBillingRow {
  email: string;
  plan: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  subscription_status: string | null;
  current_period_start: number | null;
  current_period_end: number | null;
  custom_llm_run_limit: number | null;
  budget_exhausted_at: number | null;
  budget_exhausted_id: string | null;
}

const createBillingMockD1 = (initialUsers: MockUserBillingRow[] = []) => {
  const users = new Map<string, MockUserBillingRow>(
    initialUsers.map((u) => [u.email.toLowerCase(), { ...u }]),
  );

  const db = {
    prepare(sql: string) {
      const exec = (args: unknown[]) => ({
        async first() {
          if (sql.includes("FROM users WHERE lower(email) = ?")) {
            const row = users.get(String(args[0]).toLowerCase());
            return row ? { ...row } : null;
          }
          if (sql.includes("FROM users WHERE stripe_subscription_id = ?")) {
            const subId = String(args[0]);
            for (const row of users.values()) {
              if (row.stripe_subscription_id === subId) return { ...row };
            }
            return null;
          }
          if (sql.includes("FROM users WHERE stripe_customer_id = ?")) {
            const custId = String(args[0]);
            for (const row of users.values()) {
              if (row.stripe_customer_id === custId) return { ...row };
            }
            return null;
          }
          return null;
        },
        async all() {
          return { results: [] };
        },
        async run() {
          if (sql.includes("INSERT INTO users")) {
            const email = String(args[0]).toLowerCase();
            const plan = String(args[3]);
            const stripeCustomerId = args[4] == null ? null : String(args[4]);
            const stripeSubscriptionId =
              args[5] == null ? null : String(args[5]);
            const subscriptionStatus =
              args[6] == null ? null : String(args[6]);
            const currentPeriodStart =
              args[7] == null ? null : Number(args[7]);
            const currentPeriodEnd = args[8] == null ? null : Number(args[8]);
            const clearBudget = Number(args[9]) === 1;

            const prev = users.get(email);
            users.set(email, {
              email,
              plan,
              stripe_customer_id:
                stripeCustomerId ?? prev?.stripe_customer_id ?? null,
              stripe_subscription_id:
                stripeSubscriptionId ?? prev?.stripe_subscription_id ?? null,
              subscription_status: subscriptionStatus,
              current_period_start:
                currentPeriodStart ?? prev?.current_period_start ?? null,
              current_period_end:
                currentPeriodEnd ?? prev?.current_period_end ?? null,
              custom_llm_run_limit: prev?.custom_llm_run_limit ?? null,
              budget_exhausted_at: clearBudget
                ? null
                : (prev?.budget_exhausted_at ?? null),
              budget_exhausted_id: clearBudget
                ? null
                : (prev?.budget_exhausted_id ?? null),
            });
            return { success: true, meta: { changes: 1 } };
          }
          return { success: true, meta: { changes: 1 } };
        },
      });
      return {
        bind: (...args: unknown[]) => exec(args),
        first: () => exec([]).first(),
        all: () => exec([]).all(),
        run: () => exec([]).run(),
      };
    },
  };

  return {
    db: db as unknown as D1Database,
    users,
  };
};

const createExecutionCtx = () => {
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil(promise: Promise<unknown>) {
      pending.push(promise);
    },
    passThroughOnException() {},
    props: {},
  } as unknown as ExecutionContext;
  return {
    ctx,
    flush: async () => {
      await Promise.all(pending);
    },
  };
};

const WEBHOOK_SECRET = "whsec_test_declare_webhook_999";

const makeWebhookEnv = (db: D1Database, overrides?: Partial<Env>): Env =>
  ({
    DB: db,
    ASSETS: {
      fetch: async () => new Response("Not Found", { status: 404 }),
    } as unknown as Fetcher,
    AUTH_SECRET: "test-auth-secret",
    STRIPE_SECRET_KEY: "sk_test_123",
    STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    POSTHOG_PROJECT_TOKEN: "phc_test_stripe",
    POSTHOG_HOST: "https://analytics.example.com",
    APP_BASE_URL: "https://declare.example.com",
    ...overrides,
  }) as unknown as Env;

const postSignedStripeEvent = async (
  env: Env,
  ctx: ExecutionContext,
  payload: Record<string, unknown>,
) => {
  const rawBody = JSON.stringify(payload);
  const ts = Math.floor(Date.now() / 1000);
  const sig = await computeStripeWebhookSignature(WEBHOOK_SECRET, ts, rawBody);
  return worker.fetch(
    new Request("https://declare.example.com/api/stripe/webhook", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "stripe-signature": `t=${ts},v1=${sig}`,
      },
      body: rawBody,
    }),
    env,
    ctx,
  );
};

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

describe("Stripe webhook pro_upgraded analytics tracking", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("emits pro_upgraded once on instant checkout.session.completed with an active subscription", async () => {
    const captured: CapturedEvent[] = [];
    const sub: StripeSubscriptionObject = {
      id: "sub_instant_1",
      customer: "cus_instant_1",
      status: "active",
      current_period_start: 1_797_000_000,
      current_period_end: 1_799_600_000,
      metadata: {
        app: DECLARE_STRIPE_APP,
        plan: "pro",
        userEmail: "alex@example.com",
      },
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url === "https://analytics.example.com/capture/") {
        captured.push(JSON.parse(String(init?.body)) as CapturedEvent);
        return new Response(JSON.stringify({ status: 1 }), { status: 200 });
      }
      if (url === "https://api.stripe.com/v1/subscriptions/sub_instant_1") {
        return new Response(JSON.stringify(sub), { status: 200 });
      }
      return new Response("unexpected", { status: 500 });
    });

    const { db, users } = createBillingMockD1();
    const env = makeWebhookEnv(db);
    const { ctx, flush } = createExecutionCtx();

    const res = await postSignedStripeEvent(env, ctx, {
      type: "checkout.session.completed",
      data: {
        object: {
          customer: "cus_instant_1",
          subscription: "sub_instant_1",
          client_reference_id: "Alex@Example.com",
          metadata: {
            app: DECLARE_STRIPE_APP,
            plan: "pro",
            userEmail: "alex@example.com",
          },
        },
      },
    });
    expect(res.status).toBe(200);
    await flush();

    expect(users.get("alex@example.com")).toMatchObject({
      plan: "pro",
      subscription_status: "active",
      stripe_subscription_id: "sub_instant_1",
    });
    expect(captured).toHaveLength(1);
    expect(captured[0]).toMatchObject({
      distinct_id: "alex@example.com",
      event: "pro_upgraded",
      properties: { plan: "pro" },
    });
  });

  it("emits pro_upgraded once when checkout completes incomplete (3DS/SCA) and activates via customer.subscription.updated", async () => {
    const captured: CapturedEvent[] = [];
    let currentSub: StripeSubscriptionObject = {
      id: "sub_3ds_1",
      customer: "cus_3ds_1",
      status: "incomplete",
      metadata: {
        app: DECLARE_STRIPE_APP,
        plan: "pro",
        userEmail: "sam@example.com",
      },
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url === "https://analytics.example.com/capture/") {
        captured.push(JSON.parse(String(init?.body)) as CapturedEvent);
        return new Response(JSON.stringify({ status: 1 }), { status: 200 });
      }
      if (url === "https://api.stripe.com/v1/subscriptions/sub_3ds_1") {
        return new Response(JSON.stringify(currentSub), { status: 200 });
      }
      return new Response("unexpected", { status: 500 });
    });

    const { db, users } = createBillingMockD1();
    const env = makeWebhookEnv(db);
    const { ctx, flush } = createExecutionCtx();

    // 1. Checkout completes while subscription is still incomplete -> must NOT emit pro_upgraded
    const checkoutRes = await postSignedStripeEvent(env, ctx, {
      type: "checkout.session.completed",
      data: {
        object: {
          customer: "cus_3ds_1",
          subscription: "sub_3ds_1",
          client_reference_id: "sam@example.com",
          metadata: {
            app: DECLARE_STRIPE_APP,
            plan: "pro",
            userEmail: "sam@example.com",
          },
        },
      },
    });
    expect(checkoutRes.status).toBe(200);
    await flush();

    expect(users.get("sam@example.com")).toMatchObject({
      plan: "free",
      subscription_status: "incomplete",
      stripe_subscription_id: "sub_3ds_1",
    });
    expect(captured).toHaveLength(0);

    // 2. 3DS completes -> customer.subscription.updated transitions subscription to active (resolved via sub id even without userEmail)
    currentSub = {
      id: "sub_3ds_1",
      customer: "cus_3ds_1",
      status: "active",
      current_period_start: 1_797_000_000,
      current_period_end: 1_799_600_000,
      metadata: {
        app: DECLARE_STRIPE_APP,
        plan: "pro",
      },
    };
    const updateRes = await postSignedStripeEvent(env, ctx, {
      type: "customer.subscription.updated",
      data: { object: currentSub },
    });
    expect(updateRes.status).toBe(200);
    await flush();

    expect(users.get("sam@example.com")).toMatchObject({
      plan: "pro",
      subscription_status: "active",
    });
    expect(captured).toHaveLength(1);
    expect(captured[0]).toMatchObject({
      distinct_id: "sam@example.com",
      event: "pro_upgraded",
      properties: { plan: "pro" },
    });

    // 3. Follow-up renewal invoice.paid and subscription update must NOT emit pro_upgraded again
    const invoiceRes = await postSignedStripeEvent(env, ctx, {
      type: "invoice.paid",
      data: {
        object: {
          subscription: "sub_3ds_1",
          customer_email: "sam@example.com",
          subscription_details: {
            metadata: { app: DECLARE_STRIPE_APP, plan: "pro" },
          },
        },
      },
    });
    expect(invoiceRes.status).toBe(200);

    const renewalUpdateRes = await postSignedStripeEvent(env, ctx, {
      type: "customer.subscription.updated",
      data: {
        object: {
          ...currentSub,
          current_period_start: 1_799_600_000,
          current_period_end: 1_802_200_000,
        },
      },
    });
    expect(renewalUpdateRes.status).toBe(200);
    await flush();

    expect(captured).toHaveLength(1);
  });

  it("emits pro_upgraded once when incomplete checkout activates via invoice.paid", async () => {
    const captured: CapturedEvent[] = [];
    let currentSub: StripeSubscriptionObject = {
      id: "sub_inv_1",
      customer: "cus_inv_1",
      status: "incomplete",
      metadata: {
        app: DECLARE_STRIPE_APP,
        plan: "pro",
        userEmail: "casey@example.com",
      },
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url === "https://analytics.example.com/capture/") {
        captured.push(JSON.parse(String(init?.body)) as CapturedEvent);
        return new Response(JSON.stringify({ status: 1 }), { status: 200 });
      }
      if (url === "https://api.stripe.com/v1/subscriptions/sub_inv_1") {
        return new Response(JSON.stringify(currentSub), { status: 200 });
      }
      return new Response("unexpected", { status: 500 });
    });

    const { db, users } = createBillingMockD1();
    const env = makeWebhookEnv(db);
    const { ctx, flush } = createExecutionCtx();

    // 1. Checkout completes incomplete -> no pro_upgraded
    const checkoutRes = await postSignedStripeEvent(env, ctx, {
      type: "checkout.session.completed",
      data: {
        object: {
          customer: "cus_inv_1",
          subscription: "sub_inv_1",
          client_reference_id: "casey@example.com",
          metadata: {
            app: DECLARE_STRIPE_APP,
            plan: "pro",
            userEmail: "casey@example.com",
          },
        },
      },
    });
    expect(checkoutRes.status).toBe(200);
    await flush();
    expect(captured).toHaveLength(0);

    // 2. Payment settles and invoice.paid fires with nested parent.subscription_details
    currentSub = {
      ...currentSub,
      status: "active",
      current_period_start: 1_797_000_000,
      current_period_end: 1_799_600_000,
    };
    const invoiceRes1 = await postSignedStripeEvent(env, ctx, {
      type: "invoice.paid",
      data: {
        object: {
          customer_email: "casey@example.com",
          parent: {
            subscription_details: {
              subscription: "sub_inv_1",
              metadata: { app: DECLARE_STRIPE_APP, plan: "pro" },
            },
          },
        },
      },
    });
    expect(invoiceRes1.status).toBe(200);
    await flush();

    expect(users.get("casey@example.com")).toMatchObject({
      plan: "pro",
      subscription_status: "active",
    });
    expect(captured).toHaveLength(1);
    expect(captured[0]).toMatchObject({
      distinct_id: "casey@example.com",
      event: "pro_upgraded",
      properties: { plan: "pro" },
    });

    // 3. Monthly renewal invoice.paid must NOT re-emit pro_upgraded
    const invoiceRes2 = await postSignedStripeEvent(env, ctx, {
      type: "invoice.paid",
      data: {
        object: {
          subscription: "sub_inv_1",
          customer_email: "casey@example.com",
        },
      },
    });
    expect(invoiceRes2.status).toBe(200);
    await flush();
    expect(captured).toHaveLength(1);
  });

  it("does not re-emit pro_upgraded on duplicate webhook replays for an already-Pro user", async () => {
    const captured: CapturedEvent[] = [];
    let failStripeLookup = false;
    const sub: StripeSubscriptionObject = {
      id: "sub_dup_1",
      customer: "cus_dup_1",
      status: "active",
      metadata: {
        app: DECLARE_STRIPE_APP,
        plan: "pro",
        userEmail: "jordan@example.com",
      },
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url === "https://analytics.example.com/capture/") {
        captured.push(JSON.parse(String(init?.body)) as CapturedEvent);
        return new Response(JSON.stringify({ status: 1 }), { status: 200 });
      }
      if (url === "https://api.stripe.com/v1/subscriptions/sub_dup_1") {
        if (failStripeLookup) {
          return new Response("upstream error", { status: 500 });
        }
        return new Response(JSON.stringify(sub), { status: 200 });
      }
      return new Response("unexpected", { status: 500 });
    });

    const { db } = createBillingMockD1([
      {
        email: "jordan@example.com",
        plan: "pro",
        stripe_customer_id: "cus_dup_1",
        stripe_subscription_id: "sub_dup_1",
        subscription_status: "active",
        current_period_start: 1_797_000_000_000,
        current_period_end: 1_799_600_000_000,
        custom_llm_run_limit: null,
        budget_exhausted_at: null,
        budget_exhausted_id: null,
      },
    ]);
    const env = makeWebhookEnv(db);
    const { ctx, flush } = createExecutionCtx();

    // Replay checkout.session.completed (normal subscription fetch)
    const r1 = await postSignedStripeEvent(env, ctx, {
      type: "checkout.session.completed",
      data: {
        object: {
          customer: "cus_dup_1",
          subscription: "sub_dup_1",
          client_reference_id: "jordan@example.com",
          metadata: {
            app: DECLARE_STRIPE_APP,
            plan: "pro",
            userEmail: "jordan@example.com",
          },
        },
      },
    });
    expect(r1.status).toBe(200);

    // Replay checkout.session.completed via metadata fallback (Stripe fetch fails)
    failStripeLookup = true;
    const r2 = await postSignedStripeEvent(env, ctx, {
      type: "checkout.session.completed",
      data: {
        object: {
          customer: "cus_dup_1",
          subscription: "sub_dup_1",
          client_reference_id: "jordan@example.com",
          metadata: {
            app: DECLARE_STRIPE_APP,
            plan: "pro",
            userEmail: "jordan@example.com",
          },
        },
      },
    });
    expect(r2.status).toBe(200);
    failStripeLookup = false;

    // Replay customer.subscription.created, updated, and invoice.paid
    const r3 = await postSignedStripeEvent(env, ctx, {
      type: "customer.subscription.created",
      data: { object: sub },
    });
    expect(r3.status).toBe(200);

    const r4 = await postSignedStripeEvent(env, ctx, {
      type: "customer.subscription.updated",
      data: { object: { ...sub, status: "past_due" } },
    });
    expect(r4.status).toBe(200);

    const r5 = await postSignedStripeEvent(env, ctx, {
      type: "invoice.paid",
      data: {
        object: {
          subscription: "sub_dup_1",
          customer_email: "jordan@example.com",
        },
      },
    });
    expect(r5.status).toBe(200);

    await flush();
    expect(captured).toHaveLength(0);
  });

  it("handles out-of-order subscription.created before checkout.session.completed and re-subscribing after cancellation", async () => {
    const captured: CapturedEvent[] = [];
    const sub: StripeSubscriptionObject = {
      id: "sub_order_1",
      customer: "cus_order_1",
      status: "trialing",
      metadata: {
        app: DECLARE_STRIPE_APP,
        plan: "pro",
        userEmail: "taylor@example.com",
      },
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url === "https://analytics.example.com/capture/") {
        captured.push(JSON.parse(String(init?.body)) as CapturedEvent);
        return new Response(JSON.stringify({ status: 1 }), { status: 200 });
      }
      if (url === "https://api.stripe.com/v1/subscriptions/sub_order_1") {
        return new Response(JSON.stringify(sub), { status: 200 });
      }
      return new Response("unexpected", { status: 500 });
    });

    const { db, users } = createBillingMockD1();
    const env = makeWebhookEnv(db);
    const { ctx, flush } = createExecutionCtx();

    // 1. customer.subscription.created (trialing) arrives before checkout.session.completed -> emits once
    await postSignedStripeEvent(env, ctx, {
      type: "customer.subscription.created",
      data: { object: sub },
    });
    await postSignedStripeEvent(env, ctx, {
      type: "checkout.session.completed",
      data: {
        object: {
          customer: "cus_order_1",
          subscription: "sub_order_1",
          client_reference_id: "taylor@example.com",
          metadata: {
            app: DECLARE_STRIPE_APP,
            plan: "pro",
            userEmail: "taylor@example.com",
          },
        },
      },
    });
    await postSignedStripeEvent(env, ctx, {
      type: "customer.subscription.updated",
      data: { object: { ...sub, status: "active" } },
    });
    await flush();

    expect(captured).toHaveLength(1);
    expect(captured[0].distinct_id).toBe("taylor@example.com");

    // 2. Cancellation downgrades to free without emitting pro_upgraded
    await postSignedStripeEvent(env, ctx, {
      type: "customer.subscription.deleted",
      data: { object: { ...sub, status: "canceled" } },
    });
    await flush();
    expect(users.get("taylor@example.com")).toMatchObject({
      plan: "free",
      subscription_status: "canceled",
    });
    expect(captured).toHaveLength(1);

    // 3. Re-subscribing later transitions free -> pro and emits pro_upgraded again
    await postSignedStripeEvent(env, ctx, {
      type: "customer.subscription.created",
      data: { object: { ...sub, id: "sub_order_2", status: "active" } },
    });
    await flush();
    expect(captured).toHaveLength(2);
  });
});
