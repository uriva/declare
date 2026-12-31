import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Check,
  CheckCheck,
  Circle,
  ExternalLink,
  Loader2,
} from "lucide-react";
import type { HighlightFeedItem } from "../types";
import {
  formatFullTimestamp,
  formatTimestamp,
  formatUserHandle,
} from "../lib/format";
import { isSafeMediaSrc } from "../lib/media";
import { MediaBlock } from "./MediaBlock";
import {
  formatHighlightTargetLabel,
  getProjectAvatarTone,
  getProjectMonogram,
  isMetricToneAlert,
  partitionHighlightsFeed,
  resolveHighlightClickTarget,
  resolveHighlightKindTone,
} from "../lib/highlightsFeed";
import type { WorkspaceTab } from "../lib/urls";

const AUTO_SEEN_DWELL_MS = 1_100;
const AUTO_SEEN_FLUSH_MS = 500;

export interface HighlightsFeedProps {
  mode: "project" | "unified";
  items: HighlightFeedItem[];
  loading?: boolean;
  error?: string | null;
  hasMore?: boolean;
  loadingMore?: boolean;
  headerSlot?: ReactNode;
  onRetry?: () => void;
  onLoadMore?: () => void;
  onOpenItem?: (item: HighlightFeedItem) => void;
  onOpenProject?: (projectId: string, tab?: WorkspaceTab) => void;
  onPrefetchItem?: (item: HighlightFeedItem) => void;
  onNewProject?: () => void;
  onMarkSeen?: (items: Array<{ id: string; projectId: string }>) => void;
  onFlushSeenKeepalive?: (
    items: Array<{ id: string; projectId: string }>,
  ) => void;
  onMarkUnseen?: (ids: string[]) => void;
}

