import posthog from "posthog-js";

export interface AnalyticsConfig {
  posthogToken: string;
  posthogHost: string;
}

let initialized = false;
let lastTrackedPath: string | null = null;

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
  if (!initialized || !event) return;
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
  trackPageview();
};

export const identifyAnalyticsUser = (email: string | null | undefined): void => {
  if (!initialized || !email) return;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return;
  posthog.identify(normalized);
};

export const resetAnalyticsUser = (): void => {
  if (!initialized) return;
  posthog.reset();
  lastTrackedPath = null;
};
