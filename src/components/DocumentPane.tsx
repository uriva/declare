import { useEffect, useMemo, useRef, useState } from "react";
import { History, Pencil, X } from "lucide-react";
import type {
  DocVersion,
  Issue,
  ProjectStatus,
  ScheduledWakeup,
} from "../types";
import {
  compactDiffLines,
  diffLines,
  hasConflictMarkers,
  mergeThreeWay,
} from "../../worker/lib/diff";
import { isStarterDocContent, parseDocGraph, resolveDocPage } from "../lib/docGraph";
import { isClaireAuthor, resolveLiveClaireDiff } from "../lib/liveDocDiff";
import {
  formatFullTimestamp,
  formatTimestamp,
  formatUserHandle,
} from "../lib/format";
import { isAssignedToOwner } from "../lib/issues";
import { getDocPillPresentation, resolveIssueTag } from "../lib/issueTag";
import { buildIssuePath } from "../lib/urls";
import { DiffView } from "./DiffView";
import { Markdown } from "./Markdown";
import { NextWakeupBadge } from "./NextWakeupBadge";
import { ToolbarSearchInput } from "./ToolbarSearchInput";
import { VoiceInputButton } from "./VoiceInputButton";

interface DocumentPaneProps {
  projectId: string;
  projectSlug: string;
  projectStatus: ProjectStatus;
  viewerEmail: string | null;
  versions: DocVersion[];
  issues: Issue[];
  upcomingWakeups: ScheduledWakeup[];
  isClaireActive: boolean;
  now: number;
  draft: string;
  draftBaseVersion: number | null;
  conflictNotice: string | null;
  onDraftChange: (next: string) => void;
  onDraftBaseVersionChange: (version: number | null) => void;
  onConflictNoticeChange: (notice: string | null) => void;
  isKilled: boolean;
  onCommit: (content: string) => Promise<"saved" | "conflict">;
  onOpenIssueNumber: (issueNumber: number) => void;
  onWakeClaire: () => void;
}

