import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Check,
  Cpu,
  FileText,
  GitPullRequest,
  Mail,
  Maximize2,
  Moon,
  Play,
  RotateCcw,
  ShieldCheck,
  Sun,
  X,
} from "lucide-react";
import { api } from "../api";
import {
  trackEventOnce,
  trackExplainerVideoEnded,
  trackExplainerVideoProgress,
  trackLandingCtaClicked,
  trackLandingOutboundClicked,
  trackLandingTabSelected,
  trackSigninEmailFocused,
  trackSigninFormSubmitted,
  type LandingCta,
  type LandingOutboundLocation,
  type LandingOutboundTarget,
} from "../lib/analytics";
import { formatUserHandle } from "../lib/format";
import { DECLARE_PLANS } from "../lib/pricing";
import {
  BLOG_PATH,
  HOW_IT_WORKS_PATH,
  parseSignInIntent,
  resolvePostAuthNextPath,
  SIGN_IN_HASH,
  type SignInPlanIntent,
} from "../lib/urls";
import {
  attemptVideoPlay,
  replayVideo,
  requestVideoFullscreen,
  syncVideoTime,
} from "../lib/videoFullscreen";
import { AgentPromptBox } from "./AgentPromptBox";
import { GitHubIcon } from "./GitHubIcon";
import { LandingHeroCanvas, type HeroScene } from "./LandingHeroCanvas";

interface LoginViewProps {
  theme?: "light" | "dark";
  onToggleTheme?: () => void;
  isAuthed?: boolean;
  userEmail?: string | null;
  initialPlanIntent?: SignInPlanIntent | null;
  onOpenWorkspace?: () => void;
  onOpenBlog: () => void;
  onOpenHowItWorks: () => void;
  onAuthenticated: (email: string) => void;
}

interface HeroSceneCopy {
  id: HeroScene;
  label: string;
  headlineTop: string;
  headlineBottom: string;
  lead: string;
}

const HERO_SCENES: readonly HeroSceneCopy[] = [
  {
    id: "wiki",
    label: "Desired State",
    headlineTop: "STOP MANAGING",
    headlineBottom: "CHAT THREADS",
    lead: "Declare rules, goals, and constraints in a living project wiki. Your agent wakes on events, reconciles reality, and manages its own thread lifecycles across projects.",
  },
  {
    id: "issues",
    label: "One-Message Issues",
    headlineTop: "ONE MESSAGE,",
    headlineBottom: "ZERO SCROLLING",
    lead: "Chat threads assume you hold 12 hours of context in your head. Issues condense everything into one self-contained update, so you come back only to decisions and acknowledgments.",
  },
  {
    id: "watch",
    label: "Proactive Agent",
    headlineTop: "THE HUMAN IS",
    headlineBottom: "THE RESOURCE",
    lead: "Throw in new ideas as plain text to update the wiki and open work. Bring Claude Code, Codex, Gemini, OpenCode, or Antigravity on your own subscription while maintenance stays handled.",
  },
] as const;

