import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, Link2, Sparkles, Users } from "lucide-react";
import type {
  AgentRun,
  BoardMessage,
  LedgerEvent,
  ProjectAgent,
  ProjectHighlight,
  ProjectMovieHighlights,
  ProjectUsageSummary,
} from "../types";
import {
  formatFullTimestamp,
  formatTimestamp,
  formatUserHandle,
} from "../lib/format";
import {
  formatHighlightBadge,
  mapEventsToHighlights,
} from "../lib/logHighlights";
import { resolveBeatTone, type HighlightTone } from "../lib/highlightsFeed";
import { formatRunAgentLabel, isRunActive } from "../lib/runs";
import { buildLogEventUrl } from "../lib/urls";
import { SwarmPanel } from "./SwarmPanel";
import { TokenUsageGraph } from "./TokenUsageGraph";
import { ToolbarSearchInput } from "./ToolbarSearchInput";

export type EventLogSubView = "events" | "swarm";

interface EventLogTabProps {
  projectId?: string;
  projectSlug: string;
  events: LedgerEvent[];
  runs?: AgentRun[];
  agents?: ProjectAgent[];
  boardMessages?: BoardMessage[];
  latestBoardSeq?: number;
  isProjectAdmin?: boolean;
  highlights?: ProjectHighlight[];
  movieHighlights?: ProjectMovieHighlights[];
  usage?: ProjectUsageSummary | null;
  focusEventId?: string | null;
  subView?: EventLogSubView;
  onSubViewChange?: (view: EventLogSubView) => void;
  onControlAgent?: (
    name: string,
    input: { action: "cancel" | "kill" | "switch_model"; model?: string },
  ) => Promise<void>;
  onPostBoardMessage?: (input: {
    text: string;
    channel?: string;
    issueNumber?: number;
  }) => Promise<void>;
  onOpenIssueNumber?: (issueNumber: number) => void;
  onCopyEventLink?: (eventId: string) => void;
}

const copyText = async (text: string): Promise<void> => {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand("copy");
  document.body.removeChild(textarea);
};

const BEAT_TONE_STYLES: Record<
  HighlightTone,
  {
    row: string;
    badge: string;
    headline: string;
    metric: string;
    card: string;
    cardHeader: string;
  }
> = {
  positive: {
    row: "border-l-2 border-l-emerald-500/80 dark:border-l-emerald-400/75 bg-emerald-50/50 hover:bg-emerald-50/85 dark:bg-emerald-500/[0.06] dark:hover:bg-emerald-500/[0.1]",
    badge:
      "bg-emerald-500/15 text-emerald-800 dark:bg-emerald-400/15 dark:text-emerald-300",
    headline: "text-emerald-900/90 dark:text-emerald-200/90",
    metric: "text-emerald-700 dark:text-emerald-300",
    card: "bg-emerald-50/70 dark:bg-emerald-500/[0.08] border border-emerald-200/80 dark:border-emerald-500/20",
    cardHeader: "text-emerald-800 dark:text-emerald-300",
  },
  alert: {
    row: "border-l-2 border-l-red-400/85 dark:border-l-red-500/75 bg-red-50/50 hover:bg-red-50/85 dark:bg-red-500/[0.06] dark:hover:bg-red-500/[0.1]",
    badge: "bg-red-500/12 text-red-700 dark:bg-red-500/15 dark:text-red-300",
    headline: "text-red-900/90 dark:text-red-200/90",
    metric: "text-red-700 dark:text-red-300",
    card: "bg-red-50/70 dark:bg-red-500/[0.08] border border-red-200/80 dark:border-red-500/20",
    cardHeader: "text-red-700 dark:text-red-300",
  },
  neutral: {
    row: "border-l-2 border-l-neutral-400 dark:border-l-neutral-500 bg-neutral-50/70 hover:bg-neutral-100/75 dark:bg-white/[0.03] dark:hover:bg-white/[0.06]",
    badge:
      "bg-neutral-200/75 text-neutral-700 dark:bg-white/10 dark:text-neutral-300",
    headline: "text-neutral-700 dark:text-neutral-300",
    metric: "text-neutral-500 dark:text-neutral-400",
    card: "bg-neutral-50 dark:bg-[#141414] border border-neutral-200 dark:border-neutral-800",
    cardHeader: "text-neutral-600 dark:text-neutral-400",
  },
};

