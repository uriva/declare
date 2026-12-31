import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { detectTextDirection } from "../lib/bidi";
import { formatUserHandle } from "../lib/format";
import { formatElapsedCompact } from "../lib/runs";
import { buildIssuePath, buildProjectPath } from "../lib/urls";

export interface HappeningNowLine {
  id: string;
  projectId?: string;
  projectSlug: string;
  projectName?: string;
  issueNumber: number | null;
  issueTitle: string | null;
  agentName: string;
  doingLine: string;
  startedAt: number;
  updatedAt: number;
}

export interface HappeningNowCardProps {
  lines: readonly HappeningNowLine[];
  now?: number;
  showProject?: boolean;
  onOpenIssue?: (line: HappeningNowLine) => void;
  onOpenProject?: (line: HappeningNowLine) => void;
  onPrefetchLine?: (line: HappeningNowLine) => void;
  className?: string;
}

export const HappeningNowCard = ({
  lines,
  now,
  showProject = false,
  onOpenIssue,
  onOpenProject,
  onPrefetchLine,
  className = "",
}: HappeningNowCardProps) => {
  const [liveNow, setLiveNow] = useState(() => now ?? Date.now());

  useEffect(() => {
    if (now != null) setLiveNow(now);
  }, [now]);

  useEffect(() => {
    if (lines.length === 0) return;
    if (now == null) setLiveNow(Date.now());
    const t = setInterval(() => setLiveNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, [lines.length > 0, now == null]);

  const distinctProjectCount = useMemo(() => {
    if (!showProject) return 0;
    const set = new Set<string>();
    for (const line of lines) {
      if (line.projectId || line.projectSlug) {
        set.add(line.projectId ?? line.projectSlug);
      }
    }
    return set.size;
  }, [lines, showProject]);

  if (lines.length === 0) return null;

  return (
    <section
      aria-label="Currently happening"
      data-live-activity="status"
      className={`rounded-2xl border border-neutral-200/90 dark:border-neutral-800 bg-neutral-50/60 dark:bg-[#111111] overflow-hidden ${className}`}
    >
      <div className="px-3.5 py-2 border-b border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between gap-2 text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
        <span className="inline-flex items-center gap-1.5">
          <Loader2
            aria-hidden="true"
            className="w-3 h-3 animate-spin text-emerald-500 shrink-0"
          />
          <span>Happening now</span>
        </span>
        {lines.length > 1 && (
          <span className="tabular-nums text-neutral-400 dark:text-neutral-500">
            {lines.length} active
            {showProject && distinctProjectCount > 1
              ? ` · ${distinctProjectCount} projects`
              : ""}
          </span>
        )}
      </div>

      <div className="divide-y divide-neutral-100 dark:divide-neutral-800/70">
        {lines.map((line) => {
          const showWorker =
            Boolean(line.agentName) &&
            line.agentName.toLowerCase() !== "claire" &&
            line.agentName.toLowerCase() !== "coordinator";
          const elapsedLabel = formatElapsedCompact(
            Math.max(0, liveNow - line.startedAt),
          );
          const fullTitle = [
            showProject && line.projectName ? line.projectName : null,
            line.issueNumber != null
              ? `#${line.issueNumber}${line.issueTitle ? ` ${line.issueTitle}` : ""}`
              : line.issueTitle || formatUserHandle(line.agentName),
            line.doingLine,
            showWorker ? `(${formatUserHandle(line.agentName)})` : null,
          ]
            .filter(Boolean)
            .join(" — ");

          const content = (
            <>
              <div className="flex flex-col sm:flex-row sm:items-center gap-0.5 sm:gap-2 min-w-0 flex-1">
                <div
                  className={`flex items-center gap-1.5 min-w-0 shrink-0 ${
                    showProject ? "sm:max-w-[52%]" : "sm:max-w-[42%]"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0"
                  />
                  {showProject && line.projectName && (
                    <span
                      onClick={(e) => {
                        if (!onOpenProject) return;
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
                          return;
                        }
                        e.preventDefault();
                        e.stopPropagation();
                        onOpenProject(line);
                      }}
                      className="px-2 py-0.5 rounded-full bg-neutral-200/75 dark:bg-neutral-800 text-neutral-800 dark:text-neutral-200 hover:bg-neutral-300/80 dark:hover:bg-neutral-700 font-sans text-[11px] font-medium truncate max-w-[130px] shrink-0 transition-colors"
                    >
                      {line.projectName}
                    </span>
                  )}
                  {line.issueNumber != null ? (
                    <>
                      <span className="font-mono text-xs text-neutral-500 dark:text-neutral-400 shrink-0">
                        #{line.issueNumber}
                      </span>
                      {line.issueTitle && (
                        <span
                          dir={detectTextDirection(line.issueTitle) ?? "auto"}
                          className="text-xs sm:text-[13px] font-medium text-neutral-900 dark:text-neutral-100 truncate"
                        >
                          {line.issueTitle}
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="font-mono text-xs font-medium text-neutral-700 dark:text-neutral-200 truncate">
                      {line.issueTitle || formatUserHandle(line.agentName)}
                    </span>
                  )}
                </div>

                <span
                  aria-hidden="true"
                  className="hidden sm:inline text-neutral-300 dark:text-neutral-700 shrink-0"
                >
                  ·
                </span>

                <span
                  dir="auto"
                  className="pl-3 sm:pl-0 text-xs sm:text-[13px] truncate flex-1 min-w-0 bg-gradient-to-r from-neutral-800 via-neutral-400 to-neutral-800 dark:from-neutral-100 dark:via-neutral-500 dark:to-neutral-100 bg-clip-text text-transparent animate-live-shimmer font-medium"
                >
                  {line.doingLine}
                </span>
              </div>

              <div className="hidden sm:flex items-center gap-1.5 font-mono text-[11px] text-neutral-400 dark:text-neutral-500 shrink-0">
                {showWorker && (
                  <span className="truncate max-w-[110px]">
                    {formatUserHandle(line.agentName)}
                  </span>
                )}
                <span className="tabular-nums">{elapsedLabel}</span>
              </div>
            </>
          );

          if (line.issueNumber != null && onOpenIssue) {
            return (
              <a
                key={line.id}
                href={buildIssuePath(line.projectSlug, line.issueNumber)}
                title={fullTitle}
                onMouseEnter={() => onPrefetchLine?.(line)}
                onClick={(e) => {
                  if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                    e.preventDefault();
                    onOpenIssue(line);
                  }
                }}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-neutral-100/70 dark:hover:bg-[#161616] transition-colors cursor-pointer"
              >
                {content}
              </a>
            );
          }

          if (showProject && onOpenProject) {
            return (
              <a
                key={line.id}
                href={buildProjectPath(line.projectSlug)}
                title={fullTitle}
                onMouseEnter={() => onPrefetchLine?.(line)}
                onClick={(e) => {
                  if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                    e.preventDefault();
                    onOpenProject(line);
                  }
                }}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-neutral-100/70 dark:hover:bg-[#161616] transition-colors cursor-pointer"
              >
                {content}
              </a>
            );
          }

          return (
            <div
              key={line.id}
              title={fullTitle}
              className="flex items-center justify-between gap-3 px-3.5 py-2.5"
            >
              {content}
            </div>
          );
        })}
      </div>
    </section>
  );
};
