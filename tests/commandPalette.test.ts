import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  buildPaletteOptions,
  CROSS_PROJECT_TAB_SPECS,
  findFirstEnabledOptionIndex,
  formatAssignedIssuesLeftLabel,
  isPaletteOptionDisabled,
  mergeAssignedIssues,
  pickNextAssignedIssue,
  pushRecentProjectId,
  scoreAllAssignedIssuesCommand,
  scoreNextIssueCommand,
  scoreProjectMatch,
  scoreTabMatch,
  stepEnabledOptionIndex,
  syncAssignedIssuesWithIssue,
  WORKSPACE_TAB_SPECS,
} from "../src/lib/commandPalette";
import { CommandPaletteModal } from "../src/components/CommandPaletteModal";
import type { AssignedIssueSummary, Issue, ProjectSummary } from "../src/types";

const makeProject = (
  id: string,
  name: string,
  overrides: Partial<ProjectSummary> = {},
): ProjectSummary => ({
  id,
  slug: name.toLowerCase().replace(/\s+/g, "-"),
  name,
  ownerEmail: "owner@example.com",
  status: "active",
  repoSlug: null,
  githubWebhookSecret: "",
  claireBotId: null,
  claireChatLink: null,
  claireConversationsLink: null,
  claireViewChatGroupId: null,
  maxOpenIssues: 10,
  maxHumanIssues: 5,
  createdAt: 1000,
  updatedAt: 1000,
  latestVersion: 1,
  openIssuesCount: 0,
  humanIssuesCount: 0,
  unreadIssuesCount: 0,
  viewerRole: "admin",
  ...overrides,
});

const makeAssignedIssue = (
  project: Pick<ProjectSummary, "id" | "slug" | "name">,
  number: number,
  overrides: Partial<AssignedIssueSummary> = {},
): AssignedIssueSummary => ({
  id: `${project.id}-iss-${number}`,
  projectId: project.id,
  projectSlug: project.slug,
  projectName: project.name,
  number,
  title: `Issue ${number} on ${project.name}`,
  updatedAt: 1000 + number * 10,
  isUnread: false,
  ...overrides,
});

const makeIssue = (
  projectId: string,
  number: number,
  overrides: Partial<Issue> = {},
): Issue => ({
  id: `${projectId}-iss-${number}`,
  projectId,
  number,
  title: `Issue ${number}`,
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
  createdAt: 1000,
  updatedAt: 2000 + number,
  closedAt: null,
  isUnread: false,
  ...overrides,
});

describe("scoreProjectMatch", () => {
  const fieldStone = makeProject("p1", "field-stone");
  const billingPortal = makeProject("p2", "Billing Portal");
  const declare = makeProject("p3", "declare");

  it("ranks exact > prefix > word prefix > acronym > substring", () => {
    expect(scoreProjectMatch(declare, "declare")).toBeGreaterThan(
      scoreProjectMatch(declare, "dec"),
    );
    expect(scoreProjectMatch(fieldStone, "field")).toBeGreaterThan(
      scoreProjectMatch(fieldStone, "stone"),
    );
    expect(scoreProjectMatch(fieldStone, "stone")).toBeGreaterThan(
      scoreProjectMatch(fieldStone, "fs"),
    );
    expect(scoreProjectMatch(fieldStone, "fs")).toBeGreaterThan(
      scoreProjectMatch(fieldStone, "iel"),
    );
  });

  it("matches multi-word names via acronyms and multi-token prefixes", () => {
    expect(scoreProjectMatch(fieldStone, "fs")).toBeGreaterThan(0);
    expect(scoreProjectMatch(billingPortal, "bp")).toBeGreaterThan(0);
    expect(scoreProjectMatch(billingPortal, "bill port")).toBeGreaterThan(0);
  });

  it("does not false-positive on normal English messages for Claire", () => {
    expect(scoreProjectMatch(fieldStone, "Check why signups dropped")).toBe(0);
    expect(scoreProjectMatch(declare, "Check metrics please")).toBe(0);
    expect(scoreProjectMatch(billingPortal, "hi claire")).toBe(0);
  });

  it("returns 0 for multi-line prompts", () => {
    expect(scoreProjectMatch(fieldStone, "field-stone\nplease check")).toBe(0);
  });
});

describe("scoreNextIssueCommand", () => {
  it("matches natural jump/next/assigned/mine queries and acronyms", () => {
    expect(scoreNextIssueCommand("next")).toBeGreaterThan(0);
    expect(scoreNextIssueCommand("next issue")).toBeGreaterThan(0);
    expect(scoreNextIssueCommand("next issue assigned to me")).toBe(1000);
    expect(scoreNextIssueCommand("jump")).toBeGreaterThan(0);
    expect(scoreNextIssueCommand("jump to next")).toBeGreaterThan(0);
    expect(scoreNextIssueCommand("issue")).toBeGreaterThan(0);
    expect(scoreNextIssueCommand("issues")).toBeGreaterThan(0);
    expect(scoreNextIssueCommand("assigned")).toBeGreaterThan(0);
    expect(scoreNextIssueCommand("assigned to me")).toBeGreaterThan(0);
    expect(scoreNextIssueCommand("my")).toBeGreaterThan(0);
    expect(scoreNextIssueCommand("my issues")).toBeGreaterThan(0);
    expect(scoreNextIssueCommand("mine")).toBeGreaterThan(0);
    expect(scoreNextIssueCommand("ni")).toBeGreaterThan(0);
  });

  it("avoids false positives on single letters, stop words, substrings, and Claire prompts", () => {
    expect(scoreNextIssueCommand("n")).toBe(0);
    expect(scoreNextIssueCommand("m")).toBe(0);
    expect(scoreNextIssueCommand("to")).toBe(0);
    expect(scoreNextIssueCommand("me")).toBe(0);
    expect(scoreNextIssueCommand("in")).toBe(0);
    expect(scoreNextIssueCommand("ue")).toBe(0);
    expect(scoreNextIssueCommand("open an issue about login")).toBe(0);
    expect(scoreNextIssueCommand("check why signups dropped")).toBe(0);
    expect(scoreNextIssueCommand("next\nplease check")).toBe(0);
  });
});

