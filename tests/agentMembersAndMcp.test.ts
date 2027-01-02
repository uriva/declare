import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import app from "../worker/index";
import type { Env } from "../worker/types";
import {
  checkAgentVaultSecretAccess,
  claimAgentEvents,
  dispatchAgentPushPings,
  heartbeatEventClaim,
  ackEventClaim,
  releaseEventClaim,
  upsertProjectAgentMember,
} from "../worker/lib/agentMembers";
import { createApiToken, enqueueWakeEvent } from "../worker/lib/controlPlane";
import {
  createProject,
  listVaultSecrets,
  updateVaultSecretHosts,
  upsertVaultSecret,
} from "../worker/lib/store";

const createSqliteD1 = (): { db: D1Database; raw: DatabaseSync } => {
  const raw = new DatabaseSync(":memory:");
  const migrationsDir = resolve(process.cwd(), "migrations");
  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    const sql = readFileSync(resolve(migrationsDir, file), "utf8");
    raw.exec(sql);
  }

  const makeBound = (sql: string, args: unknown[]) => ({
    async first<T = Record<string, unknown>>() {
      const stmt = raw.prepare(sql);
      const row = stmt.get(...(args as never[])) as T | undefined;
      return row ?? null;
    },
    async all<T = Record<string, unknown>>() {
      const stmt = raw.prepare(sql);
      const results = stmt.all(...(args as never[])) as T[];
      return { results, success: true, meta: {} };
    },
    async run() {
      const stmt = raw.prepare(sql);
      const info = stmt.run(...(args as never[]));
      return {
        success: true,
        meta: { changes: Number(info.changes ?? 0) },
      };
    },
  });

  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return makeBound(sql, args);
        },
        first: () => makeBound(sql, []).first(),
        all: () => makeBound(sql, []).all(),
        run: () => makeBound(sql, []).run(),
      };
    },
    async batch(stmts: Array<{ run: () => Promise<unknown> }>) {
      const out = [];
      for (const s of stmts) {
        out.push(await s.run());
      }
      return out;
    },
  } as unknown as D1Database;

  return { db, raw };
};

const makeEnv = (db: D1Database): Env => ({
  DB: db,
  ASSETS: {
    fetch: async () => new Response("ok", { status: 200 }),
  } as unknown as Fetcher,
  AUTH_SECRET: "test-auth-secret",
  TOOL_SECRET: "test-tool-secret",
  BASE_URL: "https://declare.test",
});

const apiReq = async (
  env: Env,
  path: string,
  token: string,
  init?: { method?: string; body?: unknown; headers?: Record<string, string> },
) => {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    ...(init?.body !== undefined ? { "Content-Type": "application/json" } : {}),
    ...(init?.headers ?? {}),
  };
  const res = await app.fetch(
    new Request(`https://declare.test${path}`, {
      method: init?.method ?? (init?.body !== undefined ? "POST" : "GET"),
      headers,
      ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    }),
    env,
  );
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, json, res };
};

const mcpCall = async (
  env: Env,
  token: string | null,
  method: string,
  params?: Record<string, unknown>,
  id: number | string | null = 1,
) => {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  const res = await app.fetch(
    new Request("https://declare.test/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        ...(id !== null ? { id } : {}),
        method,
        ...(params ? { params } : {}),
      }),
    }),
    env,
  );
  const text = await res.text();
  const json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  return { status: res.status, json };
};

