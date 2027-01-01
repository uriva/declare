import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { VaultTab } from "../src/components/VaultTab";
import { ConnectAgentModal } from "../src/components/ConnectAgentModal";
import { ChatTab } from "../src/components/ChatTab";
import type { AgentMember, Project, VaultSecret } from "../src/types";

const makeAgent = (overrides: Partial<AgentMember> = {}): AgentMember => ({
  projectId: "prj_1",
  handle: "muse",
  displayName: "Muse",
  bio: "Facebook Ads & creative specialist",
  provider: "prompt2bot",
  role: "worker",
  state: "waiting",
  allowedSecrets: null,
  eventKinds: [],
  pushUrl: null,
  hasPushSecret: false,
  activityText: null,
  activityUpdatedAt: null,
  issueNumber: null,
  lastWakeId: 0,
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
  ...overrides,
});

const makeSecret = (overrides: Partial<VaultSecret> = {}): VaultSecret => ({
  id: "sec_1",
  projectId: "prj_1",
  name: "META_ADS_TOKEN",
  hosts: ["graph.facebook.com"],
  allowedAgents: null,
  hint: "EAAB••••9999",
  kind: "static",
  oauth: null,
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
  ...overrides,
});

const makeProject = (): Project => ({
  id: "prj_1",
  slug: "demo-project",
  name: "Demo Project",
  ownerEmail: "uri@example.com",
  coordinatorEmail: null,
  status: "active",
  repoSlug: null,
  githubWebhookSecret: "whsec_1",
  claireBotId: null,
  claireChatLink: null,
  claireConversationsLink: null,
  claireViewChatGroupId: null,
  maxOpenIssues: 12,
  maxHumanIssues: 3,
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
});

describe("Multi-agent UI surfaces", () => {
  it("VaultTab displays per-secret agent allowlists and defaults unrestricted secrets to All agents", () => {
    const members = [
      makeAgent({ handle: "muse", displayName: "Muse" }),
      makeAgent({ handle: "instinct", displayName: "Instinct", bio: "WhatsApp ops" }),
    ];
    const html = renderToStaticMarkup(
      <VaultTab
        projectId="prj_1"
        projectSlug="demo-project"
        agentMembers={members}
        secrets={[
          makeSecret({
            id: "sec_shared",
            name: "STRIPE_KEY",
            hosts: ["api.stripe.com"],
            allowedAgents: null,
          }),
          makeSecret({
            id: "sec_meta",
            name: "META_ADS_TOKEN",
            hosts: ["graph.facebook.com"],
            allowedAgents: ["muse"],
          }),
          makeSecret({
            id: "sec_locked",
            name: "LOCKED_TOKEN",
            hosts: ["api.example.com"],
            allowedAgents: [],
          }),
        ]}
        isKilled={false}
        onAdd={vi.fn()}
        onUpdateHosts={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    expect(html).toContain("All agents");
    expect(html).toContain("Only @muse");
    expect(html).toContain("No agents");
    expect(html).toContain("@instinct");
  });

  it("ConnectAgentModal renders project-scoped Add a project agent option and agent member form", () => {
    const members = [
      makeAgent({ handle: "muse", displayName: "Muse", bio: "Facebook Ads" }),
    ];

    const chooseHtml = renderToStaticMarkup(
      <ConnectAgentModal
        project={makeProject()}
        projectCount={1}
        viewerRole="admin"
        agentMembers={members}
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    );
    expect(chooseHtml).toContain("Add a project agent (MCP / API)");
    expect(chooseHtml).toContain("1 agent");

    const addViewHtml = renderToStaticMarkup(
      <ConnectAgentModal
        project={makeProject()}
        projectCount={1}
        viewerRole="admin"
        agentMembers={members}
        initialView="agent-member"
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    );
    expect(addViewHtml).toContain("Add a project agent");
    expect(addViewHtml).toContain("Add agent &amp; create token");
    expect(addViewHtml).toContain("@muse");
    expect(addViewHtml).toContain("Facebook Ads");
  });

  it("ChatTab hides the agent switcher for <=1 agent and shows it cleanly for multiple agents", () => {
    const singleHtml = renderToStaticMarkup(
      <ChatTab
        projectId="prj_1"
        projectSlug="demo-project"
        projectName="Demo Project"
        projectStatus="active"
        messages={[]}
        issues={[]}
        runs={[]}
        agentMembers={[makeAgent({ handle: "muse" })]}
        selectedAgentHandle="muse"
        onSelectAgentHandle={vi.fn()}
        onSendMessage={vi.fn()}
        onMarkRead={vi.fn()}
        onOpenIssueNumber={vi.fn()}
      />,
    );
    expect(singleHtml).not.toContain("data-chat-agent-switcher");

    const multiHtml = renderToStaticMarkup(
      <ChatTab
        projectId="prj_1"
        projectSlug="demo-project"
        projectName="Demo Project"
        projectStatus="active"
        messages={[]}
        issues={[]}
        runs={[]}
        agentMembers={[
          makeAgent({ handle: "muse", displayName: "Muse", bio: "Facebook Ads" }),
          makeAgent({ handle: "instinct", displayName: "Instinct", bio: "WhatsApp" }),
        ]}
        selectedAgentHandle="muse"
        onSelectAgentHandle={vi.fn()}
        onSendMessage={vi.fn()}
        onMarkRead={vi.fn()}
        onOpenIssueNumber={vi.fn()}
      />,
    );
    expect(multiHtml).toContain("data-chat-agent-switcher");
    expect(multiHtml).toContain("@muse");
    expect(multiHtml).toContain("@instinct");
    expect(multiHtml).toContain("Facebook Ads");
    expect(multiHtml).toContain("Private chat with @muse");
  });
});