describe("scoreAllAssignedIssuesCommand", () => {
  it("matches natural all-issues, my-issues, assigned, and /issues queries", () => {
    expect(scoreAllAssignedIssuesCommand("all")).toBeGreaterThan(0);
    expect(scoreAllAssignedIssuesCommand("all issues")).toBeGreaterThan(0);
    expect(scoreAllAssignedIssuesCommand("all issues assigned to me")).toBe(1000);
    expect(scoreAllAssignedIssuesCommand("all assigned")).toBeGreaterThan(0);
    expect(scoreAllAssignedIssuesCommand("my issues")).toBeGreaterThan(0);
    expect(scoreAllAssignedIssuesCommand("issues")).toBeGreaterThan(0);
    expect(scoreAllAssignedIssuesCommand("assigned")).toBeGreaterThan(0);
    expect(scoreAllAssignedIssuesCommand("assigned to me")).toBeGreaterThan(0);
    expect(scoreAllAssignedIssuesCommand("assigned to you")).toBeGreaterThan(0);
    expect(scoreAllAssignedIssuesCommand("mine")).toBeGreaterThan(0);
    expect(scoreAllAssignedIssuesCommand("/issues")).toBeGreaterThan(0);
    expect(scoreAllAssignedIssuesCommand("ai")).toBeGreaterThan(0);
  });

  it("outranks Next issue for my issues, issues, and assigned to me", () => {
    expect(scoreAllAssignedIssuesCommand("my issues")).toBeGreaterThan(
      scoreNextIssueCommand("my issues"),
    );
    expect(scoreAllAssignedIssuesCommand("issues")).toBeGreaterThan(
      scoreNextIssueCommand("issues"),
    );
    expect(scoreAllAssignedIssuesCommand("assigned to me")).toBeGreaterThan(
      scoreNextIssueCommand("assigned to me"),
    );
    expect(scoreAllAssignedIssuesCommand("all issues")).toBeGreaterThan(0);
    expect(scoreNextIssueCommand("all issues")).toBe(0);
  });

  it("avoids false positives on single letters, stop words, substrings, and Claire prompts", () => {
    expect(scoreAllAssignedIssuesCommand("a")).toBe(0);
    expect(scoreAllAssignedIssuesCommand("i")).toBe(0);
    expect(scoreAllAssignedIssuesCommand("/")).toBe(0);
    expect(scoreAllAssignedIssuesCommand("to")).toBe(0);
    expect(scoreAllAssignedIssuesCommand("me")).toBe(0);
    expect(scoreAllAssignedIssuesCommand("you")).toBe(0);
    expect(scoreAllAssignedIssuesCommand("in")).toBe(0);
    expect(scoreAllAssignedIssuesCommand("ue")).toBe(0);
    expect(scoreAllAssignedIssuesCommand("open an issue about login")).toBe(0);
    expect(scoreAllAssignedIssuesCommand("check all issues in staging")).toBe(0);
    expect(scoreAllAssignedIssuesCommand("all\nplease check")).toBe(0);
  });
});

