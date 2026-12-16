import { useEffect, useRef, useState } from "react";
import { Clock } from "lucide-react";
import type { ScheduledWakeup } from "../types";
import { formatFullTimestamp, formatTimestamp } from "../lib/format";
import {
  formatNextWakeupChipText,
  formatNextWakeupRelative,
  formatNextWakeupTooltip,
} from "../lib/wakeup";

interface NextWakeupBadgeProps {
  upcomingWakeups: ScheduledWakeup[];
  isClaireActive: boolean;
  now: number;
  onOpenIssueNumber: (issueNumber: number) => void;
  onWakeClaire: () => void;
  align?: "left" | "right";
  compact?: boolean;
}

export const NextWakeupBadge = ({
  upcomingWakeups,
  isClaireActive,
  now,
  onOpenIssueNumber,
  onWakeClaire,
  align = "right",
  compact = false,
}: NextWakeupBadgeProps) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (isClaireActive) return null;

  const next = upcomingWakeups[0] ?? null;

  if (!next) {
    return (
      <button
        type="button"
        onClick={onWakeClaire}
        title="No automatic wakeup scheduled — click to ask or wake Claire"
        className="inline-flex items-center gap-1.5 px-2 py-1 rounded-full text-xs whitespace-nowrap text-neutral-400 hover:text-black dark:text-neutral-500 dark:hover:text-white transition-colors cursor-pointer shrink-0"
      >
        <Clock className="w-3.5 h-3.5 shrink-0 opacity-70" />
        <span>{compact ? "No wakeup" : "No wakeup scheduled"}</span>
      </button>
    );
  }

  const visibleItems = upcomingWakeups.slice(0, 5);
  const hiddenCount = Math.max(0, upcomingWakeups.length - visibleItems.length);

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={formatNextWakeupTooltip(next, now)}
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs whitespace-nowrap text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white hover:bg-neutral-100/80 dark:hover:bg-neutral-900 transition-colors cursor-pointer shrink-0"
      >
        <Clock className="w-3.5 h-3.5 shrink-0 text-neutral-400 dark:text-neutral-500" />
        <span>
          {compact
            ? formatNextWakeupRelative(next.at, now)
            : formatNextWakeupChipText(next, now)}
        </span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Scheduled Claire wakeups"
          className={`absolute top-full mt-2 z-40 w-80 max-w-[calc(100vw-2rem)] rounded-2xl bg-white dark:bg-[#141414] border border-neutral-200 dark:border-neutral-800 shadow-lg overflow-hidden ${
            align === "left" ? "left-0" : "right-0"
          }`}
        >
          <div className="px-4 py-2.5 border-b border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between gap-2">
            <span className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
              {upcomingWakeups.length === 1
                ? "Next wakeup"
                : `Upcoming wakeups (${upcomingWakeups.length})`}
            </span>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onWakeClaire();
              }}
              className="text-[11px] font-medium text-neutral-600 hover:text-black dark:text-neutral-300 dark:hover:text-white transition-colors cursor-pointer"
            >
              Wake now
            </button>
          </div>

          <div className="divide-y divide-neutral-100 dark:divide-neutral-800/70 max-h-72 overflow-y-auto">
            {visibleItems.map((item) => {
              const relative = formatNextWakeupRelative(item.at, now);
              const absolute = formatTimestamp(item.at, now);
              const content = (
                <>
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                    <span className="text-neutral-900 dark:text-neutral-100 font-medium">
                      {relative}
                    </span>
                    <span
                      title={formatFullTimestamp(item.at)}
                      className="text-neutral-400 dark:text-neutral-500 shrink-0"
                    >
                      {absolute}
                      {item.recurrence ? ` · ${item.recurrence}` : ""}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed line-clamp-2">
                    {item.source === "issue" && item.issueNumber != null && (
                      <span className="font-mono text-neutral-400 dark:text-neutral-500 mr-1.5">
                        #{item.issueNumber}
                      </span>
                    )}
                    {item.label}
                  </p>
                </>
              );

              if (item.source === "issue" && item.issueNumber != null) {
                const num = item.issueNumber;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onOpenIssueNumber(num);
                    }}
                    className="w-full text-left px-4 py-3 hover:bg-neutral-50 dark:hover:bg-[#1a1a1a] transition-colors cursor-pointer"
                  >
                    {content}
                  </button>
                );
              }

              return (
                <div key={item.id} className="px-4 py-3">
                  {content}
                </div>
              );
            })}
          </div>

          {hiddenCount > 0 && (
            <div className="px-4 py-2 border-t border-neutral-100 dark:border-neutral-800/80 text-[11px] font-mono text-neutral-400 dark:text-neutral-500">
              +{hiddenCount} more scheduled
            </div>
          )}
        </div>
      )}
    </div>
  );
};
