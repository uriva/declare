import { api } from "../api";

export type PushNotificationState =
  | "unsupported"
  | "ios_install_required"
  | "default"
  | "enabled"
  | "denied";

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

const FAVICON_BASE_HREF = "/favicon.svg";

const FAVICON_UNREAD_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">',
  '<circle cx="32" cy="32" r="32" fill="#0A0A0A"/>',
  '<circle cx="28" cy="37" r="10.5" stroke="#FFFFFF" stroke-width="4.2"/>',
  '<line x1="38.5" y1="16" x2="38.5" y2="47.5" stroke="#FFFFFF" stroke-width="4.2" stroke-linecap="round"/>',
  '<circle cx="46.5" cy="46" r="2.6" fill="#FFFFFF"/>',
  '<circle cx="51" cy="13" r="13" fill="#0A0A0A"/>',
  '<circle cx="51" cy="13" r="9.5" fill="#EF4444"/>',
  "</svg>",
].join("");

export const buildFaviconHref = (hasUnread: boolean): string =>
  hasUnread
    ? `data:image/svg+xml,${encodeURIComponent(FAVICON_UNREAD_SVG)}`
    : FAVICON_BASE_HREF;

let lastFaviconUnread: boolean | null = null;

export const syncFaviconDot = (hasUnread: boolean): void => {
  if (typeof document === "undefined") return;
  if (lastFaviconUnread === hasUnread) return;
  lastFaviconUnread = hasUnread;

  const href = buildFaviconHref(hasUnread);
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    link.type = "image/svg+xml";
    document.head.appendChild(link);
  }
  link.href = href;
};

export const resetFaviconCacheForTests = (): void => {
  lastFaviconUnread = null;
};

export const syncAppBadge = async (unreadCount: number): Promise<void> => {
  if (typeof navigator === "undefined") return;
  const count = Number.isFinite(unreadCount)
    ? Math.max(0, Math.floor(unreadCount))
    : 0;

  const nav = navigator as Navigator & {
    setAppBadge?: (contents?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };

  try {
    if (count > 0 && typeof nav.setAppBadge === "function") {
      await nav.setAppBadge(count);
    } else if (typeof nav.clearAppBadge === "function") {
      await nav.clearAppBadge();
    } else if (count === 0 && typeof nav.setAppBadge === "function") {
      await nav.setAppBadge(0);
    }
  } catch {
    // ignore unsupported or permission-restricted badging calls
  }

  try {
    navigator.serviceWorker?.controller?.postMessage({
      type: "declare:badge",
      count,
    });
  } catch {
    // ignore SW messaging failure
  }
};

export const urlBase64ToUint8Array = (
  base64Url: string,
): Uint8Array<ArrayBuffer> => {
  const padded = base64Url.trim().replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  const raw = atob(padded + "=".repeat(padLen));
  const buf = new ArrayBuffer(raw.length);
  const out = new Uint8Array(buf);
  for (let i = 0; i < raw.length; i++) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
};

export const isStandaloneDisplayMode = (): boolean => {
  if (typeof window === "undefined") return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return (
    nav.standalone === true ||
    window.matchMedia?.("(display-mode: standalone)").matches === true
  );
};

export const isIosBrowser = (): boolean => {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  const isTouchMac =
    navigator.platform === "MacIntel" && (navigator.maxTouchPoints ?? 0) > 1;
  return /iPad|iPhone|iPod/.test(ua) || isTouchMac;
};

let swRegistrationPromise: Promise<ServiceWorkerRegistration | null> | null =
  null;

export const registerServiceWorker =
  (): Promise<ServiceWorkerRegistration | null> => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
      return Promise.resolve(null);
    }
    if (!swRegistrationPromise) {
      swRegistrationPromise = navigator.serviceWorker
        .register("/sw.js", { scope: "/", updateViaCache: "none" })
        .catch(() => null);
    }
    return swRegistrationPromise;
  };

