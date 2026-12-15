import { useEffect, useMemo, useState } from "react";
import { Sparkles } from "lucide-react";
import type {
  AgentRun,
  LedgerEvent,
  ProjectMovieHighlights,
  ProjectUsageSummary,
} from "../types";
import {
  formatFullTimestamp,
  formatTimestamp,
  formatTokenCount,
  formatUsdCost,
  formatUserHandle,
} from "../lib/format";
import {
  formatHighlightBadge,
  mapEventsToMovieHighlights,
} from "../lib/logHighlights";
import { formatRunAgentLabel, isRunActive } from "../lib/runs";
import { ToolbarSearchInput } from "./ToolbarSearchInput";

interface EventLogTabProps {
  events: LedgerEvent[];
  runs?: AgentRun[];
  movieHighlights?: ProjectMovieHighlights[];
  usage?: ProjectUsageSummary | null;
}

const formatElapsed = (ms: number) => {
  const secs = Math.max(0, Math.floor(ms / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  return `${mins}m ${secs % 60}s`;
};

export const EventLogTab = ({
  events,
  runs = [],
  movieHighlights = [],
  usage = null,
}: EventLogTabProps) => {
  const [query, setQuery] = useState("");
  const [onlyHighlights, setOnlyHighlights] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);
  const running = runs.filter((r) => isRunActive(r, now));

  useEffect(() => {
    if (running.length === 0) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running.length]);

  const highlightsByEventId = useMemo(
    () => mapEventsToMovieHighlights(events, movieHighlights),
    [events, movieHighlights],
  );
  const highlightedCount = highlightsByEventId.size;

  useEffect(() => {
    if (highlightedCount === 0 && onlyHighlights) {
      setOnlyHighlights(false);
    }
  }, [highlightedCount, onlyHighlights]);

  const normalizedQuery = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    return events.filter((e) => {
      const beats = highlightsByEventId.get(e.id);
      if (onlyHighlights && (!beats || beats.length === 0)) {
        return false;
      }
      if (!normalizedQuery) return true;
      if (
        e.summary.toLowerCase().includes(normalizedQuery) ||
        e.actor.toLowerCase().includes(normalizedQuery) ||
        e.action.toLowerCase().includes(normalizedQuery)
      ) {
        return true;
      }
      return Boolean(
        beats?.some(
          (b) =>
            b.headline.toLowerCase().includes(normalizedQuery) ||
            b.tldr.toLowerCase().includes(normalizedQuery) ||
            (b.badge?.toLowerCase().includes(normalizedQuery) ?? false),
        ),
      );
    });
  }, [events, highlightsByEventId, onlyHighlights, normalizedQuery]);

  const byId = useMemo(() => new Map(events.map((e) => [e.id, e])), [events]);

  return (
    <div className="flex flex-col h-full min-w-0 overflow-x-hidden">
      <div className="border-b border-neutral-100 dark:border-neutral-800/80 shrink-0">
        <div className="max-w-3xl mx-auto px-3.5 sm:px-6 min-h-[52px] py-2.5 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
            <ToolbarSearchInput
              value={query}
              onChange={setQuery}
              placeholder="Search log… (/)"
              ariaLabel="Search log"
              className="flex-1 min-w-0 sm:flex-none"
            />
            {highlightedCount > 0 && (
              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-neutral-100 dark:bg-[#161616] shrink-0">
                <button
                  type="button"
                  onClick={() => setOnlyHighlights(false)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-full transition-colors cursor-pointer ${
                    !onlyHighlights
                      ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                      : "text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white"
                  }`}
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={() => setOnlyHighlights(true)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-full transition-colors cursor-pointer ${
                    onlyHighlights
                      ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                      : "text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white"
                  }`}
                >
                  <Sparkles className="w-3 h-3" />
                  <span>Highlights</span>
                  <span className="font-mono text-[11px] opacity-75">
                    {highlightedCount}
                  </span>
                </button>
              </div>
            )}
          </div>
          <span className="text-xs font-mono text-neutral-400 dark:text-neutral-500 shrink-0">
            {normalizedQuery || onlyHighlights
              ? `${filtered.length} / ${events.length} events`
              : `${events.length} events`}
          </span>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto overflow-x-hidden min-w-0">
        {usage && usage.allTime.totalTokens > 0 && (
          <div className="border-b border-neutral-100 dark:border-neutral-800/80">
            <div className="max-w-3xl mx-auto px-3.5 sm:px-6 py-4 space-y-3">
              <div className="flex items-center justify-between gap-2 text-xs font-mono text-neutral-400 dark:text-neutral-500">
                <span>Token usage</span>
                {usage.lastTurnAt && (
                  <span title={formatFullTimestamp(usage.lastTurnAt)}>
                    last turn {formatTimestamp(usage.lastTurnAt)}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
                {(
                  [
                    { label: "Last 24h", data: usage.last24h },
                    { label: "Last 7d", data: usage.last7d },
                    { label: "All time", data: usage.allTime },
                  ] as const
                ).map((bucket) => {
                  const uncached =
                    bucket.data.inputTokens + bucket.data.outputTokens;
                  const cached =
                    bucket.data.cacheReadTokens + bucket.data.cacheWriteTokens;
                  const cost = formatUsdCost(bucket.data.costUsd);
                  return (
                    <div
                      key={bucket.label}
                      className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/50 dark:bg-[#111111] px-3 py-2.5 space-y-1 min-w-0"
                    >
                      <div className="text-[11px] font-mono text-neutral-400 dark:text-neutral-500">
                        {bucket.label}
                      </div>
                      <div className="flex items-baseline gap-1.5 flex-wrap">
                        <span className="text-lg font-medium font-mono tabular-nums text-neutral-950 dark:text-white leading-none">
                          {formatTokenCount(bucket.data.totalTokens)}
                        </span>
                        {cost && (
                          <span className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                            {cost}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400 truncate">
                        {bucket.data.turns > 0
                          ? `${formatTokenCount(uncached)} in/out${
                              cached > 0
                                ? ` · ${formatTokenCount(cached)} cached`
                                : ""
                            }`
                          : "0 turns"}
                      </div>
                    </div>
                  );
                })}
              </div>
              {usage.byModel.length > 0 && (
                <div className="flex items-center flex-wrap gap-x-3 gap-y-1 text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                  {usage.byModel.slice(0, 4).map((m) => (
                    <span key={`${m.harness}:${m.model}`}>
                      <span className="text-neutral-700 dark:text-neutral-300">
                        {m.model}
                      </span>{" "}
                      {formatTokenCount(m.totalTokens)} ({m.turns}{" "}
                      {m.turns === 1 ? "turn" : "turns"})
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
        {running.length > 0 && (
          <div className="border-b border-neutral-100 dark:border-neutral-800/80 bg-neutral-50/70 dark:bg-[#111111]">
            <div className="max-w-3xl mx-auto px-6 py-3 space-y-2">
              {running.map((run) => (
                <div
                  key={run.id}
                  className="flex items-center justify-between gap-3 text-sm"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                    <span className="font-medium text-neutral-950 dark:text-white shrink-0">
                      {formatRunAgentLabel(run)}
                    </span>
                    <span className="text-neutral-600 dark:text-neutral-300 truncate">
                      {run.currentStep}
                    </span>
                  </div>
                  <span className="font-mono text-xs text-neutral-400 dark:text-neutral-500 shrink-0">
                    {formatElapsed(now - run.startedAt)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="max-w-3xl mx-auto min-w-0 divide-y divide-neutral-100 dark:divide-neutral-800/70">
          {filtered.map((evt) => {
            const cause = evt.causeEventId ? byId.get(evt.causeEventId) : null;
            const isOpen = expandedId === evt.id;
            const beats = highlightsByEventId.get(evt.id) ?? null;
            const primaryBeat = beats?.[0] ?? null;

            return (
              <button
                key={evt.id}
                type="button"
                onClick={() => setExpandedId(isOpen ? null : evt.id)}
                className={`block w-full min-w-0 max-w-full text-left py-3.5 transition-colors cursor-pointer ${
                  primaryBeat
                    ? "pl-3 sm:pl-[22px] pr-3.5 sm:pr-6 border-l-2 border-amber-400 dark:border-amber-400/80 bg-amber-50/50 hover:bg-amber-50/85 dark:bg-amber-500/[0.06] dark:hover:bg-amber-500/[0.1]"
                    : "px-3.5 sm:px-6 hover:bg-neutral-50 dark:hover:bg-[#141414]"
                }`}
              >
              <div className="flex items-center justify-between gap-2 text-xs font-mono mb-1 min-w-0">
                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                  <span
                    title={formatFullTimestamp(evt.timestamp)}
                    className="text-neutral-400 dark:text-neutral-500 shrink-0"
                  >
                    {formatTimestamp(evt.timestamp, now, { seconds: true })}
                  </span>
                  <span
                    title={evt.actor}
                    className={`px-2 py-0.5 rounded-full text-xs max-w-full truncate ${
                      evt.actor === "claire"
                        ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                        : "bg-neutral-100 text-neutral-700 dark:bg-[#1c1c1c] dark:text-neutral-300"
                    }`}
                  >
                    {formatUserHandle(evt.actor)}
                  </span>
                  <span className="text-neutral-400 dark:text-neutral-500 [overflow-wrap:anywhere]">
                    {evt.action}
                  </span>
                </div>
                {primaryBeat && (
                  <span
                    title={`Movie highlight: ${primaryBeat.headline}`}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono bg-amber-500/15 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300 shrink-0"
                  >
                    <Sparkles className="w-3 h-3" />
                    {formatHighlightBadge(primaryBeat)}
                  </span>
                )}
              </div>

              <p className="text-sm text-neutral-800 dark:text-neutral-200 leading-relaxed [overflow-wrap:anywhere]">
                {evt.summary}
              </p>

              {primaryBeat && (
                <p className="mt-1 text-xs text-amber-900/90 dark:text-amber-200/90 leading-relaxed [overflow-wrap:anywhere]">
                  {primaryBeat.headline}
                  {primaryBeat.metric && (
                    <span className="ml-2 font-mono text-[11px] text-amber-700 dark:text-amber-300">
                      {primaryBeat.metric.label}:{" "}
                      {primaryBeat.metric.before
                        ? `${primaryBeat.metric.before} → ${primaryBeat.metric.after}`
                        : primaryBeat.metric.after}
                      {primaryBeat.metric.delta ? ` (${primaryBeat.metric.delta})` : ""}
                    </span>
                  )}
                </p>
              )}

              {cause && (
                <p className="mt-1 text-xs font-mono text-neutral-400 dark:text-neutral-500 truncate">
                  ↳ {formatUserHandle(cause.actor)} · {cause.action}
                </p>
              )}

              {isOpen && beats && beats.length > 0 && (
                <div className="mt-2.5 space-y-2 min-w-0">
                  {beats.map((beat) => (
                    <div
                      key={beat.id}
                      className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-500/[0.08] border border-amber-200/80 dark:border-amber-500/20 space-y-1 min-w-0"
                    >
                      <div className="flex items-center gap-1.5 text-[11px] font-mono text-amber-800 dark:text-amber-300">
                        <Sparkles className="w-3 h-3 shrink-0" />
                        <span>Movie highlight</span>
                        {beat.dateLabel && <span>· {beat.dateLabel}</span>}
                      </div>
                      <p className="text-xs font-medium text-neutral-900 dark:text-neutral-100 [overflow-wrap:anywhere]">
                        {beat.headline}
                      </p>
                      <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed [overflow-wrap:anywhere]">
                        {beat.tldr}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {isOpen && evt.metadata && (
                <pre className="mt-2 p-3 rounded-xl bg-neutral-50 dark:bg-[#141414] border border-neutral-200 dark:border-neutral-800 text-xs font-mono text-neutral-600 dark:text-neutral-400 max-w-full overflow-x-auto">
                  {JSON.stringify(
                    { id: evt.id, causeEventId: evt.causeEventId, ...evt.metadata },
                    null,
                    2,
                  )}
                </pre>
              )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
