import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  FileAudio,
  Film,
  MessageSquare,
  Send,
  X,
} from "lucide-react";
import type {
  AgentRun,
  DocVersion,
  Issue,
  ProjectAgent,
  ProjectLock,
  ProjectMedia,
  ProjectStatus,
  ScheduledWakeup,
} from "../types";
import {
  getDashboardGridClass,
  parseDashboardLayout,
} from "../lib/dashboardLayout";
import {
  isStarterDocContent,
  parseDocGraph,
  resolveDocPage,
  stripStatusWikiLinks,
  type DocGraph,
  type DocPage,
} from "../lib/docGraph";
import { formatUserHandle } from "../lib/format";
import { isAssignedToOwner } from "../lib/issues";
import { getDocPillPresentation, resolveIssueTag } from "../lib/issueTag";
import { buildLiveStatusLines } from "../lib/runs";
import { buildIssuePath } from "../lib/urls";
import { extractMediaFilesFromDataTransfer } from "../lib/media";
import { useMediaUpload } from "../lib/useMediaUpload";
import { DiagramBlock } from "./DiagramBlock";
import { HappeningNowCard } from "./HappeningNowCard";
import { Markdown } from "./Markdown";
import { MediaGalleryProvider } from "./MediaBlock";
import { MediaAttachButton } from "./MediaAttachButton";
import { MetricWidget } from "./MetricWidget";
import { ModelBlock } from "./ModelBlock";
import { NextWakeupBadge } from "./NextWakeupBadge";
import { VoiceInputButton } from "./VoiceInputButton";

export const getKnowledgeBaseSubPages = (graph: DocGraph): DocPage[] =>
  graph.pages.filter((p) => !p.isHome);

export { stripStatusWikiLinks };

interface DocumentPaneProps {
  projectId: string;
  projectSlug: string;
  projectStatus: ProjectStatus;
  viewerEmail: string | null;
  versions: DocVersion[];
  issues: Issue[];
  runs?: AgentRun[];
  locks?: ProjectLock[];
  agents?: ProjectAgent[];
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
}

