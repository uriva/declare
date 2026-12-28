import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, Clock } from "lucide-react";
import type {
  AgentRun,
  HighlightFeedItem,
  ProjectStatus,
  ScheduledWakeup,
} from "../types";
import { formatFullTimestamp, formatTimestamp } from "../lib/format";
import {
  formatHighlightTargetLabel,
  groupHighlightsByTimeBucket,
  resolveHighlightClickTarget,
  resolveHighlightKindTone,
} from "../lib/highlightsFeed";
import { isSafeMediaSrc } from "../lib/media";
import { formatRunAgentLabel, isRunActive } from "../lib/runs";
import { formatNextWakeupRelative } from "../lib/wakeup";
import { MediaBlock } from "./MediaBlock";

interface DocumentSideHighlightsProps {
  runs: AgentRun[];
  items: HighlightFeedItem[];
  projectStatus: ProjectStatus;
  nextWakeup: ScheduledWakeup | null;
  onOpenItem: (item: HighlightFeedItem) => void;
  onOpenIssueNumber: (issueNumber: number) => void;
}

const formatElapsed = (ms: number) => {
  const secs = Math.max(0, Math.floor(ms / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  return `${mins}m ${secs % 60}s`;
};

export const DocumentSideHighlights = ({
  runs,
  items,
  projectStatus,
  nextWakeup,
  onOpenItem,
  onOpenIssueNumber,
}: DocumentSideHighlightsProps) => {
  const [now, setNow] = useState(Date.now);
  const running = runs.filter((r) => isRunActive(r, now));

  useEffect(() => {
    const intervalMs = running.length > 0 ? 1000 : nextWakeup ? 30_000 : 60_000;
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [running.length, Boolean(nextWakeup)]);

  const buckets = useMemo(
    () => groupHighlightsByTimeBucket(items, now),
    [items, now],
  );

  return (
    <aside
      data-tour="side-highlights"
      className="hidden xl:flex flex-col w-[320px] 2xl:w-[360px] shrink-0 border-l border-neutral-100 dark:border-neutral-800/80 bg-white dark:bg-[#0a0a0a] min-h-0"
    >
      <div className="min-h-[52px] px-5 py-2.5 border-b border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between gap-2 shrink-0">
        <span className="text-xs font-mono text-neutral-500 dark:text-neutral-400">
          Highlights
        </span>

        <span className="text-xs font-mono tabular-nums text-neutral-400 dark:text-neutral-500">
          {items.length}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto overflow-x-hidden">
        {running.length > 0 ? (
          <div className="px-5 py-3.5 border-b border-neutral-100 dark:border-neutral-800/80 bg-neutral-50/60 dark:bg-[#111111] space-y-2">
            {running.map((run) => (
              <div key={run.id} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs font-mono">
                  <span className="inline-flex items-center gap-1.5 text-neutral-900 dark:text-neutral-100 font-medium">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                    {formatRunAgentLabel(run)}
                  </span>
                  <span className="text-neutral-400 dark:text-neutral-500">
                    {formatElapsed(now - run.startedAt)}
                  </span>
                </div>
                <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
                  {run.currentStep}
                </p>
              </div>
            ))}
          </div>
        ) : projectStatus === "active" && nextWakeup ? (
          <div className="px-5 py-3.5 border-b border-neutral-100 dark:border-neutral-800/80 bg-neutral-50/40 dark:bg-[#111111]/70 space-y-1">
            <div className="flex items-center justify-between gap-2 text-xs font-mono">
              <span className="inline-flex items-center gap-1.5 text-neutral-700 dark:text-neutral-200 font-medium">
                <Clock className="w-3.5 h-3.5 text-neutral-400 dark:text-neutral-500 shrink-0" />
                Next wakeup
              </span>
              <span
                title={formatFullTimestamp(nextWakeup.at)}
                className="text-neutral-500 dark:text-neutral-400 shrink-0"
              >
                {formatNextWakeupRelative(nextWakeup.at, now)}
              </span>
            </div>
            <div className="text-[11px] font-mono text-neutral-400 dark:text-neutral-500">
              {formatTimestamp(nextWakeup.at, now)}
              {nextWakeup.recurrence ? ` · ${nextWakeup.recurrence}` : ""}
            </div>
            {nextWakeup.source === "issue" && nextWakeup.issueNumber != null ? (
              <button
                type="button"
                onClick={() => onOpenIssueNumber(nextWakeup.issueNumber!)}
                className="block w-full text-left text-xs text-neutral-600 hover:text-black dark:text-neutral-300 dark:hover:text-white leading-relaxed line-clamp-2 transition-colors cursor-pointer"
              >
                <span className="font-mono text-neutral-400 dark:text-neutral-500 mr-1.5">
                  #{nextWakeup.issueNumber}
                </span>
                {nextWakeup.label}
              </button>
            ) : (
              <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed line-clamp-2">
                {nextWakeup.label}
              </p>
            )}
          </div>
        ) : null}

        {items.length === 0 ? (
          <div className="px-5 py-10 text-xs text-neutral-400 dark:text-neutral-500">
            No highlights yet.
          </div>
        ) : (
          <div>
            {buckets.map((bucket, bucketIdx) => (
              <section key={bucket.key}>
                <h2
                  className={`px-5 ${
                    bucketIdx === 0 ? "pt-3" : "pt-4"
                  } pb-1.5 text-[10px] font-mono uppercase tracking-wider text-neutral-400 dark:text-neutral-500 border-b border-neutral-100 dark:border-neutral-800/70 bg-neutral-50/40 dark:bg-[#0d0d0d]`}
                >
                  {bucket.label}
                </h2>

                <div className="divide-y divide-neutral-100 dark:divide-neutral-800/60">
                  {bucket.items.map((item) => {
                    const target = resolveHighlightClickTarget(item);
                    const targetLabel = formatHighlightTargetLabel(target);
                    const tone = resolveHighlightKindTone(item.kind);

                    const accentBarColor =
                      tone === "alert"
                        ? "bg-red-500/80 dark:bg-red-400/75"
                        : tone === "positive"
                          ? "bg-emerald-500/80 dark:bg-emerald-400/75"
                          : null;

                    return (
                      <div
                        key={item.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => onOpenItem(item)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onOpenItem(item);
                          }
                        }}
                        className="group relative w-full text-left px-5 py-3 transition-colors hover:bg-neutral-50/80 dark:hover:bg-[#121212] focus:outline-none focus-visible:bg-neutral-50 dark:focus-visible:bg-[#121212] cursor-pointer space-y-1"
                      >
                        {accentBarColor && (
                          <span
                            aria-hidden="true"
                            className={`pointer-events-none absolute left-0 top-0 bottom-0 w-0.5 ${accentBarColor}`}
                          />
                        )}
                        <div className="flex items-center justify-between gap-2 text-[11px] min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0 truncate">
                            <span
                              className={
                                tone === "alert"
                                  ? "text-red-600 dark:text-red-400 font-medium truncate"
                                  : tone === "positive"
                                    ? "text-emerald-700 dark:text-emerald-400 font-medium truncate"
                                    : "text-neutral-500 dark:text-neutral-400 truncate"
                              }
                            >
                              {item.badge}
                            </span>
                            <span className="text-neutral-300 dark:text-neutral-700 shrink-0">
                              ·
                            </span>
                            <span
                              title={formatFullTimestamp(item.timestamp)}
                              className="text-neutral-400 dark:text-neutral-500 font-mono shrink-0"
                            >
                              {formatTimestamp(item.timestamp, now)}
                            </span>
                          </div>

                          <span className="inline-flex items-center gap-0.5 text-[11px] font-mono text-neutral-400 dark:text-neutral-500 group-hover:text-neutral-700 dark:group-hover:text-neutral-300 transition-colors shrink-0">
                            <span>{targetLabel}</span>
                            <ArrowUpRight className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                          </span>
                        </div>

                        <p
                          dir="auto"
                          className="text-[13px] leading-relaxed text-neutral-800 dark:text-neutral-200 text-start [overflow-wrap:anywhere]"
                        >
                          {item.tldr}
                        </p>

                        {item.mediaUrl && isSafeMediaSrc(item.mediaUrl) && (
                          <div className="pt-1">
                            <MediaBlock
                              src={item.mediaUrl}
                              alt={item.mediaAlt ?? ""}
                              mimeType={item.mediaMime}
                              variant="highlight"
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
};
