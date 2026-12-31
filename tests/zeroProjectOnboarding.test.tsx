import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ConnectAgentModal } from "../src/components/ConnectAgentModal";
import { ProjectSwitcher } from "../src/components/ProjectSwitcher";
import type { Project, ProjectSummary } from "../src/types";

const NOW = 1_750_000_000_000;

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
  createdAt: NOW - 10_000,
  updatedAt: NOW - 5_000,
  latestVersion: 1,
  openIssuesCount: 0,
  humanIssuesCount: 0,
  unreadIssuesCount: 0,
  viewerRole: "admin",
  ...overrides,
});

const makeProject = (
  overrides: Partial<Project> & { id: string; slug: string; name: string },
): Project => ({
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
  ...overrides,
});

describe("ProjectSwitcher zero-project onboarding", () => {
  it("renders a clickable New project option instead of a dead-end empty row when onCreateProject is provided", () => {
    const html = renderToStaticMarkup(
      <ProjectSwitcher
        projects={[]}
        selectedId={null}
        isCrossProjectView={false}
        initialOpen
        onSelectProject={() => {}}
        onSelectAllProjects={() => {}}
        onCreateProject={() => {}}
      />,
    );

    expect(html).toContain("no projects");
    expect(html).toContain('role="option"');
    expect(html).toContain("New project");
    expect(html).not.toContain(">No projects<");
  });

  it("includes a New project footer option when projects exist and onCreateProject is provided", () => {
    const projects = [
      makeProjectSummary({ id: "prj_1", slug: "alpha", name: "Alpha" }),
    ];
    const html = renderToStaticMarkup(
      <ProjectSwitcher
        projects={projects}
        selectedId="prj_1"
        isCrossProjectView={false}
        initialOpen
        onSelectProject={() => {}}
        onSelectAllProjects={() => {}}
        onCreateProject={() => {}}
      />,
    );

    expect(html).toContain("All projects");
    expect(html).toContain("Alpha");
    expect(html).toContain("New project");
  });
});

describe("ConnectAgentModal zero-project & mobile guidance", () => {
  it("renders a top zero-project callout with Create your first project CTA and mobile-only laptop-handoff note when projectCount is 0", () => {
    const html = renderToStaticMarkup(
      <ConnectAgentModal
        project={null}
        projects={[]}
        projectCount={0}
        onCreateProject={() => {}}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );

    expect(html).toContain("Create a project first to run an agent");

    const calloutMatch = html.match(
      /<div[^>]*data-zero-project-callout[^>]*>([\s\S]*?)<\/div>/,
    );
    expect(calloutMatch).not.toBeNull();
    expect(html).toContain("Create your first project first");
    expect(html).toContain("Create your first project");

    const mobileNoteMatch = html.match(
      /<p[^>]*data-mobile-terminal-note[^>]*>([\s\S]*?)<\/p>/,
    );
    expect(mobileNoteMatch).not.toBeNull();
    expect(mobileNoteMatch?.[0]).toContain("sm:hidden");
    expect(mobileNoteMatch?.[1]).toContain("dcl");
    expect(mobileNoteMatch?.[1]).toContain("declare.uriv.me");
    expect(mobileNoteMatch?.[1]).toContain("laptop");
  });

  it("omits the zero-project callout when projects exist while keeping the unobtrusive mobile-only note", () => {
    const project = makeProject({ id: "prj_1", slug: "alpha", name: "Alpha" });
    const projects = [
      makeProjectSummary({ id: "prj_1", slug: "alpha", name: "Alpha" }),
    ];

    const html = renderToStaticMarkup(
      <ConnectAgentModal
        project={project}
        projects={projects}
        projectCount={1}
        onCreateProject={() => {}}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );

    expect(html).not.toContain("data-zero-project-callout");
    expect(html).not.toContain("Create your first project");
    expect(html).toContain("data-mobile-terminal-note");
    expect(html).toContain("sm:hidden");
  });

  it("keeps the zero-project callout and mobile note on orchestrator view and hides both on manage view", () => {
    const orchHtml = renderToStaticMarkup(
      <ConnectAgentModal
        project={null}
        projects={[]}
        projectCount={0}
        initialView="orchestrator"
        onCreateProject={() => {}}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    expect(orchHtml).toContain("data-zero-project-callout");
    expect(orchHtml).toContain("data-mobile-terminal-note");

    const manageHtml = renderToStaticMarkup(
      <ConnectAgentModal
        project={null}
        projects={[]}
        projectCount={0}
        initialView="manage"
        onCreateProject={() => {}}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    expect(manageHtml).not.toContain("data-zero-project-callout");
    expect(manageHtml).not.toContain("data-mobile-terminal-note");
  });
});

describe("App zero-project mobile navigation and modal lifecycle wiring", () => {
  const appSrc = readFileSync(resolve(__dirname, "../src/App.tsx"), "utf8");

  it("keeps the header declare logo on / when projects.length === 0 instead of routing to /highlights", () => {
    expect(appSrc).toContain('href={projects.length === 0 ? "/" : HIGHLIGHTS_FEED_PATH}');
    expect(appSrc).toContain("openZeroProjectHome()");
    expect(appSrc).toMatch(
      /if \(projects\.length === 0\)\s*\{\s*openZeroProjectHome\(\);\s*\}\s*else\s*\{\s*openCrossProjectView\("highlights"\);\s*\}/,
    );
  });

  it("closes NewProjectModal and ConnectAgentModal on browser popstate navigation", () => {
    const popstateBlock = appSrc.match(
      /const onPopState = \(\) => \{[\s\S]*?parsePublicMovieToken/,
    );
    expect(popstateBlock).not.toBeNull();
    expect(popstateBlock?.[0]).toContain("setShowNewModal(false);");
    expect(popstateBlock?.[0]).toContain("setShowConnectAgentModal(false);");
  });

  it("wires onCreateProject into both ProjectSwitcher and ConnectAgentModal", () => {
    expect(appSrc).toMatch(
      /<ProjectSwitcher[\s\S]*?onCreateProject=\{\(\) => setShowNewModal\(true\)\}/,
    );
    expect(appSrc).toMatch(
      /<ConnectAgentModal[\s\S]*?projectCount=\{projects\.length\}[\s\S]*?onCreateProject=\{\(\) => \{\s*setShowConnectAgentModal\(false\);\s*setShowNewModal\(true\);\s*\}\}/,
    );
  });
});
