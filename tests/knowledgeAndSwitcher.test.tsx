import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { KnowledgePane } from "../src/components/KnowledgePane";
import { ProjectSwitcher } from "../src/components/ProjectSwitcher";
import type { DocVersion, ProjectSummary, SharedFile } from "../src/types";

const NOW = 1_750_000_000_000;

const makeVersion = (content: string, version = 1): DocVersion => ({
  id: `ver_${version}`,
  projectId: "prj_1",
  version,
  content,
  commitMessage: "Update doc",
  author: "claire",
  reason: null,
  issueNumber: null,
  createdAt: NOW - 1_000,
});

const makeProject = (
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
  createdAt: NOW - 10_000,
  updatedAt: NOW - 5_000,
  latestVersion: 2,
  openIssuesCount: 0,
  humanIssuesCount: 0,
  unreadIssuesCount: 0,
  viewerRole: "admin",
  ...overrides,
});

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

const MULTI_PAGE_DOC = `# Acme

Dashboard home content that should not appear in Knowledge.

---

# Goals

- Reach 100 paid customers — see [[Strategy]]

---

# Strategy

- Focus on organic search and onboarding conversion
`;

const SINGLE_PAGE_DOC = `# Acme

Live metrics only.
`;

describe("KnowledgePane", () => {
  it("renders sub-page pills, defaults to the first sub-page without rendering Dashboard home, and preserves Shared footer", () => {
    const html = renderToStaticMarkup(
      <KnowledgePane
        projectId="prj_1"
        projectSlug="acme"
        viewerEmail="owner@example.com"
        versions={[makeVersion(MULTI_PAGE_DOC)]}
        issues={[]}
        sharedFiles={[SHARED_FILE]}
        onOpenIssueNumber={() => {}}
      />,
    );

    expect(html).toContain('aria-label="Knowledge pages"');
    expect(html).toContain("Goals");
    expect(html).toContain("Strategy");
    expect(html).toContain("Reach 100 paid customers");
    expect(html).toContain("Go to Strategy");
    expect(html).not.toContain("Dashboard home content that should not appear");
    expect(html).toContain("Shared");
    expect(html).toContain("Brand Voice");
  });

  it("renders the requested activePageId when provided", () => {
    const html = renderToStaticMarkup(
      <KnowledgePane
        projectId="prj_1"
        projectSlug="acme"
        viewerEmail="owner@example.com"
        versions={[makeVersion(MULTI_PAGE_DOC)]}
        issues={[]}
        activePageId="strategy"
        onOpenIssueNumber={() => {}}
      />,
    );

    expect(html).toContain("Focus on organic search and onboarding conversion");
    expect(html).not.toContain("Dashboard home content that should not appear");
    expect(html).not.toContain("Reach 100 paid customers");
  });

  it("renders a calm empty state for single-page documents", () => {
    const html = renderToStaticMarkup(
      <KnowledgePane
        projectId="prj_1"
        projectSlug="acme"
        viewerEmail="owner@example.com"
        versions={[makeVersion(SINGLE_PAGE_DOC)]}
        issues={[]}
        onOpenIssueNumber={() => {}}
      />,
    );

    expect(html).toContain("No knowledge pages yet.");
    expect(html).not.toContain("Live metrics only.");
  });
});

describe("ProjectSwitcher", () => {
  const projects = [
    makeProject({ id: "prj_1", slug: "alpha", name: "Alpha", unreadIssuesCount: 2 }),
    makeProject({ id: "prj_2", slug: "beta", name: "Beta", status: "paused" }),
  ];

  it("renders a minimal trigger button and padded listbox menu when open", () => {
    const html = renderToStaticMarkup(
      <ProjectSwitcher
        projects={projects}
        selectedId="prj_1"
        isCrossProjectView={false}
        initialOpen
        onSelectProject={() => {}}
        onSelectAllProjects={() => {}}
      />,
    );

    const triggerMatch = html.match(/<button[^>]*aria-label="Select project"[^>]*>/);
    expect(triggerMatch).not.toBeNull();
    expect(triggerMatch?.[0]).not.toContain("-mx-");
    expect(html).toContain('aria-label="Select project"');
    expect(html).toContain('aria-haspopup="listbox"');
    expect(html).toContain('role="listbox"');
    const listboxMatch = html.match(/<div[^>]*role="listbox"[^>]*>/);
    expect(listboxMatch).not.toBeNull();
    expect(listboxMatch?.[0]).toContain("w-max");
    expect(listboxMatch?.[0]).not.toContain("w-64");
    expect(html).toContain("All projects");
    expect(html).toContain("Alpha");
    expect(html).toContain("Beta");
    expect(html).toContain("paused");
    expect(html).toContain("px-3 py-2");
    expect(html).toContain("bg-blue-500");
  });

  it("renders a calm empty row when there are no projects", () => {
    const html = renderToStaticMarkup(
      <ProjectSwitcher
        projects={[]}
        selectedId={null}
        isCrossProjectView={false}
        initialOpen
        onSelectProject={() => {}}
        onSelectAllProjects={() => {}}
      />,
    );

    expect(html).toContain("no projects");
    expect(html).toContain("No projects");
  });
});
