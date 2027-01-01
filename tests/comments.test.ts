import { describe, expect, it } from "vitest";
import {
  OPTIMISTIC_COMMENT_ID_PREFIX,
  applyOptimisticReplyToDetail,
  applyServerReplyToDetail,
  buildIssueThreadEntries,
  computeExpandedHistoryScrollTop,
  computeMobileChromeHidden,
  findLatestProposedEditTarget,
  isIssueTitleScrolledPast,
  isOptimisticCommentId,
  matchesScrollToBottomTarget,
  partitionComments,
  reconcileAssignedIssuesWithPendingReplies,
  reconcileDetailWithPendingReplies,
  reconcileProjectsWithPendingReplies,
  resolveVisibleNewDivider,
  rollbackOptimisticReplyInDetail,
  shouldScrollIssueToBottom,
  type PendingIssueReply,
} from "../src/lib/comments";
import type {
  AssignedIssueSummary,
  Issue,
  IssueComment,
  ProjectDetail,
  ProjectSummary,
} from "../src/types";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
const SKILL_MD = readFileSync(
  resolve(process.cwd(), "skills/declare/SKILL.md"),
  "utf8",
);

const makeComments = (count: number, lastAuthor = "claire") =>
  Array.from({ length: count }, (_, idx) => ({
    id: `cmt_${idx + 1}`,
    author: idx === count - 1 ? lastAuthor : "claire",
    proposedDocEdit: null as string | null,
  }));

describe("buildIssueThreadEntries", () => {
  const makeComment = (id: string, author: string, createdAt: number) => ({
    id,
    issueId: "iss_1",
    projectId: "prj_1",
    author,
    body: `Comment ${id}`,
    receipt: null,
    proposedDocEdit: null,
    actions: null,
    createdAt,
  });

  it("places the opening issue body as the first comment entry in a unified thread with its real author", () => {
    const entries = buildIssueThreadEntries({
      id: "iss_1",
      author: "uri-antigravity",
      body: "Opening summary",
      proposedDocEdit: "# Proposed",
      actions: [{ label: "Approve", reply: "Approve", style: "primary" }],
      createdAt: 1000,
      comments: [
        makeComment("cmt_1", "owner@example.com", 2000),
        makeComment("cmt_2", "uri-antigravity", 3000),
      ],
    });

    expect(entries).toHaveLength(3);
    expect(entries[0]).toEqual({
      id: "iss_1",
      isOpening: true,
      author: "uri-antigravity",
      body: "Opening summary",
      proposedDocEdit: "# Proposed",
      actions: [{ label: "Approve", reply: "Approve", style: "primary" }],
      createdAt: 1000,
    });
    expect(entries[1]).toMatchObject({
      id: "cmt_1",
      isOpening: false,
      author: "owner@example.com",
    });
    expect(entries[2]).toMatchObject({
      id: "cmt_2",
      isOpening: false,
      author: "uri-antigravity",
    });

    const fallbackEntries = buildIssueThreadEntries({
      id: "iss_legacy",
      body: "Legacy issue without author column",
      proposedDocEdit: null,
      actions: null,
      createdAt: 1000,
      comments: [],
    });
    expect(fallbackEntries[0]?.author).toBe("agent");
  });

  it("omits the opening entry only when body, proposedDocEdit, and actions are all empty", () => {
    const entries = buildIssueThreadEntries({
      id: "iss_empty",
      body: "   ",
      proposedDocEdit: null,
      actions: null,
      createdAt: 1000,
      comments: [makeComment("cmt_1", "claire", 2000)],
    });
    expect(entries.map((e) => e.id)).toEqual(["cmt_1"]);
  });

  it("collapses the opening post along with earlier comments on 4+ entry threads and auto-expands when deep-linked", () => {
    const entries = buildIssueThreadEntries({
      id: "iss_1",
      body: "Opening summary",
      proposedDocEdit: null,
      actions: null,
      createdAt: 1000,
      comments: [
        makeComment("cmt_1", "owner@example.com", 2000),
        makeComment("cmt_2", "claire", 3000),
        makeComment("cmt_3", "claire", 4000),
      ],
    });

    const collapsed = partitionComments(entries);
    expect(collapsed.head).toEqual([]);
    expect(collapsed.hidden.map((e) => e.id)).toEqual([
      "iss_1",
      "cmt_1",
      "cmt_2",
    ]);
    expect(collapsed.tail.map((e) => e.id)).toEqual(["cmt_3"]);

    const deepLinked = partitionComments(entries, { highlightedId: "iss_1" });
    expect(deepLinked.hidden).toEqual([]);
    expect(deepLinked.head.map((e) => e.id)).toEqual([
      "iss_1",
      "cmt_1",
      "cmt_2",
      "cmt_3",
    ]);
  });
});

