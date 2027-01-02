import posthog from "posthog-js";

export interface AnalyticsConfig {
  posthogToken: string;
  posthogHost: string;
}

interface QueuedAnalyticsEvent {
  event: string;
  properties?: Record<string, unknown>;
}

export const MAX_PENDING_ANALYTICS_EVENTS = 50;

export const VIDEO_PROGRESS_MILESTONES = [25, 50, 75, 100] as const;
export type VideoProgressMilestone = (typeof VIDEO_PROGRESS_MILESTONES)[number];

export type LandingCta =
  | "nav_sign_in"
  | "hero_start_free"
  | "hero_watch_walkthrough"
  | "demo_post_video_start_free"
  | "demo_mobile_start_free"
  | "pricing_free"
  | "pricing_pro"
  | "how_it_works_sign_in";

export type LandingPage = "/" | "/how-it-works";

export type LandingOutboundTarget =
  | "github"
  | "how_it_works"
  | "blog"
  | "essay"
  | "skill_md"
  | "self_host";

export type LandingOutboundLocation = "nav" | "demo" | "pricing" | "footer";

let initialized = false;
let lastTrackedPath: string | null = null;
let pendingEvents: QueuedAnalyticsEvent[] = [];
let pendingIdentity: string | null = null;
const firedOnceKeys = new Set<string>();

const isLocalhost = (): boolean => {
  if (typeof window === "undefined") return true;
  const host = window.location.hostname;
  return host === "localhost" || host === "127.0.0.1";
};

export const trackPageview = (path?: string): void => {
  if (!initialized || typeof window === "undefined") return;
  const target = path ?? `${window.location.pathname}${window.location.search}`;
  if (target === lastTrackedPath) return;
  lastTrackedPath = target;
  posthog.capture("$pageview", { $current_url: window.location.href });
};

export const trackEvent = (
  event: string,
  properties?: Record<string, unknown>,
): void => {
  if (!event || typeof window === "undefined") return;
  if (!initialized) {
    if (pendingEvents.length < MAX_PENDING_ANALYTICS_EVENTS) {
      pendingEvents.push({
        event,
        properties: properties ? { ...properties } : undefined,
      });
    }
    return;
  }
  posthog.capture(event, properties);
};

export const trackEventOnce = (
  key: string,
  event: string,
  properties?: Record<string, unknown>,
): boolean => {
  if (!key || !event || typeof window === "undefined") return false;
  if (firedOnceKeys.has(key)) return false;
  firedOnceKeys.add(key);
  trackEvent(event, properties);
  return true;
};

export const trackLandingCtaClicked = (
  cta: LandingCta,
  page: LandingPage,
): void => {
  trackEvent("landing_cta_clicked", { cta, page });
};

export const trackLandingTabSelected = (tab: string): void => {
  trackEvent("landing_tab_selected", { tab });
};

export const trackExplainerVideoProgress = (
  currentTime: number,
  duration: number,
): VideoProgressMilestone[] => {
  if (
    !Number.isFinite(duration) ||
    duration <= 0 ||
    !Number.isFinite(currentTime) ||
    currentTime < 0
  ) {
    return [];
  }
  const pct = (currentTime / duration) * 100;
  const reached: VideoProgressMilestone[] = [];
  for (const milestone of VIDEO_PROGRESS_MILESTONES) {
    if (
      pct >= milestone &&
      trackEventOnce(
        `explainer_video_progress:${milestone}`,
        "explainer_video_progress",
        { milestone },
      )
    ) {
      reached.push(milestone);
    }
  }
  return reached;
};

export const trackExplainerVideoEnded = (): boolean =>
  trackEventOnce(
    "explainer_video_progress:100",
    "explainer_video_progress",
    { milestone: 100 },
  );

export const trackSigninEmailFocused = (page: LandingPage): boolean =>
  trackEventOnce(`signin_email_focused:${page}`, "signin_email_focused", {
    page,
  });

export const trackSigninFormSubmitted = (
  page: LandingPage,
  status: "sent" | "error",
): void => {
  trackEvent("signin_form_submitted", { page, status });
};

export const trackAgentPromptCopied = (
  source: string,
  format?: string,
): void => {
  trackEvent("agent_prompt_copied", format ? { source, format } : { source });
};

export const trackLandingOutboundClicked = (
  target: LandingOutboundTarget,
  location: LandingOutboundLocation,
): void => {
  trackEvent("landing_outbound_clicked", { target, location });
};

export const initAnalytics = (
  config: AnalyticsConfig | null | undefined,
): void => {
  if (initialized || !config?.posthogToken || isLocalhost()) return;
  posthog.init(config.posthogToken, {
    api_host: config.posthogHost || "https://us.i.posthog.com",
    person_profiles: "identified_only",
    capture_pageview: false,
    capture_pageleave: true,
  });
  initialized = true;
  if (pendingIdentity) {
    const email = pendingIdentity;
    pendingIdentity = null;
    posthog.identify(email);
  }
  trackPageview();
  if (pendingEvents.length > 0) {
    const queued = pendingEvents;
    pendingEvents = [];
    for (const item of queued) {
      posthog.capture(item.event, item.properties);
    }
  }
};

export const identifyAnalyticsUser = (email: string | null | undefined): void => {
  if (!email) return;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return;
  if (!initialized) {
    pendingIdentity = normalized;
    return;
  }
  posthog.identify(normalized);
};

export const resetAnalyticsUser = (): void => {
  pendingEvents = [];
  pendingIdentity = null;
  if (!initialized) return;
  posthog.reset();
  lastTrackedPath = null;
};

export const resetAnalyticsStateForTests = (): void => {
  initialized = false;
  lastTrackedPath = null;
  pendingEvents = [];
  pendingIdentity = null;
  firedOnceKeys.clear();
};
