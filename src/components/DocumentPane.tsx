import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Clock,
  FileAudio,
  FileText,
  Film,
  FlaskConical,
  History,
  MessageSquare,
  Send,
  X,
} from "lucide-react";
import type {
  DocVersion,
  Issue,
  ProjectMedia,
  ProjectStatus,
  ScheduledWakeup,
  SharedFile,
} from "../types";
import { diffLines } from "../../worker/lib/diff";
import {
  isStarterDocContent,
  parseDocGraph,
  resolveDocPage,
  searchDocGraph,
  type DocGraph,
  type DocPage,
} from "../lib/docGraph";
import { detectTextDirection } from "../lib/bidi";
import {
  formatFullTimestamp,
  formatTimestamp,
  formatUserHandle,
} from "../lib/format";
import { isAssignedToOwner } from "../lib/issues";
import { getDocPillPresentation, resolveIssueTag } from "../lib/issueTag";
import { buildIssuePath } from "../lib/urls";
import { extractMediaFilesFromDataTransfer } from "../lib/media";
import { useMediaUpload } from "../lib/useMediaUpload";
import { DiffView } from "./DiffView";
import { Markdown } from "./Markdown";
import { MediaGalleryProvider } from "./MediaBlock";
import { MediaAttachButton } from "./MediaAttachButton";
import { NextWakeupBadge } from "./NextWakeupBadge";
import { ToolbarSearchInput } from "./ToolbarSearchInput";
import { VoiceInputButton } from "./VoiceInputButton";

export const getActiveExperiments = (issues: Issue[]): Issue[] =>
  issues
    .filter((i) => i.status === "open" && i.kind === "experiment")
    .sort((a, b) => {
      const evalA = a.experiment?.evalAt ?? Number.POSITIVE_INFINITY;
      const evalB = b.experiment?.evalAt ?? Number.POSITIVE_INFINITY;
      if (evalA !== evalB) return evalA - evalB;
      return b.updatedAt - a.updatedAt;
    });

