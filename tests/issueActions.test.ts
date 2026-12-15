import { describe, expect, it } from "vitest";
import {
  findActiveIssueActions,
  parseStoredIssueActions,
  sanitizeIssueActions,
} from "../src/lib/issueActions";
import type { Issue } from "../src/types";

const baseIssue = (overrides: Partial<Issue> = {}): Issue => ({
  id: "iss_1",
  projectId: "prj_1",
  number: 1,
  title: "Approve doc update?",
  body: "May I update the document?",
  kind: "goal_blocker",
  status: "open",
  assigneeType: "human",
  assigneeLabel: "owner@example.com",
  workerBotId: null,
  workerConversationsLink: null,
  parentIssueId: null,
  docExcerpt: null,
  proposedDocEdit: null,
  actions: null,
  closureReceipt: null,
  lastCheckedAt: null,
  nextWakeAt: null,
  createdAt: 1,
  updatedAt: 1,
  closedAt: null,
  comments: [],
  ...overrides,
});

describe("issueActions", () => {
  it("sanitizes, caps to 4, deduplicates labels, keeps button text identical to reply, and allows at most 1 primary button", () => {
    const actions = sanitizeIssueActions([
      {
        label: "  Approved — please update the document  ",
        reply: "Different hidden reply should be ignored",
        style: "primary",
      },
      { label: "approved — please update the document", reply: "duplicate ignored" },
      { label: "Shorten the alerts trial to 7 days", style: "primary" },
      "Hold off for now",
      { reply: "Fallback when only reply is provided" },
      { label: "Option E should be capped" },
    ]);

    expect(actions).toEqual([
      {
        label: "Approved — please update the document",
        reply: "Approved — please update the document",
        style: "primary",
        reassignToClaire: true,
      },
      {
        label: "Shorten the alerts trial to 7 days",
        reply: "Shorten the alerts trial to 7 days",
        style: "default",
        reassignToClaire: true,
      },
      {
        label: "Hold off for now",
        reply: "Hold off for now",
        style: "default",
        reassignToClaire: true,
      },
      {
        label: "Fallback when only reply is provided",
        reply: "Fallback when only reply is provided",
        style: "default",
        reassignToClaire: true,
      },
    ]);
  });

  it("parses JSON-stringified actions safely and forces reply to match label", () => {
    const parsed = parseStoredIssueActions(
      JSON.stringify([
        { label: "Done — I added it", reply: "Some other hidden text", style: "primary" },
      ]),
    );
    expect(parsed).toHaveLength(1);
    expect(parsed?.[0]?.label).toBe("Done — I added it");
    expect(parsed?.[0]?.reply).toBe("Done — I added it");
    expect(parseStoredIssueActions("not json")).toBeNull();
  });

  it("shows actions on the issue when open with no comments, then hides them once human replies", () => {
    const buttons = [
      { label: "Approve", reply: "Approved", style: "primary" as const },
    ];
    const openNoComments = baseIssue({ actions: buttons });
    expect(findActiveIssueActions(openNoComments)).toEqual({
      target: "issue",
      actions: buttons,
    });

    const afterHumanReply = baseIssue({
      actions: buttons,
      comments: [
        {
          id: "cmt_1",
          issueId: "iss_1",
          projectId: "prj_1",
          author: "owner@example.com",
          body: "Approved",
          receipt: null,
          proposedDocEdit: null,
          createdAt: 2,
        },
      ],
    });
    expect(findActiveIssueActions(afterHumanReply)).toBeNull();

    const closed = baseIssue({ status: "closed", actions: buttons });
    expect(findActiveIssueActions(closed)).toBeNull();
  });

  it("shows actions on Claire's latest comment only", () => {
    const commentButtons = [
      { label: "Go with Berlin", reply: "Let's do Berlin.", style: "primary" as const },
    ];
    const issue = baseIssue({
      comments: [
        {
          id: "cmt_1",
          issueId: "iss_1",
          projectId: "prj_1",
          author: "owner@example.com",
          body: "What do you recommend?",
          receipt: null,
          proposedDocEdit: null,
          createdAt: 2,
        },
        {
          id: "cmt_2",
          issueId: "iss_1",
          projectId: "prj_1",
          author: "claire",
          body: "Berlin has 3x supply density.",
          receipt: null,
          proposedDocEdit: null,
          actions: commentButtons,
          createdAt: 3,
        },
      ],
    });

    expect(findActiveIssueActions(issue)).toEqual({
      target: "cmt_2",
      actions: commentButtons,
    });
  });
});
