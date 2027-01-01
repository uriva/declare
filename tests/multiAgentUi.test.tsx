import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { VaultTab } from "../src/components/VaultTab";
import { ConnectAgentModal } from "../src/components/ConnectAgentModal";
import { ChatTab } from "../src/components/ChatTab";
import {
  CollaboratorsModal,
  groupProjectTokens,
} from "../src/components/CollaboratorsModal";
import { formatModelShort } from "../src/lib/format";
import type {
  AgentMember,
  ApiTokenInfo,
  Project,
  ProjectMember,
  VaultSecret,
} from "../src/types";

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

  it("ConnectAgentModal renders minimal handle + display name creation dialog (no roles/bio) and inline Edit action", () => {
    const members = [
      makeAgent({ handle: "claire", displayName: "Claire" }),
      makeAgent({ handle: "bob-marketing", displayName: "Bob from marketing" }),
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
    expect(chooseHtml).toContain("2 agents");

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
    expect(addViewHtml).toContain("Handle");
    expect(addViewHtml).toContain("Display name");
    expect(addViewHtml).toContain("Add agent &amp; create token");
    expect(addViewHtml).not.toContain("Specialty / bio");
    expect(addViewHtml).not.toContain("Event wakeups");
    expect(addViewHtml).not.toContain("Push wake webhook URL");
    expect(addViewHtml).toContain("@claire");
    expect(addViewHtml).toContain("@bob-marketing");
    expect(addViewHtml).toContain("Bob from marketing");
    expect(addViewHtml).toContain('aria-label="Edit agent @claire"');
    expect(formatModelShort("antigravity · gemini-4-neon-medium")).toBe(
      "antigravity · gemini-4-neon-medium",
    );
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

  it("CollaboratorsModal (Members) renders humans, agents, active keys, and seen/sent timestamps", () => {
    const now = Date.now();
    const members: ProjectMember[] = [
      {
        projectId: "prj_1",
        email: "uri@example.com",
        role: "admin",
        invitedBy: "uri@example.com",
        createdAt: now - 86_400_000,
      },
    ];
    const agents: AgentMember[] = [
      makeAgent({
        handle: "agy",
        displayName: "Agy",
        provider: "agy",
        bio: "Local Antigravity",
        allowedSecrets: null,
      }),
      makeAgent({
        handle: "muse",
        displayName: "Muse",
        provider: "mcp",
        bio: "Facebook Ads",
        allowedSecrets: ["META_ADS_TOKEN"],
      }),
    ];
    const tokens: ApiTokenInfo[] = [
      {
        id: "tok_human_1",
        userEmail: "uri@example.com",
        projectId: null,
        agentHandle: null,
        name: "Personal API key",
        scope: "human",
        tokenPrefix: "dcl_hum1",
        lastUsedAt: now - 60_000,
        createdAt: now - 3_600_000,
        revokedAt: null,
      },
      {
        id: "tok_agy_1",
        userEmail: "uri@example.com",
        projectId: "prj_1",
        agentHandle: "agy",
        name: "agy (laptop)",
        scope: "agent",
        tokenPrefix: "dcl_agy1",
        lastUsedAt: now - 15_000,
        createdAt: now - 3_600_000,
        revokedAt: null,
      },
      {
        id: "tok_orphan_1",
        userEmail: "old@example.com",
        projectId: "prj_1",
        agentHandle: "legacy",
        name: "legacy key",
        scope: "agent",
        tokenPrefix: "dcl_leg1",
        lastUsedAt: null,
        createdAt: now - 7_200_000,
        revokedAt: null,
      },
    ];

    const grouped = groupProjectTokens("prj_1", members, agents, tokens);
    expect(grouped.humanTokens["uri@example.com"].map((t) => t.id)).toEqual(["tok_human_1"]);
    expect(grouped.agentTokens["agy"].map((t) => t.id)).toEqual(["tok_agy_1"]);
    expect(grouped.otherTokens.map((t) => t.id)).toEqual(["tok_orphan_1"]);

    const html = renderToStaticMarkup(
      <CollaboratorsModal
        projectId="prj_1"
        projectName="Demo Project"
        members={members}
        agentMembers={agents}
        projectTokens={tokens}
        entityActivity={{
          "human:uri@example.com": {
            lastSeenAt: now - 60_000,
            lastSentAt: now - 300_000,
          },
          "agent:agy": {
            lastSeenAt: now - 15_000,
            lastSentAt: now - 120_000,
          },
          "agent:muse": {
            lastSeenAt: null,
            lastSentAt: now - 600_000,
          },
        }}
        viewerEmail="uri@example.com"
        viewerRole="admin"
        onClose={vi.fn()}
        onInvite={vi.fn()}
        onUpdateRole={vi.fn()}
        onRemove={vi.fn()}
        onUpdateAgent={vi.fn()}
        onRemoveAgent={vi.fn()}
        onRevokeToken={vi.fn()}
        onConnectAgent={vi.fn()}
      />,
    );

    expect(html).toContain("Members");
    expect(html).toContain("Edit");
    expect(html).toContain("1 human");
    expect(html).toContain("2 agents");
    expect(html).toContain("3 keys");
    expect(html).toContain("Personal API key");
    expect(html).toContain("dcl_hum1…");
    expect(html).toContain("agy (laptop)");
    expect(html).toContain("dcl_agy1…");
    expect(html).toContain("Other keys (1)");
    expect(html).toContain("dcl_leg1…");
    expect(html).toContain("@agy");
    expect(html).toContain("@muse");
    expect(html).toContain("1 secret");
    expect(html).toContain("all secrets");
    expect(html).toContain("never seen");
    expect(html).toContain("no active keys");
    expect(html).not.toContain("Coordinator agent");
  });
});