describe("pickNextAssignedIssue", () => {
  const pA = makeProject("pA", "alpha");
  const pB = makeProject("pB", "beta");
  const pC = makeProject("pC", "gamma");
  const projects = [pA, pB, pC];

  it("returns null when there are no assigned issues or only the currently viewed issue", () => {
    expect(
      pickNextAssignedIssue({
        assignedIssues: [],
        projects,
        currentProjectId: pA.id,
        currentIssueNumber: null,
      }),
    ).toBeNull();

    const only = makeAssignedIssue(pA, 5, { isUnread: true });
    expect(
      pickNextAssignedIssue({
        assignedIssues: [only],
        projects,
        currentProjectId: pA.id,
        currentIssueNumber: 5,
      }),
    ).toBeNull();

    // Same issue IS returned when viewing the doc tab or another issue
    expect(
      pickNextAssignedIssue({
        assignedIssues: [only],
        projects,
        currentProjectId: pA.id,
        currentIssueNumber: null,
      }),
    ).toEqual(only);
  });

  it("prioritizes unread issues in the current project, then unread in other projects, before read issues", () => {
    const aRead = makeAssignedIssue(pA, 1, { updatedAt: 5000, isUnread: false });
    const aUnreadOld = makeAssignedIssue(pA, 2, { updatedAt: 2000, isUnread: true });
    const aUnreadNew = makeAssignedIssue(pA, 3, { updatedAt: 4000, isUnread: true });
    const bUnread = makeAssignedIssue(pB, 7, { updatedAt: 9000, isUnread: true });

    // Current project unread newest wins first
    expect(
      pickNextAssignedIssue({
        assignedIssues: [aRead, aUnreadOld, aUnreadNew, bUnread],
        projects,
        currentProjectId: pA.id,
        currentIssueNumber: null,
      })?.id,
    ).toBe(aUnreadNew.id);

    // Viewing aUnreadNew -> next is aUnreadOld
    expect(
      pickNextAssignedIssue({
        assignedIssues: [aRead, aUnreadOld, aUnreadNew, bUnread],
        projects,
        currentProjectId: pA.id,
        currentIssueNumber: 3,
      })?.id,
    ).toBe(aUnreadOld.id);

    // Once current project has no unread issues, jumps to another project's unread issue over current project's read issue
    expect(
      pickNextAssignedIssue({
        assignedIssues: [aRead, bUnread],
        projects,
        currentProjectId: pA.id,
        currentIssueNumber: null,
      })?.id,
    ).toBe(bUnread.id);
  });

  it("cycles deterministically across all read assigned issues without ping-ponging", () => {
    const a2 = makeAssignedIssue(pA, 2, { updatedAt: 2000, isUnread: false });
    const a1 = makeAssignedIssue(pA, 1, { updatedAt: 1000, isUnread: false });
    const b2 = makeAssignedIssue(pB, 2, { updatedAt: 4000, isUnread: false });
    const b1 = makeAssignedIssue(pB, 1, { updatedAt: 3000, isUnread: false });
    const all = [a1, a2, b1, b2];

    // Starting on project A doc tab picks first issue in A
    const first = pickNextAssignedIssue({
      assignedIssues: all,
      projects,
      currentProjectId: pA.id,
      currentIssueNumber: null,
    });
    expect(first?.id).toBe(a2.id);

    // Step through the entire ring and wrap around back to a2
    const visited: string[] = [];
    let cur = first!;
    for (let i = 0; i < 4; i += 1) {
      visited.push(cur.id);
      cur = pickNextAssignedIssue({
        assignedIssues: all,
        projects,
        currentProjectId: cur.projectId,
        currentIssueNumber: cur.number,
      })!;
    }
    expect(visited).toEqual([a2.id, a1.id, b2.id, b1.id]);
    expect(cur.id).toBe(a2.id);
  });

  it("never gets stuck on the current issue even if manually marked unread", () => {
    const a1 = makeAssignedIssue(pA, 1, { updatedAt: 5000, isUnread: true });
    const b1 = makeAssignedIssue(pB, 1, { updatedAt: 1000, isUnread: false });

    expect(
      pickNextAssignedIssue({
        assignedIssues: [a1, b1],
        projects,
        currentProjectId: pA.id,
        currentIssueNumber: 1,
      })?.id,
    ).toBe(b1.id);
  });
});

describe("mergeAssignedIssues", () => {
  const pA = makeProject("pA", "alpha");
  const pB = makeProject("pB", "beta");

  it("replaces stale current-project issues with live detail issues while preserving other projects", () => {
    const staleA = makeAssignedIssue(pA, 1, { isUnread: true });
    const otherB = makeAssignedIssue(pB, 4, { isUnread: true });

    const merged = mergeAssignedIssues(
      [staleA, otherB],
      {
        project: pA,
        issues: [
          makeIssue(pA.id, 1, { isUnread: false }),
          makeIssue(pA.id, 2, { assigneeType: "bot", assigneeLabel: "Claire" }),
          makeIssue(pA.id, 3, { status: "closed" }),
          makeIssue(pA.id, 4, { assigneeLabel: "other@example.com" }),
        ],
      },
      "owner@example.com",
    );

    expect(merged.map((i) => ({ id: i.id, isUnread: i.isUnread }))).toEqual([
      { id: `${pA.id}-iss-1`, isUnread: false },
      { id: otherB.id, isUnread: true },
    ]);
  });

  it("drops current-project issues when the current project is killed", () => {
    const killedA = makeProject("pA", "alpha", { status: "killed" });
    const staleA = makeAssignedIssue(killedA, 1, { isUnread: true });
    const otherB = makeAssignedIssue(pB, 4, { isUnread: false });

    const merged = mergeAssignedIssues(
      [staleA, otherB],
      {
        project: killedA,
        issues: [makeIssue(killedA.id, 1, { isUnread: true })],
      },
      "owner@example.com",
    );

    expect(merged).toEqual([otherB]);
  });
});

