import { describe, expect, it } from "vitest";
import type { Issue } from "../src/types";
import {
  buildIssueTree,
  createInitialIssueFilterState,
  DEFAULT_ISSUE_FILTER,
  deriveStarterChatTitle,
  filterAndSortIssues,
  isAssignedToOwner,
  isInUserQueue,
  isNotifiedToViewer,
  reconcileIssueFilterState,
  resolveDefaultIssueFilter,
  selectIssueFilter,
  sortSubIssues,
} from "../src/lib/issues";

const makeIssue = (overrides: Partial<Issue> & { number: number }): Issue => ({
  id: `iss_${overrides.number}`,
  projectId: "prj_1",
  title: `Issue #${overrides.number}`,
  body: "Body",
  kind: "goal_blocker",
  status: "open",
  assigneeType: "human",
  assigneeLabel: "owner@example.com",
  workerBotId: null,
  workerConversationsLink: null,
  parentIssueId: null,
  docExcerpt: null,
  proposedDocEdit: null,
  closureReceipt: null,
  lastCheckedAt: null,
  nextWakeAt: null,
  createdAt: overrides.number * 1000,
  updatedAt: overrides.number * 1000,
  closedAt: null,
  ...overrides,
});

describe("issues filtering and sorting", () => {
  it("defaults to showing issues assigned to the owner", () => {
    expect(DEFAULT_ISSUE_FILTER).toBe("mine");
  });

  it("identifies open owner-assigned issues accurately", () => {
    expect(
      isAssignedToOwner(makeIssue({ number: 1, status: "open", assigneeType: "human" })),
    ).toBe(true);
    expect(
      isAssignedToOwner(makeIssue({ number: 2, status: "open", assigneeType: "bot" })),
    ).toBe(false);
    expect(
      isAssignedToOwner(makeIssue({ number: 3, status: "closed", assigneeType: "human" })),
    ).toBe(false);
  });

  it("filters 'mine' to open owner-assigned issues newest-first", () => {
    const issues = [
      makeIssue({ number: 5, assigneeType: "human", updatedAt: 100 }),
      makeIssue({ number: 7, assigneeType: "human", updatedAt: 300 }),
      makeIssue({ number: 8, assigneeType: "bot", updatedAt: 400 }),
      makeIssue({ number: 6, status: "closed", assigneeType: "human", updatedAt: 500 }),
    ];

    expect(filterAndSortIssues(issues, "mine").map((i) => i.number)).toEqual([7, 5]);
  });

  it("prioritizes owner-assigned issues above Claire-assigned issues in 'open'", () => {
    const issues = [
      makeIssue({ number: 8, assigneeType: "bot", updatedAt: 900 }),
      makeIssue({ number: 5, assigneeType: "human", updatedAt: 200 }),
      makeIssue({ number: 7, assigneeType: "human", updatedAt: 500 }),
      makeIssue({ number: 9, assigneeType: "bot", updatedAt: 1000 }),
      makeIssue({ number: 6, status: "closed", assigneeType: "bot", updatedAt: 1100 }),
    ];

    expect(filterAndSortIssues(issues, "open").map((i) => i.number)).toEqual([
      7,
      5,
      9,
      8,
    ]);
  });

  it("sorts closed issues by closedAt/updatedAt descending", () => {
    const issues = [
      makeIssue({ number: 1, status: "closed", closedAt: 100, updatedAt: 100 }),
      makeIssue({ number: 2, status: "overridden", closedAt: 300, updatedAt: 300 }),
      makeIssue({ number: 3, status: "open", updatedAt: 500 }),
    ];

    expect(filterAndSortIssues(issues, "closed").map((i) => i.number)).toEqual([2, 1]);
  });

  it("scopes 'mine' and 'open' priority to the signed-in collaborator when viewerEmail is provided", () => {
    const issues = [
      makeIssue({ number: 1, assigneeType: "bot", assigneeLabel: "Claire", updatedAt: 900 }),
      makeIssue({ number: 2, assigneeType: "human", assigneeLabel: "owner@example.com", updatedAt: 500 }),
      makeIssue({ number: 3, assigneeType: "human", assigneeLabel: "alex@example.com", updatedAt: 700 }),
    ];

    expect(
      filterAndSortIssues(issues, "mine", "alex@example.com").map((i) => i.number),
    ).toEqual([3]);
    expect(
      filterAndSortIssues(issues, "open", "alex@example.com").map((i) => i.number),
    ).toEqual([3, 2, 1]);
  });

  it("nests sub-issues under their visible parent Goal and bubbles trees with urgent children", () => {
    const issues = [
      makeIssue({ number: 6, assigneeType: "bot", updatedAt: 900 }),
      makeIssue({ number: 10, assigneeType: "bot", updatedAt: 500 }),
      makeIssue({
        number: 11,
        assigneeType: "human",
        assigneeLabel: "owner@example.com",
        parentIssueId: "iss_10",
        updatedAt: 400,
      }),
      makeIssue({
        number: 12,
        assigneeType: "bot",
        parentIssueId: "iss_10",
        updatedAt: 800,
      }),
    ];

    const open = filterAndSortIssues(issues, "open", "owner@example.com");
    const tree = buildIssueTree(open);

    expect(tree.map((n) => n.issue.number)).toEqual([10, 6]);
    expect(tree[0].children.map((c) => c.issue.number)).toEqual([11, 12]);
  });

  it("keeps sub-issues top-level when their parent is not in the visible filter", () => {
    const issues = [
      makeIssue({ number: 10, assigneeType: "bot", updatedAt: 500 }),
      makeIssue({
        number: 11,
        assigneeType: "human",
        assigneeLabel: "owner@example.com",
        parentIssueId: "iss_10",
        updatedAt: 400,
      }),
    ];

    const mine = filterAndSortIssues(issues, "mine", "owner@example.com");
    const tree = buildIssueTree(mine);

    expect(tree.map((n) => n.issue.number)).toEqual([11]);
    expect(tree[0].children).toEqual([]);
  });

  it("handles cycles defensively without dropping issues", () => {
    const a = makeIssue({ number: 1, parentIssueId: "iss_2", updatedAt: 200 });
    const b = makeIssue({ number: 2, parentIssueId: "iss_1", updatedAt: 100 });
    const tree = buildIssueTree([a, b]);
    const collected: number[] = [];
    const walk = (nodes: typeof tree) => {
      for (const n of nodes) {
        collected.push(n.issue.number);
        walk(n.children);
      }
    };
    walk(tree);
    expect(collected.sort()).toEqual([1, 2]);
  });

  it("sorts sub-issues on a detail page with open owner-assigned first and closed last", () => {
    const children = [
      makeIssue({ number: 1, status: "closed", closedAt: 900, updatedAt: 900 }),
      makeIssue({ number: 2, status: "open", assigneeType: "bot", updatedAt: 800 }),
      makeIssue({
        number: 3,
        status: "open",
        assigneeType: "human",
        assigneeLabel: "owner@example.com",
        updatedAt: 100,
      }),
    ];

    expect(
      sortSubIssues(children, "owner@example.com").map((i) => i.number),
    ).toEqual([3, 2, 1]);
  });

  it("includes open notified bot-assigned issues in the unified 'mine' queue and prioritizes them in 'open'", () => {
    const notifiedBot = makeIssue({
      number: 13,
      assigneeType: "bot",
      assigneeLabel: "claire",
      isNotified: true,
      notifiedAt: 600,
      updatedAt: 600,
    });
    const plainBot = makeIssue({
      number: 14,
      assigneeType: "bot",
      assigneeLabel: "claire",
      updatedAt: 900,
    });
    const assignedHuman = makeIssue({
      number: 15,
      assigneeType: "human",
      assigneeLabel: "owner@example.com",
      updatedAt: 400,
    });
    const closedNotified = makeIssue({
      number: 16,
      status: "closed",
      assigneeType: "bot",
      isNotified: true,
      updatedAt: 1000,
    });

    expect(isNotifiedToViewer(notifiedBot)).toBe(true);
    expect(isNotifiedToViewer(closedNotified)).toBe(false);
    expect(isInUserQueue(notifiedBot, "owner@example.com")).toBe(true);
    expect(isInUserQueue(plainBot, "owner@example.com")).toBe(false);

    const issues = [plainBot, assignedHuman, notifiedBot, closedNotified];
    expect(
      filterAndSortIssues(issues, "mine", "owner@example.com").map((i) => i.number),
    ).toEqual([13, 15]);
    expect(
      filterAndSortIssues(issues, "open", "owner@example.com").map((i) => i.number),
    ).toEqual([13, 15, 14]);
  });

  it("derives clean starter chat titles from initial project messages", () => {
    expect(
      deriveStarterChatTitle("Build a habit tracker for runners\n\n# Goals\n- Ship MVP"),
    ).toBe("Build a habit tracker for runners");
    expect(deriveStarterChatTitle("\n\n  # Launch v1   with   Stripe  \nmore")).toBe(
      "Launch v1 with Stripe",
    );
    expect(deriveStarterChatTitle("- First bullet item\n- Second")).toBe(
      "First bullet item",
    );
    expect(
      deriveStarterChatTitle("![screenshot](/api/projects/p1/media/m1)"),
    ).toBe("Project kickoff");
    expect(deriveStarterChatTitle("   \n  ")).toBe("Project kickoff");
    const longLine = "A".repeat(100);
    const derived = deriveStarterChatTitle(longLine);
    expect(derived.length).toBeLessThanOrEqual(80);
    expect(derived.endsWith("…")).toBe(true);
  });

  it("auto-selects 'open' when mineCount === 0 and open issues exist, while preserving explicit user selection", () => {
    expect(resolveDefaultIssueFilter({ mineCount: 0, openCount: 2 })).toBe("open");
    expect(resolveDefaultIssueFilter({ mineCount: 1, openCount: 3 })).toBe("mine");
    expect(resolveDefaultIssueFilter({ mineCount: 0, openCount: 0 })).toBe("mine");

    // Initial state when agent has open issues and user has none
    const agentOnlyInitial = createInitialIssueFilterState({
      mineCount: 0,
      openCount: 2,
    });
    expect(agentOnlyInitial).toEqual({
      filter: "open",
      isUserSelected: false,
    });

    // Hydrating from empty issues -> agent open issues auto-switches to 'open'
    const emptyInitial = createInitialIssueFilterState({
      mineCount: 0,
      openCount: 0,
    });
    expect(emptyInitial).toEqual({ filter: "mine", isUserSelected: false });
    const afterHydrate = reconcileIssueFilterState(emptyInitial, {
      mineCount: 0,
      openCount: 2,
    });
    expect(afterHydrate).toEqual({ filter: "open", isUserSelected: false });

    // Background update adding a user issue does not yank away from auto-selected 'open'
    expect(
      reconcileIssueFilterState(afterHydrate, { mineCount: 1, openCount: 3 }),
    ).toEqual({ filter: "open", isUserSelected: false });

    // Explicit user click on 'Assigned to you' is never overridden even when mineCount === 0
    const explicitMine = selectIssueFilter("mine");
    expect(
      reconcileIssueFilterState(explicitMine, { mineCount: 0, openCount: 2 }),
    ).toEqual({ filter: "mine", isUserSelected: true });

    // Explicit user click on 'closed' or 'experiments' is preserved
    const explicitClosed = selectIssueFilter("closed");
    expect(
      reconcileIssueFilterState(explicitClosed, { mineCount: 0, openCount: 2 }),
    ).toEqual({ filter: "closed", isUserSelected: true });
    const explicitExperiments = selectIssueFilter("experiments");
    expect(
      reconcileIssueFilterState(explicitExperiments, {
        mineCount: 0,
        openCount: 2,
      }),
    ).toEqual({ filter: "experiments", isUserSelected: true });
  });
});
