import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DocumentPane,
  getKnowledgeBaseSubPages,
} from "../src/components/DocumentPane";
import { parseDocGraph } from "../src/lib/docGraph";
import type {
  AgentRun,
  DocVersion,
  Issue,
  ProjectAgent,
  ProjectLock,
} from "../src/types";

const NOW = 1_750_000_000_000;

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
  createdAt: NOW - 10_000,
  updatedAt: NOW - 5_000,
  closedAt: null,
  comments: [],
  ...overrides,
});

const makeVersion = (content: string, version = 1): DocVersion => ({
  id: `ver_${version}`,
  projectId: "prj_1",
  version,
  content,
  commitMessage: "Update status",
  author: "claire",
  reason: null,
  issueNumber: null,
  createdAt: NOW - 1_000,
});

const MULTI_PAGE_DOC = `# Acme Status

Checkout conversion is up 12% this week.

## Focus

- Ship onboarding copy experiment

---

# Goals

- Reach 100 paid customers

---

# Strategy

- Focus on organic search and onboarding conversion
`;

const SINGLE_PAGE_DOC = `# Acme Status

Everything is green.

## Focus

- Keep latency under 100ms
`;

const renderPane = (overrides: Partial<Parameters<typeof DocumentPane>[0]> = {}) =>
  renderToStaticMarkup(
    <DocumentPane
      projectId="prj_1"
      projectSlug="acme"
      projectStatus="active"
      viewerEmail="owner@example.com"
      versions={[makeVersion(MULTI_PAGE_DOC)]}
      issues={[]}
      upcomingWakeups={[]}
      isClaireActive={false}
      now={NOW}
      isKilled={false}
      onStartChat={async () => {}}
      onOpenIssueNumber={() => {}}
      onWakeClaire={() => {}}
      {...overrides}
    />,
  );

describe("DocumentPane Status Page helpers", () => {
  it("extracts only non-home sub-pages for the knowledge base disclosure", () => {
    const graph = parseDocGraph(MULTI_PAGE_DOC, []);
    expect(getKnowledgeBaseSubPages(graph).map((p) => p.title)).toEqual([
      "Goals",
      "Strategy",
    ]);

    const singleGraph = parseDocGraph(SINGLE_PAGE_DOC, []);
    expect(getKnowledgeBaseSubPages(singleGraph)).toEqual([]);
  });
});

