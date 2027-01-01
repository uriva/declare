import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { IssuesTab } from "../src/components/IssuesTab";
import type { AgentRun, Issue, ProjectAgent, ProjectLock } from "../src/types";

const makeIssue = (overrides: Partial<Issue> & { number: number }): Issue => {
  const now = Date.now();
  return {
    id: `iss_${overrides.number}`,
    projectId: "prj_1",
    title: `Issue #${overrides.number}`,
    body: "Issue description",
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
    createdAt: now - 60_000,
    updatedAt: now - 30_000,
    closedAt: null,
    comments: [],
    ...overrides,
  };
};

const makeAgent = (overrides: Partial<ProjectAgent> = {}): ProjectAgent => {
  const now = Date.now();
  return {
    projectId: "prj_1",
    name: "claire",
    role: "coordinator",
    parentName: null,
    brief: null,
    harness: "claude",
    model: "claude-sonnet-4-6",
    state: "working",
    wakeMode: "mentions",
    lastReadSeq: 0,
    lastPostSeq: 0,
    lastWakeId: 0,
    channels: ["main"],
    workspaceMode: "inherit",
    workspaceBranch: null,
    workspacePath: null,
    activityText: "Editing checkout.ts",
    activityUpdatedAt: now - 2_000,
    issueNumber: 12,
    lastErrorKind: null,
    lastErrorDetail: null,
    quota: null,
    desiredAction: "none",
    desiredModel: null,
    controlId: 0,
    ackedControlId: 0,
    createdAt: now - 30_000,
    updatedAt: now - 2_000,
    ...overrides,
  };
};

const renderIssues = (
  overrides: Partial<Parameters<typeof IssuesTab>[0]> = {},
) =>
  renderToStaticMarkup(
    <IssuesTab
      projectId="prj_1"
      projectSlug="acme"
      projectName="Acme App"
      latestDoc="# Status"
      issues={[]}
      viewerEmail="owner@example.com"
      selectedIssueNumber={null}
      onSelectIssueNumber={() => {}}
      onCopyLink={() => {}}
      onReply={async () => {}}
      onMarkRead={() => {}}
      onMarkUnread={() => {}}
      onMarkAllRead={() => {}}
      {...overrides}
    />,
  );

describe("IssuesTab live per-issue doing line", () => {
  it("renders a one-line live doing status directly on issue cards when agents are connected and omits it when disconnected", () => {
    const now = Date.now();
    const issue12 = makeIssue({
      number: 12,
      title: "Fix mobile checkout overlap",
      assigneeType: "human",
      assigneeLabel: "owner@example.com",
    });
    const locks: ProjectLock[] = [
      {
        projectId: "prj_1",
        scope: "issue:12",
        owner: "fix-ui",
        note: "Adjusting CTA padding",
        acquiredAt: now - 25_000,
        updatedAt: now - 10_000,
        expiresAt: now + 600_000,
      },
    ];
    const agents: ProjectAgent[] = [
      makeAgent({
        name: "fix-ui",
        role: "worker",
        issueNumber: 12,
        activityText: "Editing CheckoutForm.tsx",
      }),
    ];

    const connectedHtml = renderIssues({
      issues: [issue12],
      locks,
      agents,
    });
    expect(connectedHtml).toContain('data-live-activity="issue"');
    expect(connectedHtml).toContain(
      "Adjusting CTA padding · Editing CheckoutForm.tsx",
    );
    expect(connectedHtml).toContain("fix-ui");

    // When disconnected (empty live arrays), live doing line disappears completely
    const disconnectedHtml = renderIssues({
      issues: [issue12],
      runs: [],
      locks: [],
      agents: [],
    });
    expect(disconnectedHtml).not.toContain('data-live-activity="issue"');
    expect(disconnectedHtml).not.toContain("Adjusting CTA padding");
    expect(disconnectedHtml).not.toContain("Editing CheckoutForm.tsx");
  });

  it("renders the live doing bar on issue detail and on active sub-issues", () => {
    const now = Date.now();
    const parent = makeIssue({
      number: 5,
      title: "Grow signups to 100/week",
      assigneeType: "bot",
      assigneeLabel: "claire",
    });
    const child = makeIssue({
      number: 6,
      parentIssueId: parent.id,
      title: "Ship interactive pricing calculator",
      assigneeType: "bot",
      assigneeLabel: "explore-1",
    });
    const runs: AgentRun[] = [
      {
        id: "run_5",
        projectId: "prj_1",
        agentName: "claire",
        role: "worker",
        issueId: parent.id,
        issueNumber: 5,
        status: "running",
        currentStep: "Reviewing weekly funnel numbers",
        conversationsLink: null,
        startedAt: now - 30_000,
        updatedAt: now - 3_000,
        finishedAt: null,
      },
    ];
    const agents: ProjectAgent[] = [
      makeAgent({
        name: "explore-1",
        role: "worker",
        issueNumber: 6,
        activityText: "Running vitest",
      }),
    ];

    const detailHtml = renderIssues({
      issues: [parent, child],
      runs,
      agents,
      selectedIssueNumber: 5,
    });
    expect(detailHtml).toContain('data-live-activity="issue-detail"');
    expect(detailHtml).toContain("Reviewing weekly funnel numbers");
    expect(detailHtml).toContain('data-live-activity="issue"');
    expect(detailHtml).toContain("Running vitest");
    expect(detailHtml).toContain("explore-1");
  });
});

