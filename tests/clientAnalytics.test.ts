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
  trackAgentPromptCopied,
  trackEvent,
  trackEventOnce,
  trackExplainerVideoEnded,
  trackExplainerVideoProgress,
  trackLandingCtaClicked,
  trackLandingOutboundClicked,
  trackLandingTabSelected,
  trackSigninEmailFocused,
  trackSigninFormSubmitted,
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

  it("tracks landing funnel events and deduplicates per-milestone video progress and email focus", () => {
    initAnalytics({
      posthogToken: "phc_client_test",
      posthogHost: "https://analytics.example.com",
    });
    posthogMock.capture.mockClear();

    trackLandingCtaClicked("nav_sign_in", "/");
    trackLandingCtaClicked("hero_start_free", "/");
    trackLandingCtaClicked("hero_watch_walkthrough", "/");
    trackLandingCtaClicked("demo_post_video_start_free", "/");
    trackLandingCtaClicked("demo_mobile_start_free", "/");
    trackLandingCtaClicked("pricing_free", "/");
    trackLandingCtaClicked("pricing_pro", "/");
    trackLandingCtaClicked("how_it_works_sign_in", "/how-it-works");
    trackLandingTabSelected("issues");
    expect(trackSigninEmailFocused("/")).toBe(true);
    expect(trackSigninEmailFocused("/")).toBe(false);
    trackSigninFormSubmitted("/", "sent");
    trackSigninFormSubmitted("/", "error");
    trackAgentPromptCopied("landing");
    trackAgentPromptCopied("how_it_works", "prompt");
    trackLandingOutboundClicked("github", "nav");
    trackLandingOutboundClicked("self_host", "footer");

    // Invalid durations/times are ignored
    expect(trackExplainerVideoProgress(10, 0)).toEqual([]);
    expect(trackExplainerVideoProgress(Number.NaN, 100)).toEqual([]);
    expect(trackExplainerVideoProgress(-5, 100)).toEqual([]);

    // Milestones fire at most once even when scrubbed or revisited
    expect(trackExplainerVideoProgress(24, 100)).toEqual([]);
    expect(trackExplainerVideoProgress(25, 100)).toEqual([25]);
    expect(trackExplainerVideoProgress(30, 100)).toEqual([]);
    expect(trackExplainerVideoProgress(80, 100)).toEqual([50, 75]);
    expect(trackExplainerVideoProgress(50, 100)).toEqual([]);
    expect(trackExplainerVideoEnded()).toBe(true);
    expect(trackExplainerVideoEnded()).toBe(false);
    expect(trackExplainerVideoProgress(100, 100)).toEqual([]);

    // Generic trackEventOnce deduplicates by key
    expect(trackEventOnce("once-key", "explainer_video_played")).toBe(true);
    expect(trackEventOnce("once-key", "explainer_video_played")).toBe(false);

    expect(posthogMock.capture.mock.calls).toEqual([
      ["landing_cta_clicked", { cta: "nav_sign_in", page: "/" }],
      ["landing_cta_clicked", { cta: "hero_start_free", page: "/" }],
      ["landing_cta_clicked", { cta: "hero_watch_walkthrough", page: "/" }],
      ["landing_cta_clicked", { cta: "demo_post_video_start_free", page: "/" }],
      ["landing_cta_clicked", { cta: "demo_mobile_start_free", page: "/" }],
      ["landing_cta_clicked", { cta: "pricing_free", page: "/" }],
      ["landing_cta_clicked", { cta: "pricing_pro", page: "/" }],
      ["landing_cta_clicked", { cta: "how_it_works_sign_in", page: "/how-it-works" }],
      ["landing_tab_selected", { tab: "issues" }],
      ["signin_email_focused", { page: "/" }],
      ["signin_form_submitted", { page: "/", status: "sent" }],
      ["signin_form_submitted", { page: "/", status: "error" }],
      ["agent_prompt_copied", { source: "landing" }],
      ["agent_prompt_copied", { source: "how_it_works", format: "prompt" }],
      ["landing_outbound_clicked", { target: "github", location: "nav" }],
      ["landing_outbound_clicked", { target: "self_host", location: "footer" }],
      ["explainer_video_progress", { milestone: 25 }],
      ["explainer_video_progress", { milestone: 50 }],
      ["explainer_video_progress", { milestone: 75 }],
      ["explainer_video_progress", { milestone: 100 }],
      ["explainer_video_played", undefined],
    ]);
  });

  it("safely no-ops without queueing when window is undefined (SSR)", () => {
    vi.stubGlobal("window", undefined);
    trackLandingCtaClicked("hero_start_free", "/");
    expect(trackSigninEmailFocused("/")).toBe(false);
    expect(trackExplainerVideoProgress(50, 100)).toEqual([]);

    setWindowLocation("https://declare.example.com/");
    initAnalytics({
      posthogToken: "phc_client_test",
      posthogHost: "https://analytics.example.com",
    });

    expect(posthogMock.capture.mock.calls).toEqual([
      ["$pageview", { $current_url: "https://declare.example.com/" }],
    ]);
  });
});
