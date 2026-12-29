import type {
  AssignedIssueSummary,
  Issue,
  ProjectDetail,
  ProjectSummary,
} from "../types";

export type IssueFilter = "mine" | "open" | "closed";

export const DEFAULT_ISSUE_FILTER: IssueFilter = "mine";

export interface IssueFilterCounts {
  mineCount: number;
  openCount: number;
}

export interface IssueTabFilterSelection<T extends string = IssueFilter> {
  filter: T;
  isUserSelected: boolean;
}

export const resolveDefaultIssueFilter = ({
  mineCount,
  openCount,
}: IssueFilterCounts): IssueFilter =>
  mineCount === 0 && openCount > 0 ? "open" : DEFAULT_ISSUE_FILTER;

export const createInitialIssueFilterState = (
  counts: IssueFilterCounts,
): IssueTabFilterSelection<IssueFilter> => ({
  filter: resolveDefaultIssueFilter(counts),
  isUserSelected: false,
});

export const selectIssueFilter = <T extends string>(
  filter: T,
): IssueTabFilterSelection<T> => ({
  filter,
  isUserSelected: true,
});

export const reconcileIssueFilterState = <T extends string>(
  state: IssueTabFilterSelection<T>,
  counts: IssueFilterCounts,
): IssueTabFilterSelection<T | IssueFilter> => {
  if (state.isUserSelected) return state;
  if (
    state.filter === "mine" &&
    counts.mineCount === 0 &&
    counts.openCount > 0
  ) {
    return { filter: "open", isUserSelected: false };
  }
  return state;
};

export const deriveStarterChatTitle = (message: string): string => {
  const withoutMedia = message.replace(/!\[[^\]]*\]\([^)]+\)/g, " ");
  const firstLine =
    withoutMedia
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*(?:#+\s*|[-*+]\s+)/, "").trim())
      .find((line) => line.length > 0) ?? "";
  const normalized = firstLine.replace(/\s+/g, " ").trim();
  if (!normalized) return "Project kickoff";
  if (normalized.length <= 80) return normalized;
  return `${normalized.slice(0, 77).trimEnd()}…`;
};

export const isAssignedToOwner = (
  issue: Pick<Issue, "status" | "assigneeType" | "assigneeLabel">,
  viewerEmail?: string | null,
): boolean => {
  if (issue.status !== "open" || issue.assigneeType !== "human") return false;
  const viewer = viewerEmail?.trim().toLowerCase();
  if (!viewer) return true;
  const label = issue.assigneeLabel?.trim().toLowerCase() ?? "";
  if (!label || !label.includes("@")) return true;
  return label === viewer;
};

export const isSnoozedForViewer = (
  issue: Pick<Issue, "status" | "snoozedUntil">,
  now = Date.now(),
): boolean =>
  issue.status === "open" &&
  typeof issue.snoozedUntil === "number" &&
  issue.snoozedUntil > now;

export const isNotifiedToViewer = (
  issue: Pick<Issue, "status" | "isNotified">,
): boolean => issue.status === "open" && Boolean(issue.isNotified);

export const isAcknowledgeableByViewer = (
  issue: Pick<
    Issue,
    "status" | "assigneeType" | "assigneeLabel" | "isNotified" | "snoozedUntil"
  >,
  viewerEmail?: string | null,
  now = Date.now(),
): boolean =>
  !isSnoozedForViewer(issue, now) &&
  isNotifiedToViewer(issue) &&
  !isAssignedToOwner(issue, viewerEmail);

export const shouldShowIssueReplyComposer = (options: {
  canAcknowledge: boolean;
  isComposerOpen: boolean;
  hasDraftOrUpload: boolean;
}): boolean =>
  !options.canAcknowledge || options.isComposerOpen || options.hasDraftOrUpload;