describe("syncAssignedIssuesWithIssue", () => {
  const pA = makeProject("pA", "alpha");
  const pB = makeProject("pB", "beta");

  it("immediately removes an issue reassigned to Claire or closed while keeping other issues", () => {
    const issueA1 = makeAssignedIssue(pA, 1, { isUnread: false });
    const issueB4 = makeAssignedIssue(pB, 4, { isUnread: true });

    const afterReassign = syncAssignedIssuesWithIssue(
      [issueA1, issueB4],
      pA,
      makeIssue(pA.id, 1, {
        assigneeType: "bot",
        assigneeLabel: "claire",
        isNotified: false,
        isUnread: false,
      }),
      "owner@example.com",
    );
    expect(afterReassign).toEqual([issueB4]);

    const afterClose = syncAssignedIssuesWithIssue(
      [issueA1, issueB4],
      pA,
      makeIssue(pA.id, 1, { status: "closed", isUnread: false }),
      "owner@example.com",
    );
    expect(afterClose).toEqual([issueB4]);

    // Removing an already-absent issue preserves array identity
    expect(
      syncAssignedIssuesWithIssue(
        [issueB4],
        pA,
        makeIssue(pA.id, 1, { assigneeType: "bot", assigneeLabel: "claire" }),
        "owner@example.com",
      ),
    ).toBeDefined();
    const list = [issueB4];
    expect(
      syncAssignedIssuesWithIssue(
        list,
        pA,
        makeIssue(pA.id, 1, { assigneeType: "bot", assigneeLabel: "claire" }),
        "owner@example.com",
      ),
    ).toBe(list);
  });

  it("updates in place when staying in queue and inserts when reopened to the viewer", () => {
    const issueA1 = makeAssignedIssue(pA, 1, { isUnread: true, updatedAt: 1000 });
    const issueB4 = makeAssignedIssue(pB, 4, { isUnread: true });

    const updated = syncAssignedIssuesWithIssue(
      [issueA1, issueB4],
      pA,
      makeIssue(pA.id, 1, {
        assigneeType: "human",
        assigneeLabel: "owner@example.com",
        isUnread: false,
        updatedAt: 5000,
      }),
      "owner@example.com",
    );
    expect(updated.map((i) => ({ id: i.id, isUnread: i.isUnread, updatedAt: i.updatedAt }))).toEqual([
      { id: issueA1.id, isUnread: false, updatedAt: 5000 },
      { id: issueB4.id, isUnread: true, updatedAt: issueB4.updatedAt },
    ]);

    const reopened = syncAssignedIssuesWithIssue(
      [issueB4],
      pA,
      makeIssue(pA.id, 2, {
        status: "open",
        assigneeType: "human",
        assigneeLabel: "owner@example.com",
        isUnread: false,
      }),
      "owner@example.com",
    );
    expect(reopened.map((i) => i.id)).toEqual([`${pA.id}-iss-2`, issueB4.id]);
  });
});

