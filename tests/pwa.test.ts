import { describe, expect, it, vi } from "vitest";
import {
  buildFaviconHref,
  syncAppBadge,
  urlBase64ToUint8Array,
} from "../src/lib/pwa";

describe("pwa helpers", () => {
  it("switches between clean favicon and red-dot unread favicon SVG", () => {
    expect(buildFaviconHref(false)).toBe("/favicon.svg");
    const unreadHref = buildFaviconHref(true);
    expect(unreadHref.startsWith("data:image/svg+xml,")).toBe(true);
    const decoded = decodeURIComponent(unreadHref.slice("data:image/svg+xml,".length));
    expect(decoded).toContain("#EF4444");
    expect(decoded).toContain("<svg");
  });

  it("decodes base64url VAPID public keys to Uint8Array", () => {
    const bytes = urlBase64ToUint8Array("BAECAwQFBgcICQo");
    expect(Array.from(bytes)).toEqual([4, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("calls navigator.setAppBadge for positive counts and clearAppBadge for zero", async () => {
    const setAppBadge = vi.fn().mockResolvedValue(undefined);
    const clearAppBadge = vi.fn().mockResolvedValue(undefined);
    const postMessage = vi.fn();

    const originalNavigator = globalThis.navigator;
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        setAppBadge,
        clearAppBadge,
        serviceWorker: { controller: { postMessage } },
      },
    });

    try {
      await syncAppBadge(3);
      expect(setAppBadge).toHaveBeenCalledWith(3);
      expect(clearAppBadge).not.toHaveBeenCalled();
      expect(postMessage).toHaveBeenCalledWith({ type: "declare:badge", count: 3 });

      await syncAppBadge(0);
      expect(clearAppBadge).toHaveBeenCalledTimes(1);
      expect(postMessage).toHaveBeenCalledWith({ type: "declare:badge", count: 0 });
    } finally {
      Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: originalNavigator,
      });
    }
  });
});
