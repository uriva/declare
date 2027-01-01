import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AssignedIssuesPage } from "../src/components/AssignedIssuesPage";
import { DocumentSideHighlights } from "../src/components/DocumentSideHighlights";
import { HighlightsFeed } from "../src/components/HighlightsFeed";
import type {
  CrossProjectLiveLine,
  HighlightFeedItem,
  ProjectSummary,
} from "../src/types";

const NOW = 1_750_000_000_000;

const makeFeedItem = (
  overrides: Partial<HighlightFeedItem> & { id: string },
): HighlightFeedItem => ({
  type: "highlight",
  source: "explicit",
  kind: "update",
  badge: "Update",
  projectId: "prj_alpha",
  projectSlug: "alpha",
  projectName: "Alpha App",
  timestamp: NOW - 300_000,
  author: "claire",
  title: "Headline",
  tldr: "Shipped clean onboarding updates.",
  isSeen: false,
  seenAt: null,
  ...overrides,
});

const makeLiveLine = (
  overrides: Partial<CrossProjectLiveLine> & { id: string },
): CrossProjectLiveLine => ({
  projectId: "prj_alpha",
  projectSlug: "alpha",
  projectName: "Alpha App",
  issueNumber: 12,
  issueTitle: "Fix Stripe webhook retry",
  agentName: "claire",
  doingLine: "Testing retry backoff",
  startedAt: NOW - 45_000,
  updatedAt: NOW - 3_000,
  ...overrides,
});

const makeProjectSummary = (
  overrides: Partial<ProjectSummary> & { id: string; slug: string; name: string },
): ProjectSummary => ({
  ownerEmail: "owner@example.com",
  status: "active",
  repoSlug: null,
  githubWebhookSecret: "wh",
  claireBotId: null,
  claireChatLink: null,
  claireConversationsLink: null,
  claireViewChatGroupId: null,
  maxOpenIssues: 10,
  maxHumanIssues: 3,
  createdAt: NOW - 10_000_000,
  updatedAt: NOW - 100_000,
  latestVersion: 3,
  openIssuesCount: 2,
  humanIssuesCount: 0,
  unreadIssuesCount: 0,
  viewerRole: "admin",
  ...overrides,
});

describe("HighlightsFeed clean feed layout & seen archive", () => {
  const sampleItems: HighlightFeedItem[] = [
    makeFeedItem({
      id: "hl:1",
      projectId: "prj_alpha",
      projectName: "Alpha App",
      kind: "highlight",
      badge: "Highlight",
      author: "claire",
      tldr: "Proved referral thesis: 38% of upgrades came from shared links.",
      issueNumber: 3,
      metric: {
        label: "Paid conversion",
        before: "2.1%",
        after: "4.8%",
        delta: "+2.7pp",
        goodDirection: "up",
      },
      linkUrl: "https://example.com/report",
      linkLabel: "Full report",
      isSeen: false,
    }),
    makeFeedItem({
      id: "hl:2",
      projectId: "prj_beta",
      projectSlug: "beta",
      projectName: "Beta Engine",
      kind: "change",
      badge: "Major change",
      author: "owner@example.com",
      tldr: "Switched billing cadence to monthly.",
      docVersion: 4,
      isSeen: true,
      seenAt: NOW - 60_000,
    }),
  ];

  it("shows only unseen posts in the main feed with project name pill, no avatar, no seen buttons, and a link to the seen archive", () => {
    const html = renderToStaticMarkup(
      <HighlightsFeed
        mode="unified"
        items={sampleItems}
        onDiscussInChat={() => {}}
        onMarkSeen={() => {}}
      />,
    );

    // Unseen item rendered with project name, badge, metric, external link, issue target, and Chat button
    expect(html).toContain('data-feed-section="fresh"');
    expect(html).toContain("Alpha App");
    expect(html).toContain("Proved referral thesis");
    expect(html).toContain("Paid conversion");
    expect(html).toContain("2.1%");
    expect(html).toContain("4.8%");
    expect(html).toContain("+2.7pp");
    expect(html).toContain("Full report");
    expect(html).toContain("#3");
    expect(html).toContain("Discuss this highlight in Chat");

    // No circular monogram avatar, no @claire noise, no seen/unseen button clutter
    expect(html).not.toContain(">AA<");
    expect(html).not.toContain("@claire");
    expect(html).not.toContain("Mark seen");
    expect(html).not.toContain("Mark all seen");
    expect(html).not.toContain("Move seen below");
    expect(html).not.toContain("Mark unseen");

    // Seen items are removed from the main feed, accessible via Seen archive link
    expect(html).not.toContain("Switched billing cadence");
    expect(html).toContain("Seen archive (1)");
  });

  it("shows calm all-caught-up state with seen archive link when every highlight has been seen", () => {
    const html = renderToStaticMarkup(
      <HighlightsFeed
        mode="unified"
        items={[
          makeFeedItem({
            id: "hl:seen1",
            tldr: "Already read update.",
            isSeen: true,
            seenAt: NOW - 10_000,
          }),
        ]}
        onMarkSeen={() => {}}
      />,
    );

    expect(html).toContain('data-feed-section="caught-up"');
    expect(html).toContain("All caught up.");
    expect(html).toContain("Seen archive (1)");
    expect(html).not.toContain("Already read update.");
    expect(html).not.toContain("Mark unseen");
  });

  it("renders seen highlights inside the seen archive view without seen/unseen buttons", () => {
    const html = renderToStaticMarkup(
      <HighlightsFeed
        mode="unified"
        items={sampleItems}
        initialShowArchive
        onMarkSeen={() => {}}
      />,
    );

    expect(html).toContain('data-feed-section="archive"');
    expect(html).toContain("Back to feed (1 new)");
    expect(html).toContain("Seen archive · 1");
    expect(html).toContain("Beta Engine");
    expect(html).toContain("Switched billing cadence");
    expect(html).toContain("@owner");
    expect(html).toContain("Chat");
    expect(html).not.toContain("Log");
    expect(html).not.toContain("v4");
    expect(html).not.toContain("Proved referral thesis");
    expect(html).not.toContain("Mark unseen");
    expect(html).not.toContain("Mark seen");
    expect(html).not.toContain(">BE<");
  });
});

