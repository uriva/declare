import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { IssuesTab } from "../src/components/IssuesTab";
import { LiveActivityBadge } from "../src/components/LiveActivityBadge";
import type { AgentRun, Issue, LedgerEvent } from "../src/types";

const NOW = 1_750_000_000_000;

const makeIssue = (overrides: Partial<Issue> & { number: number }): Issue => ({
  id: `iss_${overrides.number}`,
  projectId: "prj_demo",
  title: `Synthetic Issue #${overrides.number}`,
  body: "Issue details",
  kind: "goal_blocker",
  status: "open",
  assigneeType: "bot",
  assigneeLabel: "claire",
  workerBotId: null,
  workerConversationsLink: null,
  parentIssueId: null,
  docExcerpt: null,
  proposedDocEdit: null,
  closureReceipt: null,
  lastCheckedAt: null,
  nextWakeAt: null,
  createdAt: NOW - 10_000,
  updatedAt: NOW - 5_000,
  closedAt: null,
  comments: [],
  ...overrides,
});

const renderIssuesTab = (issues: Issue[], viewerEmail = "owner@example.com") =>
  renderToStaticMarkup(
    <IssuesTab
      projectId="prj_demo"
      projectSlug="demo-project"
      projectName="Demo Project"
      latestDoc="# Demo Status"
      versions={[]}
      issues={issues}
      viewerEmail={viewerEmail}
      selectedIssueNumber={null}
      onSelectIssueNumber={() => {}}
      onCopyLink={() => {}}
      onReply={async () => {}}
      onMarkRead={() => {}}
      onMarkUnread={() => {}}
      onMarkAllRead={() => {}}
    />,
  );

const makeActiveRun = (): AgentRun => ({
  id: "run_1",
  projectId: "prj_demo",
  agentName: "claire",
  role: "claire",
  issueId: null,
  issueNumber: null,
  status: "running",
  currentStep: "Investigating open tasks",
  conversationsLink: null,
  startedAt: Date.now() - 45_000,
  updatedAt: Date.now() - 1_000,
  finishedAt: null,
});

const makeEvent = (): LedgerEvent => ({
  id: "evt_1",
  projectId: "prj_demo",
  actor: "claire",
  action: "doc.updated",
  summary: "Updated project status",
  targetType: null,
  targetId: null,
  causeEventId: null,
  metadata: null,
  timestamp: Date.now() - 15_000,
});

const renderBadge = (
  overrides: Partial<Parameters<typeof LiveActivityBadge>[0]> = {},
) =>
  renderToStaticMarkup(
    <LiveActivityBadge
      runs={[makeActiveRun()]}
      locks={[]}
      events={[makeEvent()]}
      onOpenIssueNumber={() => {}}
      onOpenEvent={() => {}}
      onOpenLog={() => {}}
      onOpenSwarm={() => {}}
      {...overrides}
    />,
  );

describe("IssuesTab smart default filter", () => {
  it("shows open agent issues immediately when none are assigned to the viewer", () => {
    const html = renderIssuesTab([
      makeIssue({ number: 1, title: "Agent task alpha", assigneeType: "bot" }),
      makeIssue({ number: 2, title: "Agent task beta", assigneeType: "bot" }),
    ]);

    expect(html).toContain("Agent task alpha");
    expect(html).toContain("Agent task beta");
    expect(html).not.toContain("Nothing assigned to you.");
    expect(html).toMatch(/aria-pressed="false"[^>]*>[^]*?Assigned to you/);
    expect(html).toMatch(/aria-pressed="true"[^>]*>[^]*?All open/);
  });

  it("defaults to 'Assigned to you' when the viewer has open assigned issues", () => {
    const html = renderIssuesTab([
      makeIssue({
        number: 1,
        title: "Needs owner decision",
        assigneeType: "human",
        assigneeLabel: "owner@example.com",
      }),
      makeIssue({ number: 2, title: "Agent background work", assigneeType: "bot" }),
    ]);

    expect(html).toContain("Needs owner decision");
    expect(html).not.toContain("Agent background work");
    expect(html).toMatch(/aria-pressed="true"[^>]*>[^]*?Assigned to you/);
    expect(html).toMatch(/aria-pressed="false"[^>]*>[^]*?All open/);
  });

  it("keeps 'Assigned to you' active when there are zero open issues", () => {
    const html = renderIssuesTab([]);

    expect(html).toContain("Nothing assigned to you.");
    expect(html).toMatch(/aria-pressed="true"[^>]*>[^]*?Assigned to you/);
  });
});

describe("LiveActivityBadge view-aware navigation & toggle state", () => {
  it("exposes clear closed and open visual toggle states on the trigger button", () => {
    const closedHtml = renderBadge({ defaultOpen: false });
    expect(closedHtml).toContain('aria-expanded="false"');
    expect(closedHtml).toContain('data-state="closed"');
    expect(closedHtml).not.toContain('role="dialog"');

    const openHtml = renderBadge({ defaultOpen: true });
    expect(openHtml).toContain('aria-expanded="true"');
    expect(openHtml).toContain('data-state="open"');
    expect(openHtml).toContain("rotate-180");
    expect(openHtml).toContain('role="dialog"');
  });

  it("renders both Swarm and Full log links when outside the Log tab", () => {
    const html = renderBadge({ defaultOpen: true, activeLogView: null });

    expect(html).toContain("Swarm →");
    expect(html).toContain("Full log →");
    expect(html).not.toContain("On Activity log");
    expect(html).not.toContain("On Swarm");
  });

  it("replaces dead Full log button with an On Activity log indicator while on /log Events and keeps Swarm →", () => {
    const html = renderBadge({ defaultOpen: true, activeLogView: "events" });

    expect(html).toContain("On Activity log");
    expect(html).toContain('aria-current="page"');
    expect(html).not.toContain("Full log →");
    expect(html).toContain("Swarm →");
  });

  it("replaces dead Swarm button with an On Swarm indicator while on /log Swarm and keeps Full log →", () => {
    const html = renderBadge({ defaultOpen: true, activeLogView: "swarm" });

    expect(html).toContain("On Swarm");
    expect(html).toContain('aria-current="page"');
    expect(html).not.toContain("Swarm →");
    expect(html).toContain("Full log →");
  });
});
