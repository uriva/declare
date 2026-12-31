import { useMemo, useState } from "react";
import { ArrowUpRight, Check, CircleDot, Clock, Files, Layers, Link2, MessageSquare, Pause, Play, Sparkles } from "lucide-react";
import type {
  AssignedIssueSummary,
  CrossProjectLiveLine,
  HighlightFeedItem,
  ProjectSummary,
  SharedFile,
} from "../types";
import { sortAssignedIssues } from "../lib/assignedIssues";
import {
  formatFullTimestamp,
  formatTimestamp,
  formatTokenCount,
} from "../lib/format";
import {
  getTagBadgePresentation,
  resolveIssueTag,
  type ResolvedIssueTag,
} from "../lib/issueTag";
import {
  buildIssuePath,
  buildIssueUrl,
  buildProjectPath,
  type WorkspaceTab,
} from "../lib/urls";
import { HappeningNowCard } from "./HappeningNowCard";
import { HighlightsFeed } from "./HighlightsFeed";
import { SharedFilesView } from "./SharedFilesView";
import { SnoozeIssueModal } from "./SnoozeIssueModal";

export type CrossProjectTab = "highlights" | "issues" | "projects" | "shared";

interface AssignedIssuesPageProps {
  view: CrossProjectTab;
  onViewChange: (next: CrossProjectTab) => void;
  feedItems: HighlightFeedItem[];
  feedLoading?: boolean;
  feedError?: string | null;
  feedHasMore?: boolean;
  feedLoadingMore?: boolean;
  onRetryFeed?: () => void;
  onLoadMoreFeed?: () => void;
  onOpenFeedProject?: (projectId: string, tab?: WorkspaceTab) => void;
  onOpenFeedItem?: (item: HighlightFeedItem) => void;
  onPrefetchFeedItem?: (item: HighlightFeedItem) => void;
  onMarkHighlightsSeen?: (
    items: Array<{ id: string; projectId: string }>,
  ) => void;
  onFlushHighlightsSeenKeepalive?: (
    items: Array<{ id: string; projectId: string }>,
  ) => void;
  onMarkHighlightsUnseen?: (ids: string[]) => void;
  liveActivity?: CrossProjectLiveLine[];
  onOpenLiveIssue?: (
    projectId: string,
    projectSlug: string,
    issueNumber: number,
  ) => void;
  onPrefetchLiveLine?: (line: CrossProjectLiveLine) => void;
  issues: AssignedIssueSummary[];
  projects?: ProjectSummary[];
  projectsCount: number;
  activeProjectsCount: number;
  shortcutLabel: string;
  onOpenIssue: (issue: AssignedIssueSummary) => void;
  onOpenProject: (projectId: string) => void;
  onToggleProjectStatus?: (
    projectId: string,
    nextStatus: "active" | "paused",
  ) => Promise<void>;
  onPrefetchIssue?: (issue: AssignedIssueSummary) => void;
  onCopyLink: (issue: AssignedIssueSummary) => void;
  onAcknowledgeIssue?: (issue: AssignedIssueSummary) => void;
  onSnoozeIssue?: (
    issue: AssignedIssueSummary,
    snoozedUntil: number,
  ) => Promise<void> | void;
  onMarkAllRead: (issues: AssignedIssueSummary[]) => void;
  onNewProject: () => void;
  onOpenBroadcast: () => void;
  sharedFiles?: SharedFile[];
  sharedFilesLoading?: boolean;
  initialSharedFileId?: string | null;
  onCreateSharedFile?: (input: {
    title: string;
    content: string;
    projectIds: string[];
  }) => Promise<SharedFile>;
  onUpdateSharedFile?: (
    id: string,
    input: { title: string; content: string },
  ) => Promise<void>;
  onWakeSharedFile?: (
    id: string,
    input?: { previousContent?: string; previousTitle?: string },
  ) => Promise<void>;
  onDeleteSharedFile?: (id: string) => Promise<void>;
  onToggleSharedFileProject?: (
    sharedFileId: string,
    projectId: string,
    connect: boolean,
  ) => Promise<void>;
  onSetSharedFileProjects?: (
    sharedFileId: string,
    projectIds: string[],
  ) => Promise<void>;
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

const IssueTagBadge = ({ tag }: { tag: ResolvedIssueTag }) => {
  const { className, style } = getTagBadgePresentation(tag.color);
  return (
    <span
      className={`inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-mono leading-none ${className}`}
      style={style}
    >
      {tag.label}
    </span>
  );
};

export const AssignedIssuesPage = ({
  view,
  onViewChange,
  feedItems,
  feedLoading = false,
  feedError = null,
  feedHasMore = false,
  feedLoadingMore = false,
  onRetryFeed,
  onLoadMoreFeed,
  onOpenFeedProject,
  onOpenFeedItem,
  onPrefetchFeedItem,
  onMarkHighlightsSeen,
  onFlushHighlightsSeenKeepalive,
  onMarkHighlightsUnseen,
  liveActivity = [],
  onOpenLiveIssue,
  onPrefetchLiveLine,
  issues,
  projects = [],
  projectsCount,
  activeProjectsCount,
  shortcutLabel,
  onOpenIssue,
  onOpenProject,
  onToggleProjectStatus,
  onPrefetchIssue,
  onCopyLink,
  onAcknowledgeIssue,
  onSnoozeIssue,
  onMarkAllRead,
  onNewProject,
  onOpenBroadcast,
  sharedFiles = [],
  sharedFilesLoading = false,
  initialSharedFileId = null,
  onCreateSharedFile,
  onUpdateSharedFile,
  onWakeSharedFile,
  onDeleteSharedFile,
  onToggleSharedFileProject,
  onSetSharedFileProjects,
}: AssignedIssuesPageProps) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [snoozeTarget, setSnoozeTarget] = useState<AssignedIssueSummary | null>(
    null,
  );
  const [usageWindow, setUsageWindow] = useState<"24h" | "7d" | "all">("7d");
  const [togglingProjectId, setTogglingProjectId] = useState<string | null>(
    null,
  );

