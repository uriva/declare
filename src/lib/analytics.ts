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

let initialized = false;
let lastTrackedPath: string | null = null;
let pendingEvents: QueuedAnalyticsEvent[] = [];
let pendingIdentity: string | null = null;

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
  if (!event) return;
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
};
