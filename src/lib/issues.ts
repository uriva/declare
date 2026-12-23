import type { Issue } from "../types";

export type IssueFilter = "mine" | "open" | "closed";

export const DEFAULT_ISSUE_FILTER: IssueFilter = "mine";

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

export const isNotifiedToViewer = (
  issue: Pick<Issue, "status" | "isNotified">,
): boolean => issue.status === "open" && Boolean(issue.isNotified);

export const isInUserQueue = (
  issue: Pick<Issue, "status" | "assigneeType" | "assigneeLabel" | "isNotified">,
  viewerEmail?: string | null,
): boolean => isAssignedToOwner(issue, viewerEmail) || isNotifiedToViewer(issue);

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