describe("partitionComments", () => {
  it("keeps short threads uncollapsed (up to 3 comments)", () => {
    for (const n of [0, 1, 2, 3]) {
      const res = partitionComments(makeComments(n));
      expect(res.head).toHaveLength(n);
      expect(res.hidden).toHaveLength(0);
      expect(res.tail).toHaveLength(0);
    }
  });

  it("collapses earlier comments to focus on Claire's latest message on 4+ comment threads", () => {
    const res4 = partitionComments(makeComments(4, "claire"));
    expect(res4.head).toEqual([]);
    expect(res4.hidden.map((c) => c.id)).toEqual(["cmt_1", "cmt_2", "cmt_3"]);
    expect(res4.tail.map((c) => c.id)).toEqual(["cmt_4"]);

    const res6 = partitionComments(makeComments(6, "claire"));
    expect(res6.head).toEqual([]);
    expect(res6.hidden.map((c) => c.id)).toEqual([
      "cmt_1",
      "cmt_2",
      "cmt_3",
      "cmt_4",
      "cmt_5",
    ]);
    expect(res6.tail.map((c) => c.id)).toEqual(["cmt_6"]);
  });

  it("keeps the preceding comment alongside a human's latest reply on 4+ comment threads", () => {
    const res4 = partitionComments(makeComments(4, "owner@example.com"));
    expect(res4.head).toEqual([]);
    expect(res4.hidden.map((c) => c.id)).toEqual(["cmt_1", "cmt_2"]);
    expect(res4.tail.map((c) => c.id)).toEqual(["cmt_3", "cmt_4"]);

    const res7 = partitionComments(makeComments(7, "owner@example.com"));
    expect(res7.head).toEqual([]);
    expect(res7.hidden).toHaveLength(5);
    expect(res7.tail.map((c) => c.id)).toEqual(["cmt_6", "cmt_7"]);
  });

  it("shows all comments when expanded is true", () => {
    const res = partitionComments(makeComments(11), { expanded: true });
    expect(res.head).toHaveLength(11);
    expect(res.hidden).toHaveLength(0);
    expect(res.tail).toHaveLength(0);
  });

  it("auto-expands when a highlighted deep-linked comment is in the hidden section", () => {
    const res = partitionComments(makeComments(11), {
      highlightedId: "cmt_5",
    });
    expect(res.head).toHaveLength(11);
    expect(res.hidden).toHaveLength(0);
  });

  it("stays collapsed when the highlighted comment is already visible in tail", () => {
    const res = partitionComments(makeComments(11), {
      highlightedId: "cmt_11",
    });
    expect(res.hidden).toHaveLength(10);
    expect(res.tail.map((c) => c.id)).toEqual(["cmt_11"]);
  });

  it("respects maxHidden so previously visible comments do not collapse after posting new replies", () => {
    // 3 -> 4 comments: previously uncollapsed (maxHidden = 0) stays uncollapsed
    const res4 = partitionComments(makeComments(4, "owner@example.com"), {
      maxHidden: 0,
    });
    expect(res4.head.map((c) => c.id)).toEqual([
      "cmt_1",
      "cmt_2",
      "cmt_3",
      "cmt_4",
    ]);
    expect(res4.hidden).toEqual([]);
    expect(res4.tail).toEqual([]);

    // 5 -> 7 comments: previously 4 hidden (tail was [cmt_5]); posting cmt_6 and cmt_7 keeps cmt_5 visible
    const res7 = partitionComments(makeComments(7, "owner@example.com"), {
      maxHidden: 4,
    });
    expect(res7.head).toEqual([]);
    expect(res7.hidden.map((c) => c.id)).toEqual([
      "cmt_1",
      "cmt_2",
      "cmt_3",
      "cmt_4",
    ]);
    expect(res7.tail.map((c) => c.id)).toEqual(["cmt_5", "cmt_6", "cmt_7"]);

    // Subsequent agent reply also does not collapse earlier visible messages
    const res8Agent = partitionComments(makeComments(8, "claire"), {
      maxHidden: 4,
    });
    expect(res8Agent.hidden).toHaveLength(4);
    expect(res8Agent.tail.map((c) => c.id)).toEqual([
      "cmt_5",
      "cmt_6",
      "cmt_7",
      "cmt_8",
    ]);
  });
});

