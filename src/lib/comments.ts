import type {
  AssignedIssueSummary,
  Issue,
  IssueAction,
  IssueComment,
  IssueVaultRequest,
  ProjectDetail,
  ProjectSummary,
  TurnUsageBrief,
} from "../types";
import { isAgentAuthor } from "./format";

export interface IssueThreadEntry {
  id: string;
  isOpening: boolean;
  author: string;
  body: string;
  proposedDocEdit: string | null;
  actions?: IssueAction[] | null;
  vaultRequests?: IssueVaultRequest[] | null;
  model?: string | null;
  turnUsage?: TurnUsageBrief | null;
  createdAt: number;
}

export const buildIssueThreadEntries = (
  issue: Pick<
    Issue,
    | "id"
    | "body"
    | "proposedDocEdit"
    | "actions"
    | "vaultRequests"
    | "authorModel"
    | "openingTurnUsage"
    | "createdAt"
    | "comments"
  >,
): IssueThreadEntry[] => {
  const entries: IssueThreadEntry[] = [];
  const hasOpeningContent =
    issue.body.trim().length > 0 ||
    Boolean(issue.proposedDocEdit?.trim()) ||
    Boolean(issue.actions && issue.actions.length > 0) ||
    Boolean(issue.vaultRequests && issue.vaultRequests.length > 0);

  if (hasOpeningContent) {
    entries.push({
      id: issue.id,
      isOpening: true,
      author: "claire",
      body: issue.body,
      proposedDocEdit: issue.proposedDocEdit,
      actions: issue.actions ?? null,
      ...(issue.vaultRequests && issue.vaultRequests.length > 0
        ? { vaultRequests: issue.vaultRequests }
        : {}),
      ...(issue.authorModel ? { model: issue.authorModel } : {}),
      ...(issue.openingTurnUsage ? { turnUsage: issue.openingTurnUsage } : {}),
      createdAt: issue.createdAt,
    });
  }

  for (const cm of issue.comments ?? []) {
    entries.push({
      id: cm.id,
      isOpening: false,
      author: cm.author,
      body: cm.body,
      proposedDocEdit: cm.proposedDocEdit,
      actions: cm.actions ?? null,
      ...(cm.vaultRequests && cm.vaultRequests.length > 0
        ? { vaultRequests: cm.vaultRequests }
        : {}),
      ...(cm.model ? { model: cm.model } : {}),
      ...(cm.turnUsage ? { turnUsage: cm.turnUsage } : {}),
      createdAt: cm.createdAt,
    });
  }

  return entries;
};

export interface CommentPartition<T extends { id: string; author?: string }> {
  head: T[];
  hidden: T[];
  tail: T[];
}

const isClaireAuthor = (author?: string): boolean => isAgentAuthor(author);

export const partitionComments = <T extends { id: string; author?: string }>(
  comments: T[],
  options: {
    expanded?: boolean;
    highlightedId?: string | null;
    keepHead?: number;
    keepTail?: number;
    minHidden?: number;
    maxHidden?: number | null;
  } = {},
): CommentPartition<T> => {
  const lastComment = comments[comments.length - 1];
  const defaultKeepTail =
    lastComment?.author !== undefined && !isClaireAuthor(lastComment.author)
      ? 2
      : 1;

  const {
    expanded = false,
    highlightedId = null,
    keepHead = 0,
    keepTail = defaultKeepTail,
    minHidden = keepTail === 1 ? 3 : 2,
    maxHidden = null,
  } = options;

  const rawHiddenCount = comments.length - keepHead - keepTail;
  if (expanded || rawHiddenCount < minHidden) {
    return { head: comments, hidden: [], tail: [] };
  }

  const hiddenCount =
    maxHidden !== null
      ? Math.max(0, Math.min(rawHiddenCount, maxHidden))
      : rawHiddenCount;
  if (hiddenCount === 0) {
    return { head: comments, hidden: [], tail: [] };
  }

  const head = comments.slice(0, keepHead);
  const hidden = comments.slice(keepHead, keepHead + hiddenCount);
  const tail = comments.slice(keepHead + hiddenCount);

  if (highlightedId && hidden.some((c) => c.id === highlightedId)) {
    return { head: comments, hidden: [], tail: [] };
  }

  return { head, hidden, tail };
};

