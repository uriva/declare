import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DocumentPane,
  formatExperimentEvalCountdown,
  getActiveExperiments,
  getKnowledgeBaseSubPages,
} from "../src/components/DocumentPane";
import { parseDocGraph } from "../src/lib/docGraph";
import type { DocVersion, Issue, SharedFile } from "../src/types";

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

const SHARED_FILE: SharedFile = {
  id: "sf_1",
  ownerEmail: "owner@example.com",
  title: "Brand Voice",
  slug: "brand-voice",
  content: "# Brand Voice\nDirect and crisp.",
  version: 2,
  projectIds: ["prj_1"],
  createdAt: NOW - 100_000,
  updatedAt: NOW - 50_000,
};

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
  it("filters and sorts open experiment issues by soonest evalAt", () => {
    const expLater = makeIssue({
      number: 10,
      kind: "experiment",
      status: "open",
      experiment: {
        hypothesis: "Shorter headline lifts activation",
        lever: "activation",
        blastRadius: "auto",
        cheapestTest: "Ship A/B copy",
        winCriteria: "+10% activation",
        killCriteria: "<2% lift",
        evalAt: NOW + 48 * 3600_000,
        verdict: "running",
      },
    });
    const expSooner = makeIssue({
      number: 11,
      kind: "experiment",
      status: "open",
      experiment: {
        hypothesis: "Annual plan default lifts LTV",
        lever: "pricing",
        blastRadius: "gated",
        cheapestTest: "Default toggle to annual",
        winCriteria: "+15% revenue",
        killCriteria: "Drop in starts",
        evalAt: NOW + 3 * 3600_000,
        verdict: "running",
      },
    });
    const expClosed = makeIssue({
      number: 12,
      kind: "experiment",
      status: "closed",
      experiment: {
        hypothesis: "Old test",
        lever: "seo",
        blastRadius: "auto",
        cheapestTest: "Old",
        winCriteria: "Win",
        killCriteria: "Kill",
        evalAt: NOW - 1000,
        verdict: "scale",
      },
    });
    const nonExp = makeIssue({ number: 13, kind: "goal_blocker", status: "open" });

    const active = getActiveExperiments([expLater, expClosed, nonExp, expSooner]);
    expect(active.map((i) => i.number)).toEqual([11, 10]);
  });

  it("formats evalAt countdown labels cleanly", () => {
    expect(formatExperimentEvalCountdown(NOW - 1000, NOW)).toBe("Eval due");
    expect(formatExperimentEvalCountdown(NOW + 25 * 60_000, NOW)).toBe(
      "Eval in 25m",
    );
    expect(
      formatExperimentEvalCountdown(NOW + (5 * 60 + 30) * 60_000, NOW),
    ).toBe("Eval in 5h 30m");
    expect(formatExperimentEvalCountdown(NOW + 72 * 3600_000, NOW)).toBe(
      "Eval in 3d",
    );
  });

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
  it("hides the top wiki switcher and omits the bottom Knowledge base wiki links on Status Home", () => {
    const html = renderPane({ sharedFiles: [SHARED_FILE] });

    // No prominent top wiki Pages switcher
    expect(html).not.toContain("Browse wiki pages");
    // Status Page home content is shown
    expect(html).toContain("Acme Status");
    expect(html).toContain("Checkout conversion is up 12% this week.");
    // Active experiments strip is hidden when there are 0 open experiments
    expect(html).not.toContain("Active experiments");
    // Zero Knowledge base / wiki links section at the bottom of Status Home
    expect(html).not.toContain("Knowledge base");
    expect(html).not.toContain("Reach 100 paid customers");
    // Quiet Shared Files footer remains accessible when shared files exist
    expect(html).toContain("Shared");
    expect(html).toContain("Brand Voice");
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
    expect(subPageHtml).toContain("Back to Status");
    expect(subPageHtml).toContain("Go to Strategy");
  });

  it("renders the compact Active Experiments strip on Status Home when open experiments exist", () => {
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

    expect(html).toContain("Active experiments");
    expect(html).toContain("Add social proof above pricing CTA");
    expect(html).toContain(
      "Showing customer count increases checkout starts by 15%",
    );
    expect(html).toContain("conversion");
    expect(html).toContain("Auto");
    expect(html).toContain("Eval in 6h 0m");
    expect(html).toContain("Test $29/mo Pro tier");
    expect(html).toContain("pricing");
    expect(html).toContain("Gated");
    expect(html).toContain("Eval due");
    expect(html).toContain("/projects/acme/issues/4");
    expect(html).toContain("/projects/acme/issues/7");
  });

  it("renders a 1-click Back to Status header pill when viewing a knowledge-base sub-page", () => {
    const html = renderPane({ activePageId: "strategy" });

    expect(html).toContain("Back to Status");
    expect(html).toContain("Knowledge base");
    expect(html).toContain("Strategy");
    expect(html).toContain("Focus on organic search and onboarding conversion");
    expect(html).not.toContain("Active experiments");
  });

  it("omits Shared footer and Knowledge base on single-page Status docs without shared files", () => {
    const html = renderPane({
      versions: [makeVersion(SINGLE_PAGE_DOC)],
      sharedFiles: [],
    });

    expect(html).toContain("Acme Status");
    expect(html).not.toContain("Knowledge base");
    expect(html).not.toContain("Active experiments");
    expect(html).not.toContain("Shared");
  });
});