describe("buildPaletteOptions", () => {
  const pDeclare = makeProject("p1", "declare");
  const pFind = makeProject("p2", "field-stone", { unreadIssuesCount: 2 });
  const pNexus = makeProject("p3", "nexus");
  const pNotes = makeProject("p4", "notes");
  const all = [pDeclare, pFind, pNexus, pNotes];
  const nextIssue = makeAssignedIssue(pFind, 12, { isUnread: true });

  it("shows Next issue disabled and All issues assigned to me enabled before projects when input is empty and no assigned issue exists", () => {
    const options = buildPaletteOptions({
      projects: all,
      currentProjectId: pDeclare.id,
      currentProjectKilled: false,
      rawInput: "",
    });
    expect(options[0]).toEqual({
      kind: "next_issue",
      issue: null,
      score: 1,
      disabled: true,
    });
    expect(options[1]).toEqual({
      kind: "all_assigned_issues",
      score: 1,
    });
    expect(isPaletteOptionDisabled(options[0])).toBe(true);
    expect(isPaletteOptionDisabled(options[1])).toBe(false);
    expect(findFirstEnabledOptionIndex(options)).toBe(1);
    expect(
      options
        .slice(2)
        .map((o) => (o.kind === "project" ? o.project.id : null)),
    ).toEqual([pFind.id, pNexus.id, pNotes.id]);
  });

  it("puts Next issue enabled first, All issues second, then projects when input is empty and an assigned issue exists", () => {
    const options = buildPaletteOptions({
      projects: all,
      currentProjectId: pDeclare.id,
      currentProjectKilled: false,
      nextAssignedIssue: nextIssue,
      rawInput: "",
    });
    expect(options[0]).toEqual({
      kind: "next_issue",
      issue: nextIssue,
      score: 1,
      disabled: false,
    });
    expect(options[1]).toEqual({
      kind: "all_assigned_issues",
      score: 1,
    });
    expect(findFirstEnabledOptionIndex(options)).toBe(0);
    expect(
      options
        .slice(2)
        .map((o) => (o.kind === "project" ? o.project.id : null)),
    ).toEqual([pFind.id, pNexus.id, pNotes.id]);
  });

  it("omits All issues assigned to me when already on the assigned issues page", () => {
    const emptyOptions = buildPaletteOptions({
      projects: all,
      currentProjectId: null,
      currentProjectKilled: false,
      nextAssignedIssue: nextIssue,
      isAssignedIssuesView: true,
      rawInput: "",
    });
    expect(emptyOptions.some((o) => o.kind === "all_assigned_issues")).toBe(false);
    expect(emptyOptions[0].kind).toBe("next_issue");
    expect(
      emptyOptions
        .slice(1)
        .map((o) => (o.kind === "project" ? o.project.id : null)),
    ).toEqual([pDeclare.id, pFind.id, pNexus.id, pNotes.id]);

    const queryOptions = buildPaletteOptions({
      projects: all,
      currentProjectId: null,
      currentProjectKilled: false,
      nextAssignedIssue: nextIssue,
      isAssignedIssuesView: true,
      rawInput: "all issues",
    });
    expect(queryOptions.some((o) => o.kind === "all_assigned_issues")).toBe(false);
    expect(queryOptions).toEqual([
      { kind: "broadcast_all", prompt: "all issues", projectCount: 4 },
    ]);
  });

  it("offers broadcast_all only on the all-projects view for active projects", () => {
    const mixed = [
      makeProject("p-live-1", "Alpha", { status: "active" }),
      makeProject("p-live-2", "Beta", { status: "active" }),
      makeProject("p-dead", "Gamma", { status: "killed" }),
    ];
    const onAllProjects = buildPaletteOptions({
      projects: mixed,
      currentProjectId: null,
      currentProjectKilled: false,
      isAssignedIssuesView: true,
      rawInput: "Recreate all webhooks inside declare",
    });
    expect(onAllProjects).toEqual([
      {
        kind: "broadcast_all",
        prompt: "Recreate all webhooks inside declare",
        projectCount: 2,
      },
    ]);

    // Inside a project, offers single-project actions (open issue + private chat) and never broadcast_all
    const inProject = buildPaletteOptions({
      projects: mixed,
      currentProjectId: "p-live-1",
      currentProjectKilled: false,
      isAssignedIssuesView: false,
      rawInput: "Recreate all webhooks inside declare",
    });
    expect(inProject).toEqual([
      { kind: "claire", prompt: "Recreate all webhooks inside declare" },
      { kind: "claire_chat", prompt: "Recreate all webhooks inside declare" },
    ]);

    // When all projects are killed, omits broadcast_all
    const allKilled = buildPaletteOptions({
      projects: [makeProject("p-dead", "Gamma", { status: "killed" })],
      currentProjectId: null,
      currentProjectKilled: false,
      isAssignedIssuesView: true,
      rawInput: "Ping everyone",
    });
    expect(allKilled).toEqual([]);
  });

  it("orders recently visited projects first when browsing empty input", () => {
    const options = buildPaletteOptions({
      projects: all,
      currentProjectId: pDeclare.id,
      currentProjectKilled: false,
      recentProjectIds: [pNotes.id, pNexus.id],
      rawInput: "",
    });
    expect(options[0].kind).toBe("next_issue");
    expect(options[1].kind).toBe("all_assigned_issues");
    expect(
      options
        .slice(2)
        .map((o) => (o.kind === "project" ? o.project.id : null)),
    ).toEqual([pNotes.id, pNexus.id, pFind.id]);
  });

  it("puts matching projects first when query matches a project, with Claire below", () => {
    const options = buildPaletteOptions({
      projects: all,
      currentProjectId: pDeclare.id,
      currentProjectKilled: false,
      nextAssignedIssue: nextIssue,
      rawInput: "field",
    });
    expect(options).toHaveLength(3);
    expect(options[0].kind).toBe("project");
    if (options[0].kind === "project") {
      expect(options[0].project.id).toBe(pFind.id);
    }
    expect(options[1]).toEqual({ kind: "claire", prompt: "field" });
    expect(options[2]).toEqual({ kind: "claire_chat", prompt: "field" });
  });

  it("puts Next issue assigned to me first when query matches it, with Claire below", () => {
    const options = buildPaletteOptions({
      projects: all,
      currentProjectId: pDeclare.id,
      currentProjectKilled: false,
      nextAssignedIssue: nextIssue,
      rawInput: "next",
    });
    expect(options).toEqual([
      { kind: "next_issue", issue: nextIssue, score: 800, disabled: false },
      { kind: "claire", prompt: "next" },
      { kind: "claire_chat", prompt: "next" },
    ]);
  });

  it("puts All issues assigned to me first when query matches all issues or my issues", () => {
    const allQuery = buildPaletteOptions({
      projects: all,
      currentProjectId: pDeclare.id,
      currentProjectKilled: false,
      nextAssignedIssue: nextIssue,
      rawInput: "all issues",
    });
    expect(allQuery).toEqual([
      { kind: "all_assigned_issues", score: 800 },
      { kind: "claire", prompt: "all issues" },
      { kind: "claire_chat", prompt: "all issues" },
    ]);

    const myIssuesQuery = buildPaletteOptions({
      projects: all,
      currentProjectId: pDeclare.id,
      currentProjectKilled: false,
      nextAssignedIssue: nextIssue,
      rawInput: "my issues",
    });
    expect(myIssuesQuery.map((o) => o.kind)).toEqual([
      "all_assigned_issues",
      "next_issue",
      "claire",
      "claire_chat",
    ]);
  });

  it("ranks stronger project prefix matches above All issues on ambiguous 2-char queries", () => {
    const pAlpha = makeProject("p5", "alpha");
    const options = buildPaletteOptions({
      projects: [pDeclare, pAlpha],
      currentProjectId: pDeclare.id,
      currentProjectKilled: false,
      nextAssignedIssue: nextIssue,
      rawInput: "al",
    });
    expect(options.map((o) => o.kind)).toEqual([
      "project",
      "all_assigned_issues",
      "claire",
      "claire_chat",
    ]);
  });

  it("shows Next issue assigned to me disabled when query matches it with 0 assigned issues and skips it for default selection", () => {
    const options = buildPaletteOptions({
      projects: all,
      currentProjectId: pDeclare.id,
      currentProjectKilled: false,
      nextAssignedIssue: null,
      rawInput: "next",
    });
    expect(options).toEqual([
      { kind: "next_issue", issue: null, score: 800, disabled: true },
      { kind: "claire", prompt: "next" },
      { kind: "claire_chat", prompt: "next" },
    ]);
    expect(findFirstEnabledOptionIndex(options)).toBe(1);
  });

  it("skips disabled options cleanly during keyboard stepping", () => {
    const options = buildPaletteOptions({
      projects: all,
      currentProjectId: pDeclare.id,
      currentProjectKilled: false,
      nextAssignedIssue: null,
      rawInput: "",
    });
    // index 0 is disabled next_issue; index 1 is all_assigned_issues; indices 2, 3, 4 are projects
    expect(findFirstEnabledOptionIndex(options)).toBe(1);
    expect(stepEnabledOptionIndex(options, 1, 1)).toBe(2);
    expect(stepEnabledOptionIndex(options, 4, 1)).toBe(1);
    expect(stepEnabledOptionIndex(options, 1, -1)).toBe(4);

    // When all options are disabled (on /issues with no projects and no assigned issues)
    const onlyDisabled = buildPaletteOptions({
      projects: [],
      currentProjectId: null,
      currentProjectKilled: false,
      nextAssignedIssue: null,
      isAssignedIssuesView: true,
      rawInput: "",
    });
    expect(onlyDisabled).toEqual([
      { kind: "next_issue", issue: null, score: 1, disabled: true },
    ]);
    expect(findFirstEnabledOptionIndex(onlyDisabled)).toBe(-1);
    expect(stepEnabledOptionIndex(onlyDisabled, -1, 1)).toBe(-1);
  });

  it("ranks stronger project prefix matches above Next issue on ambiguous 2-char queries", () => {
    const options = buildPaletteOptions({
      projects: all,
      currentProjectId: pDeclare.id,
      currentProjectKilled: false,
      nextAssignedIssue: nextIssue,
      rawInput: "ne",
    });
    expect(options[0].kind).toBe("project");
    if (options[0].kind === "project") {
      expect(options[0].project.id).toBe(pNexus.id);
    }
    expect(options.map((o) => o.kind)).toEqual([
      "project",
      "project",
      "next_issue",
      "claire",
      "claire_chat",
    ]);
  });

  it("shows Open issue (default) and Send to my chat when the user types a message that matches no project or command", () => {
    const options = buildPaletteOptions({
      projects: all,
      currentProjectId: pDeclare.id,
      currentProjectKilled: false,
      nextAssignedIssue: nextIssue,
      rawInput: "Check why conversions fell yesterday",
    });
    expect(options).toEqual([
      { kind: "claire", prompt: "Check why conversions fell yesterday" },
      { kind: "claire_chat", prompt: "Check why conversions fell yesterday" },
    ]);
  });

  it("omits Claire option and keeps issue jumping & project switching working on killed projects", () => {
    const options = buildPaletteOptions({
      projects: all,
      currentProjectId: pDeclare.id,
      currentProjectKilled: true,
      nextAssignedIssue: nextIssue,
      rawInput: "",
    });
    expect(options[0].kind).toBe("next_issue");
    expect(options[1].kind).toBe("all_assigned_issues");
    expect(options.slice(2).every((o) => o.kind === "project")).toBe(true);
    expect(options).toHaveLength(5);
  });

  it("treats multi-line input strictly as a message to Claire (issue + chat)", () => {
    const options = buildPaletteOptions({
      projects: all,
      currentProjectId: pDeclare.id,
      currentProjectKilled: false,
      nextAssignedIssue: nextIssue,
      rawInput: "nexus\ncheck status",
    });
    expect(options).toEqual([
      { kind: "claire", prompt: "nexus\ncheck status" },
      { kind: "claire_chat", prompt: "nexus\ncheck status" },
    ]);
  });

  it("includes switchable project tabs (excluding currentTab) on empty input between issues and projects", () => {
    const options = buildPaletteOptions({
      projects: all,
      currentProjectId: pDeclare.id,
      currentProjectKilled: false,
      currentTab: "doc",
      tabIndicators: {
        feed: { badge: "3 new", hasNotificationDot: true },
        chat: { badge: "1 unread", hasNotificationDot: true },
        events: { badge: "running", hasActiveDot: true },
      },
      nextAssignedIssue: nextIssue,
      rawInput: "",
    });
    expect(options[0].kind).toBe("next_issue");
    expect(options[1].kind).toBe("all_assigned_issues");
    const tabOptions = options.filter((o) => o.kind === "tab");
    expect(tabOptions.map((o) => o.tab)).toEqual([
      "feed",
      "chat",
      "issues",
      "knowledge",
      "events",
      "vault",
    ]);
    expect(tabOptions[0]).toMatchObject({
      kind: "tab",
      scope: "project",
      tab: "feed",
      label: "Feed",
      badge: "3 new",
      hasNotificationDot: true,
    });
    expect(tabOptions[4]).toMatchObject({
      kind: "tab",
      scope: "project",
      tab: "events",
      label: "Log",
      badge: "running",
      hasActiveDot: true,
    });
    // Projects follow tabs
    const firstProjectIdx = options.findIndex((o) => o.kind === "project");
    expect(firstProjectIdx).toBe(2 + tabOptions.length);
  });

  it("matches project tabs by name and alias and prioritizes them over Claire", () => {
    const chatOpts = buildPaletteOptions({
      projects: all,
      currentProjectId: pDeclare.id,
      currentProjectKilled: false,
      currentTab: "doc",
      rawInput: "chat",
    });
    expect(chatOpts[0]).toMatchObject({
      kind: "tab",
      scope: "project",
      tab: "chat",
      label: "Chat",
    });
    expect(chatOpts.slice(1)).toEqual([
      { kind: "claire", prompt: "chat" },
      { kind: "claire_chat", prompt: "chat" },
    ]);

    const logByAlias = buildPaletteOptions({
      projects: all,
      currentProjectId: pDeclare.id,
      currentProjectKilled: false,
      currentTab: "doc",
      rawInput: "events",
    });
    expect(logByAlias[0]).toMatchObject({
      kind: "tab",
      scope: "project",
      tab: "events",
      label: "Log",
    });

    const vaultByAlias = buildPaletteOptions({
      projects: all,
      currentProjectId: pDeclare.id,
      currentProjectKilled: false,
      currentTab: "doc",
      rawInput: "secrets",
    });
    expect(vaultByAlias[0]).toMatchObject({
      kind: "tab",
      scope: "project",
      tab: "vault",
      label: "Vault",
    });

    const dashboardFromChat = buildPaletteOptions({
      projects: all,
      currentProjectId: pDeclare.id,
      currentProjectKilled: false,
      currentTab: "chat",
      rawInput: "dash",
    });
    expect(dashboardFromChat[0]).toMatchObject({
      kind: "tab",
      scope: "project",
      tab: "doc",
      label: "Dashboard",
    });

    const knowledgeByDoc = buildPaletteOptions({
      projects: all,
      currentProjectId: pDeclare.id,
      currentProjectKilled: false,
      currentTab: "doc",
      rawInput: "doc",
    });
    expect(knowledgeByDoc[0]).toMatchObject({
      kind: "tab",
      scope: "project",
      tab: "knowledge",
      label: "Knowledge",
    });
  });

  it("ranks project Issues tab first for 'issues' while keeping 'my issues' and 'all issues' for assigned issues", () => {
    const issuesOpts = buildPaletteOptions({
      projects: all,
      currentProjectId: pDeclare.id,
      currentProjectKilled: false,
      currentTab: "doc",
      nextAssignedIssue: nextIssue,
      rawInput: "issues",
    });
    expect(issuesOpts.map((o) => o.kind)).toEqual([
      "tab",
      "all_assigned_issues",
      "next_issue",
      "claire",
      "claire_chat",
    ]);
    if (issuesOpts[0].kind === "tab") {
      expect(issuesOpts[0].tab).toBe("issues");
    }

    const myIssuesOpts = buildPaletteOptions({
      projects: all,
      currentProjectId: pDeclare.id,
      currentProjectKilled: false,
      currentTab: "doc",
      nextAssignedIssue: nextIssue,
      rawInput: "my issues",
    });
    expect(myIssuesOpts.map((o) => o.kind)).toEqual([
      "all_assigned_issues",
      "next_issue",
      "claire",
      "claire_chat",
    ]);

    const allIssuesOpts = buildPaletteOptions({
      projects: all,
      currentProjectId: pDeclare.id,
      currentProjectKilled: false,
      currentTab: "doc",
      nextAssignedIssue: nextIssue,
      rawInput: "all issues",
    });
    expect(allIssuesOpts.map((o) => o.kind)).toEqual([
      "all_assigned_issues",
      "claire",
      "claire_chat",
    ]);
  });

  it("does not false-positive on normal Claire prompts mentioning tab words", () => {
    for (const prompt of [
      "Fix the chat scroll bug",
      "Check why the log stopped updating",
      "Add Stripe key to vault",
      "Update goals in knowledge doc",
      "Check dashboard metrics",
    ]) {
      const options = buildPaletteOptions({
        projects: all,
        currentProjectId: pDeclare.id,
        currentProjectKilled: false,
        currentTab: "doc",
        rawInput: prompt,
      });
      expect(options).toEqual([
        { kind: "claire", prompt },
        { kind: "claire_chat", prompt },
      ]);
    }
  });

  it("keeps tab switching available on killed/paused single-project workspaces", () => {
    const options = buildPaletteOptions({
      projects: [pDeclare],
      currentProjectId: pDeclare.id,
      currentProjectKilled: true,
      currentTab: "doc",
      rawInput: "log",
    });
    expect(options).toHaveLength(1);
    expect(options[0]).toMatchObject({
      kind: "tab",
      scope: "project",
      tab: "events",
      label: "Log",
    });
  });

  it("supports switching cross-project tabs on the cross-project hub", () => {
    const emptyOnHighlights = buildPaletteOptions({
      projects: all,
      currentProjectId: null,
      currentProjectKilled: false,
      isAssignedIssuesView: true,
      crossProjectTab: "highlights",
      nextAssignedIssue: nextIssue,
      rawInput: "",
    });
    expect(emptyOnHighlights[0].kind).toBe("next_issue");
    const hubTabs = emptyOnHighlights.filter((o) => o.kind === "tab");
    expect(hubTabs.map((o) => o.tab)).toEqual(["issues", "projects", "shared"]);
    expect(hubTabs.every((o) => o.scope === "cross_project")).toBe(true);

    const sharedQuery = buildPaletteOptions({
      projects: all,
      currentProjectId: null,
      currentProjectKilled: false,
      isAssignedIssuesView: true,
      crossProjectTab: "issues",
      rawInput: "shared",
    });
    expect(sharedQuery[0]).toMatchObject({
      kind: "tab",
      scope: "cross_project",
      tab: "shared",
      label: "Shared",
    });
    expect(sharedQuery[1]).toEqual({
      kind: "broadcast_all",
      prompt: "shared",
      projectCount: 4,
    });

    // Omits Projects tab when there are no projects
    const zeroProjectHub = buildPaletteOptions({
      projects: [],
      currentProjectId: null,
      currentProjectKilled: false,
      isAssignedIssuesView: true,
      crossProjectTab: "highlights",
      rawInput: "",
    });
    expect(
      zeroProjectHub.filter((o) => o.kind === "tab").map((o) => o.tab),
    ).toEqual(["issues", "shared"]);
  });
});