export const computeExpandedHistoryScrollTop = (input: {
  currentScrollTop: number;
  anchorTopBefore: number | null;
  anchorTopAfter: number | null;
  scrollHeightBefore: number;
  scrollHeightAfter: number;
}): number => {
  const delta =
    input.anchorTopBefore !== null && input.anchorTopAfter !== null
      ? input.anchorTopAfter - input.anchorTopBefore
      : input.scrollHeightAfter - input.scrollHeightBefore;
  return Math.max(0, input.currentScrollTop + delta);
};

export interface VisibleNewDivider {
  visibleDividerId: string | null;
  hiddenNewCount: number;
}

export const resolveVisibleNewDivider = <T extends { id: string }>(
  comments: T[],
  partition: CommentPartition<T>,
  newCommentDividerId: string | null,
): VisibleNewDivider => {
  if (!newCommentDividerId) {
    return { visibleDividerId: null, hiddenNewCount: 0 };
  }
  if (!comments.some((c) => c.id === newCommentDividerId)) {
    return { visibleDividerId: null, hiddenNewCount: 0 };
  }
  const hiddenIdx = partition.hidden.findIndex(
    (c) => c.id === newCommentDividerId,
  );
  if (hiddenIdx === -1) {
    return { visibleDividerId: newCommentDividerId, hiddenNewCount: 0 };
  }
  return {
    visibleDividerId: partition.tail[0]?.id ?? null,
    hiddenNewCount: partition.hidden.length - hiddenIdx,
  };
};

export interface IssueScrollToBottomTarget {
  projectSlug: string;
  issueNumber: number;
  nonce: number;
}

export const matchesScrollToBottomTarget = (
  target: IssueScrollToBottomTarget | null | undefined,
  projectSlug: string,
  issueNumber: number | null,
): target is IssueScrollToBottomTarget =>
  Boolean(
    target &&
      issueNumber != null &&
      target.projectSlug === projectSlug &&
      target.issueNumber === issueNumber,
  );

export const shouldScrollIssueToBottom = (input: {
  target: IssueScrollToBottomTarget | null | undefined;
  projectSlug: string;
  issueNumber: number | null;
  consumedNonce: number | null;
  highlightedCommentId: string | null;
}): boolean => {
  if (input.highlightedCommentId) return false;
  if (
    !matchesScrollToBottomTarget(
      input.target,
      input.projectSlug,
      input.issueNumber,
    )
  ) {
    return false;
  }
  return input.target.nonce !== input.consumedNonce;
};

export const isIssueTitleScrolledPast = (input: {
  scrollTop: number;
  scrollRectTop: number;
  scrollRectHeight: number;
  titleRectBottom: number;
  titleRectHeight: number;
  thresholdPx?: number;
}): boolean => {
  const {
    scrollTop,
    scrollRectTop,
    scrollRectHeight,
    titleRectBottom,
    titleRectHeight,
    thresholdPx = 4,
  } = input;
  if (scrollTop <= 0 || scrollRectHeight <= 0 || titleRectHeight <= 0) {
    return false;
  }
  return titleRectBottom <= scrollRectTop + thresholdPx;
};

export interface MobileChromeScrollInput {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  prevScrollTop: number;
  accumulatedDelta: number;
  currentlyHidden: boolean;
  hideThresholdPx?: number;
  showThresholdPx?: number;
  topRevealPx?: number;
  minOverflowPx?: number;
}

export interface MobileChromeScrollResult {
  hidden: boolean;
  nextScrollTop: number;
  nextAccumulatedDelta: number;
}

export const computeMobileChromeHidden = (
  input: MobileChromeScrollInput,
): MobileChromeScrollResult => {
  const {
    scrollHeight,
    clientHeight,
    prevScrollTop,
    currentlyHidden,
    hideThresholdPx = 28,
    showThresholdPx = 24,
    topRevealPx = 16,
    minOverflowPx = 160,
  } = input;

  const maxScrollTop = Math.max(0, scrollHeight - clientHeight);
  const scrollTop = Math.min(Math.max(0, input.scrollTop), maxScrollTop);

  if (scrollTop <= topRevealPx) {
    return { hidden: false, nextScrollTop: scrollTop, nextAccumulatedDelta: 0 };
  }

  if (!currentlyHidden && maxScrollTop < minOverflowPx) {
    return { hidden: false, nextScrollTop: scrollTop, nextAccumulatedDelta: 0 };
  }

  const delta = scrollTop - prevScrollTop;
  if (delta === 0) {
    return {
      hidden: currentlyHidden,
      nextScrollTop: scrollTop,
      nextAccumulatedDelta: input.accumulatedDelta,
    };
  }

  const accumulated =
    (delta > 0 && input.accumulatedDelta < 0) ||
    (delta < 0 && input.accumulatedDelta > 0)
      ? delta
      : input.accumulatedDelta + delta;

  if (!currentlyHidden && accumulated >= hideThresholdPx && scrollTop > 48) {
    return { hidden: true, nextScrollTop: scrollTop, nextAccumulatedDelta: 0 };
  }

  if (currentlyHidden && accumulated <= -showThresholdPx) {
    return { hidden: false, nextScrollTop: scrollTop, nextAccumulatedDelta: 0 };
  }

  return {
    hidden: currentlyHidden,
    nextScrollTop: scrollTop,
    nextAccumulatedDelta: accumulated,
  };
};

