import { useState } from "react";
import {
  Check,
  Clock,
  FileText,
  GitPullRequest,
  Lock,
  Radio,
  RotateCcw,
  Webhook,
} from "lucide-react";

export type HeroScene = "wiki" | "issues" | "watch";

interface LandingHeroCanvasProps {
  scene: HeroScene;
  onSelectScene?: (scene: HeroScene) => void;
}

const PREVIEW_TABS: readonly {
  id: HeroScene;
  label: string;
  shortLabel: string;
  badge?: string;
}[] = [
  { id: "wiki", label: "Living State", shortLabel: "State" },
  { id: "issues", label: "Issue Queue", shortLabel: "Issues", badge: "1" },
  { id: "watch", label: "Proactive Agent", shortLabel: "Agent" },
] as const;

const QUICK_REPLIES = [
  "Approve & merge PR #48",
  "Cap retries at 12h",
  "Snooze 1d",
] as const;

export const LandingHeroCanvas = ({
  scene,
  onSelectScene,
}: LandingHeroCanvasProps) => {
  const [selectedReply, setSelectedReply] = useState<string | null>(null);
  const [agentTrigger, setAgentTrigger] = useState<"webhook" | "schedule">(
    "webhook",
  );

  const switchScene = (next: HeroScene) => {
    onSelectScene?.(next);
  };

  return (
    <div className="lp-card rounded-2xl overflow-hidden text-left">
      {/* Workspace window bar */}
      <div className="px-4 py-3 border-b border-[var(--lp-hairline)] bg-[var(--lp-surface-muted)]/60 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: "var(--lp-ok)" }}
            aria-hidden="true"
          />
          <span className="font-mono text-xs font-medium text-[var(--lp-ink)] truncate">
            acme-billing
          </span>
          <span className="text-xs text-[var(--lp-ink-faint)] hidden sm:inline">
            /
          </span>
          <span className="font-mono text-[11px] text-[var(--lp-ink-faint)] hidden sm:inline truncate">
            {scene === "wiki"
              ? "state.md · v14"
              : scene === "issues"
                ? "issues/#12"
                : "dcl watch · SSE"}
          </span>
        </div>

        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[var(--lp-ink-faint)] shrink-0">
          <Radio className="w-3 h-3 text-[var(--lp-ok)]" aria-hidden="true" />
          agent online
        </span>
      </div>

      {/* Interactive 3-tab switcher — fits cleanly on 390px mobile without clipping */}
      <div
        role="tablist"
        aria-label="Interactive product preview"
        className="grid grid-cols-3 border-b border-[var(--lp-hairline)] bg-[var(--lp-surface)]"
      >
        {PREVIEW_TABS.map((tab) => {
          const active = tab.id === scene;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => switchScene(tab.id)}
              className={`relative px-2 sm:px-4 py-2.5 text-xs sm:text-[13px] font-medium transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
                active
                  ? "text-[var(--lp-ink)] bg-[var(--lp-surface)]"
                  : "text-[var(--lp-ink-faint)] hover:text-[var(--lp-ink)] bg-[var(--lp-surface-muted)]/35"
              }`}
            >
              <span className="sm:hidden">{tab.shortLabel}</span>
              <span className="hidden sm:inline">{tab.label}</span>
              {tab.badge && !selectedReply && (
                <span
                  className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full font-mono text-[10px] font-semibold"
                  style={{
                    backgroundColor: "var(--lp-accent-soft)",
                    color: "var(--lp-accent)",
                  }}
                >
                  {tab.badge}
                </span>
              )}
              {active && (
                <span
                  className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--lp-ink)]"
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Tab Panel Body */}
      <div className="p-4 sm:p-5 min-h-[360px] sm:min-h-[388px] flex flex-col justify-between gap-4 bg-[var(--lp-surface)]">
        {scene === "wiki" && (
          <div className="space-y-4">
            {/* Document meta header */}
            <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[var(--lp-ink-faint)]">
              <span className="inline-flex items-center gap-1.5 truncate">
                <FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="sm:hidden">state.md · 3-way merge</span>
                <span className="hidden sm:inline">Living Markdown · 3-way merge</span>
              </span>
              <span className="shrink-0">
                <span className="sm:hidden">4m ago · claire</span>
                <span className="hidden sm:inline">updated 4m ago by claire</span>
              </span>
            </div>

            {/* Markdown doc sections */}
            <div className="space-y-3 text-[13px] leading-relaxed">
              <div className="space-y-1">
                <p className="font-mono text-[11px] uppercase tracking-[0.1em] text-[var(--lp-ink-faint)]">
                  ## Goals
                </p>
                <p className="text-[var(--lp-ink)]">
                  Keep mobile checkout conversion{" "}
                  <span className="font-mono text-xs font-medium px-1.5 py-0.5 rounded bg-[var(--lp-surface-muted)]">
                    ≥ 4.5%
                  </span>{" "}
                  and renewal failures under 1%.
                </p>
              </div>

              <div className="space-y-1">
                <p className="font-mono text-[11px] uppercase tracking-[0.1em] text-[var(--lp-ink-faint)]">
                  ## Constraints
                </p>
                <p className="text-[var(--lp-ink-muted)]">
                  Never ship billing retry changes without passing tests and
                  owner sign-off{" "}
                  <button
                    type="button"
                    onClick={() => switchScene("issues")}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-[11px] font-medium align-baseline transition-opacity hover:opacity-80 cursor-pointer"
                    style={{
                      backgroundColor: "var(--lp-accent-soft)",
                      color: "var(--lp-accent)",
                    }}
                    title="Jump to Issue #12"
                  >
                    #12
                  </button>
                  .
                </p>
              </div>
            </div>

            {/* Monochrome Live Safescript Metric Widget */}
            <div className="rounded-xl border border-[var(--lp-hairline)] bg-[var(--lp-paper)] p-3.5 space-y-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-[var(--lp-ink-faint)]">
                    Live metric widget · 7d
                  </p>
                  <p className="text-xs font-medium text-[var(--lp-ink)] mt-0.5">
                    Paid checkout conversion
                  </p>
                </div>
                <div className="text-right">
                  <span className="font-mono text-lg font-semibold tabular-nums text-[var(--lp-ink)]">
                    4.82%
                  </span>
                  <span
                    className="ml-1.5 font-mono text-[11px] font-medium tabular-nums"
                    style={{ color: "var(--lp-ok)" }}
                  >
                    +0.64%
                  </span>
                </div>
              </div>

              <svg
                viewBox="0 0 320 56"
                fill="none"
                aria-label="7-day checkout conversion trend rising from 4.18% to 4.82%"
                className="w-full h-12"
              >
                <line
                  x1="0"
                  y1="44"
                  x2="320"
                  y2="44"
                  stroke="currentColor"
                  strokeOpacity="0.12"
                  strokeDasharray="3 3"
                />
                <line
                  x1="0"
                  y1="22"
                  x2="320"
                  y2="22"
                  stroke="currentColor"
                  strokeOpacity="0.12"
                  strokeDasharray="3 3"
                />
                <path
                  d="M4 46 L56 41 L108 43 L160 31 L212 27 L264 19 L314 11"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="314" cy="11" r="3.5" fill="currentColor" />
              </svg>

              <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-[var(--lp-ink-faint)]">
                <span className="truncate">Safescript · Vault-scoped</span>
                <span className="shrink-0">
                  <span className="sm:hidden">10m cache</span>
                  <span className="hidden sm:inline">10m cache · no secrets leaked</span>
                </span>
              </div>
            </div>
          </div>
        )}

        {scene === "issues" && (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-xs font-semibold text-[var(--lp-ink)]">
                    #12
                  </span>
                  <span
                    className="px-2 py-0.5 rounded-full font-mono text-[10px] font-medium"
                    style={{
                      backgroundColor: selectedReply
                        ? "var(--lp-ok-soft)"
                        : "var(--lp-accent-soft)",
                      color: selectedReply
                        ? "var(--lp-ok)"
                        : "var(--lp-accent)",
                    }}
                  >
                    {selectedReply ? "Handed back" : "Decision"}
                  </span>
                  <span className="font-mono text-[11px] text-[var(--lp-ink-faint)]">
                    assignee: {selectedReply ? "claire" : "you"}
                  </span>
                </div>
                <h3 className="text-sm sm:text-[15px] font-semibold tracking-tight text-[var(--lp-ink)]">
                  Approve Stripe retry backoff window
                </h3>
              </div>
              <GitPullRequest
                className="w-4 h-4 text-[var(--lp-ink-faint)] shrink-0 mt-0.5"
                aria-hidden="true"
              />
            </div>

            <p className="text-[13px] leading-relaxed text-[var(--lp-ink-muted)]">
              2.1% of mobile renewals timed out during last night&apos;s traffic
              spike. PR #48 switches to exponential backoff (3 retries over 24h)
              and passes all 14 billing tests.
            </p>

            {/* Compact proposed doc diff */}
            <div className="rounded-lg border border-[var(--lp-hairline)] bg-[var(--lp-paper)] px-3 py-2.5 font-mono text-[11px] leading-relaxed space-y-0.5 overflow-x-auto">
              <p className="text-[var(--lp-ink-faint)]">
                Proposed update to state.md (v14 → v15)
              </p>
              <p className="text-red-700 dark:text-red-400">
                - retry_policy: 1 attempt within 1h
              </p>
              <p className="text-emerald-700 dark:text-emerald-400">
                + retry_policy: 3 exponential retries within 24h
              </p>
            </div>

            {/* Interactive 1-click quick-reply actions */}
            {selectedReply ? (
              <div
                className="rounded-xl border px-3.5 py-3 flex items-center justify-between gap-3"
                style={{
                  borderColor: "var(--lp-ok)",
                  backgroundColor: "var(--lp-ok-soft)",
                }}
              >
                <div className="flex items-start gap-2 min-w-0">
                  <Check
                    className="w-4 h-4 shrink-0 mt-0.5"
                    style={{ color: "var(--lp-ok)" }}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[var(--lp-ink)] truncate">
                      Posted: &ldquo;{selectedReply}&rdquo;
                    </p>
                    <p className="text-[11px] font-mono text-[var(--lp-ink-muted)]">
                      assignee: claire · worker resumed via SSE
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedReply(null)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md font-mono text-[11px] border border-[var(--lp-hairline-strong)] bg-[var(--lp-surface)] text-[var(--lp-ink)] hover:bg-[var(--lp-surface-hover)] cursor-pointer shrink-0"
                >
                  <RotateCcw className="w-3 h-3" aria-hidden="true" />
                  Reset
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-[var(--lp-ink-faint)]">
                  Try a 1-click quick reply
                </p>
                <div className="flex flex-wrap gap-2">
                  {QUICK_REPLIES.map((reply, idx) => (
                    <button
                      key={reply}
                      type="button"
                      onClick={() => setSelectedReply(reply)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                        idx === 0
                          ? "bg-[var(--lp-ink)] text-[var(--lp-surface)] hover:opacity-90"
                          : "border border-[var(--lp-hairline-strong)] bg-[var(--lp-paper)] text-[var(--lp-ink)] hover:bg-[var(--lp-surface-hover)]"
                      }`}
                    >
                      {reply}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {scene === "watch" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] text-[var(--lp-ink-faint)]">
                $ dcl watch --project acme-billing
              </span>
              <div className="inline-flex rounded-lg border border-[var(--lp-hairline)] p-0.5 bg-[var(--lp-paper)]">
                <button
                  type="button"
                  onClick={() => setAgentTrigger("webhook")}
                  className={`px-2 py-0.5 rounded-md font-mono text-[11px] transition-colors cursor-pointer ${
                    agentTrigger === "webhook"
                      ? "bg-[var(--lp-surface)] text-[var(--lp-ink)] font-medium shadow-2xs"
                      : "text-[var(--lp-ink-faint)] hover:text-[var(--lp-ink)]"
                  }`}
                >
                  Webhook
                </button>
                <button
                  type="button"
                  onClick={() => setAgentTrigger("schedule")}
                  className={`px-2 py-0.5 rounded-md font-mono text-[11px] transition-colors cursor-pointer ${
                    agentTrigger === "schedule"
                      ? "bg-[var(--lp-surface)] text-[var(--lp-ink)] font-medium shadow-2xs"
                      : "text-[var(--lp-ink-faint)] hover:text-[var(--lp-ink)]"
                  }`}
                >
                  Schedule
                </button>
              </div>
            </div>

            <div className="space-y-2.5">
              {/* Step 1: Wake event */}
              <div className="rounded-xl border border-[var(--lp-hairline)] bg-[var(--lp-paper)] p-3 flex items-start gap-3">
                <div className="w-7 h-7 rounded-lg bg-[var(--lp-surface)] border border-[var(--lp-hairline)] flex items-center justify-center shrink-0">
                  {agentTrigger === "webhook" ? (
                    <Webhook
                      className="w-3.5 h-3.5 text-[var(--lp-ink)]"
                      aria-hidden="true"
                    />
                  ) : (
                    <Clock
                      className="w-3.5 h-3.5 text-[var(--lp-ink)]"
                      aria-hidden="true"
                    />
                  )}
                </div>
                <div className="min-w-0 space-y-0.5">
                  <p className="font-mono text-[11px] font-medium text-[var(--lp-ink)]">
                    {agentTrigger === "webhook"
                      ? "POST /hooks/stripe · payment_failed"
                      : "Schedule · Daily 09:00 UTC funnel check"}
                  </p>
                  <p className="text-xs text-[var(--lp-ink-muted)]">
                    {agentTrigger === "webhook"
                      ? "Safescript filter matched renewal timeout spike (2.1%) and woke local runner."
                      : "Recurring D1 wakeup dispatched SSE event to your local machine."}
                  </p>
                </div>
              </div>

              {/* Step 2: Cooperative lock */}
              <div className="rounded-xl border border-[var(--lp-hairline)] bg-[var(--lp-paper)] p-3 flex items-start gap-3">
                <div className="w-7 h-7 rounded-lg bg-[var(--lp-surface)] border border-[var(--lp-hairline)] flex items-center justify-center shrink-0">
                  <Lock
                    className="w-3.5 h-3.5 text-[var(--lp-ink)]"
                    aria-hidden="true"
                  />
                </div>
                <div className="min-w-0 space-y-0.5">
                  <p className="font-mono text-[11px] font-medium text-[var(--lp-ink)]">
                    lock: issue:12 · TTL 15m · worker: fix-checkout
                  </p>
                  <p className="text-xs text-[var(--lp-ink-muted)]">
                    {agentTrigger === "webhook"
                      ? "Claude Code ran tests in isolated worktree and opened PR #48."
                      : "Verified conversion stayed above 4.5%; zero noise sent to you."}
                  </p>
                </div>
              </div>

              {/* Step 3: Outcome */}
              <div className="rounded-xl border border-[var(--lp-hairline)] bg-[var(--lp-surface)] p-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[var(--lp-ink)]">
                    {agentTrigger === "webhook"
                      ? "Opened 1-message Issue #12 for your sign-off"
                      : "Updated state.md · next check in 24h"}
                  </p>
                  <p className="font-mono text-[11px] text-[var(--lp-ink-faint)]">
                    Your CLI &amp; subscription · zero chat threads to manage
                  </p>
                </div>
                {agentTrigger === "webhook" && (
                  <button
                    type="button"
                    onClick={() => switchScene("issues")}
                    className="px-2.5 py-1 rounded-md font-mono text-[11px] font-medium shrink-0 cursor-pointer transition-opacity hover:opacity-80"
                    style={{
                      backgroundColor: "var(--lp-accent-soft)",
                      color: "var(--lp-accent)",
                    }}
                  >
                    Open #12
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Quiet preview footer */}
        <div className="pt-3 border-t border-[var(--lp-hairline)] flex items-center justify-between gap-2 text-[11px] font-mono text-[var(--lp-ink-faint)]">
          <span className="shrink-0">Interactive preview</span>
          <span className="truncate">
            <span className="sm:hidden">Tap tabs or #12</span>
            <span className="hidden sm:inline">Click tabs, #12, or quick replies</span>
          </span>
        </div>
      </div>
    </div>
  );
};