  const sorted = useMemo(() => sortAssignedIssues(issues), [issues]);
  const unreadIssues = useMemo(
    () => sorted.filter((issue) => issue.isUnread),
    [sorted],
  );
  const unseenHighlightsCount = useMemo(
    () => feedItems.filter((item) => !item.isSeen).length,
    [feedItems],
  );
  const liveCountByProject = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of liveActivity) {
      map.set(line.projectId, (map.get(line.projectId) ?? 0) + 1);
    }
    return map;
  }, [liveActivity]);

  const happeningNowSection =
    liveActivity.length > 0 ? (
      <HappeningNowCard
        lines={liveActivity}
        showProject
        onOpenIssue={(line) => {
          if (line.projectId && line.issueNumber != null) {
            if (onOpenLiveIssue) {
              onOpenLiveIssue(
                line.projectId,
                line.projectSlug,
                line.issueNumber,
              );
            } else {
              onOpenProject(line.projectId);
            }
          }
        }}
        onOpenProject={(line) => {
          if (line.projectId) onOpenProject(line.projectId);
        }}
        onPrefetchLine={(line) => {
          const matched = liveActivity.find((l) => l.id === line.id);
          if (matched) onPrefetchLiveLine?.(matched);
        }}
      />
    ) : null;

  const getWindowTokens = (p: ProjectSummary) => {
    if (usageWindow === "24h") {
      return {
        total: p.usage24hTokens ?? 0,
        uncached: p.usage24hUncachedTokens ?? 0,
      };
    }
    if (usageWindow === "7d") {
      return {
        total: p.usage7dTokens ?? 0,
        uncached: p.usage7dUncachedTokens ?? 0,
      };
    }
    return {
      total: p.usageTotalTokens ?? 0,
      uncached: p.usageTotalUncachedTokens ?? 0,
    };
  };

  const sortedProjects = useMemo(() => {
    return [...projects].sort((a, b) => {
      const aWin = getWindowTokens(a);
      const bWin = getWindowTokens(b);
      if (bWin.uncached !== aWin.uncached) return bWin.uncached - aWin.uncached;
      if (bWin.total !== aWin.total) return bWin.total - aWin.total;
      if (a.status !== b.status) {
        const rank = (s: ProjectSummary["status"]) =>
          s === "active" ? 0 : s === "paused" ? 1 : 2;
        return rank(a.status) - rank(b.status);
      }
      return b.updatedAt - a.updatedAt;
    });
  }, [projects, usageWindow]);

  const totalWindowUncached = useMemo(
    () =>
      sortedProjects.reduce((sum, p) => sum + getWindowTokens(p).uncached, 0),
    [sortedProjects, usageWindow],
  );
  const maxProjectUncached = useMemo(
    () =>
      sortedProjects.reduce(
        (max, p) => Math.max(max, getWindowTokens(p).uncached),
        0,
      ),
    [sortedProjects, usageWindow],
  );

  const handleToggleStatus = async (
    proj: ProjectSummary,
    nextStatus: "active" | "paused",
  ) => {
    if (!onToggleProjectStatus || togglingProjectId) return;
    setTogglingProjectId(proj.id);
    try {
      await onToggleProjectStatus(proj.id, nextStatus);
    } finally {
      setTogglingProjectId(null);
    }
  };

  const handleCopyLink = async (issue: AssignedIssueSummary) => {
    const url = buildIssueUrl(
      window.location.origin,
      issue.projectSlug,
      issue.number,
    );
    try {
      await copyText(url);
      setCopiedId(issue.id);
      onCopyLink(issue);
      setTimeout(() => {
        setCopiedId((curr) => (curr === issue.id ? null : curr));
      }, 1600);
    } catch {
      // ignore clipboard denial
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Desktop sub-header (mobile uses native bottom tab bar) */}
      <div className="hidden sm:block border-b border-neutral-100 dark:border-neutral-800/80 shrink-0 select-none">
        <div className="max-w-3xl mx-auto px-6 py-3 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-1.5 min-w-0 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => onViewChange("highlights")}
              className={`px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer inline-flex items-center gap-1.5 shrink-0 ${
                view === "highlights"
                  ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                  : "text-neutral-500 hover:text-black hover:bg-neutral-100 dark:text-neutral-300 dark:hover:text-white dark:hover:bg-neutral-900"
              }`}
            >
              {unseenHighlightsCount > 0 && (
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0"
                />
              )}
              <span>Highlights</span>
              {unseenHighlightsCount > 0 && (
                <span className="font-mono text-xs opacity-70 tabular-nums">
                  {unseenHighlightsCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => onViewChange("issues")}
              className={`px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer inline-flex items-center gap-1.5 shrink-0 ${
                view === "issues"
                  ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                  : "text-neutral-500 hover:text-black hover:bg-neutral-100 dark:text-neutral-300 dark:hover:text-white dark:hover:bg-neutral-900"
              }`}
            >
              {unreadIssues.length > 0 && (
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0"
                />
              )}
              <span>Assigned to you</span>
              <span className="font-mono text-xs opacity-70 tabular-nums">
                {sorted.length}
              </span>
            </button>
            {projects.length > 0 && (
              <button
                type="button"
                onClick={() => onViewChange("projects")}
                className={`px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer inline-flex items-center gap-1.5 shrink-0 ${
                  view === "projects"
                    ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                    : "text-neutral-500 hover:text-black hover:bg-neutral-100 dark:text-neutral-300 dark:hover:text-white dark:hover:bg-neutral-900"
                }`}
              >
                <span>Projects &amp; usage</span>
                <span className="font-mono text-xs opacity-70 tabular-nums">
                  {projects.length}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onViewChange("shared")}
              className={`px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer inline-flex items-center gap-1.5 shrink-0 ${
                view === "shared"
                  ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                  : "text-neutral-500 hover:text-black hover:bg-neutral-100 dark:text-neutral-300 dark:hover:text-white dark:hover:bg-neutral-900"
              }`}
            >
              <span>Shared</span>
              {sharedFiles.length > 0 && (
                <span className="font-mono text-xs opacity-70 tabular-nums">
                  {sharedFiles.length}
                </span>
              )}
            </button>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {view === "issues" && unreadIssues.length > 0 && (
              <button
                type="button"
                onClick={() => onMarkAllRead(unreadIssues)}
                className="text-xs text-neutral-400 hover:text-black dark:text-neutral-400 dark:hover:text-white transition-colors cursor-pointer shrink-0"
              >
                Mark all read
              </button>
            )}
            {view === "projects" && (
              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-neutral-100 dark:bg-[#161616]">
                {(["24h", "7d", "all"] as const).map((win) => (
                  <button
                    key={win}
                    type="button"
                    onClick={() => setUsageWindow(win)}
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-mono transition-colors cursor-pointer ${
                      usageWindow === win
                        ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                        : "text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white"
                    }`}
                  >
                    {win}
                  </button>
                ))}
              </div>
            )}
            {activeProjectsCount > 0 && (
              <button
                type="button"
                onClick={onOpenBroadcast}
                title={`Switch project or message all active projects (${shortcutLabel})`}
                className="hidden sm:inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white border border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors cursor-pointer shrink-0"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Message all</span>
                <kbd className="font-mono text-[10px] text-neutral-400 dark:text-neutral-500">
                  {shortcutLabel}
                </kbd>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Mobile contextual strip (only when a view has a quick filter/action) */}
      {((view === "issues" && unreadIssues.length > 0) ||
        view === "projects") && (
        <div className="sm:hidden border-b border-neutral-100 dark:border-neutral-800/80 shrink-0 px-3.5 py-2 flex items-center justify-between gap-2">
          {view === "issues" && unreadIssues.length > 0 && (
            <>
              <span className="text-xs font-mono text-neutral-400 dark:text-neutral-400">
                {unreadIssues.length} unread
              </span>
              <button
                type="button"
                onClick={() => onMarkAllRead(unreadIssues)}
                className="min-h-[34px] px-3 rounded-full text-xs font-medium text-neutral-600 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-800 active:scale-95 transition-[colors,transform] cursor-pointer"
              >
                Mark all read
              </button>
            </>
          )}
          {view === "projects" && (
            <>
              <span className="text-xs font-mono text-neutral-400 dark:text-neutral-500">
                Token burn
              </span>
              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-neutral-100 dark:bg-[#161616]">
                {(["24h", "7d", "all"] as const).map((win) => (
                  <button
                    key={win}
                    type="button"
                    onClick={() => setUsageWindow(win)}
                    className={`min-h-[30px] px-3 rounded-full text-xs font-mono transition-colors cursor-pointer ${
                      usageWindow === win
                        ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                        : "text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white"
                    }`}
                  >
                    {win}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* Content */}
      {view === "highlights" ? (
        <main className="flex-1 flex flex-col min-h-0">
          <HighlightsFeed
            mode="unified"
            items={feedItems}
            loading={feedLoading}
            error={feedError}
            hasMore={feedHasMore}
            loadingMore={feedLoadingMore}
            headerSlot={happeningNowSection}
            onRetry={onRetryFeed}
            onLoadMore={onLoadMoreFeed}
            onOpenItem={onOpenFeedItem}
            onOpenProject={onOpenFeedProject}
            onPrefetchItem={onPrefetchFeedItem}
            onNewProject={onNewProject}
            onMarkSeen={onMarkHighlightsSeen}
            onFlushSeenKeepalive={onFlushHighlightsSeenKeepalive}
            onMarkUnseen={onMarkHighlightsUnseen}
          />
        </main>
      ) : view === "shared" &&
        onCreateSharedFile &&
        onUpdateSharedFile &&
        onWakeSharedFile &&
        onDeleteSharedFile &&
        onToggleSharedFileProject &&
        onSetSharedFileProjects ? (
        <SharedFilesView
          sharedFiles={sharedFiles}
          loading={sharedFilesLoading}
          projects={projects}
          initialSelectedId={initialSharedFileId}
          onCreate={onCreateSharedFile}
          onUpdate={onUpdateSharedFile}
          onWake={onWakeSharedFile}
          onDelete={onDeleteSharedFile}
          onToggleProject={onToggleSharedFileProject}
          onSetProjects={onSetSharedFileProjects}
          onOpenProject={onOpenProject}
        />
      ) : (
        <main className="flex-1 overflow-y-auto">
          <div className="max-w-3xl mx-auto px-3.5 sm:px-6 py-6 space-y-3">
            {happeningNowSection}
            {view === "projects" ? (
            <>
              <div className="flex items-center justify-between gap-2 text-xs font-mono text-neutral-400 dark:text-neutral-500 pb-1">
                <span>
                  {activeProjectsCount} active ·{" "}
                  {projects.filter((p) => p.status === "paused").length} paused
                </span>
                <span>
                  {totalWindowUncached > 0
                    ? `${formatTokenCount(totalWindowUncached)} uncached (${usageWindow})`
                    : `No usage recorded (${usageWindow})`}
                </span>
              </div>
              {sortedProjects.map((proj) => {
                const win = getWindowTokens(proj);
                const cached = Math.max(0, win.total - win.uncached);
                const pct =
                  maxProjectUncached > 0 && win.uncached > 0
                    ? Math.max(
                        4,
                        Math.round((win.uncached / maxProjectUncached) * 100),
                      )
                    : 0;
                const isPaused = proj.status === "paused";
                const isKilled = proj.status === "killed";
                const isAdmin = proj.viewerRole === "admin";
                const isBusy = togglingProjectId === proj.id;
                const projectPath = buildProjectPath(proj.slug);
                return (
                  <div
                    key={proj.id}
                    role="button"
                    tabIndex={0}
                    onClick={(e) => {
                      if ((e.target as HTMLElement).closest("button")) return;
                      if (e.metaKey || e.ctrlKey) {
                        window.open(projectPath, "_blank", "noopener,noreferrer");
                        return;
                      }
                      onOpenProject(proj.id);
                    }}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onOpenProject(proj.id);
                      }
                    }}
                    className="group rounded-2xl border border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-600 bg-white dark:bg-[#111111] active:scale-[0.99] transition-[colors,transform] cursor-pointer px-4 sm:px-5 py-3.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <div className="flex items-center gap-2 min-w-0 text-left">
                        <span
                          className={`text-sm font-medium truncate group-hover:underline underline-offset-2 ${
                            isPaused || isKilled
                              ? "text-neutral-500 dark:text-neutral-400"
                              : "text-neutral-950 dark:text-white"
                          }`}
                        >
                          {proj.name}
                        </span>
                        {isPaused && (
                          <span className="px-1.5 py-0.5 rounded text-[11px] font-mono bg-amber-500/15 text-amber-700 dark:text-amber-300 shrink-0">
                            paused
                          </span>
                        )}
                        {isKilled && (
                          <span className="px-1.5 py-0.5 rounded text-[11px] font-mono bg-neutral-200 dark:bg-neutral-800 text-neutral-500 shrink-0">
                            killed
                          </span>
                        )}
                        {(liveCountByProject.get(proj.id) ?? 0) > 0 && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[11px] font-mono bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300 shrink-0">
                            <span
                              aria-hidden="true"
                              className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"
                            />
                            {(liveCountByProject.get(proj.id) ?? 0) > 1
                              ? `${liveCountByProject.get(proj.id)} live`
                              : "live"}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        <span className="text-xs font-mono tabular-nums text-neutral-700 dark:text-neutral-300">
                          {win.uncached > 0
                            ? formatTokenCount(win.uncached)
                            : "0"}
                        </span>
                        {isAdmin && !isKilled && onToggleProjectStatus && (
                          <button
                            type="button"
                            disabled={Boolean(togglingProjectId)}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleToggleStatus(
                                proj,
                                isPaused ? "active" : "paused",
                              );
                            }}
                            onKeyDown={(e) => e.stopPropagation()}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 ${
                              isPaused
                                ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90"
                                : "border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:border-neutral-400 hover:text-black dark:hover:border-neutral-600 dark:hover:text-white"
                            }`}
                          >
                            {isPaused ? (
                              <>
                                <Play className="w-3 h-3" />
                                {isBusy ? "Resuming…" : "Resume"}
                              </>
                            ) : (
                              <>
                                <Pause className="w-3 h-3" />
                                {isBusy ? "Pausing…" : "Pause"}
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>

                    {win.total > 0 && (
                      <div className="space-y-1.5">
                        <div className="h-1.5 w-full rounded-full bg-neutral-100 dark:bg-neutral-800/90 overflow-hidden">
                          {pct > 0 && (
                            <div
                              className={`h-full rounded-full transition-all ${
                                isPaused
                                  ? "bg-neutral-500 dark:bg-neutral-400"
                                  : "bg-neutral-950 dark:bg-white"
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-neutral-400 dark:text-neutral-500">
                          {formatTokenCount(win.uncached)} uncached
                          {cached > 0
                            ? ` · ${formatTokenCount(cached)} cached`
                            : ""}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </>
          ) : sorted.length === 0 ? (
            <div className="text-center py-16 px-4 space-y-3 text-sm text-neutral-400 dark:text-neutral-400">
              <p>
                {projectsCount === 0
                  ? "No projects yet."
                  : "Nothing assigned to you."}
              </p>
              {projectsCount === 0 && (
                <button
                  type="button"
                  onClick={onNewProject}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 transition-opacity cursor-pointer"
                >
                  New project
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ) : (
            sorted.map((issue) => {
              const issueTag = resolveIssueTag({
                kind: issue.kind ?? "goal_blocker",
                tagLabel: issue.tagLabel,
                tagColor: issue.tagColor,
              });
              const unread = Boolean(issue.isUnread);
              const issuePath = buildIssuePath(issue.projectSlug, issue.number);

              return (
                <div
                  key={issue.id}
                  role="button"
                  tabIndex={0}
                  onMouseEnter={() => onPrefetchIssue?.(issue)}
                  onFocus={() => onPrefetchIssue?.(issue)}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey) {
                      window.open(issuePath, "_blank", "noopener,noreferrer");
                      return;
                    }
                    onOpenIssue(issue);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onOpenIssue(issue);
                    }
                  }}
                  className={`rounded-2xl border border-neutral-300 dark:border-neutral-700 border-l-[3px] border-l-black dark:border-l-white hover:border-neutral-400 dark:hover:border-neutral-600 active:scale-[0.99] transition-[colors,transform] cursor-pointer px-4 sm:px-5 py-4 ${
                    unread
                      ? "bg-white dark:bg-[#111111]"
                      : "bg-neutral-50/50 dark:bg-[#0d0d0d]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5 flex-wrap">
                    <div className="flex items-center gap-2 text-xs font-mono text-neutral-400 dark:text-neutral-400 flex-wrap min-w-0">
                      {unread && (
                        <span
                          title="Unread"
                          aria-label="Unread"
                          className="w-2 h-2 rounded-full bg-blue-500 shrink-0"
                        />
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenProject(issue.projectId);
                        }}
                        title={`Open ${issue.projectName}`}
                        className="px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-200 dark:hover:bg-neutral-700 font-sans text-xs font-medium transition-colors cursor-pointer max-w-[200px] truncate"
                      >
                        {issue.projectName}
                      </button>
                      <span
                        className={
                          unread
                            ? "text-neutral-700 dark:text-neutral-200 font-medium"
                            : undefined
                        }
                      >
                        #{issue.number}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleCopyLink(issue);
                        }}
                        title={`Copy link to ${issue.projectName} #${issue.number}`}
                        aria-label={`Copy link to ${issue.projectName} issue #${issue.number}`}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 -mx-0.5 rounded-md text-neutral-400 hover:text-black hover:bg-neutral-200/70 dark:text-neutral-400 dark:hover:text-white dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                      >
                        {copiedId === issue.id ? (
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
                      {issueTag && <IssueTagBadge tag={issueTag} />}
                      {issue.isNotified && (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-mono leading-none bg-blue-500/12 dark:bg-blue-500/20 text-blue-600 dark:text-blue-300">
                          notified
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {onSnoozeIssue && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSnoozeTarget(issue);
                          }}
                          title="Snooze issue"
                          aria-label={`Snooze ${issue.projectName} issue #${issue.number}`}
                          className="inline-flex items-center justify-center gap-1 min-h-[36px] min-w-[36px] sm:min-h-0 sm:min-w-0 px-2.5 sm:px-2 py-1 sm:py-0.5 rounded-full text-xs text-neutral-500 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-700 hover:border-neutral-400 hover:text-black dark:hover:border-neutral-500 dark:hover:text-white active:scale-95 transition-[colors,transform] cursor-pointer"
                        >
                          <Clock className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                          <span className="hidden sm:inline">Snooze</span>
                        </button>
                      )}
                      {issue.isNotified && onAcknowledgeIssue && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onAcknowledgeIssue(issue);
                          }}
                          title="Acknowledge and remove from your queue"
                          className="inline-flex items-center gap-1 min-h-[36px] sm:min-h-0 px-3 sm:px-2.5 py-1.5 sm:py-0.5 rounded-full text-xs font-medium border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-black hover:text-white hover:border-black dark:hover:bg-white dark:hover:text-[#0a0a0a] dark:hover:border-white active:scale-95 transition-[colors,transform] cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                          Acknowledge
                        </button>
                      )}
                      <span
                        title={
                          issue.createdAt != null
                            ? `Opened ${formatFullTimestamp(issue.createdAt)} · Updated ${formatFullTimestamp(issue.updatedAt)}`
                            : `Updated ${formatFullTimestamp(issue.updatedAt)}`
                        }
                        className="text-xs font-mono text-neutral-400 dark:text-neutral-400 shrink-0"
                      >
                        {formatTimestamp(issue.updatedAt)}
                      </span>
                    </div>
                  </div>

                  <p
                    dir="auto"
                    className={`text-[15px] leading-snug text-start ${
                      unread
                        ? "font-semibold text-neutral-950 dark:text-white"
                        : "font-normal text-neutral-600 dark:text-neutral-200"
                    }`}
                  >
                    {issue.title}
                  </p>

                  {issue.docExcerpt && (
                    <p
                      dir="auto"
                      className="mt-1.5 text-xs font-mono text-neutral-400 dark:text-neutral-400 truncate text-start"
                    >
                      &ldquo;{issue.docExcerpt}&rdquo;
                    </p>
                  )}
                </div>
              );
            })
          )}
          </div>
        </main>
      )}

      {/* Native mobile bottom tab bar for cross-project hub */}
      <nav
        aria-label="Workspace sections"
        className="sm:hidden shrink-0 border-t border-neutral-100 dark:border-neutral-800/80 bg-white/95 dark:bg-[#0a0a0a]/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)] select-none"
      >
        <div
          className={`grid ${projects.length > 0 ? "grid-cols-4" : "grid-cols-3"}`}
        >
          {(
            [
              {
                id: "highlights" as const,
                label: "Highlights",
                Icon: Sparkles,
                badge:
                  unseenHighlightsCount > 0
                    ? String(unseenHighlightsCount)
                    : null,
                hasDot: unseenHighlightsCount > 0,
                visible: true,
              },
              {
                id: "issues" as const,
                label: "Issues",
                Icon: CircleDot,
                badge: sorted.length > 0 ? String(sorted.length) : null,
                hasDot: unreadIssues.length > 0,
                visible: true,
              },
              {
                id: "projects" as const,
                label: "Projects",
                Icon: Layers,
                badge: projects.length > 0 ? String(projects.length) : null,
                hasDot: false,
                visible: projects.length > 0,
              },
              {
                id: "shared" as const,
                label: "Shared",
                Icon: Files,
                badge:
                  sharedFiles.length > 0 ? String(sharedFiles.length) : null,
                hasDot: false,
                visible: true,
              },
            ]
          )
            .filter((t) => t.visible)
            .map((t) => {
              const active = view === t.id;
              const Icon = t.Icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => onViewChange(t.id)}
                  className={`min-h-[54px] pt-1.5 pb-1 flex flex-col items-center justify-center gap-0.5 active:scale-95 transition-[colors,transform] cursor-pointer ${
                    active
                      ? "text-neutral-950 dark:text-white"
                      : "text-neutral-400 dark:text-neutral-500"
                  }`}
                >
                  <span className="relative inline-flex items-center justify-center">
                    <Icon
                      className="w-5 h-5"
                      strokeWidth={active ? 2.2 : 1.75}
                    />
                    {t.hasDot && (
                      <span
                        aria-hidden="true"
                        className="absolute -top-0.5 -left-1.5 w-2 h-2 rounded-full bg-blue-500 ring-2 ring-white dark:ring-[#0a0a0a]"
                      />
                    )}
                    {t.badge && (
                      <span
                        className={`absolute -top-1.5 -right-3.5 min-w-[16px] h-[16px] px-1 rounded-full font-mono text-[10px] leading-none inline-flex items-center justify-center tabular-nums ${
                          t.id === "issues"
                            ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a] font-medium"
                            : "bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300"
                        }`}
                      >
                        {t.badge}
                      </span>
                    )}
                  </span>
                  <span
                    className={`text-[11px] leading-tight ${
                      active ? "font-semibold" : "font-medium"
                    }`}
                  >
                    {t.label}
                  </span>
                </button>
              );
            })}
        </div>
      </nav>

      {snoozeTarget && onSnoozeIssue && (
        <SnoozeIssueModal
          issueNumber={snoozeTarget.number}
          issueTitle={snoozeTarget.title}
          onClose={() => setSnoozeTarget(null)}
          onSnooze={(snoozedUntil) =>
            onSnoozeIssue(snoozeTarget, snoozedUntil)
          }
        />
      )}
    </div>
  );
};
