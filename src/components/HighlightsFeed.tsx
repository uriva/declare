import { useEffect, useState } from "react";
import { ArrowUpRight, Loader2, Trash2 } from "lucide-react";
import type { HighlightFeedItem, HighlightKind } from "../types";
import { formatFullTimestamp, formatTimestamp } from "../lib/format";
import {
  formatHighlightTargetLabel,
  HIGHLIGHT_KIND_LABELS,
  HIGHLIGHT_KINDS,
  isMetricToneAlert,
  resolveHighlightClickTarget,
  stripMarkdownToPlainTweet,
} from "../lib/highlightsFeed";
import type { WorkspaceTab } from "../lib/urls";

export interface HighlightsFeedProps {
  mode: "project" | "unified";
  items: HighlightFeedItem[];
  projectId?: string;
  isKilled?: boolean;
  loading?: boolean;
  error?: string | null;
  hasMore?: boolean;
  loadingMore?: boolean;
  onRetry?: () => void;
  onLoadMore?: () => void;
  onOpenItem?: (item: HighlightFeedItem) => void;
  onOpenProject?: (projectId: string, tab?: WorkspaceTab) => void;
  onPrefetchItem?: (item: HighlightFeedItem) => void;
  onCreateHighlight?: (input: {
    kind: HighlightKind;
    tldr: string;
  }) => Promise<void>;
  onDeleteHighlight?: (projectId: string, highlightId: string) => Promise<void>;
  onNewProject?: () => void;
}

const MAX_TWEET_CHARS = 280;

