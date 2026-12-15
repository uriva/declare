import { getPlanSpec, type PlanId } from "../../src/lib/pricing";

const STRIPE_API_BASE = "https://api.stripe.com/v1";
const encoder = new TextEncoder();

const hexFromBytes = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

const timingSafeEqualHex = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
};

export const computeStripeWebhookSignature = async (
  secret: string,
  timestampSeconds: number,
  rawBody: string,
): Promise<string> => {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBytes = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`${timestampSeconds}.${rawBody}`),
  );
  return hexFromBytes(new Uint8Array(sigBytes));
};

export const verifyStripeWebhookSignature = async ({
  rawBody,
  signatureHeader,
  webhookSecret,
  nowMs = Date.now(),
  toleranceSeconds = 300,
}: {
  rawBody: string;
  signatureHeader: string | null | undefined;
  webhookSecret: string;
  nowMs?: number;
  toleranceSeconds?: number;
}): Promise<boolean> => {
  if (!signatureHeader || !webhookSecret) return false;
  const parts = signatureHeader.split(",").map((p) => p.trim());
  let timestamp: number | null = null;
  const v1Sigs: string[] = [];
  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k === "t") {
      const parsed = Number(v);
      if (Number.isFinite(parsed) && parsed > 0) timestamp = parsed;
    } else if (k === "v1" && v) {
      v1Sigs.push(v);
    }
  }
  if (!timestamp || v1Sigs.length === 0) return false;
  const nowSec = Math.floor(nowMs / 1000);
  if (Math.abs(nowSec - timestamp) > toleranceSeconds) return false;
  const expected = await computeStripeWebhookSignature(
    webhookSecret,
    timestamp,
    rawBody,
  );
  return v1Sigs.some((sig) => timingSafeEqualHex(sig, expected));
};

const stripePost = async <T>(
  secretKey: string,
  path: string,
  params: Record<string, string>,
): Promise<T> => {
  const body = new URLSearchParams(params).toString();
  const res = await fetch(`${STRIPE_API_BASE}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Stripe ${path} HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  return JSON.parse(text) as T;
};

const stripeGet = async <T>(
  secretKey: string,
  path: string,
): Promise<T> => {
  const res = await fetch(`${STRIPE_API_BASE}${path}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${secretKey}`,
    },
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Stripe GET ${path} HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  return JSON.parse(text) as T;
};

export const DECLARE_STRIPE_APP = "declare";

export const isDeclareStripeMetadata = (metadata: unknown): boolean => {
  if (!metadata || typeof metadata !== "object") return false;
  const app = (metadata as Record<string, unknown>).app;
  return typeof app === "string" && app.trim().toLowerCase() === DECLARE_STRIPE_APP;
};

export const createStripeCheckoutSession = async ({
  secretKey,
  plan,
  userEmail,
  stripeCustomerId,
  baseUrl,
}: {
  secretKey: string;
  plan: "pro";
  userEmail: string;
  stripeCustomerId?: string | null;
  baseUrl: string;
}): Promise<{ id: string; url: string }> => {
  const spec = getPlanSpec(plan);
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const params: Record<string, string> = {
    mode: "subscription",
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": "usd",
    "line_items[0][price_data][unit_amount]": String(
      Math.round(spec.priceMonthlyUsd * 100),
    ),
    "line_items[0][price_data][recurring][interval]": "month",
    "line_items[0][price_data][product_data][name]": `declare ${spec.name}`,
    "line_items[0][price_data][product_data][description]":
      "Unlimited active projects, team collaborators, hosted webhooks & live widgets",
    client_reference_id: userEmail,
    "metadata[app]": DECLARE_STRIPE_APP,
    "metadata[userEmail]": userEmail,
    "metadata[plan]": plan,
    "subscription_data[metadata][app]": DECLARE_STRIPE_APP,
    "subscription_data[metadata][userEmail]": userEmail,
    "subscription_data[metadata][plan]": plan,
    allow_promotion_codes: "true",
    success_url: `${cleanBase}/?billing=success`,
    cancel_url: `${cleanBase}/?billing=cancelled`,
  };
  if (stripeCustomerId) {
    params.customer = stripeCustomerId;
  } else {
    params.customer_email = userEmail;
  }
  const session = await stripePost<{ id: string; url: string | null }>(
    secretKey,
    "/checkout/sessions",
    params,
  );
  if (!session.url) {
    throw new Error("Stripe Checkout session did not return a redirect URL.");
  }
  return { id: session.id, url: session.url };
};

export const createStripeBillingPortalSession = async ({
  secretKey,
  stripeCustomerId,
  baseUrl,
}: {
  secretKey: string;
  stripeCustomerId: string;
  baseUrl: string;
}): Promise<{ url: string }> => {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const session = await stripePost<{ url: string }>(
    secretKey,
    "/billing_portal/sessions",
    {
      customer: stripeCustomerId,
      return_url: `${cleanBase}/`,
    },
  );
  return { url: session.url };
};

export interface StripeSubscriptionObject {
  id: string;
  customer: string | { id: string };
  status: string;
  current_period_start?: number;
  current_period_end?: number;
  metadata?: Record<string, string | undefined>;
  items?: {
    data?: Array<{
      current_period_start?: number;
      current_period_end?: number;
      price?: {
        unit_amount?: number | null;
      };
    }>;
  };
}

export const fetchStripeSubscription = (
  secretKey: string,
  subscriptionId: string,
): Promise<StripeSubscriptionObject> =>
  stripeGet<StripeSubscriptionObject>(
    secretKey,
    `/subscriptions/${encodeURIComponent(subscriptionId)}`,
  );

export const inferPlanFromStripeSubscription = (
  sub: StripeSubscriptionObject,
): PlanId => {
  const metaPlan = sub.metadata?.plan?.trim().toLowerCase();
  if (metaPlan === "pro" || metaPlan === "starter") return "pro";
  const unitAmount = sub.items?.data?.[0]?.price?.unit_amount ?? 0;
  if (unitAmount >= 100) return "pro";
  return "free";
};

export const extractSubscriptionPeriodMs = (
  sub: StripeSubscriptionObject,
): { startMs: number | null; endMs: number | null } => {
  const startSec =
    sub.current_period_start ?? sub.items?.data?.[0]?.current_period_start ?? null;
  const endSec =
    sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end ?? null;
  return {
    startMs: startSec ? startSec * 1000 : null,
    endMs: endSec ? endSec * 1000 : null,
  };
};