const formatElapsed = (ms: number) => {
  const secs = Math.max(0, Math.floor(ms / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  return `${mins}m ${secs % 60}s`;
};

export const EventLogTab = ({
  projectId = "",
  projectSlug,
  events,
  runs = [],
  agents = [],
  boardMessages = [],
  latestBoardSeq = 0,
  isProjectAdmin = false,
  highlights = [],
  movieHighlights = [],
  usage = null,
  focusEventId = null,
  subView: controlledSubView,
  onSubViewChange,
  onControlAgent,
  onPostBoardMessage,
  onOpenIssueNumber,
  onCopyEventLink,
}: EventLogTabProps) => {
  const [internalSubView, setInternalSubView] =
    useState<EventLogSubView>("events");
  const subView = controlledSubView ?? internalSubView;
  const setSubView = (next: EventLogSubView) => {
    setInternalSubView(next);
    onSubViewChange?.(next);
  };

  const [query, setQuery] = useState("");
  const [onlyHighlights, setOnlyHighlights] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedEventId, setCopiedEventId] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);
  const copyTimerRef = useRef<number | null>(null);
  const lastFocusedEventIdRef = useRef<string | null>(null);
  const running = runs.filter((r) => isRunActive(r, now));
  const liveAgentsCount = useMemo(
    () => agents.filter((a) => a.state !== "killed").length,
    [agents],
  );
  const workingAgentsCount = useMemo(
    () => agents.filter((a) => a.state === "working").length,
    [agents],
  );
  const swarmBadgeCount =
    liveAgentsCount > 0 ? liveAgentsCount : boardMessages.length;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyEventLink = async (eventId: string) => {
    const url = buildLogEventUrl(window.location.origin, projectSlug, eventId);
    try {
      await copyText(url);
      setCopiedEventId(eventId);
      onCopyEventLink?.(eventId);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedEventId(null);
      }, 1800);
    } catch {
      // Ignore clipboard failures (e.g. blocked permissions).
    }
  };

  useEffect(() => {
    if (running.length === 0) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running.length]);

  const highlightsByEventId = useMemo(
    () => mapEventsToHighlights(events, { movieHighlights, highlights }),
    [events, movieHighlights, highlights],
  );
  const highlightedCount = highlightsByEventId.size;

  useEffect(() => {
    if (highlightedCount === 0 && onlyHighlights) {
      setOnlyHighlights(false);
    }
  }, [highlightedCount, onlyHighlights]);

  useEffect(() => {
    if (!focusEventId) {
      lastFocusedEventIdRef.current = null;
      return;
    }
    if (lastFocusedEventIdRef.current === focusEventId) return;
    if (!events.some((e) => e.id === focusEventId)) return;
    lastFocusedEventIdRef.current = focusEventId;
    setSubView("events");
    setQuery("");
    setOnlyHighlights(false);
    setExpandedId(focusEventId);
    const frame = window.requestAnimationFrame(() => {
      const target = Array.from(
        document.querySelectorAll<HTMLElement>("[data-event-id]"),
      ).find((el) => el.dataset.eventId === focusEventId);
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focusEventId, events]);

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
        <div className="max-w-3xl mx-auto px-3.5 sm:px-6 min-h-[52px] py-2.5 flex items-center justify-between gap-2 sm:gap-4 flex-wrap">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1 flex-wrap">
            {/* Events | Swarm segmented toggle */}
            <div
              role="tablist"
              aria-label="Log view"
              className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-neutral-100 dark:bg-[#161616] shrink-0"
            >
              <button
                type="button"
                role="tab"
                aria-selected={subView === "events"}
                onClick={() => setSubView("events")}
                className={`px-2.5 py-1 text-xs font-medium rounded-full transition-colors cursor-pointer ${
                  subView === "events"
                    ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                    : "text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white"
                }`}
              >
                Events
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={subView === "swarm"}
                onClick={() => setSubView("swarm")}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-full transition-colors cursor-pointer ${
                  subView === "swarm"
                    ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                    : "text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white"
                }`}
              >
                {workingAgentsCount > 0 ? (
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0"
                  />
                ) : (
                  <Users className="w-3 h-3 shrink-0" />
                )}
                <span>Swarm</span>
                {swarmBadgeCount > 0 && (
                  <span className="font-mono text-[11px] opacity-75 tabular-nums">
                    {swarmBadgeCount}
                  </span>
                )}
              </button>
            </div>

            {subView === "events" && (
              <>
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
              </>
            )}
          </div>
          <span className="text-xs font-mono text-neutral-400 dark:text-neutral-500 shrink-0">
            {subView === "swarm"
              ? `${liveAgentsCount} ${liveAgentsCount === 1 ? "worker" : "workers"} · ${boardMessages.length} ${boardMessages.length === 1 ? "post" : "posts"}`
              : normalizedQuery || onlyHighlights
                ? `${filtered.length} / ${events.length} events`
                : `${events.length} events`}
          </span>
        </div>
      </div>

      {subView === "swarm" ? (
        <div className="flex-1 overflow-y-auto overflow-x-hidden min-w-0">
          <SwarmPanel
            projectId={projectId}
            agents={agents}
            boardMessages={boardMessages}
            latestBoardSeq={latestBoardSeq}
            isProjectAdmin={isProjectAdmin}
            onControlAgent={onControlAgent}
            onPostBoardMessage={onPostBoardMessage}
            onOpenIssueNumber={onOpenIssueNumber}
          />
        </div>
      ) : (
      <div className="flex-1 overflow-y-auto overflow-x-hidden min-w-0">
        {usage && usage.allTime.totalTokens > 0 && (
          <div className="border-b border-neutral-100 dark:border-neutral-800/80">
            <div className="max-w-3xl mx-auto px-3.5 sm:px-6 py-4">
              <TokenUsageGraph usage={usage} />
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
            const primaryTone = primaryBeat
              ? resolveBeatTone(primaryBeat)
              : null;
            const primaryStyle = primaryTone
              ? BEAT_TONE_STYLES[primaryTone]
              : null;

            return (
              <div
                key={evt.id}
                role="button"
                tabIndex={0}
                aria-expanded={isOpen}
                data-event-id={evt.id}
                onClick={() => setExpandedId(isOpen ? null : evt.id)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setExpandedId(isOpen ? null : evt.id);
                  }
                }}
                className={`block w-full min-w-0 max-w-full text-left py-3.5 transition-colors cursor-pointer ${
                  primaryStyle
                    ? `pl-3 sm:pl-[22px] pr-3.5 sm:pr-6 ${primaryStyle.row}`
                    : "px-3.5 sm:px-6 hover:bg-neutral-50 dark:hover:bg-[#141414]"
                } ${
                  focusEventId === evt.id && isOpen
                    ? "ring-1 ring-inset ring-neutral-400/70 dark:ring-neutral-500/70"
                    : ""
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
                <div className="flex items-center gap-1.5 shrink-0">
                  {primaryBeat && primaryStyle && (
                    <span
                      title={`${primaryTone === "alert" ? "Lowlight" : "Highlight"}: ${primaryBeat.headline}`}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono shrink-0 ${primaryStyle.badge}`}
                    >
                      {primaryTone === "alert" ? (
                        <AlertTriangle className="w-3 h-3" />
                      ) : (
                        <Sparkles className="w-3 h-3" />
                      )}
                      {formatHighlightBadge(primaryBeat)}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleCopyEventLink(evt.id);
                    }}
                    title="Copy link to log event"
                    aria-label="Copy link to log event"
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 -mr-1 rounded-md text-neutral-400 hover:text-black hover:bg-neutral-200/70 dark:text-neutral-500 dark:hover:text-white dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                  >
                    {copiedEventId === evt.id ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-neutral-900 dark:text-white" />
                        <span className="text-[11px] font-sans text-neutral-900 dark:text-white">
                          Copied
                        </span>
                      </>
                    ) : (
                      <Link2 className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>

              <p className="text-sm text-neutral-800 dark:text-neutral-200 leading-relaxed [overflow-wrap:anywhere]">
                {evt.summary}
              </p>

              {primaryBeat && primaryStyle && (
                <p
                  className={`mt-1 text-xs leading-relaxed [overflow-wrap:anywhere] ${primaryStyle.headline}`}
                >
                  {primaryBeat.headline}
                  {primaryBeat.metric && (
                    <span
                      className={`ml-2 font-mono text-[11px] ${primaryStyle.metric}`}
                    >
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
                  {beats.map((beat) => {
                    const beatTone = resolveBeatTone(beat);
                    const beatStyle = BEAT_TONE_STYLES[beatTone];
                    return (
                      <div
                        key={beat.id}
                        className={`p-3 rounded-xl space-y-1 min-w-0 ${beatStyle.card}`}
                      >
                        <div
                          className={`flex items-center gap-1.5 text-[11px] font-mono ${beatStyle.cardHeader}`}
                        >
                          {beatTone === "alert" ? (
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                          ) : (
                            <Sparkles className="w-3 h-3 shrink-0" />
                          )}
                          <span>{formatHighlightBadge(beat)}</span>
                          {beat.dateLabel && <span>· {beat.dateLabel}</span>}
                        </div>
                        <p className="text-xs font-medium text-neutral-900 dark:text-neutral-100 [overflow-wrap:anywhere]">
                          {beat.headline}
                        </p>
                        <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed [overflow-wrap:anywhere]">
                          {beat.tldr}
                        </p>
                      </div>
                    );
                  })}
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
              </div>
            );
          })}
        </div>
      </div>
      )}
    </div>
  );
};
