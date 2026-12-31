import { describe, expect, it } from "vitest";
import {
  buildOnboardingTourSteps,
  computeTourPopoverPosition,
  hasCompletedOnboardingTour,
  markOnboardingTourCompleted,
  ONBOARDING_TOUR_STORAGE_KEY,
  shouldAutoStartOnboardingTour,
} from "../src/lib/onboardingTour";

describe("onboardingTour", () => {
  it("builds 7 clear tour steps covering all primary UI areas", () => {
    const steps = buildOnboardingTourSteps("⌘K");
    expect(steps.map((s) => s.id)).toEqual([
      "document",
      "highlights",
      "chat",
      "issues",
      "knowledge",
      "log",
      "ask-claire",
    ]);
    expect(steps[6].description).toContain("⌘K");
  });

  it("auto-starts only once for new users on a starter project", () => {
    expect(
      shouldAutoStartOnboardingTour({
        completed: false,
        isStarterProject: true,
        projectsCount: 1,
        isKilled: false,
      }),
    ).toBe(true);

    expect(
      shouldAutoStartOnboardingTour({
        completed: true,
        isStarterProject: true,
        projectsCount: 1,
        isKilled: false,
      }),
    ).toBe(false);

    expect(
      shouldAutoStartOnboardingTour({
        completed: false,
        isStarterProject: false,
        projectsCount: 1,
        isKilled: false,
      }),
    ).toBe(false);

    expect(
      shouldAutoStartOnboardingTour({
        completed: false,
        isStarterProject: true,
        projectsCount: 3,
        isKilled: false,
      }),
    ).toBe(false);
  });

  it("persists tour completion cleanly in storage", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };

    expect(hasCompletedOnboardingTour(storage)).toBe(false);
    markOnboardingTourCompleted(storage);
    expect(store.get(ONBOARDING_TOUR_STORAGE_KEY)).toBe("done");
    expect(hasCompletedOnboardingTour(storage)).toBe(true);
  });

  it("places and clamps the popover within the viewport bounds", () => {
    const belowTab = computeTourPopoverPosition({
      target: { top: 60, left: 100, width: 70, height: 32 },
      viewportWidth: 1280,
      viewportHeight: 800,
      popoverWidth: 320,
      popoverHeight: 180,
      preferredPlacement: "bottom",
    });
    expect(belowTab.placement).toBe("bottom");
    expect(belowTab.top).toBe(106);
    expect(belowTab.left).toBeGreaterThanOrEqual(16);

    // Near right edge: clamps left so it stays fully visible
    const rightEdge = computeTourPopoverPosition({
      target: { top: 60, left: 1180, width: 90, height: 32 },
      viewportWidth: 1280,
      viewportHeight: 800,
      popoverWidth: 320,
      popoverHeight: 180,
      preferredPlacement: "bottom",
    });
    expect(rightEdge.left + 320).toBeLessThanOrEqual(1280 - 16);

    // Tall full-height target falls back cleanly inside viewport
    const fullDoc = computeTourPopoverPosition({
      target: { top: 100, left: 260, width: 760, height: 680 },
      viewportWidth: 1280,
      viewportHeight: 800,
      popoverWidth: 320,
      popoverHeight: 180,
      preferredPlacement: "top",
    });
    expect(fullDoc.top).toBeGreaterThanOrEqual(16);
    expect(fullDoc.top + 180).toBeLessThanOrEqual(800 - 16);
  });
});
