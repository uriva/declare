import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowRight,
  BookOpen,
  CircleDot,
  CornerDownLeft,
  FileAudio,
  Files,
  Film,
  KeyRound,
  Layers,
  LayoutDashboard,
  List,
  Lock,
  MessageSquare,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import type {
  AgentRun,
  AssignedIssueSummary,
  ProjectMedia,
  ProjectSummary,
} from "../types";
import {
  buildPaletteOptions,
  findFirstEnabledOptionIndex,
  formatAssignedIssuesLeftLabel,
  isPaletteOptionDisabled,
  stepEnabledOptionIndex,
  type PaletteOption,
  type PaletteTabIndicator,
  type PaletteTabOption,
} from "../lib/commandPalette";
import type { CrossProjectTab, WorkspaceTab } from "../lib/urls";
import { extractMediaFilesFromDataTransfer } from "../lib/media";
import { useMediaUpload } from "../lib/useMediaUpload";
import { MediaAttachButton } from "./MediaAttachButton";
import { VoiceInputButton } from "./VoiceInputButton";

const getTabIcon = (option: PaletteTabOption) => {
  if (option.scope === "cross_project") {
    switch (option.tab) {
      case "highlights":
        return Sparkles;
      case "issues":
        return CircleDot;
      case "projects":
        return Layers;
      case "shared":
        return Files;
    }
  }
  switch (option.tab) {
    case "doc":
      return LayoutDashboard;
    case "feed":
      return Sparkles;
    case "chat":
      return MessageSquare;
    case "issues":
      return CircleDot;
    case "knowledge":
      return BookOpen;
    case "events":
      return Activity;
    case "vault":
      return KeyRound;
  }
};

interface CommandPaletteModalProps {
  projects: ProjectSummary[];
  currentProject: Pick<ProjectSummary, "id" | "name" | "status"> | null;
  isAssignedIssuesView: boolean;
  activeTab?: WorkspaceTab | null;
  crossProjectTab?: CrossProjectTab | null;
  tabIndicators?: Partial<
    Record<WorkspaceTab | CrossProjectTab, PaletteTabIndicator>
  >;
  recentProjectIds: string[];
  nextAssignedIssue: AssignedIssueSummary | null;
  assignedIssuesCount: number;
  unreadAssignedCount: number;
  activeRun: AgentRun | null;
  isMac: boolean;
  onClose: () => void;
  onSelectProject: (projectId: string) => void;
  onSelectTab?: (tab: WorkspaceTab) => void;
  onSelectCrossProjectTab?: (tab: CrossProjectTab) => void;
  onJumpToIssue: (issue: AssignedIssueSummary) => void;
  onOpenAssignedIssues: () => void;
  onSendToClaire: (prompt: string) => Promise<void>;
  onSendToChat?: (prompt: string) => Promise<void>;
  onBroadcastToAllProjects?: (prompt: string) => Promise<void>;
}

