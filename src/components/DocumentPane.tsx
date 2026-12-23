import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronDown, FileText, History, Pencil, X } from "lucide-react";
import type {
  DocVersion,
  Issue,
  ProjectStatus,
  ScheduledWakeup,
  SharedFile,
} from "../types";
import {
  diffLines,
  hasConflictMarkers,
  mergeThreeWay,
} from "../../worker/lib/diff";
import {
  isStarterDocContent,
  parseDocGraph,
  resolveDocPage,
  searchDocGraph,
  type DocPage,
} from "../lib/docGraph";
import {
  formatFullTimestamp,
  formatTimestamp,
  formatUserHandle,
} from "../lib/format";
import { isAssignedToOwner } from "../lib/issues";
import { getDocPillPresentation, resolveIssueTag } from "../lib/issueTag";
import { buildIssuePath } from "../lib/urls";
import {
  extractMediaFilesFromDataTransfer,
  insertMarkdownAtCursor,
  replaceFirstExact,
} from "../lib/media";
import { useMediaUpload } from "../lib/useMediaUpload";
import { DiffView } from "./DiffView";
import { Markdown } from "./Markdown";
import { MediaAttachButton } from "./MediaAttachButton";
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
  activePageId?: string | null;
  onSelectPageId?: (pageId: string | null, push?: boolean) => void;
  focusDocVersion?: number | null;
  onCloseFocusDocVersion?: () => void;
  sharedFiles?: SharedFile[];
  onOpenSharedFile?: (sharedFileId: string) => void;
}

