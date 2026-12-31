import { useEffect, useMemo, useRef, useState } from "react";
import { FileText } from "lucide-react";
import type { DocVersion, Issue, SharedFile } from "../types";
import {
  parseDocGraph,
  resolveDocPage,
  searchDocGraph,
  type DocPage,
} from "../lib/docGraph";
import { formatUserHandle } from "../lib/format";
import { isAssignedToOwner } from "../lib/issues";
import { getDocPillPresentation, resolveIssueTag } from "../lib/issueTag";
import { buildIssuePath } from "../lib/urls";
import { getKnowledgeBaseSubPages } from "./DocumentPane";
import { Markdown } from "./Markdown";
import { MediaGalleryProvider } from "./MediaBlock";
import { ToolbarSearchInput } from "./ToolbarSearchInput";

interface KnowledgePaneProps {
  projectId: string;
  projectSlug: string;
  viewerEmail: string | null;
  versions: DocVersion[];
  issues: Issue[];
  activePageId?: string | null;
  onSelectPageId?: (pageId: string | null, push?: boolean) => void;
  onOpenDashboard?: () => void;
  onOpenIssueNumber: (issueNumber: number) => void;
  sharedFiles?: SharedFile[];
  onOpenSharedFile?: (sharedFileId: string) => void;
}

