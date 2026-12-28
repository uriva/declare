import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const posthogMock = vi.hoisted(() => ({
  init: vi.fn(),
  capture: vi.fn(),
  identify: vi.fn(),
  reset: vi.fn(),
}));

vi.mock("posthog-js", () => ({
  default: posthogMock,
}));

import {
  identifyAnalyticsUser,
  initAnalytics,
  MAX_PENDING_ANALYTICS_EVENTS,
  resetAnalyticsStateForTests,
  resetAnalyticsUser,
  trackEvent,
} from "../src/lib/analytics";

const setWindowLocation = (href: string) => {
  const url = new URL(href);
  vi.stubGlobal("window", {
    location: {
      hostname: url.hostname,
      pathname: url.pathname,
      search: url.search,
      href: url.href,
    },
  });
};

describe("client analytics pre-init queue", () => {
  beforeEach(() => {
    resetAnalyticsStateForTests();
    posthogMock.init.mockReset();
    posthogMock.capture.mockReset();
    posthogMock.identify.mockReset();
    posthogMock.reset.mockReset();
    setWindowLocation("https://declare.example.com/");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    resetAnalyticsStateForTests();
  });

  it("buffers pre-init trackEvent calls and flushes them in order after initAnalytics", () => {
    const props = { source: "hero" };
    trackEvent("explainer_video_played");
    trackEvent("connect_modal_opened", props);
    props.source = "mutated_later";

    // Nothing sent before PostHog initializes
    expect(posthogMock.capture).not.toHaveBeenCalled();

    initAnalytics({
      posthogToken: "phc_client_test",
      posthogHost: "https://analytics.example.com",
    });

    expect(posthogMock.init).toHaveBeenCalledTimes(1);
    expect(posthogMock.capture.mock.calls).toEqual([
      ["$pageview", { $current_url: "https://declare.example.com/" }],
      ["explainer_video_played", undefined],
      ["connect_modal_opened", { source: "hero" }],
    ]);

    // Subsequent events capture immediately and queue is not replayed on repeat init
    trackEvent("billing_modal_opened", { plan: "pro" });
    initAnalytics({
      posthogToken: "phc_client_test",
      posthogHost: "https://analytics.example.com",
    });

    expect(posthogMock.capture).toHaveBeenCalledTimes(4);
    expect(posthogMock.capture).toHaveBeenLastCalledWith("billing_modal_opened", {
      plan: "pro",
    });
  });

  it("bounds the pre-init event queue at MAX_PENDING_ANALYTICS_EVENTS", () => {
    for (let i = 0; i < MAX_PENDING_ANALYTICS_EVENTS + 15; i += 1) {
      trackEvent(`queued_event_${i}`, { index: i });
    }

    initAnalytics({
      posthogToken: "phc_client_test",
      posthogHost: "https://analytics.example.com",
    });

    // 1 initial $pageview + MAX_PENDING_ANALYTICS_EVENTS queued events
    expect(posthogMock.capture).toHaveBeenCalledTimes(
      1 + MAX_PENDING_ANALYTICS_EVENTS,
    );
    expect(posthogMock.capture.mock.calls[1]).toEqual([
      "queued_event_0",
      { index: 0 },
    ]);
    expect(
      posthogMock.capture.mock.calls[MAX_PENDING_ANALYTICS_EVENTS],
    ).toEqual([
      `queued_event_${MAX_PENDING_ANALYTICS_EVENTS - 1}`,
      { index: MAX_PENDING_ANALYTICS_EVENTS - 1 },
    ]);
  });

  it("applies pre-init identifyAnalyticsUser on init and clears pre-init buffers on resetAnalyticsUser", () => {
    trackEvent("explainer_video_played");
    identifyAnalyticsUser("  Alice@Example.com ");

    // Reset before init discards buffered events and identity
    resetAnalyticsUser();
    expect(posthogMock.reset).not.toHaveBeenCalled();

    trackEvent("second_session_event");
    identifyAnalyticsUser("bob@example.com");

    initAnalytics({
      posthogToken: "phc_client_test",
      posthogHost: "https://analytics.example.com",
    });

    expect(posthogMock.identify).toHaveBeenCalledTimes(1);
    expect(posthogMock.identify).toHaveBeenCalledWith("bob@example.com");
    expect(posthogMock.capture.mock.calls).toEqual([
      ["$pageview", { $current_url: "https://declare.example.com/" }],
      ["second_session_event", undefined],
    ]);

    // Identify happens before $pageview and flushed events
    expect(posthogMock.identify.mock.invocationCallOrder[0]).toBeLessThan(
      posthogMock.capture.mock.invocationCallOrder[0],
    );
  });

  it("does not initialize or flush queued events on localhost or without a token, and ignores empty event names", () => {
    trackEvent("");
    trackEvent("explainer_video_played");

    initAnalytics({ posthogToken: "", posthogHost: "https://analytics.example.com" });
    expect(posthogMock.init).not.toHaveBeenCalled();
    expect(posthogMock.capture).not.toHaveBeenCalled();

    setWindowLocation("http://localhost:5173/");
    initAnalytics({
      posthogToken: "phc_client_test",
      posthogHost: "https://analytics.example.com",
    });
    expect(posthogMock.init).not.toHaveBeenCalled();
    expect(posthogMock.capture).not.toHaveBeenCalled();

    // Moving to a non-localhost origin initializes and flushes only valid queued events
    setWindowLocation("https://declare.example.com/landing");
    initAnalytics({
      posthogToken: "phc_client_test",
      posthogHost: "https://analytics.example.com",
    });
    expect(posthogMock.capture.mock.calls).toEqual([
      ["$pageview", { $current_url: "https://declare.example.com/landing" }],
      ["explainer_video_played", undefined],
    ]);
  });
});
