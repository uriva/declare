import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, isProjectLimitError } from "../src/api";
import {
  BILLING_ACTIVATION_RETRY_DELAYS_MS,
  startBillingActivationPoll,
} from "../src/lib/billingPoll";
import type { BillingStatus } from "../src/types";

function makeBillingStatus(plan: "free" | "pro"): BillingStatus {
  return {
    plan,
    planName: plan === "pro" ? "Pro" : "Free",
    isUnlimited: false,
    maxActiveProjects: plan === "pro" ? null : 1,
    activeProjectsCount: 1,
    allowCollaborators: plan === "pro",
    currentPeriodEnd: plan === "pro" ? 1_800_000_000_000 : null,
    subscriptionStatus: plan === "pro" ? "active" : null,
    hasStripeCustomer: plan === "pro",
    stripeConfigured: true,
  };
}

describe("ApiError and isProjectLimitError", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("constructs an ApiError that preserves Error compatibility, status, and code", () => {
    const err = new ApiError(
      "Free plan includes 1 active project.",
      402,
      "project_limit_reached",
    );
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.name).toBe("ApiError");
    expect(err.message).toBe("Free plan includes 1 active project.");
    expect(err.status).toBe(402);
    expect(err.code).toBe("project_limit_reached");
  });

  it("detects project and collaborator limit errors from status 402 or limit codes", () => {
    expect(
      isProjectLimitError(
        new ApiError("Limit reached", 402, "project_limit_reached"),
      ),
    ).toBe(true);
    expect(
      isProjectLimitError(
        new ApiError("Collaborators require Pro", 402, "collaborator_limit_reached"),
      ),
    ).toBe(true);
    expect(isProjectLimitError(new ApiError("Payment required", 402))).toBe(true);
    expect(
      isProjectLimitError(
        new ApiError("Limit reached", 400, "project_limit_reached"),
      ),
    ).toBe(true);

    expect(isProjectLimitError(new ApiError("Forbidden", 403, "forbidden"))).toBe(
      false,
    );
    expect(isProjectLimitError(new ApiError("Server error", 500))).toBe(false);
    expect(isProjectLimitError(new Error("project_limit_reached"))).toBe(false);
    expect(isProjectLimitError(null)).toBe(false);
    expect(isProjectLimitError("402")).toBe(false);
  });

  it("throws typed ApiError with status and code from api.request on HTTP 402", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: "Free plan includes 1 active project.",
            code: "project_limit_reached",
          }),
          { status: 402, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );

    let caught: unknown;
    try {
      await api.createProject({ name: "Second Demo Project" });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ApiError);
    expect(isProjectLimitError(caught)).toBe(true);
    const apiErr = caught as ApiError;
    expect(apiErr.status).toBe(402);
    expect(apiErr.code).toBe("project_limit_reached");
    expect(apiErr.message).toBe("Free plan includes 1 active project.");
  });

  it("leaves code undefined when error payload omits a string code", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: "Not found", code: 404 }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );

    let caught: unknown;
    try {
      await api.getProject("prj_missing");
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ApiError);
    expect(isProjectLimitError(caught)).toBe(false);
    const apiErr = caught as ApiError;
    expect(apiErr.status).toBe(404);
    expect(apiErr.code).toBeUndefined();
  });
});

