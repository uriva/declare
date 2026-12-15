import { useMemo, useState } from "react";
import { ArrowUpRight, Check, Link2, MessageSquare } from "lucide-react";
import type { AssignedIssueSummary } from "../types";
import { sortAssignedIssues } from "../lib/assignedIssues";
import { formatFullTimestamp, formatTimestamp } from "../lib/format";
import {
  getTagBadgePresentation,
  resolveIssueTag,
  type ResolvedIssueTag,
} from "../lib/issueTag";
import { buildIssuePath, buildIssueUrl } from "../lib/urls";

interface AssignedIssuesPageProps {
  issues: AssignedIssueSummary[];
  projectsCount: number;
  activeProjectsCount: number;
  shortcutLabel: string;
  onOpenIssue: (issue: AssignedIssueSummary) => void;
  onOpenProject: (projectId: string) => void;
  onPrefetchIssue?: (issue: AssignedIssueSummary) => void;
  onCopyLink: (issue: AssignedIssueSummary) => void;
  onMarkAllRead: (issues: AssignedIssueSummary[]) => void;
  onNewProject: () => void;
  onOpenBroadcast: () => void;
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
  issues,
  projectsCount,
  activeProjectsCount,
  shortcutLabel,
  onOpenIssue,
  onOpenProject,
  onPrefetchIssue,
  onCopyLink,
  onMarkAllRead,
  onNewProject,
  onOpenBroadcast,
}: AssignedIssuesPageProps) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const sorted = useMemo(() => sortAssignedIssues(issues), [issues]);
  const unreadIssues = useMemo(
    () => sorted.filter((issue) => issue.isUnread),
    [sorted],
  );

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
      {/* Sub-header */}
      <div className="border-b border-neutral-100 dark:border-neutral-800/80 shrink-0">
        <div className="max-w-3xl mx-auto px-3.5 sm:px-6 py-3 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2 min-w-0">
            {unreadIssues.length > 0 && (
              <span
                aria-hidden="true"
                className="w-2 h-2 rounded-full bg-blue-500 shrink-0"
              />
            )}
            <h1 className="text-sm font-medium text-neutral-950 dark:text-white truncate">
              Assigned to you
            </h1>
            <span className="font-mono text-xs text-neutral-400 dark:text-neutral-500 tabular-nums shrink-0">
              {sorted.length}
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {unreadIssues.length > 0 && (
              <button
                type="button"
                onClick={() => onMarkAllRead(unreadIssues)}
                className="text-xs text-neutral-400 hover:text-black dark:text-neutral-500 dark:hover:text-white transition-colors cursor-pointer shrink-0"
              >
                Mark all read
              </button>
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

      {/* Assigned issues list */}
      <main className="flex-1 overflow-y-auto">
        <div className="max-w-3xl mx-auto px-3.5 sm:px-6 py-6 space-y-3">
          {sorted.length === 0 ? (
            <div className="text-center py-16 px-4 space-y-3 text-sm text-neutral-400 dark:text-neutral-500">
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
                  className={`rounded-2xl border border-neutral-300 dark:border-neutral-700 border-l-[3px] border-l-black dark:border-l-white hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors cursor-pointer px-4 sm:px-5 py-4 ${
                    unread
                      ? "bg-white dark:bg-[#111111]"
                      : "bg-neutral-50/50 dark:bg-[#0d0d0d]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5 flex-wrap">
                    <div className="flex items-center gap-2 text-xs font-mono text-neutral-400 dark:text-neutral-500 flex-wrap min-w-0">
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
                        className="px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800/90 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-200 dark:hover:bg-neutral-700 font-sans text-xs font-medium transition-colors cursor-pointer max-w-[200px] truncate"
                      >
                        {issue.projectName}
                      </button>
                      <span
                        className={
                          unread
                            ? "text-neutral-700 dark:text-neutral-300 font-medium"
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
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 -mx-0.5 rounded-md text-neutral-400 hover:text-black hover:bg-neutral-200/70 dark:text-neutral-500 dark:hover:text-white dark:hover:bg-neutral-800 transition-colors cursor-pointer"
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
                    </div>

                    <span
                      title={
                        issue.createdAt != null
                          ? `Opened ${formatFullTimestamp(issue.createdAt)} · Updated ${formatFullTimestamp(issue.updatedAt)}`
                          : `Updated ${formatFullTimestamp(issue.updatedAt)}`
                      }
                      className="text-xs font-mono text-neutral-400 dark:text-neutral-500 shrink-0"
                    >
                      {formatTimestamp(issue.updatedAt)}
                    </span>
                  </div>

                  <p
                    dir="auto"
                    className={`text-[15px] leading-snug text-start ${
                      unread
                        ? "font-semibold text-neutral-950 dark:text-white"
                        : "font-normal text-neutral-600 dark:text-neutral-400"
                    }`}
                  >
                    {issue.title}
                  </p>

                  {issue.docExcerpt && (
                    <p
                      dir="auto"
                      className="mt-1.5 text-xs font-mono text-neutral-400 dark:text-neutral-500 truncate text-start"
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
    </div>
  );
};
