import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowLeft, Check, Clock, FlaskConical, Link2, MoreHorizontal, RotateCcw, X } from "lucide-react";
import type {
  AgentRun,
  DocVersion,
  ExperimentSpec,
  ExperimentVerdict,
  Issue,
  IssueAction,
  ProjectAgent,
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
  formatCommentModelTitle,
  formatFullTimestamp,
  formatIssueUsageLabel,
  formatIssueUsageTitle,
  formatModelShort,
  formatTimestamp,
  formatUserHandle,
  isAgentAuthor,
} from "../lib/format";
import {
  buildIssueTree,
  createInitialIssueFilterState,
  filterAndSortIssues,
  isAcknowledgeableByViewer,
  isAssignedToOwner,
  isInUserQueue,
  isSnoozedForViewer,
  reconcileIssueFilterState,
  selectIssueFilter,
  sortSubIssues,
  type IssueFilter,
  type IssueTabFilterSelection,
  type IssueTreeNode,
} from "../lib/issues";
import { formatSnoozeUntil } from "../lib/snooze";
import {
  getTagBadgePresentation,
  resolveIssueTag,
  type ResolvedIssueTag,
} from "../lib/issueTag";
import {
  formatElapsedCompact,
  getActiveIssueWork,
  type ActiveIssueWork,
} from "../lib/runs";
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
  IssueReplyComposer,
  type IssueReplyComposerHandle,
} from "./IssueReplyComposer";
import { Markdown } from "./Markdown";
import { MediaGalleryProvider } from "./MediaBlock";
import { SnoozeIssueModal } from "./SnoozeIssueModal";

