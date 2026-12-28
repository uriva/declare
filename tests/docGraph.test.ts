import { describe, expect, it } from "vitest";
import {
  extractWikiLinks,
  isStarterDocContent,
  parseDocGraph,
  replaceDocPageMarkdown,
  resolveDocPage,
  rewriteWikiLinks,
  searchDocGraph,
  stripStatusWikiLinks,
} from "../src/lib/docGraph";
import type { Issue } from "../src/types";

const makeIssue = (overrides: Partial<Issue> = {}): Issue => ({
  id: "iss_1",
  projectId: "prj_1",
  number: 1,
  title: "Test issue",
  body: "Details",
  kind: "goal_blocker",
  status: "open",
  assigneeType: "human",
  assigneeLabel: "owner@example.com",
  workerBotId: null,
  workerConversationsLink: null,
  docExcerpt: null,
  parentIssueId: null,
  proposedDocEdit: null,
  closureReceipt: null,
  lastCheckedAt: null,
  createdAt: 1000,
  updatedAt: 1000,
  closedAt: null,
  nextWakeAt: null,
  comments: [],
  ...overrides,
});

const AGENT_FOMO_MULTI = `# acme-app

Nightlife, underground party, and cultural events concierge — winning Berlin first while keeping Israel running.

- [[Basics]] — links, pricing, and stack
- [[Goals]] — winning Berlin and growing paid signups
- [[Rules]] — staying focused on Berlin

---

# Basics

- **Web App:** https://acme.example.com (email and WhatsApp event alerts)
- **GitHub:** https://github.com/acme/demo-app
- **Pricing:** Consumer Pro (\`$5/mo\` or \`$9\` 30-day pass) and \`$50\` promoter ad packages
- **Analytics:** PostHog (Project \`52103\`, \`https://us.posthog.com\`)

## Notes

Normal subheadings stay inside the Basics page.

---

# Goals

- Become the go-to nightlife and cultural events concierge for Berlin locals, expats, and visitors (see [[Basics]]).
- Berlin weekly active users grow month over month while respecting [[Rules]].
- Convert at least 5% of started Stripe checkouts into paid subscriptions.

---

# Rules

- Do not expand to or dilute spend across other cities until [[Goals|Berlin is won]].
- Continue maintaining and monetizing Israel as a secondary effort while keeping growth focused on [[Goals]].
`;