export const KnowledgePane = ({
  projectId,
  projectSlug,
  viewerEmail,
  versions,
  issues,
  activePageId = null,
  onSelectPageId,
  onOpenDashboard,
  onOpenIssueNumber,
  sharedFiles = [],
  onOpenSharedFile,
}: KnowledgePaneProps) => {
  const latestContent = versions[0]?.content ?? "";
  const openIssues = useMemo(
    () => issues.filter((i) => i.status === "open"),
    [issues],
  );
  const graph = useMemo(
    () => parseDocGraph(latestContent, openIssues),
    [latestContent, openIssues],
  );
  const subPages = useMemo(() => getKnowledgeBaseSubPages(graph), [graph]);

  const [searchQuery, setSearchQuery] = useState("");
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const activePage = useMemo(() => {
    if (activePageId) {
      const resolved = resolveDocPage(graph, activePageId);
      if (resolved && !resolved.isHome) return resolved;
    }
    return subPages[0] ?? null;
  }, [graph, activePageId, subPages]);

  useEffect(() => {
    setSearchQuery("");
  }, [projectId]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [activePage?.id]);

  const navigateToPage = (page: DocPage, push = true) => {
    setSearchQuery("");
    if (page.isHome) {
      onOpenDashboard?.();
      return;
    }
    onSelectPageId?.(page.id, push);
  };

  const handleDocLinkJump = (target: string) => {
    const page = resolveDocPage(graph, target);
    if (!page) return;
    navigateToPage(page, true);
  };

  const searchResults = useMemo(() => {
    if (!searchQuery.trim()) return null;
    const raw = searchDocGraph(graph, searchQuery);
    const matches = raw.matches.filter((m) => !m.page.isHome);
    return { matches, matchCount: matches.length };
  }, [graph, searchQuery]);

  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#0a0a0a]">
      {/* Toolbar */}
      <div className="border-b border-neutral-100 dark:border-neutral-800/80 shrink-0">
        <div className="max-w-3xl mx-auto px-3.5 sm:px-6 min-h-[52px] py-2.5 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
            <ToolbarSearchInput
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="Search knowledge… (/)"
              ariaLabel="Search knowledge base"
              className="flex-1 min-w-0 sm:flex-none"
            />
          </div>
        </div>
      </div>

      {/* Body */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto overflow-x-hidden overscroll-y-contain"
      >
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-5 sm:py-6 min-w-0">
          {searchResults ? (
            searchResults.matchCount === 0 ? (
              <div className="py-10 text-center text-sm text-neutral-400 dark:text-neutral-500">
                No matches for &ldquo;{searchQuery.trim()}&rdquo;.
              </div>
            ) : (
              <div className="space-y-2.5">
                {searchResults.matches.map(({ page, snippet }) => (
                  <button
                    key={page.id}
                    type="button"
                    onClick={() => navigateToPage(page, true)}
                    className="w-full text-left rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-[#111111] hover:border-neutral-400 dark:hover:border-neutral-600 px-4 py-3.5 space-y-1.5 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-neutral-950 dark:text-white truncate">
                        {page.title || "Untitled"}
                      </span>
                      {page.issues.length > 0 && (
                        <span className="text-[11px] font-mono text-neutral-400 dark:text-neutral-500 shrink-0">
                          {page.issues.map((i) => `#${i.number}`).join(" ")}
                        </span>
                      )}
                    </div>
                    {snippet && (
                      <p className="text-xs text-neutral-600 dark:text-neutral-400 line-clamp-2 leading-relaxed">
                        {snippet}
                      </p>
                    )}
                  </button>
                ))}
              </div>
            )
          ) : subPages.length === 0 ? (
            <div className="py-14 text-center space-y-1.5">
              <p className="text-sm font-medium text-neutral-700 dark:text-neutral-300">
                No knowledge pages yet.
              </p>
              <p className="text-xs text-neutral-400 dark:text-neutral-500">
                Project overview, goals, constraints, and strategy live here.
              </p>
            </div>
          ) : (
            <>
              <nav
                aria-label="Knowledge pages"
                className="flex items-center flex-wrap gap-1.5 mb-5"
              >
                {subPages.map((page) => {
                  const isActive = activePage?.id === page.id;
                  return (
                    <button
                      key={page.id}
                      type="button"
                      aria-current={isActive ? "page" : undefined}
                      onClick={() => navigateToPage(page, true)}
                      className={`px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                        isActive
                          ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                          : "border border-neutral-200 dark:border-neutral-800 text-neutral-600 hover:text-black hover:border-neutral-400 dark:text-neutral-300 dark:hover:text-white dark:hover:border-neutral-600"
                      }`}
                    >
                      {page.title || "Untitled"}
                    </button>
                  );
                })}
              </nav>

              {activePage && (
                <article
                  key={activePage.id}
                  id={`knowledge-section-${activePage.id}`}
                  className="min-w-0 space-y-4"
                >
                  {(activePage.title || activePage.issues.length > 0) && (
                    <div className="flex items-baseline justify-between gap-4">
                      {activePage.title && (
                        <h1 className="text-2xl font-semibold tracking-tight text-neutral-950 dark:text-white leading-tight">
                          {activePage.title}
                        </h1>
                      )}
                      {activePage.issues.length > 0 && (
                        <div className="flex items-center flex-wrap gap-1.5 shrink-0">
                          {activePage.issues.map((issue) => {
                            const assignedToMe = isAssignedToOwner(
                              issue,
                              viewerEmail,
                            );
                            const tag = resolveIssueTag(issue);
                            const pill = getDocPillPresentation(
                              tag,
                              assignedToMe,
                            );
                            return (
                              <a
                                key={issue.id}
                                href={buildIssuePath(projectSlug, issue.number)}
                                onClick={(e) => {
                                  if (
                                    !e.metaKey &&
                                    !e.ctrlKey &&
                                    !e.shiftKey &&
                                    !e.altKey
                                  ) {
                                    e.preventDefault();
                                    onOpenIssueNumber(issue.number);
                                  }
                                }}
                                title={`#${issue.number}${tag ? ` · ${tag.label}` : ""}${issue.isUnread ? " · unread" : ""} (${assignedToMe ? "assigned to you" : formatUserHandle(issue.assigneeLabel)}): ${issue.title}`}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-xs font-mono rounded-full hover:opacity-80 transition-opacity ${pill.className}`}
                                style={pill.style}
                              >
                                {issue.isUnread && (
                                  <span
                                    aria-hidden="true"
                                    className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0"
                                  />
                                )}
                                #{issue.number}
                              </a>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {activePage.bodyMarkdown && (
                    <MediaGalleryProvider resetKey={activePage.id}>
                      <Markdown
                        content={activePage.bodyMarkdown}
                        size="doc"
                        projectId={projectId}
                        projectSlug={projectSlug}
                        issues={issues}
                        onOpenIssueNumber={onOpenIssueNumber}
                        onDocLinkClick={handleDocLinkJump}
                        canResolveDocLink={(target) =>
                          Boolean(resolveDocPage(graph, target))
                        }
                      />
                    </MediaGalleryProvider>
                  )}
                </article>
              )}
            </>
          )}

          {!searchResults && sharedFiles.length > 0 && (
            <div className="mt-8 pt-4 border-t border-neutral-100 dark:border-neutral-800/80 flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-mono uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
                Shared
              </span>
              {sharedFiles.map((sf) => (
                <button
                  key={sf.id}
                  type="button"
                  onClick={() => onOpenSharedFile?.(sf.id)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-black hover:border-neutral-400 dark:hover:text-white dark:hover:border-neutral-600 transition-colors cursor-pointer"
                >
                  <FileText className="w-3 h-3 opacity-60 shrink-0" />
                  <span>{sf.title}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
