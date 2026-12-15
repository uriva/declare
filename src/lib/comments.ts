import type { Issue, IssueAction } from "../types";
import { isAgentAuthor } from "./format";

export interface IssueThreadEntry {
  id: string;
  isOpening: boolean;
  author: string;
  body: string;
  proposedDocEdit: string | null;
  actions?: IssueAction[] | null;
  createdAt: number;
}

export const buildIssueThreadEntries = (
  issue: Pick<
    Issue,
    "id" | "body" | "proposedDocEdit" | "actions" | "createdAt" | "comments"
  >,
): IssueThreadEntry[] => {
  const entries: IssueThreadEntry[] = [];
  const hasOpeningContent =
    issue.body.trim().length > 0 ||
    Boolean(issue.proposedDocEdit?.trim()) ||
    Boolean(issue.actions && issue.actions.length > 0);

  if (hasOpeningContent) {
    entries.push({
      id: issue.id,
      isOpening: true,
      author: "claire",
      body: issue.body,
      proposedDocEdit: issue.proposedDocEdit,
      actions: issue.actions ?? null,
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
  } = options;

  if (expanded || comments.length < keepHead + keepTail + minHidden) {
    return { head: comments, hidden: [], tail: [] };
  }

  const head = comments.slice(0, keepHead);
  const hidden = comments.slice(keepHead, comments.length - keepTail);
  const tail = comments.slice(comments.length - keepTail);

  if (highlightedId && hidden.some((c) => c.id === highlightedId)) {
    return { head: comments, hidden: [], tail: [] };
  }

  return { head, hidden, tail };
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
