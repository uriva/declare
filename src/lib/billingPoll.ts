import type { BillingStatus } from "../types";

export const BILLING_ACTIVATION_RETRY_DELAYS_MS = [
  1_500,
  3_000,
  5_000,
  8_000,
] as const;

export interface BillingActivationPollOptions {
  fetchBilling: () => Promise<BillingStatus | null>;
  onPending?: () => void;
  onActivated: (status: BillingStatus) => void;
  onExhausted?: (lastStatus: BillingStatus | null) => void;
  delaysMs?: readonly number[];
  schedule?: (fn: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  cancel?: (timerId: ReturnType<typeof setTimeout>) => void;
}

/**
 * Poll billing status after returning from Stripe Checkout (`?billing=success`).
 * Refreshes immediately, and if `plan !== "pro"` yet (webhook still in flight),
 * invokes `onPending` once and retries with gentle backoff until Pro activates
 * or retries are exhausted. Returns a cleanup function that cancels any pending timer.
 */
export function startBillingActivationPoll(
  options: BillingActivationPollOptions,
): () => void {
  const {
    fetchBilling,
    onPending,
    onActivated,
    onExhausted,
    delaysMs = BILLING_ACTIVATION_RETRY_DELAYS_MS,
    schedule = (fn, delayMs) => setTimeout(fn, delayMs),
    cancel = (timerId) => clearTimeout(timerId),
  } = options;

  let cancelled = false;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  const attempt = async (retryIndex: number): Promise<void> => {
    let status: BillingStatus | null = null;
    try {
      status = await fetchBilling();
    } catch {
      status = null;
    }
    if (cancelled) return;

    if (status?.plan === "pro") {
      onActivated(status);
      return;
    }

    if (retryIndex === 0) {
      onPending?.();
    }

    if (retryIndex >= delaysMs.length) {
      onExhausted?.(status);
      return;
    }

    const delay = delaysMs[retryIndex]!;
    timerId = schedule(() => {
      timerId = null;
      if (!cancelled) {
        void attempt(retryIndex + 1);
      }
    }, delay);
  };

  void attempt(0);

  return () => {
    cancelled = true;
    if (timerId !== null) {
      cancel(timerId);
      timerId = null;
    }
  };
}
