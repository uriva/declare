import { ArrowLeft, ArrowUpRight, Check, Lock, Moon, Sun } from "lucide-react";
import {
  trackLandingCtaClicked,
  trackLandingOutboundClicked,
  type LandingCta,
  type LandingOutboundLocation,
  type LandingOutboundTarget,
} from "../lib/analytics";
import { DECLARE_PLANS } from "../lib/pricing";
import {
  BLOG_PATH,
  buildSignInPath,
  SIGN_IN_PATH,
  type SignInPlanIntent,
} from "../lib/urls";
import { AgentPromptBox } from "./AgentPromptBox";
import { GitHubIcon } from "./GitHubIcon";

interface HowItWorksViewProps {
  isAuthed: boolean;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onOpenBlog: () => void;
  onBack: () => void;
  onSignIn?: (plan?: SignInPlanIntent) => void;
}

export const HowItWorksView = ({
  isAuthed,
  theme,
  onToggleTheme,
  onOpenBlog,
  onBack,
  onSignIn,
}: HowItWorksViewProps) => {
  const handleBackClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      onBack();
    }
  };

  const handleSignInClick =
    (plan?: SignInPlanIntent, cta?: LandingCta) =>
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (!isAuthed && cta) {
        trackLandingCtaClicked(cta, "/how-it-works");
      }
      if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        if (isAuthed) {
          onBack();
          return;
        }
        if (onSignIn) {
          onSignIn(plan);
        } else {
          onBack();
        }
      }
    };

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

  return (
    <div className="min-h-screen bg-white text-[#0a0a0a] dark:bg-[#0a0a0a] dark:text-neutral-100">
      {/* Minimal Header */}
      <header className="sticky top-0 z-10 h-14 px-6 border-b border-neutral-100 dark:border-neutral-800/80 bg-white/90 dark:bg-[#0a0a0a]/90 backdrop-blur-sm">
        <div className="max-w-3xl mx-auto h-full flex items-center justify-between gap-4">
          <a
            href="/"
            onClick={handleBackClick}
            className="inline-flex items-center gap-2 text-sm text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="text-base font-semibold tracking-tight text-[#0a0a0a] dark:text-neutral-100">
              declare
            </span>
          </a>

          <div className="flex items-center gap-2 sm:gap-3">
            <a
              href={BLOG_PATH}
              onClick={handleBlogClick("blog", "nav")}
              className="hidden sm:inline-block text-xs text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white transition-colors"
            >
              Blog
            </a>
            <a
              href="https://github.com/uriva/declare"
              target="_blank"
              rel="noreferrer"
              onClick={() => trackLandingOutboundClicked("github", "nav")}
              aria-label="Open source on GitHub"
              title="Open source on GitHub"
              className="inline-flex items-center justify-center gap-1.5 w-8 h-8 sm:w-auto sm:h-auto sm:px-2.5 sm:py-1.5 text-xs font-mono rounded-full border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-black hover:border-neutral-400 dark:hover:text-white dark:hover:border-neutral-600 transition-colors shrink-0"
            >
              <GitHubIcon className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">Open source</span>
              <ArrowUpRight className="hidden sm:inline w-3 h-3" />
            </a>

            <button
              type="button"
              onClick={onToggleTheme}
              className="p-2 rounded-full text-neutral-400 hover:text-black hover:bg-neutral-100 dark:hover:text-white dark:hover:bg-neutral-900 transition-colors cursor-pointer"
              title={theme === "dark" ? "Light mode" : "Dark mode"}
            >
              {theme === "dark" ? (
                <Sun className="w-4 h-4" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>

            <a
              href={isAuthed ? "/" : SIGN_IN_PATH}
              onClick={handleSignInClick("free", "how_it_works_sign_in")}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 transition-opacity"
            >
              {isAuthed ? "Workspace" : "Sign in"}
              <ArrowUpRight className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-6 py-14 space-y-16">
        {/* Thesis */}
        <section className="space-y-4">
          <p className="text-xs font-mono uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
            How declare works
          </p>
          <h1 className="text-3xl sm:text-4xl font-medium tracking-tight leading-tight">
            Make the agent the proactive side, and the human the resource.
          </h1>
          <p className="text-base text-neutral-600 dark:text-neutral-400 leading-relaxed max-w-2xl">
            In chat threads, you manage every thread lifecycle by hand and scroll
            through 12 hours of output trying to figure out what is blocked on
            you. In{" "}
            <span className="text-neutral-950 dark:text-white font-medium">
              declare
            </span>
            , your project lives in a living wiki and an issue queue where each
            update condenses context into one message. Connect your own coding
            agent (default identity{" "}
            <span className="text-neutral-950 dark:text-white font-medium">
              Claire
            </span>
            , via <span className="font-mono text-sm">dcl watch</span>) so it
            wakes on events, manages its own threads, and reconciles desired
            state across projects.{" "}
            <a
              href={BLOG_PATH}
              onClick={handleBlogClick("essay", "demo")}
              className="underline underline-offset-4 text-neutral-900 dark:text-neutral-100 hover:opacity-75 transition-opacity"
            >
              Read the full backstory
            </a>
            .
          </p>
          {!isAuthed && (
            <div className="pt-1 flex flex-wrap items-center gap-3">
              <a
                href={SIGN_IN_PATH}
                onClick={handleSignInClick("free", "how_it_works_sign_in")}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 transition-opacity"
              >
                Start free with email
                <ArrowUpRight className="w-4 h-4" />
              </a>
              <span className="text-xs text-neutral-500 dark:text-neutral-400">
                1 project free · no card · or self-host (MIT)
              </span>
            </div>
          )}
          <div className="pt-2 max-w-xl">
            <AgentPromptBox source="how_it_works" />
          </div>
        </section>

        {/* Part 1: What you input */}
        <section className="space-y-8 pt-10 border-t border-neutral-100 dark:border-neutral-800/80">
          <div className="space-y-2">
            <h2 className="text-xl font-medium tracking-tight">
              What you input
            </h2>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 leading-relaxed">
              Almost nothing. No Kanban boards, no sprint plans, no prompt
              templates. You only ever give declare two things:
            </p>
          </div>

          {/* Input 1: The Document */}
          <div className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-baseline gap-2.5">
                <span className="text-xs font-mono text-neutral-400">01</span>
                <h3 className="text-base font-medium">
                  A living project wiki of Constraints, Goals, and Strategy
                </h3>
              </div>
              <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed sm:pl-6">
                A structured, versioned project wiki that humans and agents can
                diff and merge cleanly. It holds essential project facts,{" "}
                <strong className="font-medium text-neutral-900 dark:text-neutral-100">
                  Constraints
                </strong>{" "}
                (rules that must always hold),{" "}
                <strong className="font-medium text-neutral-900 dark:text-neutral-100">
                  Goals
                </strong>{" "}
                (outcomes that aren&apos;t true yet), strategy, live metric
                widgets, and diagrams. Detailed investigations and multi-week
                workstreams live in linked issues: clicking any numbered pill
                (like{" "}
                <span className="font-mono text-xs text-neutral-900 dark:text-neutral-100">
                  #4
                </span>
                ) opens its issue directly.
              </p>
            </div>

            {/* Realistic Document preview */}
            <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 overflow-hidden bg-white dark:bg-[#0d0d0d]">
              <div className="px-4 py-2.5 border-b border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between text-xs font-mono text-neutral-400">
                <span>State · v3 · saved by you</span>
                <span>View</span>
              </div>
              <div className="p-5 sm:p-6 space-y-5 text-sm leading-relaxed">
                <div className="space-y-1">
                  <div className="text-lg font-semibold tracking-tight text-neutral-950 dark:text-white">
                    Nightlife Concierge
                  </div>
                  <div className="text-xs font-mono text-neutral-500 dark:text-neutral-400">
                    Repo: github.com/acme/concierge · Live: https://concierge.app
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div className="text-xs font-mono uppercase tracking-wider text-neutral-400">
                    Constraints
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-1.5 sm:gap-4">
                    <p className="text-neutral-700 dark:text-neutral-300">
                      <strong className="font-medium text-neutral-950 dark:text-white">
                        Pricing consistency:
                      </strong>{" "}
                      Pricing and free-tier limits must always match across the
                      app, checkout, and legal pages.
                    </p>
                    <span className="inline-flex self-start items-center gap-1.5 px-2.5 py-0.5 text-xs font-mono rounded-full bg-neutral-100 dark:bg-[#1c1c1c] text-neutral-600 dark:text-neutral-300 shrink-0 mt-0.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                      pricing-sync
                    </span>
                  </div>
                  <p className="text-neutral-700 dark:text-neutral-300">
                    <strong className="font-medium text-neutral-950 dark:text-white">
                      Privacy:
                    </strong>{" "}
                    Never expose real customer emails, phone numbers, or names
                    in code, tests, or public logs.
                  </p>
                  <p className="text-neutral-700 dark:text-neutral-300">
                    <strong className="font-medium text-neutral-950 dark:text-white">
                      User trust:
                    </strong>{" "}
                    Never pitch paid promos to regular users — only to verified
                    promoters who ask.
                  </p>
                </div>

                <div className="space-y-2.5">
                  <div className="text-xs font-mono uppercase tracking-wider text-neutral-400">
                    Goals
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-1.5 sm:gap-4">
                    <p className="text-neutral-700 dark:text-neutral-300">
                      <strong className="font-medium text-neutral-950 dark:text-white">
                        First market:
                      </strong>{" "}
                      Start winning the best city out there before expanding.
                    </p>
                    <span className="self-start px-2.5 py-0.5 text-xs font-mono rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] shrink-0 mt-0.5">
                      issue #4
                    </span>
                  </div>
                  <p className="text-neutral-700 dark:text-neutral-300">
                    <strong className="font-medium text-neutral-950 dark:text-white">
                      Conversion:
                    </strong>{" "}
                    At least 5% of free users who hit their quota upgrade to
                    $5/mo Premium.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Input 2: Vault */}
          <div className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-baseline gap-2.5">
                <span className="text-xs font-mono text-neutral-400">02</span>
                <h3 className="text-base font-medium">
                  Scoped secrets in Vault — only when your agent asks
                </h3>
              </div>
              <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed sm:pl-6">
                You don&apos;t configure integrations upfront. When your agent
                hits a real boundary (checking Stripe conversion, reading a
                private repo, querying production metrics), it opens an issue
                telling you the exact key and hostname it needs. You drop it in
                the project&apos;s encrypted Vault — isolated strictly to that
                project.
              </p>
            </div>

            <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 px-4 py-3.5 flex items-center justify-between gap-4 bg-white dark:bg-[#0d0d0d]">
              <div className="flex items-center gap-3 min-w-0">
                <Lock className="w-4 h-4 text-neutral-400 shrink-0" />
                <div className="min-w-0">
                  <div className="font-mono text-xs font-medium text-neutral-900 dark:text-neutral-100">
                    STRIPE_API_KEY
                  </div>
                  <div className="font-mono text-[11px] text-neutral-400 truncate">
                    hosts: api.stripe.com · encrypted at rest · project-scoped
                  </div>
                </div>
              </div>
              <span className="text-[11px] font-mono text-neutral-400 shrink-0">
                Vault
              </span>
            </div>
          </div>
        </section>

        {/* Part 2: What the experience feels like */}
        <section className="space-y-10 pt-10 border-t border-neutral-100 dark:border-neutral-800/80">
          <div className="space-y-2">
            <h2 className="text-xl font-medium tracking-tight">
              What the experience feels like
            </h2>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 leading-relaxed">
              Once your rules and goals are in place, initiative shifts to the
              agent. You come back only to decisions and acknowledgments, and
              deep dive or pair program outside whenever you want:
            </p>
          </div>

          {/* Step 1 */}
          <div className="space-y-2.5">
            <div className="flex items-baseline gap-2.5">
              <span className="text-xs font-mono text-neutral-400">1.</span>
              <h3 className="text-base font-medium">
                Throw in ideas as plain text, and your agent updates the wiki
              </h3>
            </div>
            <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed sm:pl-6">
              New ideas go in as plain text. Your connected agent (
              <span className="font-mono text-xs text-neutral-800 dark:text-neutral-200">
                dcl watch
              </span>
              , default identity Claire) running on your own machine and
              subscription (Antigravity, Claude Code, Codex, Gemini CLI, or
              OpenCode) turns them into wiki edits, new issues, and agent
              threads automatically. Hosted webhooks and scheduled checks wake
              it when reality drifts. When a Goal is broad, like{" "}
              <em>&ldquo;win the best city first&rdquo;</em>, it researches
              supply, economics, and competition first, then opens a concrete
              recommendation.
            </p>
          </div>

          {/* Step 2 with realistic Issue + Diff preview */}
          <div className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-baseline gap-2.5">
                <span className="text-xs font-mono text-neutral-400">2.</span>
                <h3 className="text-base font-medium">
                  Everything runs through one GitHub-style issue queue
                </h3>
              </div>
              <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed sm:pl-6">
                Instead of scattered chat threads or Kanban boards, every goal,
                decision, missing secret, rule violation, and proposed doc edit
                is tracked as a numbered issue (
                <span className="font-mono text-xs text-neutral-800 dark:text-neutral-200">
                  #4
                </span>
                ,{" "}
                <span className="font-mono text-xs text-neutral-800 dark:text-neutral-200">
                  #7
                </span>
                ) — much like GitHub Issues. Anything your agent can handle
                itself stays assigned to it (even scheduled ahead as{" "}
                <span className="font-mono text-xs text-neutral-800 dark:text-neutral-200">
                  assignee: Claire in 24 hours
                </span>{" "}
                while waiting on an external step). It only assigns an issue to
                you when it genuinely needs a secret, a judgment call, or
                permission to update your goals or constraints — shown with a
                live line-by-line diff.
              </p>
            </div>

            {/* Realistic Issue + Diff card */}
            <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 overflow-hidden bg-white dark:bg-[#0d0d0d]">
              <div className="px-5 py-3.5 border-b border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-mono text-neutral-500 dark:text-neutral-400">
                  <span className="font-medium text-neutral-950 dark:text-white">
                    #4
                  </span>
                  <span>·</span>
                  <span>open</span>
                  <span>·</span>
                  <span>assignee: you</span>
                </div>
                <span className="text-[11px] font-mono text-neutral-400">
                  Issues
                </span>
              </div>

              <div className="p-5 space-y-4">
                <div className="space-y-1.5">
                  <div className="text-base font-medium text-neutral-950 dark:text-white">
                    Focus on Berlin first — May I update the main document?
                  </div>
                  <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
                    I compared Tel Aviv, Berlin, and NYC across event supply
                    density, independent promoter concentration, and paid
                    acquisition cost. Berlin has the highest density of
                    recurring underground venues with lower ad CPMs and an
                    existing English-speaking expat base. May I narrow the
                    first-market goal to Berlin?
                  </p>
                </div>

                {/* Colorful diff preview matching IssuesTab */}
                <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 overflow-hidden">
                  <div className="px-3.5 py-2 border-b border-neutral-100 dark:border-neutral-800/80 bg-neutral-50/70 dark:bg-[#141414] flex items-center justify-between gap-3">
                    <span className="text-xs font-mono text-neutral-500 dark:text-neutral-400">
                      Proposed document update
                    </span>
                    <span className="text-xs text-neutral-400 dark:text-neutral-500">
                      Reply to approve · Claire merges
                    </span>
                  </div>
                  <div className="p-3.5 font-mono text-xs leading-6 space-y-0.5">
                    <div className="px-2 rounded bg-red-500/15 text-red-700 dark:text-red-300 line-through">
                      - **First market:** Start winning the best city out there
                      before expanding.
                    </div>
                    <div className="px-2 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                      + **First market:** Win Berlin first — becoming the
                      default nightlife concierge there with positive net margin
                      before expanding.
                    </div>
                  </div>
                </div>

                <p className="text-xs text-neutral-400 dark:text-neutral-500">
                  Reply in comments to approve (or tweak) — Claire merges it
                  cleanly onto the latest document as{" "}
                  <span className="font-mono">doc@v4</span>. Every version
                  records who changed it, why, and the linked issue.
                </p>
              </div>
            </div>
          </div>

          {/* Step 3: Live constraint enforcement + receipts */}
          <div className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-baseline gap-2.5">
                <span className="text-xs font-mono text-neutral-400">3.</span>
                <h3 className="text-base font-medium">
                  Constraints watch reality, and nothing closes without a receipt
                </h3>
              </div>
              <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed sm:pl-6">
                Your agent cannot close an issue with{" "}
                <em>&ldquo;I looked into it&rdquo;</em> or a self-written
                summary. Every closed issue must be verified against real
                external evidence — a commit hash, a live URL, a measured
                database/API count, or a committed document version.
              </p>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 p-4 space-y-2 bg-white dark:bg-[#0d0d0d]">
                <div className="flex items-center justify-between text-xs font-mono">
                  <span className="text-neutral-900 dark:text-neutral-100">
                    pricing-sync
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-red-600 dark:text-red-400">
                    <span className="w-1.5 h-1.5 rounded-full bg-red-500" />
                    fail · live check
                  </span>
                </div>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                  Checkout showed <span className="font-mono">$5/mo</span> while
                  the terms page still listed{" "}
                  <span className="font-mono">$7/mo</span>. Opened{" "}
                  <span className="font-mono text-neutral-900 dark:text-neutral-100">
                    #7 constraint violation
                  </span>
                  .
                </p>
              </div>

              <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 p-4 space-y-2 bg-white dark:bg-[#0d0d0d]">
                <div className="flex items-center justify-between text-xs font-mono">
                  <span className="text-neutral-900 dark:text-neutral-100">
                    #7 · closed
                  </span>
                  <span className="text-emerald-600 dark:text-emerald-400">
                    verified receipt
                  </span>
                </div>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                  Receipt: updated the terms page to{" "}
                  <span className="font-mono">$5/mo</span> (
                  <span className="font-mono text-neutral-800 dark:text-neutral-200">
                    commit 8f3a2c1
                  </span>
                  ) and re-checked both live URLs (match).
                </p>
              </div>
            </div>
          </div>

          {/* Step 4: Honest pushback & killing */}
          <div className="space-y-2.5">
            <div className="flex items-baseline gap-2.5">
              <span className="text-xs font-mono text-neutral-400">4.</span>
              <h3 className="text-base font-medium">
                Pushback — and killing bad projects — is built in
              </h3>
            </div>
            <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed sm:pl-6">
              If a Goal leaps over unproven steps (like chasing $5,000 MRR
              before a single user has paid), your agent pushes back and
              proposes a nearer, testable goal. If evidence shows the core
              premise isn&apos;t viable, it can open a{" "}
              <span className="font-mono text-xs px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100">
                kill proposal
              </span>{" "}
              — proving an idea should stop fast and cheap is treated as a real
              outcome.
            </p>
          </div>
        </section>

        {/* Part 3: At a glance */}
        <section className="space-y-5 pt-10 border-t border-neutral-100 dark:border-neutral-800/80">
          <h2 className="text-xl font-medium tracking-tight">
            The shift in one glance
          </h2>

          <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 divide-y divide-neutral-100 dark:divide-neutral-800/80 overflow-hidden text-sm">
            <div className="hidden sm:grid sm:grid-cols-2 bg-neutral-50/70 dark:bg-[#141414] text-xs font-mono text-neutral-500 dark:text-neutral-400">
              <div className="px-4 py-2.5">Traditional workflow</div>
              <div className="px-4 py-2.5 border-l border-neutral-100 dark:border-neutral-800/80 text-neutral-900 dark:text-neutral-100">
                declare
              </div>
            </div>

            {[
              [
                "Scroll 12-hour chat threads and ask the model to summarize",
                "Issues condense context into one message for fast context switching",
              ],
              [
                "Decide when to create, fork, archive, or delete every thread",
                "Declare rules and goals; the agent manages its own thread lifecycles",
              ],
              [
                "Unclear which threads are working in the background vs blocked on you",
                "Only issues assigned to you need a decision or acknowledgment",
              ],
              [
                "Babysit maintenance loops across 12 projects by hand",
                "Agent handles ongoing supervision; you pair program outside as a one-off",
              ],
            ].map(([before, after], i) => (
              <div
                key={i}
                className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 divide-neutral-100/80 dark:divide-neutral-800/60"
              >
                <div className="px-4 py-3 space-y-1 sm:space-y-0 bg-neutral-50/40 sm:bg-transparent dark:bg-[#111111]/60 sm:dark:bg-transparent">
                  <div className="sm:hidden text-[10px] font-mono uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
                    Traditional
                  </div>
                  <div className="text-neutral-500 dark:text-neutral-400">
                    {before}
                  </div>
                </div>
                <div className="px-4 py-3 space-y-1 sm:space-y-0 sm:border-l border-neutral-100 dark:border-neutral-800/80">
                  <div className="sm:hidden text-[10px] font-mono uppercase tracking-wider text-neutral-900 dark:text-neutral-100">
                    declare
                  </div>
                  <div className="text-neutral-900 dark:text-neutral-100">
                    {after}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Pricing */}
        <section
          id="pricing"
          className="space-y-6 pt-10 border-t border-neutral-100 dark:border-neutral-800/80"
        >
          <div className="space-y-2">
            <h2 className="text-xl font-medium tracking-tight">Pricing</h2>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 leading-relaxed">
              Open source (MIT) and free to self-host with unlimited projects.
              On managed hosting, start free for 1 project or pay $5/mo for
              unlimited projects and collaborators — you always bring your own
              agent &amp; subscription.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {DECLARE_PLANS.map((plan) => (
              <div
                key={plan.id}
                className="rounded-2xl border border-neutral-200 dark:border-neutral-800 p-5 flex flex-col justify-between gap-4 bg-white dark:bg-[#0d0d0d]"
              >
                <div className="space-y-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-medium text-neutral-950 dark:text-white">
                      {plan.name}
                    </span>
                    <span className="text-2xl font-semibold tracking-tight tabular-nums">
                      ${plan.priceMonthlyUsd}
                      <span className="text-xs font-normal text-neutral-400">
                        /mo
                      </span>
                    </span>
                  </div>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                    {plan.tagline}
                  </p>
                  <ul className="space-y-2 text-xs text-neutral-700 dark:text-neutral-300 pt-1">
                    {plan.highlights.map((item) => (
                      <li key={item} className="flex items-start gap-2">
                        <Check className="w-3.5 h-3.5 mt-0.5 shrink-0 text-neutral-400" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <a
                  href={
                    isAuthed
                      ? "/"
                      : buildSignInPath({ plan: plan.id })
                  }
                  onClick={handleSignInClick(
                    plan.id,
                    plan.id === "pro" ? "pricing_pro" : "pricing_free",
                  )}
                  className={`w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-full text-xs font-medium transition-opacity hover:opacity-90 ${
                    plan.id === "pro"
                      ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                      : "border border-neutral-200 dark:border-neutral-800 text-neutral-900 dark:text-neutral-100"
                  }`}
                >
                  {isAuthed
                    ? "Manage in workspace"
                    : plan.id === "free"
                      ? "Continue free"
                      : `Get ${plan.name}`}
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </a>
              </div>
            ))}
          </div>
        </section>

        {/* Bottom CTA */}
        <section className="pt-8 border-t border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between gap-4 flex-wrap">
          <p className="text-sm text-neutral-500 dark:text-neutral-400">
            Open source (MIT). Living wiki + issue queue. Bring your own agent.
          </p>
          <a
            href={isAuthed ? "/" : SIGN_IN_PATH}
            onClick={handleSignInClick("free", "how_it_works_sign_in")}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 transition-opacity"
          >
            {isAuthed ? "Back to workspace" : "Sign in"}
            <ArrowUpRight className="w-4 h-4" />
          </a>
        </section>
      </main>
    </div>
  );
};
