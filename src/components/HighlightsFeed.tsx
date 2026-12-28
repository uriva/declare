import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, Loader2 } from "lucide-react";
import type { HighlightFeedItem } from "../types";
import { formatFullTimestamp, formatTimestamp } from "../lib/format";
import { isSafeMediaSrc } from "../lib/media";
import { MediaBlock } from "./MediaBlock";
import {
  formatHighlightTargetLabel,
  groupBucketItemsByProject,
  groupHighlightsByTimeBucket,
  resolveHighlightClickTarget,
  resolveHighlightKindTone,
} from "../lib/highlightsFeed";
import type { WorkspaceTab } from "../lib/urls";

export interface HighlightsFeedProps {
  mode: "project" | "unified";
  items: HighlightFeedItem[];
  loading?: boolean;
  error?: string | null;
  hasMore?: boolean;
  loadingMore?: boolean;
  onRetry?: () => void;
  onLoadMore?: () => void;
  onOpenItem?: (item: HighlightFeedItem) => void;
  onOpenProject?: (projectId: string, tab?: WorkspaceTab) => void;
  onPrefetchItem?: (item: HighlightFeedItem) => void;
  onNewProject?: () => void;
}

export const HighlightsFeed = ({
  mode,
  items,
  loading = false,
  error = null,
  hasMore = false,
  loadingMore = false,
  onRetry,
  onLoadMore,
  onOpenItem,
  onOpenProject,
  onPrefetchItem,
  onNewProject,
}: HighlightsFeedProps) => {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const buckets = useMemo(
    () => groupHighlightsByTimeBucket(items, now),
    [items, now],
  );

  const renderTweetRow = (
    item: HighlightFeedItem,
    opts: { showProject: boolean; threaded: boolean },
  ) => {
    const target = resolveHighlightClickTarget(item);
    const targetLabel = formatHighlightTargetLabel(target);
    const tone = resolveHighlightKindTone(item.kind);

    const rowAccent =
      tone === "alert"
        ? "border-l-2 border-red-400/75 dark:border-red-500/65"
        : tone === "positive"
          ? "border-l-2 border-emerald-500/65 dark:border-emerald-400/55"
          : "";

    const rowClass = opts.threaded
      ? `group w-full text-left rounded-lg -mx-2 px-2 py-1.5 transition-colors hover:bg-neutral-50/90 dark:hover:bg-[#141414] focus:outline-none focus-visible:bg-neutral-50 dark:focus-visible:bg-[#141414] cursor-pointer space-y-0.5 ${
          rowAccent ? `${rowAccent} pl-2.5` : ""
        }`
      : `group w-full text-left px-3.5 sm:px-6 py-3.5 transition-colors hover:bg-neutral-50/80 dark:hover:bg-[#121212] focus:outline-none focus-visible:bg-neutral-50 dark:focus-visible:bg-[#121212] cursor-pointer space-y-1 ${rowAccent}`;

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
        className={rowClass}
      >
        <div className="flex items-center justify-between gap-2 text-xs min-w-0">
          <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
            {opts.showProject && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenProject?.(item.projectId, "doc");
                  }}
                  className="font-medium text-neutral-900 dark:text-neutral-100 hover:underline cursor-pointer truncate max-w-[160px]"
                >
                  {item.projectName}
                </button>
                <span className="text-neutral-300 dark:text-neutral-700">·</span>
              </>
            )}

            <span
              className={
                tone === "alert"
                  ? "text-red-600 dark:text-red-400 font-medium"
                  : tone === "positive"
                    ? "text-emerald-700 dark:text-emerald-400 font-medium"
                    : "text-neutral-500 dark:text-neutral-400"
              }
            >
              {item.badge}
            </span>

            <span className="text-neutral-300 dark:text-neutral-700">·</span>
            <span
              title={formatFullTimestamp(item.timestamp)}
              className="text-neutral-400 dark:text-neutral-500 font-mono text-[11px] shrink-0"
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
          className="text-[15px] leading-relaxed text-neutral-900 dark:text-neutral-100 text-start [overflow-wrap:anywhere]"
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
  };

  return (
    <div className="flex-1 overflow-y-auto overflow-x-hidden bg-white dark:bg-[#0a0a0a]">
      <div className="max-w-3xl mx-auto">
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
          <div>
            {buckets.map((bucket, bucketIdx) => {
              const clusters =
                mode === "unified"
                  ? groupBucketItemsByProject(bucket.items, bucket.key)
                  : null;

              return (
                <section key={bucket.key}>
                  <h2
                    className={`px-3.5 sm:px-6 ${
                      bucketIdx === 0 ? "pt-3.5" : "pt-5"
                    } pb-2 text-[11px] font-mono uppercase tracking-wider text-neutral-400 dark:text-neutral-500 border-b border-neutral-100 dark:border-neutral-800/70 bg-neutral-50/40 dark:bg-[#0d0d0d]`}
                  >
                    {bucket.label}
                  </h2>

                  <div className="divide-y divide-neutral-100 dark:divide-neutral-800/70">
                    {clusters
                      ? clusters.map((cluster) =>
                          cluster.items.length === 1 ? (
                            renderTweetRow(cluster.items[0], {
                              showProject: true,
                              threaded: false,
                            })
                          ) : (
                            <div
                              key={cluster.key}
                              className="px-3.5 sm:px-6 py-3.5 space-y-2"
                            >
                              <div className="flex items-center gap-1.5 text-xs min-w-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenProject?.(
                                      cluster.projectId,
                                      "doc",
                                    )
                                  }
                                  className="font-medium text-neutral-900 dark:text-neutral-100 hover:underline cursor-pointer truncate max-w-[180px]"
                                >
                                  {cluster.projectName}
                                </button>
                                <span className="text-neutral-300 dark:text-neutral-700">
                                  ·
                                </span>
                                <span className="text-neutral-400 dark:text-neutral-500 font-mono text-[11px]">
                                  {cluster.items.length} updates
                                </span>
                                <span className="text-neutral-300 dark:text-neutral-700">
                                  ·
                                </span>
                                <span
                                  title={formatFullTimestamp(
                                    cluster.latestTimestamp,
                                  )}
                                  className="text-neutral-400 dark:text-neutral-500 font-mono text-[11px] shrink-0"
                                >
                                  {formatTimestamp(cluster.latestTimestamp, now)}
                                </span>
                              </div>

                              <div className="ml-1 pl-3.5 border-l border-neutral-200/90 dark:border-neutral-800 space-y-1">
                                {cluster.items.map((item) =>
                                  renderTweetRow(item, {
                                    showProject: false,
                                    threaded: true,
                                  }),
                                )}
                              </div>
                            </div>
                          ),
                        )
                      : bucket.items.map((item) =>
                          renderTweetRow(item, {
                            showProject: false,
                            threaded: false,
                          }),
                        )}
                  </div>
                </section>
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