export const isInUserQueue = (
  issue: Pick<
    Issue,
    "status" | "assigneeType" | "assigneeLabel" | "isNotified" | "snoozedUntil"
  >,
  viewerEmail?: string | null,
  now = Date.now(),
): boolean => {
  if (isSnoozedForViewer(issue, now)) return false;
  return isAssignedToOwner(issue, viewerEmail) || isNotifiedToViewer(issue);
};

export const filterAndSortIssues = (
  issues: Issue[],
  filter: IssueFilter,
  viewerEmail?: string | null,
): Issue[] => {
  if (filter === "mine") {
    return issues
      .filter((i) => isInUserQueue(i, viewerEmail))
      .sort((a, b) => b.updatedAt - a.updatedAt || b.number - a.number);
  }

  if (filter === "open") {
    const rank = (i: Issue): number => {
      if (isInUserQueue(i, viewerEmail)) return 0;
      if (i.assigneeType === "human") return 1;
      return 2;
    };
    return issues
      .filter((i) => i.status === "open")
      .sort((a, b) => {
        const diff = rank(a) - rank(b);
        if (diff !== 0) return diff;
        return b.updatedAt - a.updatedAt || b.number - a.number;
      });
  }

  return issues
    .filter((i) => i.status !== "open")
    .sort(
      (a, b) =>
        (b.closedAt ?? b.updatedAt) - (a.closedAt ?? a.updatedAt) ||
        b.number - a.number,
    );
};

export interface IssueTreeNode {
  issue: Issue;
  children: IssueTreeNode[];
}

export const buildIssueTree = (visible: Issue[]): IssueTreeNode[] => {
  if (visible.length === 0) return [];

  const indexById = new Map<string, number>();
  const issueById = new Map<string, Issue>();
  visible.forEach((issue, idx) => {
    indexById.set(issue.id, idx);
    issueById.set(issue.id, issue);
  });

  // Break any accidental cycles defensively so no issue is ever dropped
  const hasCycleToSelf = (startId: string): boolean => {
    const seen = new Set<string>([startId]);
    let cur = issueById.get(startId)?.parentIssueId ?? null;
    while (cur && issueById.has(cur)) {
      if (seen.has(cur)) return true;
      seen.add(cur);
      cur = issueById.get(cur)?.parentIssueId ?? null;
    }
    return false;
  };

  const childrenByParent = new Map<string, Issue[]>();
  const rootIssues: Issue[] = [];

  for (const issue of visible) {
    const pid = issue.parentIssueId;
    if (pid && issueById.has(pid) && pid !== issue.id && !hasCycleToSelf(issue.id)) {
      const list = childrenByParent.get(pid);
      if (list) list.push(issue);
      else childrenByParent.set(pid, [issue]);
    } else {
      rootIssues.push(issue);
    }
  }

  const buildNode = (issue: Issue, visited: Set<string>): IssueTreeNode => {
    visited.add(issue.id);
    const rawChildren = childrenByParent.get(issue.id) ?? [];
    const children: IssueTreeNode[] = [];
    for (const child of rawChildren) {
      if (!visited.has(child.id)) {
        children.push(buildNode(child, visited));
      }
    }
    return { issue, children };
  };

  const minVisibleIndex = (node: IssueTreeNode): number => {
    let best = indexById.get(node.issue.id) ?? Number.MAX_SAFE_INTEGER;
    for (const child of node.children) {
      const childBest = minVisibleIndex(child);
      if (childBest < best) best = childBest;
    }
    return best;
  };

  const visited = new Set<string>();
  const roots = rootIssues.map((issue) => buildNode(issue, visited));

  // Bubble any parent tree up to the highest-priority slot of its subtree
  roots.sort((a, b) => minVisibleIndex(a) - minVisibleIndex(b));
  return roots;
};