export const CommandPaletteModal = ({
  projects,
  currentProject,
  isAssignedIssuesView,
  activeTab = null,
  crossProjectTab = null,
  tabIndicators,
  recentProjectIds,
  nextAssignedIssue,
  assignedIssuesCount,
  unreadAssignedCount,
  activeRun,
  isMac,
  onClose,
  onSelectProject,
  onSelectTab,
  onSelectCrossProjectTab,
  onJumpToIssue,
  onOpenAssignedIssues,
  onSendToClaire,
  onSendToChat,
  onBroadcastToAllProjects,
}: CommandPaletteModalProps) => {
  const [input, setInput] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [sendingTarget, setSendingTarget] = useState<"issue" | "chat" | "broadcast" | null>(null);
  const [confirmingBroadcast, setConfirmingBroadcast] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sending = sendingTarget !== null;
  const [attachments, setAttachments] = useState<ProjectMedia[]>([]);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const {
    isUploading,
    uploadError,
    isDraggingOver,
    setIsDraggingOver,
    uploadFiles,
  } = useMediaUpload({
    projectId: currentProject?.id ?? null,
    onUploaded: (media) => {
      setAttachments((prev) => [...prev, media]);
    },
  });

  useEffect(() => {
    setAttachments([]);
  }, [currentProject?.id]);

  const isKilled = currentProject?.status === "killed";
  const isPaused = currentProject?.status === "paused";
  const isInactive = isKilled || isPaused;
  const activeProjects = useMemo(
    () => projects.filter((p) => p.status === "active"),
    [projects],
  );
  const canSendToClaire = Boolean(currentProject) && !isInactive;
  const canBroadcastAll =
    isAssignedIssuesView &&
    !currentProject &&
    activeProjects.length > 0 &&
    Boolean(onBroadcastToAllProjects);
  const trimmed = input.trim();
  const isRequest = trimmed.length > 0;
  const isMultiline = input.includes("\n");
  const hasOtherProjects = projects.some((p) => p.id !== currentProject?.id);
  const canSwitchProjectTabs =
    Boolean(currentProject) &&
    !isAssignedIssuesView &&
    activeTab != null &&
    Boolean(onSelectTab);
  const canSwitchCrossProjectTabs =
    isAssignedIssuesView &&
    !currentProject &&
    crossProjectTab != null &&
    Boolean(onSelectCrossProjectTab);
  const hasTabActions = canSwitchProjectTabs || canSwitchCrossProjectTabs;

  const options = useMemo(
    () =>
      buildPaletteOptions({
        projects,
        currentProjectId: currentProject?.id ?? null,
        currentProjectKilled: isInactive,
        currentTab: canSwitchProjectTabs ? activeTab : null,
        crossProjectTab: canSwitchCrossProjectTabs ? crossProjectTab : null,
        tabIndicators,
        recentProjectIds,
        nextAssignedIssue,
        isAssignedIssuesView,
        rawInput: input,
        hasAttachments: attachments.length > 0,
      }),
    [
      projects,
      currentProject?.id,
      isInactive,
      canSwitchProjectTabs,
      activeTab,
      canSwitchCrossProjectTabs,
      crossProjectTab,
      tabIndicators,
      recentProjectIds,
      nextAssignedIssue,
      isAssignedIssuesView,
      input,
      attachments.length,
    ],
  );

  const firstEnabledIndex = useMemo(
    () => findFirstEnabledOptionIndex(options),
    [options],
  );
  const enabledOptionCount = useMemo(
    () => options.filter((o) => !isPaletteOptionDisabled(o)).length,
    [options],
  );
  const safeActiveIndex =
    activeIndex >= 0 &&
    activeIndex < options.length &&
    !isPaletteOptionDisabled(options[activeIndex])
      ? activeIndex
      : firstEnabledIndex;
  const selectedOption: PaletteOption | null =
    safeActiveIndex >= 0 ? options[safeActiveIndex] : null;

  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  // Reset highlighted option and broadcast confirmation whenever the query changes
  useEffect(() => {
    setActiveIndex(0);
    setConfirmingBroadcast(false);
  }, [input]);

  // Keep keyboard-selected row visible inside the scroll container
  useEffect(() => {
    if (safeActiveIndex < 0) return;
    optionRefs.current[safeActiveIndex]?.scrollIntoView({ block: "nearest" });
  }, [safeActiveIndex]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !sending) {
        e.preventDefault();
        if (confirmingBroadcast) {
          setConfirmingBroadcast(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, sending, confirmingBroadcast]);

  // Auto-grow textarea from 1 line up to 180px
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [input]);

  const canSendMessage =
    canSendToClaire && (isRequest || attachments.length > 0) && !isUploading;
  const canBroadcastMessage = canBroadcastAll && isRequest;

  const buildFullPrompt = () => {
    const mediaMarkdown = attachments.map((m) => m.markdown).join("\n");
    return trimmed && mediaMarkdown
      ? `${trimmed}\n\n${mediaMarkdown}`
      : trimmed || mediaMarkdown;
  };

  const handleSendToClaire = async () => {
    if (sending || !canSendMessage) return;
    setSendingTarget("issue");
    setError(null);
    try {
      await onSendToClaire(buildFullPrompt());
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not open issue for Claire.",
      );
    } finally {
      setSendingTarget(null);
    }
  };

  const handleSendToChat = async () => {
    if (sending || !canSendMessage || !onSendToChat) return;
    setSendingTarget("chat");
    setError(null);
    try {
      await onSendToChat(buildFullPrompt());
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not send message to chat.",
      );
    } finally {
      setSendingTarget(null);
    }
  };

  const handleBroadcastAll = async () => {
    if (sending || !canBroadcastMessage || !onBroadcastToAllProjects) return;
    if (!confirmingBroadcast) {
      setConfirmingBroadcast(true);
      setError(null);
      return;
    }
    setSendingTarget("broadcast");
    setError(null);
    try {
      await onBroadcastToAllProjects(trimmed);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not broadcast message to all projects.",
      );
      setConfirmingBroadcast(false);
    } finally {
      setSendingTarget(null);
    }
  };

  const handlePickProject = (projectId: string) => {
    if (sending) return;
    onSelectProject(projectId);
    onClose();
  };

  const handleSelectTab = (option: PaletteTabOption) => {
    if (sending) return;
    if (option.scope === "project") {
      onSelectTab?.(option.tab);
    } else {
      onSelectCrossProjectTab?.(option.tab);
    }
    onClose();
  };

  const handleJumpToIssue = (issue: AssignedIssueSummary) => {
    if (sending) return;
    onJumpToIssue(issue);
    onClose();
  };

  const handleOpenAssignedIssues = () => {
    if (sending) return;
    onOpenAssignedIssues();
    onClose();
  };

  const executeOption = (option: PaletteOption | null) => {
    if (!option || isPaletteOptionDisabled(option)) return;
    if (option.kind === "project") {
      handlePickProject(option.project.id);
    } else if (option.kind === "tab") {
      handleSelectTab(option);
    } else if (option.kind === "next_issue") {
      if (option.issue) handleJumpToIssue(option.issue);
    } else if (option.kind === "all_assigned_issues") {
      handleOpenAssignedIssues();
    } else if (option.kind === "broadcast_all") {
      void handleBroadcastAll();
    } else if (option.kind === "claire_chat") {
      void handleSendToChat();
    } else {
      void handleSendToClaire();
    }
  };

  const hasNavigableOptions = options.some(
    (o) =>
      o.kind !== "claire" &&
      o.kind !== "claire_chat" &&
      o.kind !== "broadcast_all" &&
      !isPaletteOptionDisabled(o),
  );
  const hasClaireOption = options.some(
    (o) => o.kind === "claire" || o.kind === "claire_chat",
  );
  const hasBroadcastOption = options.some((o) => o.kind === "broadcast_all");
  const hasIssueActions = Boolean(nextAssignedIssue) || !isAssignedIssuesView;
  const modEnterLabel = isMac ? "⌘↵" : "Ctrl+↵";

  const placeholder = canSendToClaire
    ? hasTabActions && hasOtherProjects
      ? "Switch tab, project, jump to issues, or ask agent…"
      : hasTabActions
        ? "Switch tab, jump to issues, or ask agent…"
        : hasOtherProjects && hasIssueActions
          ? "Switch project, jump to issues, or ask agent…"
          : hasOtherProjects
            ? "Switch project or say something to your agent…"
            : hasIssueActions
              ? "Go to issues or ask agent…"
              : "Ask your agent to check something or make a change…"
    : canBroadcastAll
      ? hasTabActions
        ? "Switch tab, project, jump to issues, or message all active projects…"
        : "Switch project, jump to issues, or message all active projects…"
      : hasTabActions && hasOtherProjects
        ? "Switch tab, project, or jump to issues…"
        : hasTabActions
          ? "Switch tab or jump to issues…"
          : hasOtherProjects && hasIssueActions
            ? "Switch project or jump to issues…"
            : hasOtherProjects
              ? "Switch project…"
              : hasIssueActions
                ? "Go to assigned issues…"
                : "This project is killed — agent is inactive.";

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 dark:bg-black/60 backdrop-blur-[2px] flex items-start justify-center pt-3 sm:pt-[15vh] p-3 sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !sending) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={
          hasTabActions || hasOtherProjects
            ? "Switch tab, project, or ask agent"
            : `Ask agent about ${currentProject?.name ?? "project"}`
        }
        onDragOver={(e) => {
          if (canSendToClaire && e.dataTransfer?.types?.includes("Files")) {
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
          if (!canSendToClaire) return;
          const files = extractMediaFilesFromDataTransfer(e.dataTransfer);
          setIsDraggingOver(false);
          if (files.length > 0) {
            e.preventDefault();
            void uploadFiles(files);
          }
        }}
        className={`w-full max-w-xl rounded-2xl bg-white dark:bg-[#111111] border shadow-2xl overflow-hidden transition-colors ${
          isDraggingOver
            ? "border-black dark:border-white"
            : "border-neutral-200 dark:border-neutral-800"
        }`}
      >
        {/* Unified input */}
        <div className="px-4 py-3 flex items-start gap-2.5">
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onPaste={(e) => {
              if (!canSendToClaire) return;
              const files = extractMediaFilesFromDataTransfer(e.clipboardData);
              if (files.length > 0) {
                e.preventDefault();
                void uploadFiles(files);
              }
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (
                e.key === "ArrowDown" &&
                enabledOptionCount > 1 &&
                !isMultiline
              ) {
                e.preventDefault();
                setConfirmingBroadcast(false);
                setActiveIndex(
                  stepEnabledOptionIndex(options, safeActiveIndex, 1),
                );
                return;
              }
              if (
                e.key === "ArrowUp" &&
                enabledOptionCount > 1 &&
                !isMultiline
              ) {
                e.preventDefault();
                setConfirmingBroadcast(false);
                setActiveIndex(
                  stepEnabledOptionIndex(options, safeActiveIndex, -1),
                );
                return;
              }
              if (e.key === "Enter") {
                if (e.metaKey || e.ctrlKey) {
                  if (canSendMessage) {
                    e.preventDefault();
                    if (selectedOption?.kind === "claire_chat" && onSendToChat) {
                      void handleSendToChat();
                    } else {
                      void handleSendToClaire();
                    }
                  } else if (canBroadcastMessage) {
                    e.preventDefault();
                    void handleBroadcastAll();
                  }
                  return;
                }
                if (!e.shiftKey) {
                  e.preventDefault();
                  if (confirmingBroadcast && canBroadcastMessage) {
                    void handleBroadcastAll();
                  } else {
                    executeOption(selectedOption);
                  }
                }
              }
            }}
            disabled={
              sending ||
              (!canSendToClaire &&
                !canBroadcastAll &&
                !hasOtherProjects &&
                !hasIssueActions &&
                !hasTabActions)
            }
            rows={1}
            placeholder={placeholder}
            aria-label="Switch tab, project, or message agent"
            className="flex-1 min-h-[28px] max-h-[180px] resize-none bg-transparent text-base sm:text-[15px] leading-7 text-neutral-950 dark:text-neutral-100 placeholder:text-neutral-400 dark:placeholder:text-neutral-500 focus:outline-none disabled:opacity-50"
          />

          <div className="flex items-center gap-1.5 pt-0.5 shrink-0">
            {canSendToClaire && currentProject && (
              <MediaAttachButton
                onFilesSelected={(files) => void uploadFiles(files)}
                disabled={sending}
                uploading={isUploading}
              />
            )}
            <VoiceInputButton
              value={input}
              onChange={setInput}
              inputRef={textareaRef}
              disabled={
                sending ||
                (!canSendToClaire &&
                  !canBroadcastAll &&
                  !hasOtherProjects &&
                  !hasIssueActions &&
                  !hasTabActions)
              }
              ariaLabel="Dictate message or command"
            />
            <kbd className="hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-mono text-neutral-400 dark:text-neutral-500 border border-neutral-200 dark:border-neutral-800 rounded">
              Esc
            </kbd>
            <button
              type="button"
              onClick={onClose}
              disabled={sending}
              aria-label="Close"
              className="inline-flex items-center justify-center w-9 h-9 sm:w-auto sm:h-auto sm:p-1 -mr-1 sm:mr-0 rounded-full text-neutral-400 hover:text-black dark:hover:text-white active:scale-95 transition-[colors,transform] cursor-pointer disabled:opacity-40"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {(attachments.length > 0 || uploadError) && (
          <div className="px-4 pb-3 space-y-2">
            {attachments.length > 0 && (
              <div className="flex items-center flex-wrap gap-2">
                {attachments.map((m) => (
                  <div
                    key={m.id}
                    className="group relative inline-flex items-center gap-1.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#161616] overflow-hidden pr-1"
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
                        setAttachments((prev) =>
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
            {uploadError && (
              <p className="text-xs text-red-600 dark:text-red-400">
                {uploadError}
              </p>
            )}
          </div>
        )}

        {/* Dynamic results & actions */}
        <div className="border-t border-neutral-100 dark:border-neutral-800/80 max-h-[50vh] overflow-y-auto py-1.5 px-2">
          {options.length > 0 ? (
            <div role="listbox" aria-label="Commands and projects" className="space-y-0.5">
              {options.map((option, idx) => {
                const isSelected = idx === safeActiveIndex;
                const prevKind = idx > 0 ? options[idx - 1].kind : null;
                const isIssueOption =
                  option.kind === "next_issue" ||
                  option.kind === "all_assigned_issues";
                const showIssueHeading =
                  isIssueOption &&
                  (prevKind === "project" || prevKind === "tab");
                const showTabHeading =
                  option.kind === "tab" && prevKind !== "tab";
                const showProjectHeading =
                  option.kind === "project" && prevKind !== "project";
                const showClaireHeading =
                  (option.kind === "claire" ||
                    option.kind === "claire_chat" ||
                    option.kind === "broadcast_all") &&
                  prevKind !== null &&
                  prevKind !== "claire" &&
                  prevKind !== "claire_chat" &&
                  prevKind !== "broadcast_all";

                if (option.kind === "tab") {
                  const TabIcon = getTabIcon(option);
                  return (
                    <div key={`tab-${option.scope}-${option.tab}`}>
                      {showTabHeading && (
                        <div
                          className={`px-2.5 pb-1 text-[10px] font-mono uppercase tracking-wider text-neutral-400 dark:text-neutral-500 ${
                            idx > 0 ? "pt-2.5" : "pt-1"
                          }`}
                        >
                          Switch tab
                        </div>
                      )}
                      <button
                        ref={(el) => {
                          optionRefs.current[idx] = el;
                        }}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        disabled={sending}
                        onMouseMove={() => {
                          if (activeIndex !== idx) setActiveIndex(idx);
                        }}
                        onClick={() => handleSelectTab(option)}
                        className={`w-full px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-3 transition-colors cursor-pointer disabled:opacity-50 ${
                          isSelected
                            ? "bg-neutral-100 dark:bg-neutral-800/90 text-neutral-950 dark:text-white"
                            : "text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-900/70"
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <TabIcon className="w-3.5 h-3.5 shrink-0 text-neutral-400 dark:text-neutral-500" />
                          {option.hasActiveDot ? (
                            <span
                              aria-hidden="true"
                              className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0"
                            />
                          ) : option.hasNotificationDot ? (
                            <span
                              aria-hidden="true"
                              className="w-2 h-2 rounded-full bg-blue-500 shrink-0"
                            />
                          ) : null}
                          <span className="text-sm font-medium truncate">
                            {option.label}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {option.badge && (
                            <span className="text-[11px] font-mono tabular-nums text-neutral-400 dark:text-neutral-500">
                              {option.badge}
                            </span>
                          )}
                          {isSelected && (
                            <CornerDownLeft className="w-3.5 h-3.5 text-neutral-400 dark:text-neutral-500 shrink-0" />
                          )}
                        </div>
                      </button>
                    </div>
                  );
                }

                if (option.kind === "all_assigned_issues") {
                  return (
                    <div key="all-assigned-issues">
                      {showIssueHeading && (
                        <div className="px-2.5 pt-2 pb-1 text-[10px] font-mono uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
                          Issues
                        </div>
                      )}
                      <button
                        ref={(el) => {
                          optionRefs.current[idx] = el;
                        }}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        disabled={sending}
                        onMouseMove={() => {
                          if (activeIndex !== idx) setActiveIndex(idx);
                        }}
                        onClick={handleOpenAssignedIssues}
                        className={`w-full px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-3 transition-colors cursor-pointer disabled:opacity-50 ${
                          isSelected
                            ? "bg-neutral-100 dark:bg-neutral-800/90 text-neutral-950 dark:text-white"
                            : "text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-900/70"
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <List className="w-3.5 h-3.5 shrink-0 text-neutral-500 dark:text-neutral-400" />
                          {unreadAssignedCount > 0 && (
                            <span
                              aria-hidden="true"
                              className="w-2 h-2 rounded-full bg-blue-500 shrink-0"
                            />
                          )}
                          <span className="text-sm font-medium truncate">
                            All issues assigned to me
                          </span>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {assignedIssuesCount > 0 && (
                            <span className="text-[11px] font-mono tabular-nums text-neutral-400 dark:text-neutral-500">
                              {assignedIssuesCount} open
                            </span>
                          )}
                          {isSelected && (
                            <CornerDownLeft className="w-3.5 h-3.5 text-neutral-400 dark:text-neutral-500 shrink-0" />
                          )}
                        </div>
                      </button>
                    </div>
                  );
                }

                if (option.kind === "next_issue") {
                  const issue = option.issue;
                  const isDisabled = sending || option.disabled || !issue;
                  const emptyLabel =
                    assignedIssuesCount > 0
                      ? "No other open issues assigned to you"
                      : "No open issues assigned to you";
                  return (
                    <div
                      key={issue ? `next-issue-${issue.id}` : "next-issue-empty"}
                    >
                      {showIssueHeading && (
                        <div className="px-2.5 pt-2 pb-1 text-[10px] font-mono uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
                          Issues
                        </div>
                      )}
                      <button
                        ref={(el) => {
                          optionRefs.current[idx] = el;
                        }}
                        type="button"
                        role="option"
                        aria-selected={isSelected && !isDisabled}
                        aria-disabled={isDisabled || undefined}
                        disabled={isDisabled}
                        onMouseMove={() => {
                          if (!isDisabled && activeIndex !== idx) {
                            setActiveIndex(idx);
                          }
                        }}
                        onClick={() => {
                          if (issue) handleJumpToIssue(issue);
                        }}
                        className={`w-full px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-3 transition-colors ${
                          isDisabled
                            ? "text-neutral-400 dark:text-neutral-600 cursor-not-allowed opacity-60"
                            : isSelected
                              ? "bg-neutral-100 dark:bg-neutral-800/90 text-neutral-950 dark:text-white cursor-pointer"
                              : "text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-900/70 cursor-pointer"
                        }`}
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <CircleDot
                            className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${
                              isDisabled
                                ? "text-neutral-300 dark:text-neutral-600"
                                : "text-neutral-500 dark:text-neutral-400"
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-sm font-medium truncate">
                                Next issue assigned to me
                              </span>
                              <span
                                className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[11px] font-mono tabular-nums leading-none shrink-0 ${
                                  assignedIssuesCount > 0
                                    ? isDisabled
                                      ? "bg-neutral-200 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
                                      : "bg-neutral-900 text-white dark:bg-white dark:text-[#0a0a0a]"
                                    : "border border-neutral-200 dark:border-neutral-800 text-neutral-500 dark:text-neutral-400"
                                }`}
                              >
                                {formatAssignedIssuesLeftLabel(
                                  assignedIssuesCount,
                                )}
                              </span>
                            </div>
                            <div
                              className={`mt-0.5 flex items-center gap-1.5 text-xs min-w-0 ${
                                isDisabled
                                  ? "text-neutral-400 dark:text-neutral-500"
                                  : "text-neutral-500 dark:text-neutral-400"
                              }`}
                            >
                              {issue ? (
                                <>
                                  {issue.isUnread && (
                                    <span
                                      aria-hidden="true"
                                      className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0"
                                    />
                                  )}
                                  <span className="truncate">
                                    <span className="font-mono">
                                      #{issue.number}
                                    </span>{" "}
                                    · {issue.title}
                                  </span>
                                </>
                              ) : (
                                <span className="truncate">{emptyLabel}</span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {issue && (
                            <span className="font-mono text-xs text-neutral-400 dark:text-neutral-500 max-w-[160px] truncate">
                              {issue.projectName}
                            </span>
                          )}
                          {isSelected && !isDisabled && (
                            <CornerDownLeft className="w-3.5 h-3.5 text-neutral-400 dark:text-neutral-500 shrink-0" />
                          )}
                        </div>
                      </button>
                    </div>
                  );
                }

                if (option.kind === "broadcast_all") {
                  return (
                    <div key="broadcast-all-action">
                      {showClaireHeading && (
                        <div className="px-2.5 pt-2 pb-1 text-[10px] font-mono uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
                          Broadcast
                        </div>
                      )}
                      <button
                        ref={(el) => {
                          optionRefs.current[idx] = el;
                        }}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        disabled={sending}
                        onMouseMove={() => {
                          if (activeIndex !== idx) setActiveIndex(idx);
                        }}
                        onClick={() => void handleBroadcastAll()}
                        className={`w-full px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-3 transition-colors cursor-pointer disabled:opacity-50 ${
                          confirmingBroadcast
                            ? "bg-amber-50 dark:bg-amber-950/30 text-amber-950 dark:text-amber-100 ring-1 ring-amber-300 dark:ring-amber-800/70"
                            : isSelected
                              ? "bg-neutral-100 dark:bg-neutral-800/90 text-neutral-950 dark:text-white"
                              : "text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-900/70"
                        }`}
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <Send className="w-3.5 h-3.5 mt-0.5 shrink-0 text-neutral-500 dark:text-neutral-400" />
                          <div className="min-w-0">
                            <div className="text-sm font-medium truncate">
                              {sending
                                ? `Sending to ${option.projectCount} active ${option.projectCount === 1 ? "project" : "projects"}…`
                                : confirmingBroadcast
                                  ? `Confirm send to all ${option.projectCount} active ${option.projectCount === 1 ? "project" : "projects"}`
                                  : `Send to all active projects`}
                            </div>
                            <div className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400 truncate">
                              {activeProjects.map((p) => p.name).join(", ")}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono text-xs text-neutral-400 dark:text-neutral-500">
                            {option.projectCount} active
                          </span>
                          {isSelected && (
                            <CornerDownLeft className="w-3.5 h-3.5 text-neutral-400 dark:text-neutral-500 shrink-0" />
                          )}
                        </div>
                      </button>
                    </div>
                  );
                }

                if (option.kind === "claire") {
                  return (
                    <div key="claire-action">
                      {showClaireHeading && (
                        <div className="px-2.5 pt-2 pb-1 text-[10px] font-mono uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
                          Agent
                        </div>
                      )}
                      <button
                        ref={(el) => {
                          optionRefs.current[idx] = el;
                        }}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        disabled={sending}
                        onMouseMove={() => {
                          if (activeIndex !== idx) setActiveIndex(idx);
                        }}
                        onClick={() => void handleSendToClaire()}
                        className={`w-full px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-3 transition-colors cursor-pointer disabled:opacity-50 ${
                          isSelected
                            ? "bg-neutral-100 dark:bg-neutral-800/90 text-neutral-950 dark:text-white"
                            : "text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-900/70"
                        }`}
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <CircleDot className="w-3.5 h-3.5 mt-0.5 shrink-0 text-neutral-500 dark:text-neutral-400" />
                          <div className="min-w-0">
                            <div className="text-sm font-medium truncate">
                              {sendingTarget === "issue"
                                ? "Opening issue…"
                                : "Open issue"}
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400">
                              {activeRun ? (
                                <>
                                  <span
                                    aria-hidden="true"
                                    className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0"
                                  />
                                  <span className="truncate">
                                    Running: {activeRun.currentStep}
                                  </span>
                                </>
                              ) : (
                                <span className="truncate">
                                  Opens an issue so you see live progress &amp; result
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {currentProject && (
                            <span className="font-mono text-xs text-neutral-400 dark:text-neutral-500 max-w-[140px] truncate">
                              {currentProject.name}
                            </span>
                          )}
                          {isSelected && (
                            <CornerDownLeft className="w-3.5 h-3.5 text-neutral-400 dark:text-neutral-500 shrink-0" />
                          )}
                        </div>
                      </button>
                    </div>
                  );
                }

                if (option.kind === "claire_chat") {
                  if (!onSendToChat) return null;
                  return (
                    <div key="claire-chat-action">
                      {showClaireHeading && (
                        <div className="px-2.5 pt-2 pb-1 text-[10px] font-mono uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
                          Agent
                        </div>
                      )}
                      <button
                        ref={(el) => {
                          optionRefs.current[idx] = el;
                        }}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        disabled={sending}
                        onMouseMove={() => {
                          if (activeIndex !== idx) setActiveIndex(idx);
                        }}
                        onClick={() => void handleSendToChat()}
                        className={`w-full px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-3 transition-colors cursor-pointer disabled:opacity-50 ${
                          isSelected
                            ? "bg-neutral-100 dark:bg-neutral-800/90 text-neutral-950 dark:text-white"
                            : "text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-900/70"
                        }`}
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <MessageSquare className="w-3.5 h-3.5 mt-0.5 shrink-0 text-neutral-500 dark:text-neutral-400" />
                          <div className="min-w-0">
                            <div className="text-sm font-medium truncate">
                              {sendingTarget === "chat"
                                ? "Sending to chat…"
                                : "Send to my chat"}
                            </div>
                            <div className="mt-0.5 flex items-center gap-1 text-xs text-neutral-500 dark:text-neutral-400">
                              <Lock className="w-3 h-3 shrink-0" />
                              <span className="truncate">
                                Private chat (only visible to you)
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono text-xs text-neutral-400 dark:text-neutral-500">
                            Chat
                          </span>
                          {isSelected && (
                            <CornerDownLeft className="w-3.5 h-3.5 text-neutral-400 dark:text-neutral-500 shrink-0" />
                          )}
                        </div>
                      </button>
                    </div>
                  );
                }

                const proj = option.project;
                return (
                  <div key={proj.id}>
                    {showProjectHeading && (
                      <div
                        className={`px-2.5 pb-1 text-[10px] font-mono uppercase tracking-wider text-neutral-400 dark:text-neutral-500 ${
                          idx > 0 ? "pt-2.5" : "pt-1"
                        }`}
                      >
                        Switch project
                      </div>
                    )}
                    <button
                      ref={(el) => {
                        optionRefs.current[idx] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={sending}
                      onMouseMove={() => {
                        if (activeIndex !== idx) setActiveIndex(idx);
                      }}
                      onClick={() => handlePickProject(proj.id)}
                      className={`w-full px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-3 transition-colors cursor-pointer disabled:opacity-50 ${
                        isSelected
                          ? "bg-neutral-100 dark:bg-neutral-800/90 text-neutral-950 dark:text-white"
                          : "text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-900/70"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <ArrowRight className="w-3.5 h-3.5 shrink-0 text-neutral-400 dark:text-neutral-500" />
                        {proj.unreadIssuesCount > 0 && (
                          <span
                            aria-hidden="true"
                            className="w-2 h-2 rounded-full bg-blue-500 shrink-0"
                          />
                        )}
                        <span className="text-sm font-medium truncate">
                          {proj.name}
                        </span>
                        {proj.status === "paused" && (
                          <span className="text-[11px] font-mono text-amber-600 dark:text-amber-400 shrink-0">
                            paused
                          </span>
                        )}
                        {proj.status === "killed" && (
                          <span className="text-[11px] font-mono text-neutral-400 dark:text-neutral-500 shrink-0">
                            killed
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {proj.unreadIssuesCount > 0 && (
                          <span className="text-[11px] font-mono text-neutral-400 dark:text-neutral-500">
                            {proj.unreadIssuesCount} unread
                          </span>
                        )}
                        {isSelected && (
                          <CornerDownLeft className="w-3.5 h-3.5 text-neutral-400 dark:text-neutral-500 shrink-0" />
                        )}
                      </div>
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="px-2.5 py-3 text-xs text-neutral-500 dark:text-neutral-400 space-y-1">
              <div>
                {isPaused
                  ? trimmed
                    ? "No matching results. This project is paused — resume it to wake agents."
                    : "This project is paused — resume it to wake agents."
                  : isKilled
                    ? trimmed
                      ? "No matching results. This project is killed — agents are inactive."
                      : "This project is killed — agents are inactive."
                    : canSendToClaire
                      ? "Type a message to send to your agent."
                      : "No matching results."}
              </div>
              {activeRun && canSendToClaire && (
                <div className="flex items-center gap-1.5 text-neutral-500 dark:text-neutral-400">
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0"
                  />
                  <span className="truncate">
                    Running: {activeRun.currentStep}
                  </span>
                </div>
              )}
            </div>
          )}

          {confirmingBroadcast && canBroadcastMessage && (
            <div className="mx-1 mt-2 mb-1 px-3 py-2.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/30 text-xs text-amber-950 dark:text-amber-100 space-y-1.5">
              <div className="font-medium">
                Double-check: send this message to all {activeProjects.length} active{" "}
                {activeProjects.length === 1 ? "project" : "projects"}?
              </div>
              <div className="text-[11px] text-amber-800 dark:text-amber-300 truncate">
                {activeProjects.map((p) => p.name).join(", ")}
              </div>
              <div className="text-[11px] text-amber-700 dark:text-amber-400">
                Press <kbd className="font-mono">↵</kbd> again or click Confirm send ·{" "}
                <kbd className="font-mono">Esc</kbd> to cancel.
              </div>
            </div>
          )}

          {error && (
            <p className="px-2.5 pt-2 pb-1 text-xs text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 border-t border-neutral-100 dark:border-neutral-800/80 bg-neutral-50/70 dark:bg-[#0d0d0d] flex items-center justify-between gap-3">
          <span className="text-[11px] text-neutral-400 dark:text-neutral-500 truncate">
            <span className="hidden sm:inline">
              {confirmingBroadcast
                ? `↵ or ${modEnterLabel} confirm broadcast · Esc cancel`
                : hasNavigableOptions && hasClaireOption
                  ? `↑↓ navigate · ↵ select · ${modEnterLabel} open issue`
                  : hasNavigableOptions && hasBroadcastOption
                    ? `↑↓ navigate · ↵ select · ${modEnterLabel} send to all`
                    : hasNavigableOptions
                      ? canSendToClaire
                        ? "↑↓ navigate · ↵ select · Type to message agent"
                        : canBroadcastAll
                          ? "↑↓ navigate · ↵ select · Type to message all projects"
                          : "↑↓ navigate · ↵ select"
                      : hasClaireOption
                        ? "↵ open issue · ↓ ↵ send to chat · Shift+↵ newline"
                        : hasBroadcastOption
                          ? "↵ arm broadcast (requires 2nd confirmation) · Shift+↵ newline"
                          : canSendToClaire
                            ? "Type to open an issue or chat · Shift+↵ newline"
                            : "Updates post to Issues & Log"}
            </span>
            <span className="sm:hidden">
              {confirmingBroadcast
                ? "Tap Confirm send to broadcast"
                : hasTabActions || hasOtherProjects || hasIssueActions
                  ? canSendToClaire
                    ? "Tap an action or type to message agent"
                    : canBroadcastAll
                      ? "Tap an action or type to message all"
                      : "Tap an action"
                  : "Opens an issue or private chat"}
            </span>
          </span>

          {canSendToClaire && (
            <div className="flex items-center gap-1.5 shrink-0">
              {onSendToChat && (
                <button
                  type="button"
                  onClick={() => void handleSendToChat()}
                  disabled={sending || !canSendMessage}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:border-neutral-400 dark:hover:border-neutral-500 disabled:opacity-40 transition-colors cursor-pointer disabled:cursor-default shrink-0"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>{sendingTarget === "chat" ? "Sending…" : "Chat"}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleSendToClaire()}
                disabled={sending || !canSendMessage}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 disabled:opacity-40 transition-opacity cursor-pointer disabled:cursor-default shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {sendingTarget === "issue"
                    ? "Opening…"
                    : isUploading
                      ? "Uploading…"
                      : "Open issue"}
                </span>
              </button>
            </div>
          )}

          {canBroadcastAll && (
            <div className="flex items-center gap-1.5 shrink-0">
              {confirmingBroadcast && (
                <button
                  type="button"
                  onClick={() => setConfirmingBroadcast(false)}
                  disabled={sending}
                  className="px-2.5 py-1.5 rounded-full text-xs text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white transition-colors cursor-pointer disabled:opacity-40"
                >
                  Cancel
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleBroadcastAll()}
                disabled={sending || !isRequest}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium transition-opacity cursor-pointer disabled:opacity-40 disabled:cursor-default shrink-0 ${
                  confirmingBroadcast
                    ? "bg-amber-600 text-white hover:bg-amber-700"
                    : "bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90"
                }`}
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {sending
                    ? "Sending…"
                    : confirmingBroadcast
                      ? `Confirm send (${activeProjects.length})`
                      : `Send to all (${activeProjects.length})`}
                </span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