describe("computeExpandedHistoryScrollTop", () => {
  it("anchors scroll to the previously visible comment when expanding from scrollTop 0", () => {
    expect(
      computeExpandedHistoryScrollTop({
        currentScrollTop: 0,
        anchorTopBefore: 240,
        anchorTopAfter: 1440,
        scrollHeightBefore: 800,
        scrollHeightAfter: 2000,
      }),
    ).toBe(1200);
  });

  it("avoids double-scrolling if browser scroll anchoring already compensated", () => {
    expect(
      computeExpandedHistoryScrollTop({
        currentScrollTop: 1350,
        anchorTopBefore: 90,
        anchorTopAfter: 90,
        scrollHeightBefore: 800,
        scrollHeightAfter: 2000,
      }),
    ).toBe(1350);
  });

  it("falls back to scrollHeight delta when anchor measurements are unavailable and clamps at 0", () => {
    expect(
      computeExpandedHistoryScrollTop({
        currentScrollTop: 100,
        anchorTopBefore: null,
        anchorTopAfter: null,
        scrollHeightBefore: 800,
        scrollHeightAfter: 1700,
      }),
    ).toBe(1000);

    expect(
      computeExpandedHistoryScrollTop({
        currentScrollTop: 20,
        anchorTopBefore: 200,
        anchorTopAfter: 100,
        scrollHeightBefore: 800,
        scrollHeightAfter: 700,
      }),
    ).toBe(0);
  });
});

describe("resolveVisibleNewDivider", () => {
  it("places the New divider on the visible tail and counts hidden unread comments when earlier unread comments are collapsed", () => {
    const comments = makeComments(6, "claire");
    const partition = partitionComments(comments);
    expect(resolveVisibleNewDivider(comments, partition, "cmt_3")).toEqual({
      visibleDividerId: "cmt_6",
      hiddenNewCount: 3,
    });
  });

  it("keeps the exact New divider with zero hidden unread count when it is already visible or expanded", () => {
    const comments = makeComments(6, "claire");
    const collapsed = partitionComments(comments);
    expect(resolveVisibleNewDivider(comments, collapsed, "cmt_6")).toEqual({
      visibleDividerId: "cmt_6",
      hiddenNewCount: 0,
    });

    const expanded = partitionComments(comments, { expanded: true });
    expect(resolveVisibleNewDivider(comments, expanded, "cmt_3")).toEqual({
      visibleDividerId: "cmt_3",
      hiddenNewCount: 0,
    });
  });

  it("returns null when there is no unread divider or it does not match any comment", () => {
    const comments = makeComments(6, "claire");
    const partition = partitionComments(comments);
    expect(resolveVisibleNewDivider(comments, partition, null)).toEqual({
      visibleDividerId: null,
      hiddenNewCount: 0,
    });
    expect(resolveVisibleNewDivider(comments, partition, "missing")).toEqual({
      visibleDividerId: null,
      hiddenNewCount: 0,
    });
  });
});

describe("declare skill plain-English & self-contained handoff guidance", () => {
  it("instructs agents to make human handoffs self-contained, speak plainly, and never euphemize services", () => {
    expect(SKILL_MD).toContain("Self-contained human handoffs");
    expect(SKILL_MD).toContain("only read your latest comment");
    expect(SKILL_MD).toContain("Never euphemize real service names");
    expect(SKILL_MD).toContain("I looked at the data in PostHog");
  });
});