export const findLatestProposedEditTarget = (issue: {
  proposedDocEdit: string | null;
  comments?: Array<{ id: string; proposedDocEdit?: string | null }>;
}): "issue" | string | null => {
  const comments = issue.comments ?? [];
  for (let i = comments.length - 1; i >= 0; i--) {
    if (comments[i].proposedDocEdit?.trim()) {
      return comments[i].id;
    }
  }
  return issue.proposedDocEdit?.trim() ? "issue" : null;
};

export const OPTIMISTIC_COMMENT_ID_PREFIX = "optimistic_";

export const isOptimisticCommentId = (id: string): boolean =>
  id.startsWith(OPTIMISTIC_COMMENT_ID_PREFIX);

export interface OptimisticReplyRollback {
  assigneeType: Issue["assigneeType"];
  assigneeLabel: Issue["assigneeLabel"];
  nextWakeAt: Issue["nextWakeAt"];
  updatedAt: Issue["updatedAt"];
  isUnread: Issue["isUnread"];
  lastReadAt: Issue["lastReadAt"];
  isNotified?: Issue["isNotified"];
  notifiedAt?: Issue["notifiedAt"];
  notifiedCommentId?: Issue["notifiedCommentId"];
  snoozedUntil?: Issue["snoozedUntil"];
}

export interface PendingIssueReply {
  projectId: string;
  issueId: string;
  comment: IssueComment;
  reassignToClaire: boolean;
  leavesUserQueue?: boolean;
  baseCommentCount: number;
  rollback: OptimisticReplyRollback | null;
}

const mapIssueInDetail = (
  detail: ProjectDetail,
  projectId: string,
  issueId: string,
  transform: (issue: Issue) => Issue,
): ProjectDetail => {
  if (detail.project.id !== projectId) return detail;
  const idx = detail.issues.findIndex((i) => i.id === issueId);
  if (idx === -1) return detail;
  const prevIssue = detail.issues[idx];
  const nextIssue = transform(prevIssue);
  if (nextIssue === prevIssue) return detail;
  const nextIssues = detail.issues.slice();
  nextIssues[idx] = nextIssue;
  return { ...detail, issues: nextIssues };
};

export const applyOptimisticReplyToIssue = (
  issue: Issue,
  pending: PendingIssueReply,
): Issue => {
  const existingComments = issue.comments ?? [];
  if (existingComments.some((c) => c.id === pending.comment.id)) {
    return issue;
  }

  const nextAssigneeType: Issue["assigneeType"] = pending.reassignToClaire
    ? "bot"
    : issue.assigneeType;
  const nextAssigneeLabel = pending.reassignToClaire
    ? issue.assigneeType === "bot" && issue.assigneeLabel
      ? issue.assigneeLabel
      : "claire"
    : issue.assigneeLabel;
  const nextWakeAt = pending.reassignToClaire ? null : issue.nextWakeAt;

  return {
    ...issue,
    assigneeType: nextAssigneeType,
    assigneeLabel: nextAssigneeLabel,
    nextWakeAt,
    updatedAt: Math.max(issue.updatedAt, pending.comment.createdAt),
    isUnread: false,
    isNotified: false,
    notifiedAt: null,
    notifiedCommentId: null,
    snoozedUntil: null,
    lastReadAt: Math.max(
      issue.lastReadAt ?? 0,
      issue.updatedAt,
      pending.comment.createdAt,
    ),
    comments: [...existingComments, pending.comment],
  };
};

export const applyOptimisticReplyToDetail = (
  detail: ProjectDetail,
  pending: PendingIssueReply,
): ProjectDetail =>
  mapIssueInDetail(detail, pending.projectId, pending.issueId, (issue) =>
    applyOptimisticReplyToIssue(issue, pending),
  );