describe("startBillingActivationPoll", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("activates immediately without pending toast or timers when Pro is already active", async () => {
    vi.useFakeTimers();
    const fetchBilling = vi
      .fn<() => Promise<BillingStatus | null>>()
      .mockResolvedValueOnce(makeBillingStatus("pro"));
    const onPending = vi.fn();
    const onActivated = vi.fn();
    const onExhausted = vi.fn();

    const stop = startBillingActivationPoll({
      fetchBilling,
      onPending,
      onActivated,
      onExhausted,
    });

    await vi.runAllTimersAsync();

    expect(fetchBilling).toHaveBeenCalledTimes(1);
    expect(onPending).not.toHaveBeenCalled();
    expect(onActivated).toHaveBeenCalledTimes(1);
    expect(onExhausted).not.toHaveBeenCalled();
    stop();
  });

  it("retries with 1.5s, 3s, 5s, 8s backoff and stops as soon as plan becomes pro", async () => {
    vi.useFakeTimers();
    const recordedDelays: number[] = [];
    const fetchBilling = vi
      .fn<() => Promise<BillingStatus | null>>()
      .mockResolvedValueOnce(makeBillingStatus("free"))
      .mockResolvedValueOnce(makeBillingStatus("free"))
      .mockResolvedValueOnce(makeBillingStatus("pro"));
    const onPending = vi.fn();
    const onActivated = vi.fn();
    const onExhausted = vi.fn();

    const stop = startBillingActivationPoll({
      fetchBilling,
      onPending,
      onActivated,
      onExhausted,
      schedule: (fn, delayMs) => {
        recordedDelays.push(delayMs);
        return setTimeout(fn, delayMs);
      },
    });

    // Immediate initial check completes
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchBilling).toHaveBeenCalledTimes(1);
    expect(onPending).toHaveBeenCalledTimes(1);
    expect(onActivated).not.toHaveBeenCalled();
    expect(recordedDelays).toEqual([1_500]);

    // Retry 1 after 1.5s -> still free
    await vi.advanceTimersByTimeAsync(1_500);
    expect(fetchBilling).toHaveBeenCalledTimes(2);
    expect(onPending).toHaveBeenCalledTimes(1);
    expect(onActivated).not.toHaveBeenCalled();
    expect(recordedDelays).toEqual([1_500, 3_000]);

    // Retry 2 after 3s -> pro active!
    await vi.advanceTimersByTimeAsync(3_000);
    expect(fetchBilling).toHaveBeenCalledTimes(3);
    expect(onActivated).toHaveBeenCalledTimes(1);
    expect(onExhausted).not.toHaveBeenCalled();

    // No further timers should fire
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchBilling).toHaveBeenCalledTimes(3);
    expect(recordedDelays).toEqual([1_500, 3_000]);
    stop();
  });

  it("exhausts after 4 retries with default delays [1500, 3000, 5000, 8000] and handles transient errors", async () => {
    vi.useFakeTimers();
    const recordedDelays: number[] = [];
    const fetchBilling = vi
      .fn<() => Promise<BillingStatus | null>>()
      .mockResolvedValueOnce(makeBillingStatus("free"))
      .mockRejectedValueOnce(new Error("transient network blip"))
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(makeBillingStatus("free"))
      .mockResolvedValueOnce(makeBillingStatus("free"));
    const onPending = vi.fn();
    const onActivated = vi.fn();
    const onExhausted = vi.fn();

    startBillingActivationPoll({
      fetchBilling,
      onPending,
      onActivated,
      onExhausted,
      schedule: (fn, delayMs) => {
        recordedDelays.push(delayMs);
        return setTimeout(fn, delayMs);
      },
    });

    await vi.runAllTimersAsync();

    expect(recordedDelays).toEqual([...BILLING_ACTIVATION_RETRY_DELAYS_MS]);
    expect(recordedDelays).toEqual([1_500, 3_000, 5_000, 8_000]);
    expect(fetchBilling).toHaveBeenCalledTimes(5);
    expect(onPending).toHaveBeenCalledTimes(1);
    expect(onActivated).not.toHaveBeenCalled();
    expect(onExhausted).toHaveBeenCalledTimes(1);
  });

  it("cancels pending timers and suppresses callbacks on cleanup/unmount", async () => {
    vi.useFakeTimers();
    const cancelSpy = vi.fn((id: ReturnType<typeof setTimeout>) =>
      clearTimeout(id),
    );
    const fetchBilling = vi
      .fn<() => Promise<BillingStatus | null>>()
      .mockResolvedValue(makeBillingStatus("free"));
    const onPending = vi.fn();
    const onActivated = vi.fn();
    const onExhausted = vi.fn();

    const stop = startBillingActivationPoll({
      fetchBilling,
      onPending,
      onActivated,
      onExhausted,
      cancel: cancelSpy,
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(fetchBilling).toHaveBeenCalledTimes(1);
    expect(onPending).toHaveBeenCalledTimes(1);

    stop();
    expect(cancelSpy).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchBilling).toHaveBeenCalledTimes(1);
    expect(onActivated).not.toHaveBeenCalled();
    expect(onExhausted).not.toHaveBeenCalled();
  });
});
