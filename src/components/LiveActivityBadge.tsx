import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import type { AgentRun, LedgerEvent, ProjectLock } from "../types";
import { formatFullTimestamp, formatUserHandle } from "../lib/format";
import {
  buildLiveActivityItems,
  extractEventIssueNumber,
  formatElapsedCompact,
  formatRelativeAge,
} from "../lib/runs";

interface LiveActivityBadgeProps {
  runs: AgentRun[];
  locks: ProjectLock[];
  events: LedgerEvent[];
  onOpenIssueNumber: (issueNumber: number) => void;
  onOpenEvent: (eventId: string) => void;
  onOpenLog: () => void;
  align?: "left" | "right";
}

export const LiveActivityBadge = ({
  runs,
  locks,
  events,
  onOpenIssueNumber,
  onOpenEvent,
  onOpenLog,
  align = "right",
}: LiveActivityBadgeProps) => {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(Date.now);
  const containerRef = useRef<HTMLDivElement>(null);

  const activeItems = useMemo(
    () => buildLiveActivityItems(runs, locks, now),
    [runs, locks, now],
  );
  const isActive = activeItems.length > 0;

  useEffect(() => {
    if (!isActive && !open) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [isActive, open]);

  useEffect(() => {
    if (!isActive && open) setOpen(false);
  }, [isActive, open]);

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

  if (!isActive) return null;

  const primary = activeItems[0];
  const elapsedMs = Math.max(0, now - primary.startedAt);
  const recentEvents = events.slice(0, 6);
  const tooltip = primary.detail
    ? `${primary.label} — ${primary.detail}`
    : `${primary.label} is working`;

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={tooltip}
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs whitespace-nowrap text-neutral-700 hover:text-black dark:text-neutral-200 dark:hover:text-white border border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors cursor-pointer shrink-0"
      >
        <Loader2
          aria-hidden="true"
          className="w-3.5 h-3.5 shrink-0 animate-spin text-emerald-500"
        />
        <span className="font-mono tabular-nums">
          Working · {formatElapsedCompact(elapsedMs)}
        </span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Live agent activity"
          className={`absolute top-full mt-2 z-40 w-80 max-w-[calc(100vw-2rem)] rounded-2xl bg-white dark:bg-[#141414] border border-neutral-200 dark:border-neutral-800 shadow-lg overflow-hidden ${
            align === "left" ? "left-0" : "right-0"
          }`}
        >
          <div className="px-4 py-2.5 border-b border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-neutral-600 dark:text-neutral-300">
              <Loader2
                aria-hidden="true"
                className="w-3 h-3 animate-spin text-emerald-500 shrink-0"
              />
              Active now
            </span>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenLog();
              }}
              className="text-[11px] font-medium text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white transition-colors cursor-pointer"
            >
              Full log →
            </button>
          </div>

          <div className="divide-y divide-neutral-100 dark:divide-neutral-800/70 bg-neutral-50/50 dark:bg-[#111111]">
            {activeItems.map((item) => {
              const inner = (
                <>
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                    <span className="text-neutral-900 dark:text-neutral-100 font-medium truncate">
                      {item.label}
                    </span>
                    <span className="text-neutral-400 dark:text-neutral-500 tabular-nums shrink-0">
                      {formatElapsedCompact(now - item.startedAt)}
                    </span>
                  </div>
                  {item.detail && (
                    <p className="mt-0.5 text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed line-clamp-2">
                      {item.detail}
                    </p>
                  )}
                </>
              );

              if (item.issueNumber != null) {
                const num = item.issueNumber;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onOpenIssueNumber(num);
                    }}
                    className="w-full text-left px-4 py-2.5 hover:bg-neutral-100/70 dark:hover:bg-[#1a1a1a] transition-colors cursor-pointer"
                  >
                    {inner}
                  </button>
                );
              }
              return (
                <div key={item.id} className="px-4 py-2.5">
                  {inner}
                </div>
              );
            })}
          </div>

          {recentEvents.length > 0 && (
            <>
              <div className="px-4 py-2 border-t border-neutral-100 dark:border-neutral-800/80 text-[11px] font-mono text-neutral-400 dark:text-neutral-500">
                Recent events
              </div>
              <div className="divide-y divide-neutral-100 dark:divide-neutral-800/70 max-h-60 overflow-y-auto">
                {recentEvents.map((evt) => {
                  const issueNum = extractEventIssueNumber(evt);
                  return (
                    <button
                      key={evt.id}
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        if (issueNum != null) {
                          onOpenIssueNumber(issueNum);
                        } else {
                          onOpenEvent(evt.id);
                        }
                      }}
                      className="w-full text-left px-4 py-2.5 hover:bg-neutral-50 dark:hover:bg-[#1a1a1a] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                        <span className="text-neutral-700 dark:text-neutral-300 truncate">
                          {formatUserHandle(evt.actor)}
                        </span>
                        <span
                          title={formatFullTimestamp(evt.timestamp)}
                          className="text-neutral-400 dark:text-neutral-500 shrink-0 tabular-nums"
                        >
                          {formatRelativeAge(evt.timestamp, now)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed line-clamp-2">
                        {evt.summary}
                      </p>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
