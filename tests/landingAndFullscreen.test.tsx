import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LoginView } from "../src/components/LoginView";
import {
  requestVideoFullscreen,
  type FullscreenCapableVideo,
} from "../src/lib/videoFullscreen";

describe("requestVideoFullscreen fallback chain", () => {
  it("uses standard requestFullscreen when it resolves", async () => {
    const onFallbackModal = vi.fn();
    const video: FullscreenCapableVideo = {
      readyState: 2,
      requestFullscreen: vi.fn().mockResolvedValue(undefined),
      webkitEnterFullscreen: vi.fn(),
    };

    const outcome = await requestVideoFullscreen(video, { onFallbackModal });

    expect(outcome).toBe("native");
    expect(video.requestFullscreen).toHaveBeenCalledTimes(1);
    expect(video.webkitEnterFullscreen).not.toHaveBeenCalled();
    expect(onFallbackModal).not.toHaveBeenCalled();
  });

  it("falls back to webkitRequestFullscreen when requestFullscreen rejects", async () => {
    const onFallbackModal = vi.fn();
    const video: FullscreenCapableVideo = {
      readyState: 2,
      requestFullscreen: vi.fn().mockRejectedValue(new Error("Disallowed")),
      webkitRequestFullscreen: vi.fn().mockResolvedValue(undefined),
      webkitEnterFullscreen: vi.fn(),
    };

    const outcome = await requestVideoFullscreen(video, { onFallbackModal });

    expect(outcome).toBe("webkit-request");
    expect(video.webkitRequestFullscreen).toHaveBeenCalledTimes(1);
    expect(onFallbackModal).not.toHaveBeenCalled();
  });

  it("falls back to webkitEnterFullscreen on iOS when requestFullscreen rejects and metadata is loaded", async () => {
    const onFallbackModal = vi.fn();
    const video: FullscreenCapableVideo = {
      readyState: 1,
      requestFullscreen: vi.fn().mockRejectedValue(new Error("WebView blocked")),
      webkitEnterFullscreen: vi.fn(),
    };

    const outcome = await requestVideoFullscreen(video, { onFallbackModal });

    expect(outcome).toBe("webkit-enter");
    expect(video.webkitEnterFullscreen).toHaveBeenCalledTimes(1);
    expect(onFallbackModal).not.toHaveBeenCalled();
  });

  it("waits for loadedmetadata before calling webkitEnterFullscreen when readyState is 0", async () => {
    const onFallbackModal = vi.fn();
    const listeners = new Map<string, () => void>();
    const video: FullscreenCapableVideo = {
      readyState: 0,
      load: vi.fn(() => {
        video.readyState = 1;
        listeners.get("loadedmetadata")?.();
      }),
      addEventListener: vi.fn((type, fn) => {
        if (typeof fn === "function") {
          listeners.set(type, fn as () => void);
        }
      }),
      removeEventListener: vi.fn(),
      webkitEnterFullscreen: vi.fn(),
    };

    const outcome = await requestVideoFullscreen(video, {
      onFallbackModal,
      metadataTimeoutMs: 200,
    });

    expect(outcome).toBe("webkit-enter");
    expect(video.load).toHaveBeenCalledTimes(1);
    expect(video.webkitEnterFullscreen).toHaveBeenCalledTimes(1);
    expect(onFallbackModal).not.toHaveBeenCalled();
  });

  it("pauses inline video and opens in-page modal when all native fullscreen APIs fail (e.g. X mobile WebView)", async () => {
    const onFallbackModal = vi.fn();
    const pause = vi.fn();
    const video: FullscreenCapableVideo = {
      readyState: 2,
      pause,
      requestFullscreen: vi.fn().mockRejectedValue(new Error("NotAllowedError")),
      webkitEnterFullscreen: vi.fn(() => {
        throw new Error("InvalidStateError");
      }),
    };

    const outcome = await requestVideoFullscreen(video, { onFallbackModal });

    expect(outcome).toBe("fallback-modal");
    expect(pause).toHaveBeenCalledTimes(1);
    expect(onFallbackModal).toHaveBeenCalledTimes(1);
  });

  it("opens in-page modal when webkitSupportsFullscreen is false", async () => {
    const onFallbackModal = vi.fn();
    const video: FullscreenCapableVideo = {
      readyState: 2,
      webkitSupportsFullscreen: false,
      webkitEnterFullscreen: vi.fn(),
    };

    const outcome = await requestVideoFullscreen(video, { onFallbackModal });

    expect(outcome).toBe("fallback-modal");
    expect(video.webkitEnterFullscreen).not.toHaveBeenCalled();
    expect(onFallbackModal).toHaveBeenCalledTimes(1);
  });

  it("opens in-page modal gracefully when video ref is null", async () => {
    const onFallbackModal = vi.fn();
    const outcome = await requestVideoFullscreen(null, { onFallbackModal });

    expect(outcome).toBe("fallback-modal");
    expect(onFallbackModal).toHaveBeenCalledTimes(1);
  });
});

describe("LoginView redesigned landing page", () => {
  const renderLanding = (
    overrides: Partial<Parameters<typeof LoginView>[0]> = {},
  ) =>
    renderToStaticMarkup(
      <LoginView
        theme="light"
        onToggleTheme={() => {}}
        onOpenBlog={() => {}}
        onOpenHowItWorks={() => {}}
        onAuthenticated={() => {}}
        {...overrides}
      />,
    );

  it("renders direct above-the-fold sign-in, interactive preview tabs, and no self-sabotaging copy", () => {
    const html = renderLanding();

    expect(html).toContain("Stop babysitting agent chat threads.");
    expect(html).toContain('id="sign-in"');
    expect(html).toContain('type="email"');
    expect(html).toContain("Start free");
    expect(html).toContain("connect your local agent whenever you&#x27;re at your laptop");

    // Interactive product preview tabs
    expect(html).toContain("Living State");
    expect(html).toContain("Issue Queue");
    expect(html).toContain("Proactive Agent");
    expect(html).toContain("Paid checkout conversion");

    // Walkthrough video + fullscreen button
    expect(html).toContain("/declare-26-chats-explainer-light.mp4?v=3");
    expect(html).toContain('preload="metadata"');
    expect(html).toContain('aria-label="Watch explainer video fullscreen"');

    // Removed conversion-sabotaging phrases
    expect(html).not.toContain("Optional · $0");
    expect(html).not.toContain("No account needed");
  });

  it("switches explainer video asset in dark theme and renders workspace CTA when authenticated", () => {
    const html = renderLanding({
      theme: "dark",
      isAuthed: true,
      userEmail: "builder@example.com",
      onOpenWorkspace: () => {},
    });

    expect(html).toContain("/declare-26-chats-explainer.mp4?v=3");
    expect(html).toContain("Signed in as builder");
    expect(html).toContain("Open workspace");
  });
});