export const DocumentPane = ({
  projectId,
  projectSlug,
  projectStatus,
  viewerEmail,
  versions,
  issues,
  runs = [],
  locks = [],
  agents = [],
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
}: DocumentPaneProps) => {
  const latest = versions[0];
  const latestContent = latest?.content ?? "";
  const isStarterOnly =
    versions.length <= 1 && isStarterDocContent(latestContent);

  const openIssues = useMemo(
    () => issues.filter((i) => i.status === "open"),
    [issues],
  );
  const graph = useMemo(
    () => parseDocGraph(latestContent, openIssues),
    [latestContent, openIssues],
  );

  const [liveNow, setLiveNow] = useState(now);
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

  useEffect(() => {
    setLiveNow(now);
  }, [now]);

  const hasLiveInputs =
    runs.length > 0 ||
    locks.length > 0 ||
    agents.some((a) => a.state === "working");

  useEffect(() => {
    if (!hasLiveInputs) return;
    setLiveNow(Date.now());
    const t = setInterval(() => setLiveNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, [hasLiveInputs]);

  const liveLines = useMemo(
    () =>
      buildLiveStatusLines({
        issues,
        runs,
        locks,
        agents,
        now: liveNow,
      }),
    [issues, runs, locks, agents, liveNow],
  );

  const activePage = useMemo(
    () =>
      (activePageId ? resolveDocPage(graph, activePageId) : null) ??
      graph.homePage ??
      null,
    [graph, activePageId],
  );

  useEffect(() => {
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
    isStarterOnly && !isKilled && openIssues.length === 0;

  useEffect(() => {
    if (!showStarterChatComposer) return;
    const raf = requestAnimationFrame(() => {
      chatTextareaRef.current?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [projectId, showStarterChatComposer]);

  const navigateToPage = (page: DocPage, push = true) => {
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

  const renderedBodyMarkdown = useMemo(() => {
    if (!activePage?.bodyMarkdown) return "";
    return activePage.isHome
      ? stripStatusWikiLinks(activePage.bodyMarkdown)
      : activePage.bodyMarkdown;
  }, [activePage?.bodyMarkdown, activePage?.isHome]);

  const dashboardLayout = useMemo(() => {
    if (!activePage?.isHome || !renderedBodyMarkdown) return null;
    return parseDashboardLayout(renderedBodyMarkdown);
  }, [activePage?.isHome, renderedBodyMarkdown]);

  const isWideDashboard = Boolean(
    activePage?.isHome && !isStarterOnly && dashboardLayout?.isWide,
  );

  const modEnterLabel = isMac ? "⌘↵" : "Ctrl+Enter";

  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#0a0a0a]">
      {/* Body */}
      <div
        ref={viewScrollRef}
        className="flex-1 overflow-y-auto overflow-x-hidden overscroll-y-contain"
      >
        <div
          data-tour="doc-canvas"
          data-dashboard-layout={isWideDashboard ? "wide" : "standard"}
          className={
            isWideDashboard
              ? "max-w-3xl lg:max-w-6xl xl:max-w-7xl 2xl:max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 min-w-0"
              : "max-w-3xl mx-auto px-4 sm:px-6 py-5 sm:py-6 min-w-0"
          }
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
            {activePage ? (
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
                      <span>Back to Dashboard</span>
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

                {((!activePage.isHome && activePage.title) ||
                  activePage.issues.length > 0) && (
                  <div className="flex items-baseline justify-between gap-4">
                    {!activePage.isHome && activePage.title && (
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

                {activePage.isHome && liveLines.length > 0 && (
                  <HappeningNowCard
                    lines={liveLines.map((line) => ({
                      ...line,
                      projectId,
                      projectSlug,
                    }))}
                    now={liveNow}
                    onOpenIssue={(line) => {
                      if (line.issueNumber != null) {
                        onOpenIssueNumber(line.issueNumber);
                      }
                    }}
                  />
                )}

                {renderedBodyMarkdown && (
                  <MediaGalleryProvider resetKey={activePage.id}>
                    {isWideDashboard && dashboardLayout ? (
                      <div className="space-y-6">
                        {dashboardLayout.sections.map((section, sectionIdx) => {
                          if (section.kind === "prose") {
                            return (
                              <div
                                key={`prose-${sectionIdx}`}
                                className="max-w-3xl min-w-0"
                              >
                                <Markdown
                                  content={section.markdown}
                                  size="doc"
                                  projectId={projectId}
                                  projectSlug={projectSlug}
                                  issues={issues}
                                  onOpenIssueNumber={onOpenIssueNumber}
                                />
                              </div>
                            );
                          }

                          return (
                            <div
                              key={`grid-${section.layout}-${sectionIdx}`}
                              data-dashboard-grid={section.layout}
                              className={getDashboardGridClass(section)}
                            >
                              {section.items.map((item, itemIdx) => {
                                const spanClass =
                                  item.size === "wide" ? "col-span-full" : "";
                                const cardNode =
                                  item.cardKind === "widget" ? (
                                    <MetricWidget
                                      rawCode={item.rawCode}
                                      projectId={projectId}
                                      inGrid
                                    />
                                  ) : item.cardKind === "diagram" ? (
                                    <DiagramBlock
                                      rawCode={item.rawCode}
                                      projectId={projectId}
                                      inGrid
                                    />
                                  ) : (
                                    <ModelBlock
                                      rawCode={item.rawCode}
                                      projectId={projectId}
                                      projectSlug={projectSlug}
                                      onOpenIssueNumber={onOpenIssueNumber}
                                      inGrid
                                    />
                                  );

                                return (
                                  <div
                                    key={`${item.cardKind}-${sectionIdx}-${itemIdx}`}
                                    className={`min-w-0 flex flex-col ${spanClass}`.trim()}
                                  >
                                    {item.headingMarkdown ? (
                                      <div className="flex-1 flex flex-col gap-2.5 min-w-0">
                                        <Markdown
                                          content={item.headingMarkdown}
                                          size="doc"
                                          projectId={projectId}
                                          projectSlug={projectSlug}
                                          issues={issues}
                                          onOpenIssueNumber={onOpenIssueNumber}
                                        />
                                        <div className="flex-1 min-w-0">
                                          {cardNode}
                                        </div>
                                      </div>
                                    ) : (
                                      cardNode
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <Markdown
                        content={renderedBodyMarkdown}
                        size="doc"
                        projectId={projectId}
                        projectSlug={projectSlug}
                        issues={issues}
                        onOpenIssueNumber={onOpenIssueNumber}
                        onDocLinkClick={
                          activePage.isHome ? undefined : handleDocLinkJump
                        }
                        canResolveDocLink={
                          activePage.isHome
                            ? undefined
                            : (target) => Boolean(resolveDocPage(graph, target))
                        }
                      />
                    )}
                  </MediaGalleryProvider>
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
        </div>
      </div>
    </div>
  );
};