describe("parseDocGraph (multi-doc Markdown)", () => {
  it("splits separate docs by --- and # Headline, using the first headline as each page name", () => {
    const graph = parseDocGraph(AGENT_FOMO_MULTI, []);

    expect(graph.hasMultiplePages).toBe(true);
    expect(graph.pages.map((p) => p.title)).toEqual([
      "acme-app",
      "Basics",
      "Goals",
      "Rules",
    ]);
    expect(graph.pages.map((p) => p.id)).toEqual([
      "acme-app",
      "basics",
      "goals",
      "rules",
    ]);
    expect(graph.homePage?.id).toBe("acme-app");
    expect(graph.pages[0].isHome).toBe(true);
    expect(graph.pages[1].isHome).toBe(false);

    // Subheadings and bold bullets remain raw Markdown inside the page — no synthetic nodes
    expect(graph.pages[1].bodyMarkdown).toContain("## Notes");
    expect(graph.pages[1].bodyMarkdown).toContain("- **Pricing:**");
    expect(graph.pages[1].bodyMarkdown).not.toMatch(/---\s*$/);
  });

  it("ignores # comments inside fenced code blocks and keeps inner --- rules intact", () => {
    const doc = `# Home

Intro paragraph.

---

# Setup

Run this script:

\`\`\`bash
# not a page heading
echo hello
\`\`\`

---

Still part of Setup because no # Headline follows the rule.
`;

    const graph = parseDocGraph(doc);
    expect(graph.pages.map((p) => p.title)).toEqual(["Home", "Setup"]);
    expect(graph.pages[1].bodyMarkdown).toContain("# not a page heading");
    expect(graph.pages[1].bodyMarkdown).toContain("Still part of Setup");
  });

  it("resolves [[Page]] and [[Page|Display]] links ONLY to pages and supports cyclic loops", () => {
    const graph = parseDocGraph(AGENT_FOMO_MULTI);

    const home = graph.pagesById["acme-app"];
    const goals = graph.pagesById["goals"];
    const rules = graph.pagesById["rules"];

    expect(home.links.map((l) => l.targetPageId)).toEqual([
      "basics",
      "goals",
      "rules",
    ]);
    expect(goals.links.map((l) => l.targetPageId)).toEqual(["basics", "rules"]);
    expect(rules.links).toEqual([
      {
        raw: "[[Goals|Berlin is won]]",
        targetLabel: "Goals",
        displayText: "Berlin is won",
        targetPageId: "goals",
      },
      {
        raw: "[[Goals]]",
        targetLabel: "Goals",
        displayText: "Goals",
        targetPageId: "goals",
      },
    ]);

    // Bold bullets and ## subheadings are NOT linkable pages
    expect(resolveDocPage(graph, "Pricing")).toBeNull();
    expect(resolveDocPage(graph, "Notes")).toBeNull();
    expect(resolveDocPage(graph, "goals")?.id).toBe("goals");
    expect(resolveDocPage(graph, "Acme App")?.id).toBe("acme-app");
  });

  it("handles 3-page cycles and ignores [[links]] inside code", () => {
    const doc = `# Alpha
Links to [[Beta]] and ignores \`[[Gamma]]\`.

---

# Beta
Links to [[Gamma]] and back to [[Alpha]].

---

# Gamma
Loops back to [[Alpha]].
`;

    const graph = parseDocGraph(doc);
    expect(graph.pagesById["alpha"].links.map((l) => l.targetPageId)).toEqual([
      "beta",
    ]);
    expect(graph.pagesById["beta"].links.map((l) => l.targetPageId)).toEqual([
      "gamma",
      "alpha",
    ]);
    expect(graph.pagesById["gamma"].links.map((l) => l.targetPageId)).toEqual([
      "alpha",
    ]);
  });

  it("attaches open issues to matching pages (including clause fallback) and ignores closed issues", () => {
    const issues: Issue[] = [
      makeIssue({
        id: "iss_8",
        number: 8,
        docExcerpt:
          "- **Berlin-Exclusive Traction:** Active paid acquisition spend is focused on Berlin, and Berlin weekly active users grow month over month.",
      }),
      makeIssue({
        id: "iss_closed",
        number: 9,
        status: "closed",
        docExcerpt: "Convert at least 5% of started Stripe checkouts",
      }),
    ];

    const graph = parseDocGraph(AGENT_FOMO_MULTI, issues);
    expect(graph.pagesById["basics"].issues).toHaveLength(0);
    expect(graph.pagesById["goals"].issues.map((i) => i.number)).toEqual([8]);
    expect(graph.pagesById["rules"].issues).toHaveLength(0);
  });

  it("treats single-headline documents as single-page (hasMultiplePages = false)", () => {
    const single = `# My Project

## Basics
- **URL:** https://example.com

## Goals
- Ship v1.
`;
    const graph = parseDocGraph(single);
    expect(graph.hasMultiplePages).toBe(false);
    expect(graph.pages).toHaveLength(1);
    expect(graph.pages[0].title).toBe("My Project");
  });

  it("searches across page titles, body content, multi-word queries, and issue numbers", () => {
    const issues: Issue[] = [
      makeIssue({
        id: "iss_12",
        number: 12,
        title: "Fix Stripe webhook latency",
        docExcerpt: "Convert at least 5% of started Stripe checkouts",
      }),
    ];

    const graph = parseDocGraph(AGENT_FOMO_MULTI, issues);

    const stripeRes = searchDocGraph(graph, "stripe");
    expect(stripeRes.matchCount).toBe(1);
    expect(stripeRes.matches[0].page.id).toBe("goals");

    const multiRes = searchDocGraph(graph, "posthog 52103");
    expect(multiRes.matchCount).toBe(1);
    expect(multiRes.matches[0].page.id).toBe("basics");

    const issueRes = searchDocGraph(graph, "#12");
    expect(issueRes.matchCount).toBe(1);
    expect(issueRes.matches[0].page.id).toBe("goals");
  });

  it("rewrites [[Target]] and [[Target|Display]] cleanly while preserving inline and fenced code", () => {
    const md =
      "See [[Goals]] and [[Basics|PostHog & Stripe]], but keep `[[Raw]]` and:\n```\n[[Fenced]]\n```";
    const rewritten = rewriteWikiLinks(md);

    expect(rewritten).toContain("[Goals](#doc-ref:Goals)");
    expect(rewritten).toContain("[PostHog & Stripe](#doc-ref:Basics)");
    expect(rewritten).toContain("`[[Raw]]`");
    expect(rewritten).toContain("```\n[[Fenced]]\n```");
    expect(extractWikiLinks(md).map((l) => l.targetLabel)).toEqual([
      "Goals",
      "Basics",
    ]);
  });

  it("detects empty or heading-only starter documents accurately", () => {
    expect(isStarterDocContent("")).toBe(true);
    expect(isStarterDocContent("   \n\n  ")).toBe(true);
    expect(isStarterDocContent("# My Project")).toBe(true);
    expect(isStarterDocContent("# My Project\n\n")).toBe(true);
    expect(isStarterDocContent("# My Project\r\n\r\n")).toBe(true);
    expect(isStarterDocContent("#")).toBe(true);
    expect(isStarterDocContent("# ")).toBe(true);

    expect(isStarterDocContent("# My Project\n\nBuild an app.")).toBe(false);
    expect(isStarterDocContent("Build an app.")).toBe(false);
    expect(isStarterDocContent("# My Project\n# Goals")).toBe(false);
  });

  it("tracks accurate page offsets, widgetCount, and splices single-page edits cleanly", () => {
    const doc = [
      "# Acme",
      "",
      "Short summary.",
      "",
      "```widget",
      '{"title":"Daily Active Users","value":"42"}',
      "```",
      "",
      "---",
      "",
      "# Goals",
      "",
      "- Grow daily users.",
      "",
      "---",
      "",
      "# Basics",
      "",
      "- URL: https://acme.example.com",
    ].join("\n");

    const graph = parseDocGraph(doc);
    expect(graph.pages[0].widgetCount).toBe(1);
    expect(graph.pages[1].widgetCount).toBe(0);
    expect(doc.slice(graph.pages[0].startOffset, graph.pages[0].endOffset)).toBe(
      graph.pages[0].rawMarkdown,
    );
    expect(doc.slice(graph.pages[1].startOffset, graph.pages[1].endOffset)).toBe(
      "# Goals\n\n- Grow daily users.",
    );

    const updated = replaceDocPageMarkdown(
      doc,
      1,
      "# Goals\n\n- Reach 100 daily users.\n- Stay profitable.",
    );
    const nextGraph = parseDocGraph(updated);
    expect(nextGraph.pages.map((p) => p.title)).toEqual([
      "Acme",
      "Goals",
      "Basics",
    ]);
    expect(nextGraph.pages[0].rawMarkdown).toBe(graph.pages[0].rawMarkdown);
    expect(nextGraph.pages[1].bodyMarkdown).toContain("Reach 100 daily users.");
    expect(nextGraph.pages[2].rawMarkdown).toBe(graph.pages[2].rawMarkdown);
  });

  it("strips standalone wiki-link nav rows, lists, and sections from Status Home while de-linking inline refs and preserving code", () => {
    const body = [
      "Checkout conversion is up 12%.",
      "",
      "## Focus",
      "",
      "- Ship [[Onboarding|new onboarding]] flow toward [[Goals]]",
      "- Keep `[[LiteralCode]]` intact",
      "",
      "```widget",
      "// title: Signups",
      "// ref: [[FencedWidgetRef]]",
      'main = () => ({ value: "42", chart: "none" })',
      "```",
      "",
      "---",
      "",
      "[[Goals]] · [[Strategy]] · [[Constraints]] · [[Basics]]",
      "",
      "**See also:** [[Pricing]], [[Funnel]]",
      "",
      "## Pages",
      "",
      "- [[Goals]] — revenue targets",
      "- [[Strategy]] — active bets",
      "",
      "## More",
      "",
      "- [[Basics]]",
      "- [[Constraints]]",
    ].join("\n");

    const cleaned = stripStatusWikiLinks(body);

    expect(cleaned).toContain("Checkout conversion is up 12%.");
    expect(cleaned).toContain("- Ship new onboarding flow toward Goals");
    expect(cleaned).toContain("- Keep `[[LiteralCode]]` intact");
    expect(cleaned).toContain("// ref: [[FencedWidgetRef]]");

    expect(cleaned).not.toContain("[[Goals]]");
    expect(cleaned).not.toContain("[[Strategy]]");
    expect(cleaned).not.toContain("[[Constraints]]");
    expect(cleaned).not.toContain("[[Basics]]");
    expect(cleaned).not.toContain("See also");
    expect(cleaned).not.toContain("## Pages");
    expect(cleaned).not.toContain("revenue targets");
    expect(cleaned).not.toContain("## More");
    expect(cleaned).not.toContain("---");
  });

  it("keeps ordinary headings intact when no wiki links were removed beneath them", () => {
    const body = [
      "All systems healthy.",
      "",
      "## Important to Know",
      "",
      "- Checkout webhook recovered cleanly.",
    ].join("\n");

    expect(stripStatusWikiLinks(body)).toBe(body);
  });
});
