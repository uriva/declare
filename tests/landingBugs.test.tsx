import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LoginView } from "../src/components/LoginView";
import {
  attemptVideoPlay,
  replayVideo,
  requestVideoFullscreen,
  syncVideoTime,
  type FullscreenCapableVideo,
} from "../src/lib/videoFullscreen";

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

describe("videoFullscreen helpers", () => {
  it("uses standard requestFullscreen when supported and skips fallback modal", async () => {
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

  it("falls back to webkitRequestFullscreen when standard requestFullscreen rejects", async () => {
    const onFallbackModal = vi.fn();
    const video: FullscreenCapableVideo = {
      readyState: 2,
      requestFullscreen: vi.fn().mockRejectedValue(new Error("NotAllowedError")),
      webkitRequestFullscreen: vi.fn().mockResolvedValue(undefined),
    };

    const outcome = await requestVideoFullscreen(video, { onFallbackModal });

    expect(outcome).toBe("webkit-request");
    expect(video.webkitRequestFullscreen).toHaveBeenCalledTimes(1);
    expect(onFallbackModal).not.toHaveBeenCalled();
  });

  it("falls back to iOS webkitEnterFullscreen when metadata is already loaded", async () => {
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

  it("pauses inline video and opens lightbox fallback modal when native fullscreen APIs fail", async () => {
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

  it("opens fallback modal when webkitSupportsFullscreen is false or video ref is null", async () => {
    const onFallbackModal = vi.fn();
    const unsupportedVideo: FullscreenCapableVideo = {
      readyState: 2,
      webkitSupportsFullscreen: false,
      webkitEnterFullscreen: vi.fn(),
    };

    expect(
      await requestVideoFullscreen(unsupportedVideo, { onFallbackModal }),
    ).toBe("fallback-modal");
    expect(unsupportedVideo.webkitEnterFullscreen).not.toHaveBeenCalled();
    expect(await requestVideoFullscreen(null, { onFallbackModal })).toBe(
      "fallback-modal",
    );
    expect(onFallbackModal).toHaveBeenCalledTimes(2);
  });

  it("attemptVideoPlay resolves true only when play() actually succeeds", async () => {
    expect(await attemptVideoPlay(null)).toBe(false);
    expect(await attemptVideoPlay({})).toBe(false);
    expect(
      await attemptVideoPlay({
        play: vi.fn().mockResolvedValue(undefined),
      }),
    ).toBe(true);
    expect(
      await attemptVideoPlay({
        play: vi.fn().mockRejectedValue(new Error("NotAllowedError")),
      }),
    ).toBe(false);
    expect(
      await attemptVideoPlay({
        play: () => {
          throw new Error("Unsupported");
        },
      }),
    ).toBe(false);
  });

  it("syncVideoTime copies finite timestamps and ignores invalid or throwing seeks", () => {
    const target = { currentTime: 0 };
    expect(syncVideoTime({ currentTime: 42.5 }, target)).toBe(true);
    expect(target.currentTime).toBe(42.5);

    expect(syncVideoTime({ currentTime: Number.NaN }, target)).toBe(false);
    expect(target.currentTime).toBe(42.5);

    const throwingTarget = {
      get currentTime() {
        return 0;
      },
      set currentTime(_v: number) {
        throw new Error("InvalidStateError");
      },
    };
    expect(syncVideoTime({ currentTime: 12 }, throwingTarget)).toBe(false);
  });

  it("replayVideo resets currentTime to 0 and plays", async () => {
    expect(await replayVideo(null)).toBe(false);

    const video = {
      currentTime: 98.4,
      play: vi.fn().mockResolvedValue(undefined),
    };
    expect(await replayVideo(video)).toBe(true);
    expect(video.currentTime).toBe(0);
    expect(video.play).toHaveBeenCalledTimes(1);

    const failingVideo = {
      currentTime: 50,
      play: vi.fn().mockRejectedValue(new Error("NotAllowedError")),
    };
    expect(await replayVideo(failingVideo)).toBe(false);
    expect(failingVideo.currentTime).toBe(0);
  });
});

describe("LoginView landing page bug fixes", () => {
  it("preserves the dark hero, explainer video, pricing, and footer while wrapping mobile hero pills without clipping", () => {
    const html = renderLanding();

    // Existing landing page structure preserved
    expect(html).toContain("STOP MANAGING");
    expect(html).toContain("CHAT THREADS");
    expect(html).toContain('id="demo"');
    expect(html).toContain('id="sign-in"');
    expect(html).toContain('id="pricing"');
    expect(html).toContain("DECLARE");

    // Hero bottom pill bar wraps cleanly on narrow 375px viewports without horizontal clipping
    const tablistMatch = html.match(
      /<div role="tablist" aria-label="Hero product focus"[^>]*>([\s\S]*?)<\/div>/,
    );
    expect(tablistMatch).not.toBeNull();
    const tablistTag = tablistMatch?.[0] ?? "";
    expect(tablistTag).toContain("flex-wrap");
    expect(tablistTag).toContain("rounded-2xl sm:rounded-full");
    expect(tablistTag).not.toContain("overflow-x-auto");
    expect(tablistTag).not.toContain("no-scrollbar");
    expect(tablistTag).toContain("Desired State");
    expect(tablistTag).toContain("One-Message Issues");
    expect(tablistTag).toContain("Proactive Agent");
  });

  it("removes misleading non-interactive ArrowUpRight icons from the 4 pillar cards while keeping arrows on real links", () => {
    const html = renderLanding();
    const articles = [...html.matchAll(/<article class="lp-pillar-col"[\s\S]*?<\/article>/g)];

    expect(articles).toHaveLength(4);
    for (const [articleHtml] of articles) {
      expect(articleHtml).not.toContain("lucide-arrow-up-right");
    }

    // Real links outside the pillar cards still keep their arrow indicators
    expect(html).toContain("Read the blog post");
    expect(html).toContain("lucide-arrow-up-right");
  });

  it("renders theme-matched explainer video, play overlay, and mobile Fullscreen trigger", () => {
    const lightHtml = renderLanding({ theme: "light" });
    expect(lightHtml).toContain("/declare-26-chats-explainer-light.mp4?v=3");
    expect(lightHtml).toContain('aria-label="Play declare explainer video"');
    expect(lightHtml).toContain('aria-label="Watch explainer video fullscreen"');

    const darkHtml = renderLanding({ theme: "dark" });
    expect(darkHtml).toContain("/declare-26-chats-explainer.mp4?v=3");
    expect(darkHtml).toContain('aria-label="Play declare explainer video"');
  });

  it("surfaces ?auth_error= with an alert in #sign-in when landing with an expired magic link", () => {
    const originalWindow = globalThis.window;
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: {
          origin: "https://declare.example.com",
          pathname: "/",
          search: "?auth_error=expired",
          hash: "",
        },
      },
    });
    try {
      const html = renderLanding();
      expect(html).toContain('role="alert"');
      expect(html).toContain("That sign-in link is invalid or expired.");
    } finally {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: originalWindow,
      });
    }
  });

  it("wires theme reset, guarded playback state, auth_error scroll/clearing, and fullscreen modal fallback in LoginView", () => {
    const src = readFileSync(
      resolve(__dirname, "../src/components/LoginView.tsx"),
      "utf8",
    );

    // 1. Fullscreen lightbox fallback modal with Escape, close, and bidirectional time sync
    expect(src).toContain("requestVideoFullscreen(el,");
    expect(src).toContain('role="dialog"');
    expect(src).toContain('aria-label="Explainer video fullscreen player"');
    expect(src).toContain('e.key === "Escape"');
    expect(src).toContain("syncVideoTime(modalEl, inlineEl)");

    // 2. Guarded videoStarted state & theme-change reset
    expect(src).toContain("attemptVideoPlay(videoRef.current)");
    expect(src).toMatch(/useEffect\(\(\)\s*=>\s*\{\s*setVideoStarted\(false\);\s*\},\s*\[theme\]\)/);

    // 3. Scroll #sign-in into view when ?auth_error= is present & clear error on email edit
    expect(src).toContain('if (!params.get("auth_error")) return;');
    expect(src).toContain('document.getElementById("sign-in")');
    expect(src).toMatch(/setEmail\(e\.target\.value\);\s*if \(error\) setError\(null\);/);
  });

  it("places the #sign-in email card directly before the Tell your agent prompt box with clear non-dismissive copy", () => {
    const html = renderLanding();

    const signInCardIdx = html.indexOf('id="sign-in"');
    const headingIdx = html.indexOf("Start your free workspace");
    const emailInputIdx = html.indexOf('placeholder="you@domain.com"');
    const agentPromptIdx = html.indexOf("Tell your agent");

    expect(signInCardIdx).toBeGreaterThan(-1);
    expect(headingIdx).toBeGreaterThan(signInCardIdx);
    expect(emailInputIdx).toBeGreaterThan(headingIdx);
    expect(agentPromptIdx).toBeGreaterThan(emailInputIdx);

    // Removes self-sabotaging copy while keeping clear free + self-host framing
    expect(html).not.toContain("Use the free hosted workspace");
    expect(html).not.toContain("Optional ·");
    expect(html).not.toContain("No account needed to read the skill or self-host");
    expect(html).toContain(
      "$0 for 1 project, no card required. Magic-link sign-in — or self-host free under MIT.",
    );
    expect(html).toContain(
      "Paste into your coding agent after creating a project, or self-host under MIT.",
    );

    // Preserves Pro sign-in note inside #sign-in
    const proHtml = renderLanding({ initialPlanIntent: "pro" });
    const proCardIdx = proHtml.indexOf('id="sign-in"');
    const proNoteIdx = proHtml.indexOf('data-signin-plan-note="pro"');
    const proAgentIdx = proHtml.indexOf("Tell your agent");
    expect(proCardIdx).toBeGreaterThan(-1);
    expect(proNoteIdx).toBeGreaterThan(proCardIdx);
    expect(proAgentIdx).toBeGreaterThan(proNoteIdx);
  });

  it("links footer Self-hosting to the real README anchor", () => {
    const html = renderLanding();
    const readme = readFileSync(resolve(__dirname, "../README.md"), "utf8");

    expect(readme).toContain("## Self-Hosting (Cloudflare Workers + D1)");
    expect(html).toContain(
      'href="https://github.com/uriva/declare#self-hosting-cloudflare-workers--d1"',
    );
    expect(html).not.toContain('href="https://github.com/uriva/declare#self-hosting"');
  });

  it("shows a compact mobile GitHub link in the header and an accurate 30-min laptop-handoff cue on #sign-in", () => {
    const html = renderLanding();

    // Compact mobile GitHub icon link in top nav without breaking desktop Open source · MIT pill
    expect(html).toContain('aria-label="Open source on GitHub"');
    expect(html).toContain("Open source · MIT");
    const mobileGithubMatch = html.match(
      /<a[^>]*href="https:\/\/github\.com\/uriva\/declare"[^>]*aria-label="Open source on GitHub"[^>]*>/,
    );
    expect(mobileGithubMatch).not.toBeNull();
    expect(mobileGithubMatch?.[0]).toContain("sm:hidden");

    // Accurate mobile laptop-handoff cue matching the 30-minute magic link/code TTL
    const cueMatch = html.match(
      /<p[^>]*data-mobile-handoff-cue[^>]*>([\s\S]*?)<\/p>/,
    );
    expect(cueMatch).not.toBeNull();
    expect(cueMatch?.[0]).toContain("sm:hidden");
    expect(cueMatch?.[1]).toContain("laptop");
    expect(cueMatch?.[1]).toContain("30 min");
  });

  it("wires landing funnel analytics hooks in LoginView and AgentPromptBox", () => {
    const loginSrc = readFileSync(
      resolve(__dirname, "../src/components/LoginView.tsx"),
      "utf8",
    );
    const promptSrc = readFileSync(
      resolve(__dirname, "../src/components/AgentPromptBox.tsx"),
      "utf8",
    );

    expect(loginSrc).toContain("trackLandingCtaClicked");
    expect(loginSrc).toContain("trackLandingTabSelected");
    expect(loginSrc).toContain("trackExplainerVideoProgress");
    expect(loginSrc).toContain("trackExplainerVideoEnded");
    expect(loginSrc).toContain("trackSigninEmailFocused");
    expect(loginSrc).toContain("trackSigninFormSubmitted");
    expect(loginSrc).toContain("trackLandingOutboundClicked");
    expect(promptSrc).toContain("trackAgentPromptCopied");
  });

  it("renders a compact mobile-only Start free with email CTA below the #demo video and wires the post-video end overlay", () => {
    const html = renderLanding();

    // Compact mobile-only CTA right below #demo video/Fullscreen controls (hidden on lg+)
    const mobileDemoCtaBlock = html.match(
      /<div class="lg:hidden"><button[^>]*data-mobile-demo-cta[^>]*>([^<]+)<\/button><\/div>/,
    );
    expect(mobileDemoCtaBlock).not.toBeNull();
    expect(mobileDemoCtaBlock?.[1]).toBe("Start free with email");

    // Appears after the Fullscreen trigger and before the walkthrough description paragraph
    const fullscreenIdx = html.indexOf('aria-label="Watch explainer video fullscreen"');
    const mobileCtaIdx = html.indexOf("data-mobile-demo-cta");
    const descriptionIdx = html.indexOf("Across 12 projects, a flat list of agent chat threads");
    expect(fullscreenIdx).toBeGreaterThan(-1);
    expect(mobileCtaIdx).toBeGreaterThan(fullscreenIdx);
    expect(descriptionIdx).toBeGreaterThan(mobileCtaIdx);

    // End overlay is hidden initially before video ends
    expect(html).not.toContain("data-explainer-end-overlay");

    // Source wires end-of-video overlay in both inline and fullscreen modal players,
    // hides it on play/seek, replays from 0, and closes modal before scrolling to #sign-in
    const src = readFileSync(
      resolve(__dirname, "../src/components/LoginView.tsx"),
      "utf8",
    );
    expect(src).toContain("setVideoEnded(true)");
    expect(src).toContain("setVideoEnded(false)");
    expect(src).toContain("renderExplainerEndOverlay(false)");
    expect(src).toContain("renderExplainerEndOverlay(true)");
    expect(src).toContain("replayVideo(el)");
    expect(src).toContain("demo_post_video_start_free");
    expect(src).toContain("demo_mobile_start_free");
    expect(src).toContain("onSeeked={handleExplainerSeeked}");
  });
});
