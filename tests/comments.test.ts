import { describe, expect, it } from "vitest";
import {
  buildIssueThreadEntries,
  computeMobileChromeHidden,
  findLatestProposedEditTarget,
  isIssueTitleScrolledPast,
  matchesScrollToBottomTarget,
  partitionComments,
  resolveVisibleNewDivider,
  shouldScrollIssueToBottom,
} from "../src/lib/comments";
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

  it("places the opening issue body as the first comment entry in a unified thread", () => {
    const entries = buildIssueThreadEntries({
      id: "iss_1",
      body: "Opening summary",
      proposedDocEdit: "# Proposed",
      actions: [{ label: "Approve", reply: "Approve", style: "primary" }],
      createdAt: 1000,
      comments: [
        makeComment("cmt_1", "owner@example.com", 2000),
        makeComment("cmt_2", "claire", 3000),
      ],
    });

    expect(entries).toHaveLength(3);
    expect(entries[0]).toEqual({
      id: "iss_1",
      isOpening: true,
      author: "claire",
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
      author: "claire",
    });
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
