import type { AssignedIssueSummary } from "../types";

/**
 * Sorts cross-project assigned issues consistently:
 * 1. Unread issues before read issues
 * 2. Most recently updated first
 * 3. Higher issue number first
 * 4. Stable lexical tiebreaker on project slug and id
 */
export const sortAssignedIssues = (
  issues: AssignedIssueSummary[],
): AssignedIssueSummary[] =>
  [...issues].sort((a, b) => {
    if (a.isUnread !== b.isUnread) {
      return a.isUnread ? -1 : 1;
    }
    if (b.updatedAt !== a.updatedAt) {
      return b.updatedAt - a.updatedAt;
    }
    if (b.number !== a.number) {
      return b.number - a.number;
    }
    const slugCmp = a.projectSlug.localeCompare(b.projectSlug);
    if (slugCmp !== 0) return slugCmp;
    return a.id.localeCompare(b.id);
  });

/**
 * Groups unread assigned issue IDs by projectId so "Mark all read" can batch
 * per-project API calls cleanly.
 */
export const groupUnreadIdsByProject = (
  issues: AssignedIssueSummary[],
): Map<string, string[]> => {
  const byProject = new Map<string, string[]>();
  for (const issue of issues) {
    if (!issue.isUnread) continue;
    const list = byProject.get(issue.projectId);
    if (list) {
      list.push(issue.id);
    } else {
      byProject.set(issue.projectId, [issue.id]);
    }
  }
  return byProject;
};