describe("Per-project Agent Members, Vault scoping, Event Claiming, and Remote /mcp", () => {
  it("manages per-project agent members with isolated tokens, Vault secret allowlists, and non-spoofable identity", async () => {
    const { db } = createSqliteD1();
    const env = makeEnv(db);
    const owner = "uri@example.com";

    const projA = await createProject(db, {
      name: "Alpha Ads",
      ownerEmail: owner,
      initialContent: "# Alpha Ads\n\n---\n\n# Goals\nGrow signups.\n",
    });
    const projB = await createProject(db, {
      name: "Beta App",
      ownerEmail: owner,
      initialContent: "# Beta App\n",
    });

    // Admin token to provision project-scoped agent members
    const adminTok = await createApiToken(db, {
      userEmail: owner,
      name: "Admin",
      scope: "agent",
    });

    // Add Muse (Facebook Ads specialist) scoped ONLY to META_ADS_TOKEN
    const createMuse = await apiReq(
      env,
      `/api/projects/${projA.project.id}/members/agents`,
      adminTok.token,
      {
        body: {
          handle: "muse",
          displayName: "Muse",
          bio: "Facebook & Meta Ads specialist",
          provider: "prompt2bot",
          allowedSecrets: ["META_ADS_TOKEN"],
          eventKinds: ["webhook.*"],
        },
      },
    );
    expect(createMuse.status).toBe(201);
    const museData = createMuse.json as {
      agent: { handle: string; bio: string; allowedSecrets: string[] };
      token: string;
      mcpUrl: string;
    };
    expect(museData.agent.handle).toBe("muse");
    expect(museData.agent.allowedSecrets).toEqual(["META_ADS_TOKEN"]);
    expect(museData.mcpUrl).toBe("https://declare.test/mcp");
    expect(museData.token.startsWith("dcl_")).toBe(true);

    // /api/auth/me exposes project + agent binding
    const meRes = await apiReq(env, "/api/auth/me", museData.token);
    expect(meRes.status).toBe(200);
    expect(meRes.json).toMatchObject({
      authenticated: true,
      tokenProjectId: projA.project.id,
      tokenAgentHandle: "muse",
      tokenScope: "agent",
    });

    // Strict per-project isolation: Muse's token CANNOT access Project B
    const crossProj = await apiReq(
      env,
      `/api/projects/${projB.project.id}/state`,
      museData.token,
    );
    expect(crossProj.status).toBe(404);

    // Vault scoping: Muse CANNOT proxy STRIPE_SECRET even if it exists on Project A
    await upsertVaultSecret(db, env.TOOL_SECRET!, {
      projectId: projA.project.id,
      actorEmail: owner,
      name: "STRIPE_SECRET",
      value: "sk_live_secret_12345",
      hosts: ["api.stripe.com"],
    });
    const blockedVault = await apiReq(
      env,
      `/api/projects/${projA.project.id}/vault/proxy`,
      museData.token,
      {
        headers: { "X-Declare-Agent": "claire" }, // spoofing attempt ignored!
        body: {
          url: "https://api.stripe.com/v1/charges",
          headers: { Authorization: "Bearer {{STRIPE_SECRET}}" },
        },
      },
    );
    expect(blockedVault.status).toBe(403);
    expect((blockedVault.json as { code?: string }).code).toBe(
      "vault_secret_not_allowed",
    );

    // Highlight posted with Muse's token is attributed to 'muse' even if X-Declare-Agent tries to spoof
    const hlRes = await apiReq(
      env,
      `/api/projects/${projA.project.id}/highlights`,
      museData.token,
      {
        headers: { "X-Declare-Agent": "claire" },
        body: { tldr: "Paused underperforming Meta ad set; CPA dropped 22%." },
      },
    );
    expect(hlRes.status).toBe(201);
    expect((hlRes.json as { highlight: { author: string } }).highlight.author).toBe(
      "muse",
    );

    // Deleting agent member immediately revokes its scoped tokens
    const delRes = await apiReq(
      env,
      `/api/projects/${projA.project.id}/members/agents/muse`,
      adminTok.token,
      { method: "DELETE" },
    );
    expect(delRes.status).toBe(200);
    expect((delRes.json as { revokedTokens: number }).revokedTokens).toBe(1);

    const afterRevoke = await apiReq(env, "/api/auth/me", museData.token);
    expect(afterRevoke.status).toBe(401);
  });

  it("claims events with 3-mode semantics (direct, claimable up-for-grabs, broadcast), per-agent busy serialization, and ack hasMore", async () => {
    const { db } = createSqliteD1();
    const proj = await createProject(db, {
      name: "Multi Agent",
      ownerEmail: "uri@example.com",
      initialContent: "# Multi Agent\n",
    });

    await upsertProjectAgentMember(db, {
      projectId: proj.project.id,
      handle: "ops",
      bio: "General operations",
      eventKinds: ["*"],
    });
    await upsertProjectAgentMember(db, {
      projectId: proj.project.id,
      handle: "muse",
      bio: "Facebook Ads",
      eventKinds: ["webhook.*", "doc.updated"],
    });
    await upsertProjectAgentMember(db, {
      projectId: proj.project.id,
      handle: "instinct",
      bio: "WhatsApp",
    });

    const t0 = 1_750_000_000_000;
    // 1. Direct event to Muse
    const evMuseChat = await enqueueWakeEvent(db, {
      projectId: proj.project.id,
      kind: "chat.message",
      actor: "uri@example.com",
      targetAgent: "muse",
      summary: "DM to Muse about Meta budget",
      now: t0,
    });
    // 2. Claimable (up-for-grabs) webhook event — only ONE subscribed agent should win it!
    const evPoolWebhook = await enqueueWakeEvent(db, {
      projectId: proj.project.id,
      kind: "webhook.received",
      actor: "webhook:meta",
      deliveryMode: "claimable",
      summary: "Meta ad spend alert",
      now: t0 + 100,
    });
    // 3. Broadcast doc.updated — EVERY subscribed agent gets its own copy!
    const evDocBroadcast = await enqueueWakeEvent(db, {
      projectId: proj.project.id,
      kind: "doc.updated",
      actor: "uri@example.com",
      deliveryMode: "broadcast",
      summary: "Goals updated",
      now: t0 + 150,
    });

    // Instinct gets nothing (no direct events, no broadcast/pool subscription)
    const instinctClaim = await claimAgentEvents(db, {
      projectId: proj.project.id,
      agentHandle: "instinct",
      now: t0 + 200,
    });
    expect(instinctClaim.claim).toBeNull();
    expect(instinctClaim.events).toEqual([]);

    // Muse claims first -> wins its direct DM, the up-for-grabs webhook, AND its copy of broadcast doc.updated
    const museClaim1 = await claimAgentEvents(db, {
      projectId: proj.project.id,
      agentHandle: "muse",
      leaseSeconds: 60,
      now: t0 + 200,
    });
    expect(museClaim1.claim).not.toBeNull();
    expect(museClaim1.events.map((e) => e.id)).toEqual([
      evMuseChat.id,
      evPoolWebhook.id,
      evDocBroadcast.id,
    ]);
    expect(museClaim1.events.map((e) => e.deliveryMode)).toEqual([
      "direct",
      "claimable",
      "broadcast",
    ]);

    // A second concurrent push ping for Muse sees busy: true (strictly serialized per agent)
    const evMidTurn = await enqueueWakeEvent(db, {
      projectId: proj.project.id,
      kind: "chat.message",
      actor: "uri@example.com",
      targetAgent: "muse",
      summary: "Follow-up while Muse is busy",
      now: t0 + 2_000,
    });
    const museBusy = await claimAgentEvents(db, {
      projectId: proj.project.id,
      agentHandle: "muse",
      now: t0 + 5_000,
    });
    expect(museBusy.claim).toBeNull();
    expect(museBusy.busy).toBe(true);
    expect(museBusy.activeClaimId).toBe(museClaim1.claim!.claimId);

    // Ops claims next -> gets ONLY broadcast doc.updated (NOT Muse's DM and NOT the up-for-grabs webhook Muse already won!)
    const opsClaim = await claimAgentEvents(db, {
      projectId: proj.project.id,
      agentHandle: "ops",
      now: t0 + 300,
    });
    expect(opsClaim.events.map((e) => e.id)).toEqual([evDocBroadcast.id]);
    await ackEventClaim(db, {
      projectId: proj.project.id,
      agentHandle: "ops",
      claimId: opsClaim.claim!.claimId,
      now: t0 + 400,
    });

    // Heartbeat extends Muse's lease and updates Happening now live status
    const hb = await heartbeatEventClaim(db, {
      projectId: proj.project.id,
      agentHandle: "muse",
      claimId: museClaim1.claim!.claimId,
      leaseSeconds: 120,
      activityText: "Reviewing Facebook CPA spike",
      issueNumber: 7,
      now: t0 + 10_000,
    });
    expect(hb?.leaseExpiresAt).toBe(t0 + 130_000);

    // Release returns Muse's up-for-grabs webhook back to the pool so Ops CAN grab it!
    const rel = await releaseEventClaim(db, {
      projectId: proj.project.id,
      agentHandle: "muse",
      claimId: museClaim1.claim!.claimId,
      now: t0 + 15_000,
    });
    expect(rel?.status).toBe("released");

    const opsGrabsPool = await claimAgentEvents(db, {
      projectId: proj.project.id,
      agentHandle: "ops",
      now: t0 + 15_500,
    });
    expect(opsGrabsPool.events.map((e) => e.id)).toEqual([evPoolWebhook.id]);
    await ackEventClaim(db, {
      projectId: proj.project.id,
      agentHandle: "ops",
      claimId: opsGrabsPool.claim!.claimId,
      now: t0 + 15_600,
    });

    // Muse reclaims its remaining events (DM #1, broadcast doc, and mid-turn DM #2 — webhook already handled by Ops)
    const museReclaim = await claimAgentEvents(db, {
      projectId: proj.project.id,
      agentHandle: "muse",
      leaseSeconds: 60,
      limit: 2,
      now: t0 + 16_000,
    });
    expect(museReclaim.events.map((e) => e.id)).toEqual([
      evMuseChat.id,
      evDocBroadcast.id,
    ]);

    // Ack reports hasMore: true because evMidTurn is still waiting!
    const acked = await ackEventClaim(db, {
      projectId: proj.project.id,
      agentHandle: "muse",
      claimId: museReclaim.claim!.claimId,
      now: t0 + 20_000,
    });
    expect(acked?.claim.status).toBe("acked");
    expect(acked?.hasMore).toBe(true);

    // Next claim scoops up evMidTurn and acking it reports hasMore: false
    const museFollowup = await claimAgentEvents(db, {
      projectId: proj.project.id,
      agentHandle: "muse",
      now: t0 + 21_000,
    });
    expect(museFollowup.events.map((e) => e.id)).toEqual([evMidTurn.id]);
    const finalAck = await ackEventClaim(db, {
      projectId: proj.project.id,
      agentHandle: "muse",
      claimId: museFollowup.claim!.claimId,
      now: t0 + 22_000,
    });
    expect(finalAck?.hasMore).toBe(false);
  });

  it("routes issue updates to assignee, subscribed followers, and @mentioned agents — and surfaces followers on the issue", async () => {
    const { db } = createSqliteD1();
    const env = makeEnv(db);
    const owner = "uri@example.com";

    const proj = await createProject(db, {
      name: "Followers Project",
      ownerEmail: owner,
      initialContent: "# Followers Project\n",
    });

    const humanTok = await createApiToken(db, {
      userEmail: owner,
      name: "Human",
      scope: "human",
    });
    const adminTok = await createApiToken(db, {
      userEmail: owner,
      name: "Admin",
      scope: "agent",
    });

    const mkAgent = async (handle: string, bio: string) => {
      const r = await apiReq(
        env,
        `/api/projects/${proj.project.id}/members/agents`,
        adminTok.token,
        { body: { handle, displayName: handle, bio } },
      );
      return (r.json as { token: string }).token;
    };

    const museToken = await mkAgent("muse", "Facebook Ads");
    const instinctToken = await mkAgent("instinct", "WhatsApp");
    const billingToken = await mkAgent("billing", "Stripe");
    const uninvolvedToken = await mkAgent("seo", "SEO");

    // Human opens an issue assigned to @muse
    const openRes = await apiReq(
      env,
      `/api/projects/${proj.project.id}/issues`,
      humanTok.token,
      {
        body: {
          title: "Launch summer ad funnel",
          body: "Please set up the Meta campaign.",
          assignee: "muse",
        },
      },
    );
    expect(openRes.status).toBe(201);
    const issueNum = (openRes.json as { issue: { number: number } }).issue.number;

    // Muse claims the initial open event and acks it
    const museInit = await claimAgentEvents(db, {
      projectId: proj.project.id,
      agentHandle: "muse",
    });
    expect(museInit.events).toHaveLength(1);
    await ackEventClaim(db, {
      projectId: proj.project.id,
      agentHandle: "muse",
      claimId: museInit.claim!.claimId,
    });

    // Instinct subscribes to the issue thread via MCP
    const subMcp = await mcpCall(env, instinctToken, "tools/call", {
      name: "subscribe_issue",
      arguments: { issueNumber: issueNum },
    });
    const subParsed = JSON.parse(
      (subMcp.json?.result as { content: Array<{ text: string }> }).content[0].text,
    ) as { ok: boolean; subscribers: string[] };
    expect(subParsed).toEqual({
      ok: true,
      issueNumber: issueNum,
      subscribers: ["instinct"],
    });

    // Project detail exposes issue.subscribers for the UI ("following: @instinct")
    const projDetail = await apiReq(
      env,
      `/api/projects/${proj.project.id}`,
      humanTok.token,
    );
    const issuesList = (
      projDetail.json as { issues: Array<{ number: number; subscribers?: string[] }> }
    ).issues;
    expect(issuesList.find((i) => i.number === issueNum)?.subscribers).toEqual([
      "instinct",
    ]);

    // Human comments mentioning @billing -> wakes muse (assignee), instinct (follower), and billing (@mentioned), NOT seo!
    const commentRes = await apiReq(
      env,
      `/api/projects/${proj.project.id}/issues/${issueNum}/comments`,
      humanTok.token,
      { body: { body: "Approved! @billing please confirm the card limit too." } },
    );
    expect(commentRes.status).toBe(201);

    const museNext = await claimAgentEvents(db, { projectId: proj.project.id, agentHandle: "muse" });
    const instinctNext = await claimAgentEvents(db, { projectId: proj.project.id, agentHandle: "instinct" });
    const billingNext = await claimAgentEvents(db, { projectId: proj.project.id, agentHandle: "billing" });
    const seoNext = await claimAgentEvents(db, { projectId: proj.project.id, agentHandle: "seo" });

    expect(museNext.events).toHaveLength(1);
    expect(instinctNext.events).toHaveLength(1);
    expect(billingNext.events).toHaveLength(1);
    expect(seoNext.events).toHaveLength(0);
    // Keep unused token variable checked via MCP ping
    expect((await mcpCall(env, uninvolvedToken, "ping")).status).toBe(200);
    expect((await mcpCall(env, billingToken, "ping")).status).toBe(200);
    expect((await mcpCall(env, museToken, "ping")).status).toBe(200);
  });

  it("isolates per-agent private chat threads and supports full Streamable HTTP /mcp workflow + agent-to-agent delegation", async () => {
    const { db } = createSqliteD1();
    const env = makeEnv(db);
    const owner = "uri@example.com";

    const proj = await createProject(db, {
      name: "Control Plane",
      ownerEmail: owner,
      initialContent: "# Control Plane\n\n---\n\n# Goals\nLaunch ads.\n",
    });

    const humanTok = await createApiToken(db, {
      userEmail: owner,
      name: "Human",
      scope: "human",
    });
    const globalAgentTok = await createApiToken(db, {
      userEmail: owner,
      name: "Global Agent",
      scope: "agent",
    });

    // Provision Claire + Muse project-scoped agent members
    const claireRes = await apiReq(
      env,
      `/api/projects/${proj.project.id}/members/agents`,
      globalAgentTok.token,
      { body: { handle: "claire", displayName: "Claire", bio: "Coordinator" } },
    );
    const museRes = await apiReq(
      env,
      `/api/projects/${proj.project.id}/members/agents`,
      globalAgentTok.token,
      {
        body: {
          handle: "muse",
          displayName: "Muse",
          bio: "Facebook Ads",
          allowedSecrets: ["META_ADS_TOKEN"],
        },
      },
    );
    const claireToken = (claireRes.json as { token: string }).token;
    const museToken = (museRes.json as { token: string }).token;

    // MCP auth guards: missing token -> 401, human token -> 403, global non-project token -> 403
    expect((await mcpCall(env, null, "initialize")).status).toBe(401);
    expect((await mcpCall(env, humanTok.token, "initialize")).status).toBe(403);
    expect((await mcpCall(env, globalAgentTok.token, "initialize")).status).toBe(
      403,
    );

    // MCP initialize & tools/list with Muse's project-scoped token
    const initRes = await mcpCall(env, museToken, "initialize");
    expect(initRes.status).toBe(200);
    expect(JSON.stringify(initRes.json)).toContain("@muse");
    expect(JSON.stringify(initRes.json)).toContain("Control Plane");

    const listRes = await mcpCall(env, museToken, "tools/list");
    expect(listRes.status).toBe(200);
    const tools = (
      listRes.json?.result as { tools: Array<{ name: string; inputSchema: { properties?: Record<string, unknown> } }> }
    ).tools;
    expect(tools.map((t) => t.name)).toContain("claim_events");
    expect(tools.map((t) => t.name)).toContain("reply_chat");
    expect(tools.map((t) => t.name)).toContain("vault_proxy");
    // No tool requires projectId (bound via Bearer token)
    for (const t of tools) {
      expect(t.inputSchema.properties?.projectId).toBeUndefined();
    }

    // Human sends separate private chats to Muse and Claire
    const sendMuseChat = await apiReq(
      env,
      `/api/projects/${proj.project.id}/chat`,
      humanTok.token,
      { body: { agentHandle: "muse", body: "Pause the retargeting ad set" } },
    );
    expect(sendMuseChat.status).toBe(201);
    const sendClaireChat = await apiReq(
      env,
      `/api/projects/${proj.project.id}/chat`,
      humanTok.token,
      { body: { agentHandle: "claire", body: "Check deploy logs" } },
    );
    expect(sendClaireChat.status).toBe(201);

    // Muse claims events via MCP -> receives ONLY Muse's chat
    const museClaimMcp = await mcpCall(env, museToken, "tools/call", {
      name: "claim_events",
      arguments: {},
    });
    const claimedPayload = JSON.parse(
      (museClaimMcp.json?.result as { content: Array<{ text: string }> }).content[0].text,
    ) as { claim: { claimId: string }; events: Array<{ kind: string; payload: { agentHandle: string } }> };
    expect(claimedPayload.events).toHaveLength(1);
    expect(claimedPayload.events[0].kind).toBe("chat.message");
    expect(claimedPayload.events[0].payload.agentHandle).toBe("muse");

    // Muse replies in its own private chat thread via MCP
    const replyMcp = await mcpCall(env, museToken, "tools/call", {
      name: "reply_chat",
      arguments: {
        userEmail: owner,
        body: "Paused retargeting ad set on Meta.",
      },
    });
    expect((replyMcp.json?.result as { isError?: boolean }).isError).toBeUndefined();

    // Human verifies Muse and Claire chat threads are strictly separated
    const museThread = await apiReq(
      env,
      `/api/projects/${proj.project.id}/chat?agent=muse`,
      humanTok.token,
    );
    const claireThread = await apiReq(
      env,
      `/api/projects/${proj.project.id}/chat?agent=claire`,
      humanTok.token,
    );
    expect(
      (museThread.json as { messages: Array<{ body: string }> }).messages.map(
        (m) => m.body,
      ),
    ).toEqual([
      "Pause the retargeting ad set",
      "Paused retargeting ad set on Meta.",
    ]);
    expect(
      (claireThread.json as { messages: Array<{ body: string }> }).messages.map(
        (m) => m.body,
      ),
    ).toEqual(["Check deploy logs"]);

    // Agent-to-agent delegation: Claire opens an issue assigned to @muse via MCP
    const openForMuse = await mcpCall(env, claireToken, "tools/call", {
      name: "open_issue",
      arguments: {
        title: "Launch $20/day test campaign",
        body: "New landing page is live — please start a small Meta test.",
        assignee: "muse",
      },
    });
    const opened = JSON.parse(
      (openForMuse.json?.result as { content: Array<{ text: string }> }).content[0].text,
    ) as { issue: { number: number; assigneeLabel: string } };
    expect(opened.issue.assigneeLabel).toBe("muse");

    // Muse acks first claim and claims the delegated issue.assigned event!
    await mcpCall(env, museToken, "tools/call", {
      name: "ack_claim",
      arguments: { claimId: claimedPayload.claim.claimId },
    });
    const delegatedClaim = await mcpCall(env, museToken, "tools/call", {
      name: "claim_events",
      arguments: {},
    });
    const delegatedParsed = JSON.parse(
      (delegatedClaim.json?.result as { content: Array<{ text: string }> }).content[0].text,
    ) as { events: Array<{ kind: string; payload: { issueNumber: number } }> };
    expect(delegatedParsed.events).toHaveLength(1);
    expect(delegatedParsed.events[0].kind).toBe("issue.assigned");
    expect(delegatedParsed.events[0].payload.issueNumber).toBe(
      opened.issue.number,
    );
  });

  it("sends signed HMAC-SHA256 push pings to cloud agents with pushUrl configured", async () => {
    const { db } = createSqliteD1();
    const proj = await createProject(db, {
      name: "Push Test",
      ownerEmail: "uri@example.com",
      initialContent: "# Push Test\n",
    });

    await upsertProjectAgentMember(db, {
      projectId: proj.project.id,
      handle: "muse",
      provider: "prompt2bot",
      pushUrl: "https://prompt2bot.example/webhooks/declare",
      pushSecret: "whsec_test_123",
    });

    const ev = await enqueueWakeEvent(db, {
      projectId: proj.project.id,
      kind: "chat.message",
      actor: "uri@example.com",
      targetAgent: "muse",
      summary: "Hello Muse",
    });

    const calls: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: String(init?.body ?? ""),
      });
      return new Response("ok", { status: 200 });
    }) as unknown as typeof fetch;

    const sent = await dispatchAgentPushPings(db, ev, mockFetch);
    expect(sent).toBe(1);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://prompt2bot.example/webhooks/declare");
    expect(calls[0].headers["X-Declare-Agent"]).toBe("muse");
    expect(calls[0].headers["X-Declare-Signature"]).toMatch(/^sha256=[a-f0-9]{64}$/);
    expect(JSON.parse(calls[0].body)).toMatchObject({
      type: "declare.wake",
      projectId: proj.project.id,
      agentHandle: "muse",
      wakeEventId: ev.id,
    });
  });

  it("enforces per-secret allowedAgents (defaulting to everyone) on Vault listing, HTTP proxy, and MCP", async () => {
    const { db } = createSqliteD1();
    const env = makeEnv(db);
    const owner = "uri@example.com";

    const proj = await createProject(db, {
      name: "Secret ACL Project",
      ownerEmail: owner,
      initialContent: "# Secret ACL\n",
    });

    const adminTok = await createApiToken(db, {
      userEmail: owner,
      name: "Admin",
      scope: "agent",
    });

    const museRes = await apiReq(
      env,
      `/api/projects/${proj.project.id}/members/agents`,
      adminTok.token,
      { body: { handle: "muse", displayName: "Muse", bio: "Facebook Ads" } },
    );
    const instinctRes = await apiReq(
      env,
      `/api/projects/${proj.project.id}/members/agents`,
      adminTok.token,
      { body: { handle: "instinct", displayName: "Instinct", bio: "WhatsApp" } },
    );
    const museToken = (museRes.json as { token: string }).token;
    const instinctToken = (instinctRes.json as { token: string }).token;

    // 1. Default secret (allowedAgents omitted -> null -> everyone allowed)
    const shared = await upsertVaultSecret(db, env.AUTH_SECRET, {
      projectId: proj.project.id,
      actorEmail: owner,
      name: "SHARED_API_KEY",
      value: "shared-secret-value",
      hosts: ["api.shared.example"],
    });
    expect(shared.secret.allowedAgents).toBeNull();

    // 2. Secret restricted to @muse only
    const meta = await upsertVaultSecret(db, env.AUTH_SECRET, {
      projectId: proj.project.id,
      actorEmail: owner,
      name: "META_ADS_TOKEN",
      value: "meta-secret-value",
      hosts: ["graph.facebook.com"],
      allowedAgents: ["muse"],
    });
    expect(meta.secret.allowedAgents).toEqual(["muse"]);

    // Access checks: both agents can use SHARED_API_KEY, only muse can use META_ADS_TOKEN
    expect(
      await checkAgentVaultSecretAccess(db, proj.project.id, "muse", [
        "SHARED_API_KEY",
        "META_ADS_TOKEN",
      ]),
    ).toEqual({ ok: true });
    expect(
      await checkAgentVaultSecretAccess(db, proj.project.id, "instinct", [
        "SHARED_API_KEY",
      ]),
    ).toEqual({ ok: true });
    expect(
      await checkAgentVaultSecretAccess(db, proj.project.id, "instinct", [
        "META_ADS_TOKEN",
      ]),
    ).toMatchObject({
      ok: false,
      disallowedSecrets: ["META_ADS_TOKEN"],
    });

    // Scoped GET /vault hides secrets restricted away from @instinct
    const instinctVault = await apiReq(
      env,
      `/api/projects/${proj.project.id}/vault`,
      instinctToken,
    );
    expect(
      (instinctVault.json as { secrets: Array<{ name: string }> }).secrets.map(
        (s) => s.name,
      ),
    ).toEqual(["SHARED_API_KEY"]);

    const museVault = await apiReq(
      env,
      `/api/projects/${proj.project.id}/vault`,
      museToken,
    );
    expect(
      (museVault.json as { secrets: Array<{ name: string }> }).secrets.map(
        (s) => s.name,
      ),
    ).toEqual(["META_ADS_TOKEN", "SHARED_API_KEY"]);

    // HTTP /vault/proxy blocks @instinct from using META_ADS_TOKEN with 403 vault_secret_not_allowed
    const blockedHttp = await apiReq(
      env,
      `/api/projects/${proj.project.id}/vault/proxy`,
      instinctToken,
      {
        body: {
          url: "https://graph.facebook.com/v19.0/me",
          headers: { Authorization: "Bearer {{META_ADS_TOKEN}}" },
        },
      },
    );
    expect(blockedHttp.status).toBe(403);
    expect((blockedHttp.json as { code: string }).code).toBe(
      "vault_secret_not_allowed",
    );

    // MCP vault_proxy also blocks @instinct from using META_ADS_TOKEN
    const blockedMcp = await mcpCall(env, instinctToken, "tools/call", {
      name: "vault_proxy",
      arguments: {
        url: "https://graph.facebook.com/v19.0/me",
        headers: { Authorization: "Bearer {{META_ADS_TOKEN}}" },
      },
    });
    expect(
      (blockedMcp.json?.result as { isError?: boolean })?.isError,
    ).toBe(true);
    expect(
      (blockedMcp.json?.result as { content: Array<{ text: string }> }).content[0].text,
    ).toContain("not allowed to access Vault secret");

    // Updating allowedAgents back to null opens it up to everyone again
    const updated = await updateVaultSecretHosts(db, env.AUTH_SECRET, {
      projectId: proj.project.id,
      secretId: meta.secret.id,
      actorEmail: owner,
      allowedAgents: null,
    });
    expect(updated.changed).toBe(true);
    expect(updated.secret.allowedAgents).toBeNull();

    const listed = await listVaultSecrets(db, proj.project.id);
    expect(
      listed.find((s) => s.name === "META_ADS_TOKEN")?.allowedAgents,
    ).toBeNull();
    expect(
      await checkAgentVaultSecretAccess(db, proj.project.id, "instinct", [
        "META_ADS_TOKEN",
      ]),
    ).toEqual({ ok: true });
  });

  it("lets a human Personal API key enroll per-project agents with startFromLatest + defaultEventKinds and marks project online on claim", async () => {
    const { db } = createSqliteD1();
    const env = makeEnv(db);
    const owner = "uri@example.com";

    const proj = await createProject(db, {
      name: "Bridge Project",
      ownerEmail: owner,
      initialContent: "# Bridge Project\n",
    });

    // Historical wake event created BEFORE the agent enrolled
    await enqueueWakeEvent(db, {
      projectId: proj.project.id,
      kind: "webhook.received",
      actor: "system",
      summary: "Old webhook before enrollment",
      deliveryMode: "claimable",
    });

    const humanTok = await createApiToken(db, {
      userEmail: owner,
      name: "Personal API Key",
      scope: "human",
    });

    // Human token can enroll an agent member with startFromLatest + defaultEventKinds
    const enrollRes = await apiReq(
      env,
      `/api/projects/${proj.project.id}/members/agents`,
      humanTok.token,
      {
        body: {
          handle: "agy",
          displayName: "Agy",
          provider: "agy",
          defaultEventKinds: ["*"],
          startFromLatest: true,
          createToken: true,
        },
      },
    );
    expect(enrollRes.status).toBe(201);
    const agyToken = (enrollRes.json as { token: string }).token;
    expect(agyToken).toBeTruthy();

    // First claim poll skips pre-enrollment history AND marks watcher online
    const initialClaim = await apiReq(
      env,
      `/api/projects/${proj.project.id}/events/claim`,
      agyToken,
      { body: { limit: 10, leaseSeconds: 180 } },
    );
    expect(initialClaim.status).toBe(200);
    expect((initialClaim.json as { events: unknown[] }).events).toEqual([]);

    const liveRes = await apiReq(
      env,
      `/api/projects/${proj.project.id}/live`,
      humanTok.token,
    );
    expect(liveRes.status).toBe(200);
    expect((liveRes.json as { watcherOnline: boolean }).watcherOnline).toBe(true);

    // New claimable event AFTER enrollment IS delivered to @agy
    await enqueueWakeEvent(db, {
      projectId: proj.project.id,
      kind: "webhook.received",
      actor: "system",
      summary: "Fresh webhook after enrollment",
      deliveryMode: "claimable",
    });
    const nextClaim = await apiReq(
      env,
      `/api/projects/${proj.project.id}/events/claim`,
      agyToken,
      { body: { limit: 10, leaseSeconds: 180 } },
    );
    expect(nextClaim.status).toBe(200);
    expect(
      (nextClaim.json as { events: Array<{ summary: string }> }).events.map(
        (e) => e.summary,
      ),
    ).toEqual(["Fresh webhook after enrollment"]);

    // Send a direct chat message to @agy so lastSentAt is populated for @agy
    const chatRes = await apiReq(
      env,
      `/api/projects/${proj.project.id}/chat`,
      humanTok.token,
      { body: { agentHandle: "agy", body: "Ping @agy!" } },
    );
    expect(chatRes.status).toBe(201);

    // Project detail exposes all active projectTokens (human + agent) and entityActivity (lastSeenAt & lastSentAt)
    const detailRes = await apiReq(
      env,
      `/api/projects/${proj.project.id}`,
      humanTok.token,
    );
    expect(detailRes.status).toBe(200);
    const detailJson = detailRes.json as {
      projectTokens: Array<{ id: string; projectId: string | null; agentHandle: string | null }>;
      entityActivity: Record<string, { lastSeenAt: number | null; lastSentAt: number | null }>;
    };
    expect(detailJson.projectTokens.some((t) => t.projectId === null && t.agentHandle === null)).toBe(true);
    const agyTokMeta = detailJson.projectTokens.find(
      (t) => t.projectId === proj.project.id && t.agentHandle === "agy",
    );
    expect(agyTokMeta).toBeTruthy();
    expect(detailJson.entityActivity[`human:${owner}`]?.lastSeenAt).toBeTypeOf("number");
    expect(detailJson.entityActivity["agent:agy"]?.lastSeenAt).toBeTypeOf("number");
    expect(detailJson.entityActivity["agent:agy"]?.lastSentAt).toBeTypeOf("number");

    // Admin can revoke a project-scoped agent key via DELETE /api/projects/:id/tokens/:tokenId
    const revokeRes = await apiReq(
      env,
      `/api/projects/${proj.project.id}/tokens/${agyTokMeta!.id}`,
      humanTok.token,
      { method: "DELETE" },
    );
    expect(revokeRes.status).toBe(200);

    // Revoked token is gone from projectTokens and returns 401 on claim
    const afterClaim = await apiReq(
      env,
      `/api/projects/${proj.project.id}/events/claim`,
      agyToken,
      { body: {} },
    );
    expect(afterClaim.status).toBe(401);
  });

  it("falls back to claimable pool when replying on legacy 'claire'-assigned issues with no active claire key", async () => {
    const { db } = createSqliteD1();
    const env = makeEnv(db);
    const owner = "uri@example.com";

    const proj = await createProject(db, {
      name: "Legacy Issues Project",
      ownerEmail: owner,
      initialContent: "# Legacy Issues Project\n",
    });

    // Legacy ghost claire row with NO active key or pushUrl
    await upsertProjectAgentMember(db, {
      projectId: proj.project.id,
      handle: "claire",
      role: "coordinator",
    });

    const humanTok = await createApiToken(db, {
      userEmail: owner,
      name: "Personal API Key",
      scope: "human",
    });

    // Enroll active local agent @uri-antigravity with wildcard eventKinds
    const enrollRes = await apiReq(
      env,
      `/api/projects/${proj.project.id}/members/agents`,
      humanTok.token,
      {
        body: {
          handle: "uri-antigravity",
          displayName: "Uri's Antigravity",
          provider: "agy",
          defaultEventKinds: ["*"],
          startFromLatest: true,
          createToken: true,
        },
      },
    );
    expect(enrollRes.status).toBe(201);
    const agyToken = (enrollRes.json as { token: string }).token;

    // Enroll specialist @muse (with its own active key)
    const museEnroll = await apiReq(
      env,
      `/api/projects/${proj.project.id}/members/agents`,
      humanTok.token,
      {
        body: {
          handle: "muse",
          displayName: "Muse",
          createToken: true,
        },
      },
    );
    const museToken = (museEnroll.json as { token: string }).token;

    // Legacy issue assigned to non-existent/unkeyed 'claire'
    const openLegacy = await apiReq(
      env,
      `/api/projects/${proj.project.id}/issues`,
      humanTok.token,
      {
        body: {
          title: "Old Claire issue",
          body: "Check Stripe revenue",
          assignee: "claire",
        },
      },
    );
    expect(openLegacy.status).toBe(201);
    const legacyNum = (openLegacy.json as { issue: { number: number } }).issue.number;

    // @uri-antigravity receives the open wake because ghost claire has no key -> claimable fallback!
    const agyClaim1 = await apiReq(
      env,
      `/api/projects/${proj.project.id}/events/claim`,
      agyToken,
      { body: {} },
    );
    const claim1Json = agyClaim1.json as {
      claim: { claimId: string } | null;
      events: Array<{ kind: string; targetAgent: string | null }>;
    };
    expect(claim1Json.events).toHaveLength(1);
    expect(claim1Json.events[0].targetAgent ?? null).toBeNull();
    await apiReq(
      env,
      `/api/projects/${proj.project.id}/claims/${claim1Json.claim!.claimId}/ack`,
      agyToken,
      { body: {} },
    );

    // Human replies on the legacy claire-assigned issue -> ALSO arrives at @uri-antigravity!
    await apiReq(
      env,
      `/api/projects/${proj.project.id}/issues/${legacyNum}/comments`,
      humanTok.token,
      { body: { body: "Any update?" } },
    );
    const agyClaim2 = await apiReq(
      env,
      `/api/projects/${proj.project.id}/events/claim`,
      agyToken,
      { body: {} },
    );
    const claim2Json = agyClaim2.json as {
      claim: { claimId: string } | null;
      events: Array<{ kind: string; targetAgent: string | null }>;
    };
    expect(claim2Json.events).toHaveLength(1);
    expect(claim2Json.events[0].kind).toBe("issue.human_replied");
    await apiReq(
      env,
      `/api/projects/${proj.project.id}/claims/${claim2Json.claim!.claimId}/ack`,
      agyToken,
      { body: {} },
    );

    // Meanwhile, an issue assigned to LIVE keyed @muse STILL routes directly to @muse and NOT @uri-antigravity
    await apiReq(
      env,
      `/api/projects/${proj.project.id}/issues`,
      humanTok.token,
      {
        body: {
          title: "Muse-only ads task",
          body: "Pause ad set",
          assignee: "muse",
        },
      },
    );
    const agyClaim3 = await apiReq(
      env,
      `/api/projects/${proj.project.id}/events/claim`,
      agyToken,
      { body: {} },
    );
    expect((agyClaim3.json as { events: unknown[] }).events).toHaveLength(0);

    const museClaim = await apiReq(
      env,
      `/api/projects/${proj.project.id}/events/claim`,
      museToken,
      { body: {} },
    );
    expect((museClaim.json as { events: unknown[] }).events).toHaveLength(1);
  });

  it("seeds default Claire on new projects, enforces unique handle & name, supports renaming both, and saves harness+model metadata", async () => {
    const { db } = createSqliteD1();
    const env = makeEnv(db);
    const owner = "uri@example.com";

    const proj = await createProject(db, {
      name: "Identity Model Project",
      ownerEmail: owner,
      initialContent: "# Identity Model Project\n",
    });

    const humanTok = await createApiToken(db, {
      userEmail: owner,
      name: "Personal API Key",
      scope: "human",
    });

    // 1. New project starts with exactly one non-human agent: @claire ("Claire")
    const list1 = await apiReq(
      env,
      `/api/projects/${proj.project.id}/members/agents`,
      humanTok.token,
      { method: "GET" },
    );
    expect(list1.status).toBe(200);
    expect(
      (list1.json as { agents: Array<{ handle: string; displayName: string }> })
        .agents.map((a) => ({ handle: a.handle, displayName: a.displayName })),
    ).toEqual([{ handle: "claire", displayName: "Claire" }]);

    // 2. Duplicate handle or display name is rejected with 409 on createOnly
    const dupHandle = await apiReq(
      env,
      `/api/projects/${proj.project.id}/members/agents`,
      humanTok.token,
      {
        body: {
          handle: "claire",
          displayName: "Someone Else",
          createOnly: true,
        },
      },
    );
    expect(dupHandle.status).toBe(409);
    expect((dupHandle.json as { code: string }).code).toBe(
      "handle_already_exists",
    );

    const dupName = await apiReq(
      env,
      `/api/projects/${proj.project.id}/members/agents`,
      humanTok.token,
      {
        body: {
          handle: "other",
          displayName: "claire",
          createOnly: true,
        },
      },
    );
    expect(dupName.status).toBe(409);
    expect((dupName.json as { code: string }).code).toBe("name_already_exists");

    // 3. Connect harness to existing @claire (createOnly omitted) -> mints token & keeps displayName "Claire"
    const connectClaire = await apiReq(
      env,
      `/api/projects/${proj.project.id}/members/agents`,
      humanTok.token,
      {
        body: {
          handle: "claire",
          provider: "agy",
          createToken: true,
        },
      },
    );
    expect(connectClaire.status).toBe(201);
    const claireToken = (connectClaire.json as { token: string }).token;
    expect(
      (connectClaire.json as { agent: { displayName: string } }).agent
        .displayName,
    ).toBe("Claire");

    // 4. Add a second agent: Bob from marketing (@bob)
    const addBob = await apiReq(
      env,
      `/api/projects/${proj.project.id}/members/agents`,
      humanTok.token,
      {
        body: {
          handle: "bob",
          displayName: "Bob from marketing",
          createOnly: true,
          createToken: true,
        },
      },
    );
    expect(addBob.status).toBe(201);

    // 5. Renaming @bob to collide with @claire's handle or display name is blocked with 409
    const renameConflictHandle = await apiReq(
      env,
      `/api/projects/${proj.project.id}/members/agents/bob`,
      humanTok.token,
      {
        method: "PATCH",
        body: { handle: "claire", displayName: "Bob Renamed" },
      },
    );
    expect(renameConflictHandle.status).toBe(409);
    expect((renameConflictHandle.json as { code: string }).code).toBe(
      "handle_already_exists",
    );

    const renameConflictName = await apiReq(
      env,
      `/api/projects/${proj.project.id}/members/agents/bob`,
      humanTok.token,
      {
        method: "PATCH",
        body: { handle: "bob-v2", displayName: "CLAIRE" },
      },
    );
    expect(renameConflictName.status).toBe(409);
    expect((renameConflictName.json as { code: string }).code).toBe(
      "name_already_exists",
    );

    // 6. Renaming BOTH handle and display name on @claire -> @lead-agent ("Lead Agent") migrates its active token cleanly!
    const renameOk = await apiReq(
      env,
      `/api/projects/${proj.project.id}/members/agents/claire`,
      humanTok.token,
      {
        method: "PATCH",
        body: { handle: "lead-agent", displayName: "Lead Agent" },
      },
    );
    expect(renameOk.status).toBe(200);
    expect(
      (renameOk.json as { agent: { handle: string; displayName: string } })
        .agent,
    ).toMatchObject({
      handle: "lead-agent",
      displayName: "Lead Agent",
    });

    // 7. Using the existing token with X-Declare-Harness + X-Declare-Model records the renamed author AND "antigravity · gemini-4-neon-medium"
    const openRes = await app.fetch(
      new Request(
        `http://localhost/api/projects/${proj.project.id}/agent/open_issue`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${claireToken}`,
            "Content-Type": "application/json",
            "X-Declare-Harness": "agy",
            "X-Declare-Model": "gemini-4-neon-medium",
          },
          body: JSON.stringify({
            title: "Verify harness metadata",
            body: "Opened via Antigravity harness",
          }),
        },
      ),
      env,
    );
    expect(openRes.status).toBe(200);
    const opened = (await openRes.json()) as {
      ok: boolean;
      issue: { number: number };
    };
    expect(opened.ok).toBe(true);
    const detailRes = await apiReq(
      env,
      `/api/projects/${proj.project.id}/issues/${opened.issue.number}`,
      humanTok.token,
      { method: "GET" },
    );
    expect(detailRes.status).toBe(200);
    const fetchedIssue = (
      detailRes.json as {
        issue: { author: string | null; authorModel: string | null };
      }
    ).issue;
    expect(fetchedIssue.author).toBe("lead-agent");
    expect(fetchedIssue.authorModel).toBe("antigravity · gemini-4-neon-medium");
  });

  it("allows project-scoped tokens and MCP agents to update shared files connected to their project without self-waking", async () => {
    const { db } = createSqliteD1();
    const env = makeEnv(db);
    const owner = "uri@example.com";

    const projA = await createProject(db, {
      name: "Declare",
      ownerEmail: owner,
      initialContent: "# Declare\n",
    });
    const projB = await createProject(db, {
      name: "Find Scene",
      ownerEmail: owner,
      initialContent: "# Find Scene\n",
    });
    const projC = await createProject(db, {
      name: "Unrelated",
      ownerEmail: owner,
      initialContent: "# Unrelated\n",
    });

    const ownerTok = await createApiToken(db, {
      userEmail: owner,
      name: "Owner",
      scope: "agent",
    });

    // Provision project-scoped agent token for Claire on Project A
    const claireARes = await apiReq(
      env,
      `/api/projects/${projA.project.id}/members/agents`,
      ownerTok.token,
      { body: { handle: "claire", displayName: "Claire", bio: "Coordinator" } },
    );
    expect(claireARes.status).toBe(201);
    const claireAToken = (claireARes.json as { token: string }).token;

    // Create two shared files: one connected to A & B, one connected only to C
    const sharedABRes = await apiReq(env, "/api/shared-files", ownerTok.token, {
      body: {
        title: "Social Posting Guide",
        content: "Keep replies honest.",
        projectIds: [projA.project.id, projB.project.id],
      },
    });
    expect(sharedABRes.status).toBe(201);
    const sharedAB = (
      sharedABRes.json as { sharedFile: { id: string; slug: string } }
    ).sharedFile;

    const sharedCRes = await apiReq(env, "/api/shared-files", ownerTok.token, {
      body: {
        title: "Private Guide",
        content: "Only for project C.",
        projectIds: [projC.project.id],
      },
    });
    expect(sharedCRes.status).toBe(201);
    const sharedC = (
      sharedCRes.json as { sharedFile: { id: string; slug: string } }
    ).sharedFile;

    // Project A's scoped token CAN update the connected shared file (quiet by default)
    const patchConnected = await apiReq(
      env,
      `/api/shared-files/${sharedAB.id}`,
      claireAToken,
      {
        method: "PATCH",
        body: { content: "Keep replies honest.\nBe terse." },
      },
    );
    expect(patchConnected.status).toBe(200);
    expect(patchConnected.json).toMatchObject({
      changed: true,
      wokenProjectIds: [],
      sharedFile: {
        id: sharedAB.id,
        version: 2,
        content: "Keep replies honest.\nBe terse.",
      },
    });

    // Event log attributes the edit to the agent handle ("claire")
    const projAState = await apiReq(
      env,
      `/api/projects/${projA.project.id}/state`,
      ownerTok.token,
    );
    const recentEvents = (
      projAState.json as { recentEvents: Array<{ action: string; actor: string }> }
    ).recentEvents;
    expect(
      recentEvents.some(
        (e) => e.action === "shared_file.updated" && e.actor === "claire",
      ),
    ).toBe(true);

    // Passing wake: true wakes OTHER connected active projects (Project B) without self-waking Project A
    const patchWithWake = await apiReq(
      env,
      `/api/shared-files/${sharedAB.id}`,
      claireAToken,
      {
        method: "PATCH",
        body: {
          content: "Keep replies honest.\nBe terse.\nAdmit real tradeoffs.",
          wake: true,
        },
      },
    );
    expect(patchWithWake.status).toBe(200);
    expect(
      (patchWithWake.json as { wokenProjectIds: string[] }).wokenProjectIds,
    ).toEqual([projB.project.id]);

    // Project A's scoped token CANNOT update a shared file NOT connected to Project A
    const patchUnconnected = await apiReq(
      env,
      `/api/shared-files/${sharedC.id}`,
      claireAToken,
      {
        method: "PATCH",
        body: { content: "Tampered" },
      },
    );
    expect(patchUnconnected.status).toBe(404);

    // Project A's scoped token STILL cannot create, delete, or change project connections
    expect(
      (
        await apiReq(env, "/api/shared-files", claireAToken, {
          body: { title: "New", content: "x" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await apiReq(env, `/api/shared-files/${sharedAB.id}`, claireAToken, {
          method: "DELETE",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await apiReq(
          env,
          `/api/shared-files/${sharedAB.id}/projects/${projC.project.id}`,
          claireAToken,
          { method: "POST", body: {} },
        )
      ).status,
    ).toBe(403);

    // MCP update_shared_file also updates connected shared files (by slug) and rejects unconnected ones
    const mcpOk = await mcpCall(env, claireAToken, "tools/call", {
      name: "update_shared_file",
      arguments: {
        id: sharedAB.slug,
        content: "Updated via MCP.",
        wake: true,
      },
    });
    const mcpOkParsed = JSON.parse(
      (mcpOk.json?.result as { content: Array<{ text: string }> }).content[0].text,
    ) as {
      changed: boolean;
      wokenProjectIds: string[];
      sharedFile: { version: number; content: string };
    };
    expect(mcpOkParsed.changed).toBe(true);
    expect(mcpOkParsed.sharedFile.version).toBe(4);
    expect(mcpOkParsed.sharedFile.content).toBe("Updated via MCP.");
    expect(mcpOkParsed.wokenProjectIds).toEqual([projB.project.id]);

    const mcpUnconnected = await mcpCall(env, claireAToken, "tools/call", {
      name: "update_shared_file",
      arguments: {
        id: sharedC.id,
        content: "Nope",
      },
    });
    expect((mcpUnconnected.json?.result as { isError?: boolean }).isError).toBe(
      true,
    );
  });
});
