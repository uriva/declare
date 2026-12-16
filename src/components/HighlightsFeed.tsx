import { useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  Compass,
  FileDiff,
  Flag,
  GitCommitHorizontal,
  Loader2,
  Megaphone,
  Plus,
  Sparkles,
  Trash2,
  TrendingDown,
  Wrench,
  X,
} from "lucide-react";
import type {
  DocVersion,
  HighlightFeedItem,
  HighlightKind,
  Issue,
  ProjectSummary,
} from "../types";
import { diffLines } from "../../worker/lib/diff";
import {
  formatFullTimestamp,
  formatTimestamp,
  formatUserHandle,
} from "../lib/format";
import {
  filterHighlightFeedItems,
  getAvailableHighlightFilters,
  groupFeedItemsByDay,
  HIGHLIGHT_BADGE_PRESETS,
  HIGHLIGHT_FILTER_LABELS,
  HIGHLIGHT_KIND_LABELS,
  HIGHLIGHT_KINDS,
  isMetricToneAlert,
  sanitizeHighlightLinkUrl,
  type HighlightFeedFilter,
} from "../lib/highlightsFeed";
import { buildIssuePath, type WorkspaceTab } from "../lib/urls";
import { DiffView } from "./DiffView";
import { Markdown } from "./Markdown";
import { ToolbarSearchInput } from "./ToolbarSearchInput";

export interface HighlightsFeedProps {
  mode: "project" | "unified";
  items: HighlightFeedItem[];
  projects?: ProjectSummary[];
  versions?: DocVersion[];
  issues?: Issue[];
  projectId?: string;
  projectSlug?: string;
  isKilled?: boolean;
  loading?: boolean;
  error?: string | null;
  hasMore?: boolean;
  loadingMore?: boolean;
  onRetry?: () => void;
  onLoadMore?: () => void;
  onOpenProject?: (projectId: string, tab?: WorkspaceTab) => void;
  onOpenIssue?: (
    projectId: string,
    projectSlug: string,
    issueNumber: number,
  ) => void;
  onPrefetchItem?: (item: HighlightFeedItem) => void;
  onCreateHighlight?: (input: {
    kind: HighlightKind;
    badge?: string | null;
    title: string;
    body?: string | null;
    linkUrl?: string | null;
  }) => Promise<void>;
  onDeleteHighlight?: (projectId: string, highlightId: string) => Promise<void>;
  onNewProject?: () => void;
}

const INITIAL_DIFF_LINES = 14;

const renderItemIcon = (item: HighlightFeedItem) => {
  const cls = "w-3 h-3 shrink-0";
  if (item.type === "doc_edit") return <FileDiff className={cls} />;
  switch (item.kind) {
    case "highlight":
      return <Sparkles className={cls} />;
    case "lowlight":
      return <TrendingDown className={cls} />;
    case "fix":
      return <Wrench className={cls} />;
    case "campaign":
      return <Megaphone className={cls} />;
    case "thesis":
      return <Compass className={cls} />;
    case "milestone":
      return <Flag className={cls} />;
    case "change":
      return <GitCommitHorizontal className={cls} />;
  }
};

const getBadgeClassName = (item: HighlightFeedItem): string => {
  if (item.kind === "lowlight") {
    return "bg-red-500/12 text-red-700 dark:bg-red-500/15 dark:text-red-300";
  }
  if (item.kind === "highlight" || item.kind === "milestone" || item.kind === "fix") {
    return "bg-neutral-900 text-white dark:bg-white dark:text-[#0a0a0a]";
  }
  return "bg-neutral-100 text-neutral-700 dark:bg-[#1d1d1d] dark:text-neutral-300";
};

const formatDisplayHost = (rawUrl: string): string => {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, "");
  } catch {
    return rawUrl;
  }
};