describe("shouldScrollIssueToBottom", () => {
  const target = {
    projectSlug: "alice-and-bot",
    issueNumber: 4,
    nonce: 2,
  };

  it("scrolls to bottom when the target matches and has not been consumed yet", () => {
    expect(matchesScrollToBottomTarget(target, "alice-and-bot", 4)).toBe(true);
    expect(
      shouldScrollIssueToBottom({
        target,
        projectSlug: "alice-and-bot",
        issueNumber: 4,
        consumedNonce: 1,
        highlightedCommentId: null,
      }),
    ).toBe(true);
  });

  it("does not re-scroll after the same nonce is already consumed", () => {
    expect(
      shouldScrollIssueToBottom({
        target,
        projectSlug: "alice-and-bot",
        issueNumber: 4,
        consumedNonce: 2,
        highlightedCommentId: null,
      }),
    ).toBe(false);
  });

  it("does not scroll when project, issue number, or deep-linked comment highlight disagrees", () => {
    expect(
      shouldScrollIssueToBottom({
        target,
        projectSlug: "other-project",
        issueNumber: 4,
        consumedNonce: null,
        highlightedCommentId: null,
      }),
    ).toBe(false);
    expect(
      shouldScrollIssueToBottom({
        target,
        projectSlug: "alice-and-bot",
        issueNumber: 5,
        consumedNonce: null,
        highlightedCommentId: null,
      }),
    ).toBe(false);
    expect(
      shouldScrollIssueToBottom({
        target,
        projectSlug: "alice-and-bot",
        issueNumber: 4,
        consumedNonce: null,
        highlightedCommentId: "cmt_3",
      }),
    ).toBe(false);
  });
});

describe("findLatestProposedEditTarget", () => {
  it("prefers the latest comment that proposed a document edit", () => {
    expect(
      findLatestProposedEditTarget({
        proposedDocEdit: "# opening",
        comments: [
          { id: "cmt_1", proposedDocEdit: "# first" },
          { id: "cmt_2", proposedDocEdit: null },
          { id: "cmt_3", proposedDocEdit: "# latest" },
        ],
      }),
    ).toBe("cmt_3");
  });

  it("falls back to the opening issue when no comment has a proposal", () => {
    expect(
      findLatestProposedEditTarget({
        proposedDocEdit: "# opening",
        comments: [{ id: "cmt_1", proposedDocEdit: null }],
      }),
    ).toBe("issue");
  });

  it("returns null when neither opening post nor comments have a proposal", () => {
    expect(
      findLatestProposedEditTarget({
        proposedDocEdit: null,
        comments: [{ id: "cmt_1", proposedDocEdit: null }],
      }),
    ).toBeNull();
  });
});

describe("isIssueTitleScrolledPast", () => {
  it("stays false at the top of the issue or while the heading is still visible", () => {
    expect(
      isIssueTitleScrolledPast({
        scrollTop: 0,
        scrollRectTop: 150,
        scrollRectHeight: 700,
        titleRectBottom: 240,
        titleRectHeight: 32,
      }),
    ).toBe(false);

    expect(
      isIssueTitleScrolledPast({
        scrollTop: 40,
        scrollRectTop: 150,
        scrollRectHeight: 700,
        titleRectBottom: 170,
        titleRectHeight: 32,
      }),
    ).toBe(false);
  });

  it("becomes true once the heading scrolls past the top edge of the scroll container", () => {
    expect(
      isIssueTitleScrolledPast({
        scrollTop: 95,
        scrollRectTop: 150,
        scrollRectHeight: 700,
        titleRectBottom: 154,
        titleRectHeight: 32,
      }),
    ).toBe(true);

    expect(
      isIssueTitleScrolledPast({
        scrollTop: 640,
        scrollRectTop: 150,
        scrollRectHeight: 700,
        titleRectBottom: -390,
        titleRectHeight: 32,
      }),
    ).toBe(true);
  });

  it("guards against zero-sized or unmounted layouts", () => {
    expect(
      isIssueTitleScrolledPast({
        scrollTop: 100,
        scrollRectTop: 0,
        scrollRectHeight: 0,
        titleRectBottom: 0,
        titleRectHeight: 32,
      }),
    ).toBe(false);

    expect(
      isIssueTitleScrolledPast({
        scrollTop: 100,
        scrollRectTop: 150,
        scrollRectHeight: 700,
        titleRectBottom: 0,
        titleRectHeight: 0,
      }),
    ).toBe(false);
  });
});