export const formatExperimentEvalCountdown = (
  evalAt: number,
  now: number,
): string => {
  const diffMs = evalAt - now;
  if (diffMs <= 0) return "Eval due";
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `Eval in ${Math.max(1, mins)}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return `Eval in ${hours}h ${mins % 60}m`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `Eval in ${days}d ${remHours}h` : `Eval in ${days}d`;
};

export const getKnowledgeBaseSubPages = (graph: DocGraph): DocPage[] =>
  graph.pages.filter((p) => !p.isHome);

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
  isKilled: boolean;
  isMac?: boolean;
  onStartChat: (message: string) => Promise<void>;
  onOpenIssueNumber: (issueNumber: number) => void;
  onWakeClaire: () => void;
  activePageId?: string | null;
  onSelectPageId?: (pageId: string | null, push?: boolean) => void;
  focusDocVersion?: number | null;
  onCloseFocusDocVersion?: () => void;
  sharedFiles?: SharedFile[];
  onOpenSharedFile?: (sharedFileId: string) => void;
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
  isKilled,
  isMac = false,
  onStartChat,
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

  const openIssues = useMemo(
    () => issues.filter((i) => i.status === "open"),
    [issues],
  );
  const activeExperiments = useMemo(
    () => getActiveExperiments(issues),
    [issues],
  );
  const graph = useMemo(
    () => parseDocGraph(latestContent, openIssues),
    [latestContent, openIssues],
  );
  const subPages = useMemo(() => getKnowledgeBaseSubPages(graph), [graph]);

  const [showKnowledgeBase, setShowKnowledgeBase] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [selectedVerIdx, setSelectedVerIdx] = useState(0);
  const [chatInput, setChatInput] = useState("");
  const [chatAttachments, setChatAttachments] = useState<ProjectMedia[]>([]);
  const [sendingChat, setSendingChat] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const chatTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const viewScrollRef = useRef<HTMLDivElement | null>(null);

  const {
    isUploading,
    uploadError,
    isDraggingOver,
    setIsDraggingOver,
    uploadFiles,
  } = useMediaUpload({
    projectId,
    onUploaded: (media) => {
      setChatAttachments((prev) => [...prev, media]);
    },
  });

  const activePage = useMemo(
    () =>
      (activePageId ? resolveDocPage(graph, activePageId) : null) ??
      graph.homePage ??
      null,
    [graph, activePageId],
  );

  useEffect(() => {
    setShowKnowledgeBase(false);
    setSearchQuery("");
    setChatInput("");
    setChatAttachments([]);
    setChatError(null);
  }, [projectId]);

  useEffect(() => {
    if (viewScrollRef.current) {
      viewScrollRef.current.scrollTop = 0;
    }
  }, [activePage?.id]);

  const showStarterChatComposer =
    isStarterOnly && !isKilled && !searchQuery.trim() && openIssues.length === 0;

  useEffect(() => {
    if (!showStarterChatComposer) return;
    const raf = requestAnimationFrame(() => {
      chatTextareaRef.current?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [projectId, showStarterChatComposer]);

  const closeHistory = () => {
    setShowHistory(false);
    onCloseFocusDocVersion?.();
  };

  useEffect(() => {
    if (focusDocVersion == null) return;
    const idx = versions.findIndex((v) => v.version === focusDocVersion);
    if (idx >= 0) {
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

  const navigateToPage = (page: DocPage, push = true) => {
    setSearchQuery("");
    setShowKnowledgeBase(false);
    onSelectPageId?.(page.isHome ? null : page.id, push);
  };

  const handleDocLinkJump = (target: string) => {
    const page = resolveDocPage(graph, target);
    if (!page) return;
    navigateToPage(page, true);
  };

  const trimmedChat = chatInput.trim();
  const canSendChat =
    !sendingChat &&
    !isUploading &&
    (trimmedChat.length > 0 || chatAttachments.length > 0);

  const handleStartChat = async () => {
    if (!canSendChat) return;
    setSendingChat(true);
    setChatError(null);
    const mediaMarkdown = chatAttachments.map((m) => m.markdown).join("\n");
    const fullMessage =
      trimmedChat && mediaMarkdown
        ? `${trimmedChat}\n\n${mediaMarkdown}`
        : trimmedChat || mediaMarkdown;
    try {
      await onStartChat(fullMessage);
      setChatInput("");
      setChatAttachments([]);
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : "Could not start chat with agent.",
      );
    } finally {
      setSendingChat(false);
    }
  };

  const searchResults = useMemo(() => {
    if (!searchQuery.trim()) return null;
    return searchDocGraph(graph, searchQuery);
  }, [graph, searchQuery]);

  const selectedVersion = versions[selectedVerIdx] ?? latest;
  const previousVersion = versions[selectedVerIdx + 1] ?? null;
  const modEnterLabel = isMac ? "⌘↵" : "Ctrl+Enter";

  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#0a0a0a]">
      {/* Toolbar */}
      <div className="border-b border-neutral-100 dark:border-neutral-800/80 shrink-0">
        <div className="max-w-3xl mx-auto px-3.5 sm:px-6 min-h-[52px] py-2.5 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
            <ToolbarSearchInput
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="Search… (/)"
              ariaLabel="Search status"
              className="flex-1 min-w-0 sm:flex-none"
            />
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              onClick={() => setShowHistory(true)}
              className="inline-flex items-center gap-1 sm:gap-1.5 min-h-[38px] sm:min-h-0 px-3 py-1.5 sm:py-1 text-xs text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white rounded-full active:scale-95 transition-[colors,transform] cursor-pointer"
              title="Version history"
            >
              <History className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              {versions.length}
            </button>
          </div>
        </div>
      </div>

      {/* Body */}
      <div
        ref={viewScrollRef}
        className="flex-1 overflow-y-auto overflow-x-hidden overscroll-y-contain"
      >
        <div
          data-tour="doc-canvas"
          className="max-w-3xl mx-auto px-4 sm:px-6 py-5 sm:py-6 min-w-0"
        >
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
                              Status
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
                  <div className="flex items-center justify-between gap-2 flex-wrap pb-1">
                    <button
                      type="button"
                      onClick={() => onSelectPageId?.(null, true)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-neutral-50/80 dark:bg-[#111111] text-neutral-700 hover:text-black hover:border-neutral-400 dark:text-neutral-300 dark:hover:text-white dark:hover:border-neutral-600 active:scale-95 transition-[colors,transform] cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Back to Status</span>
                    </button>
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-neutral-400 dark:text-neutral-500 min-w-0">
                      <span className="shrink-0">Knowledge base</span>
                      {activePage.title && (
                        <>
                          <span aria-hidden="true">/</span>
                          <span className="text-neutral-600 dark:text-neutral-300 truncate">
                            {activePage.title}
                          </span>
                        </>
                      )}
                    </span>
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

                {activePage.isHome && activeExperiments.length > 0 && (
                  <section
                    aria-label="Active experiments"
                    className="pt-4 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                        <FlaskConical className="w-3.5 h-3.5" />
                        <span>Active experiments</span>
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-[10px] text-neutral-600 dark:text-neutral-300 tabular-nums">
                          {activeExperiments.length}
                        </span>
                      </h2>
                    </div>

                    <div className="space-y-2">
                      {activeExperiments.map((issue) => {
                        const exp = issue.experiment;
                        const primaryText =
                          issue.title.trim() ||
                          exp?.hypothesis?.trim() ||
                          `Experiment #${issue.number}`;
                        const hypothesisSubtitle =
                          exp?.hypothesis?.trim() &&
                          exp.hypothesis.trim() !== primaryText
                            ? exp.hypothesis.trim()
                            : null;
                        const hasEvalAt =
                          exp?.evalAt != null && Number.isFinite(exp.evalAt);
                        const evalDue = hasEvalAt && exp.evalAt <= now;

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
                            className="block rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-[#111111] hover:border-neutral-400 dark:hover:border-neutral-600 px-3.5 py-3 transition-colors cursor-pointer"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0 space-y-1">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  {issue.isUnread && (
                                    <span
                                      aria-hidden="true"
                                      className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0"
                                    />
                                  )}
                                  <span className="font-mono text-[11px] text-neutral-400 dark:text-neutral-500 shrink-0">
                                    #{issue.number}
                                  </span>
                                  <span
                                    dir={
                                      detectTextDirection(primaryText) ?? "auto"
                                    }
                                    className="text-sm font-medium text-neutral-950 dark:text-white truncate"
                                  >
                                    {primaryText}
                                  </span>
                                </div>
                                {hypothesisSubtitle && (
                                  <p
                                    dir={
                                      detectTextDirection(hypothesisSubtitle) ??
                                      "auto"
                                    }
                                    className="text-xs text-neutral-500 dark:text-neutral-400 line-clamp-1 leading-relaxed"
                                  >
                                    {hypothesisSubtitle}
                                  </p>
                                )}
                              </div>
                              <ArrowRight className="w-3.5 h-3.5 text-neutral-400 shrink-0 mt-1" />
                            </div>

                            {exp && (
                              <div className="mt-2 flex items-center gap-1.5 flex-wrap text-[11px] font-mono">
                                {exp.lever && (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-neutral-200/80 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200">
                                    {exp.lever}
                                  </span>
                                )}
                                <span
                                  title={
                                    exp.blastRadius === "auto"
                                      ? "Autonomous experiment"
                                      : "Gated experiment requiring owner approval"
                                  }
                                  className={`inline-flex items-center px-2 py-0.5 rounded-full border ${
                                    exp.blastRadius === "auto"
                                      ? "border-emerald-300/80 bg-emerald-50/70 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/30 dark:text-emerald-300"
                                      : "border-amber-300/80 bg-amber-50/70 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-300"
                                  }`}
                                >
                                  {exp.blastRadius === "auto"
                                    ? "Auto"
                                    : "Gated"}
                                </span>
                                {hasEvalAt && (
                                  <span
                                    title={`Evaluation scheduled for ${formatFullTimestamp(exp.evalAt)}`}
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full ${
                                      evalDue
                                        ? "bg-amber-500/15 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300 font-medium"
                                        : "text-neutral-500 dark:text-neutral-400"
                                    }`}
                                  >
                                    <Clock className="w-3 h-3" />
                                    {formatExperimentEvalCountdown(
                                      exp.evalAt,
                                      now,
                                    )}
                                  </span>
                                )}
                              </div>
                            )}
                          </a>
                        );
                      })}
                    </div>
                  </section>
                )}
              </article>
            ) : null}
          </div>

          {showStarterChatComposer && (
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
              className={`mt-6 rounded-2xl border transition-colors p-5 space-y-4 ${
                isDraggingOver
                  ? "border-2 border-dashed border-neutral-900 dark:border-neutral-200 bg-neutral-50/70 dark:bg-[#131313]"
                  : "border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-[#111111]/60"
              }`}
            >
              <div className="flex items-start gap-2.5">
                <MessageSquare className="w-4 h-4 mt-0.5 text-neutral-700 dark:text-neutral-200 shrink-0" />
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-medium text-neutral-950 dark:text-white">
                    Start with a chat
                  </p>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                    Tell your agent what you&apos;re building, your goals, and
                    any constraints. It will draft the project document and take
                    it from there.
                  </p>
                </div>
              </div>

              <div className="relative rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0a0a0a] focus-within:border-neutral-900 dark:focus-within:border-neutral-300 transition-colors">
                <textarea
                  ref={chatTextareaRef}
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onPaste={(e) => {
                    const files = extractMediaFilesFromDataTransfer(
                      e.clipboardData,
                    );
                    if (files.length > 0) {
                      e.preventDefault();
                      void uploadFiles(files);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      void handleStartChat();
                    }
                  }}
                  disabled={sendingChat}
                  rows={5}
                  placeholder="What are you building? Share your goals, constraints, links, or paste screenshots…"
                  aria-label="Message your agent to kick off this project"
                  className="w-full resize-none bg-transparent px-4 py-3.5 pr-20 text-sm leading-relaxed text-neutral-950 dark:text-neutral-100 placeholder:text-neutral-400 dark:placeholder:text-neutral-500 focus:outline-none disabled:opacity-50"
                />
                <div className="absolute right-2.5 bottom-2.5 flex items-center gap-0.5">
                  <MediaAttachButton
                    onFilesSelected={(files) => void uploadFiles(files)}
                    disabled={sendingChat}
                    uploading={isUploading}
                    ariaLabel="Attach image, video, or audio"
                  />
                  <VoiceInputButton
                    key={projectId}
                    value={chatInput}
                    onChange={setChatInput}
                    inputRef={chatTextareaRef}
                    disabled={sendingChat}
                    ariaLabel="Dictate message"
                  />
                </div>
              </div>

              {chatAttachments.length > 0 && (
                <div className="flex items-center flex-wrap gap-2">
                  {chatAttachments.map((m) => (
                    <div
                      key={m.id}
                      className="group relative inline-flex items-center gap-1.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#161616] overflow-hidden pr-1"
                    >
                      {m.mediaKind === "image" ? (
                        <img
                          src={m.url}
                          alt={m.alt || m.filename}
                          className="w-10 h-10 object-cover"
                        />
                      ) : (
                        <div className="px-2 py-1.5 inline-flex items-center gap-1.5 text-xs text-neutral-600 dark:text-neutral-300 max-w-[170px]">
                          {m.mediaKind === "video" ? (
                            <Film className="w-3.5 h-3.5 shrink-0 text-neutral-400" />
                          ) : (
                            <FileAudio className="w-3.5 h-3.5 shrink-0 text-neutral-400" />
                          )}
                          <span className="truncate">{m.filename}</span>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setChatAttachments((prev) =>
                            prev.filter((item) => item.id !== m.id),
                          )
                        }
                        title="Remove attachment"
                        aria-label="Remove attachment"
                        className={`${
                          m.mediaKind === "image"
                            ? "absolute top-0.5 right-0.5 p-0.5 rounded-full bg-black/65 text-white opacity-90 hover:opacity-100"
                            : "p-1 rounded-full text-neutral-400 hover:text-black dark:hover:text-white"
                        } cursor-pointer transition-opacity`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {(chatError || uploadError) && (
                <p className="text-xs text-red-600 dark:text-red-400">
                  {chatError || uploadError}
                </p>
              )}

              <div className="flex items-center justify-between gap-3">
                <span className="text-[11px] font-mono text-neutral-400 dark:text-neutral-500">
                  {isUploading
                    ? "Uploading media…"
                    : `${modEnterLabel} to send`}
                </span>
                <button
                  type="button"
                  onClick={() => void handleStartChat()}
                  disabled={!canSendChat}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 disabled:opacity-30 transition-opacity cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  {sendingChat ? "Starting…" : "Start chat"}
                </button>
              </div>
            </div>
          )}

          {isStarterOnly &&
            !isKilled &&
            !searchQuery.trim() &&
            openIssues.length > 0 && (
              <div className="mt-6 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-[#111111]/60 p-5 space-y-3">
                <div className="space-y-0.5">
                  <p className="text-sm font-medium text-neutral-950 dark:text-white">
                    Kickoff chat in progress
                  </p>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                    Your agent will draft this project document as you align in
                    the thread below.
                  </p>
                </div>
                <div className="space-y-1.5">
                  {openIssues.map((issue) => (
                    <button
                      key={issue.id}
                      type="button"
                      onClick={() => onOpenIssueNumber(issue.number)}
                      className="w-full text-left rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0a0a0a] hover:border-neutral-400 dark:hover:border-neutral-600 px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {issue.isUnread && (
                          <span
                            aria-hidden="true"
                            className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0"
                          />
                        )}
                        <span className="font-mono text-xs text-neutral-400 dark:text-neutral-500 shrink-0">
                          #{issue.number}
                        </span>
                        <span className="text-sm text-neutral-900 dark:text-neutral-100 truncate">
                          {issue.title}
                        </span>
                      </div>
                      <ArrowRight className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            )}

          {!searchResults && subPages.length > 0 && (
            <div className="mt-10 pt-4 border-t border-neutral-100 dark:border-neutral-800/80">
              <button
                type="button"
                onClick={() => setShowKnowledgeBase((v) => !v)}
                aria-expanded={showKnowledgeBase}
                className="inline-flex items-center gap-1.5 text-xs text-neutral-400 hover:text-neutral-700 dark:text-neutral-500 dark:hover:text-neutral-200 transition-colors cursor-pointer"
              >
                <BookOpen className="w-3.5 h-3.5 opacity-75 shrink-0" />
                <span>
                  Knowledge base ({subPages.length}{" "}
                  {subPages.length === 1 ? "page" : "pages"})
                </span>
                {showKnowledgeBase ? (
                  <ChevronDown className="w-3.5 h-3.5 opacity-70" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 opacity-70" />
                )}
              </button>

              {showKnowledgeBase && (
                <div className="mt-3 space-y-3">
                  <div className="space-y-1.5">
                    {subPages.map((p) => {
                      const isCurrent = p.id === activePage?.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => navigateToPage(p, true)}
                          className={`w-full text-left rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                            isCurrent
                              ? "border-neutral-300 dark:border-neutral-700 bg-neutral-100/80 dark:bg-neutral-800/80 text-neutral-950 dark:text-white"
                              : "border-neutral-200/80 dark:border-neutral-800/80 bg-neutral-50/40 dark:bg-[#111111]/60 hover:border-neutral-400 dark:hover:border-neutral-600 text-neutral-800 dark:text-neutral-200"
                          }`}
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2 min-w-0">
                              <FileText className="w-3.5 h-3.5 text-neutral-400 dark:text-neutral-500 shrink-0" />
                              <span className="text-xs font-medium truncate">
                                {p.title || "Untitled"}
                              </span>
                            </div>
                            {p.summary && (
                              <p className="text-[11px] text-neutral-500 dark:text-neutral-400 line-clamp-1 pl-5.5">
                                {p.summary}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {p.issues.length > 0 && (
                              <span
                                title={`${p.issues.length} open ${p.issues.length === 1 ? "issue" : "issues"}`}
                                className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-neutral-200/80 dark:bg-neutral-800 text-[10px] font-mono text-neutral-600 dark:text-neutral-300 tabular-nums"
                              >
                                {p.issues.length}
                              </span>
                            )}
                            <ArrowRight className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {sharedFiles.length > 0 && (
                    <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800/80 flex items-center gap-2 flex-wrap">
                      <span className="text-[11px] font-mono uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
                        Shared files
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
                </div>
              )}
            </div>
          )}

          {!searchResults && subPages.length === 0 && sharedFiles.length > 0 && (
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
        </div>
      </div>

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
                      selectedVersion.reason !==
                        selectedVersion.commitMessage && (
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
