import { useEffect, useMemo, useState } from "react";
import { Clock, Sparkles } from "lucide-react";
import type {
  AgentRun,
  LedgerEvent,
  ProjectHighlight,
  ProjectMovieHighlights,
  ProjectStatus,
  ScheduledWakeup,
} from "../types";
import {
  formatFullTimestamp,
  formatTimestamp,
  formatUserHandle,
} from "../lib/format";
import { mapEventsToHighlights } from "../lib/logHighlights";
import { formatRunAgentLabel, isRunActive } from "../lib/runs";
import { formatNextWakeupRelative } from "../lib/wakeup";

interface DocumentSideLogProps {
  runs: AgentRun[];
  events: LedgerEvent[];
  highlights?: ProjectHighlight[];
  movieHighlights?: ProjectMovieHighlights[];
  projectStatus: ProjectStatus;
  nextWakeup: ScheduledWakeup | null;
  onOpenIssueNumber: (issueNumber: number) => void;
  onOpenFullLog: () => void;
}

const formatElapsed = (ms: number) => {
  const secs = Math.max(0, Math.floor(ms / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  return `${mins}m ${secs % 60}s`;
};

export const DocumentSideLog = ({
  runs,
  events,
  highlights = [],
  movieHighlights = [],
  projectStatus,
  nextWakeup,
  onOpenIssueNumber,
  onOpenFullLog,
}: DocumentSideLogProps) => {
  const [now, setNow] = useState(Date.now);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const running = runs.filter((r) => isRunActive(r, now));
  const highlightsByEventId = useMemo(
    () => mapEventsToHighlights(events, { movieHighlights, highlights }),
    [events, movieHighlights, highlights],
  );

  useEffect(() => {
    const intervalMs = running.length > 0 ? 1000 : nextWakeup ? 30_000 : 0;
    if (intervalMs === 0) return;
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [running.length, Boolean(nextWakeup)]);

  const recent = events.slice(0, 30);

  return (
    <aside
      data-tour="side-log"
      className="hidden xl:flex flex-col w-[320px] 2xl:w-[360px] shrink-0 border-l border-neutral-100 dark:border-neutral-800/80 bg-white dark:bg-[#0a0a0a] min-h-0"
    >
      <div className="min-h-[52px] px-5 py-2.5 border-b border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          {running.length > 0 && (
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0" />
          )}
          <span className="text-xs font-mono text-neutral-500 dark:text-neutral-400">
            Log
          </span>
        </div>

        <button
          type="button"
          onClick={onOpenFullLog}
          className="text-xs font-mono text-neutral-400 hover:text-black dark:text-neutral-500 dark:hover:text-white transition-colors cursor-pointer"
        >
          {events.length} · Full log
        </button>
      </div>

      <div className="flex-1 overflow-y-auto">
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

        {recent.length === 0 ? (
          <div className="px-5 py-10 text-xs text-neutral-400 dark:text-neutral-500">
            No activity yet.
          </div>
        ) : (
          <div className="divide-y divide-neutral-100 dark:divide-neutral-800/60">
            {recent.map((evt) => {
              const isOpen = expandedId === evt.id;
              const beats = highlightsByEventId.get(evt.id) ?? null;
              const primaryBeat = beats?.[0] ?? null;
              return (
                <button
                  key={evt.id}
                  type="button"
                  onClick={() => setExpandedId(isOpen ? null : evt.id)}
                  className={`w-full text-left py-3 transition-colors cursor-pointer ${
                    primaryBeat
                      ? "pl-[18px] pr-5 border-l-2 border-amber-400 dark:border-amber-400/80 bg-amber-50/45 hover:bg-amber-50/80 dark:bg-amber-500/[0.06] dark:hover:bg-amber-500/[0.1]"
                      : "px-5 hover:bg-neutral-50 dark:hover:bg-[#121212]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono mb-1">
                    <span
                      title={evt.actor}
                      className="text-neutral-700 dark:text-neutral-300 truncate inline-flex items-center gap-1"
                    >
                      {primaryBeat && (
                        <Sparkles
                          className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0"
                          aria-label="Movie highlight"
                        />
                      )}
                      <span className="truncate">
                        {formatUserHandle(evt.actor)}
                        <span className="text-neutral-400 dark:text-neutral-500">
                          {" "}
                          · {evt.action}
                        </span>
                      </span>
                    </span>
                    <span
                      title={formatFullTimestamp(evt.timestamp)}
                      className="text-neutral-400 dark:text-neutral-500 shrink-0"
                    >
                      {formatTimestamp(evt.timestamp, now)}
                    </span>
                  </div>

                  <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                    {evt.summary}
                  </p>

                  {primaryBeat && (
                    <p className="mt-1 text-[11px] text-amber-900/85 dark:text-amber-200/85 leading-snug">
                      {primaryBeat.headline}
                    </p>
                  )}

                  {isOpen && primaryBeat && (
                    <p className="mt-1.5 p-2 rounded-lg bg-amber-50/75 dark:bg-amber-500/[0.08] border border-amber-200/70 dark:border-amber-500/20 text-[11px] text-neutral-700 dark:text-neutral-300 leading-relaxed">
                      {primaryBeat.tldr}
                    </p>
                  )}

                  {isOpen && evt.metadata && (
                    <pre className="mt-2 p-2.5 rounded-xl bg-neutral-50 dark:bg-[#141414] border border-neutral-200 dark:border-neutral-800 text-[11px] font-mono text-neutral-500 dark:text-neutral-400 overflow-x-auto">
                      {JSON.stringify(
                        {
                          id: evt.id,
                          causeEventId: evt.causeEventId,
                          ...evt.metadata,
                        },
                        null,
                        2,
                      )}
                    </pre>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
};
