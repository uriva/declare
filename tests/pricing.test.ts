import { describe, expect, it } from "vitest";
import {
  DECLARE_PLANS,
  getPlanSpec,
  isPaidPlanId,
  isUnlimitedUserEmail,
  normalizePlanId,
  resolveEffectivePlanId,
} from "../src/lib/pricing";

describe("declare infra-only pricing helpers", () => {
  it("defines Free ($0, 1 project) and Pro ($5/mo, unlimited projects + collaborators)", () => {
    expect(DECLARE_PLANS.map((p) => p.id)).toEqual(["free", "pro"]);
    expect(getPlanSpec("free").priceMonthlyUsd).toBe(0);
    expect(getPlanSpec("free").maxActiveProjects).toBe(1);
    expect(getPlanSpec("free").allowCollaborators).toBe(false);

    expect(getPlanSpec("pro").priceMonthlyUsd).toBe(5);
    expect(getPlanSpec("pro").maxActiveProjects).toBeNull();
    expect(getPlanSpec("pro").allowCollaborators).toBe(true);
  });

  it("normalizes legacy starter subscriptions cleanly to pro", () => {
    expect(normalizePlanId("starter")).toBe("pro");
    expect(normalizePlanId("PRO")).toBe("pro");
    expect(normalizePlanId("unknown")).toBe("free");
    expect(isPaidPlanId("pro")).toBe(true);
    expect(isPaidPlanId("starter")).toBe(true);
    expect(isPaidPlanId("free")).toBe(false);
  });

  it("falls back to free when a paid subscription is canceled or unpaid", () => {
    expect(
      resolveEffectivePlanId({ plan: "pro", subscriptionStatus: "active" }),
    ).toBe("pro");
    expect(
      resolveEffectivePlanId({ plan: "starter", subscriptionStatus: "trialing" }),
    ).toBe("pro");
    expect(
      resolveEffectivePlanId({ plan: "pro", subscriptionStatus: "canceled" }),
    ).toBe("free");
    expect(
      resolveEffectivePlanId({ plan: "starter", subscriptionStatus: "unpaid" }),
    ).toBe("free");
  });

  it("recognizes admin and comma-separated unlimited emails case-insensitively", () => {
    expect(
      isUnlimitedUserEmail("Admin@Example.com", "admin@example.com"),
    ).toBe(true);
    expect(
      isUnlimitedUserEmail(
        "vip@example.com",
        "admin@example.com",
        "partner@example.com, VIP@example.com ",
      ),
    ).toBe(true);
    expect(
      isUnlimitedUserEmail("regular@example.com", "admin@example.com"),
    ).toBe(false);
    expect(isUnlimitedUserEmail("regular@example.com", "")).toBe(false);
  });
});