export const HighlightsFeed = ({
  mode,
  items,
  projectId,
  isKilled = false,
  loading = false,
  error = null,
  hasMore = false,
  loadingMore = false,
  onRetry,
  onLoadMore,
  onOpenItem,
  onOpenProject,
  onPrefetchItem,
  onCreateHighlight,
  onDeleteHighlight,
  onNewProject,
}: HighlightsFeedProps) => {
  const [composerExpanded, setComposerExpanded] = useState(false);
  const [draftKind, setDraftKind] = useState<HighlightKind>("highlight");
  const [draftTldr, setDraftTldr] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    setComposerExpanded(false);
    setDraftKind("highlight");
    setDraftTldr("");
    setComposerError(null);
  }, [projectId]);

  const normalizedDraftLength = stripMarkdownToPlainTweet(draftTldr).length;

  const resetComposer = () => {
    setDraftKind("highlight");
    setDraftTldr("");
    setComposerError(null);
    setComposerExpanded(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateHighlight || submitting) return;
    const clean = stripMarkdownToPlainTweet(draftTldr);
    if (clean.length < 3) {
      setComposerError("Write a short highlight (at least 3 characters).");
      return;
    }
    if (clean.length > MAX_TWEET_CHARS) {
      setComposerError(`Keep highlights under ${MAX_TWEET_CHARS} characters.`);
      return;
    }
    setSubmitting(true);
    setComposerError(null);
    try {
      await onCreateHighlight({
        kind: draftKind,
        tldr: clean,
      });
      resetComposer();
    } catch (err) {
      setComposerError(
        err instanceof Error ? err.message : "Could not post highlight.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (item: HighlightFeedItem) => {
    if (!onDeleteHighlight || !item.highlightId || deletingId) return;
    setDeletingId(item.highlightId);
    try {
      await onDeleteHighlight(item.projectId, item.highlightId);
    } finally {
      setDeletingId(null);
    }
  };

  const showComposer =
    mode === "project" && !isKilled && Boolean(onCreateHighlight);

  return (
    <div className="flex-1 overflow-y-auto overflow-x-hidden bg-white dark:bg-[#0a0a0a]">
      <div className="max-w-3xl mx-auto">
        {showComposer && (
          <div className="px-3.5 sm:px-6 py-3 border-b border-neutral-100 dark:border-neutral-800/70">
            {!composerExpanded ? (
              <button
                type="button"
                onClick={() => setComposerExpanded(true)}
                className="w-full text-left px-3.5 py-2 rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/50 dark:bg-[#111111] text-sm text-neutral-400 dark:text-neutral-500 hover:border-neutral-300 dark:hover:border-neutral-700 hover:text-neutral-600 dark:hover:text-neutral-300 transition-colors cursor-text"
              >
                Post a highlight…
              </button>
            ) : (
              <form
                onSubmit={(e) => void handleSubmit(e)}
                className="space-y-2.5"
              >
                <textarea
                  value={draftTldr}
                  onChange={(e) => setDraftTldr(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      void handleSubmit(e);
                    }
                  }}
                  rows={2}
                  maxLength={MAX_TWEET_CHARS}
                  autoFocus
                  placeholder="Write a crisp tweet-length TL;DR of what happened…"
                  className="w-full px-3.5 py-2 text-sm bg-neutral-50/50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 rounded-xl resize-none focus:outline-none focus:border-neutral-400 dark:focus:border-neutral-600 text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 dark:placeholder:text-neutral-500"
                />

                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1 flex-wrap min-w-0">
                    {HIGHLIGHT_KINDS.map((kind) => (
                      <button
                        key={kind}
                        type="button"
                        onClick={() => setDraftKind(kind)}
                        className={`px-2 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                          draftKind === kind
                            ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                            : "text-neutral-500 hover:text-black hover:bg-neutral-100 dark:text-neutral-400 dark:hover:text-white dark:hover:bg-neutral-800"
                        }`}
                      >
                        {HIGHLIGHT_KIND_LABELS[kind]}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {draftTldr.length > 200 && (
                      <span
                        className={`text-[11px] font-mono tabular-nums ${
                          normalizedDraftLength > MAX_TWEET_CHARS
                            ? "text-red-600 dark:text-red-400"
                            : "text-neutral-400 dark:text-neutral-500"
                        }`}
                      >
                        {normalizedDraftLength}/{MAX_TWEET_CHARS}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={resetComposer}
                      disabled={submitting}
                      className="px-2.5 py-1 text-xs text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={
                        submitting ||
                        normalizedDraftLength < 3 ||
                        normalizedDraftLength > MAX_TWEET_CHARS
                      }
                      className="px-3.5 py-1 rounded-full text-xs font-medium bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 disabled:opacity-40 cursor-pointer"
                    >
                      {submitting ? "Posting…" : "Post"}
                    </button>
                  </div>
                </div>

                {composerError && (
                  <p className="text-xs text-red-600 dark:text-red-400">
                    {composerError}
                  </p>
                )}
              </form>
            )}
          </div>
        )}

        {loading && items.length === 0 ? (
          <div className="py-16 flex items-center justify-center text-neutral-400 dark:text-neutral-500">
            <Loader2 className="w-5 h-5 animate-spin" />
          </div>
        ) : error && items.length === 0 ? (
          <div className="py-16 px-4 text-center space-y-3">
            <p className="text-sm text-neutral-500 dark:text-neutral-400">
              {error}
            </p>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="px-4 py-1.5 text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 cursor-pointer"
              >
                Try again
              </button>
            )}
          </div>
        ) : items.length === 0 ? (
          <div className="py-20 px-4 text-center space-y-3 text-sm text-neutral-400 dark:text-neutral-500">
            <p>No highlights yet.</p>
            {mode === "unified" && onNewProject && (
              <button
                type="button"
                onClick={onNewProject}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 cursor-pointer"
              >
                New project
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-neutral-100 dark:divide-neutral-800/70">
            {items.map((item) => {
              const target = resolveHighlightClickTarget(item);
              const targetLabel = formatHighlightTargetLabel(target);
              const isLowlight = item.kind === "lowlight";

              return (
                <div
                  key={item.id}
                  role="button"
                  tabIndex={0}
                  onMouseEnter={() => onPrefetchItem?.(item)}
                  onClick={() => onOpenItem?.(item)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onOpenItem?.(item);
                    }
                  }}
                  className={`group w-full text-left px-3.5 sm:px-6 py-3.5 transition-colors hover:bg-neutral-50/80 dark:hover:bg-[#121212] focus:outline-none focus-visible:bg-neutral-50 dark:focus-visible:bg-[#121212] cursor-pointer space-y-1 ${
                    isLowlight
                      ? "border-l-2 border-red-400/75 dark:border-red-500/65"
                      : ""
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                      {mode === "unified" && (
                        <>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenProject?.(item.projectId, "highlights");
                            }}
                            className="font-medium text-neutral-900 dark:text-neutral-100 hover:underline cursor-pointer truncate max-w-[160px]"
                          >
                            {item.projectName}
                          </button>
                          <span className="text-neutral-300 dark:text-neutral-700">
                            ·
                          </span>
                        </>
                      )}

                      <span
                        className={
                          isLowlight
                            ? "text-red-600 dark:text-red-400 font-medium"
                            : "text-neutral-500 dark:text-neutral-400"
                        }
                      >
                        {item.badge}
                      </span>

                      {item.metric && (
                        <>
                          <span className="text-neutral-300 dark:text-neutral-700">
                            ·
                          </span>
                          <span className="font-mono text-[11px] text-neutral-600 dark:text-neutral-300">
                            {item.metric.before
                              ? `${item.metric.before} → ${item.metric.after}`
                              : item.metric.after}
                            {item.metric.delta && (
                              <span
                                className={`ml-1 ${
                                  isMetricToneAlert(item.metric)
                                    ? "text-red-600 dark:text-red-400"
                                    : "text-emerald-600 dark:text-emerald-400"
                                }`}
                              >
                                ({item.metric.delta})
                              </span>
                            )}
                          </span>
                        </>
                      )}

                      <span className="text-neutral-300 dark:text-neutral-700">
                        ·
                      </span>
                      <span
                        title={formatFullTimestamp(item.timestamp)}
                        className="text-neutral-400 dark:text-neutral-500 font-mono text-[11px] shrink-0"
                      >
                        {formatTimestamp(item.timestamp, now)}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="inline-flex items-center gap-0.5 text-[11px] font-mono text-neutral-400 dark:text-neutral-500 group-hover:text-neutral-700 dark:group-hover:text-neutral-300 transition-colors">
                        <span>{targetLabel}</span>
                        <ArrowUpRight className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                      </span>
                      {item.canDelete &&
                        item.highlightId &&
                        onDeleteHighlight && (
                          <button
                            type="button"
                            disabled={deletingId === item.highlightId}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDelete(item);
                            }}
                            title="Delete highlight"
                            aria-label="Delete highlight"
                            className="p-1 rounded-full text-neutral-300 hover:text-red-600 dark:text-neutral-600 dark:hover:text-red-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer disabled:opacity-40 opacity-0 group-hover:opacity-100 focus:opacity-100"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                    </div>
                  </div>

                  <p
                    dir="auto"
                    className="text-[15px] leading-relaxed text-neutral-900 dark:text-neutral-100 text-start [overflow-wrap:anywhere]"
                  >
                    {item.tldr}
                  </p>
                </div>
              );
            })}
          </div>
        )}

        {mode === "unified" && hasMore && onLoadMore && (
          <div className="py-5 flex justify-center">
            <button
              type="button"
              disabled={loadingMore}
              onClick={onLoadMore}
              className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors cursor-pointer disabled:opacity-40"
            >
              {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{loadingMore ? "Loading…" : "Load more"}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