export const reconcileDetailWithPendingReplies = (
  detail: ProjectDetail,
  pendingReplies: Iterable<PendingIssueReply>,
): ProjectDetail => {
  const byIssue = new Map<string, PendingIssueReply[]>();
  for (const pending of pendingReplies) {
    if (pending.projectId !== detail.project.id) continue;
    const list = byIssue.get(pending.issueId);
    if (list) {
      list.push(pending);
    } else {
      byIssue.set(pending.issueId, [pending]);
    }
  }
  if (byIssue.size === 0) return detail;

  let changed = false;
  const nextIssues = detail.issues.map((issue) => {
    const pendingList = byIssue.get(issue.id);
    if (!pendingList || pendingList.length === 0) return issue;

    const rawComments = issue.comments ?? [];
    const serverComments = rawComments.filter(
      (c) => !isOptimisticCommentId(c.id),
    );
    let nextIssue: Issue =
      serverComments.length !== rawComments.length
        ? { ...issue, comments: serverComments }
        : issue;

    const matchedServerIds = new Set<string>();
    for (const pending of pendingList) {
      const targetAuthor = pending.comment.author.trim().toLowerCase();
      const targetBody = pending.comment.body.trim();
      const searchStart = Math.min(
        pending.baseCommentCount,
        serverComments.length,
      );
      const match = serverComments
        .slice(searchStart)
        .find(
          (c) =>
            !matchedServerIds.has(c.id) &&
            c.author.trim().toLowerCase() === targetAuthor &&
            c.body.trim() === targetBody,
        );
      if (match) {
        matchedServerIds.add(match.id);
      } else {
        nextIssue = applyOptimisticReplyToIssue(nextIssue, pending);
      }
    }

    if (nextIssue !== issue) {
      changed = true;
    }
    return nextIssue;
  });

  return changed ? { ...detail, issues: nextIssues } : detail;
};

export const applyServerReplyToDetail = (
  detail: ProjectDetail,
  input: {
    projectId: string;
    issueId: string;
    serverIssue: Issue;
    commentCreatedAt: number;
    remainingPending?: Iterable<PendingIssueReply>;
  },
): ProjectDetail => {
  const updated = mapIssueInDetail(
    detail,
    input.projectId,
    input.issueId,
    (prevIssue) => {
      const prevCommentsById = new Map(
        (prevIssue.comments ?? []).map((cm) => [cm.id, cm]),
      );
      const mergedComments = (input.serverIssue.comments ?? []).map((cm) => {
        const prev = prevCommentsById.get(cm.id);
        if (!prev) return cm;
        return {
          ...cm,
          ...(!cm.model && prev.model ? { model: prev.model } : {}),
          ...(!cm.turnUsage && prev.turnUsage ? { turnUsage: prev.turnUsage } : {}),
        };
      });
      return {
        ...input.serverIssue,
        ...(!input.serverIssue.authorModel && prevIssue.authorModel
          ? { authorModel: prevIssue.authorModel }
          : {}),
        ...(!input.serverIssue.openingTurnUsage && prevIssue.openingTurnUsage
          ? { openingTurnUsage: prevIssue.openingTurnUsage }
          : {}),
        ...(!input.serverIssue.usage && prevIssue.usage
          ? { usage: prevIssue.usage }
          : {}),
        comments: mergedComments,
        isUnread: false,
        isNotified: false,
        notifiedAt: null,
        notifiedCommentId: null,
        snoozedUntil: null,
        lastReadAt: Math.max(
          prevIssue.lastReadAt ?? 0,
          input.commentCreatedAt,
          input.serverIssue.updatedAt,
        ),
      };
    },
  );
  if (updated === detail || !input.remainingPending) {
    return updated;
  }
  return reconcileDetailWithPendingReplies(updated, input.remainingPending);
};