const supportsPushApi = (): boolean =>
  typeof window !== "undefined" &&
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window;

export const getPushNotificationState =
  async (): Promise<PushNotificationState> => {
    if (!supportsPushApi()) {
      if (isIosBrowser() && !isStandaloneDisplayMode()) {
        return "ios_install_required";
      }
      return "unsupported";
    }
    if (Notification.permission === "denied") {
      return "denied";
    }
    if (Notification.permission !== "granted") {
      return "default";
    }
    const reg = await registerServiceWorker();
    if (!reg) return "default";
    try {
      const sub = await reg.pushManager.getSubscription();
      return sub ? "enabled" : "default";
    } catch {
      return "default";
    }
  };

const serializeSubscription = (
  sub: PushSubscription,
): { endpoint: string; keys: { p256dh: string; auth: string } } | null => {
  const json = sub.toJSON();
  const endpoint = json.endpoint?.trim();
  const p256dh = json.keys?.p256dh?.trim();
  const auth = json.keys?.auth?.trim();
  if (!endpoint || !p256dh || !auth) return null;
  return { endpoint, keys: { p256dh, auth } };
};

export const enablePushNotifications = async (): Promise<{
  state: PushNotificationState;
  error?: string;
}> => {
  if (!supportsPushApi()) {
    if (isIosBrowser() && !isStandaloneDisplayMode()) {
      return { state: "ios_install_required" };
    }
    return { state: "unsupported" };
  }

  let permission = Notification.permission;
  if (permission === "default") {
    permission = await Notification.requestPermission();
  }
  if (permission !== "granted") {
    return { state: permission === "denied" ? "denied" : "default" };
  }

  const reg = await registerServiceWorker();
  if (!reg) {
    return { state: "unsupported", error: "Service worker unavailable" };
  }
  const readyReg = (await navigator.serviceWorker.ready.catch(() => reg)) || reg;

  const { publicKey } = await api.getPushPublicKey();
  const applicationServerKey = urlBase64ToUint8Array(publicKey);

  let sub = await readyReg.pushManager.getSubscription();
  if (sub) {
    // If the browser's existing subscription used a different VAPID key, re-subscribe cleanly.
    const existingKey = sub.options?.applicationServerKey;
    if (existingKey) {
      const existingBytes = new Uint8Array(existingKey);
      const mismatch =
        existingBytes.length !== applicationServerKey.length ||
        existingBytes.some((b, idx) => b !== applicationServerKey[idx]);
      if (mismatch) {
        await sub.unsubscribe().catch(() => undefined);
        sub = null;
      }
    }
  }

  if (!sub) {
    sub = await readyReg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey,
    });
  }

  const serialized = serializeSubscription(sub);
  if (!serialized) {
    return { state: "default", error: "Browser did not provide push keys" };
  }
  await api.subscribePush(serialized);
  return { state: "enabled" };
};

export const syncExistingPushSubscription = async (): Promise<
  PushNotificationState
> => {
  if (!supportsPushApi()) {
    return isIosBrowser() && !isStandaloneDisplayMode()
      ? "ios_install_required"
      : "unsupported";
  }
  if (Notification.permission === "denied") return "denied";
  if (Notification.permission !== "granted") return "default";

  const reg = await registerServiceWorker();
  if (!reg) return "default";

  try {
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return "default";
    const serialized = serializeSubscription(sub);
    if (!serialized) return "default";
    await api.subscribePush(serialized);
    return "enabled";
  } catch {
    return "default";
  }
};

export const disablePushNotifications = async (): Promise<PushNotificationState> => {
  if (!supportsPushApi()) return "unsupported";
  const reg = await registerServiceWorker();
  if (reg) {
    const sub = await reg.pushManager.getSubscription().catch(() => null);
    if (sub) {
      await api.unsubscribePush(sub.endpoint).catch(() => undefined);
      await sub.unsubscribe().catch(() => undefined);
    }
  }
  return Notification.permission === "denied" ? "denied" : "default";
};
