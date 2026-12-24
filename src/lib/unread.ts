import type { Issue, IssueComment } from "../types";
import { isInUserQueue } from "./issues";

export const computeIssueUnread = (
  issue: Pick<
    Issue,
    | "status"
    | "assigneeType"
    | "assigneeLabel"
    | "createdAt"
    | "comments"
    | "isNotified"
    | "notifiedAt"
    | "snoozedUntil"
  >,
  viewerEmail: string,
  lastReadAt: number | null,
  options?: { now?: number; expiredSnoozeAt?: number | null },
): boolean => {
  const now = options?.now ?? Date.now();
  if (!isInUserQueue(issue, viewerEmail, now)) return false;
  if (lastReadAt === 0) return true;

  const viewer = viewerEmail.trim().toLowerCase();
  const comments = issue.comments ?? [];

  let latestOtherActivityAt = Math.max(
    issue.createdAt,
    issue.notifiedAt ?? 0,
    options?.expiredSnoozeAt ?? 0,
  );
  let latestViewerCommentAt = 0;

  for (const c of comments) {
    const author = c.author.trim().toLowerCase();
    if (author === viewer) {
      if (c.createdAt > latestViewerCommentAt) {
        latestViewerCommentAt = c.createdAt;
      }
    } else {
      if (c.createdAt > latestOtherActivityAt) {
        latestOtherActivityAt = c.createdAt;
      }
    }
  }

  if (lastReadAt != null && lastReadAt > 0) {
    return latestOtherActivityAt > lastReadAt;
  }

  return latestOtherActivityAt > latestViewerCommentAt;
};

export const findFirstUnreadCommentId = (
  comments: IssueComment[],
  viewerEmail: string,
  previousLastReadAt: number | null,
): string | null => {
  const viewer = viewerEmail.trim().toLowerCase();
  let cutoff = previousLastReadAt && previousLastReadAt > 0 ? previousLastReadAt : 0;

  if (cutoff === 0 && previousLastReadAt === null) {
    for (const c of comments) {
      if (c.author.trim().toLowerCase() === viewer && c.createdAt > cutoff) {
        cutoff = c.createdAt;
      }
    }
  }

  if (cutoff <= 0) return null;

  const first = comments.find(
    (c) => c.author.trim().toLowerCase() !== viewer && c.createdAt > cutoff,
  );
  return first?.id ?? null;
};

export const countNewCommentsFromDivider = (
  comments: Array<Pick<IssueComment, "id">>,
  dividerCommentId: string | null,
): number => {
  if (!dividerCommentId) return 0;
  const idx = comments.findIndex((c) => c.id === dividerCommentId);
  return idx >= 0 ? comments.length - idx : 0;
};
