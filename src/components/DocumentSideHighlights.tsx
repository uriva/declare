import { useEffect, useMemo, useState } from "react";
import { Clock } from "lucide-react";
import type {
  AgentRun,
  HighlightFeedItem,
  ProjectStatus,
  ScheduledWakeup,
} from "../types";
import { formatFullTimestamp, formatTimestamp } from "../lib/format";
import { isRunActive } from "../lib/runs";
import { formatNextWakeupRelative } from "../lib/wakeup";
import { HighlightsFeed } from "./HighlightsFeed";

interface DocumentSideHighlightsProps {
  projectId: string;
  runs: AgentRun[];
  isClaireActive?: boolean;
  items: HighlightFeedItem[];
  projectStatus: ProjectStatus;
  nextWakeup: ScheduledWakeup | null;
  variant?: "split" | "full";
  onOpenItem: (item: HighlightFeedItem) => void;
  onDiscussInChat?: (item: HighlightFeedItem) => void;
  onOpenIssueNumber: (issueNumber: number) => void;
  onMarkSeen?: (items: Array<{ id: string; projectId: string }>) => void;
  onFlushSeenKeepalive?: (
    items: Array<{ id: string; projectId: string }>,
  ) => void;
}

export const DocumentSideHighlights = ({
  projectId,
  runs,
  isClaireActive,
  items,
  projectStatus,
  nextWakeup,
  variant = "split",
  onOpenItem,
  onDiscussInChat,
  onOpenIssueNumber,
  onMarkSeen,
  onFlushSeenKeepalive,
}: DocumentSideHighlightsProps) => {
  const [now, setNow] = useState(Date.now);
  const active = isClaireActive ?? runs.some((r) => isRunActive(r, now));

  useEffect(() => {
    const intervalMs = nextWakeup ? 30_000 : 60_000;
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [Boolean(nextWakeup)]);

  const unseenCount = useMemo(
    () => items.filter((item) => !item.isSeen).length,
    [items],
  );

  const nextWakeupCard =
    !active && projectStatus === "active" && nextWakeup ? (
      <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/50 dark:bg-[#111111]/80 px-3.5 py-3 space-y-1">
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
    ) : null;

  const isSplit = variant === "split";

  return (
    <aside
      data-tour="side-highlights"
      aria-label="Project feed"
      className={
        isSplit
          ? "flex flex-col w-[360px] xl:w-[420px] 2xl:w-[460px] shrink-0 border-l border-neutral-100 dark:border-neutral-800/80 bg-white dark:bg-[#0a0a0a] min-h-0"
          : "flex flex-col flex-1 min-w-0 h-full bg-white dark:bg-[#0a0a0a] min-h-0"
      }
    >
      {isSplit && (
        <div className="min-h-[52px] px-4 py-2.5 border-b border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between gap-2 shrink-0">
          <span className="inline-flex items-center gap-1.5 text-xs font-mono text-neutral-500 dark:text-neutral-400">
            {unseenCount > 0 && (
              <span
                aria-hidden="true"
                className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0"
              />
            )}
            <span>Feed</span>
          </span>

          <span className="text-xs font-mono tabular-nums text-neutral-400 dark:text-neutral-500">
            {unseenCount > 0 ? `${unseenCount} new` : items.length}
          </span>
        </div>
      )}

      <HighlightsFeed
        key={projectId}
        mode="project"
        compact={isSplit}
        items={items}
        headerSlot={nextWakeupCard}
        onOpenItem={onOpenItem}
        onDiscussInChat={onDiscussInChat}
        onMarkSeen={onMarkSeen}
        onFlushSeenKeepalive={onFlushSeenKeepalive}
      />
    </aside>
  );
};