export const HighlightsFeed = ({
  mode,
  items,
  projects = [],
  versions,
  issues,
  projectId,
  isKilled = false,
  loading = false,
  error = null,
  hasMore = false,
  loadingMore = false,
  onRetry,
  onLoadMore,
  onOpenProject,
  onOpenIssue,
  onPrefetchItem,
  onCreateHighlight,
  onDeleteHighlight,
  onNewProject,
}: HighlightsFeedProps) => {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<HighlightFeedFilter>("all");
  const [projectFilter, setProjectFilter] = useState("");
  const [composerOpen, setComposerOpen] = useState(false);
  const [draftKind, setDraftKind] = useState<HighlightKind>("highlight");
  const [draftBadge, setDraftBadge] = useState("");
  const [draftTitle, setDraftTitle] = useState("");
  const [draftBody, setDraftBody] = useState("");
  const [draftLinkUrl, setDraftLinkUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [collapsedDiffIds, setCollapsedDiffIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [expandedDiffLineIds, setExpandedDiffLineIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [fullDiffItemIds, setFullDiffItemIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    setComposerOpen(false);
    setComposerError(null);
    setQuery("");
    setFilter("all");
  }, [projectId]);

  const availableFilters = useMemo(
    () => getAvailableHighlightFilters(items),
    [items],
  );

  useEffect(() => {
    if (filter !== "all" && !availableFilters.includes(filter)) {
      setFilter("all");
    }
  }, [filter, availableFilters]);

  const versionMap = useMemo(() => {
    if (!versions || versions.length === 0) return null;
    const sorted = [...versions].sort((a, b) => b.version - a.version);
    const map = new Map<number, DocVersion>();
    for (const v of sorted) map.set(v.version, v);
    return { sorted, map };
  }, [versions]);

  const filtered = useMemo(
    () =>
      filterHighlightFeedItems(items, {
        query,
        filter,
        projectId: mode === "unified" && projectFilter ? projectFilter : null,
      }),
    [items, query, filter, mode, projectFilter],
  );

  const dayGroups = useMemo(
    () => groupFeedItemsByDay(filtered, now),
    [filtered, now],
  );

  const presets = HIGHLIGHT_BADGE_PRESETS[draftKind] ?? [];
  const activeProjects = useMemo(
    () => projects.filter((p) => p.status !== "killed"),
    [projects],
  );

  const toggleSetMember = (
    setter: React.Dispatch<React.SetStateAction<Set<string>>>,
    id: string,
  ) => {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const resetComposer = () => {
    setDraftKind("highlight");
    setDraftBadge("");
    setDraftTitle("");
    setDraftBody("");
    setDraftLinkUrl("");
    setComposerError(null);
    setComposerOpen(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateHighlight || submitting) return;
    const title = draftTitle.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
    if (title.length < 3) {
      setComposerError("Enter a title of at least 3 characters.");
      return;
    }
    const rawLink = draftLinkUrl.trim();
    if (rawLink && !sanitizeHighlightLinkUrl(rawLink)) {
      setComposerError("Link URL must start with http:// or https://");
      return;
    }
    setSubmitting(true);
    setComposerError(null);
    try {
      await onCreateHighlight({
        kind: draftKind,
        badge: draftBadge.trim() || null,
        title,
        body: draftBody.trim() || null,
        linkUrl: rawLink || null,
      });
      resetComposer();
    } catch (err) {
      setComposerError(
        err instanceof Error ? err.message : "Could not post highlight.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (item: HighlightFeedItem) => {
    if (!onDeleteHighlight || !item.highlightId || deletingId) return;
    setDeletingId(item.highlightId);
    try {
      await onDeleteHighlight(item.projectId, item.highlightId);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-white dark:bg-[#0a0a0a]">
      {/* Toolbar */}
      <div className="border-b border-neutral-100 dark:border-neutral-800/80 shrink-0">
        <div className="max-w-3xl mx-auto px-3.5 sm:px-6 py-2.5 flex items-center justify-between gap-2 sm:gap-3 flex-wrap">
          <div className="flex items-center gap-2 min-w-0 flex-1 flex-wrap">
            <ToolbarSearchInput
              value={query}
              onChange={setQuery}
              placeholder="Search highlights… (/)"
              ariaLabel="Search highlights"
              className="flex-1 min-w-[140px] sm:flex-none"
            />

            {mode === "unified" && activeProjects.length > 1 && (
              <select
                aria-label="Filter highlights by project"
                value={projectFilter}
                onChange={(e) => setProjectFilter(e.target.value)}
                className="px-2.5 py-1 text-xs rounded-full bg-transparent border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:border-neutral-400 dark:hover:border-neutral-600 focus:outline-none cursor-pointer max-w-[170px] truncate"
              >
                <option value="" className="bg-white dark:bg-[#111111]">
                  All projects
                </option>
                {activeProjects.map((p) => (
                  <option
                    key={p.id}
                    value={p.id}
                    className="bg-white dark:bg-[#111111]"
                  >
                    {p.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          {mode === "project" && !isKilled && onCreateHighlight && (
            <button
              type="button"
              onClick={() => setComposerOpen((open) => !open)}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer shrink-0 ${
                composerOpen
                  ? "bg-neutral-100 text-neutral-900 dark:bg-neutral-800 dark:text-white"
                  : "bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90"
              }`}
            >
              {composerOpen ? (
                <>
                  <X className="w-3.5 h-3.5" />
                  <span>Close</span>
                </>
              ) : (
                <>
                  <Plus className="w-3.5 h-3.5" />
                  <span>Highlight</span>
                </>
              )}
            </button>
          )}
        </div>

        {availableFilters.length > 1 && (
          <div className="max-w-3xl mx-auto px-3.5 sm:px-6 pb-2.5 flex items-center gap-1 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setFilter("all")}
              className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer shrink-0 ${
                filter === "all"
                  ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                  : "text-neutral-500 hover:text-black hover:bg-neutral-100 dark:text-neutral-400 dark:hover:text-white dark:hover:bg-neutral-900"
              }`}
            >
              All
            </button>
            {availableFilters.map((bucket) => (
              <button
                key={bucket}
                type="button"
                onClick={() => setFilter(bucket)}
                className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer shrink-0 ${
                  filter === bucket
                    ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                    : "text-neutral-500 hover:text-black hover:bg-neutral-100 dark:text-neutral-400 dark:hover:text-white dark:hover:bg-neutral-900"
                }`}
              >
                {HIGHLIGHT_FILTER_LABELS[bucket]}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Scrollable feed */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden">
        <div className="max-w-3xl mx-auto px-3.5 sm:px-6 py-6 space-y-6">
          {/* Inline composer */}
          {mode === "project" && composerOpen && !isKilled && onCreateHighlight && (
            <form
              onSubmit={(e) => void handleSubmit(e)}
              className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-[#111111] p-4 space-y-3"
            >
              <div className="flex items-center gap-1 flex-wrap">
                {HIGHLIGHT_KINDS.map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => {
                      setDraftKind(kind);
                      setDraftBadge("");
                    }}
                    className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                      draftKind === kind
                        ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                        : "bg-white dark:bg-[#181818] border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white"
                    }`}
                  >
                    {HIGHLIGHT_KIND_LABELS[kind]}
                  </button>
                ))}
              </div>

              {presets.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  {presets.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() =>
                        setDraftBadge(draftBadge === preset ? "" : preset)
                      }
                      className={`px-2 py-0.5 rounded-md text-[11px] font-mono transition-colors cursor-pointer ${
                        draftBadge === preset
                          ? "bg-neutral-900 text-white dark:bg-white dark:text-[#0a0a0a]"
                          : "bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white"
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  placeholder="What happened?"
                  maxLength={200}
                  autoFocus
                  className="sm:col-span-2 px-3 py-2 text-sm bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 rounded-xl focus:outline-none focus:border-neutral-500 dark:focus:border-neutral-500"
                />
                <input
                  type="text"
                  value={draftBadge}
                  onChange={(e) => setDraftBadge(e.target.value)}
                  placeholder="Badge (optional)"
                  maxLength={36}
                  className="px-3 py-2 text-xs font-mono bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 rounded-xl focus:outline-none focus:border-neutral-500 dark:focus:border-neutral-500"
                />
              </div>

              <textarea
                value={draftBody}
                onChange={(e) => setDraftBody(e.target.value)}
                rows={2}
                placeholder="Context, numbers, or outcome (Markdown supported, optional)"
                maxLength={4000}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 rounded-xl resize-y focus:outline-none focus:border-neutral-500 dark:focus:border-neutral-500"
              />

              <div className="flex items-center justify-between gap-2 flex-wrap">
                <input
                  type="url"
                  value={draftLinkUrl}
                  onChange={(e) => setDraftLinkUrl(e.target.value)}
                  placeholder="https://… (optional link)"
                  maxLength={500}
                  className="flex-1 min-w-[180px] px-3 py-1.5 text-xs font-mono bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 rounded-xl focus:outline-none focus:border-neutral-500 dark:focus:border-neutral-500"
                />
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={resetComposer}
                    disabled={submitting}
                    className="px-3 py-1.5 text-xs text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting || draftTitle.trim().length < 3}
                    className="px-4 py-1.5 rounded-full text-xs font-medium bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 disabled:opacity-40 cursor-pointer"
                  >
                    {submitting ? "Posting…" : "Post highlight"}
                  </button>
                </div>
              </div>

              {composerError && (
                <p className="text-xs text-red-600 dark:text-red-400">
                  {composerError}
                </p>
              )}
            </form>
          )}

          {loading && items.length === 0 ? (
            <div className="py-16 flex items-center justify-center text-neutral-400 dark:text-neutral-500">
              <Loader2 className="w-5 h-5 animate-spin" />
            </div>
          ) : error && items.length === 0 ? (
            <div className="py-16 text-center space-y-3">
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
          ) : dayGroups.length === 0 ? (
            <div className="py-16 text-center space-y-3 text-sm text-neutral-400 dark:text-neutral-500">
              {query.trim() || filter !== "all" || projectFilter ? (
                <p>No matching highlights.</p>
              ) : (
                <>
                  <p>
                    {mode === "unified" && projects.length === 0
                      ? "No projects yet."
                      : "No highlights yet."}
                  </p>
                  {mode === "unified" && projects.length === 0 && onNewProject && (
                    <button
                      type="button"
                      onClick={onNewProject}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 cursor-pointer"
                    >
                      New project
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {mode === "project" && (
                    <div className="flex items-center justify-center gap-2 pt-1">
                      {!isKilled && onCreateHighlight && (
                        <button
                          type="button"
                          onClick={() => setComposerOpen(true)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add highlight
                        </button>
                      )}
                      {onOpenProject && projectId && (
                        <button
                          type="button"
                          onClick={() => onOpenProject(projectId, "doc")}
                          className="inline-flex items-center gap-1 px-3.5 py-1.5 text-xs font-medium rounded-full border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white cursor-pointer"
                        >
                          Open State
                        </button>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          ) : (
            dayGroups.map((group) => (
              <section key={group.dateKey} className="space-y-3">
                <h2 className="text-xs font-mono text-neutral-400 dark:text-neutral-500 px-0.5">
                  {group.label}
                </h2>
                <div className="space-y-3">
                  {group.items.map((item) => {
                    const diff = item.diff;
                    const hasDiff = Boolean(diff && diff.items.length > 0);
                    const isDiffCollapsed = collapsedDiffIds.has(item.id);
                    const isFullDiff = fullDiffItemIds.has(item.id);

                    let fullLines:
                      | ReturnType<typeof diffLines>
                      | null = null;
                    let canToggleFullDiff = false;
                    if (
                      mode === "project" &&
                      versionMap &&
                      item.type === "doc_edit" &&
                      item.docVersion != null
                    ) {
                      const targetVer = versionMap.map.get(item.docVersion);
                      const prevVer =
                        (diff?.fromVersion != null
                          ? versionMap.map.get(diff.fromVersion)
                          : null) ??
                        (targetVer
                          ? versionMap.sorted.find(
                              (v) => v.version < targetVer.version,
                            ) ?? null
                          : null);
                      if (targetVer && prevVer) {
                        canToggleFullDiff = true;
                        if (isFullDiff) {
                          fullLines = diffLines(
                            prevVer.content,
                            targetVer.content,
                          );
                        }
                      }
                    }

                    const baseItems = fullLines ?? diff?.items ?? [];
                    const isLineExpanded = expandedDiffLineIds.has(item.id);
                    const needsLineCollapse =
                      !isFullDiff && baseItems.length > INITIAL_DIFF_LINES;
                    const visibleDiffItems =
                      needsLineCollapse && !isLineExpanded
                        ? baseItems.slice(0, INITIAL_DIFF_LINES)
                        : baseItems;

                    const issueNumbers =
                      item.issueNumbers && item.issueNumbers.length > 0
                        ? item.issueNumbers
                        : item.issueNumber != null
                          ? [item.issueNumber]
                          : [];

                    const isAlertCard =
                      item.kind === "lowlight" || item.type === "issue_alert";

                    return (
                      <article
                        key={item.id}
                        onMouseEnter={() => onPrefetchItem?.(item)}
                        className={`rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] px-4 sm:px-5 py-4 space-y-2.5 ${
                          isAlertCard
                            ? "border-l-[3px] border-l-red-400/80 dark:border-l-red-500/70"
                            : ""
                        }`}
                      >
                        {/* Meta header */}
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2 text-xs font-mono text-neutral-400 dark:text-neutral-500 flex-wrap min-w-0">
                            {mode === "unified" && (
                              <button
                                type="button"
                                onClick={() => onOpenProject?.(item.projectId)}
                                className="px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800/90 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-200 dark:hover:bg-neutral-700 font-sans text-xs font-medium transition-colors cursor-pointer max-w-[180px] truncate"
                              >
                                {item.projectName}
                              </button>
                            )}

                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono leading-none ${getBadgeClassName(item)}`}
                            >
                              {renderItemIcon(item)}
                              <span>{item.badge}</span>
                            </span>

                            {item.docVersion != null && (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenProject?.(item.projectId, "doc")
                                }
                                title="Open State document"
                                className="text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white transition-colors cursor-pointer"
                              >
                                {diff?.fromVersion != null
                                  ? `v${diff.fromVersion} → v${item.docVersion}`
                                  : `v${item.docVersion}`}
                              </button>
                            )}

                            {hasDiff && diff && (
                              <span className="inline-flex items-center gap-1.5">
                                {diff.added > 0 && (
                                  <span className="text-emerald-600 dark:text-emerald-400">
                                    +{diff.added}
                                  </span>
                                )}
                                {diff.removed > 0 && (
                                  <span className="text-red-600 dark:text-red-400">
                                    −{diff.removed}
                                  </span>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    toggleSetMember(
                                      setCollapsedDiffIds,
                                      item.id,
                                    )
                                  }
                                  className="text-neutral-400 hover:text-black dark:text-neutral-500 dark:hover:text-white transition-colors cursor-pointer"
                                >
                                  {isDiffCollapsed ? "Show diff" : "Hide diff"}
                                </button>
                              </span>
                            )}

                            {issueNumbers.map((num) => (
                              <a
                                key={num}
                                href={buildIssuePath(item.projectSlug, num)}
                                onClick={(e) => {
                                  if (
                                    !e.metaKey &&
                                    !e.ctrlKey &&
                                    !e.shiftKey &&
                                    !e.altKey
                                  ) {
                                    e.preventDefault();
                                    onOpenIssue?.(
                                      item.projectId,
                                      item.projectSlug,
                                      num,
                                    );
                                  }
                                }}
                                className="text-neutral-600 hover:text-black dark:text-neutral-300 dark:hover:text-white hover:underline cursor-pointer"
                              >
                                #{num}
                              </a>
                            ))}

                            <span
                              title={item.author}
                              className="truncate max-w-[140px]"
                            >
                              {formatUserHandle(item.author)}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              title={formatFullTimestamp(item.timestamp)}
                              className="text-xs font-mono text-neutral-400 dark:text-neutral-500"
                            >
                              {formatTimestamp(item.timestamp, now)}
                            </span>
                            {item.canDelete &&
                              item.highlightId &&
                              onDeleteHighlight && (
                                <button
                                  type="button"
                                  disabled={deletingId === item.highlightId}
                                  onClick={() => void handleDelete(item)}
                                  title="Delete highlight"
                                  aria-label="Delete highlight"
                                  className="p-1 rounded-full text-neutral-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer disabled:opacity-40"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                          </div>
                        </div>

                        {/* Title */}
                        <p
                          dir="auto"
                          className="text-[15px] font-medium text-neutral-950 dark:text-white leading-snug text-start [overflow-wrap:anywhere]"
                        >
                          {item.title}
                        </p>

                        {/* Optional metric callout */}
                        {item.metric && (
                          <div className="inline-flex items-center flex-wrap gap-2 px-3 py-1.5 rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#161616] text-xs font-mono">
                            <span className="text-neutral-500 dark:text-neutral-400">
                              {item.metric.label}
                            </span>
                            <span className="font-semibold text-neutral-950 dark:text-white">
                              {item.metric.before
                                ? `${item.metric.before} → ${item.metric.after}`
                                : item.metric.after}
                            </span>
                            {item.metric.delta && (
                              <span
                                className={
                                  isMetricToneAlert(item.metric)
                                    ? "text-red-600 dark:text-red-400"
                                    : "text-emerald-600 dark:text-emerald-400"
                                }
                              >
                                {item.metric.delta}
                              </span>
                            )}
                          </div>
                        )}

                        {/* Optional Markdown body */}
                        {item.body && (
                          <div className="text-neutral-600 dark:text-neutral-300">
                            <Markdown
                              content={item.body}
                              size="compact"
                              projectId={item.projectId}
                              projectSlug={item.projectSlug}
                              issues={mode === "project" ? issues : undefined}
                              onOpenIssueNumber={
                                onOpenIssue
                                  ? (num) =>
                                      onOpenIssue(
                                        item.projectId,
                                        item.projectSlug,
                                        num,
                                      )
                                  : undefined
                              }
                            />
                          </div>
                        )}

                        {/* Optional parallel threads */}
                        {item.threads && item.threads.length > 0 && (
                          <div className="flex items-center flex-wrap gap-1.5">
                            {item.threads.map((thread) => (
                              <span
                                key={thread}
                                className="px-2 py-0.5 rounded-md bg-neutral-100 dark:bg-neutral-800 text-[11px] font-mono text-neutral-600 dark:text-neutral-300"
                              >
                                {thread}
                              </span>
                            ))}
                          </div>
                        )}

                        {/* Optional external link */}
                        {item.linkUrl && (
                          <div>
                            <a
                              href={item.linkUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-neutral-200 dark:border-neutral-800 text-xs font-mono text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors"
                            >
                              <span>
                                {item.linkLabel ||
                                  formatDisplayHost(item.linkUrl)}
                              </span>
                              <ArrowUpRight className="w-3 h-3 shrink-0" />
                            </a>
                          </div>
                        )}

                        {/* Inline compact State diff */}
                        {hasDiff && diff && !isDiffCollapsed && (
                          <div className="rounded-xl border border-neutral-200/80 dark:border-neutral-800/90 bg-neutral-50/50 dark:bg-[#0c0c0c] overflow-hidden">
                            <div className="p-3 overflow-x-auto max-h-[45vh] overflow-y-auto">
                              <DiffView items={visibleDiffItems} size="xs" />
                            </div>
                            {(needsLineCollapse ||
                              canToggleFullDiff ||
                              (mode === "unified" && diff.truncated)) && (
                              <div className="px-3 py-1.5 border-t border-neutral-200/70 dark:border-neutral-800/80 bg-neutral-50/80 dark:bg-[#121212] flex items-center justify-between gap-2 text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                                <div className="flex items-center gap-3">
                                  {needsLineCollapse && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        toggleSetMember(
                                          setExpandedDiffLineIds,
                                          item.id,
                                        )
                                      }
                                      className="hover:text-black dark:hover:text-white cursor-pointer"
                                    >
                                      {isLineExpanded
                                        ? "Collapse"
                                        : `Show all ${baseItems.length} lines`}
                                    </button>
                                  )}
                                  {canToggleFullDiff && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        toggleSetMember(
                                          setFullDiffItemIds,
                                          item.id,
                                        )
                                      }
                                      className="hover:text-black dark:hover:text-white cursor-pointer"
                                    >
                                      {isFullDiff ? "Compact" : "Full diff"}
                                    </button>
                                  )}
                                </div>
                                {mode === "unified" &&
                                  diff.truncated &&
                                  onOpenProject && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onOpenProject(
                                          item.projectId,
                                          "highlights",
                                        )
                                      }
                                      className="hover:text-black dark:hover:text-white cursor-pointer inline-flex items-center gap-1"
                                    >
                                      <span>Open in project</span>
                                      <ArrowUpRight className="w-3 h-3" />
                                    </button>
                                  )}
                              </div>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              </section>
            ))
          )}

          {mode === "unified" && hasMore && onLoadMore && (
            <div className="pt-2 flex justify-center">
              <button
                type="button"
                disabled={loadingMore}
                onClick={onLoadMore}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors cursor-pointer disabled:opacity-40"
              >
                {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{loadingMore ? "Loading…" : "Load more"}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