describe("computeMobileChromeHidden", () => {
  it("hides headers after deliberate downward scroll on tall content and reveals on upward scroll", () => {
    const step1 = computeMobileChromeHidden({
      scrollTop: 30,
      scrollHeight: 1600,
      clientHeight: 600,
      prevScrollTop: 0,
      accumulatedDelta: 0,
      currentlyHidden: false,
    });
    expect(step1.hidden).toBe(false);

    const step2 = computeMobileChromeHidden({
      scrollTop: 70,
      scrollHeight: 1600,
      clientHeight: 600,
      prevScrollTop: step1.nextScrollTop,
      accumulatedDelta: step1.nextAccumulatedDelta,
      currentlyHidden: step1.hidden,
    });
    expect(step2.hidden).toBe(true);

    const tinyUp = computeMobileChromeHidden({
      scrollTop: 60,
      scrollHeight: 1600,
      clientHeight: 600,
      prevScrollTop: step2.nextScrollTop,
      accumulatedDelta: step2.nextAccumulatedDelta,
      currentlyHidden: step2.hidden,
    });
    expect(tinyUp.hidden).toBe(true);

    const deliberateUp = computeMobileChromeHidden({
      scrollTop: 40,
      scrollHeight: 1600,
      clientHeight: 600,
      prevScrollTop: tinyUp.nextScrollTop,
      accumulatedDelta: tinyUp.nextAccumulatedDelta,
      currentlyHidden: tinyUp.hidden,
    });
    expect(deliberateUp.hidden).toBe(false);
  });

  it("never collapses headers when content barely overflows the viewport", () => {
    const res = computeMobileChromeHidden({
      scrollTop: 100,
      scrollHeight: 720,
      clientHeight: 600,
      prevScrollTop: 0,
      accumulatedDelta: 0,
      currentlyHidden: false,
    });
    expect(res.hidden).toBe(false);
  });

  it("ignores iOS bottom rubber-band bounce and always reveals near the top", () => {
    const bounceAtBottom = computeMobileChromeHidden({
      scrollTop: 1040,
      scrollHeight: 1600,
      clientHeight: 600,
      prevScrollTop: 1000,
      accumulatedDelta: 0,
      currentlyHidden: true,
    });
    expect(bounceAtBottom.hidden).toBe(true);
    expect(bounceAtBottom.nextScrollTop).toBe(1000);

    const nearTop = computeMobileChromeHidden({
      scrollTop: 10,
      scrollHeight: 1600,
      clientHeight: 600,
      prevScrollTop: 20,
      accumulatedDelta: 0,
      currentlyHidden: true,
    });
    expect(nearTop.hidden).toBe(false);
  });
});