export const sortSubIssues = (
  children: Issue[],
  viewerEmail?: string | null,
): Issue[] => {
  const rank = (i: Issue): number => {
    if (i.status !== "open") return 3;
    if (isInUserQueue(i, viewerEmail)) return 0;
    if (i.assigneeType === "human") return 1;
    return 2;
  };
  return [...children].sort((a, b) => {
    const diff = rank(a) - rank(b);
    if (diff !== 0) return diff;
    return (
      (b.closedAt ?? b.updatedAt) - (a.closedAt ?? a.updatedAt) ||
      b.number - a.number
    );
  });
};

export interface PendingIssueAcknowledge {
  projectId: string;
  issueId: string;
  acknowledgedAt: number;
}

const isAcknowledgeSuperseded = (
  notifiedAt: number | null | undefined,
  acknowledgedAt: number,
): boolean => typeof notifiedAt === "number" && notifiedAt > acknowledgedAt;

export const reconcileDetailWithPendingAcknowledges = (
  detail: ProjectDetail,
  pendingAcknowledges: Iterable<PendingIssueAcknowledge>,
  viewerEmail?: string | null,
): ProjectDetail => {
  const byIssue = new Map<string, PendingIssueAcknowledge>();
  for (const pending of pendingAcknowledges) {
    if (pending.projectId !== detail.project.id) continue;
    const prev = byIssue.get(pending.issueId);
    if (!prev || pending.acknowledgedAt >= prev.acknowledgedAt) {
      byIssue.set(pending.issueId, pending);
    }
  }
  if (byIssue.size === 0) return detail;

  let changed = false;
  const nextIssues = detail.issues.map((issue) => {
    const pending = byIssue.get(issue.id);
    if (!pending) return issue;
    if (isAcknowledgeSuperseded(issue.notifiedAt, pending.acknowledgedAt)) {
      return issue;
    }
    const stillAssigned = isAssignedToOwner(issue, viewerEmail);
    const nextIsUnread = stillAssigned ? issue.isUnread : false;
    const nextLastReadAt = Math.max(
      issue.lastReadAt ?? 0,
      pending.acknowledgedAt,
      issue.updatedAt,
    );
    if (
      !issue.isNotified &&
      issue.notifiedAt == null &&
      issue.notifiedCommentId == null &&
      issue.isUnread === nextIsUnread &&
      issue.lastReadAt === nextLastReadAt
    ) {
      return issue;
    }
    changed = true;
    return {
      ...issue,
      isNotified: false,
      notifiedAt: null,
      notifiedCommentId: null,
      isUnread: nextIsUnread,
      lastReadAt: nextLastReadAt,
    };
  });

  return changed ? { ...detail, issues: nextIssues } : detail;
};

export const reconcileAssignedIssuesWithPendingAcknowledges = (
  assignedIssues: AssignedIssueSummary[],
  pendingAcknowledges: Iterable<PendingIssueAcknowledge>,
): AssignedIssueSummary[] => {
  const byIssue = new Map<string, PendingIssueAcknowledge>();
  for (const pending of pendingAcknowledges) {
    const prev = byIssue.get(pending.issueId);
    if (!prev || pending.acknowledgedAt >= prev.acknowledgedAt) {
      byIssue.set(pending.issueId, pending);
    }
  }
  if (byIssue.size === 0) return assignedIssues;

  let changed = false;
  const next = assignedIssues.filter((item) => {
    const pending = byIssue.get(item.id);
    if (!pending || !item.isNotified) return true;
    if (isAcknowledgeSuperseded(item.notifiedAt, pending.acknowledgedAt)) {
      return true;
    }
    changed = true;
    return false;
  });
  return changed ? next : assignedIssues;
};