export const DocumentPane = ({
  projectId,
  projectSlug,
  projectStatus,
  viewerEmail,
  versions,
  issues,
  upcomingWakeups,
  isClaireActive,
  now,
  draft,
  draftBaseVersion,
  conflictNotice,
  onDraftChange,
  onDraftBaseVersionChange,
  onConflictNoticeChange,
  isKilled,
  onCommit,
  onOpenIssueNumber,
  onWakeClaire,
}: DocumentPaneProps) => {
  const latest = versions[0];
  const latestContent = latest?.content ?? "";
  const isStarterOnly =
    versions.length <= 1 && isStarterDocContent(latestContent);
  const isDraftStarter = isStarterDocContent(draft);

  const openIssues = useMemo(
    () => issues.filter((i) => i.status === "open"),
    [issues],
  );
  const graph = useMemo(
    () => parseDocGraph(latestContent, openIssues),
    [latestContent, openIssues],
  );

  const [mode, setMode] = useState<"view" | "edit">(
    isStarterOnly && !isKilled ? "edit" : "view",
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [committing, setCommitting] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [selectedVerIdx, setSelectedVerIdx] = useState(0);
  const [liveDiffBaseVersion, setLiveDiffBaseVersion] = useState<number | null>(
    null,
  );
  const [dismissedLiveDiffVersion, setDismissedLiveDiffVersion] = useState<
    number | null
  >(null);
  const [showFullLiveDiff, setShowFullLiveDiff] = useState(false);
  const prevSeenVersionRef = useRef<{ projectId: string; version: number } | null>(
    latest ? { projectId, version: latest.version } : null,
  );
  const editorTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const focusEditorAtEnd = () => {
    const el = editorTextareaRef.current;
    if (!el) return;
    el.focus();
    const end = el.value.length;
    try {
      el.setSelectionRange(end, end);
    } catch {
      // ignore inputs that do not support setSelectionRange
    }
  };

  useEffect(() => {
    setMode(isStarterOnly && !isKilled ? "edit" : "view");
    setSearchQuery("");
    setLiveDiffBaseVersion(null);
    setDismissedLiveDiffVersion(null);
    setShowFullLiveDiff(false);
    prevSeenVersionRef.current = latest
      ? { projectId, version: latest.version }
      : null;
  }, [projectId]);

  // Capture live Claire document commits as they arrive while viewing the project
  useEffect(() => {
    if (!latest) return;
    const prev = prevSeenVersionRef.current;
    if (prev && prev.projectId === projectId && latest.version > prev.version) {
      if (isClaireAuthor(latest.author)) {
        setLiveDiffBaseVersion((existing) => existing ?? prev.version);
        setDismissedLiveDiffVersion(null);
      } else {
        setLiveDiffBaseVersion(null);
      }
    }
    prevSeenVersionRef.current = { projectId, version: latest.version };
  }, [projectId, latest?.version, latest?.author]);

  const liveDiff = useMemo(
    () =>
      resolveLiveClaireDiff({
        versions,
        baselineVersionNumber: liveDiffBaseVersion,
        dismissedAtVersion: dismissedLiveDiffVersion,
        isClaireActive,
        now,
      }),
    [
      versions,
      liveDiffBaseVersion,
      dismissedLiveDiffVersion,
      isClaireActive,
      now,
    ],
  );

  const liveDiffLineCount = liveDiff
    ? liveDiff.latestVersion.content.split("\n").length
    : 0;
  const liveDiffIsLong = liveDiffLineCount > 40;
  const liveDiffItems = useMemo(() => {
    if (!liveDiff) return [];
    if (!liveDiffIsLong || showFullLiveDiff) {
      return diffLines(
        liveDiff.baseVersion.content,
        liveDiff.latestVersion.content,
      );
    }
    return compactDiffLines(
      liveDiff.baseVersion.content,
      liveDiff.latestVersion.content,
      3,
    );
  }, [liveDiff, liveDiffIsLong, showFullLiveDiff]);

  const isDirty = latest ? draft !== latest.content : draft.trim().length > 0;
  const hasNewerVersion =
    Boolean(latest) &&
    draftBaseVersion != null &&
    latest.version > draftBaseVersion;
  const unresolvedConflicts = hasConflictMarkers(draft);

  const handleMergeNow = () => {
    if (!latest || draftBaseVersion == null) return;
    const baseDoc = versions.find((v) => v.version === draftBaseVersion);
    if (!baseDoc) {
      onConflictNoticeChange(
        `Could not locate v${draftBaseVersion} locally. Click Save to merge on the server.`,
      );
      return;
    }
    const result = mergeThreeWay(baseDoc.content, latest.content, draft, {
      oursLabel: "Your draft",
      theirsLabel: `v${latest.version} (${formatUserHandle(latest.author)})`,
    });
    onDraftChange(result.merged);
    onDraftBaseVersionChange(latest.version);
    if (result.hasConflicts) {
      onConflictNoticeChange(
        `Merged with v${latest.version} (${formatUserHandle(latest.author)}) — resolve ${result.conflictCount} conflict${result.conflictCount === 1 ? "" : "s"} before saving.`,
      );
    } else {
      onConflictNoticeChange(null);
    }
  };

  const handleCommit = async () => {
    if (!isDirty || committing || unresolvedConflicts) return;
    setCommitting(true);
    try {
      const outcome = await onCommit(draft);
      if (outcome === "saved") {
        setMode("view");
      }
    } finally {
      setCommitting(false);
    }
  };

  const handleDocLinkJump = (target: string) => {
    const page = resolveDocPage(graph, target);
    if (!page) return;
    const el = document.getElementById(`doc-section-${page.id}`);
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const visiblePages = useMemo(() => {
    const tokens = searchQuery
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    if (tokens.length === 0) return graph.pages;
    return graph.pages.filter((page) => {
      const haystack = `${page.title} ${page.bodyMarkdown} ${page.issues
        .map((i) => `#${i.number} ${i.title}`)
        .join(" ")}`.toLowerCase();
      return tokens.every((tok) => haystack.includes(tok));
    });
  }, [graph.pages, searchQuery]);

  const selectedVersion = versions[selectedVerIdx] ?? latest;
  const previousVersion = versions[selectedVerIdx + 1] ?? null;

  const activeMode = isKilled ? "view" : mode;
  const showStarterFrame = isStarterOnly || isDraftStarter;
  const showHeadingGhostPrompt = isDraftStarter && draft.trim().length > 0;

  useEffect(() => {
    if (activeMode !== "edit" || isKilled) return;
    if (!isStarterDocContent(draftRef.current)) return;
    const raf = requestAnimationFrame(() => {
      focusEditorAtEnd();
    });
    return () => cancelAnimationFrame(raf);
  }, [projectId, activeMode, isKilled]);

  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#0a0a0a]">
      {/* Toolbar */}
      <div className="border-b border-neutral-100 dark:border-neutral-800/80 shrink-0">
        <div className="max-w-3xl mx-auto px-3.5 sm:px-6 min-h-[52px] py-2.5 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
            {activeMode === "view" && (
              <ToolbarSearchInput
                value={searchQuery}
                onChange={setSearchQuery}
                placeholder="Search… (/)"
                ariaLabel="Search state"
                className="flex-1 min-w-0 sm:flex-none"
              />
            )}
            {isDirty && (
              <span className="text-xs font-mono text-neutral-500 dark:text-neutral-400 shrink-0">
                edited
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              onClick={() => setShowHistory(true)}
              className="inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1 text-xs text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white rounded-full transition-colors cursor-pointer"
              title="Version history"
            >
              <History className="w-3.5 h-3.5" />
              {versions.length}
            </button>

            {!isKilled && (
              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-neutral-100 dark:bg-[#161616]">
                <button
                  onClick={() => setMode("view")}
                  className={`px-2.5 sm:px-3 py-1 text-xs font-medium rounded-full transition-colors cursor-pointer ${
                    activeMode === "view"
                      ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                      : "text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white"
                  }`}
                >
                  View
                </button>
                <button
                  onClick={() => setMode("edit")}
                  className={`px-2.5 sm:px-3 py-1 text-xs font-medium rounded-full transition-colors cursor-pointer ${
                    activeMode === "edit"
                      ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                      : "text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white"
                  }`}
                >
                  Edit
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Body */}
      {activeMode === "edit" && !isKilled ? (
        <div className="flex-1 flex flex-col min-h-0">
          {(conflictNotice || unresolvedConflicts || hasNewerVersion) && (
            <div className="border-b border-amber-200 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/30 shrink-0">
              <div className="max-w-3xl mx-auto px-6 py-2.5 flex items-center justify-between gap-3 text-xs">
                <span className="text-amber-900 dark:text-amber-200">
                  {unresolvedConflicts
                    ? conflictNotice ||
                      "Resolve the <<<<<<< / ======= / >>>>>>> conflict markers below before saving."
                    : conflictNotice
                      ? conflictNotice
                      : `v${latest?.version} was saved by ${formatUserHandle(latest?.author ?? "")} while you were editing. Saving will automatically merge your changes.`}
                </span>
                {hasNewerVersion && !unresolvedConflicts && (
                  <button
                    type="button"
                    onClick={handleMergeNow}
                    className="px-3 py-1 rounded-full bg-amber-900 text-white dark:bg-amber-200 dark:text-amber-950 font-medium shrink-0 hover:opacity-90 cursor-pointer"
                  >
                    Merge now
                  </button>
                )}
              </div>
            </div>
          )}
          <div className="flex-1 min-h-0 flex justify-center">
            <div
              data-tour="doc-canvas"
              className={`w-full max-w-3xl h-full flex flex-col min-h-0 ${
                showStarterFrame ? "px-4 sm:px-6 pt-5 pb-4 gap-3" : ""
              }`}
            >
              {isStarterOnly && (
                <div
                  onClick={focusEditorAtEnd}
                  className="flex items-start gap-2.5 px-4 py-3 rounded-xl bg-neutral-100/80 dark:bg-[#151515] border border-neutral-200 dark:border-neutral-800 cursor-text shrink-0"
                >
                  <Pencil className="w-4 h-4 mt-0.5 text-neutral-700 dark:text-neutral-200 shrink-0" />
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-sm font-medium text-neutral-950 dark:text-white">
                      {isDraftStarter
                        ? "Start writing your project below"
                        : "Ready when you are"}
                    </p>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                      {isDraftStarter ? (
                        <>
                          Describe what you&apos;re building, your{" "}
                          <span className="font-mono text-neutral-700 dark:text-neutral-300">
                            # Goals
                          </span>
                          , and{" "}
                          <span className="font-mono text-neutral-700 dark:text-neutral-300">
                            # Constraints
                          </span>{" "}
                          — or click the mic to dictate. Save when ready so
                          Claire can start.
                        </>
                      ) : (
                        <>
                          Keep editing, then click Save v
                          {(latest?.version ?? 0) + 1} below to hand this to
                          Claire.
                        </>
                      )}
                    </p>
                  </div>
                </div>
              )}

              <div
                className={`relative flex-1 min-h-0 flex flex-col transition-colors ${
                  isDraftStarter
                    ? "rounded-2xl border-2 border-dashed border-neutral-300 dark:border-neutral-700 bg-neutral-50/40 dark:bg-[#111111]/60 focus-within:border-solid focus-within:border-neutral-900 dark:focus-within:border-neutral-200 focus-within:bg-white dark:focus-within:bg-[#0d0d0d]"
                    : isStarterOnly
                      ? "rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0d0d0d] focus-within:border-neutral-900 dark:focus-within:border-neutral-300"
                      : ""
                }`}
              >
                {showHeadingGhostPrompt && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 px-6 py-6 pr-12 font-mono text-[15px] leading-8 overflow-hidden select-none"
                  >
                    <div className="invisible whitespace-pre-wrap break-words">
                      {draft.trimEnd()}
                    </div>
                    <div className="mt-8 text-neutral-400/90 dark:text-neutral-500 whitespace-pre-wrap">
                      {
                        "Start writing here — what are you building?\n\n# Goals\n- ...\n\n# Constraints\n- ..."
                      }
                    </div>
                  </div>
                )}
                <textarea
                  ref={editorTextareaRef}
                  value={draft}
                  onChange={(e) => {
                    onDraftChange(e.target.value);
                    if (conflictNotice && !hasConflictMarkers(e.target.value)) {
                      onConflictNoticeChange(null);
                    }
                  }}
                  spellCheck={false}
                  className={`relative w-full flex-1 min-h-0 font-mono text-[15px] leading-8 text-neutral-900 dark:text-neutral-100 bg-transparent resize-none focus:outline-none ${
                    showStarterFrame
                      ? "px-6 py-6 pr-12"
                      : "px-6 py-8 pr-12"
                  }`}
                  placeholder="# Project Name&#10;&#10;Start writing here — what are you building?&#10;&#10;# Goals&#10;- ...&#10;&#10;# Constraints&#10;- ..."
                />
                <VoiceInputButton
                  key={projectId}
                  value={draft}
                  onChange={(next) => {
                    onDraftChange(next);
                    if (conflictNotice && !hasConflictMarkers(next)) {
                      onConflictNoticeChange(null);
                    }
                  }}
                  inputRef={editorTextareaRef}
                  disabled={committing}
                  ariaLabel="Dictate into document"
                  className="absolute right-4 bottom-4 bg-white/80 dark:bg-[#0a0a0a]/80 backdrop-blur-sm"
                />
              </div>
            </div>
          </div>
          <div className="border-t border-neutral-100 dark:border-neutral-800/80 shrink-0">
            <div className="max-w-3xl mx-auto px-6 py-3.5 flex items-center justify-end gap-3">
              {isDirty && latest && (
                <button
                  onClick={() => {
                    onDraftChange(latest.content);
                    onDraftBaseVersionChange(latest.version);
                    onConflictNoticeChange(null);
                  }}
                  className="px-3 py-1.5 text-sm text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer"
                >
                  Discard
                </button>
              )}
              <button
                onClick={handleCommit}
                disabled={!isDirty || committing || unresolvedConflicts}
                className="px-5 py-2 text-sm font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 disabled:opacity-30 transition-opacity cursor-pointer"
              >
                {committing
                  ? "Saving…"
                  : hasNewerVersion
                    ? `Merge & Save v${(latest?.version ?? 0) + 1}`
                    : `Save v${(latest?.version ?? 0) + 1}`}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto overflow-x-hidden">
          <div data-tour="doc-canvas" className="max-w-3xl mx-auto px-6 py-6 min-w-0">
            {projectStatus === "active" && !isClaireActive && (
              <div className="sm:hidden mb-4 -ml-2">
                <NextWakeupBadge
                  upcomingWakeups={upcomingWakeups}
                  isClaireActive={isClaireActive}
                  now={now}
                  onOpenIssueNumber={onOpenIssueNumber}
                  onWakeClaire={onWakeClaire}
                  align="left"
                />
              </div>
            )}
            {liveDiff && !searchQuery.trim() && (
              <section
                aria-label="Live Claire document changes"
                className="mb-8 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0e0e0e] overflow-hidden"
              >
                <div className="px-4 py-2.5 border-b border-neutral-100 dark:border-neutral-800/80 bg-neutral-50/70 dark:bg-[#141414] flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-2 text-xs font-mono min-w-0">
                    <span
                      aria-hidden="true"
                      className={`w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0 ${
                        isClaireActive ? "animate-pulse" : ""
                      }`}
                    />
                    <span className="font-medium text-neutral-900 dark:text-neutral-100 truncate">
                      {isClaireActive
                        ? "Claire is updating the document"
                        : "Claire updated the document"}
                    </span>
                    <span className="text-neutral-400 dark:text-neutral-500 shrink-0">
                      v{liveDiff.baseVersion.version} → v
                      {liveDiff.latestVersion.version}
                    </span>
                    {liveDiff.additions > 0 && (
                      <span className="text-emerald-600 dark:text-emerald-400 shrink-0">
                        +{liveDiff.additions}
                      </span>
                    )}
                    {liveDiff.removals > 0 && (
                      <span className="text-red-600 dark:text-red-400 shrink-0">
                        −{liveDiff.removals}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0 text-xs">
                    {liveDiffIsLong && (
                      <button
                        type="button"
                        onClick={() => setShowFullLiveDiff((v) => !v)}
                        className="text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white transition-colors cursor-pointer"
                      >
                        {showFullLiveDiff ? "Compact" : "Full diff"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setDismissedLiveDiffVersion(
                          liveDiff.latestVersion.version,
                        );
                        setLiveDiffBaseVersion(null);
                      }}
                      className="px-2.5 py-0.5 rounded-full border border-neutral-200 dark:border-neutral-700 text-neutral-600 hover:text-black dark:text-neutral-300 dark:hover:text-white transition-colors cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
                <div className="p-4 overflow-x-auto max-h-[50vh] overflow-y-auto">
                  <DiffView items={liveDiffItems} size="xs" />
                </div>
              </section>
            )}
            <div className="space-y-10 min-w-0">
              {searchQuery.trim() && visiblePages.length === 0 ? (
                <div className="py-10 text-center text-sm text-neutral-400 dark:text-neutral-500">
                  No matches for &ldquo;{searchQuery.trim()}&rdquo;.
                </div>
              ) : (
                visiblePages.map((page, idx) => (
                  <article
                    key={page.id}
                    id={`doc-section-${page.id}`}
                    className={`min-w-0 scroll-mt-8 space-y-4 ${
                      idx > 0
                        ? "pt-8 border-t border-neutral-100 dark:border-neutral-800/80"
                        : ""
                    }`}
                  >
                    {(page.title || page.issues.length > 0) && (
                      <div className="flex items-baseline justify-between gap-4">
                        {page.title && (
                          <h1
                            className={
                              page.isHome
                                ? "text-3xl font-semibold tracking-tight text-neutral-950 dark:text-white leading-tight"
                                : "text-2xl font-semibold tracking-tight text-neutral-950 dark:text-white leading-tight"
                            }
                          >
                            {page.title}
                          </h1>
                        )}
                        {page.issues.length > 0 && (
                          <div className="flex items-center flex-wrap gap-1.5 shrink-0">
                            {page.issues.map((issue) => {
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
                                  href={buildIssuePath(
                                    projectSlug,
                                    issue.number,
                                  )}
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

                    {page.bodyMarkdown && (
                      <Markdown
                        content={page.bodyMarkdown}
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
                    )}
                  </article>
                ))
              )}
            </div>

            {!isKilled &&
              !searchQuery.trim() &&
              isStarterDocContent(latestContent) && (
                <div className="mt-6 rounded-2xl border-2 border-dashed border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-[#111111]/60 p-6 space-y-4">
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-neutral-950 dark:text-white">
                      Start writing your project
                    </p>
                    <p className="text-sm text-neutral-500 dark:text-neutral-400 leading-relaxed">
                      Add a short summary, your Goals, and your Constraints so
                      Claire knows what to work on.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMode("edit")}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 transition-opacity cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Start writing
                  </button>
                </div>
              )}

            {!isKilled && isDirty && (
              <div className="mt-8 pt-4 border-t border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between text-sm text-neutral-500">
                <span>Unsaved draft changes.</span>
                <button
                  onClick={() => setMode("edit")}
                  className="text-neutral-950 dark:text-white underline cursor-pointer"
                >
                  Open Draft
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Version History Modal */}
      {showHistory && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-5">
          <div className="bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 rounded-2xl w-full max-w-4xl h-[75vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between">
              <span className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
                Version history
              </span>
              <button
                onClick={() => setShowHistory(false)}
                className="p-1 text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 flex min-h-0">
              <div className="w-72 border-r border-neutral-100 dark:border-neutral-800/80 overflow-y-auto divide-y divide-neutral-100 dark:divide-neutral-800/70">
                {versions.map((v, idx) => (
                  <button
                    key={v.id}
                    onClick={() => setSelectedVerIdx(idx)}
                    className={`w-full text-left px-4 py-3.5 cursor-pointer transition-colors space-y-1 ${
                      idx === selectedVerIdx
                        ? "bg-neutral-100 dark:bg-[#1c1c1c]"
                        : "hover:bg-neutral-50 dark:hover:bg-[#161616]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-medium text-neutral-900 dark:text-neutral-100">
                        v{v.version}
                        <span
                          title={v.author}
                          className="font-normal text-neutral-500 dark:text-neutral-400"
                        >
                          {" "}
                          · {formatUserHandle(v.author)}
                        </span>
                        {v.issueNumber && (
                          <span className="font-normal text-neutral-400 dark:text-neutral-500">
                            {" "}
                            · #{v.issueNumber}
                          </span>
                        )}
                      </span>
                      <span
                        title={formatFullTimestamp(v.createdAt)}
                        className="text-[11px] text-neutral-400 shrink-0"
                      >
                        {formatTimestamp(v.createdAt)}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-600 dark:text-neutral-300 truncate">
                      {v.commitMessage}
                    </p>
                  </button>
                ))}
              </div>

              <div className="flex-1 overflow-y-auto flex flex-col min-w-0">
                {selectedVersion && (
                  <div className="px-6 py-4 border-b border-neutral-100 dark:border-neutral-800/80 bg-neutral-50/60 dark:bg-[#141414] space-y-1.5 shrink-0">
                    <div className="flex items-center justify-between gap-3 flex-wrap text-xs font-mono">
                      <div className="flex items-center gap-2 text-neutral-600 dark:text-neutral-300">
                        <span className="font-medium text-neutral-950 dark:text-white">
                          v{selectedVersion.version}
                        </span>
                        <span title={selectedVersion.author}>
                          by {formatUserHandle(selectedVersion.author)}
                        </span>
                        {selectedVersion.issueNumber && onOpenIssueNumber && (
                          <button
                            type="button"
                            onClick={() => {
                              setShowHistory(false);
                              onOpenIssueNumber(selectedVersion.issueNumber!);
                            }}
                            className="underline text-neutral-900 dark:text-neutral-100 hover:opacity-75 cursor-pointer"
                          >
                            issue #{selectedVersion.issueNumber}
                          </button>
                        )}
                      </div>
                      <span
                        title={formatFullTimestamp(selectedVersion.createdAt)}
                        className="text-neutral-400 dark:text-neutral-500"
                      >
                        {formatTimestamp(selectedVersion.createdAt)}
                      </span>
                    </div>
                    <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
                      {selectedVersion.commitMessage}
                    </p>
                    {selectedVersion.reason &&
                      selectedVersion.reason !== selectedVersion.commitMessage && (
                        <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                          {selectedVersion.reason}
                        </p>
                      )}
                  </div>
                )}

                <div className="flex-1 overflow-y-auto p-6">
                  {selectedVersion &&
                    (previousVersion ? (
                      <DiffView
                        items={diffLines(
                          previousVersion.content,
                          selectedVersion.content,
                        )}
                        size="sm"
                      />
                    ) : (
                      <pre className="font-mono text-sm leading-7 whitespace-pre-wrap text-neutral-700 dark:text-neutral-300">
                        {selectedVersion.content}
                      </pre>
                    ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