describe("IssuesTab issue view project name", () => {
  it("displays the project name in the single-issue view header for both mobile and desktop", () => {
    const issue = makeIssue({
      number: 7,
      title: "Tighten onboarding copy",
    });

    const html = renderIssues({
      projectName: "Find Scene",
      issues: [issue],
      selectedIssueNumber: 7,
      onOpenProject: () => {},
    });

    // Rendered in both mobile (sm:hidden) and desktop (hidden sm:flex) top bars
    const matches = html.match(/Find Scene/g) ?? [];
    expect(matches.length).toBeGreaterThanOrEqual(2);
    expect(html).toContain('title="Open Find Scene"');
  });

  it("renders a non-interactive project name pill when onOpenProject is omitted and sets RTL dir for Hebrew names", () => {
    const issue = makeIssue({
      number: 9,
      title: "Fix Hebrew layout",
    });

    const html = renderIssues({
      projectName: "פרויקט בדיקה",
      issues: [issue],
      selectedIssueNumber: 9,
    });

    expect(html).toContain("פרויקט בדיקה");
    expect(html).toContain('dir="rtl"');
    expect(html).not.toContain('title="Open פרויקט בדיקה"');
  });

  it("displays subscribed followers in the issue header when agents are following an issue", () => {
    const issue = makeIssue({
      number: 11,
      title: "Coordinate Meta ads and WhatsApp",
      assigneeType: "bot",
      assigneeLabel: "muse",
      subscribers: ["muse", "instinct"],
    });

    const html = renderIssues({
      issues: [issue],
      selectedIssueNumber: 11,
    });

    expect(html).toContain('data-issue-followers="muse,instinct"');
    expect(html).toContain("following:");
    expect(html).toContain("@muse, @instinct");
  });

  it("does not clutter the issues list view with redundant project name pills", () => {
    const issue = makeIssue({
      number: 3,
      title: "Investigate churn",
    });

    const listHtml = renderIssues({
      projectName: "Find Scene",
      issues: [issue],
      selectedIssueNumber: null,
      onOpenProject: () => {},
    });

    expect(listHtml).not.toContain("Find Scene");
  });

  it("omits any separate Experiments tab and renders experiment issues as regular issues with optional tags", () => {
    const now = Date.now();
    const expIssue = makeIssue({
      number: 14,
      kind: "experiment",
      tagLabel: "experiment",
      tagColor: "violet",
      title: "Test new pricing headline",
      experiment: {
        hypothesis: "Clearer pricing lifts upgrades",
        lever: "pricing",
        blastRadius: "auto",
        cheapestTest: "Swap headline for 3 days",
        winCriteria: "+10% upgrades",
        killCriteria: "flat after 3 days",
        evalAt: now + 86_400_000,
        verdict: "running",
      },
    });

    const listHtml = renderIssues({
      issues: [expIssue],
      selectedIssueNumber: null,
    });
    expect(listHtml).not.toContain(">Experiments<");
    expect(listHtml).toContain("Assigned to you");
    expect(listHtml).toContain("All open");
    expect(listHtml).toContain("Closed");
    expect(listHtml).toContain("Test new pricing headline");
    expect(listHtml).toContain(">experiment<");
    expect(listHtml).not.toContain("Eval in");

    const detailHtml = renderIssues({
      issues: [expIssue],
      selectedIssueNumber: 14,
    });
    expect(detailHtml).toContain("Test new pricing headline");
    expect(detailHtml).toContain(">experiment<");
    expect(detailHtml).not.toContain("Win criteria");
    expect(detailHtml).not.toContain("Kill criteria");
  });
});
