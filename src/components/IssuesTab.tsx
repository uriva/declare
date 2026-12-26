import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, Check, Clock, FileAudio, Film, Link2, MessageSquare, MoreHorizontal, RotateCcw, X } from "lucide-react";
import type {
  AgentRun,
  DocVersion,
  Issue,
  IssueAction,
  ProjectLock,
  VaultSecret,
} from "../types";
import { computeProposedDocDiff } from "../../worker/lib/diff";
import { DiffView } from "./DiffView";
import { detectTextDirection } from "../lib/bidi";
import {
  buildIssueThreadEntries,
  computeExpandedHistoryScrollTop,
  computeMobileChromeHidden,
  findLatestProposedEditTarget,
  isIssueTitleScrolledPast,
  isOptimisticCommentId,
  matchesScrollToBottomTarget,
  partitionComments,
  resolveVisibleNewDivider,
  shouldScrollIssueToBottom,
  type IssueScrollToBottomTarget,
  type IssueThreadEntry,
} from "../lib/comments";
import { findActiveIssueActions } from "../lib/issueActions";
import { findLatestVaultRequestsTarget } from "../lib/vaultRequests";
import { IssueVaultRequestCard } from "./IssueVaultRequestCard";
import {
  formatAssigneeLabel,
  formatAssigneeTitle,
  formatFullTimestamp,
  formatTimestamp,
  formatUserHandle,
} from "../lib/format";
import {
  buildIssueTree,
  DEFAULT_ISSUE_FILTER,
  filterAndSortIssues,
  isAcknowledgeableByViewer,
  isAssignedToOwner,
  isInUserQueue,
  isSnoozedForViewer,
  shouldShowIssueReplyComposer,
  sortSubIssues,
  type IssueFilter,
  type IssueTreeNode,
} from "../lib/issues";
import { formatSnoozeUntil } from "../lib/snooze";
import {
  getTagBadgePresentation,
  resolveIssueTag,
  type ResolvedIssueTag,
} from "../lib/issueTag";
import { getActiveIssueWork, type ActiveIssueWork } from "../lib/runs";
import {
  countNewCommentsFromDivider,
  findFirstUnreadCommentId,
} from "../lib/unread";
import {
  buildCommentHash,
  buildIssueCommentUrl,
  buildIssuePath,
  buildIssueUrl,
  parseCommentHash,
} from "../lib/urls";
import {
  extractDeclareMediaRefsFromMarkdown,
  extractMediaFilesFromDataTransfer,
  insertMarkdownAtCursor,
  replaceFirstExact,
} from "../lib/media";
import { useMediaUpload } from "../lib/useMediaUpload";
import { Markdown } from "./Markdown";
import { MediaGalleryProvider } from "./MediaBlock";
import { MediaAttachButton } from "./MediaAttachButton";
import { SnoozeIssueModal } from "./SnoozeIssueModal";
import { VoiceInputButton } from "./VoiceInputButton";

interface IssuesTabProps {
  projectId: string;
  projectSlug: string;
  latestDoc: string;
  versions?: DocVersion[];
  issues: Issue[];
  secrets?: VaultSecret[];
  runs?: AgentRun[];
  locks?: ProjectLock[];
  viewerEmail: string | null;
  selectedIssueNumber: number | null;
  scrollToBottomTarget?: IssueScrollToBottomTarget | null;
  mobileChromeHidden?: boolean;
  onMobileChromeHiddenChange?: (hidden: boolean) => void;
  onSelectIssueNumber: (issueNumber: number | null) => void;
  onCopyLink: (issueNumber: number) => void;
  onCopyCommentLink?: (issueNumber: number) => void;
  onReply: (
    issueId: string,
    body: string,
    reassignToClaire: boolean,
    wakeClaire?: boolean,
  ) => Promise<void>;
  onCloseIssue?: (issueId: string, summary?: string) => Promise<void>;
  onReopenIssue?: (issueId: string) => Promise<void>;
  onVaultRequestCompleted?: (message: string) => Promise<void> | void;
  onMarkRead: (issueId: string) => void;
  onMarkUnread: (issueId: string) => void;
  onAcknowledge?: (issueId: string) => void;
  onSnooze?: (issueId: string, snoozedUntil: number) => Promise<void> | void;
  onUnsnooze?: (issueId: string) => Promise<void> | void;
  onMarkAllRead: (issueIds: string[]) => void;
  onTriggerKill?: () => void;
}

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

const AssignBackCheckbox = memo(
  ({
    checked,
    onChange,
  }: {
    checked: boolean;
    onChange: (checked: boolean) => void;
  }) => (
    <label className="relative inline-flex items-center gap-2 min-h-[36px] sm:min-h-0 py-1 sm:py-0 text-xs text-neutral-500 dark:text-neutral-400 cursor-pointer select-none">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="sr-only peer"
      />
      <span
        aria-hidden="true"
        className={`inline-flex items-center justify-center w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0 rounded-[4px] border transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-neutral-900/30 dark:peer-focus-visible:ring-white/30 ${
          checked
            ? "bg-neutral-900 border-neutral-900 text-white dark:bg-white dark:border-white dark:text-[#0a0a0a]"
            : "bg-transparent border-neutral-300 dark:border-neutral-700"
        }`}
      >
        {checked && <Check className="w-3 h-3 sm:w-2.5 sm:h-2.5" strokeWidth={3} />}
      </span>
      Assign back to agent
    </label>
  ),
);
AssignBackCheckbox.displayName = "AssignBackCheckbox";

const QuickActionButtons = ({
  actions,
  busy,
  pendingLabel,
  onSelect,
}: {
  actions: IssueAction[];
  busy: boolean;
  pendingLabel: string | null;
  onSelect: (action: IssueAction) => void;
}) => (
  <div className="flex items-center flex-wrap gap-2 pt-1">
    {actions.map((action) => {
      const isPending = busy && pendingLabel === action.label;
      const isPrimary = action.style === "primary";
      return (
        <button
          key={action.label}
          type="button"
          disabled={busy}
          onClick={() => onSelect(action)}
          className={`min-h-[42px] sm:min-h-0 px-4 py-2.5 sm:px-3.5 sm:py-1.5 rounded-2xl text-[13px] sm:text-xs font-medium text-left leading-snug active:scale-[0.98] transition-[colors,transform] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
            isPrimary
              ? "bg-neutral-950 text-white hover:bg-neutral-800 dark:bg-white dark:text-[#0a0a0a] dark:hover:bg-neutral-200"
              : "bg-white dark:bg-[#0f0f0f] border border-neutral-200 dark:border-neutral-700 text-neutral-800 dark:text-neutral-200 hover:border-neutral-900 hover:text-black dark:hover:border-neutral-400 dark:hover:text-white"
          }`}
        >
          {isPending ? "Sending..." : action.label}
        </button>
      );
    })}
  </div>
);

const findBaseDocAt = (
  versions: DocVersion[] | undefined,
  proposedAt: number | undefined,
): string | null => {
  if (!versions || versions.length === 0 || proposedAt == null) return null;
  let best: DocVersion | null = null;
  for (const v of versions) {
    if (v.createdAt <= proposedAt && (!best || v.version > best.version)) {
      best = v;
    }
  }
  return best?.content ?? null;
};

const ProposedDocDiff = ({
  latestDoc,
  versions,
  proposedAt,
  proposedDocEdit,
  docExcerpt,
  isLatestActive,
}: {
  latestDoc: string;
  versions?: DocVersion[];
  proposedAt?: number;
  proposedDocEdit: string;
  docExcerpt: string | null;
  isLatestActive: boolean;
}) => {
  const baseDoc = findBaseDocAt(versions, proposedAt);
  const { items: diffItems, additions, removals } = computeProposedDocDiff(
    latestDoc,
    proposedDocEdit,
    docExcerpt,
    baseDoc,
    2,
  );

  return (
    <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0e0e0e] overflow-hidden">
      <div className="px-3.5 py-2.5 border-b border-neutral-200/80 dark:border-neutral-800 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-xs font-mono">
          <span className="text-neutral-600 dark:text-neutral-300">
            Proposed document change
          </span>
          {additions > 0 && (
            <span className="text-emerald-600 dark:text-emerald-400">
              +{additions}
            </span>
          )}
          {removals > 0 && (
            <span className="text-red-600 dark:text-red-400">
              −{removals}
            </span>
          )}
        </div>
        {isLatestActive && diffItems.length > 0 && (
          <span className="text-xs text-neutral-400 dark:text-neutral-500 shrink-0">
            Reply to approve · agent merges
          </span>
        )}
      </div>

      <div className="p-3 overflow-x-auto">
        <DiffView
          items={diffItems}
          size="xs"
          emptyMessage="Matches current document."
        />
      </div>
    </div>
  );
};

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

const AssigneeBadge = ({
  issue,
  viewerEmail,
  activeWork = null,
}: {
  issue: Issue;
  viewerEmail: string | null;
  activeWork?: ActiveIssueWork | null;
}) => {
  if (issue.status !== "open") {
    return (
      <span
        title={
          issue.status === "overridden"
            ? "Force-closed manually without waiting for agent"
            : undefined
        }
        className="text-xs font-mono text-neutral-400 dark:text-neutral-500"
      >
        {issue.status}
      </span>
    );
  }

  const label = formatAssigneeLabel(
    issue.assigneeType,
    issue.assigneeLabel,
    issue.nextWakeAt,
  );
  const assigneeTitle = formatAssigneeTitle(
    issue.assigneeType,
    issue.assigneeLabel,
    issue.nextWakeAt,
  );
  const workTitle = activeWork
    ? `${activeWork.agentName} is working on this now${activeWork.note ? ` · ${activeWork.note}` : ""}`
    : assigneeTitle;

  if (isAssignedToOwner(issue, viewerEmail)) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <span
          title={assigneeTitle}
          className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-mono font-medium bg-neutral-900 text-white dark:bg-white dark:text-[#0a0a0a]"
        >
          <span
            aria-hidden="true"
            className="w-1.5 h-1.5 rounded-full bg-white dark:bg-neutral-900 shrink-0"
          />
          assignee: {label} (you)
        </span>
        {activeWork && (
          <span
            title={workTitle}
            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-mono border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
          >
            <span
              aria-hidden="true"
              className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0"
            />
            working
          </span>
        )}
      </span>
    );
  }

  if (activeWork) {
    return (
      <span
        title={workTitle}
        className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-mono border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
      >
        <span
          aria-hidden="true"
          className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0"
        />
        assignee: {label} · working
      </span>
    );
  }

  return (
    <span
      title={assigneeTitle}
      className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-mono border border-neutral-200 dark:border-neutral-800 text-neutral-500 dark:text-neutral-400"
    >
      assignee: {label}
    </span>
  );
};

