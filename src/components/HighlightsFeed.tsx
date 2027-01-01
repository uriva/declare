import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Archive,
  ArrowLeft,
  ArrowUp,
  ArrowUpRight,
  ExternalLink,
  Loader2,
  MessageSquare,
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
  isMetricToneAlert,
  partitionHighlightsFeed,
  resolveHighlightClickTarget,
  resolveHighlightKindTone,
} from "../lib/highlightsFeed";
import type { WorkspaceTab } from "../lib/urls";

const AUTO_SEEN_DWELL_MS = 800;
const AUTO_SEEN_FLUSH_MS = 400;

export interface HighlightsFeedProps {
  mode: "project" | "unified";
  items: HighlightFeedItem[];
  compact?: boolean;
  loading?: boolean;
  error?: string | null;
  hasMore?: boolean;
  loadingMore?: boolean;
  headerSlot?: ReactNode;
  initialShowArchive?: boolean;
  onRetry?: () => void;
  onLoadMore?: () => void;
  onOpenItem?: (item: HighlightFeedItem) => void;
  onDiscussInChat?: (item: HighlightFeedItem) => void;
  onOpenProject?: (projectId: string, tab?: WorkspaceTab) => void;
  onPrefetchItem?: (item: HighlightFeedItem) => void;
  onNewProject?: () => void;
  onMarkSeen?: (items: Array<{ id: string; projectId: string }>) => void;
  onFlushSeenKeepalive?: (
    items: Array<{ id: string; projectId: string }>,
  ) => void;
}