describe("scoreTabMatch", () => {
  it("scores exact, prefix, and alias matches for workspace and cross-project tabs", () => {
    const logSpec = WORKSPACE_TAB_SPECS.find((s) => s.tab === "events")!;
    expect(scoreTabMatch(logSpec, "log")).toBe(1000);
    expect(scoreTabMatch(logSpec, "lo")).toBeGreaterThan(0);
    expect(scoreTabMatch(logSpec, "events")).toBe(900);
    expect(scoreTabMatch(logSpec, "l")).toBe(0);
    expect(scoreTabMatch(logSpec, "login bug")).toBe(0);

    const sharedSpec = CROSS_PROJECT_TAB_SPECS.find((s) => s.tab === "shared")!;
    expect(scoreTabMatch(sharedSpec, "shared")).toBe(1000);
    expect(scoreTabMatch(sharedSpec, "files")).toBe(900);
  });
});

describe("CommandPaletteModal tab rendering", () => {
  it("renders Switch tab section with project tabs and badges when inside a project", () => {
    const p1 = makeProject("p1", "declare");
    const p2 = makeProject("p2", "field-stone");
    const html = renderToStaticMarkup(
      createElement(CommandPaletteModal, {
        projects: [p1, p2],
        currentProject: p1,
        isAssignedIssuesView: false,
        activeTab: "doc",
        tabIndicators: {
          feed: { badge: "2 new", hasNotificationDot: true },
          chat: { badge: "1 unread", hasNotificationDot: true },
        },
        recentProjectIds: [],
        nextAssignedIssue: null,
        assignedIssuesCount: 0,
        unreadAssignedCount: 0,
        activeRun: null,
        isMac: false,
        onClose: () => {},
        onSelectProject: () => {},
        onSelectTab: () => {},
        onJumpToIssue: () => {},
        onOpenAssignedIssues: () => {},
        onSendToClaire: async () => {},
      }),
    );
    expect(html).toContain("Switch tab");
    expect(html).toContain("Feed");
    expect(html).toContain("2 new");
    expect(html).toContain("Chat");
    expect(html).toContain("1 unread");
    expect(html).toContain("Knowledge");
    expect(html).toContain("Log");
    expect(html).toContain("Vault");
    expect(html).not.toContain(">Dashboard<");
  });

  it("renders Switch tab section with cross-project tabs on the cross-project hub", () => {
    const p1 = makeProject("p1", "declare");
    const html = renderToStaticMarkup(
      createElement(CommandPaletteModal, {
        projects: [p1],
        currentProject: null,
        isAssignedIssuesView: true,
        crossProjectTab: "highlights",
        recentProjectIds: [],
        nextAssignedIssue: null,
        assignedIssuesCount: 0,
        unreadAssignedCount: 0,
        activeRun: null,
        isMac: false,
        onClose: () => {},
        onSelectProject: () => {},
        onSelectCrossProjectTab: () => {},
        onJumpToIssue: () => {},
        onOpenAssignedIssues: () => {},
        onSendToClaire: async () => {},
      }),
    );
    expect(html).toContain("Switch tab");
    expect(html).toContain("Assigned to you");
    expect(html).toContain("Projects");
    expect(html).toContain("Shared");
    expect(html).not.toContain(">Highlights<");
  });
});