export const IssuesTab = ({
  projectId,
  projectSlug,
  latestDoc,
  versions,
  issues,
  secrets = [],
  runs = [],
  locks = [],
  viewerEmail,
  selectedIssueNumber,
  scrollToBottomTarget = null,
  mobileChromeHidden = false,
  onMobileChromeHiddenChange,
  onSelectIssueNumber,
  onCopyLink,
  onCopyCommentLink,
  onReply,
  onCloseIssue,
  onReopenIssue,
  onVaultRequestCompleted,
  onMarkRead,
  onMarkUnread,
  onAcknowledge,
  onSnooze,
  onUnsnooze,
  onMarkAllRead,
  onTriggerKill,
}: IssuesTabProps) => {
  const [filter, setFilter] = useState<IssueFilter>(DEFAULT_ISSUE_FILTER);
  const [snoozeModalIssue, setSnoozeModalIssue] = useState<Issue | null>(null);
  const [replyText, setReplyText] = useState("");
  const [isReplyComposerOpen, setIsReplyComposerOpen] = useState(false);
  const [reassignToClaire, setReassignToClaire] = useState(true);
  const [pendingActionLabel, setPendingActionLabel] = useState<string | null>(
    null,
  );
  const [copiedNumber, setCopiedNumber] = useState<number | null>(null);
  const [copiedCommentId, setCopiedCommentId] = useState<string | null>(null);
  const [highlightedCommentId, setHighlightedCommentId] = useState<
    string | null
  >(() =>
    typeof window !== "undefined"
      ? parseCommentHash(window.location.hash)
      : null,
  );
  const [newCommentDividerId, setNewCommentDividerId] = useState<string | null>(
    null,
  );
  const [isNewBelowFold, setIsNewBelowFold] = useState(false);
  const [isTitleSticky, setIsTitleSticky] = useState(false);
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(max-width: 639px)").matches
      : false,
  );
  const [showIssueActionsMenu, setShowIssueActionsMenu] = useState(false);
  const issueActionsMenuRef = useRef<HTMLDivElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [showAllComments, setShowAllComments] = useState(false);
  const [maxHiddenComments, setMaxHiddenComments] = useState<number | null>(
    null,
  );
  const [scrollToBottomNonce, setScrollToBottomNonce] = useState(0);
  const [activeBottomPinNonce, setActiveBottomPinNonce] = useState<
    number | null
  >(null);
  const [now, setNow] = useState(Date.now);
  const skipAutoReadIssueIdRef = useRef<string | null>(null);
  const issueScrollRef = useRef<HTMLDivElement | null>(null);
  const issuesListScrollRef = useRef<HTMLDivElement | null>(null);
  const issueContentRef = useRef<HTMLDivElement | null>(null);
  const mobileChromeHiddenRef = useRef(mobileChromeHidden);
  mobileChromeHiddenRef.current = mobileChromeHidden;
  const chromeScrollStateRef = useRef({
    prevScrollTop: 0,
    accumulatedDelta: 0,
    lockedUntil: 0,
  });
  const issueTitleRef = useRef<HTMLHeadingElement | null>(null);
  const replyTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const newDividerRef = useRef<HTMLDivElement | null>(null);
  const selectedIssueIdRef = useRef<string | null>(null);
  const pendingScrollToBottomRef = useRef(false);
  const pendingExpandAnchorRef = useRef<{
    issueId: string;
    anchorCommentId: string | null;
    anchorTopBefore: number | null;
    scrollHeightBefore: number;
  } | null>(null);
  const consumedScrollToBottomNonceRef = useRef<number | null>(null);
  const scrollToBottomTargetRef = useRef<IssueScrollToBottomTarget | null>(
    scrollToBottomTarget,
  );
  scrollToBottomTargetRef.current = scrollToBottomTarget;
  const lastScrolledHighlightRef = useRef<string | null>(null);
  const placeholderSeqRef = useRef(0);
  const placeholderByFileRef = useRef<WeakMap<File, string>>(new WeakMap());

  const {
    isUploading,
    uploadError,
    clearUploadError,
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
      const el = replyTextareaRef.current;
      const selStart = el && document.activeElement === el ? el.selectionStart : undefined;
      const selEnd = el && document.activeElement === el ? el.selectionEnd : undefined;
      setReplyText((curr) => {
        const inserted = insertMarkdownAtCursor(curr, placeholder, selStart, selEnd);
        return inserted.value;
      });
    },
    onUploaded: (media, file) => {
      const placeholder = placeholderByFileRef.current.get(file);
      if (placeholder) {
        setReplyText((curr) =>
          curr.includes(placeholder)
            ? replaceFirstExact(curr, placeholder, media.markdown)
            : insertMarkdownAtCursor(curr, media.markdown).value,
        );
      } else {
        setReplyText((curr) => insertMarkdownAtCursor(curr, media.markdown).value);
      }
    },
    onFailed: (file) => {
      const placeholder = placeholderByFileRef.current.get(file);
      if (placeholder) {
        setReplyText((curr) => replaceFirstExact(curr, placeholder, ""));
      }
    },
  });

  const replyMediaRefs = useMemo(
    () => extractDeclareMediaRefsFromMarkdown(replyText),
    [replyText],
  );

  const hasAnyRunningRow = runs.some((r) => r.status === "running");
  useEffect(() => {
    setNow(Date.now());
    if (!hasAnyRunningRow) return;
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, [hasAnyRunningRow, runs]);

  // Reset filter to "Assigned to you" when switching projects
  useEffect(() => {
    setFilter(DEFAULT_ISSUE_FILTER);
  }, [projectSlug]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 639px)");
    const onChange = () => setIsMobile(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (!showIssueActionsMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        issueActionsMenuRef.current &&
        !issueActionsMenuRef.current.contains(e.target as Node)
      ) {
        setShowIssueActionsMenu(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowIssueActionsMenu(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [showIssueActionsMenu]);

  useLayoutEffect(() => {
    const el = replyTextareaRef.current;
    if (!el) return;
    if (!isMobile) {
      el.style.height = "";
      return;
    }
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [replyText, isMobile, isReplyComposerOpen, selectedIssueNumber]);

  // Reset composer, divider, and collapse state when navigating between issues
  useEffect(() => {
    setReplyText("");
    setIsReplyComposerOpen(false);
    setShowIssueActionsMenu(false);
    setSnoozeModalIssue(null);
    clearUploadError();
    setIsDraggingOver(false);
    setShowAllComments(false);
    setMaxHiddenComments(null);
    setNewCommentDividerId(null);
    setIsNewBelowFold(false);
    setIsTitleSticky(false);
    pendingScrollToBottomRef.current = false;
    pendingExpandAnchorRef.current = null;
    lastScrolledHighlightRef.current = null;
    if (selectedIssueNumber == null) {
      skipAutoReadIssueIdRef.current = null;
    }
    const nextHighlight =
      typeof window !== "undefined"
        ? parseCommentHash(window.location.hash)
        : null;
    setHighlightedCommentId(nextHighlight);
    const shouldKeepBottomScroll = matchesScrollToBottomTarget(
      scrollToBottomTargetRef.current,
      projectSlug,
      selectedIssueNumber,
    );
    if (!shouldKeepBottomScroll) {
      setActiveBottomPinNonce(null);
    }
    if (!nextHighlight && !shouldKeepBottomScroll && issueScrollRef.current) {
      issueScrollRef.current.scrollTop = 0;
    }
  }, [selectedIssueNumber, projectSlug]);

  useEffect(() => {
    const onHashChange = () => {
      lastScrolledHighlightRef.current = null;
      setHighlightedCommentId(parseCommentHash(window.location.hash));
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const selectedIssue =
    selectedIssueNumber != null
      ? (issues.find((i) => i.number === selectedIssueNumber) ?? null)
      : null;
  selectedIssueIdRef.current = selectedIssue?.id ?? null;

  const selectedThreadEntries = selectedIssue
    ? buildIssueThreadEntries(selectedIssue)
    : [];
  const selectedThreadCount = selectedThreadEntries.length;

  // Automatically mark an open unread issue as read when actively viewing it
  useEffect(() => {
    if (!selectedIssue || !selectedIssue.isUnread) return;
    if (skipAutoReadIssueIdRef.current === selectedIssue.id) return;

    const markIfVisible = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        return;
      }
      if (viewerEmail) {
        const firstNewId = findFirstUnreadCommentId(
          selectedIssue.comments ?? [],
          viewerEmail,
          selectedIssue.lastReadAt ?? null,
        );
        if (firstNewId) {
          setNewCommentDividerId((curr) => curr ?? firstNewId);
        }
      }
      onMarkRead(selectedIssue.id);
    };

    markIfVisible();
    document.addEventListener("visibilitychange", markIfVisible);
    return () => {
      document.removeEventListener("visibilitychange", markIfVisible);
    };
  }, [
    selectedIssue?.id,
    selectedIssue?.isUnread,
    selectedThreadCount,
    viewerEmail,
    onMarkRead,
  ]);

  useEffect(() => {
    if (!selectedIssue || !highlightedCommentId) return;
    const scrollKey = `${selectedIssue.id}:${highlightedCommentId}`;
    if (lastScrolledHighlightRef.current === scrollKey) return;
    const hasMatch = selectedThreadEntries.some(
      (entry) => entry.id === highlightedCommentId,
    );
    if (!hasMatch) return;
    const el = document.getElementById(`comment-${highlightedCommentId}`);
    if (el) {
      lastScrolledHighlightRef.current = scrollKey;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [selectedIssue?.id, selectedThreadCount, highlightedCommentId]);

  useLayoutEffect(() => {
    const el = issueScrollRef.current;
    if (!el || !selectedIssue) return;
    if (
      shouldScrollIssueToBottom({
        target: scrollToBottomTarget,
        projectSlug,
        issueNumber: selectedIssue.number,
        consumedNonce: consumedScrollToBottomNonceRef.current,
        highlightedCommentId,
      })
    ) {
      const nonce = scrollToBottomTarget!.nonce;
      consumedScrollToBottomNonceRef.current = nonce;
      el.scrollTop = el.scrollHeight;
      setActiveBottomPinNonce(nonce);
      return;
    }
    if (
      activeBottomPinNonce != null &&
      scrollToBottomTarget?.nonce === activeBottomPinNonce &&
      !highlightedCommentId &&
      matchesScrollToBottomTarget(
        scrollToBottomTarget,
        projectSlug,
        selectedIssue.number,
      )
    ) {
      el.scrollTop = el.scrollHeight;
      return;
    }
    if (!pendingScrollToBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
    if (!busy) {
      pendingScrollToBottomRef.current = false;
    }
  }, [
    selectedIssue?.id,
    selectedIssue?.number,
    selectedThreadCount,
    scrollToBottomNonce,
    scrollToBottomTarget,
    activeBottomPinNonce,
    projectSlug,
    highlightedCommentId,
    busy,
  ]);

  useLayoutEffect(() => {
    const pending = pendingExpandAnchorRef.current;
    if (!pending || !showAllComments) return;
    pendingExpandAnchorRef.current = null;
    const scrollEl = issueScrollRef.current;
    if (!scrollEl || !selectedIssue || selectedIssue.id !== pending.issueId) {
      return;
    }
    const anchorEl = pending.anchorCommentId
      ? document.getElementById(`comment-${pending.anchorCommentId}`)
      : null;
    const nextScrollTop = computeExpandedHistoryScrollTop({
      currentScrollTop: scrollEl.scrollTop,
      anchorTopBefore: pending.anchorTopBefore,
      anchorTopAfter: anchorEl ? anchorEl.getBoundingClientRect().top : null,
      scrollHeightBefore: pending.scrollHeightBefore,
      scrollHeightAfter: scrollEl.scrollHeight,
    });
    scrollEl.scrollTop = nextScrollTop;
    chromeScrollStateRef.current.prevScrollTop = scrollEl.scrollTop;
    chromeScrollStateRef.current.accumulatedDelta = 0;
  }, [showAllComments, selectedIssue?.id]);

  // Keep pinned to the bottom briefly after jumping to an issue while the New
  // divider, async refresh comments, keyboard dismissal, or media settle;
  // disengage immediately on any manual user scroll interaction.
  useEffect(() => {
    if (
      activeBottomPinNonce == null ||
      !selectedIssue ||
      highlightedCommentId ||
      scrollToBottomTarget?.nonce !== activeBottomPinNonce ||
      !matchesScrollToBottomTarget(
        scrollToBottomTarget,
        projectSlug,
        selectedIssue.number,
      )
    ) {
      return;
    }

    const scrollEl = issueScrollRef.current;
    if (!scrollEl) return;

    let released = false;
    const pinToBottom = () => {
      if (released) return;
      scrollEl.scrollTop = scrollEl.scrollHeight;
    };

    pinToBottom();

    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      pinToBottom();
      raf2 = window.requestAnimationFrame(pinToBottom);
    });

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(pinToBottom);
      ro.observe(scrollEl);
      if (issueContentRef.current) {
        ro.observe(issueContentRef.current);
      }
    }

    const release = () => {
      if (released) return;
      released = true;
      setActiveBottomPinNonce((curr) =>
        curr === activeBottomPinNonce ? null : curr,
      );
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === "ArrowUp" ||
        e.key === "PageUp" ||
        e.key === "Home" ||
        e.key === " "
      ) {
        release();
      }
    };

    scrollEl.addEventListener("wheel", release, { passive: true });
    scrollEl.addEventListener("touchstart", release, { passive: true });
    scrollEl.addEventListener("pointerdown", release, { passive: true });
    window.addEventListener("keydown", onKeyDown);

    const timeoutId = window.setTimeout(release, 1500);

    return () => {
      released = true;
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
      window.clearTimeout(timeoutId);
      ro?.disconnect();
      scrollEl.removeEventListener("wheel", release);
      scrollEl.removeEventListener("touchstart", release);
      scrollEl.removeEventListener("pointerdown", release);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [
    activeBottomPinNonce,
    selectedIssue?.id,
    selectedIssue?.number,
    projectSlug,
    scrollToBottomTarget,
    highlightedCommentId,
  ]);

  // Detect when the "New" horizontal divider sits below the visible scroll fold
  useEffect(() => {
    if (!selectedIssue || !newCommentDividerId) {
      setIsNewBelowFold(false);
      return;
    }

    const scrollEl = issueScrollRef.current;
    if (!scrollEl) {
      setIsNewBelowFold(false);
      return;
    }

    const updateBelowFold = () => {
      const dividerEl = newDividerRef.current;
      if (!dividerEl) {
        setIsNewBelowFold(false);
        return;
      }
      const scrollRect = scrollEl.getBoundingClientRect();
      const dividerRect = dividerEl.getBoundingClientRect();
      setIsNewBelowFold(dividerRect.top > scrollRect.bottom - 20);
    };

    const rafId = window.requestAnimationFrame(updateBelowFold);
    scrollEl.addEventListener("scroll", updateBelowFold, { passive: true });
    window.addEventListener("resize", updateBelowFold);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(updateBelowFold);
      ro.observe(scrollEl);
      if (issueContentRef.current) {
        ro.observe(issueContentRef.current);
      }
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      scrollEl.removeEventListener("scroll", updateBelowFold);
      window.removeEventListener("resize", updateBelowFold);
      ro?.disconnect();
    };
  }, [
    selectedIssue?.id,
    newCommentDividerId,
    selectedThreadCount,
    showAllComments,
    maxHiddenComments,
  ]);

  // Reveal compact sticky title bar once the main issue heading scrolls out of view
  useEffect(() => {
    if (!selectedIssue) {
      setIsTitleSticky(false);
      return;
    }

    const scrollEl = issueScrollRef.current;
    if (!scrollEl) {
      setIsTitleSticky(false);
      return;
    }

    const updateTitleSticky = () => {
      const titleEl = issueTitleRef.current;
      if (!titleEl) {
        setIsTitleSticky(false);
        return;
      }
      const scrollRect = scrollEl.getBoundingClientRect();
      const titleRect = titleEl.getBoundingClientRect();
      setIsTitleSticky(
        isIssueTitleScrolledPast({
          scrollTop: scrollEl.scrollTop,
          scrollRectTop: scrollRect.top,
          scrollRectHeight: scrollRect.height,
          titleRectBottom: titleRect.bottom,
          titleRectHeight: titleRect.height,
        }),
      );
    };

    updateTitleSticky();
    const rafId = window.requestAnimationFrame(updateTitleSticky);
    scrollEl.addEventListener("scroll", updateTitleSticky, { passive: true });
    window.addEventListener("resize", updateTitleSticky);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(updateTitleSticky);
      ro.observe(scrollEl);
      if (issueContentRef.current) {
        ro.observe(issueContentRef.current);
      }
      if (issueTitleRef.current) {
        ro.observe(issueTitleRef.current);
      }
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      scrollEl.removeEventListener("scroll", updateTitleSticky);
      window.removeEventListener("resize", updateTitleSticky);
      ro?.disconnect();
    };
  }, [
    selectedIssue?.id,
    selectedIssue?.title,
    selectedThreadCount,
    showAllComments,
    maxHiddenComments,
    scrollToBottomTarget,
    scrollToBottomNonce,
  ]);

  // Collapse stacked top headers on mobile when scrolling down in Issues list
  // (Issue detail uses a single minimal 48px bar + pinned input so only history scrolls)
  useEffect(() => {
    if (!onMobileChromeHiddenChange) return;
    if (selectedIssue) {
      mobileChromeHiddenRef.current = false;
      onMobileChromeHiddenChange(false);
      return;
    }
    const scrollEl = issuesListScrollRef.current;

    const shouldKeepBottomScroll = matchesScrollToBottomTarget(
      scrollToBottomTargetRef.current,
      projectSlug,
      selectedIssueNumber,
    );
    if (!shouldKeepBottomScroll) {
      mobileChromeHiddenRef.current = false;
      onMobileChromeHiddenChange(false);
    }

    chromeScrollStateRef.current = {
      prevScrollTop: scrollEl?.scrollTop ?? 0,
      accumulatedDelta: 0,
      lockedUntil: 0,
    };

    if (!scrollEl) return;

    const onScroll = () => {
      if (typeof window !== "undefined" && window.innerWidth >= 640) {
        if (mobileChromeHiddenRef.current) {
          mobileChromeHiddenRef.current = false;
          onMobileChromeHiddenChange(false);
        }
        return;
      }

      const nowMs = Date.now();
      const state = chromeScrollStateRef.current;
      if (nowMs < state.lockedUntil) {
        state.prevScrollTop = scrollEl.scrollTop;
        state.accumulatedDelta = 0;
        return;
      }

      const next = computeMobileChromeHidden({
        scrollTop: scrollEl.scrollTop,
        scrollHeight: scrollEl.scrollHeight,
        clientHeight: scrollEl.clientHeight,
        prevScrollTop: state.prevScrollTop,
        accumulatedDelta: state.accumulatedDelta,
        currentlyHidden: mobileChromeHiddenRef.current,
      });

      state.prevScrollTop = next.nextScrollTop;
      state.accumulatedDelta = next.nextAccumulatedDelta;

      if (next.hidden !== mobileChromeHiddenRef.current) {
        state.lockedUntil = nowMs + 280;
        mobileChromeHiddenRef.current = next.hidden;
        onMobileChromeHiddenChange(next.hidden);
      }
    };

    const onResize = () => {
      if (
        typeof window !== "undefined" &&
        window.innerWidth >= 640 &&
        mobileChromeHiddenRef.current
      ) {
        mobileChromeHiddenRef.current = false;
        onMobileChromeHiddenChange(false);
      }
    };

    scrollEl.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize);
    return () => {
      scrollEl.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
    };
  }, [
    selectedIssue?.id,
    selectedIssueNumber,
    projectSlug,
    onMobileChromeHiddenChange,
  ]);

  const openIssuesList = issues.filter((i) => i.status === "open");
  const openCount = openIssuesList.length;
  const mineIssuesList = issues.filter((i) => isInUserQueue(i, viewerEmail));
  const mineCount = mineIssuesList.length;
  const closedCount = issues.filter((i) => i.status !== "open").length;
  const unreadMineCount = mineIssuesList.filter((i) => i.isUnread).length;
  const unreadOpenCount = openIssuesList.filter((i) => i.isUnread).length;

  const visible = filterAndSortIssues(issues, filter, viewerEmail);
  const visibleUnreadIds = visible
    .filter((i) => i.isUnread)
    .map((i) => i.id);

  const handleCopyLink = async (issueNumber: number) => {
    const url = buildIssueUrl(window.location.origin, projectSlug, issueNumber);
    try {
      await copyText(url);
      setCopiedNumber(issueNumber);
      onCopyLink(issueNumber);
      setTimeout(() => {
        setCopiedNumber((curr) => (curr === issueNumber ? null : curr));
      }, 1600);
    } catch {
      // ignore clipboard denial
    }
  };

  const handleCopyCommentLink = async (
    issueNumber: number,
    commentId: string,
  ) => {
    const url = buildIssueCommentUrl(
      window.location.origin,
      projectSlug,
      issueNumber,
      commentId,
    );
    const hash = buildCommentHash(commentId);
    window.history.replaceState(
      null,
      "",
      `${buildIssuePath(projectSlug, issueNumber)}${hash}`,
    );
    setHighlightedCommentId(commentId);
    try {
      await copyText(url);
      setCopiedCommentId(commentId);
      onCopyCommentLink?.(issueNumber);
      setTimeout(() => {
        setCopiedCommentId((curr) => (curr === commentId ? null : curr));
      }, 1600);
    } catch {
      // ignore clipboard denial
    }
  };

  const clearCommentHash = () => {
    if (
      typeof window !== "undefined" &&
      parseCommentHash(window.location.hash)
    ) {
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${window.location.search}`,
      );
    }
  };

  const handleExpandEarlierComments = (anchorCommentId: string | null) => {
    const scrollEl = issueScrollRef.current;
    if (scrollEl && selectedIssue) {
      const anchorEl = anchorCommentId
        ? document.getElementById(`comment-${anchorCommentId}`)
        : null;
      pendingExpandAnchorRef.current = {
        issueId: selectedIssue.id,
        anchorCommentId,
        anchorTopBefore: anchorEl ? anchorEl.getBoundingClientRect().top : null,
        scrollHeightBefore: scrollEl.scrollHeight,
      };
    }
    setActiveBottomPinNonce(null);
    pendingScrollToBottomRef.current = false;
    setShowAllComments(true);
  };

  const preserveVisibleHistory = () => {
    const currentHiddenCount = partitionComments(selectedThreadEntries, {
      expanded: showAllComments,
      highlightedId: highlightedCommentId,
      maxHidden: maxHiddenComments,
    }).hidden.length;
    setMaxHiddenComments((curr) =>
      curr === null ? currentHiddenCount : Math.min(curr, currentHiddenCount),
    );
  };

  const handleSendReply = async (issueId: string) => {
    const trimmed = replyText.trim();
    if (!trimmed || busy) return;
    const rawDraft = replyText;
    preserveVisibleHistory();
    setBusy(true);
    setReplyText("");
    pendingScrollToBottomRef.current = true;
    setNewCommentDividerId(null);
    setHighlightedCommentId(null);
    clearCommentHash();
    setScrollToBottomNonce((n) => n + 1);
    let succeeded = false;
    try {
      await onReply(issueId, trimmed, reassignToClaire);
      succeeded = true;
      setScrollToBottomNonce((n) => n + 1);
    } catch {
      if (selectedIssueIdRef.current === issueId) {
        setReplyText((curr) => (curr === "" ? rawDraft : curr));
      }
    } finally {
      if (!succeeded) {
        pendingScrollToBottomRef.current = false;
      }
      setBusy(false);
    }
  };

  const handleCloseIssue = async (issueId: string) => {
    if (!onCloseIssue || busy) return;
    const trimmed = replyText.trim();
    setBusy(true);
    try {
      await onCloseIssue(issueId, trimmed || undefined);
      if (trimmed && selectedIssueIdRef.current === issueId) {
        setReplyText("");
      }
    } catch {
      // error feedback handled by onCloseIssue
    } finally {
      setBusy(false);
    }
  };

  const handleReopenIssue = async (issueId: string) => {
    if (!onReopenIssue || busy) return;
    setBusy(true);
    try {
      await onReopenIssue(issueId);
      requestAnimationFrame(() => {
        replyTextareaRef.current?.focus();
      });
    } catch {
      // error feedback handled by onReopenIssue
    } finally {
      setBusy(false);
    }
  };

  const handleQuickAction = async (issueId: string, action: IssueAction) => {
    if (busy) return;
    preserveVisibleHistory();
    setBusy(true);
    setPendingActionLabel(action.label);
    pendingScrollToBottomRef.current = true;
    setNewCommentDividerId(null);
    setHighlightedCommentId(null);
    clearCommentHash();
    setScrollToBottomNonce((n) => n + 1);
    let succeeded = false;
    try {
      await onReply(issueId, action.label, action.reassignToClaire ?? true);
      succeeded = true;
      setScrollToBottomNonce((n) => n + 1);
    } catch {
      // error feedback & rollback handled by onReply
    } finally {
      if (!succeeded) {
        pendingScrollToBottomRef.current = false;
      }
      setPendingActionLabel(null);
      setBusy(false);
    }
  };

  // Single-issue focused view
  if (selectedIssue) {
    const parent = selectedIssue.parentIssueId
      ? issues.find((p) => p.id === selectedIssue.parentIssueId)
      : null;
    const issueTag = resolveIssueTag(selectedIssue);
    const activeActions = findActiveIssueActions(selectedIssue);
    const selectedActiveWork = getActiveIssueWork(runs, locks, selectedIssue, now);
    const canAcknowledge =
      Boolean(onAcknowledge) &&
      isAcknowledgeableByViewer(selectedIssue, viewerEmail);
    const showReplyComposer = shouldShowIssueReplyComposer({
      canAcknowledge,
      isComposerOpen: isReplyComposerOpen,
      hasDraftOrUpload: replyText.length > 0 || isUploading,
    });
    const newCommentsCount = countNewCommentsFromDivider(
      selectedThreadEntries,
      newCommentDividerId,
    );

    const canSnoozeIssue =
      Boolean(onSnooze) &&
      selectedIssue.status === "open" &&
      (isInUserQueue(selectedIssue, viewerEmail, now) ||
        isSnoozedForViewer(selectedIssue, now));
    const canMarkUnread = isInUserQueue(selectedIssue, viewerEmail, now);

    const mobileDockFooter =
      selectedIssue.status === "open" ? (
        showReplyComposer ? (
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
            className="shrink-0 border-t border-neutral-100 dark:border-neutral-800/80 bg-white dark:bg-[#0a0a0a] px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] space-y-1.5"
          >
            {replyMediaRefs.length > 0 && (
              <div className="flex items-center flex-wrap gap-2">
                {replyMediaRefs.map((ref, idx) => (
                  <div
                    key={`${ref.mediaId}-${idx}`}
                    className="group relative inline-flex items-center gap-1.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#141414] overflow-hidden pr-1"
                  >
                    {ref.kind === "image" ? (
                      <img
                        src={ref.url}
                        alt={ref.alt}
                        className="w-10 h-10 object-cover"
                      />
                    ) : (
                      <div className="px-2 py-1.5 inline-flex items-center gap-1.5 text-xs text-neutral-600 dark:text-neutral-300 max-w-[160px]">
                        {ref.kind === "video" ? (
                          <Film className="w-3.5 h-3.5 shrink-0 text-neutral-400" />
                        ) : (
                          <FileAudio className="w-3.5 h-3.5 shrink-0 text-neutral-400" />
                        )}
                        <span className="truncate">{ref.alt || ref.kind}</span>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setReplyText((curr) =>
                          replaceFirstExact(curr, ref.fullMatch, ""),
                        )
                      }
                      title="Remove attachment"
                      aria-label="Remove attachment"
                      className={`${
                        ref.kind === "image"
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
              <p className="text-xs text-red-600 dark:text-red-400 px-1">
                {uploadError}
              </p>
            )}
            <div
              className={`flex items-end gap-1 rounded-[22px] border pl-3.5 pr-1.5 py-1.5 transition-colors ${
                isDraggingOver
                  ? "border-black dark:border-white bg-neutral-50/70 dark:bg-[#141414]"
                  : "border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-[#121212] focus-within:border-neutral-400 dark:focus-within:border-neutral-600"
              }`}
            >
              <textarea
                ref={replyTextareaRef}
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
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
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                    e.preventDefault();
                    void handleSendReply(selectedIssue.id);
                  }
                }}
                rows={1}
                placeholder="Reply to agent…"
                className="flex-1 min-w-0 max-h-32 resize-none bg-transparent text-base leading-snug py-2 focus:outline-none placeholder:text-neutral-400 dark:placeholder:text-neutral-500"
              />
              <div className="flex items-center shrink-0">
                <MediaAttachButton
                  onFilesSelected={uploadFiles}
                  disabled={busy}
                  uploading={isUploading}
                  size="md"
                />
                <VoiceInputButton
                  key={selectedIssue.id}
                  value={replyText}
                  onChange={setReplyText}
                  inputRef={replyTextareaRef}
                  disabled={busy}
                  size="md"
                  ariaLabel="Dictate reply"
                />
                <button
                  type="button"
                  onClick={() => handleSendReply(selectedIssue.id)}
                  disabled={!replyText.trim() || busy || isUploading}
                  aria-label={isUploading ? "Uploading…" : "Send reply"}
                  title={isUploading ? "Uploading…" : "Send reply"}
                  className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] disabled:opacity-25 active:scale-95 transition-[opacity,transform] cursor-pointer shrink-0 ml-0.5"
                >
                  <ArrowUp className="w-[18px] h-[18px]" strokeWidth={2.25} />
                </button>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 px-1">
              <AssignBackCheckbox
                checked={reassignToClaire}
                onChange={setReassignToClaire}
              />
              {canAcknowledge && onAcknowledge && (
                <button
                  type="button"
                  onClick={() => {
                    onAcknowledge(selectedIssue.id);
                    onSelectIssueNumber(null);
                  }}
                  disabled={busy || isUploading}
                  title="Acknowledge and remove from your queue without waking the agent"
                  className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-full text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white active:scale-95 disabled:opacity-30 transition-[colors,transform] cursor-pointer shrink-0"
                >
                  <Check className="w-3.5 h-3.5" />
                  Acknowledge
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="shrink-0 border-t border-neutral-100 dark:border-neutral-800/80 bg-white dark:bg-[#0a0a0a] px-3.5 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] flex items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={() => {
                setIsReplyComposerOpen(true);
                requestAnimationFrame(() => {
                  replyTextareaRef.current?.focus();
                });
              }}
              disabled={busy}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 text-sm font-medium rounded-full border border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-200 active:scale-[0.97] active:bg-neutral-100 dark:active:bg-neutral-800 disabled:opacity-30 transition-[colors,transform] cursor-pointer"
            >
              <MessageSquare className="w-4 h-4" />
              Comment
            </button>
            {onAcknowledge && (
              <button
                type="button"
                onClick={() => {
                  onAcknowledge(selectedIssue.id);
                  onSelectIssueNumber(null);
                }}
                disabled={busy}
                title="Acknowledge and remove from your queue without waking the agent"
                className="flex-1 inline-flex items-center justify-center gap-2 min-h-[44px] px-5 text-sm font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] active:scale-[0.98] disabled:opacity-30 transition-[opacity,transform] cursor-pointer"
              >
                <Check className="w-4 h-4" />
                Acknowledge
              </button>
            )}
          </div>
        )
      ) : onReopenIssue ? (
        <div className="shrink-0 border-t border-neutral-100 dark:border-neutral-800/80 bg-white dark:bg-[#0a0a0a] px-3.5 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] flex items-center justify-between gap-3">
          <span className="text-xs text-neutral-500 dark:text-neutral-400">
            This issue is closed.
          </span>
          <button
            type="button"
            onClick={() => void handleReopenIssue(selectedIssue.id)}
            disabled={busy}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-5 text-sm font-medium rounded-full border border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-200 active:scale-[0.97] active:bg-neutral-100 dark:active:bg-neutral-800 disabled:opacity-40 transition-[colors,transform] cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            {busy ? "Reopening…" : "Reopen issue"}
          </button>
        </div>
      ) : null;

    return (
      <div className="flex flex-col h-full min-h-0">
        <div className="shrink-0 border-b border-neutral-100 dark:border-neutral-800/80 select-none">
          {/* Mobile: single minimal 48px bar */}
          <div className="sm:hidden h-12 px-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 min-w-0 flex-1">
              <button
                type="button"
                onClick={() => onSelectIssueNumber(null)}
                aria-label="Back to issues"
                className="inline-flex items-center gap-1.5 min-h-[44px] min-w-[44px] px-2 -ml-2 rounded-full text-sm text-neutral-600 hover:text-black dark:text-neutral-300 dark:hover:text-white active:opacity-60 transition-[colors,opacity] cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-[18px] h-[18px]" />
                {!isTitleSticky && <span className="font-medium">Issues</span>}
              </button>
              {isTitleSticky && (
                <button
                  type="button"
                  onClick={() => {
                    issueScrollRef.current?.scrollTo({
                      top: 0,
                      behavior: "smooth",
                    });
                  }}
                  title={selectedIssue.title}
                  className="flex-1 text-left flex items-center gap-1.5 min-w-0 min-h-[44px] cursor-pointer"
                >
                  <span className="text-xs font-mono text-neutral-400 dark:text-neutral-500 shrink-0">
                    #{selectedIssue.number}
                  </span>
                  <span
                    dir={detectTextDirection(selectedIssue.title) ?? "auto"}
                    className="text-sm font-medium text-neutral-950 dark:text-white truncate min-w-0"
                  >
                    {selectedIssue.title}
                  </span>
                </button>
              )}
            </div>

            <div className="relative shrink-0" ref={issueActionsMenuRef}>
              <button
                type="button"
                onClick={() => setShowIssueActionsMenu((v) => !v)}
                aria-label="Issue actions"
                aria-expanded={showIssueActionsMenu}
                aria-haspopup="menu"
                className="inline-flex items-center justify-center w-11 h-11 -mr-2 rounded-full text-neutral-500 hover:text-black active:bg-neutral-100 dark:text-neutral-400 dark:hover:text-white dark:active:bg-neutral-900 active:scale-95 transition-[colors,transform] cursor-pointer"
              >
                <MoreHorizontal className="w-[18px] h-[18px]" />
              </button>

              {showIssueActionsMenu && (
                <div
                  className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-end justify-center sm:hidden"
                  onClick={(e) => {
                    if (e.target === e.currentTarget) {
                      setShowIssueActionsMenu(false);
                    }
                  }}
                >
                  <div
                    role="menu"
                    className="animate-sheet-up w-full max-w-lg rounded-t-3xl bg-white dark:bg-[#141414] border-t border-neutral-200 dark:border-neutral-800 shadow-2xl px-2 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
                  >
                    <div className="pb-2 flex justify-center">
                      <span
                        aria-hidden="true"
                        className="w-9 h-1 rounded-full bg-neutral-300 dark:bg-neutral-700"
                      />
                    </div>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowIssueActionsMenu(false);
                        void handleCopyLink(selectedIssue.number);
                      }}
                      className="w-full min-h-[48px] px-4 rounded-xl text-left text-[15px] text-neutral-800 dark:text-neutral-100 active:bg-neutral-100 dark:active:bg-neutral-800/80 flex items-center gap-3 cursor-pointer"
                    >
                      {copiedNumber === selectedIssue.number ? (
                        <Check className="w-[18px] h-[18px] text-neutral-400 shrink-0" />
                      ) : (
                        <Link2 className="w-[18px] h-[18px] text-neutral-400 shrink-0" />
                      )}
                      <span>
                        {copiedNumber === selectedIssue.number
                          ? "Copied link"
                          : "Copy link"}
                      </span>
                    </button>

                    {canSnoozeIssue && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setShowIssueActionsMenu(false);
                          setSnoozeModalIssue(selectedIssue);
                        }}
                        className="w-full min-h-[48px] px-4 rounded-xl text-left text-[15px] text-neutral-800 dark:text-neutral-100 active:bg-neutral-100 dark:active:bg-neutral-800/80 flex items-center gap-3 cursor-pointer"
                      >
                        <Clock className="w-[18px] h-[18px] text-neutral-400 shrink-0" />
                        <span>
                          {isSnoozedForViewer(selectedIssue, now)
                            ? "Snoozed…"
                            : "Snooze"}
                        </span>
                      </button>
                    )}

                    {canMarkUnread && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setShowIssueActionsMenu(false);
                          skipAutoReadIssueIdRef.current = selectedIssue.id;
                          onMarkUnread(selectedIssue.id);
                          onSelectIssueNumber(null);
                        }}
                        className="w-full min-h-[48px] px-4 rounded-xl text-left text-[15px] text-neutral-800 dark:text-neutral-100 active:bg-neutral-100 dark:active:bg-neutral-800/80 flex items-center gap-3 cursor-pointer"
                      >
                        <span
                          aria-hidden="true"
                          className="w-2.5 h-2.5 mx-1 rounded-full bg-blue-500 shrink-0"
                        />
                        <span>Mark unread</span>
                      </button>
                    )}

                    {selectedIssue.status === "open" && onCloseIssue && (
                      <>
                        <div className="my-1.5 border-t border-neutral-100 dark:border-neutral-800" />
                        <button
                          type="button"
                          role="menuitem"
                          disabled={busy || isUploading}
                          onClick={() => {
                            setShowIssueActionsMenu(false);
                            void handleCloseIssue(selectedIssue.id);
                          }}
                          className="w-full min-h-[48px] px-4 rounded-xl text-left text-[15px] text-neutral-800 dark:text-neutral-100 active:bg-neutral-100 dark:active:bg-neutral-800/80 flex items-center gap-3 cursor-pointer disabled:opacity-40"
                        >
                          <X className="w-[18px] h-[18px] text-neutral-400 shrink-0" />
                          <span>Close issue</span>
                        </button>
                      </>
                    )}

                    {selectedIssue.status !== "open" && onReopenIssue && (
                      <>
                        <div className="my-1.5 border-t border-neutral-100 dark:border-neutral-800" />
                        <button
                          type="button"
                          role="menuitem"
                          disabled={busy}
                          onClick={() => {
                            setShowIssueActionsMenu(false);
                            void handleReopenIssue(selectedIssue.id);
                          }}
                          className="w-full min-h-[48px] px-4 rounded-xl text-left text-[15px] text-neutral-800 dark:text-neutral-100 active:bg-neutral-100 dark:active:bg-neutral-800/80 flex items-center gap-3 cursor-pointer disabled:opacity-40"
                        >
                          <RotateCcw className="w-[18px] h-[18px] text-neutral-400 shrink-0" />
                          <span>Reopen issue</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Desktop: full action bar */}
          <div className="hidden sm:flex max-w-3xl mx-auto px-6 py-3 items-center justify-between gap-4">
            <button
              type="button"
              onClick={() => onSelectIssueNumber(null)}
              className="inline-flex items-center gap-1.5 text-sm text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              Issues
            </button>

            <div className="flex items-center gap-2 shrink-0">
              {canAcknowledge && onAcknowledge && (
                  <button
                    type="button"
                    onClick={() => {
                      onAcknowledge(selectedIssue.id);
                      onSelectIssueNumber(null);
                    }}
                    title="Acknowledge and remove from your queue without waking the agent"
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 transition-opacity cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Acknowledge
                  </button>
                )}

              {canSnoozeIssue && (
                  <button
                    type="button"
                    onClick={() => setSnoozeModalIssue(selectedIssue)}
                    title={
                      isSnoozedForViewer(selectedIssue, now)
                        ? `Snoozed until ${formatSnoozeUntil(selectedIssue.snoozedUntil!, now)}`
                        : "Snooze this issue until later"
                    }
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                      isSnoozedForViewer(selectedIssue, now)
                        ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/15"
                        : "border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800"
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    {isSnoozedForViewer(selectedIssue, now)
                      ? "Snoozed"
                      : "Snooze"}
                  </button>
                )}

              {canMarkUnread && (
                <button
                  type="button"
                  onClick={() => {
                    skipAutoReadIssueIdRef.current = selectedIssue.id;
                    onMarkUnread(selectedIssue.id);
                    onSelectIssueNumber(null);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                >
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-blue-500"
                  />
                  Mark unread
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleCopyLink(selectedIssue.number)}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
              >
                {copiedNumber === selectedIssue.number ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    Copied link
                  </>
                ) : (
                  <>
                    <Link2 className="w-3.5 h-3.5" />
                    Copy link
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        <div className="relative flex-1 min-h-0 flex flex-col">
          <div
            ref={issueScrollRef}
            className="flex-1 overflow-y-auto overflow-x-hidden overscroll-y-contain"
          >
            <div
              aria-hidden={!isTitleSticky}
              className="hidden sm:block sticky top-0 z-10 h-0 overflow-visible pointer-events-none"
            >
              <div
                className={`border-b border-neutral-100 dark:border-neutral-800/80 bg-white/95 dark:bg-[#0a0a0a]/95 backdrop-blur-sm transition-all duration-150 motion-reduce:transition-none ${
                  isTitleSticky
                    ? "opacity-100 translate-y-0 pointer-events-auto"
                    : "opacity-0 -translate-y-1 pointer-events-none"
                }`}
              >
                <div className="max-w-3xl mx-auto px-6 py-2 flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    tabIndex={isTitleSticky ? 0 : -1}
                    onClick={() => {
                      issueScrollRef.current?.scrollTo({
                        top: 0,
                        behavior: "smooth",
                      });
                    }}
                    title={selectedIssue.title}
                    className="flex-1 text-left flex items-center gap-2 min-w-0 group cursor-pointer"
                  >
                    <span className="text-xs font-mono text-neutral-400 dark:text-neutral-500 shrink-0">
                      #{selectedIssue.number}
                    </span>
                    <span
                      dir={detectTextDirection(selectedIssue.title) ?? "auto"}
                      className="text-sm font-medium text-neutral-950 dark:text-white truncate min-w-0 group-hover:underline underline-offset-2"
                    >
                      {selectedIssue.title}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            <div
              ref={issueContentRef}
              className="max-w-3xl mx-auto px-4 sm:px-6 py-4 sm:py-8 space-y-5 sm:space-y-6"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-2.5 flex-wrap text-xs font-mono text-neutral-400 dark:text-neutral-500">
                    <span>#{selectedIssue.number}</span>
                    {issueTag && <IssueTagBadge tag={issueTag} />}
                    {parent && (
                      <button
                        type="button"
                        onClick={() => onSelectIssueNumber(parent.number)}
                        className="hover:text-black dark:hover:text-white hover:underline cursor-pointer"
                        title={`Jump to parent issue #${parent.number}`}
                      >
                        ↳ #{parent.number}
                      </button>
                    )}
                    <span title={`Opened ${formatFullTimestamp(selectedIssue.createdAt)}`}>
                      opened {formatTimestamp(selectedIssue.createdAt)}
                    </span>
                    {selectedIssue.closedAt && (
                      <span title={`Closed ${formatFullTimestamp(selectedIssue.closedAt)}`}>
                        · closed {formatTimestamp(selectedIssue.closedAt)}
                      </span>
                    )}
                    {isSnoozedForViewer(selectedIssue, now) && (
                      <span
                        title={`Snoozed until ${formatFullTimestamp(selectedIssue.snoozedUntil!)}`}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/12 text-amber-700 dark:text-amber-300"
                      >
                        <Clock className="w-3 h-3" />
                        snoozed until {formatSnoozeUntil(selectedIssue.snoozedUntil!, now)}
                      </span>
                    )}
                  </div>

                  <AssigneeBadge
                    issue={selectedIssue}
                    viewerEmail={viewerEmail}
                    activeWork={selectedActiveWork}
                  />
                </div>

              <h1
                ref={issueTitleRef}
                dir={detectTextDirection(selectedIssue.title) ?? "auto"}
                className="text-2xl font-medium tracking-tight text-neutral-950 dark:text-white leading-snug text-start"
              >
                {selectedIssue.title}
              </h1>

              {selectedActiveWork && (
                <div className="flex items-start gap-2 text-xs leading-relaxed">
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0 mt-[6px]"
                  />
                  <p className="min-w-0 text-emerald-700 dark:text-emerald-400">
                    <span className="font-mono">
                      {selectedActiveWork.agentName} is working on this
                    </span>
                    {selectedActiveWork.note && (
                      <span
                        dir="auto"
                        className="text-neutral-500 dark:text-neutral-400"
                      >
                        {" "}
                        — {selectedActiveWork.note}
                      </span>
                    )}
                  </p>
                </div>
              )}

              {selectedIssue.docExcerpt && (
                <div
                  dir={detectTextDirection(selectedIssue.docExcerpt) ?? "auto"}
                  className="ps-3.5 border-s-2 border-neutral-200 dark:border-neutral-800 text-xs font-mono text-neutral-500 dark:text-neutral-400 text-start"
                >
                  &ldquo;{selectedIssue.docExcerpt}&rdquo;
                </div>
              )}
            </div>

            {(() => {
              const subIssues = sortSubIssues(
                issues.filter((i) => i.parentIssueId === selectedIssue.id),
                viewerEmail,
              );
              if (subIssues.length === 0) return null;
              return (
                <div className="pt-4 border-t border-neutral-100 dark:border-neutral-800/80 space-y-2">
                  <div className="text-xs font-mono text-neutral-400 dark:text-neutral-500">
                    Sub-issues
                  </div>
                  <div className="divide-y divide-neutral-100 dark:divide-neutral-800/80 rounded-2xl border border-neutral-200 dark:border-neutral-800 overflow-hidden bg-neutral-50/40 dark:bg-[#0d0d0d]">
                    {subIssues.map((child) => {
                      const childTag = resolveIssueTag(child);
                      const childClosed = child.status !== "open";
                      return (
                        <button
                          key={child.id}
                          type="button"
                          onClick={() => onSelectIssueNumber(child.number)}
                          className="w-full px-4 py-2.5 text-left flex items-center justify-between gap-3 hover:bg-neutral-100/70 dark:hover:bg-neutral-900/70 transition-colors cursor-pointer"
                        >
                          <div className="min-w-0 flex items-center gap-2">
                            {child.isUnread && (
                              <span
                                title="Unread"
                                aria-label="Unread"
                                className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0"
                              />
                            )}
                            <span className="text-xs font-mono text-neutral-400 dark:text-neutral-500 shrink-0">
                              #{child.number}
                            </span>
                            {childTag && (
                              <span className="shrink-0">
                                <IssueTagBadge tag={childTag} />
                              </span>
                            )}
                            <span
                              className={`text-sm truncate min-w-0 ${
                                childClosed
                                  ? "text-neutral-400 dark:text-neutral-500 line-through"
                                  : child.isUnread
                                    ? "font-medium text-neutral-950 dark:text-white"
                                    : "text-neutral-700 dark:text-neutral-300"
                              }`}
                            >
                              {child.title}
                            </span>
                          </div>
                          <div className="shrink-0">
                            <AssigneeBadge
                              issue={child}
                              viewerEmail={viewerEmail}
                              activeWork={getActiveIssueWork(runs, locks, child, now)}
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            {selectedThreadEntries.length > 0 && (() => {
              const latestProposalTarget =
                findLatestProposedEditTarget(selectedIssue);
              const latestVaultRequestsTarget =
                findLatestVaultRequestsTarget(selectedIssue);
              const partition = partitionComments(selectedThreadEntries, {
                expanded: showAllComments,
                highlightedId: highlightedCommentId,
                maxHidden: maxHiddenComments,
              });
              const { head, hidden, tail } = partition;
              const { visibleDividerId, hiddenNewCount } =
                resolveVisibleNewDivider(
                  selectedThreadEntries,
                  partition,
                  newCommentDividerId,
                );

              const renderEntry = (entry: IssueThreadEntry) => {
                const isHighlighted = highlightedCommentId === entry.id;
                const isCopied = copiedCommentId === entry.id;
                const showNewDivider = visibleDividerId === entry.id;
                const isLatestProposal = entry.isOpening
                  ? latestProposalTarget === "issue"
                  : latestProposalTarget === entry.id;
                const isLatestVaultRequest = entry.isOpening
                  ? latestVaultRequestsTarget === "issue"
                  : latestVaultRequestsTarget === entry.id;
                const isActiveActionsTarget = entry.isOpening
                  ? activeActions?.target === "issue"
                  : activeActions?.target === entry.id;
                return (
                  <div key={entry.id} className="space-y-3">
                    {showNewDivider && (
                      <div
                        ref={newDividerRef}
                        id="new-comments-divider"
                        className="relative py-1 flex items-center justify-center scroll-mt-14"
                      >
                        <div
                          aria-hidden="true"
                          className="absolute inset-x-0 top-1/2 border-t border-blue-500/30"
                        />
                        <span className="relative inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-mono bg-white dark:bg-[#0a0a0a] text-blue-600 dark:text-blue-400">
                          <span
                            aria-hidden="true"
                            className="w-1.5 h-1.5 rounded-full bg-blue-500"
                          />
                          New
                        </span>
                      </div>
                    )}
                    <div
                      id={`comment-${entry.id}`}
                      className={`p-4 rounded-2xl bg-neutral-50 dark:bg-[#141414] text-sm space-y-3 transition-shadow scroll-mt-14 ${
                        isHighlighted
                          ? "ring-1 ring-neutral-900 dark:ring-neutral-200"
                          : ""
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 font-mono text-xs">
                        <span
                          title={entry.author}
                          className="text-neutral-900 dark:text-neutral-100"
                        >
                          {formatUserHandle(entry.author)}
                        </span>
                        <div className="flex items-center gap-2 text-neutral-400 dark:text-neutral-500">
                          <span title={formatFullTimestamp(entry.createdAt)}>
                            {formatTimestamp(entry.createdAt)}
                          </span>
                          {isOptimisticCommentId(entry.id) ? (
                            <span
                              aria-hidden="true"
                              className="inline-flex items-center gap-1 invisible pointer-events-none"
                            >
                              <Link2 className="w-3.5 h-3.5" />
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopyCommentLink(
                                  selectedIssue.number,
                                  entry.id,
                                )
                              }
                              title="Copy link to comment"
                              aria-label="Copy link to comment"
                              className="inline-flex items-center gap-1 text-neutral-400 hover:text-black dark:text-neutral-500 dark:hover:text-white transition-colors cursor-pointer"
                            >
                              {isCopied ? (
                                <Check className="w-3.5 h-3.5" />
                              ) : (
                                <Link2 className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                      {entry.body.trim().length > 0 && (
                        <Markdown
                          content={entry.body}
                          size="compact"
                          projectSlug={projectSlug}
                          issues={issues}
                          onOpenIssueNumber={onSelectIssueNumber}
                        />
                      )}
                      {selectedIssue.status === "open" &&
                        entry.proposedDocEdit && (
                          <ProposedDocDiff
                            latestDoc={latestDoc}
                            versions={versions}
                            proposedAt={entry.createdAt}
                            proposedDocEdit={entry.proposedDocEdit}
                            docExcerpt={selectedIssue.docExcerpt}
                            isLatestActive={isLatestProposal}
                          />
                        )}
                      {entry.vaultRequests && entry.vaultRequests.length > 0 && (
                        <IssueVaultRequestCard
                          projectId={projectId}
                          projectSlug={projectSlug}
                          issueNumber={selectedIssue.number}
                          issueId={selectedIssue.id}
                          requests={entry.vaultRequests}
                          existingSecrets={secrets}
                          isLatestActive={
                            selectedIssue.status === "open" &&
                            isLatestVaultRequest
                          }
                          disabled={busy}
                          onCompleted={async (res) => {
                            preserveVisibleHistory();
                            pendingScrollToBottomRef.current = true;
                            await onVaultRequestCompleted?.(res.message);
                          }}
                        />
                      )}
                      {isActiveActionsTarget && activeActions && (
                        <QuickActionButtons
                          actions={activeActions.actions}
                          busy={busy}
                          pendingLabel={pendingActionLabel}
                          onSelect={(action) =>
                            void handleQuickAction(selectedIssue.id, action)
                          }
                        />
                      )}
                    </div>
                  </div>
                );
              };

              const items: ReactNode[] = head.map(renderEntry);
              if (hidden.length > 0) {
                items.push(
                  <div
                    key="__hidden-comments__"
                    className="relative py-1.5 flex items-center justify-center"
                  >
                    <div
                      aria-hidden="true"
                      className="absolute inset-x-0 top-1/2 border-t border-neutral-200 dark:border-neutral-800"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        handleExpandEarlierComments(tail[0]?.id ?? null)
                      }
                      className="relative inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full text-xs font-mono bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors cursor-pointer"
                    >
                      <span>
                        Show {hidden.length} earlier{" "}
                        {hidden.length === 1 ? "comment" : "comments"}
                      </span>
                      {hiddenNewCount > 0 && (
                        <span className="text-blue-600 dark:text-blue-400">
                          · {hiddenNewCount} new
                        </span>
                      )}
                    </button>
                  </div>,
                );
              }
              for (const entry of tail) {
                items.push(renderEntry(entry));
              }

              return (
                <MediaGalleryProvider resetKey={selectedIssue.id}>
                  <div className="space-y-3 pt-4 border-t border-neutral-100 dark:border-neutral-800/80">
                    {items}
                  </div>
                </MediaGalleryProvider>
              );
            })()}

            {selectedIssue.kind === "kill_proposal" &&
              selectedIssue.status === "open" &&
              onTriggerKill && (
                <div className="p-4 rounded-2xl border border-red-200 dark:border-red-900/60 flex items-center justify-between gap-3">
                  <span className="text-sm text-red-700 dark:text-red-400">
                    Your agent recommends shutting down this project.
                  </span>
                  <button
                    type="button"
                    onClick={onTriggerKill}
                    className="px-4 py-1.5 text-xs font-medium rounded-full bg-red-600 text-white hover:bg-red-700 cursor-pointer shrink-0"
                  >
                    Delete project
                  </button>
                </div>
              )}

            {!isMobile && (selectedIssue.status === "open" ? (
              showReplyComposer ? (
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
                className="pt-4 border-t border-neutral-100 dark:border-neutral-800/80 space-y-3"
              >
                <div className="relative">
                  <textarea
                    ref={replyTextareaRef}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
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
                      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                        e.preventDefault();
                        void handleSendReply(selectedIssue.id);
                      }
                    }}
                    rows={3}
                    placeholder="Reply to agent, or paste/drop an image or video... (Ctrl+Enter to send)"
                    className={`block w-full text-sm p-3.5 pr-20 bg-transparent border rounded-2xl focus:outline-none transition-colors ${
                      isDraggingOver
                        ? "border-black dark:border-white bg-neutral-50/70 dark:bg-[#141414]"
                        : "border-neutral-200 dark:border-neutral-800 focus:border-black dark:focus:border-white"
                    }`}
                  />
                  <div className="absolute right-2.5 bottom-2.5 flex items-center gap-0.5">
                    <MediaAttachButton
                      onFilesSelected={uploadFiles}
                      disabled={busy}
                      uploading={isUploading}
                    />
                    <VoiceInputButton
                      key={selectedIssue.id}
                      value={replyText}
                      onChange={setReplyText}
                      inputRef={replyTextareaRef}
                      disabled={busy}
                      ariaLabel="Dictate reply"
                    />
                  </div>
                </div>
                {replyMediaRefs.length > 0 && (
                  <div className="flex items-center flex-wrap gap-2">
                    {replyMediaRefs.map((ref, idx) => (
                      <div
                        key={`${ref.mediaId}-${idx}`}
                        className="group relative inline-flex items-center gap-1.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#141414] overflow-hidden pr-1"
                      >
                        {ref.kind === "image" ? (
                          <img
                            src={ref.url}
                            alt={ref.alt}
                            className="w-12 h-12 object-cover"
                          />
                        ) : (
                          <div className="px-2.5 py-2 inline-flex items-center gap-1.5 text-xs text-neutral-600 dark:text-neutral-300 max-w-[180px]">
                            {ref.kind === "video" ? (
                              <Film className="w-3.5 h-3.5 shrink-0 text-neutral-400" />
                            ) : (
                              <FileAudio className="w-3.5 h-3.5 shrink-0 text-neutral-400" />
                            )}
                            <span className="truncate">{ref.alt || ref.kind}</span>
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setReplyText((curr) =>
                              replaceFirstExact(curr, ref.fullMatch, ""),
                            )
                          }
                          title="Remove attachment"
                          aria-label="Remove attachment"
                          className={`${
                            ref.kind === "image"
                              ? "absolute top-1 right-1 p-0.5 rounded-full bg-black/65 text-white opacity-90 hover:opacity-100"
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
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <AssignBackCheckbox
                    checked={reassignToClaire}
                    onChange={setReassignToClaire}
                  />

                  <div className="flex items-center gap-2">
                    {canAcknowledge && onAcknowledge && (
                        <button
                          type="button"
                          onClick={() => {
                            onAcknowledge(selectedIssue.id);
                            onSelectIssueNumber(null);
                          }}
                          disabled={busy || isUploading}
                          title="Acknowledge and remove from your queue without waking the agent"
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-full border border-neutral-300 dark:border-neutral-700 text-neutral-800 dark:text-neutral-200 hover:bg-black hover:text-white hover:border-black dark:hover:bg-white dark:hover:text-[#0a0a0a] dark:hover:border-white disabled:opacity-30 transition-colors cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Acknowledge
                        </button>
                      )}
                    {onCloseIssue && (
                      <button
                        type="button"
                        onClick={() => void handleCloseIssue(selectedIssue.id)}
                        disabled={busy || isUploading}
                        title="Close issue without waking the agent"
                        className="px-3.5 py-1.5 text-xs font-medium rounded-full border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-30 transition-colors cursor-pointer"
                      >
                        Close issue
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleSendReply(selectedIssue.id)}
                      disabled={!replyText.trim() || busy || isUploading}
                      className="px-4 py-1.5 text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] disabled:opacity-30 cursor-pointer"
                    >
                      {isUploading ? "Uploading…" : "Reply"}
                    </button>
                  </div>
                </div>
              </div>
              ) : (
                <div className="pt-4 border-t border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => {
                      setIsReplyComposerOpen(true);
                      requestAnimationFrame(() => {
                        replyTextareaRef.current?.focus();
                      });
                    }}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-full border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-30 transition-colors cursor-pointer"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    Comment
                  </button>

                  <div className="flex items-center gap-2">
                    {onCloseIssue && (
                      <button
                        type="button"
                        onClick={() => void handleCloseIssue(selectedIssue.id)}
                        disabled={busy}
                        title="Close issue without waking the agent"
                        className="px-3.5 py-1.5 text-xs font-medium rounded-full border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-30 transition-colors cursor-pointer"
                      >
                        Close issue
                      </button>
                    )}
                    {onAcknowledge && (
                      <button
                        type="button"
                        onClick={() => {
                          onAcknowledge(selectedIssue.id);
                          onSelectIssueNumber(null);
                        }}
                        disabled={busy}
                        title="Acknowledge and remove from your queue without waking the agent"
                        className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 disabled:opacity-30 transition-opacity cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Acknowledge
                      </button>
                    )}
                  </div>
                </div>
              )
            ) : (
              onReopenIssue && (
                <div className="pt-4 border-t border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between gap-3">
                  <span className="text-xs text-neutral-500 dark:text-neutral-400">
                    This issue is closed.
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleReopenIssue(selectedIssue.id)}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-full border border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40 transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    {busy ? "Reopening…" : "Reopen issue"}
                  </button>
                </div>
              )
            ))}
            </div>
          </div>

          {isNewBelowFold && newCommentsCount > 0 && (
            <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center z-10 px-4">
              <button
                type="button"
                onClick={() => {
                  newDividerRef.current?.scrollIntoView({
                    behavior: "smooth",
                    block: "start",
                  });
                }}
                className="pointer-events-auto inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-mono bg-white/95 dark:bg-[#141414]/95 backdrop-blur-sm border border-blue-500/35 text-blue-600 dark:text-blue-400 shadow-md shadow-black/10 dark:shadow-black/40 hover:border-blue-500/60 hover:bg-white dark:hover:bg-[#1b1b1b] transition-colors cursor-pointer"
              >
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0"
                />
                {newCommentsCount === 1
                  ? "1 new comment below"
                  : `${newCommentsCount} new comments below`}
                <ArrowDown className="w-3.5 h-3.5 shrink-0" />
              </button>
            </div>
          )}
        </div>

        {isMobile && mobileDockFooter}

        {snoozeModalIssue && onSnooze && (
          <SnoozeIssueModal
            issueNumber={snoozeModalIssue.number}
            issueTitle={snoozeModalIssue.title}
            currentSnoozedUntil={snoozeModalIssue.snoozedUntil}
            onClose={() => setSnoozeModalIssue(null)}
            onSnooze={async (snoozedUntil) => {
              await onSnooze(snoozeModalIssue.id, snoozedUntil);
              onSelectIssueNumber(null);
            }}
            onUnsnooze={
              onUnsnooze && isSnoozedForViewer(snoozeModalIssue, now)
                ? async () => {
                    await onUnsnooze(snoozeModalIssue.id);
                  }
                : undefined
            }
          />
        )}
      </div>
    );
  }

  // Issues list view
  return (
    <div className="flex flex-col h-full">
      {/* Pill filters */}
      <div className="shrink-0 border-b border-neutral-100 dark:border-neutral-800/80 select-none">
        <div className="max-w-3xl mx-auto px-3.5 sm:px-6 py-2.5 sm:py-3 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-1.5 flex-nowrap overflow-x-auto no-scrollbar min-w-0">
            {(
              [
                {
                  id: "mine",
                  label: "Assigned to you",
                  mobileLabel: "Mine",
                  count: mineCount,
                  hasUnread: unreadMineCount > 0,
                },
                {
                  id: "open",
                  label: "All open",
                  mobileLabel: "Open",
                  count: openCount,
                  hasUnread: unreadOpenCount > 0,
                },
                {
                  id: "closed",
                  label: "Closed",
                  mobileLabel: "Closed",
                  count: closedCount,
                  hasUnread: false,
                },
              ] as const
            ).map((tab) => {
              const active = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setFilter(tab.id)}
                  className={`min-h-[36px] sm:min-h-0 px-3 py-1.5 sm:py-1 rounded-full text-[13px] sm:text-xs font-medium active:scale-95 transition-[colors,transform] cursor-pointer inline-flex items-center gap-1.5 shrink-0 ${
                    active
                      ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                      : "text-neutral-500 hover:text-black hover:bg-neutral-100 dark:text-neutral-400 dark:hover:text-white dark:hover:bg-neutral-900"
                  }`}
                >
                  {tab.hasUnread && (
                    <span
                      aria-hidden="true"
                      className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0"
                    />
                  )}
                  <span className="sm:hidden">{tab.mobileLabel}</span>
                  <span className="hidden sm:inline">{tab.label}</span>
                  <span className="font-mono text-xs opacity-70">
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {visibleUnreadIds.length > 0 && (
            <button
              type="button"
              onClick={() => onMarkAllRead(visibleUnreadIds)}
              className="min-h-[36px] sm:min-h-0 px-2 sm:px-0 text-xs text-neutral-400 hover:text-black dark:text-neutral-500 dark:hover:text-white active:opacity-60 transition-colors cursor-pointer shrink-0"
            >
              Mark all read
            </button>
          )}
        </div>
      </div>

      <div ref={issuesListScrollRef} className="flex-1 overflow-y-auto overscroll-y-contain">
        <div className="max-w-3xl mx-auto px-3.5 sm:px-6 py-3.5 sm:py-6 space-y-3">
          {visible.length === 0 ? (
            <div className="text-center py-16 px-4 space-y-2.5 text-sm text-neutral-400 dark:text-neutral-500">
              <p>
                {filter === "mine"
                  ? "Nothing assigned to you."
                  : "No issues here."}
              </p>
              {filter === "mine" && openCount > 0 && (
                <button
                  type="button"
                  onClick={() => setFilter("open")}
                  className="text-xs font-medium text-neutral-700 dark:text-neutral-300 underline underline-offset-4 hover:text-black dark:hover:text-white cursor-pointer"
                >
                  View {openCount} open with agent
                </button>
              )}
            </div>
          ) : (
            (() => {
              const tree = buildIssueTree(visible);

              const renderNode = (node: IssueTreeNode, depth: number): ReactNode => {
                const { issue } = node;
                const isNested = depth > 0;
                const parent =
                  !isNested && issue.parentIssueId
                    ? issues.find((p) => p.id === issue.parentIssueId)
                    : null;
                const issueTag = resolveIssueTag(issue);
                const assignedToMe = isAssignedToOwner(issue, viewerEmail);
                const notifiedToMe = isAcknowledgeableByViewer(issue, viewerEmail);
                const inMyQueue = assignedToMe || notifiedToMe;
                const unread = Boolean(issue.isUnread);

                return (
                  <div key={issue.id}>
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => onSelectIssueNumber(issue.number)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onSelectIssueNumber(issue.number);
                        }
                      }}
                      className={`rounded-2xl border active:scale-[0.99] transition-[colors,transform] cursor-pointer ${
                        isNested ? "px-4 py-3" : "px-4 sm:px-5 py-4"
                      } ${
                        unread
                          ? "bg-white dark:bg-[#111111]"
                          : "bg-neutral-50/50 dark:bg-[#0d0d0d]"
                      } ${
                        inMyQueue
                          ? "border-neutral-300 dark:border-neutral-700 border-l-[3px] border-l-black dark:border-l-white hover:border-neutral-400 dark:hover:border-neutral-600"
                          : "border-neutral-200 dark:border-neutral-800 hover:border-neutral-300 dark:hover:border-neutral-700"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1.5 flex-wrap">
                        <div className="flex items-center gap-2 text-xs font-mono text-neutral-400 dark:text-neutral-500">
                          {unread && (
                            <span
                              title="Unread"
                              aria-label="Unread"
                              className="w-2 h-2 rounded-full bg-blue-500 shrink-0"
                            />
                          )}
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
                              void handleCopyLink(issue.number);
                            }}
                            title={`Copy link to #${issue.number}`}
                            aria-label={`Copy link to issue #${issue.number}`}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 -mx-0.5 rounded-md text-neutral-400 hover:text-black hover:bg-neutral-200/70 dark:text-neutral-500 dark:hover:text-white dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                          >
                            {copiedNumber === issue.number ? (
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
                          {notifiedToMe && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-mono leading-none bg-blue-500/12 text-blue-600 dark:text-blue-400">
                              notified
                            </span>
                          )}
                          {isSnoozedForViewer(issue, now) && (
                            <span
                              title={`Snoozed until ${formatFullTimestamp(issue.snoozedUntil!)}`}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-mono leading-none bg-amber-500/12 text-amber-700 dark:text-amber-300"
                            >
                              <Clock className="w-3 h-3" />
                              {formatSnoozeUntil(issue.snoozedUntil!, now)}
                            </span>
                          )}
                          {parent && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectIssueNumber(parent.number);
                              }}
                              className="hover:text-black dark:hover:text-white hover:underline cursor-pointer"
                              title={`Jump to parent issue #${parent.number}`}
                            >
                              ↳ #{parent.number}
                            </button>
                          )}
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0">
                          {notifiedToMe && onAcknowledge && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onAcknowledge(issue.id);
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
                              issue.closedAt
                                ? `Opened ${formatFullTimestamp(issue.createdAt)} · Closed ${formatFullTimestamp(issue.closedAt)}`
                                : `Opened ${formatFullTimestamp(issue.createdAt)} · Updated ${formatFullTimestamp(issue.updatedAt)}`
                            }
                            className="text-xs font-mono text-neutral-400 dark:text-neutral-500"
                          >
                            {formatTimestamp(issue.closedAt ?? issue.updatedAt)}
                          </span>
                          <AssigneeBadge
                            issue={issue}
                            viewerEmail={viewerEmail}
                            activeWork={getActiveIssueWork(runs, locks, issue, now)}
                          />
                        </div>
                      </div>

                      <p
                        dir={detectTextDirection(issue.title) ?? "auto"}
                        className={`${isNested ? "text-sm" : "text-[15px]"} leading-snug text-start ${
                          unread
                            ? "font-semibold text-neutral-950 dark:text-white"
                            : "font-normal text-neutral-600 dark:text-neutral-400"
                        }`}
                      >
                        {issue.title}
                      </p>

                      {issue.docExcerpt && (
                        <p
                          dir={detectTextDirection(issue.docExcerpt) ?? "auto"}
                          className="mt-1.5 text-xs font-mono text-neutral-400 dark:text-neutral-500 truncate text-start"
                        >
                          &ldquo;{issue.docExcerpt}&rdquo;
                        </p>
                      )}
                    </div>

                    {node.children.length > 0 && (
                      <div
                        className={`mt-2 space-y-2 ${
                          depth < 2
                            ? "ml-3 sm:ml-4 pl-3 sm:pl-4 border-l border-neutral-200 dark:border-neutral-800"
                            : ""
                        }`}
                      >
                        {node.children.map((child) => renderNode(child, depth + 1))}
                      </div>
                    )}
                  </div>
                );
              };

              return tree.map((node) => renderNode(node, 0));
            })()
          )}
        </div>
      </div>
    </div>
  );
};