const getNextPath = (): string | undefined => {
  if (typeof window === "undefined") return undefined;
  return resolvePostAuthNextPath(
    window.location.pathname,
    window.location.search,
    window.location.hash,
  );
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

const PillarDiagramWiki = () => (
  <svg
    viewBox="0 0 260 156"
    fill="none"
    aria-hidden="true"
    className="w-full h-[144px] sm:h-[160px]"
  >
    <rect
      x="18"
      y="14"
      width="162"
      height="128"
      rx="12"
      stroke="currentColor"
      strokeOpacity="0.28"
      strokeWidth="1.5"
    />
    <rect
      x="34"
      y="32"
      width="74"
      height="7"
      rx="3.5"
      fill="currentColor"
      fillOpacity="0.72"
    />
    <rect
      x="34"
      y="49"
      width="126"
      height="5"
      rx="2.5"
      fill="currentColor"
      fillOpacity="0.28"
    />
    <rect
      x="34"
      y="62"
      width="104"
      height="5"
      rx="2.5"
      fill="currentColor"
      fillOpacity="0.28"
    />
    <rect
      x="34"
      y="82"
      width="130"
      height="42"
      rx="8"
      stroke="currentColor"
      strokeOpacity="0.22"
      strokeWidth="1.2"
    />
    <path
      d="M46 112 L68 102 L90 107 L114 92 L138 97 L154 88"
      stroke="#e09153"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="154" cy="88" r="3.5" fill="#e09153" />
    <rect
      x="194"
      y="34"
      width="48"
      height="24"
      rx="12"
      stroke="currentColor"
      strokeOpacity="0.35"
      strokeWidth="1.4"
    />
    <text
      x="218"
      y="50"
      textAnchor="middle"
      fill="currentColor"
      fillOpacity="0.75"
      fontSize="10"
      fontFamily="JetBrains Mono, monospace"
    >
      v14
    </text>
    <path
      d="M180 46 H194"
      stroke="currentColor"
      strokeOpacity="0.3"
      strokeDasharray="3 3"
    />
  </svg>
);

const PillarDiagramIssues = () => (
  <svg
    viewBox="0 0 260 156"
    fill="none"
    aria-hidden="true"
    className="w-full h-[144px] sm:h-[160px]"
  >
    <path
      d="M74 40 H112 C126 40 126 78 140 78 H156"
      stroke="currentColor"
      strokeOpacity="0.32"
      strokeWidth="1.6"
    />
    <path
      d="M74 116 H112 C126 116 126 78 140 78"
      stroke="#e09153"
      strokeOpacity="0.85"
      strokeWidth="1.8"
    />
    <rect
      x="14"
      y="24"
      width="60"
      height="32"
      rx="16"
      stroke="currentColor"
      strokeOpacity="0.36"
      strokeWidth="1.4"
    />
    <text
      x="44"
      y="44"
      textAnchor="middle"
      fill="currentColor"
      fillOpacity="0.85"
      fontSize="11"
      fontFamily="JetBrains Mono, monospace"
    >
      #4
    </text>
    <rect
      x="14"
      y="100"
      width="60"
      height="32"
      rx="16"
      stroke="#e09153"
      strokeWidth="1.6"
    />
    <text
      x="44"
      y="120"
      textAnchor="middle"
      fill="#e09153"
      fontSize="11"
      fontFamily="JetBrains Mono, monospace"
    >
      #7
    </text>
    <rect
      x="156"
      y="46"
      width="88"
      height="64"
      rx="10"
      stroke="currentColor"
      strokeOpacity="0.32"
      strokeWidth="1.5"
    />
    <rect
      x="170"
      y="62"
      width="56"
      height="5"
      rx="2.5"
      fill="#e09153"
      fillOpacity="0.85"
    />
    <rect
      x="170"
      y="76"
      width="44"
      height="5"
      rx="2.5"
      fill="currentColor"
      fillOpacity="0.35"
    />
    <rect
      x="170"
      y="90"
      width="60"
      height="5"
      rx="2.5"
      fill="currentColor"
      fillOpacity="0.55"
    />
  </svg>
);

const PillarDiagramParallel = () => (
  <svg
    viewBox="0 0 260 156"
    fill="none"
    aria-hidden="true"
    className="w-full h-[144px] sm:h-[160px]"
  >
    {[34, 78, 122].map((y, idx) => (
      <g key={y}>
        <line
          x1="28"
          y1={y}
          x2="176"
          y2={y}
          stroke="currentColor"
          strokeOpacity={idx === 1 ? "0.55" : "0.26"}
          strokeWidth="1.6"
          strokeDasharray={idx === 1 ? undefined : "4 4"}
        />
        <circle
          cx="28"
          cy={y}
          r="9"
          stroke={idx === 1 ? "#76c2f5" : "currentColor"}
          strokeOpacity={idx === 1 ? "0.95" : "0.4"}
          strokeWidth="1.8"
        />
        <circle
          cx={idx === 0 ? 112 : idx === 1 ? 136 : 92}
          cy={y}
          r="4.5"
          fill={idx === 1 ? "#76c2f5" : "currentColor"}
          fillOpacity={idx === 1 ? "0.95" : "0.55"}
        />
      </g>
    ))}
    <rect
      x="182"
      y="42"
      width="58"
      height="72"
      rx="12"
      stroke="currentColor"
      strokeOpacity="0.38"
      strokeWidth="1.6"
    />
    <circle cx="211" cy="74" r="10" stroke="#76c2f5" strokeWidth="1.8" />
    <line
      x1="211"
      y1="84"
      x2="211"
      y2="98"
      stroke="#76c2f5"
      strokeWidth="1.8"
      strokeLinecap="round"
    />
  </svg>
);

const PillarDiagramVault = () => (
  <svg
    viewBox="0 0 260 156"
    fill="none"
    aria-hidden="true"
    className="w-full h-[144px] sm:h-[160px]"
  >
    <path
      d="M66 32 L106 46 V80 C106 106 89 122 66 130 C43 122 26 106 26 80 V46 L66 32 Z"
      stroke="currentColor"
      strokeOpacity="0.4"
      strokeWidth="1.6"
    />
    <circle cx="66" cy="76" r="10" stroke="#e09153" strokeWidth="1.8" />
    <line
      x1="66"
      y1="86"
      x2="66"
      y2="100"
      stroke="#e09153"
      strokeWidth="1.8"
      strokeLinecap="round"
    />
    <path
      d="M122 78 H144 L156 54 L172 104 L188 64 L200 78 H238"
      stroke="#76c2f5"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="238" cy="78" r="4" fill="#76c2f5" />
    <text
      x="178"
      y="124"
      textAnchor="middle"
      fill="currentColor"
      fillOpacity="0.55"
      fontSize="10"
      fontFamily="JetBrains Mono, monospace"
    >
      AES-256-GCM · SSE
    </text>
  </svg>
);

export const LoginView = ({
  theme = "light",
  onToggleTheme,
  isAuthed = false,
  userEmail = null,
  initialPlanIntent = null,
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
  const [showProSignInNote, setShowProSignInNote] = useState<boolean>(() => {
    if (initialPlanIntent === "pro") return true;
    if (initialPlanIntent === "free") return false;
    if (typeof window === "undefined") return false;
    return (
      parseSignInIntent(window.location.search, window.location.hash).plan ===
      "pro"
    );
  });
  const [error, setError] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const params = new URLSearchParams(window.location.search);
    return params.get("auth_error")
      ? "That sign-in link is invalid or expired."
      : null;
  });
  const [loading, setLoading] = useState(false);
  const [videoStarted, setVideoStarted] = useState(false);
  const [videoEnded, setVideoEnded] = useState(false);
  const [fullscreenModalOpen, setFullscreenModalOpen] = useState(false);
  const [modalInitialTime, setModalInitialTime] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const modalVideoRef = useRef<HTMLVideoElement | null>(null);
  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const focusTimerRef = useRef<number | null>(null);

  const explainerVideoSrc =
    theme === "dark"
      ? "/declare-26-chats-explainer.mp4?v=3"
      : "/declare-26-chats-explainer-light.mp4?v=3";
  const explainerPosterSrc =
    theme === "dark"
      ? "/declare-26-chats-explainer-poster.jpg?v=3"
      : "/declare-26-chats-explainer-light-poster.jpg?v=3";

  const activeScene =
    HERO_SCENES.find((item) => item.id === scene) ?? HERO_SCENES[0];

  const primaryCtaLabel = isAuthed ? "Open workspace" : "Start free with email";

  const focusSignInSection = useCallback((behavior: ScrollBehavior) => {
    const target = document.getElementById("sign-in");
    if (target && typeof target.scrollIntoView === "function") {
      target.scrollIntoView({ behavior, block: "center" });
    }
    if (focusTimerRef.current !== null) {
      window.clearTimeout(focusTimerRef.current);
      focusTimerRef.current = null;
    }
    if (behavior === "auto") {
      emailInputRef.current?.focus({ preventScroll: true });
    } else {
      focusTimerRef.current = window.setTimeout(() => {
        focusTimerRef.current = null;
        emailInputRef.current?.focus({ preventScroll: true });
      }, 350);
    }
  }, []);

  const scrollToSignIn = useCallback(
    (plan: SignInPlanIntent = "free") => {
      setShowProSignInNote(plan === "pro");
      focusSignInSection("smooth");
    },
    [focusSignInSection],
  );

  const handlePrimaryAction = (
    plan: SignInPlanIntent = "free",
    cta?: LandingCta,
  ) => {
    if (!isAuthed && cta) {
      trackLandingCtaClicked(cta, "/");
    }
    if (isAuthed && onOpenWorkspace) {
      onOpenWorkspace();
      return;
    }
    scrollToSignIn(plan);
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    let rafId: number | null = null;
    const syncFromUrl = (behavior: ScrollBehavior) => {
      const intent = parseSignInIntent(
        window.location.search,
        window.location.hash,
      );
      if (intent.plan === "pro") {
        setShowProSignInNote(true);
      } else if (intent.plan === "free") {
        setShowProSignInNote(false);
      }
      if (intent.focusSignIn && !isAuthed) {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          focusSignInSection(behavior);
        });
      }
    };

    syncFromUrl("auto");
    const onHashChange = () => syncFromUrl("smooth");
    window.addEventListener("hashchange", onHashChange);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current);
        focusTimerRef.current = null;
      }
      window.removeEventListener("hashchange", onHashChange);
    };
  }, [focusSignInSection, isAuthed]);

  const handleExplainerPlay = () => {
    setVideoStarted(true);
    setVideoEnded(false);
    trackEventOnce("explainer_video_played", "explainer_video_played");
  };

  const handleExplainerTimeUpdate = (
    e: React.SyntheticEvent<HTMLVideoElement>,
  ) => {
    trackExplainerVideoProgress(
      e.currentTarget.currentTime,
      e.currentTarget.duration,
    );
  };

  const handleExplainerEnded = () => {
    setVideoEnded(true);
    trackExplainerVideoEnded();
  };

  const handleExplainerSeeked = (
    e: React.SyntheticEvent<HTMLVideoElement>,
  ) => {
    const el = e.currentTarget;
    if (
      videoEnded &&
      Number.isFinite(el.duration) &&
      el.duration > 0 &&
      el.currentTime < el.duration - 0.1
    ) {
      setVideoEnded(false);
    }
  };

  const handleReplayExplainer = (target: "inline" | "modal") => {
    const el = target === "modal" ? modalVideoRef.current : videoRef.current;
    setVideoEnded(false);
    void replayVideo(el).then((played) => {
      if (played) {
        setVideoStarted(true);
      }
    });
  };

  const handlePostVideoStartFree = (fromModal: boolean) => {
    if (fromModal) {
      closeFullscreenModal();
      if (
        typeof window !== "undefined" &&
        typeof window.requestAnimationFrame === "function"
      ) {
        window.requestAnimationFrame(() => {
          handlePrimaryAction("free", "demo_post_video_start_free");
        });
        return;
      }
    }
    handlePrimaryAction("free", "demo_post_video_start_free");
  };

  const renderExplainerEndOverlay = (inModal: boolean) => {
    if (!videoEnded) return null;
    return (
      <div
        data-explainer-end-overlay={inModal ? "modal" : "inline"}
        className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3.5 sm:gap-4 p-4 sm:p-6 bg-black/75 backdrop-blur-xs text-center"
      >
        <p className="text-sm sm:text-base font-medium text-white tracking-tight">
          Ready to try declare?
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2.5 sm:gap-3">
          <button
            type="button"
            onClick={() => handlePostVideoStartFree(inModal)}
            className="inline-flex items-center justify-center min-h-[40px] sm:min-h-[44px] px-4 sm:px-5 rounded-full bg-white text-[#0a0a0c] hover:bg-white/90 text-xs sm:text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
          >
            {primaryCtaLabel}
          </button>
          <button
            type="button"
            onClick={() => handleReplayExplainer(inModal ? "modal" : "inline")}
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[44px] px-4 sm:px-5 rounded-full border border-white/30 bg-white/10 hover:bg-white/20 text-white text-xs sm:text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Replay
          </button>
        </div>
      </div>
    );
  };

  const startExplainerVideo = () => {
    void attemptVideoPlay(videoRef.current).then((played) => {
      if (played) {
        setVideoStarted(true);
      }
    });
  };

  const closeFullscreenModal = useCallback(() => {
    const modalEl = modalVideoRef.current;
    const inlineEl = videoRef.current;
    syncVideoTime(modalEl, inlineEl);
    modalEl?.pause();
    setFullscreenModalOpen(false);
  }, []);

  const openExplainerFullscreen = () => {
    const el = videoRef.current;
    void requestVideoFullscreen(el, {
      onFallbackModal: () => {
        if (el && Number.isFinite(el.currentTime)) {
          setModalInitialTime(el.currentTime);
        }
        setFullscreenModalOpen(true);
      },
    }).then(async (outcome) => {
      if (outcome !== "fallback-modal") {
        const played = await attemptVideoPlay(el);
        if (played) {
          setVideoStarted(true);
        }
      }
    });
  };

  const scrollToDemoAndPlay = () => {
    trackLandingCtaClicked("hero_watch_walkthrough", "/");
    const target = document.getElementById("demo");
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    startExplainerVideo();
  };

  useEffect(() => {
    setVideoStarted(false);
  }, [theme]);

  useEffect(() => {
    setVideoEnded(false);
  }, [theme]);

  useEffect(() => {
    if (!fullscreenModalOpen) return;
    const modalEl = modalVideoRef.current;
    if (modalEl && modalInitialTime > 0 && modalEl.readyState >= 1) {
      syncVideoTime({ currentTime: modalInitialTime }, modalEl);
    }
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
  }, [fullscreenModalOpen, modalInitialTime, closeFullscreenModal]);

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof document === "undefined" ||
      isAuthed
    ) {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    if (!params.get("auth_error")) return;
    const target = document.getElementById("sign-in");
    if (target && typeof target.scrollIntoView === "function") {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [isAuthed]);

  const handleBlogClick =
    (
      target: Extract<LandingOutboundTarget, "blog" | "essay">,
      location: LandingOutboundLocation,
    ) =>
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      trackLandingOutboundClicked(target, location);
      if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        onOpenBlog();
      }
    };

  const handleHowItWorksClick =
    (location: LandingOutboundLocation) =>
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      trackLandingOutboundClicked("how_it_works", location);
      if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        onOpenHowItWorks();
      }
    };

  const sendLink = async (targetEmail: string, isResend = false) => {
    const clean = targetEmail.trim();
    if (!clean) return;
    setLoading(true);
    setError(null);
    setResent(false);
    try {
      const res = await api.requestMagicLink(clean, getNextPath());
      if (!isResend) {
        trackSigninFormSubmitted("/", "sent");
      }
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
      if (!isResend) {
        trackSigninFormSubmitted("/", "error");
      }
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

  return (
    <div className="lp-root min-h-screen">
      {/* ── 1. Full-Bleed Color-Field Hero (100svh) ── */}
      <header className="lp-hero" data-scene={scene}>
        <LandingHeroCanvas scene={scene} />
        <div className="lp-grain" aria-hidden="true" />

        {/* Minimalist transparent top nav bar */}
        <nav
          aria-label="Primary"
          className="relative z-10 w-full max-w-[1380px] mx-auto px-5 sm:px-8 lg:px-12 pt-5 sm:pt-7 flex items-center justify-between gap-4"
        >
          <div className="flex items-center gap-3 min-w-0">
            <a
              href="/"
              className="inline-flex items-center gap-2.5 text-white hover:opacity-90 transition-opacity"
            >
              <DeclareMark
                className="w-7 h-7 text-white shrink-0"
                {...{ style: { "--mark-fg": "#0b1929" } as React.CSSProperties }}
              />
              <span className="text-[1.0625rem] font-semibold tracking-tight">
                declare
              </span>
            </a>
            <a
              href="https://github.com/uriva/declare"
              target="_blank"
              rel="noreferrer"
              onClick={() => trackLandingOutboundClicked("github", "nav")}
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-mono border border-white/25 bg-black/20 text-white/90 hover:bg-black/35 hover:border-white/45 transition-colors whitespace-nowrap"
            >
              Open source · MIT
              <ArrowUpRight className="w-3 h-3" />
            </a>
          </div>

          <div className="flex items-center gap-2 sm:gap-6 text-sm text-white/85">
            <a
              href={BLOG_PATH}
              onClick={handleBlogClick("blog", "nav")}
              className="hidden sm:inline-block hover:text-white transition-colors whitespace-nowrap"
            >
              Blog
            </a>
            <a
              href={HOW_IT_WORKS_PATH}
              onClick={handleHowItWorksClick("nav")}
              className="hidden md:inline-block hover:text-white transition-colors whitespace-nowrap"
            >
              How it works
            </a>
            <a
              href="#pricing"
              className="hidden sm:inline-block hover:text-white transition-colors whitespace-nowrap"
            >
              Pricing
            </a>
            <a
              href="https://github.com/uriva/declare"
              target="_blank"
              rel="noreferrer"
              onClick={() => trackLandingOutboundClicked("github", "nav")}
              aria-label="Open source on GitHub"
              title="Open source on GitHub"
              className="sm:hidden w-9 h-9 rounded-full inline-flex items-center justify-center border border-white/25 bg-black/20 text-white/90 hover:bg-black/35 hover:border-white/45 transition-colors shrink-0"
            >
              <GitHubIcon className="w-4 h-4" />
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
                className="w-9 h-9 rounded-full inline-flex items-center justify-center border border-white/25 bg-black/20 text-white/90 hover:bg-black/35 hover:border-white/45 transition-colors cursor-pointer shrink-0"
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
              onClick={() => handlePrimaryAction("free", "nav_sign_in")}
              className="px-4 h-9 rounded-full text-xs sm:text-sm font-medium border border-white/30 bg-black/25 text-white hover:bg-black/45 hover:border-white/55 transition-colors whitespace-nowrap cursor-pointer"
            >
              {isAuthed ? "Open workspace" : "Sign in"}
            </button>
          </div>
        </nav>

        {/* Hero core copy & CTAs */}
        <div className="relative z-10 w-full max-w-[1380px] mx-auto px-5 sm:px-8 lg:px-12 py-12 sm:py-16 my-auto">
          <div className="max-w-[560px] space-y-6 sm:space-y-7">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-white/20 bg-black/20 text-[11px] font-mono uppercase tracking-[0.14em] text-white/85">
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: "var(--lp-accent)" }}
              />
              Declarative project control plane
            </div>

            <h1 className="lp-display uppercase font-black text-white text-[clamp(2.75rem,5.4vw,4.85rem)]">
              <span className="block">{activeScene.headlineTop}</span>
              <span className="block">{activeScene.headlineBottom}</span>
            </h1>

            <p className="lp-editorial text-[1.0625rem] sm:text-[1.15rem] leading-[1.55] text-white/88 max-w-[46ch]">
              {activeScene.lead}
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => handlePrimaryAction("free", "hero_start_free")}
                className="lp-primary-pill"
              >
                {primaryCtaLabel}
              </button>
              <button
                type="button"
                onClick={scrollToDemoAndPlay}
                className="lp-secondary-pill"
              >
                Watch 1:42 walkthrough
              </button>
            </div>
          </div>
        </div>

        {/* Hero bottom rail: compatible agents + click-only mode switcher */}
        <div className="relative z-10 w-full max-w-[1380px] mx-auto px-5 sm:px-8 lg:px-12 pb-6 sm:pb-8 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <p className="text-xs font-mono text-white/85">
            Works with Claude Code · Codex · Gemini · OpenCode · Antigravity · T3
          </p>

          <div
            role="tablist"
            aria-label="Hero product focus"
            className="inline-flex flex-wrap sm:flex-nowrap items-center gap-1 p-1 rounded-2xl sm:rounded-full border border-white/20 bg-black/25 backdrop-blur-xs self-start lg:self-auto max-w-full"
          >
            {HERO_SCENES.map((item) => {
              const active = item.id === scene;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    if (item.id !== scene) {
                      trackLandingTabSelected(item.id);
                      setScene(item.id);
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-[11px] sm:text-xs font-mono transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? "bg-white text-[#0a0a0c] font-medium"
                      : "text-white/80 hover:text-white"
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      active ? "bg-[#0a0a0c]" : "bg-white/40"
                    }`}
                  />
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {/* ── 2. Straight Into Real Product Proof: Walkthrough + Instant Start ── */}
      <section
        aria-label="Product walkthrough and workspace sign-in"
        className="w-full max-w-[1380px] mx-auto px-5 sm:px-8 lg:px-12 py-16 sm:py-24"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
          {/* Explainer Video Proof */}
          <div id="demo" className="lg:col-span-7 space-y-4">
            <div className="flex items-baseline justify-between gap-4">
              <div>
                <p className="text-xs font-mono uppercase tracking-[0.14em] text-[var(--lp-ink-faint)]">
                  Product walkthrough
                </p>
                <h2 className="lp-editorial text-2xl sm:text-3xl font-semibold tracking-tight mt-1">
                  See how initiative flips from you to the agent.
                </h2>
              </div>
              <span className="hidden sm:inline text-xs font-mono tabular-nums text-[var(--lp-ink-faint)] shrink-0">
                1:42
              </span>
            </div>

            <div className="relative -mx-5 sm:mx-0 aspect-video rounded-none sm:rounded-2xl overflow-hidden border-y sm:border border-[var(--lp-hairline)] bg-[#f6f5f1] dark:bg-[#0a0a0c] shadow-sm">
              <video
                key={theme}
                ref={videoRef}
                src={explainerVideoSrc}
                poster={explainerPosterSrc}
                controls={videoStarted}
                playsInline
                preload="metadata"
                onPlay={handleExplainerPlay}
                onSeeked={handleExplainerSeeked}
                onTimeUpdate={handleExplainerTimeUpdate}
                onEnded={handleExplainerEnded}
                className="w-full h-full object-contain block"
              />
              {!videoStarted && (
                <button
                  type="button"
                  onClick={startExplainerVideo}
                  aria-label="Play declare explainer video"
                  className="group absolute inset-0 flex items-center justify-center bg-black/15 dark:bg-black/25 hover:bg-black/25 dark:hover:bg-black/35 transition-colors cursor-pointer"
                >
                  <span className="w-16 h-16 rounded-full bg-white/95 text-[#0a0a0c] shadow-lg flex items-center justify-center group-hover:scale-105 transition-transform">
                    <Play className="w-6 h-6 ml-0.5 fill-current" />
                  </span>
                </button>
              )}
              {renderExplainerEndOverlay(false)}
            </div>

            <div className="flex items-center justify-between gap-3 sm:hidden">
              <span className="text-xs font-mono tabular-nums text-[var(--lp-ink-faint)]">
                1:42
              </span>
              <button
                type="button"
                onClick={openExplainerFullscreen}
                aria-label="Watch explainer video fullscreen"
                className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-full border border-[var(--lp-hairline)] bg-[var(--lp-paper-card)] text-xs font-mono text-[var(--lp-ink)] hover:border-[var(--lp-ink-faint)] transition-colors cursor-pointer shrink-0"
              >
                <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                Fullscreen
              </button>
            </div>

            <div className="lg:hidden">
              <button
                type="button"
                data-mobile-demo-cta
                onClick={() =>
                  handlePrimaryAction("free", "demo_mobile_start_free")
                }
                className="lp-surface-pill w-full !h-11 !min-h-[44px] text-sm"
              >
                {primaryCtaLabel}
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className="text-sm text-[var(--lp-ink-muted)] max-w-[54ch]">
                Across 12 projects, a flat list of agent chat threads becomes
                unreadable. Declare moves durable state into a living wiki and
                condenses every update into one issue, so thread lifecycles are
                no longer your job.
              </p>
              <div className="flex flex-wrap items-center gap-4">
                <a
                  href={BLOG_PATH}
                  onClick={handleBlogClick("blog", "demo")}
                  className="inline-flex items-center gap-1 text-sm font-medium text-[var(--lp-ink)] hover:opacity-70 transition-opacity whitespace-nowrap"
                >
                  Read the blog post
                  <ArrowUpRight className="w-4 h-4" />
                </a>
                <a
                  href={HOW_IT_WORKS_PATH}
                  onClick={handleHowItWorksClick("demo")}
                  className="inline-flex items-center gap-1 text-sm text-[var(--lp-ink-muted)] hover:text-[var(--lp-ink)] transition-colors whitespace-nowrap"
                >
                  How it works
                  <ArrowUpRight className="w-4 h-4" />
                </a>
              </div>
            </div>
          </div>

          {/* Instant Start: Hosted Workspace Sign-in + Agent Prompt */}
          <div className="lg:col-span-5 space-y-5">
            <div
              id="sign-in"
              className="rounded-2xl border border-[var(--lp-hairline)] bg-[var(--lp-paper-card)] p-5 sm:p-6 space-y-4"
            >
              {isAuthed && onOpenWorkspace ? (
                <div className="space-y-4">
                  <div className="space-y-1">
                    <h3 className="text-base font-semibold tracking-tight text-[var(--lp-ink)]">
                      {userEmail
                        ? `Signed in as ${formatUserHandle(userEmail)}`
                        : "You're signed in"}
                    </h3>
                    <p className="text-xs text-[var(--lp-ink-muted)] leading-relaxed">
                      Jump back into your active projects, living wiki, and
                      assigned issues.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenWorkspace}
                    className="lp-surface-pill w-full"
                  >
                    Open workspace
                  </button>
                </div>
              ) : (
                <>
              {!sentTo && (
                <div className="space-y-2.5">
                  <div className="space-y-1">
                    <h3 className="text-base font-semibold tracking-tight text-[var(--lp-ink)]">
                      Start your free workspace
                    </h3>
                    <p className="text-xs text-[var(--lp-ink-muted)] leading-relaxed">
                      $0 for 1 project, no card required. Magic-link sign-in —
                      or self-host free under MIT.
                    </p>
                  </div>
                  {showProSignInNote && (
                    <p
                      role="status"
                      data-signin-plan-note="pro"
                      className="rounded-xl border border-[var(--lp-hairline)] bg-[var(--lp-paper-subtle)] px-3.5 py-2.5 text-xs text-[var(--lp-ink-muted)] leading-relaxed"
                    >
                      <span className="font-medium text-[var(--lp-ink)]">
                        Pro ($5/mo):
                      </span>{" "}
                      Sign in with your email first — you can start free and
                      upgrade to Pro for unlimited projects and collaborators
                      right inside your workspace.
                    </p>
                  )}
                </div>
              )}

              {sentTo ? (
                <div className="space-y-4">
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 p-2 rounded-full bg-neutral-100 dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100 shrink-0">
                      <Mail className="w-4 h-4" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-sm font-medium text-[var(--lp-ink)]">
                        Check your inbox
                      </p>
                      <p className="text-sm text-[var(--lp-ink-muted)] leading-relaxed">
                        We sent a sign-in link and 6-digit code to{" "}
                        <span className="text-[var(--lp-ink)] font-medium">
                          {sentTo}
                        </span>
                        . Both expire in 30 minutes.
                      </p>
                      <p className="sm:hidden text-xs text-[var(--lp-ink-muted)] leading-relaxed">
                        Open the link on your laptop within 30 minutes, or enter
                        the code below.
                      </p>
                    </div>
                  </div>

                  <form onSubmit={handleVerifyCode} className="space-y-3">
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      autoFocus
                      value={code}
                      onChange={(e) => {
                        setCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                        if (error) setError(null);
                      }}
                      placeholder="Enter 6-digit code"
                      aria-label="6-digit sign-in code"
                      className={`w-full px-3.5 py-2.5 text-sm bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 rounded-xl focus:outline-none focus:border-black dark:focus:border-white transition-colors ${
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
                      className="lp-surface-pill w-full"
                    >
                      {verifying ? "Signing in..." : "Sign in"}
                    </button>
                  </form>

                  <div className="flex items-center gap-4 text-xs text-[var(--lp-ink-muted)] pt-1">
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
                <form onSubmit={handleSubmit} className="space-y-3">
                  <input
                    ref={emailInputRef}
                    type="email"
                    value={email}
                    onFocus={() => trackSigninEmailFocused("/")}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="you@domain.com"
                    autoComplete="email"
                    required
                    className="w-full h-11 px-3.5 text-sm bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 rounded-xl focus:outline-none focus:border-black dark:focus:border-white transition-colors"
                  />

                  {error && (
                    <p
                      role="alert"
                      className="text-xs text-red-600 dark:text-red-400"
                    >
                      {error}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={loading || !email.trim()}
                    className="lp-surface-pill w-full"
                  >
                    {loading
                      ? "Sending..."
                      : showProSignInNote
                        ? "Continue with email"
                        : "Continue free with email"}
                  </button>

                  <p
                    data-mobile-handoff-cue
                    className="sm:hidden text-xs text-[var(--lp-ink-muted)] leading-relaxed"
                  >
                    On your phone? Enter your email to send a sign-in link &amp;
                    6-digit code you can open on your laptop (valid 30 min).
                  </p>
                </form>
              )}
                </>
              )}
            </div>

            <AgentPromptBox
              compact
              source="landing"
              outboundLocation="demo"
            />
          </div>
        </div>
      </section>

      {/* ── 3. Full-Bleed Expanding Vertical Pillar Columns ── */}
      <section aria-label="Core capabilities" className="w-full pt-4 pb-16 sm:pb-24">
        <div className="w-full max-w-[1380px] mx-auto px-5 sm:px-8 lg:px-12 pb-8 sm:pb-10 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div>
            <p className="text-xs font-mono uppercase tracking-[0.14em] text-[var(--lp-ink-faint)] mb-3">
              From chat sidebars to desired state
            </p>
            <h2 className="lp-editorial text-3xl sm:text-5xl font-semibold tracking-tight leading-[1.04]">
              <span className="block">Stop managing threads.</span>
              <span className="block text-[var(--lp-ink-muted)]">
                Come back to decisions.
              </span>
            </h2>
          </div>

          <a
            href={BLOG_PATH}
            onClick={handleBlogClick("essay", "demo")}
            className="group max-w-md rounded-2xl border border-[var(--lp-hairline)] bg-[var(--lp-paper-card)] px-5 py-4 flex items-start justify-between gap-4 hover:border-[var(--lp-ink-faint)] transition-colors"
          >
            <div className="space-y-1">
              <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-[var(--lp-ink-faint)]">
                Main blog post · 3 min read
              </p>
              <p className="text-sm font-semibold tracking-tight text-[var(--lp-ink)]">
                Why I stopped managing agent chat threads
              </p>
              <p className="text-xs text-[var(--lp-ink-muted)] leading-relaxed">
                From manual fixes and 12-hour automation threads across 12
                projects to flipping initiative onto the agent.
              </p>
            </div>
            <ArrowUpRight className="w-4 h-4 shrink-0 mt-1 text-[var(--lp-ink-muted)] group-hover:text-[var(--lp-ink)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
          </a>
        </div>

        <div className="lp-pillar-row">
          <article className="lp-pillar-col" data-tone="0">
            <div className="lp-halftone" aria-hidden="true" />
            <div className="lp-grain" aria-hidden="true" />
            <div className="relative z-10 flex items-center justify-between gap-2">
              <span className="lp-display text-3xl sm:text-4xl font-extrabold opacity-45">
                01
              </span>
              <span className="w-9 h-9 rounded-full border border-[var(--lp-hairline)] flex items-center justify-center opacity-80">
                <FileText className="w-4 h-4" />
              </span>
            </div>

            <div className="relative z-10 my-5">
              <PillarDiagramWiki />
            </div>

            <div className="relative z-10 space-y-2">
              <h3 className="lp-editorial text-xl sm:text-2xl font-semibold tracking-tight">
                Living project wiki
              </h3>
              <p className="text-sm text-[var(--lp-ink-muted)] leading-relaxed">
                Declare rules, goals, constraints, and live Safescript metrics
                in one versioned wiki. Throw in new ideas as plain text and your
                agent updates the wiki and opens the work.
              </p>
            </div>
          </article>

          <article className="lp-pillar-col" data-tone="1">
            <div className="lp-halftone" aria-hidden="true" />
            <div className="lp-grain" aria-hidden="true" />
            <div className="relative z-10 flex items-center justify-between gap-2">
              <span className="lp-display text-3xl sm:text-4xl font-extrabold opacity-45">
                02
              </span>
              <span className="w-9 h-9 rounded-full border border-[var(--lp-hairline)] flex items-center justify-center opacity-80">
                <GitPullRequest className="w-4 h-4" />
              </span>
            </div>

            <div className="relative z-10 my-5">
              <PillarDiagramIssues />
            </div>

            <div className="relative z-10 space-y-2">
              <h3 className="lp-editorial text-xl sm:text-2xl font-semibold tracking-tight">
                One-message issues
              </h3>
              <p className="text-sm text-[var(--lp-ink-muted)] leading-relaxed">
                Chats assume you remember 12 hours of scroll. Issues condense
                the full context into one message by default, making context
                switching across projects fast and clear.
              </p>
            </div>
          </article>

          <article className="lp-pillar-col" data-tone="2">
            <div className="lp-halftone" aria-hidden="true" />
            <div className="lp-grain" aria-hidden="true" />
            <div className="relative z-10 flex items-center justify-between gap-2">
              <span className="lp-display text-3xl sm:text-4xl font-extrabold opacity-45">
                03
              </span>
              <span className="w-9 h-9 rounded-full border border-[var(--lp-hairline)] flex items-center justify-center opacity-80">
                <Cpu className="w-4 h-4" />
              </span>
            </div>

            <div className="relative z-10 my-5">
              <PillarDiagramParallel />
            </div>

            <div className="relative z-10 space-y-2">
              <h3 className="lp-editorial text-xl sm:text-2xl font-semibold tracking-tight">
                No thread lifecycle
              </h3>
              <p className="text-sm text-[var(--lp-ink-muted)] leading-relaxed">
                Your agent wakes on webhooks and schedules, coordinates parallel
                subagents with TTL locks, and creates, forks, or archives its
                own threads automatically.
              </p>
            </div>
          </article>

          <article className="lp-pillar-col" data-tone="3">
            <div className="lp-halftone" aria-hidden="true" />
            <div className="lp-grain" aria-hidden="true" />
            <div className="relative z-10 flex items-center justify-between gap-2">
              <span className="lp-display text-3xl sm:text-4xl font-extrabold opacity-45">
                04
              </span>
              <span className="w-9 h-9 rounded-full border border-[var(--lp-hairline)] flex items-center justify-center opacity-80">
                <ShieldCheck className="w-4 h-4" />
              </span>
            </div>

            <div className="relative z-10 my-5">
              <PillarDiagramVault />
            </div>

            <div className="relative z-10 space-y-2">
              <h3 className="lp-editorial text-xl sm:text-2xl font-semibold tracking-tight">
                Human as a resource
              </h3>
              <p className="text-sm text-[var(--lp-ink-muted)] leading-relaxed">
                Keep secrets host-scoped in an encrypted Vault. Deep dive or
                pair program outside whenever you want, while maintenance and
                rule checks stay handled until a real decision needs you.
              </p>
            </div>
          </article>
        </div>
      </section>

      {/* ── 4. Harmonized Pricing Section ── */}
      <section
        id="pricing"
        aria-label="Pricing"
        className="w-full max-w-[1380px] mx-auto px-5 sm:px-8 lg:px-12 pb-20 sm:pb-28"
      >
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-8 sm:pb-10">
          <div>
            <p className="text-xs font-mono uppercase tracking-[0.14em] text-[var(--lp-ink-faint)] mb-2">
              Infra-only pricing
            </p>
            <h2 className="lp-editorial text-3xl sm:text-4xl font-semibold tracking-tight">
              Bring your own agent. Pay only for optional hosting.
            </h2>
          </div>
          <p className="text-sm text-[var(--lp-ink-muted)]">
            <a
              href="https://github.com/uriva/declare"
              target="_blank"
              rel="noreferrer"
              onClick={() => trackLandingOutboundClicked("github", "pricing")}
              className="underline underline-offset-4 hover:text-[var(--lp-ink)] transition-colors"
            >
              Open source (MIT)
            </a>{" "}
            and unlimited when self-hosted.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {DECLARE_PLANS.map((plan) => (
            <div
              key={plan.id}
              className="rounded-2xl border border-[var(--lp-hairline)] bg-[var(--lp-paper-card)] p-6 sm:p-8 flex flex-col justify-between gap-6"
            >
              <div className="space-y-4">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="lp-editorial text-2xl font-semibold tracking-tight">
                    {plan.name}
                  </span>
                  <span className="lp-display text-3xl sm:text-4xl font-extrabold tabular-nums">
                    ${plan.priceMonthlyUsd}
                    <span className="text-sm font-normal font-mono text-[var(--lp-ink-faint)] ml-1">
                      /mo
                    </span>
                  </span>
                </div>

                <p className="text-xs font-mono text-[var(--lp-ink-faint)] tabular-nums">
                  {plan.maxActiveProjects === null
                    ? "Unlimited active projects · collaborators"
                    : `${plan.maxActiveProjects} active project · BYO agent`}
                </p>

                <p className="text-sm text-[var(--lp-ink-muted)] leading-relaxed">
                  {plan.tagline}
                </p>

                <ul className="space-y-2 pt-2 border-t border-[var(--lp-hairline)]">
                  {plan.highlights.map((item) => (
                    <li
                      key={item}
                      className="flex items-start gap-2.5 text-sm text-[var(--lp-ink-muted)]"
                    >
                      <Check className="w-4 h-4 text-[var(--lp-ink)] shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() =>
                    handlePrimaryAction(
                      plan.id,
                      plan.id === "pro" ? "pricing_pro" : "pricing_free",
                    )
                  }
                  className="lp-surface-pill"
                >
                  {isAuthed
                    ? "Open workspace"
                    : plan.priceMonthlyUsd === 0
                      ? "Start free with email"
                      : "Get started with Pro"}
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ── 5. Monumental Torn-Edge Editorial Footer ── */}
      <footer className="lp-footer">
        {/* Jagged / torn-edge SVG ridge matching the section background above */}
        <svg
          viewBox="0 0 1440 36"
          preserveAspectRatio="none"
          aria-hidden="true"
          className="block w-full h-6 sm:h-9"
        >
          <path
            d="M0,0 L1440,0 L1440,14 L1392,26 L1340,12 L1278,30 L1214,16 L1156,28 L1088,10 L1022,27 L954,15 L888,31 L820,13 L752,29 L684,14 L616,28 L548,11 L482,30 L414,15 L346,27 L278,12 L212,29 L144,14 L72,27 L0,14 Z"
            fill="var(--lp-paper)"
          />
        </svg>

        <div className="w-full max-w-[1380px] mx-auto px-5 sm:px-8 lg:px-12 pt-12 sm:pt-16 pb-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-8">
            {/* Left tagline + CTA */}
            <div className="lg:col-span-5 space-y-5">
              <div className="inline-flex items-center gap-2.5">
                <DeclareMark
                  className="w-7 h-7 text-[var(--lp-ink)]"
                  {...{
                    style: {
                      "--mark-fg": theme === "dark" ? "#06070a" : "#ffffff",
                    } as React.CSSProperties,
                  }}
                />
                <span className="text-lg font-semibold tracking-tight">
                  declare
                </span>
              </div>

              <p className="lp-editorial text-2xl sm:text-3xl font-semibold tracking-tight leading-[1.15] max-w-[22ch]">
                Initiative flips to the agent. You come back to decisions.
              </p>

              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => handlePrimaryAction("free")}
                  className="lp-surface-pill"
                >
                  {primaryCtaLabel}
                </button>
              </div>
            </div>

            {/* Right 3-column structured navigation */}
            <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-3 gap-8 text-sm">
              <div className="space-y-3">
                <h3 className="text-xs font-mono uppercase tracking-[0.14em] text-[var(--lp-ink-faint)]">
                  Product
                </h3>
                <ul className="space-y-2.5 text-[var(--lp-ink-muted)]">
                  <li>
                    <a
                      href={BLOG_PATH}
                      onClick={handleBlogClick("blog", "footer")}
                      className="hover:text-[var(--lp-ink)] transition-colors"
                    >
                      Blog
                    </a>
                  </li>
                  <li>
                    <a
                      href={HOW_IT_WORKS_PATH}
                      onClick={handleHowItWorksClick("footer")}
                      className="hover:text-[var(--lp-ink)] transition-colors"
                    >
                      How it works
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
                      href={SIGN_IN_HASH}
                      onClick={(e) => {
                        if (
                          !e.metaKey &&
                          !e.ctrlKey &&
                          !e.shiftKey &&
                          !e.altKey
                        ) {
                          e.preventDefault();
                          handlePrimaryAction("free");
                        }
                      }}
                      className="hover:text-[var(--lp-ink)] transition-colors"
                    >
                      Sign in
                    </a>
                  </li>
                </ul>
              </div>

              <div className="space-y-3">
                <h3 className="text-xs font-mono uppercase tracking-[0.14em] text-[var(--lp-ink-faint)]">
                  For Agents
                </h3>
                <ul className="space-y-2.5 text-[var(--lp-ink-muted)]">
                  <li>
                    <a
                      href="/cli/SKILL.md"
                      target="_blank"
                      rel="noreferrer"
                      onClick={() =>
                        trackLandingOutboundClicked("skill_md", "footer")
                      }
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
                <h3 className="text-xs font-mono uppercase tracking-[0.14em] text-[var(--lp-ink-faint)]">
                  Open Source
                </h3>
                <ul className="space-y-2.5 text-[var(--lp-ink-muted)]">
                  <li>
                    <a
                      href="https://github.com/uriva/declare"
                      target="_blank"
                      rel="noreferrer"
                      onClick={() =>
                        trackLandingOutboundClicked("github", "footer")
                      }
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
                      href="https://github.com/uriva/declare#self-hosting-cloudflare-workers--d1"
                      target="_blank"
                      rel="noreferrer"
                      onClick={() =>
                        trackLandingOutboundClicked("self_host", "footer")
                      }
                      className="hover:text-[var(--lp-ink)] transition-colors"
                    >
                      Self-hosting
                    </a>
                  </li>
                </ul>
              </div>
            </div>
          </div>

          <div className="mt-12 pt-6 border-t border-[var(--lp-hairline)] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#5c5852] dark:text-neutral-400">
            <p>© 2026 declare · Open source under MIT</p>
            <p className="font-mono">
              Goals · Constraints · Strategy · Issues
            </p>
          </div>
        </div>

        {/* Halftone-dot horizon + giant condensed watermark */}
        <div className="lp-footer-halftone" aria-hidden="true">
          <div className="lp-footer-watermark">DECLARE</div>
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

          <div className="relative w-full max-w-5xl aspect-video rounded-xl overflow-hidden bg-black border border-white/15">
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
                  syncVideoTime({ currentTime: modalInitialTime }, e.currentTarget);
                }
              }}
              onPlay={handleExplainerPlay}
              onSeeked={handleExplainerSeeked}
              onTimeUpdate={handleExplainerTimeUpdate}
              onEnded={handleExplainerEnded}
              className="w-full h-full object-contain block"
            />
            {renderExplainerEndOverlay(true)}
          </div>
        </div>
      )}
    </div>
  );
};
