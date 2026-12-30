import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Mail,
  Maximize2,
  Moon,
  Play,
  Sun,
  X,
} from "lucide-react";
import { api } from "../api";
import { trackEvent } from "../lib/analytics";
import { formatUserHandle } from "../lib/format";
import { DECLARE_PLANS } from "../lib/pricing";
import {
  BLOG_PATH,
  HOW_IT_WORKS_PATH,
  isBlogPath,
  LANDING_PAGE_PATH,
} from "../lib/urls";
import { requestVideoFullscreen } from "../lib/videoFullscreen";
import { AgentPromptBox } from "./AgentPromptBox";
import { LandingHeroCanvas, type HeroScene } from "./LandingHeroCanvas";

interface LoginViewProps {
  theme?: "light" | "dark";
  onToggleTheme?: () => void;
  isAuthed?: boolean;
  userEmail?: string | null;
  onOpenWorkspace?: () => void;
  onOpenBlog: () => void;
  onOpenHowItWorks: () => void;
  onAuthenticated: (email: string) => void;
}

const CAPABILITIES = [
  {
    num: "01",
    title: "Living Markdown state",
    body: "Keep Goals, Constraints, Strategy, and live Safescript metric widgets in one version-controlled doc. 3-way line merge keeps human and agent edits conflict-free.",
  },
  {
    num: "02",
    title: "One-message issues",
    body: "Chat sidebars assume you remember 12 hours of scroll. Declare condenses every update into one self-contained issue with 1-click replies so context switching takes seconds.",
  },
  {
    num: "03",
    title: "Autonomous thread lifecycles",
    body: "Your agent wakes on webhooks, schedules, and replies via SSE, coordinates parallel workers with TTL locks, and manages its own sessions across projects.",
  },
  {
    num: "04",
    title: "Your agent, encrypted Vault",
    body: "Bring Claude Code, Codex, Gemini, OpenCode, or Antigravity on your existing subscription. Credentials stay AES-256-GCM encrypted and strictly host-scoped.",
  },
] as const;

const getNextPath = (): string | undefined => {
  if (typeof window === "undefined") return undefined;
  const params = new URLSearchParams(window.location.search);
  params.delete("auth_error");
  const qs = params.toString();
  const path = `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`;
  if (
    !path ||
    path === "/" ||
    isBlogPath(window.location.pathname) ||
    path === HOW_IT_WORKS_PATH ||
    path === LANDING_PAGE_PATH
  ) {
    return undefined;
  }
  return path;
};