export const HighlightsFeed = ({
  mode,
  items,
  compact = false,
  loading = false,
  error = null,
  hasMore = false,
  loadingMore = false,
  headerSlot,
  initialShowArchive = false,
  onRetry,
  onLoadMore,
  onOpenItem,
  onDiscussInChat,
  onOpenProject,
  onPrefetchItem,
  onNewProject,
  onMarkSeen,
  onFlushSeenKeepalive,
}: HighlightsFeedProps) => {
  const trackSeen = mode === "unified" || Boolean(onMarkSeen);
  const [now, setNow] = useState(Date.now);
  const [showArchive, setShowArchive] = useState(initialShowArchive);
  // IDs auto-seen during this visit stay calmly in place so nothing disappears
  // mid-read; on the next visit (or after opening the archive) they are gone.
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
  const observerRef = useRef<IntersectionObserver | null>(null);
  const observedNodesRef = useRef<Map<string, HTMLElement>>(new Map());
  const currentlyVisibleIdsRef = useRef<Set<string>>(new Set());
  const wasVisibleRef = useRef<Set<string>>(new Set());
  const dwellTimersRef = useRef<Map<string, number>>(new Map());
  const queuedSeenIdsRef = useRef<Set<string>>(new Set());
  const pendingSeenBatchRef = useRef<Map<string, string>>(new Map());
  const flushTimerRef = useRef<number | null>(null);
  const knownItemIdsRef = useRef<Set<string> | null>(null);
  const scrolledDownRef = useRef(false);
  const showArchiveRef = useRef(showArchive);
  const onMarkSeenRef = useRef(onMarkSeen);
  const onFlushSeenKeepaliveRef = useRef(onFlushSeenKeepalive);

  onMarkSeenRef.current = onMarkSeen;
  onFlushSeenKeepaliveRef.current = onFlushSeenKeepalive;
  scrolledDownRef.current = scrolledDown;
  showArchiveRef.current = showArchive;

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

  // Track newly arriving unseen items while the user is scrolled down in the main feed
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
    if (
      newlyArrivedUnseen > 0 &&
      scrolledDownRef.current &&
      !showArchiveRef.current
    ) {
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
      if (queuedSeenIdsRef.current.has(item.id)) return;
      queuedSeenIdsRef.current.add(item.id);

      const existingTimer = dwellTimersRef.current.get(item.id);
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
        dwellTimersRef.current.delete(item.id);
      }
      currentlyVisibleIdsRef.current.delete(item.id);
      wasVisibleRef.current.delete(item.id);

      const observedNode = observedNodesRef.current.get(item.id);
      if (observedNode) {
        observerRef.current?.unobserve(observedNode);
        observedNodesRef.current.delete(item.id);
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

  const startDwellTimer = useCallback(
    (id: string) => {
      if (
        dwellTimersRef.current.has(id) ||
        queuedSeenIdsRef.current.has(id) ||
        document.visibilityState !== "visible"
      ) {
        return;
      }
      const timer = window.setTimeout(() => {
        dwellTimersRef.current.delete(id);
        if (document.visibilityState !== "visible") return;
        const current = unseenByIdRef.current.get(id);
        if (current) queueAutoSeen(current);
      }, AUTO_SEEN_DWELL_MS);
      dwellTimersRef.current.set(id, timer);
    },
    [queueAutoSeen],
  );

  // Flush pending auto-seen batch when hiding tab or leaving the feed, and
  // resume dwell timers for visible cards if the tab returns to foreground.
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        for (const timer of dwellTimersRef.current.values()) {
          window.clearTimeout(timer);
        }
        dwellTimersRef.current.clear();
        flushPendingSeen(true);
      } else if (
        document.visibilityState === "visible" &&
        trackSeen &&
        !showArchiveRef.current
      ) {
        for (const id of currentlyVisibleIdsRef.current) {
          if (
            !queuedSeenIdsRef.current.has(id) &&
            unseenByIdRef.current.has(id)
          ) {
            wasVisibleRef.current.add(id);
            startDwellTimer(id);
          }
        }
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
  }, [flushPendingSeen, trackSeen, startDwellTimer]);

  // Create a single long-lived IntersectionObserver while viewing the main feed
  // so completing one card's dwell never resets other visible cards' timers.
  useEffect(() => {
    if (
      !trackSeen ||
      showArchive ||
      typeof IntersectionObserver === "undefined"
    ) {
      return;
    }

    const root = scrollRef.current;
    const observer = new IntersectionObserver(
      (entries) => {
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
          if (!item || queuedSeenIdsRef.current.has(id)) {
            observer.unobserve(el);
            observedNodesRef.current.delete(id);
            currentlyVisibleIdsRef.current.delete(id);
            continue;
          }

          const rect = entry.boundingClientRect;
          const isTallCard = rect.height > rootHeight * 0.65;
          const qualifiesVisible =
            entry.isIntersecting &&
            (entry.intersectionRatio >= 0.5 || isTallCard);

          if (qualifiesVisible) {
            currentlyVisibleIdsRef.current.add(id);
            if (document.visibilityState === "visible") {
              wasVisibleRef.current.add(id);
              startDwellTimer(id);
            }
          } else {
            currentlyVisibleIdsRef.current.delete(id);
            const pendingTimer = dwellTimersRef.current.get(id);
            if (pendingTimer !== undefined) {
              window.clearTimeout(pendingTimer);
              dwellTimersRef.current.delete(id);
            }
            // If the user scrolled down past an item they saw, mark it seen immediately
            if (
              document.visibilityState === "visible" &&
              !entry.isIntersecting &&
              wasVisibleRef.current.has(id) &&
              rect.bottom < rootTop + 12
            ) {
              queueAutoSeen(item);
            }
          }
        }
      },
      {
        root,
        threshold: [0, 0.5],
      },
    );

    observerRef.current = observer;

    for (const [id] of unseenByIdRef.current) {
      const node = cardNodesRef.current.get(id);
      if (node && !queuedSeenIdsRef.current.has(id)) {
        observer.observe(node);
        observedNodesRef.current.set(id, node);
      }
    }

    return () => {
      observer.disconnect();
      observerRef.current = null;
      observedNodesRef.current.clear();
      currentlyVisibleIdsRef.current.clear();
      wasVisibleRef.current.clear();
      for (const timer of dwellTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      dwellTimersRef.current.clear();
    };
  }, [trackSeen, showArchive, queueAutoSeen, startDwellTimer]);

  // Incrementally observe newly rendered unseen cards without resetting active timers
  useEffect(() => {
    const observer = observerRef.current;
    if (!observer || !trackSeen || showArchive) return;

    for (const [id, node] of observedNodesRef.current) {
      if (!unseenById.has(id) || queuedSeenIdsRef.current.has(id)) {
        observer.unobserve(node);
        observedNodesRef.current.delete(id);
        currentlyVisibleIdsRef.current.delete(id);
      }
    }

    for (const [id] of unseenById) {
      if (queuedSeenIdsRef.current.has(id)) continue;
      const node = cardNodesRef.current.get(id);
      const prevNode = observedNodesRef.current.get(id);
      if (node && node !== prevNode) {
        if (prevNode) observer.unobserve(prevNode);
        observer.observe(node);
        observedNodesRef.current.set(id, node);
      }
    }
  }, [trackSeen, showArchive, unseenById]);

  const handleOpenArchive = () => {
    flushPendingSeen(false);
    setSessionPinnedIds(new Set());
    setPendingNewCount(0);
    setShowArchive(true);
    scrollRef.current?.scrollTo({ top: 0 });
  };

  const handleCloseArchive = () => {
    setShowArchive(false);
    scrollRef.current?.scrollTo({ top: 0 });
  };

  const markItemSeenNow = (item: HighlightFeedItem) => {
    if (!trackSeen) return;
    const override = localSeenMap.get(item.id);
    const isAlreadySeen =
      override !== undefined ? override : Boolean(item.isSeen);
    if (!isAlreadySeen) {
      queuedSeenIdsRef.current.add(item.id);
      const existingTimer = dwellTimersRef.current.get(item.id);
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
        dwellTimersRef.current.delete(item.id);
      }
      pendingSeenBatchRef.current.delete(item.id);
      setLocalSeenMap((prev) => {
        const next = new Map(prev);
        next.set(item.id, true);
        return next;
      });
      onMarkSeen?.([{ id: item.id, projectId: item.projectId }]);
    }
    flushPendingSeen(false);
  };

  const handleOpenPost = (item: HighlightFeedItem) => {
    markItemSeenNow(item);
    onOpenItem?.(item);
  };

  const handleDiscussPost = (item: HighlightFeedItem) => {
    markItemSeenNow(item);
    onDiscussInChat?.(item);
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
    opts?: { archived?: boolean },
  ) => {
    const archived = Boolean(opts?.archived);
    const target = resolveHighlightClickTarget(item);
    const targetLabel = formatHighlightTargetLabel(target);
    const tone = resolveHighlightKindTone(item.kind);
    const authorHandle = item.author ? formatUserHandle(item.author) : null;
    const showAuthor =
      Boolean(authorHandle) &&
      authorHandle!.toLowerCase() !== "claire" &&
      authorHandle!.toLowerCase() !== item.projectName.toLowerCase();
    const metricAlert = isMetricToneAlert(item.metric);

    const badgeClasses =
      tone === "alert"
        ? "font-medium text-red-600 dark:text-red-400"
        : tone === "positive"
          ? "font-medium text-emerald-700 dark:text-emerald-400"
          : "text-neutral-500 dark:text-neutral-400";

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
        className={`group relative rounded-2xl border transition-colors cursor-pointer ${
          compact ? "px-3.5 py-3 space-y-1.5" : "px-4 sm:px-5 py-3.5 sm:py-4 space-y-2"
        } focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 dark:focus-visible:ring-neutral-600 ${accentBorder} ${
          archived
            ? "border-neutral-200/80 dark:border-neutral-800/80 bg-neutral-50/40 dark:bg-[#0d0d0d] hover:bg-neutral-50 dark:hover:bg-[#121212] hover:border-neutral-300 dark:hover:border-neutral-700"
            : "border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] hover:border-neutral-400 dark:hover:border-neutral-600"
        }`}
      >
        {/* Header: project name, badge, timestamp, deep-link target */}
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0 flex-wrap text-xs">
            {mode === "unified" && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenProject?.(item.projectId, "doc");
                }}
                title={`Open ${item.projectName}`}
                className="px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-800 dark:text-neutral-200 hover:bg-neutral-200 dark:hover:bg-neutral-700 font-medium transition-colors cursor-pointer truncate max-w-[180px]"
              >
                {item.projectName}
              </button>
            )}
            <span className={`truncate ${badgeClasses}`}>{item.badge}</span>
            {showAuthor && (
              <>
                <span className="text-neutral-300 dark:text-neutral-700">
                  ·
                </span>
                <span className="font-mono text-[11px] text-neutral-400 dark:text-neutral-500 truncate max-w-[120px]">
                  @{authorHandle}
                </span>
              </>
            )}
            <span className="text-neutral-300 dark:text-neutral-700">·</span>
            <time
              dateTime={new Date(item.timestamp).toISOString()}
              title={formatFullTimestamp(item.timestamp)}
              className="font-mono text-[11px] text-neutral-400 dark:text-neutral-500 shrink-0"
            >
              {formatTimestamp(item.timestamp, now)}
            </time>
          </div>

          <span className="inline-flex items-center gap-1 text-[11px] font-mono text-neutral-400 dark:text-neutral-500 group-hover:text-neutral-800 dark:group-hover:text-neutral-200 transition-colors shrink-0">
            {target.kind === "chat" && (
              <MessageSquare className="w-3 h-3 opacity-60 group-hover:opacity-100 transition-opacity" />
            )}
            <span>{targetLabel}</span>
            <ArrowUpRight className="w-3 h-3 opacity-60 group-hover:opacity-100 transition-opacity" />
          </span>
        </div>

        {/* Body */}
        <p
          dir="auto"
          className={`${
            compact ? "text-[14px] leading-relaxed" : "text-[15px] leading-[1.55]"
          } text-start [overflow-wrap:anywhere] ${
            archived
              ? "text-neutral-700 dark:text-neutral-200"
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

        {/* Footer: external link and/or discuss-in-chat button for issue-linked highlights */}
        {(item.linkUrl || (target.kind === "issue" && onDiscussInChat)) && (
          <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
            {item.linkUrl ? (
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
            ) : (
              <span />
            )}
            {target.kind === "issue" && onDiscussInChat && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleDiscussPost(item);
                }}
                title="Discuss this highlight in Chat"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer shrink-0"
              >
                <MessageSquare className="w-3 h-3" />
                <span>Chat</span>
              </button>
            )}
          </div>
        )}
      </article>
    );
  };

  const isArchiveView = trackSeen && showArchive;
  const shouldShowLoadMore =
    mode === "unified" &&
    hasMore &&
    Boolean(onLoadMore) &&
    (isArchiveView || partitioned.seen.length === 0);

  return (
    <div
      ref={scrollRef}
      onScroll={handleScroll}
      className="flex-1 overflow-y-auto overflow-x-hidden bg-white dark:bg-[#0a0a0a] relative"
    >
      {pendingNewCount > 0 && !isArchiveView && (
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

      <div
        className={
          compact
            ? "px-4 py-3.5 space-y-3"
            : "max-w-3xl mx-auto px-3.5 sm:px-6 py-4 sm:py-5 space-y-4"
        }
      >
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
        ) : !trackSeen ? (
          <div className="space-y-3">
            {items.map((item) => renderFeedPost(item))}
          </div>
        ) : isArchiveView ? (
          <section
            aria-label="Seen archive"
            data-feed-section="archive"
            className="space-y-3"
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <button
                type="button"
                onClick={handleCloseArchive}
                className="inline-flex items-center gap-1.5 text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>
                  {partitioned.unseenCount > 0
                    ? `Back to feed (${partitioned.unseenCount} new)`
                    : "Back"}
                </span>
              </button>
              <span className="font-mono text-[11px] text-neutral-400 dark:text-neutral-500 tabular-nums">
                Seen archive · {partitioned.seen.length}
              </span>
            </div>

            {partitioned.seen.length === 0 ? (
              <div className="py-16 px-4 text-center text-sm text-neutral-400 dark:text-neutral-500">
                No seen highlights yet.
              </div>
            ) : (
              <div className="space-y-2.5">
                {partitioned.seen.map((item) =>
                  renderFeedPost(item, { archived: true }),
                )}
              </div>
            )}
          </section>
        ) : partitioned.fresh.length === 0 ? (
          <div
            data-feed-section="caught-up"
            className="py-16 px-4 text-center space-y-3"
          >
            <p className="text-sm text-neutral-400 dark:text-neutral-500">
              All caught up.
            </p>
            {partitioned.seen.length > 0 && (
              <button
                type="button"
                onClick={handleOpenArchive}
                className="inline-flex items-center gap-1.5 text-xs text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white transition-colors cursor-pointer"
              >
                <Archive className="w-3.5 h-3.5" />
                <span>Seen archive ({partitioned.seen.length})</span>
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-3" data-feed-section="fresh">
            {partitioned.seen.length > 0 && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleOpenArchive}
                  className="inline-flex items-center gap-1.5 text-xs text-neutral-400 hover:text-black dark:text-neutral-500 dark:hover:text-white transition-colors cursor-pointer"
                >
                  <Archive className="w-3.5 h-3.5" />
                  <span>Seen archive ({partitioned.seen.length})</span>
                </button>
              </div>
            )}
            {partitioned.fresh.map((item) => renderFeedPost(item))}
          </div>
        )}

        {shouldShowLoadMore && (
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