describe("pushRecentProjectId", () => {
  it("records previous project at the front and deduplicates", () => {
    let recent: string[] = [];
    recent = pushRecentProjectId(recent, "p1", "p2");
    expect(recent).toEqual(["p1"]);
    recent = pushRecentProjectId(recent, "p2", "p3");
    expect(recent).toEqual(["p2", "p1"]);
    recent = pushRecentProjectId(recent, "p3", "p1");
    expect(recent).toEqual(["p3", "p2"]);
  });

  it("ignores no-op or null transitions", () => {
    expect(pushRecentProjectId(["p1"], "p2", "p2")).toEqual(["p1"]);
    expect(pushRecentProjectId(["p1"], null, "p2")).toEqual(["p1"]);
  });
});

describe("formatAssignedIssuesLeftLabel", () => {
  it("formats open assigned issue counts cleanly", () => {
    expect(formatAssignedIssuesLeftLabel(0)).toBe("0 left");
    expect(formatAssignedIssuesLeftLabel(1)).toBe("1 left");
    expect(formatAssignedIssuesLeftLabel(7)).toBe("7 left");
  });

  it("clamps negative or non-finite values to 0 left", () => {
    expect(formatAssignedIssuesLeftLabel(-2)).toBe("0 left");
    expect(formatAssignedIssuesLeftLabel(Number.NaN)).toBe("0 left");
    expect(formatAssignedIssuesLeftLabel(3.9)).toBe("3 left");
  });
});