export const HighlightsFeed = ({
  mode,
  items,
  loading = false,
  error = null,
  hasMore = false,
  loadingMore = false,
  headerSlot,
  onRetry,
  onLoadMore,
  onOpenItem,
  onOpenProject,
  onPrefetchItem,
  onNewProject,
  onMarkSeen,
  onFlushSeenKeepalive,
  onMarkUnseen,
}: HighlightsFeedProps) => {
  const [now, setNow] = useState(Date.now);
  // IDs that were auto-marked seen during this reading session and stay pinned
  // in the top stream until the user moves them below or revisits the feed.
  const [sessionPinnedIds, setSessionPinnedIds] = useState<Set<string>>(
    () => new Set(),
  );
  // Optimistic seen state inside the feed before App / server sync completes.
  const [localSeenMap, setLocalSeenMap] = useState<Map<string, boolean>>(
    () => new Map(),
  );
  const [scrolledDown, setScrolledDown] = useState(false);
  const [pendingNewCount, setPendingNewCount] = useState(0);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const cardNodesRef = useRef<Map<string, HTMLElement>>(new Map());
  const dwellTimersRef = useRef<Map<string, number>>(new Map());
  const wasVisibleRef = useRef<Set<string>>(new Set());
  const pendingSeenBatchRef = useRef<Map<string, string>>(new Map());
  const flushTimerRef = useRef<number | null>(null);
  const knownItemIdsRef = useRef<Set<string> | null>(null);
  const scrolledDownRef = useRef(false);
  const onMarkSeenRef = useRef(onMarkSeen);
  const onFlushSeenKeepaliveRef = useRef(onFlushSeenKeepalive);

  onMarkSeenRef.current = onMarkSeen;
  onFlushSeenKeepaliveRef.current = onFlushSeenKeepalive;
  scrolledDownRef.current = scrolledDown;

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  // Reconcile local optimistic overrides once server items match them
  useEffect(() => {
    if (localSeenMap.size === 0) return;
    let changed = false;
    const next = new Map(localSeenMap);
    for (const item of items) {
      const override = next.get(item.id);
      if (override !== undefined && Boolean(item.isSeen) === override) {
        next.delete(item.id);
        changed = true;
      }
    }
    if (changed) setLocalSeenMap(next);
  }, [items, localSeenMap]);

  // Track newly arriving unseen items while the user is scrolled down
  useEffect(() => {
    if (knownItemIdsRef.current === null) {
      if (items.length > 0) {
        knownItemIdsRef.current = new Set(items.map((i) => i.id));
      }
      return;
    }
    let newlyArrivedUnseen = 0;
    for (const item of items) {
      if (!knownItemIdsRef.current.has(item.id)) {
        knownItemIdsRef.current.add(item.id);
        if (!item.isSeen) newlyArrivedUnseen += 1;
      }
    }
    if (newlyArrivedUnseen > 0 && scrolledDownRef.current) {
      setPendingNewCount((c) => c + newlyArrivedUnseen);
    }
  }, [items]);

  const flushPendingSeen = useCallback((useKeepalive = false) => {
    if (flushTimerRef.current !== null) {
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    if (pendingSeenBatchRef.current.size === 0) return;
    const payload = Array.from(pendingSeenBatchRef.current.entries()).map(
      ([id, projectId]) => ({ id, projectId }),
    );
    pendingSeenBatchRef.current.clear();
    if (useKeepalive && onFlushSeenKeepaliveRef.current) {
      onFlushSeenKeepaliveRef.current(payload);
    } else {
      onMarkSeenRef.current?.(payload);
    }
  }, []);

  const queueAutoSeen = useCallback(
    (item: Pick<HighlightFeedItem, "id" | "projectId">) => {
      const existingTimer = dwellTimersRef.current.get(item.id);
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
        dwellTimersRef.current.delete(item.id);
      }
      setLocalSeenMap((prev) => {
        if (prev.get(item.id) === true) return prev;
        const next = new Map(prev);
        next.set(item.id, true);
        return next;
      });
      setSessionPinnedIds((prev) => {
        if (prev.has(item.id)) return prev;
        const next = new Set(prev);
        next.add(item.id);
        return next;
      });
      pendingSeenBatchRef.current.set(item.id, item.projectId);
      if (flushTimerRef.current === null) {
        flushTimerRef.current = window.setTimeout(() => {
          flushPendingSeen(false);
        }, AUTO_SEEN_FLUSH_MS);
      }
    },
    [flushPendingSeen],
  );

  // Flush pending auto-seen batch when hiding tab or leaving the feed
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        flushPendingSeen(true);
      }
    };
    const onPageHide = () => {
      flushPendingSeen(true);
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", onPageHide);
      for (const timer of dwellTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      dwellTimersRef.current.clear();
      flushPendingSeen(true);
    };
  }, [flushPendingSeen]);

  const partitioned = useMemo(
    () =>
      partitionHighlightsFeed(items, {
        sessionPinnedIds,
        seenOverrides: localSeenMap,
      }),
    [items, sessionPinnedIds, localSeenMap],
  );

  const unseenItems = useMemo(() => {
    return partitioned.fresh.filter((item) => {
      const override = localSeenMap.get(item.id);
      return !(override !== undefined ? override : Boolean(item.isSeen));
    });
  }, [partitioned.fresh, localSeenMap]);

  const unseenById = useMemo(() => {
    const map = new Map<string, HighlightFeedItem>();
    for (const item of unseenItems) map.set(item.id, item);
    return map;
  }, [unseenItems]);

  const unseenByIdRef = useRef(unseenById);
  unseenByIdRef.current = unseenById;

  // Observe unseen cards in the scroll container to track seen state naturally
  useEffect(() => {
    if (
      mode !== "unified" ||
      typeof IntersectionObserver === "undefined" ||
      unseenItems.length === 0
    ) {
      return;
    }
    const root = scrollRef.current;
    const observer = new IntersectionObserver(
      (entries) => {
        if (document.visibilityState !== "visible") return;
        const rootTop = root ? root.getBoundingClientRect().top : 0;
        const rootHeight = root
          ? root.clientHeight
          : typeof window !== "undefined"
            ? window.innerHeight
            : 800;

        for (const entry of entries) {
          const el = entry.target as HTMLElement;
          const id = el.dataset.highlightId;
          if (!id) continue;
          const item = unseenByIdRef.current.get(id);
          if (!item) continue;

          const rect = entry.boundingClientRect;
          const isTallCard = rect.height > rootHeight * 0.7;
          const qualifiesVisible =
            entry.isIntersecting &&
            (entry.intersectionRatio >= 0.55 || isTallCard);

          if (qualifiesVisible) {
            wasVisibleRef.current.add(id);
            if (!dwellTimersRef.current.has(id)) {
              const timer = window.setTimeout(() => {
                dwellTimersRef.current.delete(id);
                if (document.visibilityState !== "visible") return;
                const current = unseenByIdRef.current.get(id);
                if (current) queueAutoSeen(current);
              }, AUTO_SEEN_DWELL_MS);
              dwellTimersRef.current.set(id, timer);
            }
          } else {
            const pendingTimer = dwellTimersRef.current.get(id);
            if (pendingTimer !== undefined) {
              window.clearTimeout(pendingTimer);
              dwellTimersRef.current.delete(id);
            }
            // If the user scrolled down past an item they saw, mark it seen immediately
            if (
              !entry.isIntersecting &&
              wasVisibleRef.current.has(id) &&
              rect.bottom < rootTop + 12
            ) {
              wasVisibleRef.current.delete(id);
              queueAutoSeen(item);
            }
          }
        }
      },
      {
        root,
        threshold: [0, 0.55],
      },
    );

    for (const item of unseenItems) {
      const node = cardNodesRef.current.get(item.id);
      if (node) observer.observe(node);
    }

    return () => {
      observer.disconnect();
      for (const timer of dwellTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      dwellTimersRef.current.clear();
    };
  }, [mode, unseenItems, queueAutoSeen]);

  const handleDismissToSeen = (item: HighlightFeedItem) => {
    const existingTimer = dwellTimersRef.current.get(item.id);
    if (existingTimer !== undefined) {
      window.clearTimeout(existingTimer);
      dwellTimersRef.current.delete(item.id);
    }
    wasVisibleRef.current.delete(item.id);
    pendingSeenBatchRef.current.delete(item.id);
    setLocalSeenMap((prev) => {
      const next = new Map(prev);
      next.set(item.id, true);
      return next;
    });
    setSessionPinnedIds((prev) => {
      if (!prev.has(item.id)) return prev;
      const next = new Set(prev);
      next.delete(item.id);
      return next;
    });
    onMarkSeen?.([{ id: item.id, projectId: item.projectId }]);
  };

  const handleMarkUnseen = (item: HighlightFeedItem) => {
    pendingSeenBatchRef.current.delete(item.id);
    wasVisibleRef.current.delete(item.id);
    setLocalSeenMap((prev) => {
      const next = new Map(prev);
      next.set(item.id, false);
      return next;
    });
    setSessionPinnedIds((prev) => {
      if (!prev.has(item.id)) return prev;
      const next = new Set(prev);
      next.delete(item.id);
      return next;
    });
    onMarkUnseen?.([item.id]);
  };

  const handleMoveSessionSeenBelow = () => {
    flushPendingSeen(false);
    setSessionPinnedIds(new Set());
  };

  const handleMarkAllSeen = () => {
    const targets = unseenItems.map((item) => ({
      id: item.id,
      projectId: item.projectId,
    }));
    for (const timer of dwellTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    dwellTimersRef.current.clear();
    wasVisibleRef.current.clear();
    pendingSeenBatchRef.current.clear();
    setLocalSeenMap((prev) => {
      const next = new Map(prev);
      for (const t of targets) next.set(t.id, true);
      return next;
    });
    setSessionPinnedIds(new Set());
    if (targets.length > 0) {
      onMarkSeen?.(targets);
    }
  };

  const handleOpenPost = (item: HighlightFeedItem) => {
    const override = localSeenMap.get(item.id);
    const isAlreadySeen =
      override !== undefined ? override : Boolean(item.isSeen);
    if (!isAlreadySeen) {
      handleDismissToSeen(item);
    } else if (sessionPinnedIds.has(item.id)) {
      setSessionPinnedIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
    }
    onOpenItem?.(item);
  };

  const handleScroll = () => {
    const top = scrollRef.current?.scrollTop ?? 0;
    const isDown = top > 180;
    if (isDown !== scrolledDown) {
      setScrolledDown(isDown);
      if (!isDown) setPendingNewCount(0);
    }
  };

  const scrollToTop = () => {
    setPendingNewCount(0);
    scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  };

  const renderFeedPost = (
    item: HighlightFeedItem,
    section: "fresh" | "seen",
  ) => {
    const target = resolveHighlightClickTarget(item);
    const targetLabel = formatHighlightTargetLabel(target);
    const tone = resolveHighlightKindTone(item.kind);
    const override = localSeenMap.get(item.id);
    const isSeen = override !== undefined ? override : Boolean(item.isSeen);
    const isSessionSeen = section === "fresh" && isSeen;
    const isMovedSeen = section === "seen";
    const authorHandle = item.author ? formatUserHandle(item.author) : null;
    const showAuthor =
      Boolean(authorHandle) &&
      authorHandle!.toLowerCase() !== item.projectName.toLowerCase();
    const metricAlert = isMetricToneAlert(item.metric);

    const badgeClasses =
      tone === "alert"
        ? "bg-red-500/10 text-red-700 dark:bg-red-500/15 dark:text-red-300"
        : tone === "positive"
          ? "bg-emerald-500/10 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
          : "bg-neutral-100 text-neutral-600 dark:bg-neutral-800/90 dark:text-neutral-300";

    const accentBorder =
      tone === "alert"
        ? "border-l-[3px] border-l-red-500/80 dark:border-l-red-400/75"
        : tone === "positive"
          ? "border-l-[3px] border-l-emerald-500/80 dark:border-l-emerald-400/75"
          : "";

    const setCardRef = (node: HTMLElement | null) => {
      if (node) {
        cardNodesRef.current.set(item.id, node);
      } else {
        cardNodesRef.current.delete(item.id);
      }
    };

    return (
      <article
        key={item.id}
        ref={setCardRef}
        data-highlight-id={item.id}
        data-feed-state={
          isMovedSeen ? "seen" : isSessionSeen ? "session-seen" : "unseen"
        }
        role="button"
        tabIndex={0}
        onMouseEnter={() => onPrefetchItem?.(item)}
        onClick={() => handleOpenPost(item)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            handleOpenPost(item);
          }
        }}
        className={`group relative rounded-2xl border transition-[colors,opacity,border-color] cursor-pointer px-4 sm:px-5 py-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 dark:focus-visible:ring-neutral-600 ${accentBorder} ${
          isMovedSeen
            ? "border-neutral-200/75 dark:border-neutral-800/70 bg-neutral-50/45 dark:bg-[#0d0d0d] hover:bg-neutral-50 dark:hover:bg-[#121212] hover:border-neutral-300 dark:hover:border-neutral-700"
            : "border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] hover:border-neutral-400 dark:hover:border-neutral-600"
        }`}
      >
        <div className="flex items-start gap-3">
          {mode === "unified" && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenProject?.(item.projectId, "doc");
              }}
              title={`Open ${item.projectName}`}
              aria-label={`Open ${item.projectName}`}
              className={`w-9 h-9 rounded-full shrink-0 inline-flex items-center justify-center text-xs font-semibold tracking-tight transition-opacity hover:opacity-85 cursor-pointer mt-0.5 ${
                isMovedSeen
                  ? "bg-neutral-200/80 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300"
                  : getProjectAvatarTone(item.projectId)
              }`}
            >
              {getProjectMonogram(item.projectName)}
            </button>
          )}

          <div className="min-w-0 flex-1 space-y-2">
            {/* Post header */}
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-1.5 flex-wrap min-w-0 text-xs">
                {!isSeen && (
                  <span
                    aria-label="Unseen"
                    title="Unseen"
                    className="w-2 h-2 rounded-full bg-blue-500 shrink-0"
                  />
                )}
                {mode === "unified" && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenProject?.(item.projectId, "doc");
                    }}
                    className={`font-semibold text-[13.5px] hover:underline underline-offset-2 cursor-pointer truncate max-w-[180px] ${
                      isMovedSeen
                        ? "text-neutral-700 dark:text-neutral-300"
                        : "text-neutral-950 dark:text-white"
                    }`}
                  >
                    {item.projectName}
                  </button>
                )}
                {showAuthor && (
                  <span className="font-mono text-[11px] text-neutral-400 dark:text-neutral-500 truncate max-w-[140px]">
                    @{authorHandle}
                  </span>
                )}
                <span className="text-neutral-300 dark:text-neutral-700">
                  ·
                </span>
                <time
                  dateTime={new Date(item.timestamp).toISOString()}
                  title={formatFullTimestamp(item.timestamp)}
                  className="font-mono text-[11px] text-neutral-400 dark:text-neutral-500 shrink-0"
                >
                  {formatTimestamp(item.timestamp, now)}
                </time>
              </div>

              <span
                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium shrink-0 ${badgeClasses}`}
              >
                {item.badge}
              </span>
            </div>

            {/* Post body */}
            <p
              dir="auto"
              className={`text-[15px] leading-[1.55] text-start [overflow-wrap:anywhere] ${
                isMovedSeen
                  ? "text-neutral-600 dark:text-neutral-300"
                  : "text-neutral-900 dark:text-neutral-100"
              }`}
            >
              {item.tldr}
            </p>

            {/* Metric attachment card */}
            {item.metric && (
              <div className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/80 dark:bg-[#0b0b0b] px-3 py-2 flex items-center justify-between gap-3 flex-wrap text-xs">
                <span className="font-medium text-neutral-600 dark:text-neutral-300 truncate">
                  {item.metric.label}
                </span>
                <div className="flex items-center gap-2 font-mono tabular-nums shrink-0">
                  {item.metric.before && (
                    <span className="text-neutral-400 dark:text-neutral-500">
                      {item.metric.before} →
                    </span>
                  )}
                  <span className="font-semibold text-neutral-900 dark:text-white">
                    {item.metric.after}
                  </span>
                  {item.metric.delta && (
                    <span
                      className={`px-1.5 py-0.5 rounded text-[11px] font-medium ${
                        metricAlert
                          ? "bg-red-500/12 text-red-700 dark:bg-red-500/20 dark:text-red-300"
                          : "bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"
                      }`}
                    >
                      {item.metric.delta}
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* Media attachment */}
            {item.mediaUrl && isSafeMediaSrc(item.mediaUrl) && (
              <div className="pt-0.5">
                <MediaBlock
                  src={item.mediaUrl}
                  alt={item.mediaAlt ?? ""}
                  mimeType={item.mediaMime}
                  variant="highlight"
                />
              </div>
            )}

            {/* External link attachment */}
            {item.linkUrl && (
              <div>
                <a
                  href={item.linkUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:border-neutral-400 hover:text-black dark:hover:border-neutral-600 dark:hover:text-white transition-colors max-w-full"
                >
                  <ExternalLink className="w-3 h-3 shrink-0" />
                  <span className="truncate">
                    {item.linkLabel || item.linkUrl}
                  </span>
                </a>
              </div>
            )}

            {/* Post footer actions */}
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="inline-flex items-center gap-1 text-xs font-mono text-neutral-400 dark:text-neutral-500 group-hover:text-neutral-800 dark:group-hover:text-neutral-200 transition-colors">
                <span>{targetLabel}</span>
                <ArrowUpRight className="w-3.5 h-3.5 opacity-60 group-hover:opacity-100 transition-opacity" />
              </span>

              {mode === "unified" && (onMarkSeen || onMarkUnseen) && (
                <div className="flex items-center gap-2">
                  {isSessionSeen && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono text-neutral-400 dark:text-neutral-500">
                      <Check className="w-3 h-3 text-emerald-500" />
                      <span>Seen</span>
                    </span>
                  )}

                  {isMovedSeen ? (
                    onMarkUnseen && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleMarkUnseen(item);
                        }}
                        title="Move back to unseen feed"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] text-neutral-400 hover:text-neutral-900 hover:bg-neutral-200/70 dark:text-neutral-500 dark:hover:text-white dark:hover:bg-neutral-800 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-all cursor-pointer"
                      >
                        <Circle className="w-2.5 h-2.5" />
                        <span>Mark unseen</span>
                      </button>
                    )
                  ) : (
                    onMarkSeen && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDismissToSeen(item);
                        }}
                        title={
                          isSessionSeen
                            ? "Move down to seen"
                            : "Mark seen and move below"
                        }
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] text-neutral-400 hover:text-neutral-900 hover:bg-neutral-100 dark:text-neutral-500 dark:hover:text-white dark:hover:bg-neutral-800 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-all cursor-pointer"
                      >
                        {isSessionSeen ? (
                          <>
                            <ArrowDown className="w-3 h-3" />
                            <span>Move to seen</span>
                          </>
                        ) : (
                          <>
                            <Check className="w-3 h-3" />
                            <span>Mark seen</span>
                          </>
                        )}
                      </button>
                    )
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </article>
    );
  };

  return (
    <div
      ref={scrollRef}
      onScroll={handleScroll}
      className="flex-1 overflow-y-auto overflow-x-hidden bg-white dark:bg-[#0a0a0a] relative"
    >
      {pendingNewCount > 0 && (
        <div className="sticky top-3 z-20 flex justify-center pointer-events-none px-4">
          <button
            type="button"
            onClick={scrollToTop}
            className="pointer-events-auto inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium bg-black text-white dark:bg-white dark:text-[#0a0a0a] shadow-md hover:opacity-90 active:scale-95 transition-[opacity,transform] cursor-pointer"
          >
            <ArrowUp className="w-3.5 h-3.5" />
            <span>
              {pendingNewCount} new{" "}
              {pendingNewCount === 1 ? "update" : "updates"}
            </span>
          </button>
        </div>
      )}

      <div className="max-w-3xl mx-auto px-3.5 sm:px-6 py-4 sm:py-5 space-y-4">
        {headerSlot}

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
          <div className="space-y-4">
            {/* Feed status bar */}
            {mode === "unified" &&
              (partitioned.unseenCount > 0 ||
                partitioned.sessionSeenCount > 0) && (
                <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
                  <div className="flex items-center gap-2 font-mono text-neutral-500 dark:text-neutral-400">
                    {partitioned.unseenCount > 0 ? (
                      <>
                        <span className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0" />
                        <span>
                          {partitioned.unseenCount} new
                          {partitioned.sessionSeenCount > 0
                            ? ` · ${partitioned.sessionSeenCount} read`
                            : ""}
                        </span>
                      </>
                    ) : (
                      <>
                        <CheckCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        <span>
                          Caught up · {partitioned.sessionSeenCount} read
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {partitioned.sessionSeenCount > 0 && (
                      <button
                        type="button"
                        onClick={handleMoveSessionSeenBelow}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-200 hover:border-neutral-400 hover:text-black dark:hover:border-neutral-600 dark:hover:text-white transition-colors cursor-pointer"
                      >
                        <ArrowDown className="w-3 h-3" />
                        <span>Move seen below</span>
                      </button>
                    )}
                    {partitioned.unseenCount > 0 && onMarkSeen && (
                      <button
                        type="button"
                        onClick={handleMarkAllSeen}
                        className="text-xs text-neutral-400 hover:text-black dark:text-neutral-400 dark:hover:text-white transition-colors cursor-pointer"
                      >
                        Mark all seen
                      </button>
                    )}
                  </div>
                </div>
              )}

            {/* Fresh / Unseen stream */}
            {partitioned.fresh.length > 0 && (
              <div className="space-y-3" data-feed-section="fresh">
                {partitioned.fresh.map((item) => renderFeedPost(item, "fresh"))}
              </div>
            )}

            {/* Caught up divider & Seen stream */}
            {partitioned.seen.length > 0 && (
              <section
                aria-label="Seen highlights"
                data-feed-section="seen"
                className="space-y-3"
              >
                <div className="flex items-center gap-3 py-1">
                  <div className="h-px flex-1 bg-neutral-100 dark:bg-neutral-800/80" />
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-neutral-400 dark:text-neutral-500 shrink-0">
                    <CheckCheck className="w-3.5 h-3.5 text-emerald-500/80" />
                    <span>
                      {partitioned.fresh.length === 0
                        ? "You’re all caught up · Seen"
                        : "Caught up · Seen"}
                    </span>
                    <span className="tabular-nums opacity-80">
                      ({partitioned.seen.length})
                    </span>
                  </span>
                  <div className="h-px flex-1 bg-neutral-100 dark:bg-neutral-800/80" />
                </div>

                <div className="space-y-2.5">
                  {partitioned.seen.map((item) => renderFeedPost(item, "seen"))}
                </div>
              </section>
            )}
          </div>
        )}

        {mode === "unified" && hasMore && onLoadMore && (
          <div className="py-4 flex justify-center">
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