export const reconcileProjectsWithPendingAcknowledges = (
  projects: ProjectSummary[],
  rawAssignedIssues: AssignedIssueSummary[],
  pendingAcknowledges: Iterable<PendingIssueAcknowledge>,
): ProjectSummary[] => {
  const byIssue = new Map<string, PendingIssueAcknowledge>();
  for (const pending of pendingAcknowledges) {
    const prev = byIssue.get(pending.issueId);
    if (!prev || pending.acknowledgedAt >= prev.acknowledgedAt) {
      byIssue.set(pending.issueId, pending);
    }
  }
  if (byIssue.size === 0) return projects;

  const suppressedUnreadByProject = new Map<string, number>();
  for (const item of rawAssignedIssues) {
    if (!item.isUnread || !item.isNotified) continue;
    const pending = byIssue.get(item.id);
    if (!pending) continue;
    if (isAcknowledgeSuperseded(item.notifiedAt, pending.acknowledgedAt)) {
      continue;
    }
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

export interface PendingIssueSnooze {
  projectId: string;
  issueId: string;
  snoozedUntil: number | null;
  updatedAt: number;
}

const indexPendingSnoozes = (
  pendingSnoozes: Iterable<PendingIssueSnooze>,
  projectId?: string,
): Map<string, PendingIssueSnooze> => {
  const byIssue = new Map<string, PendingIssueSnooze>();
  for (const pending of pendingSnoozes) {
    if (projectId && pending.projectId !== projectId) continue;
    const prev = byIssue.get(pending.issueId);
    if (!prev || pending.updatedAt >= prev.updatedAt) {
      byIssue.set(pending.issueId, pending);
    }
  }
  return byIssue;
};

export const reconcileDetailWithPendingSnoozes = (
  detail: ProjectDetail,
  pendingSnoozes: Iterable<PendingIssueSnooze>,
  now = Date.now(),
): ProjectDetail => {
  const byIssue = indexPendingSnoozes(pendingSnoozes, detail.project.id);
  if (byIssue.size === 0) return detail;

  let changed = false;
  const nextIssues = detail.issues.map((issue) => {
    const pending = byIssue.get(issue.id);
    if (!pending || issue.status !== "open") return issue;

    if (pending.snoozedUntil === null) {
      if (issue.snoozedUntil == null) return issue;
      changed = true;
      return {
        ...issue,
        snoozedUntil: null,
      };
    }

    if (pending.snoozedUntil <= now) return issue;
    const nextLastReadAt = Math.max(
      issue.lastReadAt ?? 0,
      pending.updatedAt,
      issue.updatedAt,
    );
    if (
      issue.snoozedUntil === pending.snoozedUntil &&
      issue.isUnread === false &&
      issue.lastReadAt === nextLastReadAt
    ) {
      return issue;
    }
    changed = true;
    return {
      ...issue,
      snoozedUntil: pending.snoozedUntil,
      isUnread: false,
      lastReadAt: nextLastReadAt,
    };
  });

  return changed ? { ...detail, issues: nextIssues } : detail;
};

export const reconcileAssignedIssuesWithPendingSnoozes = (
  assignedIssues: AssignedIssueSummary[],
  pendingSnoozes: Iterable<PendingIssueSnooze>,
  now = Date.now(),
): AssignedIssueSummary[] => {
  const byIssue = indexPendingSnoozes(pendingSnoozes);
  if (byIssue.size === 0) return assignedIssues;

  let changed = false;
  const next = assignedIssues.filter((item) => {
    const pending = byIssue.get(item.id);
    if (!pending || pending.snoozedUntil == null || pending.snoozedUntil <= now) {
      return true;
    }
    changed = true;
    return false;
  });
  return changed ? next : assignedIssues;
};

export const reconcileProjectsWithPendingSnoozes = (
  projects: ProjectSummary[],
  assignedIssues: AssignedIssueSummary[],
  pendingSnoozes: Iterable<PendingIssueSnooze>,
  now = Date.now(),
): ProjectSummary[] => {
  const byIssue = indexPendingSnoozes(pendingSnoozes);
  if (byIssue.size === 0) return projects;

  const suppressedUnreadByProject = new Map<string, number>();
  for (const item of assignedIssues) {
    if (!item.isUnread) continue;
    const pending = byIssue.get(item.id);
    if (!pending || pending.snoozedUntil == null || pending.snoozedUntil <= now) {
      continue;
    }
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