export const rollbackOptimisticReplyInDetail = (
  detail: ProjectDetail,
  pending: PendingIssueReply,
): ProjectDetail =>
  mapIssueInDetail(detail, pending.projectId, pending.issueId, (prevIssue) => {
    const existingComments = prevIssue.comments ?? [];
    if (!existingComments.some((c) => c.id === pending.comment.id)) {
      return prevIssue;
    }
    const nextComments = existingComments.filter(
      (c) => c.id !== pending.comment.id,
    );
    const shouldRestoreMeta =
      pending.rollback !== null &&
      prevIssue.updatedAt ===
        Math.max(pending.rollback.updatedAt, pending.comment.createdAt);

    if (shouldRestoreMeta && pending.rollback) {
      return {
        ...prevIssue,
        assigneeType: pending.rollback.assigneeType,
        assigneeLabel: pending.rollback.assigneeLabel,
        nextWakeAt: pending.rollback.nextWakeAt,
        updatedAt: pending.rollback.updatedAt,
        isUnread: pending.rollback.isUnread,
        lastReadAt: pending.rollback.lastReadAt,
        ...(pending.rollback.isNotified !== undefined
          ? { isNotified: pending.rollback.isNotified }
          : {}),
        ...(pending.rollback.notifiedAt !== undefined
          ? { notifiedAt: pending.rollback.notifiedAt }
          : {}),
        ...(pending.rollback.notifiedCommentId !== undefined
          ? { notifiedCommentId: pending.rollback.notifiedCommentId }
          : {}),
        ...(pending.rollback.snoozedUntil !== undefined
          ? { snoozedUntil: pending.rollback.snoozedUntil }
          : {}),
        comments: nextComments,
      };
    }

    return {
      ...prevIssue,
      comments: nextComments,
    };
  });

const indexPendingRepliesByIssue = (
  pendingReplies: Iterable<PendingIssueReply>,
): Map<string, { leavesQueue: boolean; latestCreatedAt: number }> => {
  const byIssue = new Map<
    string,
    { leavesQueue: boolean; latestCreatedAt: number }
  >();
  for (const pending of pendingReplies) {
    const leaves = Boolean(pending.reassignToClaire || pending.leavesUserQueue);
    const prev = byIssue.get(pending.issueId);
    if (!prev) {
      byIssue.set(pending.issueId, {
        leavesQueue: leaves,
        latestCreatedAt: pending.comment.createdAt,
      });
    } else {
      byIssue.set(pending.issueId, {
        leavesQueue: prev.leavesQueue || leaves,
        latestCreatedAt: Math.max(prev.latestCreatedAt, pending.comment.createdAt),
      });
    }
  }
  return byIssue;
};

export const reconcileAssignedIssuesWithPendingReplies = (
  assignedIssues: AssignedIssueSummary[],
  pendingReplies: Iterable<PendingIssueReply>,
): AssignedIssueSummary[] => {
  const byIssue = indexPendingRepliesByIssue(pendingReplies);
  if (byIssue.size === 0) return assignedIssues;

  let changed = false;
  const next: AssignedIssueSummary[] = [];
  for (const item of assignedIssues) {
    const pending = byIssue.get(item.id);
    if (!pending) {
      next.push(item);
      continue;
    }
    if (pending.leavesQueue) {
      changed = true;
      continue;
    }
    const nextUpdatedAt = Math.max(item.updatedAt, pending.latestCreatedAt);
    if (
      item.isUnread ||
      item.isNotified ||
      item.notifiedAt != null ||
      item.notifiedCommentId != null ||
      item.snoozedUntil != null ||
      item.updatedAt !== nextUpdatedAt
    ) {
      changed = true;
      next.push({
        ...item,
        updatedAt: nextUpdatedAt,
        isUnread: false,
        isNotified: false,
        notifiedAt: null,
        notifiedCommentId: null,
        snoozedUntil: null,
      });
    } else {
      next.push(item);
    }
  }
  return changed ? next : assignedIssues;
};

export const reconcileProjectsWithPendingReplies = (
  projects: ProjectSummary[],
  rawAssignedIssues: AssignedIssueSummary[],
  pendingReplies: Iterable<PendingIssueReply>,
): ProjectSummary[] => {
  const byIssue = indexPendingRepliesByIssue(pendingReplies);
  if (byIssue.size === 0) return projects;

  const suppressedUnreadByProject = new Map<string, number>();
  for (const item of rawAssignedIssues) {
    if (!item.isUnread) continue;
    if (!byIssue.has(item.id)) continue;
    suppressedUnreadByProject.set(
      item.projectId,
      (suppressedUnreadByProject.get(item.projectId) ?? 0) + 1,
    );
  }
  if (suppressedUnreadByProject.size === 0) return projects;

  return projects.map((p) => {
    const delta = suppressedUnreadByProject.get(p.id) ?? 0;
    if (delta <= 0) return p;
    return {
      ...p,
      unreadIssuesCount: Math.max(0, p.unreadIssuesCount - delta),
    };
  });
};