interface IssuesTabProps {
  projectId: string;
  projectSlug: string;
  projectName: string;
  latestDoc: string;
  versions?: DocVersion[];
  issues: Issue[];
  secrets?: VaultSecret[];
  runs?: AgentRun[];
  locks?: ProjectLock[];
  agents?: ProjectAgent[];
  viewerEmail: string | null;
  selectedIssueNumber: number | null;
  navigationNonce?: number;
  scrollToBottomTarget?: IssueScrollToBottomTarget | null;
  mobileChromeHidden?: boolean;
  onMobileChromeHiddenChange?: (hidden: boolean) => void;
  onSelectIssueNumber: (issueNumber: number | null) => void;
  onOpenProject?: () => void;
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
  onVaultRequestCompleted?: (result: {
    message: string;
    updatedIssue?: Issue;
  }) => Promise<void> | void;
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

type TabIssueFilter = IssueFilter | "experiments";

const VERDICT_META: Record<
  ExperimentVerdict,
  { label: string; badgeClass: string }
> = {
  running: {
    label: "Running",
    badgeClass:
      "bg-sky-500/12 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300",
  },
  scale: {
    label: "Scale",
    badgeClass:
      "bg-emerald-500/15 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300",
  },
  pivot: {
    label: "Pivot",
    badgeClass:
      "bg-amber-500/15 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300",
  },
  kill: {
    label: "Kill",
    badgeClass:
      "bg-red-500/12 text-red-700 dark:bg-red-500/20 dark:text-red-300",
  },
};

const formatEvalCountdown = (evalAt: number, now: number): string => {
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

const ExperimentHeaderCard = ({
  experiment,
  now,
}: {
  experiment: ExperimentSpec;
  now: number;
}) => {
  const verdict = VERDICT_META[experiment.verdict] ?? VERDICT_META.running;
  const isRunning = experiment.verdict === "running";
  const evalLabel = isRunning ? formatEvalCountdown(experiment.evalAt, now) : null;
  const evalDue = isRunning && experiment.evalAt <= now;

  return (
    <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#111111] p-4 space-y-3.5">
      {/* Top metadata pills */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap text-[11px] font-mono">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-neutral-900 text-white dark:bg-white dark:text-[#0a0a0a] font-medium">
            <FlaskConical className="w-3 h-3" />
            Experiment
          </span>
          <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-neutral-200/80 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200">
            lever: {experiment.lever}
          </span>
          <span
            title={
              experiment.blastRadius === "auto"
                ? "Autonomous experiment within guardrails"
                : "Gated experiment requiring owner approval"
            }
            className={`inline-flex items-center px-2 py-0.5 rounded-full border ${
              experiment.blastRadius === "auto"
                ? "border-emerald-300/80 bg-emerald-50/70 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/30 dark:text-emerald-300"
                : "border-amber-300/80 bg-amber-50/70 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-300"
            }`}
          >
            {experiment.blastRadius === "auto" ? "Auto" : "Gated"}
          </span>
          {experiment.bottleneckRef && (
            <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800/70 text-neutral-500 dark:text-neutral-400">
              {experiment.bottleneckRef}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0 text-[11px] font-mono">
          {evalLabel && (
            <span
              title={`Evaluation scheduled for ${formatFullTimestamp(experiment.evalAt)}`}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full ${
                evalDue
                  ? "bg-amber-500/15 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300 font-medium"
                  : "text-neutral-500 dark:text-neutral-400"
              }`}
            >
              <Clock className="w-3 h-3" />
              {evalLabel}
            </span>
          )}
          <span
            className={`inline-flex items-center px-2.5 py-0.5 rounded-full font-medium ${verdict.badgeClass}`}
          >
            {verdict.label}
          </span>
        </div>
      </div>

      {/* Hypothesis & cheapest test */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-mono uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
          Hypothesis
        </div>
        <p
          dir={detectTextDirection(experiment.hypothesis) ?? "auto"}
          className="text-sm text-neutral-900 dark:text-neutral-100 leading-relaxed font-medium"
        >
          {experiment.hypothesis}
        </p>
        {experiment.cheapestTest && (
          <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
            <span className="font-mono text-neutral-400 dark:text-neutral-500">
              Test:{" "}
            </span>
            {experiment.cheapestTest}
          </p>
        )}
      </div>

      {/* Baseline -> Current summary */}
      {experiment.baseline && (
        <div className="flex items-center justify-between gap-3 flex-wrap px-3 py-2 rounded-xl bg-white dark:bg-[#0d0d0d] border border-neutral-200/80 dark:border-neutral-800 text-xs">
          <div className="flex items-center gap-2 min-w-0 flex-wrap font-mono">
            <span className="text-neutral-400 dark:text-neutral-500">
              {experiment.baseline.widget || "Baseline"}
            </span>
            <span className="text-neutral-900 dark:text-neutral-100 font-medium">
              {String(experiment.baseline.value)}
            </span>
            <span className="text-neutral-400 dark:text-neutral-500">→</span>
            <span className="text-neutral-600 dark:text-neutral-300">
              {isRunning
                ? "measuring live"
                : `verdict: ${verdict.label.toLowerCase()}`}
            </span>
          </div>
          <span
            title={formatFullTimestamp(experiment.baseline.capturedAt)}
            className="text-[11px] font-mono text-neutral-400 dark:text-neutral-500 shrink-0"
          >
            baseline {formatTimestamp(experiment.baseline.capturedAt)}
          </span>
        </div>
      )}

      {/* Win / Kill criteria */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#0d0d0d] px-3 py-2.5 space-y-1">
          <div className="flex items-center gap-1.5 text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
            Win criteria
          </div>
          <p className="text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed">
            {experiment.winCriteria}
          </p>
        </div>
        <div className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#0d0d0d] px-3 py-2.5 space-y-1">
          <div className="flex items-center gap-1.5 text-[11px] font-mono text-red-700 dark:text-red-400">
            <span className="w-1.5 h-1.5 rounded-full bg-red-500 shrink-0" />
            Kill criteria
          </div>
          <p className="text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed">
            {experiment.killCriteria}
          </p>
        </div>
      </div>

      {/* Learning note */}
      {experiment.learning && (
        <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0d0d0d] px-3 py-2.5 space-y-1">
          <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
            <span>Learning</span>
            {experiment.verdictAt && (
              <span title={formatFullTimestamp(experiment.verdictAt)}>
                {formatTimestamp(experiment.verdictAt)}
              </span>
            )}
          </div>
          <p className="text-xs text-neutral-800 dark:text-neutral-200 leading-relaxed">
            {experiment.learning}
          </p>
        </div>
      )}
    </div>
  );
};

const QuickActionButtons = memo(
  ({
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
            className={`min-h-[42px] sm:min-h-0 px-4 py-2.5 sm:px-3.5 sm:py-1.5 rounded-2xl text-[13px] sm:text-xs font-medium text-left leading-snug active:scale-[0.98] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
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
  ),
);
QuickActionButtons.displayName = "QuickActionButtons";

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

const ProposedDocDiff = memo(
  ({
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
    const { items: diffItems, additions, removals } = useMemo(() => {
      const baseDoc = findBaseDocAt(versions, proposedAt);
      return computeProposedDocDiff(
        latestDoc,
        proposedDocEdit,
        docExcerpt,
        baseDoc,
        2,
      );
    }, [latestDoc, versions, proposedAt, proposedDocEdit, docExcerpt]);

  return (
    <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0e0e0e] overflow-hidden">
      <div className="px-3.5 py-2.5 border-b border-neutral-200/80 dark:border-neutral-800 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-xs font-mono">
          <span className="text-neutral-600 dark:text-neutral-200">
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
          <span className="text-xs text-neutral-400 dark:text-neutral-400 shrink-0">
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
  },
);
ProposedDocDiff.displayName = "ProposedDocDiff";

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
}: {
  issue: Issue;
  viewerEmail: string | null;
}) => {
  if (issue.status !== "open") {
    return (
      <span
        title={
          issue.status === "overridden"
            ? "Force-closed manually without waiting for agent"
            : undefined
        }
        className="text-xs font-mono text-neutral-400 dark:text-neutral-400"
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

  if (isAssignedToOwner(issue, viewerEmail)) {
    return (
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
    );
  }

  return (
    <span
      title={assigneeTitle}
      className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-mono border border-neutral-200 dark:border-neutral-700 text-neutral-500 dark:text-neutral-300"
    >
      assignee: {label}
    </span>
  );
};

const IssueLiveDoingLine = ({
  work,
  compact = false,
}: {
  work: ActiveIssueWork;
  compact?: boolean;
}) => {
  const showWorker =
    Boolean(work.agentName) &&
    work.agentName.toLowerCase() !== "claire" &&
    work.agentName.toLowerCase() !== "coordinator";
  return (
    <div
      data-live-activity="issue"
      title={`${formatUserHandle(work.agentName)}: ${work.doingLine}`}
      className={`${compact ? "mt-1" : "mt-1.5"} flex items-center gap-1.5 min-w-0 text-xs`}
    >
      <span
        aria-hidden="true"
        className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0"
      />
      <span
        dir="auto"
        className="truncate font-medium bg-gradient-to-r from-neutral-800 via-neutral-400 to-neutral-800 dark:from-neutral-100 dark:via-neutral-500 dark:to-neutral-100 bg-clip-text text-transparent animate-live-shimmer"
      >
        {work.doingLine}
      </span>
      {showWorker && (
        <span className="font-mono text-[11px] text-neutral-400 dark:text-neutral-500 shrink-0">
          · {formatUserHandle(work.agentName)}
        </span>
      )}
    </div>
  );
};

const ProjectNamePill = ({
  projectName,
  onOpenProject,
  mobileTouchTarget = false,
}: {
  projectName: string;
  onOpenProject?: () => void;
  mobileTouchTarget?: boolean;
}) => {
  if (!projectName) return null;
  const dir = detectTextDirection(projectName) ?? "auto";
  const pillClass =
    "px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 font-sans text-xs font-medium truncate min-w-0";

  if (!onOpenProject) {
    return (
      <span
        dir={dir}
        title={projectName}
        className={`${pillClass} ${mobileTouchTarget ? "max-w-full" : "max-w-[220px]"}`}
      >
        {projectName}
      </span>
    );
  }

  if (mobileTouchTarget) {
    return (
      <button
        type="button"
        onClick={onOpenProject}
        title={`Open ${projectName}`}
        className="inline-flex items-center min-h-[44px] min-w-0 max-w-full cursor-pointer group"
      >
        <span
          dir={dir}
          className={`${pillClass} group-hover:bg-neutral-200 dark:group-hover:bg-neutral-700 group-active:opacity-70 transition-colors`}
        >
          {projectName}
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onOpenProject}
      title={`Open ${projectName}`}
      dir={dir}
      className={`${pillClass} hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors cursor-pointer max-w-[220px]`}
    >
      {projectName}
    </button>
  );
};

export const IssuesTab = ({
  projectId,
  projectSlug,
  projectName,
  latestDoc,
  versions,
  issues,
  secrets = [],
  runs = [],
  locks = [],
  agents = [],
  viewerEmail,
  selectedIssueNumber,
  navigationNonce = 0,
  scrollToBottomTarget = null,
  mobileChromeHidden = false,
  onMobileChromeHiddenChange,
  onSelectIssueNumber,
  onOpenProject,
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
  const openIssuesList = issues.filter((i) => i.status === "open");
  const openCount = openIssuesList.length;
  const mineIssuesList = issues.filter((i) => isInUserQueue(i, viewerEmail));
  const mineCount = mineIssuesList.length;

  const [filterState, setFilterState] = useState<
    IssueTabFilterSelection<TabIssueFilter>
  >(() => createInitialIssueFilterState({ mineCount, openCount }));
  const effectiveFilterState = reconcileIssueFilterState(filterState, {
    mineCount,
    openCount,
  });
  const filter = effectiveFilterState.filter;
  const filterResetKeyRef = useRef({ projectSlug, navigationNonce });
  const [snoozeModalIssue, setSnoozeModalIssue] = useState<Issue | null>(null);
  const [isUploading, setIsUploading] = useState(false);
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
  const composerRef = useRef<IssueReplyComposerHandle | null>(null);
  const replyDraftRef = useRef("");
  const reassignToClaireRef = useRef(true);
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

  const hasAnyLiveActivity =
    runs.some((r) => r.status === "running") ||
    locks.length > 0 ||
    agents.some((a) => a.state === "working");
  useEffect(() => {
    setNow(Date.now());
    if (!hasAnyLiveActivity) return;
    const t = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(t);
  }, [hasAnyLiveActivity, runs, locks, agents]);

  // Reset filter to smart default when switching projects or re-clicking the Issues tab
  useEffect(() => {
    if (
      filterResetKeyRef.current.projectSlug === projectSlug &&
      filterResetKeyRef.current.navigationNonce === navigationNonce
    ) {
      return;
    }
    filterResetKeyRef.current = { projectSlug, navigationNonce };
    setFilterState(createInitialIssueFilterState({ mineCount, openCount }));
  }, [projectSlug, navigationNonce, mineCount, openCount]);

  // Persist automatic fallback from empty "Assigned to you" to "All open"
  // once issues hydrate so later updates do not unexpectedly yank the list.
  useEffect(() => {
    if (effectiveFilterState.filter !== filterState.filter) {
      setFilterState(effectiveFilterState);
    }
  }, [effectiveFilterState, filterState.filter]);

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

  // Reset divider and collapse state when navigating between issues
  useEffect(() => {
    replyDraftRef.current = "";
    setIsUploading(false);
    setShowIssueActionsMenu(false);
    setSnoozeModalIssue(null);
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

  const experimentIssuesList = issues.filter(
    (i) => i.kind === "experiment" || Boolean(i.experiment),
  );
  const experimentCount = experimentIssuesList.length;
  const closedCount = issues.filter((i) => i.status !== "open").length;
  const unreadMineCount = mineIssuesList.filter((i) => i.isUnread).length;
  const unreadOpenCount = openIssuesList.filter((i) => i.isUnread).length;
  const unreadExperimentCount = experimentIssuesList.filter(
    (i) => i.isUnread,
  ).length;

  const visible =
    filter === "experiments"
      ? [...experimentIssuesList].sort((a, b) => {
          const aOpen = a.status === "open" ? 0 : 1;
          const bOpen = b.status === "open" ? 0 : 1;
          if (aOpen !== bOpen) return aOpen - bOpen;
          return b.updatedAt - a.updatedAt || b.number - a.number;
        })
      : filterAndSortIssues(issues, filter, viewerEmail);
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

  const handleSendReply = async (
    issueId: string,
    body: string,
    reassign: boolean,
  ): Promise<boolean> => {
    const trimmed = body.trim();
    if (!trimmed || busy) return false;
    preserveVisibleHistory();
    setBusy(true);
    pendingScrollToBottomRef.current = true;
    setNewCommentDividerId(null);
    setHighlightedCommentId(null);
    clearCommentHash();
    setScrollToBottomNonce((n) => n + 1);
    let succeeded = false;
    try {
      await onReply(issueId, trimmed, reassign);
      succeeded = true;
      setScrollToBottomNonce((n) => n + 1);
    } catch {
      // handled by caller restoring draft if still on same issue
    } finally {
      if (!succeeded) {
        pendingScrollToBottomRef.current = false;
      }
      setBusy(false);
    }
    return succeeded;
  };

  const handleCloseIssue = async (issueId: string, draftBody?: string) => {
    if (!onCloseIssue || busy) return;
    const trimmed = (draftBody ?? replyDraftRef.current).trim();
    setBusy(true);
    try {
      await onCloseIssue(issueId, trimmed || undefined);
      if (trimmed && selectedIssueIdRef.current === issueId) {
        composerRef.current?.clearDraft();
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
      composerRef.current?.focus();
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

  const handleQuickActionRef = useRef(handleQuickAction);
  handleQuickActionRef.current = handleQuickAction;
  const handleQuickActionSelect = useCallback((action: IssueAction) => {
    const issueId = selectedIssueIdRef.current;
    if (issueId) {
      void handleQuickActionRef.current(issueId, action);
    }
  }, []);

  const handleSendReplyRef = useRef(handleSendReply);
  handleSendReplyRef.current = handleSendReply;
  const handleComposerSendReply = useCallback(
    (issueId: string, body: string, reassign: boolean) =>
      handleSendReplyRef.current(issueId, body, reassign),
    [],
  );

  const handleCloseIssueRef = useRef(handleCloseIssue);
  handleCloseIssueRef.current = handleCloseIssue;
  const handleComposerCloseIssue = useCallback(
    (issueId: string, draftBody?: string) =>
      handleCloseIssueRef.current(issueId, draftBody),
    [],
  );

  const handleReopenIssueRef = useRef(handleReopenIssue);
  handleReopenIssueRef.current = handleReopenIssue;
  const handleComposerReopenIssue = useCallback(
    (issueId: string) => handleReopenIssueRef.current(issueId),
    [],
  );

  const handleComposerAcknowledge = useCallback(
    (issueId: string) => {
      onAcknowledge?.(issueId);
      onSelectIssueNumber(null);
    },
    [onAcknowledge, onSelectIssueNumber],
  );

  // Single-issue focused view
  if (selectedIssue) {
    const parent = selectedIssue.parentIssueId
      ? issues.find((p) => p.id === selectedIssue.parentIssueId)
      : null;
    const issueTag = resolveIssueTag(selectedIssue);
    const activeActions = findActiveIssueActions(selectedIssue);
    const selectedActiveWork = getActiveIssueWork(
      runs,
      locks,
      selectedIssue,
      now,
      agents,
    );
    const canAcknowledge =
      Boolean(onAcknowledge) &&
      isAcknowledgeableByViewer(selectedIssue, viewerEmail);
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

    const mobileDockFooter = (
      <IssueReplyComposer
        ref={composerRef}
        projectId={projectId}
        issueId={selectedIssue.id}
        issueStatus={selectedIssue.status}
        variant="mobile"
        busy={busy}
        canAcknowledge={canAcknowledge}
        draftRef={replyDraftRef}
        reassignToClaireRef={reassignToClaireRef}
        onUploadingChange={setIsUploading}
        onSendReply={handleComposerSendReply}
        onAcknowledge={onAcknowledge ? handleComposerAcknowledge : undefined}
        onCloseIssue={onCloseIssue ? handleComposerCloseIssue : undefined}
        onReopenIssue={onReopenIssue ? handleComposerReopenIssue : undefined}
      />
    );

    return (
      <div className="flex flex-col h-full min-h-0">
        <div className="shrink-0 border-b border-neutral-100 dark:border-neutral-800/80 select-none">
          {/* Mobile: single minimal 48px bar */}
          <div className="sm:hidden h-12 px-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <button
                type="button"
                onClick={() => onSelectIssueNumber(null)}
                aria-label="Back to issues"
                className="inline-flex items-center gap-1.5 min-h-[44px] min-w-[44px] px-2 -ml-2 rounded-full text-sm text-neutral-600 hover:text-black dark:text-neutral-300 dark:hover:text-white active:opacity-60 transition-[colors,opacity] cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-[18px] h-[18px]" />
                {!isTitleSticky && <span className="font-medium">Issues</span>}
              </button>
              {isTitleSticky ? (
                <button
                  type="button"
                  onClick={() => {
                    issueScrollRef.current?.scrollTo({
                      top: 0,
                      behavior: "smooth",
                    });
                  }}
                  title={
                    projectName
                      ? `${projectName} · #${selectedIssue.number} ${selectedIssue.title}`
                      : `#${selectedIssue.number} ${selectedIssue.title}`
                  }
                  className="flex-1 text-left flex flex-col justify-center min-w-0 min-h-[44px] cursor-pointer"
                >
                  <span
                    dir={detectTextDirection(selectedIssue.title) ?? "auto"}
                    className="max-w-full text-[13px] font-medium text-neutral-950 dark:text-white truncate leading-tight"
                  >
                    {selectedIssue.title}
                  </span>
                  <span className="max-w-full flex items-center gap-1 min-w-0 text-[11px] text-neutral-500 dark:text-neutral-400 leading-tight">
                    {projectName && (
                      <>
                        <span
                          dir={detectTextDirection(projectName) ?? "auto"}
                          className="truncate"
                        >
                          {projectName}
                        </span>
                        <span aria-hidden="true" className="shrink-0">
                          ·
                        </span>
                      </>
                    )}
                    <span className="font-mono shrink-0">
                      #{selectedIssue.number}
                    </span>
                  </span>
                </button>
              ) : (
                <ProjectNamePill
                  projectName={projectName}
                  onOpenProject={onOpenProject}
                  mobileTouchTarget
                />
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
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => onSelectIssueNumber(null)}
                className="inline-flex items-center gap-1.5 text-sm text-neutral-500 hover:text-black dark:text-neutral-300 dark:hover:text-white transition-colors cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
                Issues
              </button>
              <ProjectNamePill
                projectName={projectName}
                onOpenProject={onOpenProject}
              />
            </div>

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
                        : "border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800"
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
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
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
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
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
                    <span className="text-xs font-mono text-neutral-400 dark:text-neutral-400 shrink-0">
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
                  <div className="flex items-center gap-2.5 flex-wrap text-xs font-mono text-neutral-400 dark:text-neutral-400">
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
                    {selectedIssue.usage && formatIssueUsageLabel(selectedIssue.usage) && (
                      <span title={formatIssueUsageTitle(selectedIssue.usage)}>
                        · {formatIssueUsageLabel(selectedIssue.usage)}
                      </span>
                    )}
                    {isSnoozedForViewer(selectedIssue, now) && (
                      <span
                        title={`Snoozed until ${formatFullTimestamp(selectedIssue.snoozedUntil!)}`}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/12 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300"
                      >
                        <Clock className="w-3 h-3" />
                        snoozed until {formatSnoozeUntil(selectedIssue.snoozedUntil!, now)}
                      </span>
                    )}
                  </div>

                  <AssigneeBadge
                    issue={selectedIssue}
                    viewerEmail={viewerEmail}
                  />
                </div>

              <h1
                ref={issueTitleRef}
                dir={detectTextDirection(selectedIssue.title) ?? "auto"}
                className="text-2xl font-medium tracking-tight text-neutral-950 dark:text-white leading-snug text-start"
              >
                {selectedIssue.title}
              </h1>

              {selectedIssue.kind === "experiment" &&
                selectedIssue.experiment && (
                  <ExperimentHeaderCard
                    experiment={selectedIssue.experiment}
                    now={now}
                  />
                )}

              {selectedActiveWork && (
                <div
                  data-live-activity="issue-detail"
                  title={`${formatUserHandle(selectedActiveWork.agentName)}: ${selectedActiveWork.doingLine}`}
                  className="flex items-center gap-2 min-w-0 text-xs px-3 py-2 rounded-xl border border-neutral-200/90 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#111111]"
                >
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0"
                  />
                  <span
                    dir="auto"
                    className="truncate flex-1 min-w-0 font-medium bg-gradient-to-r from-neutral-800 via-neutral-400 to-neutral-800 dark:from-neutral-100 dark:via-neutral-500 dark:to-neutral-100 bg-clip-text text-transparent animate-live-shimmer"
                  >
                    {selectedActiveWork.doingLine}
                  </span>
                  <span className="font-mono text-[11px] text-neutral-400 dark:text-neutral-500 shrink-0 tabular-nums">
                    {formatUserHandle(selectedActiveWork.agentName)} ·{" "}
                    {formatElapsedCompact(
                      Math.max(0, now - selectedActiveWork.startedAt),
                    )}
                  </span>
                </div>
              )}

              {selectedIssue.docExcerpt && (
                <div
                  dir={detectTextDirection(selectedIssue.docExcerpt) ?? "auto"}
                  className="ps-3.5 border-s-2 border-neutral-200 dark:border-neutral-700 text-xs font-mono text-neutral-500 dark:text-neutral-300 text-start"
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
                  <div className="text-xs font-mono text-neutral-400 dark:text-neutral-400">
                    Sub-issues
                  </div>
                  <div className="divide-y divide-neutral-100 dark:divide-neutral-800/80 rounded-2xl border border-neutral-200 dark:border-neutral-800 overflow-hidden bg-neutral-50/40 dark:bg-[#0d0d0d]">
                    {subIssues.map((child) => {
                      const childTag = resolveIssueTag(child);
                      const childClosed = child.status !== "open";
                      const childActiveWork = getActiveIssueWork(
                        runs,
                        locks,
                        child,
                        now,
                        agents,
                      );
                      return (
                        <button
                          key={child.id}
                          type="button"
                          onClick={() => onSelectIssueNumber(child.number)}
                          className="w-full px-4 py-2.5 text-left hover:bg-neutral-100/70 dark:hover:bg-neutral-900/70 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-3">
                            <div className="min-w-0 flex items-center gap-2">
                              {child.isUnread && (
                                <span
                                  title="Unread"
                                  aria-label="Unread"
                                  className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0"
                                />
                              )}
                              <span className="text-xs font-mono text-neutral-400 dark:text-neutral-400 shrink-0">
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
                                    ? "text-neutral-400 dark:text-neutral-400 line-through"
                                    : child.isUnread
                                      ? "font-medium text-neutral-950 dark:text-white"
                                      : "text-neutral-700 dark:text-neutral-200"
                                }`}
                              >
                                {child.title}
                              </span>
                            </div>
                            <div className="shrink-0">
                              <AssigneeBadge
                                issue={child}
                                viewerEmail={viewerEmail}
                              />
                            </div>
                          </div>
                          {childActiveWork && (
                            <IssueLiveDoingLine work={childActiveWork} compact />
                          )}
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
                        <span className="relative inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-mono bg-white dark:bg-[#0a0a0a] text-blue-600 dark:text-blue-300">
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
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            title={entry.author}
                            className="text-neutral-900 dark:text-white shrink-0"
                          >
                            {formatUserHandle(entry.author)}
                          </span>
                          {entry.model && isAgentAuthor(entry.author) && (
                            <span
                              title={formatCommentModelTitle(entry.model, entry.turnUsage)}
                              className="text-neutral-400 dark:text-neutral-400 truncate"
                            >
                              · {formatModelShort(entry.model)}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 text-neutral-400 dark:text-neutral-400 shrink-0">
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
                              className="inline-flex items-center gap-1 text-neutral-400 hover:text-black dark:text-neutral-400 dark:hover:text-white transition-colors cursor-pointer"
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
                            await onVaultRequestCompleted?.(res);
                          }}
                        />
                      )}
                      {isActiveActionsTarget && activeActions && (
                        <QuickActionButtons
                          actions={activeActions.actions}
                          busy={busy}
                          pendingLabel={pendingActionLabel}
                          onSelect={handleQuickActionSelect}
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
                      className="relative inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full text-xs font-mono bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-700 text-neutral-500 dark:text-neutral-300 hover:text-black dark:hover:text-white hover:border-neutral-400 dark:hover:border-neutral-500 transition-colors cursor-pointer"
                    >
                      <span>
                        Show {hidden.length} earlier{" "}
                        {hidden.length === 1 ? "comment" : "comments"}
                      </span>
                      {hiddenNewCount > 0 && (
                        <span className="text-blue-600 dark:text-blue-300">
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

            {!isMobile && (
              <IssueReplyComposer
                ref={composerRef}
                projectId={projectId}
                issueId={selectedIssue.id}
                issueStatus={selectedIssue.status}
                variant="desktop"
                busy={busy}
                canAcknowledge={canAcknowledge}
                draftRef={replyDraftRef}
                reassignToClaireRef={reassignToClaireRef}
                onUploadingChange={setIsUploading}
                onSendReply={handleComposerSendReply}
                onAcknowledge={
                  onAcknowledge ? handleComposerAcknowledge : undefined
                }
                onCloseIssue={
                  onCloseIssue ? handleComposerCloseIssue : undefined
                }
                onReopenIssue={
                  onReopenIssue ? handleComposerReopenIssue : undefined
                }
              />
            )}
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
                className="pointer-events-auto inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-mono bg-white/95 dark:bg-[#141414]/95 backdrop-blur-sm border border-blue-500/35 text-blue-600 dark:text-blue-300 shadow-md shadow-black/10 dark:shadow-black/40 hover:border-blue-500/60 hover:bg-white dark:hover:bg-[#1b1b1b] transition-colors cursor-pointer"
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
                  id: "mine" as const,
                  label: "Assigned to you",
                  mobileLabel: "Mine",
                  count: mineCount,
                  hasUnread: unreadMineCount > 0,
                },
                {
                  id: "open" as const,
                  label: "All open",
                  mobileLabel: "Open",
                  count: openCount,
                  hasUnread: unreadOpenCount > 0,
                },
                {
                  id: "experiments" as const,
                  label: "Experiments",
                  mobileLabel: "Exp",
                  count: experimentCount,
                  hasUnread: unreadExperimentCount > 0,
                },
                {
                  id: "closed" as const,
                  label: "Closed",
                  mobileLabel: "Closed",
                  count: closedCount,
                  hasUnread: false,
                },
              ]
            ).map((tab) => {
              const active = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilterState(selectIssueFilter(tab.id))}
                  className={`min-h-[36px] sm:min-h-0 px-3 py-1.5 sm:py-1 rounded-full text-[13px] sm:text-xs font-medium active:scale-95 transition-[colors,transform] cursor-pointer inline-flex items-center gap-1.5 shrink-0 ${
                    active
                      ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                      : "text-neutral-500 hover:text-black hover:bg-neutral-100 dark:text-neutral-300 dark:hover:text-white dark:hover:bg-neutral-900"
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
              className="min-h-[36px] sm:min-h-0 px-2 sm:px-0 text-xs text-neutral-400 hover:text-black dark:text-neutral-400 dark:hover:text-white active:opacity-60 transition-colors cursor-pointer shrink-0"
            >
              Mark all read
            </button>
          )}
        </div>
      </div>

      <div ref={issuesListScrollRef} className="flex-1 overflow-y-auto overscroll-y-contain">
        <div className="max-w-3xl mx-auto px-3.5 sm:px-6 py-3.5 sm:py-6 space-y-3">
          {visible.length === 0 ? (
            <div className="text-center py-16 px-4 space-y-2.5 text-sm text-neutral-400 dark:text-neutral-400">
              <p>
                {filter === "mine"
                  ? "Nothing assigned to you."
                  : filter === "experiments"
                    ? "No experiments yet."
                    : "No issues here."}
              </p>
              {filter === "mine" && openCount > 0 && (
                <button
                  type="button"
                  onClick={() => setFilterState(selectIssueFilter("open"))}
                  className="text-xs font-medium text-neutral-700 dark:text-neutral-200 underline underline-offset-4 hover:text-black dark:hover:text-white cursor-pointer"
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
                const activeWork = getActiveIssueWork(
                  runs,
                  locks,
                  issue,
                  now,
                  agents,
                );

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
                        <div className="flex items-center gap-2 text-xs font-mono text-neutral-400 dark:text-neutral-400">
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
                              void handleCopyLink(issue.number);
                            }}
                            title={`Copy link to #${issue.number}`}
                            aria-label={`Copy link to issue #${issue.number}`}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 -mx-0.5 rounded-md text-neutral-400 hover:text-black hover:bg-neutral-200/70 dark:text-neutral-400 dark:hover:text-white dark:hover:bg-neutral-800 transition-colors cursor-pointer"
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
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-mono leading-none bg-blue-500/12 dark:bg-blue-500/20 text-blue-600 dark:text-blue-300">
                              notified
                            </span>
                          )}
                          {isSnoozedForViewer(issue, now) && (
                            <span
                              title={`Snoozed until ${formatFullTimestamp(issue.snoozedUntil!)}`}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-mono leading-none bg-amber-500/12 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300"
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
                            className="text-xs font-mono text-neutral-400 dark:text-neutral-400"
                          >
                            {formatTimestamp(issue.closedAt ?? issue.updatedAt)}
                          </span>
                          <AssigneeBadge
                            issue={issue}
                            viewerEmail={viewerEmail}
                          />
                        </div>
                      </div>

                      <p
                        dir={detectTextDirection(issue.title) ?? "auto"}
                        className={`${isNested ? "text-sm" : "text-[15px]"} leading-snug text-start ${
                          unread
                            ? "font-semibold text-neutral-950 dark:text-white"
                            : "font-normal text-neutral-600 dark:text-neutral-200"
                        }`}
                      >
                        {issue.title}
                      </p>

                      {activeWork && <IssueLiveDoingLine work={activeWork} />}

                      {issue.kind === "experiment" && issue.experiment && (
                        <div className="mt-2 flex items-center gap-1.5 flex-wrap text-[11px] font-mono">
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-neutral-200/80 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200">
                            <FlaskConical className="w-3 h-3" />
                            {issue.experiment.lever}
                          </span>
                          <span
                            className={`inline-flex items-center px-1.5 py-0.5 rounded ${
                              issue.experiment.blastRadius === "auto"
                                ? "bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"
                                : "bg-amber-500/15 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
                            }`}
                          >
                            {issue.experiment.blastRadius === "auto"
                              ? "Auto"
                              : "Gated"}
                          </span>
                          <span
                            className={`inline-flex items-center px-1.5 py-0.5 rounded font-medium ${
                              (
                                VERDICT_META[issue.experiment.verdict] ??
                                VERDICT_META.running
                              ).badgeClass
                            }`}
                          >
                            {
                              (
                                VERDICT_META[issue.experiment.verdict] ??
                                VERDICT_META.running
                              ).label
                            }
                          </span>
                          {issue.experiment.verdict === "running" && (
                            <span className="text-neutral-400 dark:text-neutral-500">
                              {formatEvalCountdown(
                                issue.experiment.evalAt,
                                now,
                              )}
                            </span>
                          )}
                        </div>
                      )}

                      {issue.docExcerpt && (
                        <p
                          dir={detectTextDirection(issue.docExcerpt) ?? "auto"}
                          className="mt-1.5 text-xs font-mono text-neutral-400 dark:text-neutral-400 truncate text-start"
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