const capturePageSlice = (
  fullMarkdown: string,
  targetPageId?: string | null,
): { prefix: string; suffix: string } | null => {
  const normalized = fullMarkdown.replace(/\r\n/g, "\n");
  const g = parseDocGraph(normalized);
  if (g.pages.length <= 1) return null;
  const target =
    (targetPageId ? resolveDocPage(g, targetPageId) : null) ?? g.homePage;
  if (!target) return null;
  return {
    prefix: normalized.slice(0, target.startOffset),
    suffix: normalized.slice(target.endOffset),
  };
};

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
  activePageId = null,
  onSelectPageId,
  focusDocVersion = null,
  onCloseFocusDocVersion,
  sharedFiles = [],
  onOpenSharedFile,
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
  const [editScope, setEditScope] = useState<"page" | "full">("page");
  const [pageSlice, setPageSlice] = useState<{
    prefix: string;
    suffix: string;
  } | null>(null);
  const [showPagesMenu, setShowPagesMenu] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [committing, setCommitting] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [selectedVerIdx, setSelectedVerIdx] = useState(0);
  const editorTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const viewScrollRef = useRef<HTMLDivElement | null>(null);
  const pagesMenuRef = useRef<HTMLDivElement | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const placeholderSeqRef = useRef(0);
  const placeholderByFileRef = useRef<WeakMap<File, string>>(new WeakMap());

  const applyDraftUpdate = (next: string) => {
    draftRef.current = next;
    onDraftChange(next);
    if (conflictNotice && !hasConflictMarkers(next)) {
      onConflictNoticeChange(null);
    }
  };

  const unresolvedConflicts = hasConflictMarkers(draft);
  const draftGraph = useMemo(
    () => parseDocGraph(draft.replace(/\r\n/g, "\n")),
    [draft],
  );
  const normDraft = useMemo(() => draft.replace(/\r\n/g, "\n"), [draft]);
  const activePage = useMemo(
    () =>
      (activePageId ? resolveDocPage(graph, activePageId) : null) ??
      graph.homePage ??
      null,
    [graph, activePageId],
  );
  const canUsePageScope =
    draftGraph.hasMultiplePages && !isStarterOnly && !unresolvedConflicts;
  const hasValidPageSlice =
    pageSlice !== null &&
    normDraft.startsWith(pageSlice.prefix) &&
    normDraft.endsWith(pageSlice.suffix) &&
    normDraft.length >= pageSlice.prefix.length + pageSlice.suffix.length;
  const effectiveEditScope: "page" | "full" =
    canUsePageScope && editScope === "page" && hasValidPageSlice
      ? "page"
      : "full";
  const editorValue =
    effectiveEditScope === "page" && pageSlice
      ? normDraft.slice(
          pageSlice.prefix.length,
          normDraft.length - pageSlice.suffix.length,
        )
      : draft;

  const editorValueRef = useRef(editorValue);
  editorValueRef.current = editorValue;

  const applyEditorUpdate = (nextEditorValue: string) => {
    if (effectiveEditScope === "page" && pageSlice) {
      applyDraftUpdate(`${pageSlice.prefix}${nextEditorValue}${pageSlice.suffix}`);
    } else {
      applyDraftUpdate(nextEditorValue);
    }
  };
  const applyEditorUpdateRef = useRef(applyEditorUpdate);
  applyEditorUpdateRef.current = applyEditorUpdate;

  const {
    isUploading,
    uploadError,
    isDraggingOver,
    setIsDraggingOver,
    uploadFiles,
  } = useMediaUpload({
    projectId,
    onBeforeUpload: (file) => {
      const seq = ++placeholderSeqRef.current;
      const safeName = (file.name || "media").replace(/[\[\]()\r\n]/g, "");
      const placeholder = `![Uploading ${safeName}...](#uploading-${seq})`;
      placeholderByFileRef.current.set(file, placeholder);
      const el = editorTextareaRef.current;
      const selStart = el && document.activeElement === el ? el.selectionStart : undefined;
      const selEnd = el && document.activeElement === el ? el.selectionEnd : undefined;
      const inserted = insertMarkdownAtCursor(
        editorValueRef.current,
        placeholder,
        selStart,
        selEnd,
      );
      applyEditorUpdateRef.current(inserted.value);
    },
    onUploaded: (media, file) => {
      const placeholder = placeholderByFileRef.current.get(file);
      const curr = editorValueRef.current;
      const next =
        placeholder && curr.includes(placeholder)
          ? replaceFirstExact(curr, placeholder, media.markdown)
          : insertMarkdownAtCursor(curr, media.markdown).value;
      applyEditorUpdateRef.current(next);
    },
    onFailed: (file) => {
      const placeholder = placeholderByFileRef.current.get(file);
      if (placeholder) {
        applyEditorUpdateRef.current(
          replaceFirstExact(editorValueRef.current, placeholder, ""),
        );
      }
    },
  });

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
    setEditScope("page");
    setPageSlice(null);
    setShowPagesMenu(false);
    setSearchQuery("");
  }, [projectId]);

  useEffect(() => {
    if (viewScrollRef.current) {
      viewScrollRef.current.scrollTop = 0;
    }
  }, [activePage?.id]);

  useEffect(() => {
    if (!showPagesMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        pagesMenuRef.current &&
        !pagesMenuRef.current.contains(e.target as Node)
      ) {
        setShowPagesMenu(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowPagesMenu(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [showPagesMenu]);

  const closeHistory = () => {
    setShowHistory(false);
    onCloseFocusDocVersion?.();
  };

  useEffect(() => {
    if (focusDocVersion == null) return;
    const idx = versions.findIndex((v) => v.version === focusDocVersion);
    if (idx >= 0) {
      setMode("view");
      setSelectedVerIdx(idx);
      setShowHistory(true);
    }
  }, [focusDocVersion, versions]);

  useEffect(() => {
    if (!showHistory) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setShowHistory(false);
        onCloseFocusDocVersion?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showHistory, onCloseFocusDocVersion]);

  const isDirty = latest ? draft !== latest.content : draft.trim().length > 0;
  const hasNewerVersion =
    Boolean(latest) &&
    draftBaseVersion != null &&
    latest.version > draftBaseVersion;

  const openEditMode = () => {
    const currentDraft = draftRef.current;
    const dGraph = parseDocGraph(currentDraft.replace(/\r\n/g, "\n"));
    if (
      dGraph.hasMultiplePages &&
      !isStarterDocContent(currentDraft) &&
      !hasConflictMarkers(currentDraft)
    ) {
      setEditScope("page");
      setPageSlice(
        capturePageSlice(currentDraft, activePage?.id ?? activePageId),
      );
    } else {
      setEditScope("full");
      setPageSlice(null);
    }
    setShowPagesMenu(false);
    setMode("edit");
  };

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
      setEditScope("full");
      setPageSlice(null);
      onConflictNoticeChange(
        `Merged with v${latest.version} (${formatUserHandle(latest.author)}) — resolve ${result.conflictCount} conflict${result.conflictCount === 1 ? "" : "s"} before saving.`,
      );
    } else {
      if (editScope === "page") {
        setPageSlice(
          capturePageSlice(result.merged, activePage?.id ?? activePageId),
        );
      }
      onConflictNoticeChange(null);
    }
  };

  const handleCommit = async () => {
    if (!isDirty || committing || unresolvedConflicts) return;
    setCommitting(true);
    try {
      const outcome = await onCommit(draft);
      if (outcome === "saved") {
        setPageSlice(null);
        setMode("view");
      }
    } finally {
      setCommitting(false);
    }
  };

  const navigateToPage = (page: DocPage, push = true) => {
    setSearchQuery("");
    setShowPagesMenu(false);
    onSelectPageId?.(page.isHome ? null : page.id, push);
  };

  const handleDocLinkJump = (target: string) => {
    const page = resolveDocPage(graph, target);
    if (!page) return;
    navigateToPage(page, true);
  };

  const searchResults = useMemo(() => {
    if (!searchQuery.trim()) return null;
    return searchDocGraph(graph, searchQuery);
  }, [graph, searchQuery]);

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
            {activeMode === "edit" &&
              draftGraph.hasMultiplePages &&
              !isStarterOnly && (
                <div className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-neutral-100 dark:bg-[#161616]">
                  <button
                    type="button"
                    disabled={unresolvedConflicts}
                    onClick={() => {
                      if (unresolvedConflicts) return;
                      setEditScope("page");
                      setPageSlice(
                        capturePageSlice(
                          draftRef.current,
                          activePage?.id ?? activePageId,
                        ),
                      );
                    }}
                    className={`px-2.5 py-1 text-xs font-medium rounded-full transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                      effectiveEditScope === "page"
                        ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                        : "text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white"
                    }`}
                  >
                    This page
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditScope("full");
                      setPageSlice(null);
                    }}
                    className={`px-2.5 py-1 text-xs font-medium rounded-full transition-colors cursor-pointer ${
                      effectiveEditScope === "full"
                        ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                        : "text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white"
                    }`}
                  >
                    Full doc
                  </button>
                </div>
              )}
            {isDirty && (
              <span className="text-xs font-mono text-neutral-500 dark:text-neutral-400 shrink-0">
                edited
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {activeMode === "view" && graph.hasMultiplePages && (
              <div ref={pagesMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setShowPagesMenu((v) => !v)}
                  aria-expanded={showPagesMenu}
                  aria-label="Browse wiki pages"
                  className={`inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 text-xs rounded-full transition-colors cursor-pointer ${
                    showPagesMenu
                      ? "bg-neutral-100 text-black dark:bg-[#1c1c1c] dark:text-white"
                      : "text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white"
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Pages</span>
                  <ChevronDown className="w-3 h-3 opacity-70" />
                </button>
                {showPagesMenu && (
                  <div className="absolute right-0 mt-1.5 w-60 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] shadow-xl py-1.5 z-30 max-h-80 overflow-y-auto">
                    {graph.pages.map((p) => {
                      const isCurrent = p.id === activePage?.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => navigateToPage(p, true)}
                          className={`w-full text-left px-3 py-2 text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                            isCurrent
                              ? "bg-neutral-100 dark:bg-neutral-800/90 text-neutral-950 dark:text-white font-medium"
                              : "text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-900/70"
                          }`}
                        >
                          <span className="truncate">
                            {p.title || "Overview"}
                          </span>
                          <span className="inline-flex items-center gap-1.5 shrink-0">
                            {p.isHome && (
                              <span className="text-[10px] font-mono text-neutral-400 dark:text-neutral-500">
                                Home
                              </span>
                            )}
                            {p.issues.length > 0 && (
                              <span
                                title={`${p.issues.length} open ${p.issues.length === 1 ? "issue" : "issues"}`}
                                className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-neutral-200/80 dark:bg-neutral-800 text-[10px] font-mono text-neutral-600 dark:text-neutral-300 tabular-nums"
                              >
                                {p.issues.length}
                              </span>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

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
                  onClick={openEditMode}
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
                onDragOver={(e) => {
                  if (e.dataTransfer?.types?.includes("Files")) {
                    e.preventDefault();
                    setIsDraggingOver(true);
                  }
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setIsDraggingOver(false);
                  }
                }}
                onDrop={(e) => {
                  const files = extractMediaFilesFromDataTransfer(e.dataTransfer);
                  setIsDraggingOver(false);
                  if (files.length > 0) {
                    e.preventDefault();
                    void uploadFiles(files);
                  }
                }}
                className={`relative flex-1 min-h-0 flex flex-col transition-colors ${
                  isDraggingOver
                    ? "rounded-2xl border-2 border-dashed border-neutral-900 dark:border-neutral-200 bg-neutral-50/70 dark:bg-[#131313]"
                    : isDraftStarter
                      ? "rounded-2xl border-2 border-dashed border-neutral-300 dark:border-neutral-700 bg-neutral-50/40 dark:bg-[#111111]/60 focus-within:border-solid focus-within:border-neutral-900 dark:focus-within:border-neutral-200 focus-within:bg-white dark:focus-within:bg-[#0d0d0d]"
                      : isStarterOnly
                        ? "rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0d0d0d] focus-within:border-neutral-900 dark:focus-within:border-neutral-300"
                        : ""
                }`}
              >
                {showHeadingGhostPrompt && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 px-6 py-6 pr-20 font-mono text-[15px] leading-8 overflow-hidden select-none"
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
                  value={editorValue}
                  onChange={(e) => {
                    applyEditorUpdate(e.target.value);
                  }}
                  onPaste={(e) => {
                    const files = extractMediaFilesFromDataTransfer(
                      e.clipboardData,
                    );
                    if (files.length > 0) {
                      e.preventDefault();
                      void uploadFiles(files);
                    }
                  }}
                  spellCheck={false}
                  className={`relative w-full flex-1 min-h-0 font-mono text-[15px] leading-8 text-neutral-900 dark:text-neutral-100 bg-transparent resize-none focus:outline-none ${
                    showStarterFrame
                      ? "px-6 py-6 pr-20"
                      : "px-6 py-8 pr-20"
                  }`}
                  placeholder="# Project Name&#10;&#10;Start writing here — what are you building?&#10;&#10;# Goals&#10;- ...&#10;&#10;# Constraints&#10;- ..."
                />
                <div className="absolute right-4 bottom-4 flex items-center gap-1 rounded-full bg-white/80 dark:bg-[#0a0a0a]/80 backdrop-blur-sm">
                  <MediaAttachButton
                    onFilesSelected={(files) => void uploadFiles(files)}
                    disabled={committing}
                    uploading={isUploading}
                    ariaLabel="Attach image, video, or audio to document"
                  />
                  <VoiceInputButton
                    key={projectId}
                    value={editorValue}
                    onChange={(next) => {
                      applyEditorUpdate(next);
                    }}
                    inputRef={editorTextareaRef}
                    disabled={committing}
                    ariaLabel="Dictate into document"
                  />
                </div>
              </div>
            </div>
          </div>
          <div className="border-t border-neutral-100 dark:border-neutral-800/80 shrink-0">
            <div className="max-w-3xl mx-auto px-6 py-3.5 flex items-center justify-between gap-3">
              <div className="min-w-0 text-xs">
                {uploadError ? (
                  <span className="text-red-600 dark:text-red-400">
                    {uploadError}
                  </span>
                ) : isUploading ? (
                  <span className="text-neutral-400 dark:text-neutral-500 font-mono">
                    Uploading media…
                  </span>
                ) : null}
              </div>
              <div className="flex items-center justify-end gap-3 shrink-0">
              {isDirty && latest && (
                <button
                  onClick={() => {
                    onDraftChange(latest.content);
                    onDraftBaseVersionChange(latest.version);
                    onConflictNoticeChange(null);
                    setPageSlice(
                      editScope === "page"
                        ? capturePageSlice(
                            latest.content,
                            activePage?.id ?? activePageId,
                          )
                        : null,
                    );
                  }}
                  className="px-3 py-1.5 text-sm text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer"
                >
                  Discard
                </button>
              )}
              <button
                onClick={handleCommit}
                disabled={!isDirty || committing || unresolvedConflicts || isUploading}
                className="px-5 py-2 text-sm font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 disabled:opacity-30 transition-opacity cursor-pointer"
              >
                {committing
                  ? "Saving…"
                  : isUploading
                    ? "Uploading…"
                    : hasNewerVersion
                      ? `Merge & Save v${(latest?.version ?? 0) + 1}`
                      : `Save v${(latest?.version ?? 0) + 1}`}
              </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div
          ref={viewScrollRef}
          className="flex-1 overflow-y-auto overflow-x-hidden"
        >
          <div data-tour="doc-canvas" className="max-w-3xl mx-auto px-6 py-6 min-w-0">
            {projectStatus === "active" && !isClaireActive && (
              <div className="md:hidden mb-4 -ml-2">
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
            <div className="min-w-0">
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
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-sm font-semibold text-neutral-950 dark:text-white truncate">
                              {page.title || "Overview"}
                            </span>
                            {page.isHome && (
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-neutral-200/70 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400 shrink-0">
                                Home
                              </span>
                            )}
                          </div>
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
              ) : activePage ? (
                <article
                  key={activePage.id}
                  id={`doc-section-${activePage.id}`}
                  className="min-w-0 space-y-4"
                >
                  {!activePage.isHome && (
                    <div>
                      <button
                        type="button"
                        onClick={() => onSelectPageId?.(null, true)}
                        className="inline-flex items-center gap-1.5 text-xs font-mono text-neutral-400 hover:text-black dark:text-neutral-500 dark:hover:text-white transition-colors cursor-pointer"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        <span>{graph.homePage?.title || "Home"}</span>
                      </button>
                    </div>
                  )}

                  {(activePage.title || activePage.issues.length > 0) && (
                    <div className="flex items-baseline justify-between gap-4">
                      {activePage.title && (
                        <h1
                          className={
                            activePage.isHome
                              ? "text-3xl font-semibold tracking-tight text-neutral-950 dark:text-white leading-tight"
                              : "text-2xl font-semibold tracking-tight text-neutral-950 dark:text-white leading-tight"
                          }
                        >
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

                  {activePage.bodyMarkdown && (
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
                  )}
                </article>
              ) : null}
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
                    onClick={openEditMode}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 transition-opacity cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Start writing
                  </button>
                </div>
              )}

            {sharedFiles.length > 0 && (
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
                    <span className="font-mono text-[10px] opacity-60">
                      v{sf.version}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {!isKilled && isDirty && (
              <div className="mt-8 pt-4 border-t border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between text-sm text-neutral-500">
                <span>Unsaved draft changes.</span>
                <button
                  onClick={openEditMode}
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
        <div
          onClick={closeHistory}
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-5"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 rounded-2xl w-full max-w-4xl h-[75vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between">
              <span className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
                Version history
              </span>
              <button
                onClick={closeHistory}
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