describe("DocumentPane Status Page rendering", () => {
  it("hides the top wiki switcher, Knowledge base links, and Shared footer on Status Home", () => {
    const html = renderPane();

    // No prominent top wiki Pages switcher
    expect(html).not.toContain("Browse wiki pages");
    // Status Page home omits redundant project name H1 and shows content directly
    expect(html).not.toContain("Acme Status");
    expect(html).toContain("Checkout conversion is up 12% this week.");
    // Active experiments strip is hidden when there are 0 open experiments
    expect(html).not.toContain("Active experiments");
    // Zero Knowledge base / wiki links, Search UI, or Shared files section on Dashboard
    expect(html).not.toContain("Knowledge base");
    expect(html).not.toContain("Reach 100 paid customers");
    expect(html).not.toContain("Search dashboard");
    expect(html).not.toContain("Search… (/)");
    expect(html).not.toContain("Shared");
    expect(html).not.toContain("Brand Voice");
    // No document version history button or version number noise in the toolbar
    expect(html).not.toContain("Version history");
  });

  it("strips trailing wiki-link rows/sections and disables clickable wiki links on Status Home while preserving them on sub-pages", () => {
    const docWithHomeWikiLinks = `# Acme Status

Checkout conversion is up 12%.

## Focus

- Improve [[Onboarding|new onboarding]] flow to hit [[Goals]]

[[Goals]] · [[Strategy]] · [[Constraints]] · [[Basics]]

## Pages

- [[Goals]] — Reach 100 paid customers
- [[Strategy]] — Organic search and onboarding

---

# Goals

- Reach 100 paid customers — see [[Strategy]]

---

# Strategy

- Focus on organic search and onboarding conversion
`;

    const homeHtml = renderPane({
      versions: [makeVersion(docWithHomeWikiLinks)],
    });

    // Inline wiki links are rendered as plain text (no clickable doc-link buttons)
    expect(homeHtml).toContain("Improve new onboarding flow to hit Goals");
    expect(homeHtml).not.toContain("Go to ");
    expect(homeHtml).not.toContain("Page not found:");
    // Trailing wiki nav row and ## Pages directory section are stripped
    expect(homeHtml).not.toContain("Constraints");
    expect(homeHtml).not.toContain("Basics");
    expect(homeHtml).not.toContain("## Pages");
    expect(homeHtml).not.toContain("Reach 100 paid customers");
    expect(homeHtml).not.toContain("Knowledge base");

    // Sub-pages still resolve clickable wiki links normally
    const subPageHtml = renderPane({
      versions: [makeVersion(docWithHomeWikiLinks)],
      activePageId: "goals",
    });
    expect(subPageHtml).toContain("Back to Dashboard");
    expect(subPageHtml).toContain("Go to Strategy");
  });

  it("renders Claire's Status Home freely with NO injected Active experiments strip even when open experiment issues exist", () => {
    const autoExp = makeIssue({
      number: 4,
      kind: "experiment",
      status: "open",
      title: "Add social proof above pricing CTA",
      experiment: {
        hypothesis: "Showing customer count increases checkout starts by 15%",
        lever: "conversion",
        blastRadius: "auto",
        cheapestTest: "Add single badge line",
        winCriteria: "+15% starts",
        killCriteria: "<3% lift",
        evalAt: NOW + 6 * 3600_000,
        verdict: "running",
      },
    });
    const gatedExp = makeIssue({
      number: 7,
      kind: "experiment",
      status: "open",
      title: "Test $29/mo Pro tier",
      experiment: {
        hypothesis: "Higher anchor improves ARPU without hurting conversion",
        lever: "pricing",
        blastRadius: "gated",
        cheapestTest: "Run 7-day price test",
        winCriteria: "+20% ARPU",
        killCriteria: ">15% conversion drop",
        evalAt: NOW - 5_000,
        verdict: "running",
      },
    });

    const html = renderPane({ issues: [autoExp, gatedExp] });

    // Claire's own page renders cleanly without repeating the project name H1
    expect(html).not.toContain("Acme Status");
    expect(html).toContain("Checkout conversion is up 12% this week.");
    expect(html).toContain("Ship onboarding copy experiment");
    // No hardcoded Active experiments strip injected into Status Home
    expect(html).not.toContain("Active experiments");
    expect(html).not.toContain("Add social proof above pricing CTA");
    expect(html).not.toContain("Test $29/mo Pro tier");
    expect(html).not.toContain("Eval due");
  });

  it("renders a 1-click Back to Dashboard header pill when viewing a knowledge-base sub-page", () => {
    const html = renderPane({ activePageId: "strategy" });

    expect(html).toContain("Back to Dashboard");
    expect(html).toContain("Knowledge base");
    expect(html).toContain("Strategy");
    expect(html).toContain("Focus on organic search and onboarding conversion");
    expect(html).not.toContain("Active experiments");
  });

  it("omits Shared footer and Knowledge base on single-page Status docs", () => {
    const html = renderPane({
      versions: [makeVersion(SINGLE_PAGE_DOC)],
    });

    expect(html).not.toContain("Acme Status");
    expect(html).toContain("Everything is green.");
    expect(html).not.toContain("Knowledge base");
    expect(html).not.toContain("Active experiments");
    expect(html).not.toContain("Shared");
    expect(html).not.toContain("Happening now");
  });

  it("renders all live per-issue doing lines on Status Home only when connected agents are actively working", () => {
    const issue12 = makeIssue({
      number: 12,
      assigneeType: "bot",
      assigneeLabel: "claire",
      title: "Fix Stripe webhook retry",
    });
    const issue15 = makeIssue({
      number: 15,
      assigneeType: "bot",
      assigneeLabel: "explore-1",
      title: "Audit signup drop-off",
    });
    const locks: ProjectLock[] = [
      {
        projectId: "prj_1",
        scope: "issue:12",
        owner: "claire",
        note: "Testing retry backoff",
        acquiredAt: NOW - 45_000,
        updatedAt: NOW - 15_000,
        expiresAt: NOW + 600_000,
      },
    ];
    const agents: ProjectAgent[] = [
      {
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
        activityText: "Editing webhook.ts",
        activityUpdatedAt: NOW - 2_000,
        issueNumber: 12,
        lastErrorKind: null,
        lastErrorDetail: null,
        quota: null,
        desiredAction: "none",
        desiredModel: null,
        controlId: 0,
        ackedControlId: 0,
        createdAt: NOW - 60_000,
        updatedAt: NOW - 2_000,
      },
      {
        projectId: "prj_1",
        name: "explore-1",
        role: "worker",
        parentName: "claire",
        brief: "Audit signup drop-off",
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
        activityText: "Querying PostHog funnel",
        activityUpdatedAt: NOW - 5_000,
        issueNumber: 15,
        lastErrorKind: null,
        lastErrorDetail: null,
        quota: null,
        desiredAction: "none",
        desiredModel: null,
        controlId: 0,
        ackedControlId: 0,
        createdAt: NOW - 60_000,
        updatedAt: NOW - 5_000,
      },
    ];
    const runs: AgentRun[] = [];

    const activeHtml = renderPane({
      issues: [issue12, issue15],
      runs,
      locks,
      agents,
    });
    expect(activeHtml).toContain("Happening now");
    expect(activeHtml).toContain("2 active");
    expect(activeHtml).toContain("#12");
    expect(activeHtml).toContain("Fix Stripe webhook retry");
    expect(activeHtml).toContain("Testing retry backoff · Editing webhook.ts");
    expect(activeHtml).toContain("#15");
    expect(activeHtml).toContain("Audit signup drop-off");
    expect(activeHtml).toContain("Querying PostHog funnel");
    expect(activeHtml).toContain("explore-1");

    // When agents are disconnected (empty live arrays gated by connected watcher), section vanishes completely
    const disconnectedHtml = renderPane({
      issues: [issue12, issue15],
      runs: [],
      locks: [],
      agents: [],
    });
    expect(disconnectedHtml).not.toContain("Happening now");
    expect(disconnectedHtml).not.toContain("Testing retry backoff");
    expect(disconnectedHtml).not.toContain("Querying PostHog funnel");

    // Sub-pages stay clean and omit the Status Home live doing section
    const subPageHtml = renderPane({
      activePageId: "strategy",
      issues: [issue12, issue15],
      runs,
      locks,
      agents,
    });
    expect(subPageHtml).not.toContain("Happening now");
  });

  it("expands multi-widget dashboards into a responsive wide grid while keeping prose-only dashboards and sub-pages at standard reading width", () => {
    const dashboardDoc = `# Acme

\`\`\`widget
{"title":"MRR","value":"$2,400","delta":"+14%","chart":"none"}
\`\`\`

\`\`\`widget
{"title":"Active Teams","value":"38","delta":"+6%","chart":"none"}
\`\`\`

\`\`\`widget
{"title":"Daily Active Users","value":"142","chart":"line","series":[{"label":"Dec 1","value":100},{"label":"Dec 2","value":142}]}
\`\`\`

\`\`\`widget
{"title":"Conversion Funnel","value":"12%","chart":"funnel","series":[{"label":"Visit","value":1000},{"label":"Paid","value":120}]}
\`\`\`

\`\`\`widget
{"title":"Store Breakdown","value":"2 stores","chart":"table","columns":[{"key":"store","label":"Store"},{"key":"users","label":"Users"},{"key":"previews","label":"Previews"},{"key":"clicks","label":"Clicks"}],"rows":[{"store":"Alpha","users":40,"previews":80,"clicks":12}]}
\`\`\`

---

# Strategy

- Keep iterating on conversion
`;

    const wideHtml = renderPane({
      versions: [makeVersion(dashboardDoc)],
    });

    expect(wideHtml).toContain('data-dashboard-layout="wide"');
    expect(wideHtml).toContain("lg:max-w-6xl xl:max-w-7xl 2xl:max-w-[1600px]");
    expect(wideHtml).toContain('data-dashboard-grid="kpi"');
    expect(wideHtml).toContain('data-dashboard-grid="cards"');
    expect(wideHtml).toContain("lg:grid-cols-2");
    expect(wideHtml).toContain("col-span-full");
    expect(wideHtml).toContain("Daily Active Users");
    expect(wideHtml).toContain("Conversion Funnel");
    expect(wideHtml).toContain("Store Breakdown");

    // Prose-only dashboards stay at standard reading width
    const proseHtml = renderPane();
    expect(proseHtml).toContain('data-dashboard-layout="standard"');
    expect(proseHtml).not.toContain("lg:max-w-6xl");

    // Knowledge sub-pages always stay at standard reading width
    const subPageHtml = renderPane({
      versions: [makeVersion(dashboardDoc)],
      activePageId: "strategy",
    });
    expect(subPageHtml).toContain('data-dashboard-layout="standard"');
    expect(subPageHtml).not.toContain("lg:max-w-6xl");
  });
});
