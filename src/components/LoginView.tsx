import { useRef, useState } from "react";
import { ArrowRight, ArrowUpRight, Mail, Play } from "lucide-react";
import { api } from "../api";
import { DECLARE_PLANS } from "../lib/pricing";
import { HOW_IT_WORKS_PATH } from "../lib/urls";
import { AgentPromptBox } from "./AgentPromptBox";

interface LoginViewProps {
  onOpenHowItWorks: () => void;
  onAuthenticated: (email: string) => void;
}

const getNextPath = (): string | undefined => {
  if (typeof window === "undefined") return undefined;
  const params = new URLSearchParams(window.location.search);
  params.delete("auth_error");
  const qs = params.toString();
  const path = `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`;
  if (!path || path === "/" || path === HOW_IT_WORKS_PATH) return undefined;
  return path;
};

export const LoginView = ({
  onOpenHowItWorks,
  onAuthenticated,
}: LoginViewProps) => {
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [resent, setResent] = useState(false);
  const [error, setError] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get("auth_error")
      ? "That sign-in link is invalid or expired."
      : null;
  });
  const [loading, setLoading] = useState(false);
  const [videoStarted, setVideoStarted] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const startExplainerVideo = () => {
    setVideoStarted(true);
    const el = videoRef.current;
    if (el) {
      el.play().catch(() => {});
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
      setSentTo(res.email);
      if (isResend) {
        setResent(true);
      }
      if (typeof window !== "undefined" && window.location.search.includes("auth_error=")) {
        const url = new URL(window.location.href);
        url.searchParams.delete("auth_error");
        window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send sign-in email");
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
    <div className="min-h-screen flex items-center justify-center px-6 py-12 sm:py-16 bg-white text-[#0a0a0a] dark:bg-[#0a0a0a] dark:text-neutral-100">
      <div className="w-full max-w-2xl space-y-12">
        <div className="w-full max-w-md mx-auto space-y-7">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-lg font-semibold tracking-tight">declare</div>
              <a
                href="https://github.com/uriva/declare"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-mono border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-black hover:border-neutral-400 dark:hover:text-white dark:hover:border-neutral-600 transition-colors"
              >
                Open source · MIT
                <ArrowUpRight className="w-3 h-3" />
              </a>
            </div>
            <h1 className="text-2xl font-medium tracking-tight leading-snug">
              Let agents work autonomously in parallel, without managing chat threads.
            </h1>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 leading-relaxed">
              Give a long-horizon project a{" "}
              <span className="text-neutral-900 dark:text-neutral-100">
                living project wiki
              </span>{" "}
              (Goals, Constraints, Strategy, live metrics, and diagrams) paired
              with a{" "}
              <span className="text-neutral-900 dark:text-neutral-100">
                GitHub-style issue queue
              </span>
              . Most of the project&apos;s detail lives across that wiki and its
              issues, so agents can run many workstreams in parallel over weeks
              or months without you babysitting context threads.
            </p>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 leading-relaxed">
              Bring your own coding agent and subscription (Antigravity, Claude
              Code, Codex, Gemini, or OpenCode). Agents investigate, ship, check
              constraints, and only assign an issue to you when they need a
              decision or approval on a wiki diff.
            </p>
            <a
              href={HOW_IT_WORKS_PATH}
              onClick={(e) => {
                if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                  e.preventDefault();
                  onOpenHowItWorks();
                }
              }}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-neutral-900 dark:text-neutral-100 hover:opacity-70 transition-opacity pt-0.5"
            >
              How the wiki &amp; issue queue work
              <ArrowRight className="w-3.5 h-3.5" />
            </a>
          </div>

          <AgentPromptBox compact />

          <div className="pt-6 border-t border-neutral-100 dark:border-neutral-800/80 space-y-3">
            {!sentTo && (
              <div className="space-y-0.5">
                <p className="text-xs font-medium text-neutral-900 dark:text-neutral-100">
                  Or use the free hosted workspace
                </p>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  Optional · $0 for 1 project, no card, magic-link sign-in · or
                  self-host free (MIT)
                </p>
              </div>
            )}
          {sentTo ? (
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <div className="mt-0.5 p-2 rounded-full bg-neutral-100 dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100 shrink-0">
                  <Mail className="w-4 h-4" />
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
                    Check your inbox
                  </p>
                  <p className="text-sm text-neutral-500 dark:text-neutral-400 leading-relaxed">
                    We sent a sign-in link and 6-digit code to{" "}
                    <span className="text-neutral-900 dark:text-neutral-100 font-medium">
                      {sentTo}
                    </span>
                    . Both expire in 30 minutes.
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
                  className={`w-full px-3.5 py-2.5 text-sm bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 rounded-xl focus:outline-none focus:border-black dark:focus:border-white transition-colors ${
                    code ? "font-mono tracking-[0.25em] text-center" : ""
                  }`}
                />

                {error && (
                  <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
                )}

                <button
                  type="submit"
                  disabled={verifying || code.length !== 6}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 text-sm font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 disabled:opacity-40 transition-opacity cursor-pointer"
                >
                  {verifying ? "Signing in..." : "Sign in"}
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>

              <div className="flex items-center gap-4 text-xs text-neutral-500 dark:text-neutral-400 pt-1">
                <button
                  type="button"
                  disabled={loading || verifying}
                  onClick={() => void sendLink(sentTo, true)}
                  className="hover:text-black dark:hover:text-white underline underline-offset-2 disabled:opacity-40 cursor-pointer"
                >
                  {loading ? "Sending..." : resent ? "Sent again" : "Resend email"}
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
                  className="hover:text-black dark:hover:text-white underline underline-offset-2 disabled:opacity-40 cursor-pointer"
                >
                  Use a different email
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3">
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@domain.com"
                autoComplete="email"
                autoFocus
                required
                className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 rounded-xl focus:outline-none focus:border-black dark:focus:border-white transition-colors"
              />

              {error && (
                <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
              )}

              <button
                type="submit"
                disabled={loading || !email.trim()}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 text-sm font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 disabled:opacity-40 transition-opacity cursor-pointer"
              >
                {loading ? "Sending..." : "Continue free with email"}
                <ArrowUpRight className="w-4 h-4" />
              </button>
            </form>
          )}
          </div>
        </div>

        {/* Core model strip */}
        <div className="pt-8 border-t border-neutral-100 dark:border-neutral-800/80 space-y-3">
          <span className="block text-xs font-mono uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
            Built for long-horizon work
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800/90 p-4 space-y-1.5 bg-neutral-50/40 dark:bg-[#0e0e0e]">
              <div className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
                Living project wiki
              </div>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                Goals, constraints, strategy, live metrics, and diagrams in one
                versioned source of truth that humans and agents can diff and
                update cleanly.
              </p>
            </div>
            <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800/90 p-4 space-y-1.5 bg-neutral-50/40 dark:bg-[#0e0e0e]">
              <div className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
                Issues hold the depth
              </div>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                Research, ongoing workstreams, decisions, wiki diffs, and
                verified receipts live in numbered issues (#4, #7) linked right
                from the wiki, not buried in old chat logs.
              </p>
            </div>
            <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800/90 p-4 space-y-1.5 bg-neutral-50/40 dark:bg-[#0e0e0e]">
              <div className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
                Parallel autonomy
              </div>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                Your agent watches the project, coordinates parallel subagents
                with locks, wakes on webhooks and schedules, and only pings you
                when it actually needs input.
              </p>
            </div>
          </div>
        </div>

        {/* Explainer video */}
        <div className="pt-8 border-t border-neutral-100 dark:border-neutral-800/80 space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs font-mono uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
              How it works
            </span>
            <span className="text-xs font-mono tabular-nums text-neutral-400 dark:text-neutral-500">
              1:36
            </span>
          </div>
          <div className="relative aspect-video rounded-2xl overflow-hidden border border-neutral-200/80 dark:border-neutral-800/90 bg-[#0a0a0a] shadow-sm">
            <video
              ref={videoRef}
              src="/declare-explainer.mp4?v=0.3.2"
              poster="/declare-explainer-poster.jpg?v=0.3.2"
              controls={videoStarted}
              playsInline
              preload="none"
              onPlay={() => setVideoStarted(true)}
              className="w-full h-full object-cover block"
            />
            {!videoStarted && (
              <button
                type="button"
                onClick={startExplainerVideo}
                aria-label="Play declare explainer video"
                className="group absolute inset-0 flex items-center justify-center bg-black/25 hover:bg-black/35 transition-colors cursor-pointer"
              >
                <span className="w-14 h-14 rounded-full bg-white/95 text-[#0a0a0a] shadow-lg flex items-center justify-center group-hover:scale-105 transition-transform">
                  <Play className="w-5 h-5 ml-0.5 fill-current" />
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Minimal pricing strip */}
        <div className="pt-8 border-t border-neutral-100 dark:border-neutral-800/80 space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs font-mono uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
              Pricing
            </span>
            <span className="text-xs text-neutral-400 dark:text-neutral-500">
              <a
                href="https://github.com/uriva/declare"
                target="_blank"
                rel="noreferrer"
                className="underline underline-offset-2 hover:text-neutral-900 dark:hover:text-neutral-200 transition-colors"
              >
                Open source (MIT)
              </a>{" "}
              &amp; free to self-host · optional managed hosting
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {DECLARE_PLANS.map((plan) => (
              <div
                key={plan.id}
                className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800/90 p-4 space-y-1.5 bg-neutral-50/40 dark:bg-[#0e0e0e]"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
                    {plan.name}
                  </span>
                  <span className="text-sm font-semibold tabular-nums text-neutral-950 dark:text-white">
                    ${plan.priceMonthlyUsd}
                    <span className="text-xs font-normal text-neutral-400">
                      /mo
                    </span>
                  </span>
                </div>
                <p className="text-xs font-mono text-neutral-600 dark:text-neutral-300 tabular-nums">
                  {plan.maxActiveProjects === null
                    ? "Unlimited projects · collaborators"
                    : `${plan.maxActiveProjects} active project · BYO agent`}
                </p>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                  {plan.tagline}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
