import { describe, expect, it } from "vitest";
import type { Issue, IssueComment } from "../src/types";
import {
  computeIssueUnread,
  countNewCommentsFromDivider,
  findFirstUnreadCommentId,
} from "../src/lib/unread";

const makeComment = (
  id: string,
  author: string,
  createdAt: number,
): IssueComment => ({
  id,
  issueId: "iss_1",
  projectId: "prj_1",
  author,
  body: "Update",
  receipt: null,
  proposedDocEdit: null,
  createdAt,
});

const makeIssue = (
  overrides: Partial<
    Pick<
      Issue,
      | "status"
      | "assigneeType"
      | "assigneeLabel"
      | "createdAt"
      | "comments"
      | "isNotified"
      | "notifiedAt"
    >
  > = {},
): Pick<
  Issue,
  | "status"
  | "assigneeType"
  | "assigneeLabel"
  | "createdAt"
  | "comments"
  | "isNotified"
  | "notifiedAt"
> => ({
  status: "open",
  assigneeType: "human",
  assigneeLabel: "owner@example.com",
  createdAt: 1000,
  comments: [],
  ...overrides,
});

describe("issue unread state", () => {
  const owner = "owner@example.com";

  it("marks newly opened issues assigned to the viewer unread when never read", () => {
    expect(computeIssueUnread(makeIssue(), owner, null)).toBe(true);
  });

  it("never marks issues assigned to Claire or another collaborator unread", () => {
    expect(
      computeIssueUnread(
        makeIssue({ assigneeType: "bot", assigneeLabel: "Claire" }),
        owner,
        null,
      ),
    ).toBe(false);
    expect(
      computeIssueUnread(
        makeIssue({ assigneeType: "bot", assigneeLabel: "Claire" }),
        owner,
        0,
      ),
    ).toBe(false);
    expect(
      computeIssueUnread(
        makeIssue({
          assigneeType: "human",
          assigneeLabel: "teammate@example.com",
        }),
        owner,
        null,
      ),
    ).toBe(false);
  });

  it("never marks closed or overridden issues unread", () => {
    expect(
      computeIssueUnread(makeIssue({ status: "closed" }), owner, null),
    ).toBe(false);
    expect(
      computeIssueUnread(makeIssue({ status: "overridden" }), owner, 0),
    ).toBe(false);
  });

  it("treats pre-existing issues as read if the owner already replied last", () => {
    const issue = makeIssue({
      createdAt: 1000,
      comments: [
        makeComment("c1", "claire", 1500),
        makeComment("c2", owner, 2000),
      ],
    });
    expect(computeIssueUnread(issue, owner, null)).toBe(false);
  });

  it("marks an issue unread again when Claire comments after lastReadAt", () => {
    const issue = makeIssue({
      createdAt: 1000,
      comments: [
        makeComment("c1", "claire", 1500),
        makeComment("c2", owner, 2000),
        makeComment("c3", "claire", 2500),
      ],
    });
    expect(computeIssueUnread(issue, owner, 2200)).toBe(true);
    expect(computeIssueUnread(issue, owner, 2500)).toBe(false);
  });

  it("honors explicit mark-unread (lastReadAt === 0)", () => {
    const issue = makeIssue({
      createdAt: 1000,
      comments: [makeComment("c1", owner, 2000)],
    });
    expect(computeIssueUnread(issue, owner, 0)).toBe(true);
  });

  it("does not mark an issue unread when only the owner commented after lastReadAt", () => {
    const issue = makeIssue({
      createdAt: 1000,
      comments: [
        makeComment("c1", "claire", 1500),
        makeComment("c2", owner, 2200),
      ],
    });
    expect(computeIssueUnread(issue, owner, 1800)).toBe(false);
  });

  it("finds the first unread Claire comment for the New divider", () => {
    const comments = [
      makeComment("c1", "claire", 1500),
      makeComment("c2", owner, 2000),
      makeComment("c3", "claire", 2500),
      makeComment("c4", "claire", 3000),
    ];

    expect(findFirstUnreadCommentId(comments, owner, 2000)).toBe("c3");
    expect(findFirstUnreadCommentId(comments, owner, null)).toBe("c3");
    expect(findFirstUnreadCommentId(comments, owner, 3000)).toBeNull();
    expect(findFirstUnreadCommentId(comments, owner, 0)).toBeNull();
    expect(countNewCommentsFromDivider(comments, "c3")).toBe(2);
    expect(countNewCommentsFromDivider(comments, "c4")).toBe(1);
    expect(countNewCommentsFromDivider(comments, null)).toBe(0);
    expect(countNewCommentsFromDivider(comments, "missing")).toBe(0);
  });

  it("marks notified bot-assigned issues unread until read after notifiedAt", () => {
    const notified = makeIssue({
      assigneeType: "bot",
      assigneeLabel: "claire",
      createdAt: 1000,
      isNotified: true,
      notifiedAt: 3000,
      comments: [
        makeComment("c1", owner, 2000),
        makeComment("c2", "claire", 3000),
      ],
    });
    expect(computeIssueUnread(notified, owner, null)).toBe(true);
    expect(computeIssueUnread(notified, owner, 2500)).toBe(true);
    expect(computeIssueUnread(notified, owner, 3000)).toBe(false);
    expect(computeIssueUnread(notified, owner, 0)).toBe(true);
  });
});