describe("AssignedIssuesPage cross-project Happening now", () => {
  const projects = [
    makeProjectSummary({ id: "prj_alpha", slug: "alpha", name: "Alpha App" }),
    makeProjectSummary({ id: "prj_beta", slug: "beta", name: "Beta Engine" }),
  ];

  const liveActivity: CrossProjectLiveLine[] = [
    makeLiveLine({
      id: "prj_alpha:issue:12",
      projectId: "prj_alpha",
      projectSlug: "alpha",
      projectName: "Alpha App",
      issueNumber: 12,
      issueTitle: "Fix Stripe webhook retry",
      doingLine: "Testing retry backoff",
    }),
    makeLiveLine({
      id: "prj_beta:issue:7",
      projectId: "prj_beta",
      projectSlug: "beta",
      projectName: "Beta Engine",
      issueNumber: 7,
      issueTitle: "Audit signup funnel",
      agentName: "worker-1",
      doingLine: "Querying PostHog funnel",
    }),
  ];

  it("shows all cross-project Happening now lines across highlights, issues, and projects views", () => {
    for (const view of ["highlights", "issues", "projects"] as const) {
      const html = renderToStaticMarkup(
        <AssignedIssuesPage
          view={view}
          onViewChange={() => {}}
          feedItems={[makeFeedItem({ id: "hl:1", isSeen: false })]}
          liveActivity={liveActivity}
          issues={[]}
          projects={projects}
          projectsCount={2}
          activeProjectsCount={2}
          shortcutLabel="⌘K"
          onOpenIssue={() => {}}
          onOpenProject={() => {}}
          onCopyLink={() => {}}
          onMarkAllRead={() => {}}
          onNewProject={() => {}}
          onOpenBroadcast={() => {}}
        />,
      );

      expect(html).toContain("Happening now");
      expect(html).toContain("2 active · 2 projects");
      expect(html).toContain("Alpha App");
      expect(html).toContain("#12");
      expect(html).toContain("Testing retry backoff");
      expect(html).toContain("Beta Engine");
      expect(html).toContain("#7");
      expect(html).toContain("Querying PostHog funnel");
      expect(html).toContain("worker-1");
    }
  });

  it("hides Happening now completely when no agents are active", () => {
    const html = renderToStaticMarkup(
      <AssignedIssuesPage
        view="highlights"
        onViewChange={() => {}}
        feedItems={[]}
        liveActivity={[]}
        issues={[]}
        projects={projects}
        projectsCount={2}
        activeProjectsCount={2}
        shortcutLabel="⌘K"
        onOpenIssue={() => {}}
        onOpenProject={() => {}}
        onCopyLink={() => {}}
        onMarkAllRead={() => {}}
        onNewProject={() => {}}
        onOpenBroadcast={() => {}}
      />,
    );

    expect(html).not.toContain("Happening now");
  });
});

describe("Per-project Feed (DocumentSideHighlights split & mobile full variants)", () => {
  it("renders per-project unseen feed items, moves seen items to archive, and omits redundant project pill", () => {
    const items: HighlightFeedItem[] = [
      makeFeedItem({
        id: "hl:proj_new",
        projectId: "prj_alpha",
        projectName: "Alpha App",
        tldr: "Shipped faster checkout retry logic.",
        issueNumber: 19,
        isSeen: false,
      }),
      makeFeedItem({
        id: "hl:proj_seen",
        projectId: "prj_alpha",
        projectName: "Alpha App",
        tldr: "Seen in cross-project view earlier.",
        docVersion: 5,
        isSeen: true,
        seenAt: NOW - 30_000,
      }),
    ];

    const splitHtml = renderToStaticMarkup(
      <DocumentSideHighlights
        projectId="prj_alpha"
        variant="split"
        runs={[]}
        items={items}
        projectStatus="active"
        nextWakeup={null}
        onOpenItem={() => {}}
        onOpenIssueNumber={() => {}}
        onMarkSeen={() => {}}
      />,
    );

    expect(splitHtml).toContain("Feed");
    expect(splitHtml).toContain("1 new");
    expect(splitHtml).toContain("Shipped faster checkout retry logic.");
    expect(splitHtml).toContain("#19");
    expect(splitHtml).not.toContain("Seen in cross-project view earlier.");
    expect(splitHtml).toContain("Seen archive (1)");
    expect(splitHtml).not.toContain("Alpha App");

    const fullHtml = renderToStaticMarkup(
      <DocumentSideHighlights
        projectId="prj_alpha"
        variant="full"
        runs={[]}
        items={[items[1]]}
        projectStatus="active"
        nextWakeup={null}
        onOpenItem={() => {}}
        onOpenIssueNumber={() => {}}
        onMarkSeen={() => {}}
      />,
    );

    expect(fullHtml).toContain('data-feed-section="caught-up"');
    expect(fullHtml).toContain("All caught up.");
    expect(fullHtml).toContain("Seen archive (1)");
  });
});