describe("optimistic issue replies", () => {
  const makeServerComment = (
    id: string,
    author: string,
    body: string,
    createdAt: number,
  ): IssueComment => ({
    id,
    issueId: "iss_1",
    projectId: "prj_1",
    author,
    body,
    receipt: null,
    proposedDocEdit: null,
    actions: null,
    createdAt,
  });

  const makeIssue = (overrides: Partial<Issue> = {}): Issue => ({
    id: "iss_1",
    projectId: "prj_1",
    number: 1,
    title: "Test issue",
    body: "Please confirm",
    kind: "goal_blocker",
    tagLabel: null,
    tagColor: null,
    status: "open",
    assigneeType: "human",
    assigneeLabel: "owner@example.com",
    workerBotId: null,
    workerConversationsLink: null,
    parentIssueId: null,
    docExcerpt: null,
    proposedDocEdit: null,
    actions: [{ label: "Approve", reply: "Approve", style: "primary" }],
    closureReceipt: null,
    lastCheckedAt: null,
    nextWakeAt: null,
    createdAt: 1000,
    updatedAt: 1000,
    closedAt: null,
    isUnread: true,
    lastReadAt: null,
    comments: [],
    ...overrides,
  });

  const makeDetail = (issue: Issue, projectId = "prj_1"): ProjectDetail => ({
    project: {
      id: projectId,
      name: "Project",
      slug: "project",
      ownerEmail: "owner@example.com",
      status: "active",
      repoSlug: null,
      githubWebhookSecret: "",
      claireBotId: "bot_1",
      claireChatLink: null,
      claireConversationsLink: null,
      claireViewChatGroupId: null,
      maxOpenIssues: 8,
      maxHumanIssues: 5,
      createdAt: 1000,
      updatedAt: 1000,
    },
    viewerRole: "admin",
    members: [],
    versions: [],
    issues: [issue],
    secrets: [],
    runs: [],
    events: [],
    movieHighlights: [],
  });

  const makePending = (
    overrides: Partial<PendingIssueReply> = {},
  ): PendingIssueReply => {
    const comment: IssueComment = overrides.comment ?? {
      id: `${OPTIMISTIC_COMMENT_ID_PREFIX}1_2000`,
      issueId: "iss_1",
      projectId: "prj_1",
      author: "owner@example.com",
      body: "Ship it",
      receipt: null,
      proposedDocEdit: null,
      actions: null,
      createdAt: 2000,
    };
    return {
      projectId: "prj_1",
      issueId: "iss_1",
      comment,
      reassignToClaire: true,
      baseCommentCount: 0,
      rollback: {
        assigneeType: "human",
        assigneeLabel: "owner@example.com",
        nextWakeAt: null,
        updatedAt: 1000,
        isUnread: true,
        lastReadAt: null,
      },
      ...overrides,
    };
  };

  it("identifies optimistic comment IDs", () => {
    expect(isOptimisticCommentId(`${OPTIMISTIC_COMMENT_ID_PREFIX}1_2000`)).toBe(
      true,
    );
    expect(isOptimisticCommentId("cmt_abc")).toBe(false);
    expect(isOptimisticCommentId("iss_1")).toBe(false);
  });

  it("applyOptimisticReplyToDetail appends comment, updates assignee when reassigning, marks read, and is idempotent", () => {
    const initial = makeDetail(makeIssue());
    const pending = makePending({ reassignToClaire: true });

    const next = applyOptimisticReplyToDetail(initial, pending);
    expect(next.issues[0].comments).toHaveLength(1);
    expect(next.issues[0].comments?.[0]).toEqual(pending.comment);
    expect(next.issues[0].assigneeType).toBe("bot");
    expect(next.issues[0].assigneeLabel).toBe("agent");
    expect(next.issues[0].nextWakeAt).toBeNull();
    expect(next.issues[0].updatedAt).toBe(2000);
    expect(next.issues[0].isUnread).toBe(false);
    expect(next.issues[0].lastReadAt).toBe(2000);

    // Idempotent if applied again
    expect(applyOptimisticReplyToDetail(next, pending)).toBe(next);

    // Preserves existing human assignee when reassignToClaire is false
    const keepAssignee = applyOptimisticReplyToDetail(
      initial,
      makePending({ reassignToClaire: false }),
    );
    expect(keepAssignee.issues[0].assigneeType).toBe("human");
    expect(keepAssignee.issues[0].assigneeLabel).toBe("owner@example.com");
    expect(keepAssignee.issues[0].comments).toHaveLength(1);
  });

  it("reconcileDetailWithPendingReplies preserves optimistic reply on stale poll and deduplicates on fresh poll", () => {
    const pending = makePending({
      baseCommentCount: 1,
      comment: makeServerComment(
        `${OPTIMISTIC_COMMENT_ID_PREFIX}1_3000`,
        "owner@example.com",
        "Go ahead",
        3000,
      ),
    });

    const stalePoll = makeDetail(
      makeIssue({
        comments: [makeServerComment("cmt_1", "claire", "Ready?", 1500)],
        updatedAt: 1500,
      }),
    );
    const withOptimistic = reconcileDetailWithPendingReplies(stalePoll, [
      pending,
    ]);
    expect(withOptimistic.issues[0].comments?.map((c) => c.id)).toEqual([
      "cmt_1",
      pending.comment.id,
    ]);

    const freshPoll = makeDetail(
      makeIssue({
        assigneeType: "bot",
        assigneeLabel: "claire",
        isUnread: false,
        comments: [
          makeServerComment("cmt_1", "claire", "Ready?", 1500),
          makeServerComment("cmt_2", "owner@example.com", "Go ahead", 3010),
        ],
        updatedAt: 3010,
      }),
    );
    const deduped = reconcileDetailWithPendingReplies(freshPoll, [pending]);
    expect(deduped).toBe(freshPoll);
    expect(deduped.issues[0].comments?.map((c) => c.id)).toEqual([
      "cmt_1",
      "cmt_2",
    ]);
  });

  it("reconcileDetailWithPendingReplies handles sending the same reply text twice via baseCommentCount", () => {
    const firstCommitted = makeServerComment(
      "cmt_1",
      "owner@example.com",
      "Approved",
      2000,
    );
    const secondPending = makePending({
      baseCommentCount: 1,
      comment: makeServerComment(
        `${OPTIMISTIC_COMMENT_ID_PREFIX}2_4000`,
        "owner@example.com",
        "Approved",
        4000,
      ),
    });

    // Stale poll only has the first "Approved"; second pending must still be overlaid
    const stalePoll = makeDetail(
      makeIssue({ comments: [firstCommitted], updatedAt: 2000 }),
    );
    const reconciledStale = reconcileDetailWithPendingReplies(stalePoll, [
      secondPending,
    ]);
    expect(reconciledStale.issues[0].comments?.map((c) => c.id)).toEqual([
      "cmt_1",
      secondPending.comment.id,
    ]);

    // Fresh poll has both server comments; neither duplicates
    const freshPoll = makeDetail(
      makeIssue({
        comments: [
          firstCommitted,
          makeServerComment("cmt_2", "owner@example.com", "Approved", 4005),
        ],
        updatedAt: 4005,
      }),
    );
    const reconciledFresh = reconcileDetailWithPendingReplies(freshPoll, [
      secondPending,
    ]);
    expect(reconciledFresh.issues[0].comments?.map((c) => c.id)).toEqual([
      "cmt_1",
      "cmt_2",
    ]);
  });

  it("reconcileDetailWithPendingReplies preserves pending human reply when an agent comment arrives first", () => {
    const pending = makePending({
      baseCommentCount: 0,
      comment: makeServerComment(
        `${OPTIMISTIC_COMMENT_ID_PREFIX}1_3000`,
        "owner@example.com",
        "Hold on",
        3000,
      ),
    });
    const agentInterrupt = makeDetail(
      makeIssue({
        comments: [
          makeServerComment("cmt_agent", "claire", "Checking status", 2900),
        ],
        updatedAt: 2900,
      }),
    );

    const reconciled = reconcileDetailWithPendingReplies(agentInterrupt, [
      pending,
    ]);
    expect(reconciled.issues[0].comments?.map((c) => c.id)).toEqual([
      "cmt_agent",
      pending.comment.id,
    ]);
  });

  it("applyServerReplyToDetail replaces optimistic comment with server issue and keeps it marked read", () => {
    const pending = makePending();
    const optimistic = applyOptimisticReplyToDetail(
      makeDetail(makeIssue()),
      pending,
    );
    const serverIssue = makeIssue({
      assigneeType: "bot",
      assigneeLabel: "claire",
      updatedAt: 2050,
      isUnread: undefined,
      lastReadAt: undefined,
      comments: [
        makeServerComment("cmt_real", "owner@example.com", "Ship it", 2050),
      ],
    });

    const applied = applyServerReplyToDetail(optimistic, {
      projectId: "prj_1",
      issueId: "iss_1",
      serverIssue,
      commentCreatedAt: 2050,
      remainingPending: [],
    });

    expect(applied.issues[0].comments?.map((c) => c.id)).toEqual(["cmt_real"]);
    expect(applied.issues[0].isUnread).toBe(false);
    expect(applied.issues[0].lastReadAt).toBe(2050);
  });

  it("rollbackOptimisticReplyInDetail restores metadata when unchanged and keeps newer server metadata when updated concurrently", () => {
    const pending = makePending();
    const optimistic = applyOptimisticReplyToDetail(
      makeDetail(makeIssue()),
      pending,
    );

    const rolledBack = rollbackOptimisticReplyInDetail(optimistic, pending);
    expect(rolledBack.issues[0].comments).toEqual([]);
    expect(rolledBack.issues[0].assigneeType).toBe("human");
    expect(rolledBack.issues[0].assigneeLabel).toBe("owner@example.com");
    expect(rolledBack.issues[0].updatedAt).toBe(1000);
    expect(rolledBack.issues[0].isUnread).toBe(true);
    expect(rolledBack.issues[0].lastReadAt).toBeNull();

    // Concurrent server update pushed updatedAt forward and added another comment
    const concurrentlyUpdated = makeDetail(
      makeIssue({
        assigneeType: "bot",
        assigneeLabel: "claire",
        updatedAt: 5000,
        isUnread: false,
        lastReadAt: 5000,
        comments: [
          makeServerComment("cmt_concurrent", "claire", "Note", 5000),
          pending.comment,
        ],
      }),
    );
    const partialRollback = rollbackOptimisticReplyInDetail(
      concurrentlyUpdated,
      pending,
    );
    expect(partialRollback.issues[0].comments?.map((c) => c.id)).toEqual([
      "cmt_concurrent",
    ]);
    expect(partialRollback.issues[0].updatedAt).toBe(5000);
    expect(partialRollback.issues[0].assigneeType).toBe("bot");
  });

  it("reconcileAssignedIssuesWithPendingReplies drops reassigned or notified-bot issues and marks kept issues read", () => {
    const assignedA: AssignedIssueSummary = {
      id: "iss_1",
      projectId: "prj_1",
      projectSlug: "project",
      projectName: "Project",
      number: 1,
      title: "Human assigned issue",
      kind: "goal_blocker",
      createdAt: 1000,
      updatedAt: 1500,
      isUnread: true,
    };
    const notifiedBot: AssignedIssueSummary = {
      id: "iss_2",
      projectId: "prj_1",
      projectSlug: "project",
      projectName: "Project",
      number: 2,
      title: "Notified bot issue",
      kind: "goal_blocker",
      createdAt: 1000,
      updatedAt: 1600,
      isUnread: true,
      isNotified: true,
      notifiedAt: 1600,
      notifiedCommentId: "cmt_bot",
    };
    const keptHuman: AssignedIssueSummary = {
      id: "iss_3",
      projectId: "prj_2",
      projectSlug: "other",
      projectName: "Other",
      number: 3,
      title: "Keep assigned to human",
      kind: "goal_blocker",
      createdAt: 1000,
      updatedAt: 1700,
      isUnread: true,
      isNotified: true,
      notifiedAt: 1700,
      notifiedCommentId: "cmt_keep",
    };
    const untouched: AssignedIssueSummary = {
      id: "iss_4",
      projectId: "prj_2",
      projectSlug: "other",
      projectName: "Other",
      number: 4,
      title: "Untouched issue",
      kind: "goal_blocker",
      createdAt: 1000,
      updatedAt: 1800,
      isUnread: true,
    };

    const rawAssigned = [assignedA, notifiedBot, keptHuman, untouched];
    const pendingReplies: PendingIssueReply[] = [
      makePending({
        projectId: "prj_1",
        issueId: "iss_1",
        reassignToClaire: true,
        leavesUserQueue: true,
      }),
      makePending({
        projectId: "prj_1",
        issueId: "iss_2",
        reassignToClaire: false,
        leavesUserQueue: true,
        comment: makeServerComment(
          `${OPTIMISTIC_COMMENT_ID_PREFIX}2_2100`,
          "owner@example.com",
          "Got it",
          2100,
        ),
      }),
      makePending({
        projectId: "prj_2",
        issueId: "iss_3",
        reassignToClaire: false,
        leavesUserQueue: false,
        comment: makeServerComment(
          `${OPTIMISTIC_COMMENT_ID_PREFIX}3_2200`,
          "owner@example.com",
          "Still checking",
          2200,
        ),
      }),
    ];

    const reconciled = reconcileAssignedIssuesWithPendingReplies(
      rawAssigned,
      pendingReplies,
    );
    expect(reconciled.map((i) => i.id)).toEqual(["iss_3", "iss_4"]);
    expect(reconciled[0]).toMatchObject({
      id: "iss_3",
      updatedAt: 2200,
      isUnread: false,
      isNotified: false,
      notifiedAt: null,
      notifiedCommentId: null,
      snoozedUntil: null,
    });
    expect(reconciled[1]).toBe(untouched);

    const projects: ProjectSummary[] = [
      {
        ...makeDetail(makeIssue(), "prj_1").project,
        latestVersion: 1,
        openIssuesCount: 2,
        humanIssuesCount: 1,
        unreadIssuesCount: 2,
        viewerRole: "admin",
      },
      {
        ...makeDetail(makeIssue(), "prj_2").project,
        latestVersion: 1,
        openIssuesCount: 2,
        humanIssuesCount: 2,
        unreadIssuesCount: 2,
        viewerRole: "admin",
      },
    ];
    const reconciledProjects = reconcileProjectsWithPendingReplies(
      projects,
      rawAssigned,
      pendingReplies,
    );
    expect(reconciledProjects.map((p) => p.unreadIssuesCount)).toEqual([0, 1]);
  });
});