const DeclareMark = ({
  className = "w-7 h-7",
  style,
}: {
  className?: string;
  style?: React.CSSProperties;
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 64 64"
    fill="none"
    aria-hidden="true"
    className={className}
    style={style}
  >
    <circle cx="32" cy="32" r="32" fill="currentColor" />
    <circle
      cx="28"
      cy="37"
      r="10.5"
      stroke="var(--mark-fg, #FFFFFF)"
      strokeWidth="4.2"
    />
    <line
      x1="38.5"
      y1="16"
      x2="38.5"
      y2="47.5"
      stroke="var(--mark-fg, #FFFFFF)"
      strokeWidth="4.2"
      strokeLinecap="round"
    />
    <circle cx="46.5" cy="46" r="2.6" fill="var(--mark-fg, #FFFFFF)" />
  </svg>
);

let explainerVideoPlayTracked = false;

export const LoginView = ({
  theme = "light",
  onToggleTheme,
  isAuthed = false,
  userEmail = null,
  onOpenWorkspace,
  onOpenBlog,
  onOpenHowItWorks,
  onAuthenticated,
}: LoginViewProps) => {
  const [scene, setScene] = useState<HeroScene>("wiki");
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [resent, setResent] = useState(false);
  const [error, setError] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const params = new URLSearchParams(window.location.search);
    return params.get("auth_error")
      ? "That sign-in link is invalid or expired."
      : null;
  });
  const [loading, setLoading] = useState(false);
  const [videoStarted, setVideoStarted] = useState(false);
  const [fullscreenModalOpen, setFullscreenModalOpen] = useState(false);
  const [modalInitialTime, setModalInitialTime] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const modalVideoRef = useRef<HTMLVideoElement | null>(null);
  const emailInputRef = useRef<HTMLInputElement | null>(null);

  const explainerVideoSrc =
    theme === "dark"
      ? "/declare-26-chats-explainer.mp4?v=3"
      : "/declare-26-chats-explainer-light.mp4?v=3";
  const explainerPosterSrc =
    theme === "dark"
      ? "/declare-26-chats-explainer-poster.jpg?v=3"
      : "/declare-26-chats-explainer-light-poster.jpg?v=3";

  useEffect(() => {
    if (!fullscreenModalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeFullscreenModal();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [fullscreenModalOpen]);

  const scrollToSignIn = () => {
    const target = document.getElementById("sign-in");
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    window.setTimeout(() => {
      emailInputRef.current?.focus({ preventScroll: true });
    }, 300);
  };

  const handlePrimaryAction = () => {
    if (isAuthed && onOpenWorkspace) {
      onOpenWorkspace();
      return;
    }
    scrollToSignIn();
  };

  const handleExplainerPlay = () => {
    setVideoStarted(true);
    if (!explainerVideoPlayTracked) {
      explainerVideoPlayTracked = true;
      trackEvent("explainer_video_played");
    }
  };

  const startExplainerVideo = () => {
    setVideoStarted(true);
    const el = videoRef.current;
    if (el) {
      el.play().catch(() => {});
    }
  };

  const closeFullscreenModal = () => {
    const modalEl = modalVideoRef.current;
    const inlineEl = videoRef.current;
    if (modalEl && inlineEl && Number.isFinite(modalEl.currentTime)) {
      try {
        inlineEl.currentTime = modalEl.currentTime;
      } catch {
        // Ignore seek errors before metadata loads
      }
    }
    modalEl?.pause();
    setFullscreenModalOpen(false);
  };

  const openExplainerFullscreen = () => {
    const el = videoRef.current;
    setVideoStarted(true);
    if (el && Number.isFinite(el.currentTime)) {
      setModalInitialTime(el.currentTime);
    }
    void requestVideoFullscreen(el, {
      onFallbackModal: () => {
        setFullscreenModalOpen(true);
      },
    }).then((outcome) => {
      if (outcome !== "fallback-modal") {
        el?.play().catch(() => {});
      }
    });
  };

  const scrollToDemoAndPlay = () => {
    const target = document.getElementById("demo");
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    startExplainerVideo();
  };

  const handleBlogClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      onOpenBlog();
    }
  };

  const handleHowItWorksClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      onOpenHowItWorks();
    }
  };

  const sendLink = async (targetEmail: string, isResend = false) => {
    const clean = targetEmail.trim();
    if (!clean) {
      emailInputRef.current?.focus();
      return;
    }
    setLoading(true);
    setError(null);
    setResent(false);
    try {
      const res = await api.requestMagicLink(clean, getNextPath());
      setSentTo(res.email);
      if (isResend) {
        setResent(true);
      }
      if (
        typeof window !== "undefined" &&
        window.location.search.includes("auth_error=")
      ) {
        const url = new URL(window.location.href);
        url.searchParams.delete("auth_error");
        window.history.replaceState(
          null,
          "",
          `${url.pathname}${url.search}${url.hash}`,
        );
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not send sign-in email",
      );
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await sendLink(email, false);
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sentTo || verifying) return;
    const cleanCode = code.replace(/\D/g, "").slice(0, 6);
    if (cleanCode.length !== 6) {
      setError("Enter the 6-digit code from your email.");
      return;
    }
    setVerifying(true);
    setError(null);
    try {
      const res = await api.verifyLoginCode(sentTo, cleanCode, getNextPath());
      onAuthenticated(res.email);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "That code is invalid or expired.",
      );
    } finally {
      setVerifying(false);
    }
  };

  const markFg = "var(--lp-surface)";

  return (
    <div className="lp-root min-h-screen flex flex-col">
      {/* ── Top Navigation ── */}
      <nav
        aria-label="Primary"
        className="sticky top-0 z-30 border-b border-[var(--lp-hairline)] bg-[var(--lp-paper)]/90 backdrop-blur-md"
      >
        <div className="w-full max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <a
              href="/"
              className="inline-flex items-center gap-2 text-[var(--lp-ink)] hover:opacity-80 transition-opacity"
            >
              <DeclareMark
                className="w-6 h-6 sm:w-7 sm:h-7 text-[var(--lp-ink)] shrink-0"
                style={{ "--mark-fg": markFg } as React.CSSProperties}
              />
              <span className="text-base sm:text-[1.0625rem] font-semibold tracking-tight">
                declare
              </span>
            </a>
            <a
              href="https://github.com/uriva/declare"
              target="_blank"
              rel="noreferrer"
              className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[11px] border border-[var(--lp-hairline)] bg-[var(--lp-surface)] text-[var(--lp-ink-muted)] hover:text-[var(--lp-ink)] hover:border-[var(--lp-hairline-strong)] transition-colors whitespace-nowrap"
            >
              MIT
              <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
            </a>
          </div>

          <div className="flex items-center gap-2 sm:gap-5 text-sm text-[var(--lp-ink-muted)]">
            <a
              href={HOW_IT_WORKS_PATH}
              onClick={handleHowItWorksClick}
              className="hidden sm:inline-block hover:text-[var(--lp-ink)] transition-colors whitespace-nowrap"
            >
              How it works
            </a>
            <a
              href={BLOG_PATH}
              onClick={handleBlogClick}
              className="hidden sm:inline-block hover:text-[var(--lp-ink)] transition-colors whitespace-nowrap"
            >
              Blog
            </a>
            <a
              href="#pricing"
              className="hidden md:inline-block hover:text-[var(--lp-ink)] transition-colors whitespace-nowrap"
            >
              Pricing
            </a>
            {onToggleTheme && (
              <button
                type="button"
                onClick={onToggleTheme}
                aria-label={
                  theme === "dark"
                    ? "Switch to light mode"
                    : "Switch to dark mode"
                }
                title={theme === "dark" ? "Light mode" : "Dark mode"}
                className="w-9 h-9 rounded-lg inline-flex items-center justify-center border border-[var(--lp-hairline)] bg-[var(--lp-surface)] text-[var(--lp-ink-muted)] hover:text-[var(--lp-ink)] hover:border-[var(--lp-hairline-strong)] transition-colors cursor-pointer shrink-0"
              >
                {theme === "dark" ? (
                  <Sun className="w-4 h-4" />
                ) : (
                  <Moon className="w-4 h-4" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={handlePrimaryAction}
              className="h-9 px-3.5 rounded-lg text-xs sm:text-sm font-medium bg-[var(--lp-ink)] text-[var(--lp-surface)] hover:opacity-90 transition-opacity whitespace-nowrap cursor-pointer"
            >
              {isAuthed ? "Open workspace" : "Start free"}
            </button>
          </div>
        </div>
      </nav>

      {/* ── 1. Above-the-Fold Hero: Value Prop + Direct Sign-In + Interactive Workspace Preview ── */}
      <header className="relative overflow-hidden border-b border-[var(--lp-hairline)]">
        <div
          className="lp-hero-grid absolute inset-0 pointer-events-none"
          aria-hidden="true"
        />

        <div className="relative z-10 w-full max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 pt-8 pb-12 sm:pt-14 sm:pb-18 lg:pt-16 lg:pb-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-9 lg:gap-10 items-center">
            {/* Left column: Clear value proposition + immediate sign-in */}
            <div className="lg:col-span-5 space-y-5 sm:space-y-6 lp-rise">
              <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full border border-[var(--lp-hairline-strong)] bg-[var(--lp-surface)] text-[11px] font-mono text-[var(--lp-ink-muted)]">
                <span
                  className="w-1.5 h-1.5 rounded-full"
                  style={{ backgroundColor: "var(--lp-accent)" }}
                  aria-hidden="true"
                />
                Open-source control plane for coding agents
              </div>

              <div className="space-y-3">
                <h1 className="lp-heading text-[2.15rem] sm:text-[2.85rem] lg:text-[3.1rem] font-bold leading-[1.04] text-[var(--lp-ink)]">
                  Stop babysitting agent chat threads.
                </h1>
                <p className="text-[0.975rem] sm:text-[1.0625rem] leading-[1.55] text-[var(--lp-ink-muted)] max-w-[44ch]">
                  Write goals, rules, and constraints in one living Markdown
                  doc. Your local AI agent wakes on events, manages its own
                  threads, and sends you 1-click issues only when a real
                  decision needs you.
                </p>
              </div>

              {/* Direct Sign-In Box — visible above the fold on desktop & mobile */}
              <div
                id="sign-in"
                className="lp-card rounded-2xl p-4 sm:p-5 space-y-3.5"
              >
                {isAuthed && onOpenWorkspace ? (
                  <div className="space-y-3">
                    <div className="space-y-0.5">
                      <p className="text-sm font-semibold text-[var(--lp-ink)]">
                        {userEmail
                          ? `Signed in as ${formatUserHandle(userEmail)}`
                          : "You're signed in"}
                      </p>
                      <p className="text-xs text-[var(--lp-ink-muted)]">
                        Return to your active projects, living docs, and issue
                        queue.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={onOpenWorkspace}
                      className="lp-btn-primary w-full"
                    >
                      Open workspace
                      <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                ) : sentTo ? (
                  <div className="space-y-3.5">
                    <div className="flex items-start gap-2.5">
                      <div className="mt-0.5 p-2 rounded-lg bg-[var(--lp-surface-muted)] text-[var(--lp-ink)] shrink-0">
                        <Mail className="w-4 h-4" aria-hidden="true" />
                      </div>
                      <div className="space-y-0.5 min-w-0">
                        <p className="text-sm font-semibold text-[var(--lp-ink)]">
                          Check your inbox
                        </p>
                        <p className="text-xs text-[var(--lp-ink-muted)] leading-relaxed">
                          We sent a sign-in link and 6-digit code to{" "}
                          <span className="text-[var(--lp-ink)] font-medium break-all">
                            {sentTo}
                          </span>
                          . Both expire in 30 minutes.
                        </p>
                      </div>
                    </div>

                    <form onSubmit={handleVerifyCode} className="space-y-2.5">
                      <input
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        autoFocus
                        value={code}
                        onChange={(e) => {
                          setCode(
                            e.target.value.replace(/\D/g, "").slice(0, 6),
                          );
                          if (error) setError(null);
                        }}
                        placeholder="Enter 6-digit code"
                        aria-label="6-digit sign-in code"
                        className={`lp-input ${
                          code ? "font-mono tracking-[0.25em] text-center" : ""
                        }`}
                      />

                      {error && (
                        <p className="text-xs text-red-600 dark:text-red-400">
                          {error}
                        </p>
                      )}

                      <button
                        type="submit"
                        disabled={verifying || code.length !== 6}
                        className="lp-btn-primary w-full"
                      >
                        {verifying ? "Signing in..." : "Sign in"}
                      </button>
                    </form>

                    <div className="flex items-center gap-4 text-xs text-[var(--lp-ink-muted)]">
                      <button
                        type="button"
                        disabled={loading || verifying}
                        onClick={() => void sendLink(sentTo, true)}
                        className="hover:text-[var(--lp-ink)] underline underline-offset-2 disabled:opacity-40 cursor-pointer"
                      >
                        {loading
                          ? "Sending..."
                          : resent
                            ? "Sent again"
                            : "Resend email"}
                      </button>
                      <button
                        type="button"
                        disabled={verifying}
                        onClick={() => {
                          setSentTo(null);
                          setCode("");
                          setError(null);
                          setResent(false);
                        }}
                        className="hover:text-[var(--lp-ink)] underline underline-offset-2 disabled:opacity-40 cursor-pointer"
                      >
                        Use a different email
                      </button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleSubmit} className="space-y-2.5">
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        ref={emailInputRef}
                        type="email"
                        value={email}
                        onChange={(e) => {
                          setEmail(e.target.value);
                          if (error) setError(null);
                        }}
                        placeholder="you@domain.com"
                        aria-label="Work or personal email"
                        autoComplete="email"
                        required
                        className="lp-input flex-1 min-w-0"
                      />
                      <button
                        type="submit"
                        disabled={loading}
                        className="lp-btn-primary shrink-0"
                      >
                        {loading ? "Sending..." : "Start free"}
                        {!loading && (
                          <ArrowRight className="w-4 h-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>

                    {error && (
                      <p className="text-xs text-red-600 dark:text-red-400">
                        {error}
                      </p>
                    )}

                    <p className="text-xs text-[var(--lp-ink-faint)] leading-relaxed">
                      Free for 1 project · No credit card. Sign up now and
                      connect your local agent whenever you&apos;re at your
                      laptop.
                    </p>
                  </form>
                )}
              </div>

              {/* Secondary actions & compatibility strip */}
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
                <button
                  type="button"
                  onClick={scrollToDemoAndPlay}
                  className="inline-flex items-center gap-2 font-medium text-[var(--lp-ink)] hover:opacity-75 transition-opacity cursor-pointer"
                >
                  <span className="w-6 h-6 rounded-full border border-[var(--lp-hairline-strong)] bg-[var(--lp-surface)] inline-flex items-center justify-center">
                    <Play
                      className="w-3 h-3 ml-0.5 fill-current"
                      aria-hidden="true"
                    />
                  </span>
                  Watch 1:42 walkthrough
                </button>
                <a
                  href={HOW_IT_WORKS_PATH}
                  onClick={handleHowItWorksClick}
                  className="inline-flex items-center gap-1 text-[var(--lp-ink-muted)] hover:text-[var(--lp-ink)] transition-colors"
                >
                  How it works
                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                </a>
              </div>

              <p className="font-mono text-[11px] text-[var(--lp-ink-faint)] leading-relaxed">
                Bring your own agent: Claude Code · Codex · Gemini · OpenCode ·
                Antigravity · T3
              </p>
            </div>

            {/* Right column: Interactive declare workspace preview */}
            <div className="lg:col-span-7 lp-rise lp-rise-delay-1">
              <LandingHeroCanvas scene={scene} onSelectScene={setScene} />
            </div>
          </div>
        </div>
      </header>

      {/* ── 2. Product Walkthrough Video ── */}
      <section
        id="demo"
        aria-label="Product walkthrough video"
        className="w-full max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-20 border-b border-[var(--lp-hairline)]"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
          <div className="lg:col-span-4 space-y-4">
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--lp-ink-faint)]">
              Walkthrough · 1:42
            </p>
            <h2 className="lp-heading text-2xl sm:text-3xl font-bold tracking-tight text-[var(--lp-ink)] leading-[1.12]">
              From 26 noisy chat tabs to one calm control plane.
            </h2>
            <p className="text-sm sm:text-[15px] leading-relaxed text-[var(--lp-ink-muted)]">
              Across multiple projects, flat chat lists collapse under context
              switching. Watch how initiative flips onto your agent while you
              only come back for real decisions.
            </p>
            <div className="flex flex-wrap items-center gap-4 pt-1 text-sm">
              <a
                href={BLOG_PATH}
                onClick={handleBlogClick}
                className="inline-flex items-center gap-1 font-medium text-[var(--lp-ink)] hover:opacity-75 transition-opacity"
              >
                Read the blog post
                <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
              </a>
              <a
                href={HOW_IT_WORKS_PATH}
                onClick={handleHowItWorksClick}
                className="inline-flex items-center gap-1 text-[var(--lp-ink-muted)] hover:text-[var(--lp-ink)] transition-colors"
              >
                Architecture &amp; CLI
                <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
              </a>
            </div>
          </div>

          <div className="lg:col-span-8 space-y-2.5">
            <div className="relative aspect-video rounded-xl sm:rounded-2xl overflow-hidden border border-[var(--lp-hairline-strong)] bg-[var(--lp-surface)] shadow-sm">
              <video
                key={theme}
                ref={videoRef}
                src={explainerVideoSrc}
                poster={explainerPosterSrc}
                controls={videoStarted}
                playsInline
                preload="metadata"
                onPlay={handleExplainerPlay}
                className="w-full h-full object-contain block"
              />
              {!videoStarted && (
                <button
                  type="button"
                  onClick={startExplainerVideo}
                  aria-label="Play declare explainer video"
                  className="group absolute inset-0 flex items-center justify-center bg-black/10 dark:bg-black/25 hover:bg-black/20 dark:hover:bg-black/35 transition-colors cursor-pointer"
                >
                  <span className="w-15 h-15 sm:w-16 sm:h-16 rounded-full bg-[#111113] text-white dark:bg-[#f4f3ef] dark:text-[#111113] shadow-lg flex items-center justify-center group-hover:scale-105 transition-transform">
                    <Play className="w-6 h-6 ml-0.5 fill-current" />
                  </span>
                </button>
              )}
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="font-mono text-xs text-[var(--lp-ink-faint)] tabular-nums">
                1:42 · narrated walkthrough
              </span>
              <button
                type="button"
                onClick={openExplainerFullscreen}
                aria-label="Watch explainer video fullscreen"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--lp-hairline-strong)] bg-[var(--lp-surface)] text-xs font-mono text-[var(--lp-ink)] hover:bg-[var(--lp-surface-hover)] transition-colors cursor-pointer shrink-0"
              >
                <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                Fullscreen
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* ── 3. Four Architectural Pillars ── */}
      <section
        aria-label="Core capabilities"
        className="w-full max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-20 border-b border-[var(--lp-hairline)]"
      >
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 pb-8 sm:pb-10">
          <div className="space-y-2 max-w-[540px]">
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--lp-ink-faint)]">
              Built for multi-project builders
            </p>
            <h2 className="lp-heading text-2xl sm:text-4xl font-bold tracking-tight text-[var(--lp-ink)] leading-[1.08]">
              Desired state replaces endless prompt threads.
            </h2>
          </div>

          <a
            href={BLOG_PATH}
            onClick={handleBlogClick}
            className="group max-w-md rounded-xl border border-[var(--lp-hairline)] bg-[var(--lp-surface)] px-4 py-3.5 flex items-start justify-between gap-3 hover:border-[var(--lp-hairline-strong)] transition-colors"
          >
            <div className="space-y-1">
              <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--lp-ink-faint)]">
                Backstory · 3 min read
              </p>
              <p className="text-sm font-semibold tracking-tight text-[var(--lp-ink)]">
                Why I stopped managing agent chat threads
              </p>
              <p className="text-xs text-[var(--lp-ink-muted)] leading-relaxed">
                How running 12 projects led to flipping initiative from human to
                agent.
              </p>
            </div>
            <ArrowUpRight
              className="w-4 h-4 shrink-0 mt-1 text-[var(--lp-ink-faint)] group-hover:text-[var(--lp-ink)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all"
              aria-hidden="true"
            />
          </a>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {CAPABILITIES.map((item) => (
            <article
              key={item.num}
              className="rounded-xl border border-[var(--lp-hairline)] bg-[var(--lp-surface)] p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-3">
                <span className="inline-block font-mono text-xs font-medium text-[var(--lp-ink-faint)]">
                  {item.num}
                </span>
                <h3 className="text-base font-semibold tracking-tight text-[var(--lp-ink)]">
                  {item.title}
                </h3>
                <p className="text-sm text-[var(--lp-ink-muted)] leading-relaxed">
                  {item.body}
                </p>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* ── 4. Secondary Developer Path: Hand Your Agent the Quickstart ── */}
      <section
        aria-label="Agent quickstart"
        className="w-full max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16 border-b border-[var(--lp-hairline)]"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10 items-center">
          <div className="lg:col-span-5 space-y-2">
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--lp-ink-faint)]">
              Connect in 60 seconds
            </p>
            <h2 className="lp-heading text-xl sm:text-2xl font-bold tracking-tight text-[var(--lp-ink)]">
              Or hand your coding agent the quickstart.
            </h2>
            <p className="text-sm text-[var(--lp-ink-muted)] leading-relaxed">
              Once you create your workspace, paste this prompt into Claude
              Code, Codex, Gemini, OpenCode, or Antigravity to wire up the CLI
              and live wake stream automatically.
            </p>
          </div>
          <div className="lg:col-span-7">
            <AgentPromptBox />
          </div>
        </div>
      </section>

      {/* ── 5. Pricing ── */}
      <section
        id="pricing"
        aria-label="Pricing"
        className="w-full max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-20"
      >
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-8 sm:pb-10">
          <div className="space-y-2">
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--lp-ink-faint)]">
              Infra-only pricing
            </p>
            <h2 className="lp-heading text-2xl sm:text-4xl font-bold tracking-tight text-[var(--lp-ink)]">
              Bring your own agent. Pay only for hosting.
            </h2>
          </div>
          <p className="text-sm text-[var(--lp-ink-muted)]">
            <a
              href="https://github.com/uriva/declare"
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-4 hover:text-[var(--lp-ink)] transition-colors"
            >
              Open source (MIT)
            </a>{" "}
            — unlimited when self-hosted.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {DECLARE_PLANS.map((plan) => {
            const isPro = plan.priceMonthlyUsd > 0;
            return (
              <div
                key={plan.id}
                className={`rounded-2xl bg-[var(--lp-surface)] p-6 sm:p-7 flex flex-col justify-between gap-6 border ${
                  isPro
                    ? "border-[var(--lp-ink)] shadow-sm"
                    : "border-[var(--lp-hairline)]"
                }`}
              >
                <div className="space-y-4">
                  <div className="flex items-baseline justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span className="text-xl font-semibold tracking-tight text-[var(--lp-ink)]">
                        {plan.name}
                      </span>
                      {isPro && (
                        <span className="px-2 py-0.5 rounded-full font-mono text-[10px] uppercase tracking-wider bg-[var(--lp-surface-muted)] text-[var(--lp-ink-muted)]">
                          Multi-project
                        </span>
                      )}
                    </div>
                    <span className="lp-heading text-3xl sm:text-4xl font-bold tabular-nums text-[var(--lp-ink)]">
                      ${plan.priceMonthlyUsd}
                      <span className="text-xs font-normal font-mono text-[var(--lp-ink-faint)] ml-1">
                        /mo
                      </span>
                    </span>
                  </div>

                  <p className="font-mono text-xs text-[var(--lp-ink-faint)] tabular-nums">
                    {plan.maxActiveProjects === null
                      ? "Unlimited active projects · collaborators"
                      : `${plan.maxActiveProjects} active project · BYO agent`}
                  </p>

                  <p className="text-sm text-[var(--lp-ink-muted)] leading-relaxed">
                    {plan.tagline}
                  </p>

                  <ul className="space-y-2 pt-3 border-t border-[var(--lp-hairline)]">
                    {plan.highlights.map((item) => (
                      <li
                        key={item}
                        className="flex items-start gap-2.5 text-sm text-[var(--lp-ink-muted)]"
                      >
                        <Check
                          className="w-4 h-4 text-[var(--lp-ink)] shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div>
                  <button
                    type="button"
                    onClick={handlePrimaryAction}
                    className={
                      isPro ? "lp-btn-primary w-full sm:w-auto" : "lp-btn-secondary w-full sm:w-auto"
                    }
                  >
                    {isAuthed
                      ? "Open workspace"
                      : isPro
                        ? "Get started with Pro"
                        : "Start free"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* ── 6. Quiet Architectural Footer ── */}
      <footer className="mt-auto border-t border-[var(--lp-hairline)] bg-[var(--lp-surface)]/55">
        <div className="w-full max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-14">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-8">
            <div className="lg:col-span-5 space-y-4">
              <div className="inline-flex items-center gap-2">
                <DeclareMark
                  className="w-6 h-6 text-[var(--lp-ink)]"
                  style={{ "--mark-fg": markFg } as React.CSSProperties}
                />
                <span className="text-base font-semibold tracking-tight text-[var(--lp-ink)]">
                  declare
                </span>
              </div>

              <p className="lp-heading text-xl sm:text-2xl font-semibold tracking-tight leading-[1.2] text-[var(--lp-ink)] max-w-[26ch]">
                Initiative flips to the agent. You come back to decisions.
              </p>

              <div className="pt-1">
                <button
                  type="button"
                  onClick={handlePrimaryAction}
                  className="lp-btn-primary"
                >
                  {isAuthed ? "Open workspace" : "Start free"}
                </button>
              </div>
            </div>

            <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-3 gap-8 text-sm">
              <div className="space-y-3">
                <h3 className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--lp-ink-faint)]">
                  Product
                </h3>
                <ul className="space-y-2 text-[var(--lp-ink-muted)]">
                  <li>
                    <a
                      href={HOW_IT_WORKS_PATH}
                      onClick={handleHowItWorksClick}
                      className="hover:text-[var(--lp-ink)] transition-colors"
                    >
                      How it works
                    </a>
                  </li>
                  <li>
                    <a
                      href={BLOG_PATH}
                      onClick={handleBlogClick}
                      className="hover:text-[var(--lp-ink)] transition-colors"
                    >
                      Blog
                    </a>
                  </li>
                  <li>
                    <a
                      href="#demo"
                      className="hover:text-[var(--lp-ink)] transition-colors"
                    >
                      Walkthrough
                    </a>
                  </li>
                  <li>
                    <a
                      href="#pricing"
                      className="hover:text-[var(--lp-ink)] transition-colors"
                    >
                      Pricing
                    </a>
                  </li>
                  <li>
                    <a
                      href="#sign-in"
                      className="hover:text-[var(--lp-ink)] transition-colors"
                    >
                      Sign in
                    </a>
                  </li>
                </ul>
              </div>

              <div className="space-y-3">
                <h3 className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--lp-ink-faint)]">
                  For Agents
                </h3>
                <ul className="space-y-2 text-[var(--lp-ink-muted)]">
                  <li>
                    <a
                      href="/cli/SKILL.md"
                      target="_blank"
                      rel="noreferrer"
                      className="hover:text-[var(--lp-ink)] transition-colors"
                    >
                      SKILL.md
                    </a>
                  </li>
                  <li>
                    <a
                      href="/llms.txt"
                      target="_blank"
                      rel="noreferrer"
                      className="hover:text-[var(--lp-ink)] transition-colors"
                    >
                      llms.txt
                    </a>
                  </li>
                  <li>
                    <a
                      href="/cli/dcl.ts"
                      target="_blank"
                      rel="noreferrer"
                      className="hover:text-[var(--lp-ink)] transition-colors"
                    >
                      CLI source (dcl.ts)
                    </a>
                  </li>
                </ul>
              </div>

              <div className="space-y-3">
                <h3 className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--lp-ink-faint)]">
                  Open Source
                </h3>
                <ul className="space-y-2 text-[var(--lp-ink-muted)]">
                  <li>
                    <a
                      href="https://github.com/uriva/declare"
                      target="_blank"
                      rel="noreferrer"
                      className="hover:text-[var(--lp-ink)] transition-colors"
                    >
                      GitHub
                    </a>
                  </li>
                  <li>
                    <a
                      href="https://github.com/uriva/declare/blob/main/LICENSE"
                      target="_blank"
                      rel="noreferrer"
                      className="hover:text-[var(--lp-ink)] transition-colors"
                    >
                      MIT License
                    </a>
                  </li>
                  <li>
                    <a
                      href="https://github.com/uriva/declare#self-hosting"
                      target="_blank"
                      rel="noreferrer"
                      className="hover:text-[var(--lp-ink)] transition-colors"
                    >
                      Self-hosting
                    </a>
                  </li>
                </ul>
              </div>
            </div>
          </div>

          <div className="mt-10 pt-6 border-t border-[var(--lp-hairline)] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[var(--lp-ink-faint)]">
            <p>© 2026 declare · Open source under MIT</p>
            <p className="font-mono">Goals · Constraints · Strategy · Issues</p>
          </div>
        </div>
      </footer>

      {/* ── In-Page Fullscreen Lightbox Fallback (Mobile WebViews / Restricted Browsers) ── */}
      {fullscreenModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Explainer video fullscreen player"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              closeFullscreenModal();
            }
          }}
          className="fixed inset-0 z-50 bg-black/95 backdrop-blur-xs flex flex-col items-center justify-center p-3 sm:p-6"
        >
          <div className="w-full max-w-5xl flex items-center justify-between gap-4 pb-3 text-white">
            <span className="font-mono text-xs text-white/75">
              declare · 1:42 walkthrough
            </span>
            <button
              type="button"
              onClick={closeFullscreenModal}
              aria-label="Close fullscreen video"
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 rounded-xl bg-white/12 hover:bg-white/20 text-white text-sm font-medium border border-white/20 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
              Close
            </button>
          </div>

          <div className="w-full max-w-5xl aspect-video rounded-xl overflow-hidden bg-black border border-white/15">
            <video
              key={`modal-${theme}`}
              ref={modalVideoRef}
              src={explainerVideoSrc}
              poster={explainerPosterSrc}
              controls
              playsInline
              autoPlay
              preload="metadata"
              onLoadedMetadata={(e) => {
                if (modalInitialTime > 0) {
                  try {
                    e.currentTarget.currentTime = modalInitialTime;
                  } catch {
                    // Ignore seek errors
                  }
                }
              }}
              onPlay={handleExplainerPlay}
              className="w-full h-full object-contain block"
            />
          </div>
        </div>
      )}
    </div>
  );
};
