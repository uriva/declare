import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import app from "../worker/index";
import type { Env } from "../worker/types";
import {
  acquireProjectLock,
  checkExternalWakeStorm,
  claimProjectWatcher,
  createApiToken,
  isAllowedForHumanToken,
} from "../worker/lib/controlPlane";
import { sha256Hex } from "../worker/lib/crypto";
import { deleteProject, runCronTick } from "../worker/lib/orchestrator";
import { createProject, commitDocVersion } from "../worker/lib/store";
import {
  controlProjectAgent,
  createProjectAgents,
  getProjectAgent,
  getProjectLiveDelta,
  heartbeatProjectAgent,
  listBoardMessages,
  listProjectAgents,
  parkProjectAgent,
  postBoardMessage,
} from "../worker/lib/swarm";

/** Real SQLite-backed D1 shim applying all actual migrations/*.sql */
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

const req = (
  path: string,
  init: RequestInit,
  env: Env,
) =>
  app.fetch(
    new Request(`https://declare.test${path}`, init),
    env,
    { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext,
  );

describe("swarm roster, persistent board, atomic CAS, and experiment engine (real SQLite)", () => {
  it("enforces atomic SQLite CAS on acquireProjectLock and claimProjectWatcher", async () => {
    const { db } = createSqliteD1();
    const t0 = 1_750_000_000_000;

    const l1 = await acquireProjectLock(db, {
      projectId: "prj_cas",
      scope: "issue:7",
      owner: "worker-a",
      note: "editing parser",
      ttlSeconds: 300,
      now: t0,
    });
    expect(l1.acquired).toBe(true);
    expect(l1.lock.owner).toBe("worker-a");

    // Different owner blocked while active
    const l2 = await acquireProjectLock(db, {
      projectId: "prj_cas",
      scope: "issue:7",
      owner: "worker-b",
      ttlSeconds: 300,
      now: t0 + 60_000,
    });
    expect(l2.acquired).toBe(false);
    expect(l2.heldBy?.owner).toBe("worker-a");

    // Same owner renews preserving acquiredAt
    const l3 = await acquireProjectLock(db, {
      projectId: "prj_cas",
      scope: "issue:7",
      owner: "worker-a",
      ttlSeconds: 300,
      now: t0 + 120_000,
    });
    expect(l3.acquired).toBe(true);
    expect(l3.lock.acquiredAt).toBe(t0);

    // Expired lock can be claimed cleanly without force
    const l4 = await acquireProjectLock(db, {
      projectId: "prj_cas",
      scope: "issue:7",
      owner: "worker-b",
      ttlSeconds: 300,
      now: t0 + 500_000,
    });
    expect(l4.acquired).toBe(true);
    expect(l4.lock.owner).toBe("worker-b");

    // Watcher CAS + takeover
    const w1 = await claimProjectWatcher(db, {
      projectId: "prj_cas",
      watcherId: "host-1",
      label: "macbook",
      now: t0,
    });
    expect(w1.claimed).toBe(true);
    expect(w1.isNewConnection).toBe(true);

    const wBlocked = await claimProjectWatcher(db, {
      projectId: "prj_cas",
      watcherId: "host-2",
      label: "linux",
      now: t0 + 5_000,
    });
    expect(wBlocked.claimed).toBe(false);
    expect(wBlocked.activeWatcher?.watcherId).toBe("host-1");

    const wTaken = await claimProjectWatcher(db, {
      projectId: "prj_cas",
      watcherId: "host-2",
      label: "linux",
      takeover: true,
      now: t0 + 6_000,
    });
    expect(wTaken.claimed).toBe(true);
    expect(wTaken.state.activeWatcherId).toBe("host-2");
  });

  it("spawns single and sharded workers, routes @mentions/@group/@all, and tracks cursors", async () => {
    const { db } = createSqliteD1();
    const { project } = await createProject(db, {
      name: "Swarm Demo",
      ownerEmail: "owner@example.com",
      initialContent: "# Goals\nShip swarm demo.\n",
    });

    // Spawn sharded authors + 1 verifier
    const sharded = await createProjectAgents(db, {
      projectId: project.id,
      name: "author",
      role: "worker",
      brief: "Implement feature",
      tasks: ["module A", "module B"],
      workspaceMode: "share",
      workspaceBranch: "dcl/demo/author",
    });
    expect(sharded.agents.map((a) => a.name)).toEqual(["author-1", "author-2"]);
    expect(sharded.messages.map((m) => m.seq)).toEqual([1, 2]);
    expect(sharded.wakeEvents.map((w) => w.targetAgent)).toEqual(["author-1", "author-2"]);
    expect(sharded.wakeEvents[0].payload?.workspaceBranch).toBe("dcl/demo/author");

    const verifier = await createProjectAgents(db, {
      projectId: project.id,
      name: "verifier",
      role: "verifier",
      brief: "Verify all modules",
    });
    expect(verifier.agents[0].name).toBe("verifier");
    expect(verifier.messages[0].seq).toBe(3);

    // Park verifier in mentions-only mode, park author-2 in 'all' mode
    await parkProjectAgent(db, {
      projectId: project.id,
      name: "verifier",
      lastReadSeq: 3,
      wakeMode: "mentions",
    });
    await parkProjectAgent(db, {
      projectId: project.id,
      name: "author-2",
      lastReadSeq: 3,
      wakeMode: "all",
    });

    // author-1 posts mentioning only @verifier -> wakes verifier (mention) + author-2 (wakeMode=all), NOT author-1
    const post1 = await postBoardMessage(db, {
      projectId: project.id,
      agent: "author-1",
      text: "@verifier ready for check on #1",
      park: true,
    });
    expect(post1.message.seq).toBe(4);
    expect(post1.wokenAgents.sort()).toEqual(["author-2", "verifier"]);

    // Group prefix mention @author wakes both author-1 and author-2, not verifier
    const post2 = await postBoardMessage(db, {
      projectId: project.id,
      agent: "verifier",
      text: "@author please fix lint errors",
    });
    expect(post2.message.seq).toBe(5);
    expect(post2.wokenAgents.sort()).toEqual(["author-1", "author-2"]);

    // Reading board as verifier auto-advances last_read_seq
    const readRes = await listBoardMessages(db, project.id, {
      since: 3,
      readerAgent: "verifier",
    });
    expect(readRes.messages.map((m) => m.seq)).toEqual([4, 5]);
    const verifierAfter = await getProjectAgent(db, project.id, "verifier");
    expect(verifierAfter?.lastReadSeq).toBe(5);

    // Control action bumps controlId and enqueues agent.control wake (exempt from wake storm)
    const ctrl = await controlProjectAgent(db, {
      projectId: project.id,
      name: "author-1",
      action: "switch_model",
      model: "claude-sonnet-4-6",
      actor: "owner@example.com",
    });
    expect(ctrl.controlId).toBe(1);
    expect(ctrl.wakeEvent.kind).toBe("agent.control");
    expect(ctrl.wakeEvent.targetAgent).toBe("author-1");

    const storm = await checkExternalWakeStorm(db, {
      projectId: project.id,
      actor: "owner@example.com",
      kind: "agent.control",
    });
    expect(storm.throttled).toBe(false);

    // Heartbeat acks controlId and clears desired_action
    const hb = await heartbeatProjectAgent(db, {
      projectId: project.id,
      name: "author-1",
      state: "working",
      model: "claude-sonnet-4-6",
      activityText: "Running vitest",
      ackControlId: 1,
    });
    expect(hb.desiredAction).toBe("none");
    expect(hb.ackedControlId).toBe(1);
    expect(hb.activityText).toBe("Running vitest");

    // Live delta returns compact swarm + board state
    const delta = await getProjectLiveDelta(db, project.id, { sinceBoardSeq: 3 });
    expect(delta.latestBoardSeq).toBe(5);
    expect(delta.boardMessages.map((m) => m.seq)).toEqual([4, 5]);
    expect(delta.agents.length).toBeGreaterThanOrEqual(3);
  });

  it("enforces coordinator-only finish_cycle, per-agent acks, human-token blocking, and full experiment lifecycle", async () => {
    const { db } = createSqliteD1();
    const env = makeEnv(db);
    const { project } = await createProject(db, {
      name: "Growth Lab",
      ownerEmail: "owner@example.com",
      initialContent: "# Goals\nGrow signups.\n",
    });

    // Commit doc with a cached Home widget so experiment auto-snapshots baseline
    const widgetCode = `// title: Weekly Signups\nmain = () => { return { value: "42", current: 42 } }`;
    const docContent = `# Goals\nReach 200 weekly signups.\n\n\`\`\`widget\n${widgetCode}\n\`\`\`\n`;
    await commitDocVersion(db, project.id, docContent, "owner@example.com", {
      message: "Add widget",
    });
    const widgetHash = await sha256Hex(widgetCode);
    await db
      .prepare(
        `INSERT INTO widget_cache (project_id, code_hash, result_json, fetched_at)
         VALUES (?, ?, ?, ?)`,
      )
      .bind(
        project.id,
        widgetHash,
        JSON.stringify({ title: "Weekly Signups", value: "42", current: 42 }),
        Date.now(),
      )
      .run();

    const { token: agentToken } = await createApiToken(db, {
      userEmail: "owner@example.com",
      name: "CLI",
      scope: "agent",
    });

    // Human token must NOT be allowed on /agents or /board
    expect(isAllowedForHumanToken("GET", `/api/projects/${project.id}/agents`)).toBe(false);
    expect(isAllowedForHumanToken("POST", `/api/projects/${project.id}/agents`)).toBe(false);
    expect(isAllowedForHumanToken("GET", `/api/projects/${project.id}/board`)).toBe(false);
    expect(isAllowedForHumanToken("POST", `/api/projects/${project.id}/board`)).toBe(false);

    // Non-coordinator worker is blocked from calling finish_cycle (403 coordinator_only)
    const blockedFinish = await req(
      `/api/projects/${project.id}/agent/finish_cycle`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${agentToken}`,
          "Content-Type": "application/json",
          "X-Declare-Agent": "verifier",
          "X-Declare-Role": "verifier",
        },
        body: JSON.stringify({ summary: "Tried to finish" }),
      },
      env,
    );
    expect(blockedFinish.status).toBe(403);
    const blockedJson = (await blockedFinish.json()) as { code?: string };
    expect(blockedJson.code).toBe("coordinator_only");

    // Open a first-class experiment issue with auto-baseline snapshot & auto evalAt wake
    const evalAt = Date.now() + 60_000;
    const openExpRes = await req(
      `/api/projects/${project.id}/agent/open_issue`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${agentToken}`,
          "Content-Type": "application/json",
          "X-Declare-Agent": "experimenter",
          "X-Declare-Role": "experimenter",
        },
        body: JSON.stringify({
          title: "Interactive live preview before signup",
          body: "Testing whether letting visitors try the tool pre-signup doubles conversion.",
          kind: "experiment",
          experiment: {
            hypothesis: "Pre-signup interactive preview doubles weekly signups",
            lever: "activation",
            blastRadius: "auto",
            cheapestTest: "50/50 flag on /try for 7d",
            winCriteria: ">= 70 weekly signups",
            killCriteria: "< 50 weekly signups",
            evalAt,
          },
        }),
      },
      env,
    );
    expect(openExpRes.status).toBe(200);

    // Verify auto-baseline & evalAt persisted on issue
    const detailRes = await req(
      `/api/projects/${project.id}`,
      {
        headers: { Authorization: `Bearer ${agentToken}` },
      },
      env,
    );
    const detail = (await detailRes.json()) as {
      issues: Array<{
        number: number;
        kind: string;
        nextWakeAt: number | null;
        experiment?: { baseline?: { widget?: string; value?: string | number } };
      }>;
    };
    const expIssue = detail.issues.find((i) => i.kind === "experiment");
    expect(expIssue).toBeDefined();
    expect(expIssue?.nextWakeAt).toBe(evalAt);
    expect(expIssue?.experiment?.baseline?.widget).toBe("Weekly Signups");
    expect(expIssue?.experiment?.baseline?.value).toBe("42");

    // Advance clock past evalAt and run cron -> emits experiment.eval_due wake
    await runCronTick(env, evalAt + 5_000);
    const wakeRows = await db
      .prepare("SELECT kind, summary FROM wake_events WHERE project_id = ? ORDER BY id DESC")
      .bind(project.id)
      .all();
    expect(
      (wakeRows.results as Array<{ kind: string }>).some((r) => r.kind === "experiment.eval_due"),
    ).toBe(true);

    // Record verdict & close issue
    const verdictRes = await req(
      `/api/projects/${project.id}/agent/experiment_verdict`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${agentToken}`,
          "Content-Type": "application/json",
          "X-Declare-Agent": "experimenter",
          "X-Declare-Role": "experimenter",
        },
        body: JSON.stringify({
          issueNumber: expIssue!.number,
          verdict: "scale",
          learning: "Signups rose from 42 to 86 (+105%); rolling out to 100%.",
          closureReceipt: "posthog:weekly-signups=86",
        }),
      },
      env,
    );
    expect(verdictRes.status).toBe(200);
    const verdictBody = (await verdictRes.json()) as {
      issue: { status: string; experiment: { verdict: string; learning: string } };
    };
    expect(verdictBody.issue.status).toBe("closed");
    expect(verdictBody.issue.experiment.verdict).toBe("scale");
    expect(verdictBody.issue.experiment.learning).toContain("42 to 86");

    // Per-agent ack must NOT advance coordinator's global ackedEventId
    await createProjectAgents(db, {
      projectId: project.id,
      name: "worker-1",
      brief: "Do work",
    });
    const ackWorkerRes = await req(
      `/api/projects/${project.id}/events/ack`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${agentToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ agentName: "worker-1", eventIds: [99] }),
      },
      env,
    );
    expect(ackWorkerRes.status).toBe(200);
    const ackJson = (await ackWorkerRes.json()) as {
      ackedEventId: number;
      agentAckedEventId: number;
    };
    expect(ackJson.ackedEventId).toBe(0);
    expect(ackJson.agentAckedEventId).toBe(99);
    expect((await getProjectAgent(db, project.id, "worker-1"))?.lastWakeId).toBe(99);

    // deleteProject cleanly wipes project_agents, board_messages, proactive_state
    await deleteProject(env, project);
    const leftAgents = await db
      .prepare("SELECT COUNT(*) AS cnt FROM project_agents WHERE project_id = ?")
      .bind(project.id)
      .first();
    const leftBoard = await db
      .prepare("SELECT COUNT(*) AS cnt FROM board_messages WHERE project_id = ?")
      .bind(project.id)
      .first();
    expect(Number((leftAgents as { cnt: number }).cnt)).toBe(0);
    expect(Number((leftBoard as { cnt: number }).cnt)).toBe(0);
  });

  it("normalizes X-Declare-Agent: coordinator to claire on issues/comments/events and avoids duplicate claire/coordinator rows in project_agents", async () => {
    const { db } = createSqliteD1();
    const env = makeEnv(db);
    const { project } = await createProject(db, {
      name: "Identity Canon",
      ownerEmail: "owner@example.com",
      initialContent: "# Goals\nKeep attribution clean.\n",
    });

    const { token: agentToken } = await createApiToken(db, {
      userEmail: "owner@example.com",
      name: "CLI",
      scope: "agent",
    });

    // 1. Open issue with X-Declare-Agent: coordinator -> assigneeLabel & comment/event actor must be "claire"
    const openRes = await req(
      `/api/projects/${project.id}/agent/open_issue`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${agentToken}`,
          "Content-Type": "application/json",
          "X-Declare-Agent": "coordinator",
          "X-Declare-Role": "coordinator",
        },
        body: JSON.stringify({
          title: "Submit directory listing",
          body: "Tracking automated listing check.",
          assigneeType: "bot",
        }),
      },
      env,
    );
    expect(openRes.status).toBe(200);

    // Comment with X-Declare-Agent: Coordinator (mixed case)
    const commentRes = await req(
      `/api/projects/${project.id}/agent/comment_issue`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${agentToken}`,
          "Content-Type": "application/json",
          "X-Declare-Agent": "Coordinator",
          "X-Declare-Role": "coordinator",
        },
        body: JSON.stringify({
          issueNumber: 1,
          body: "Still waiting on automated scan.",
          reassignTo: "bot",
        }),
      },
      env,
    );
    expect(commentRes.status).toBe(200);

    // Open a human-assigned child issue passing numeric parentIssueId ("1")
    const childRes = await req(
      `/api/projects/${project.id}/agent/open_issue`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${agentToken}`,
          "Content-Type": "application/json",
          "X-Declare-Agent": "coordinator",
          "X-Declare-Role": "coordinator",
        },
        body: JSON.stringify({
          title: "Complete PulseMCP form",
          body: "Please paste the URL and submit the form.",
          parentIssueId: "1",
          assigneeType: "human",
          actions: [
            { label: "Done", style: "primary" },
            { label: "Skip for now" },
          ],
        }),
      },
      env,
    );
    expect(childRes.status).toBe(200);

    // Non-coordinator worker name must be preserved (not collapsed to claire)
    const workerCommentRes = await req(
      `/api/projects/${project.id}/agent/comment_issue`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${agentToken}`,
          "Content-Type": "application/json",
          "X-Declare-Agent": "verifier",
          "X-Declare-Role": "verifier",
        },
        body: JSON.stringify({
          issueNumber: 1,
          body: "Verified endpoint health.",
        }),
      },
      env,
    );
    expect(workerCommentRes.status).toBe(200);

    const detailRes = await req(
      `/api/projects/${project.id}`,
      { headers: { Authorization: `Bearer ${agentToken}` } },
      env,
    );
    const detail = (await detailRes.json()) as {
      issues: Array<{
        id: string;
        number: number;
        assigneeLabel: string;
        parentIssueId: string | null;
        comments: Array<{ author: string; body: string }>;
      }>;
    };
    const issue1 = detail.issues.find((i) => i.number === 1)!;
    const issue2 = detail.issues.find((i) => i.number === 2)!;
    expect(issue1.assigneeLabel).toBe("claire");
    expect(issue1.comments.map((c) => c.author)).toEqual(["claire", "verifier"]);
    expect(issue2.parentIssueId).toBe(issue1.id);

    // 2. Seed a legacy `coordinator` row in project_agents, then heartbeat/control/park as both `claire` and `coordinator`
    const t0 = Date.now() - 10_000;
    await db
      .prepare(
        `INSERT INTO project_agents
         (project_id, name, role, state, last_read_seq, last_post_seq, last_wake_id, control_id, acked_control_id, created_at, updated_at)
         VALUES (?, 'coordinator', 'coordinator', 'waiting', 4, 2, 10, 1, 1, ?, ?)`,
      )
      .bind(project.id, t0, t0)
      .run();

    // Heartbeat via HTTP as `claire` -> consolidates legacy `coordinator` row with zero duplicates
    const hbClaire = await req(
      `/api/projects/${project.id}/agents/claire/heartbeat`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${agentToken}`,
          "Content-Type": "application/json",
          "X-Declare-Agent": "claire",
        },
        body: JSON.stringify({ state: "working", model: "claude-opus-4-6", activityText: "Running checks" }),
      },
      env,
    );
    expect(hbClaire.status).toBe(200);

    // Heartbeat again using legacy `coordinator` path -> updates the same `claire` row, never creates a duplicate
    const hbLegacy = await req(
      `/api/projects/${project.id}/agents/coordinator/heartbeat`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${agentToken}`,
          "Content-Type": "application/json",
          "X-Declare-Agent": "coordinator",
        },
        body: JSON.stringify({ state: "waiting", activityText: null }),
      },
      env,
    );
    expect(hbLegacy.status).toBe(200);

    const rawRows = await db
      .prepare("SELECT name, role, last_read_seq, last_wake_id FROM project_agents WHERE project_id = ?")
      .bind(project.id)
      .all();
    expect(rawRows.results).toHaveLength(1);
    expect((rawRows.results[0] as { name: string; role: string; last_read_seq: number }).name).toBe("claire");
    expect((rawRows.results[0] as { name: string; role: string }).role).toBe("coordinator");
    expect((rawRows.results[0] as { last_read_seq: number }).last_read_seq).toBe(4);

    // getProjectAgent and listProjectAgents treat `coordinator` and `claire` as full aliases
    const listed = await listProjectAgents(db, project.id);
    expect(listed).toHaveLength(1);
    expect(listed[0].name).toBe("claire");
    expect(listed[0].role).toBe("coordinator");
    expect((await getProjectAgent(db, project.id, "coordinator"))?.name).toBe("claire");
    expect((await getProjectAgent(db, project.id, "claire"))?.name).toBe("claire");

    // Control via `coordinator` aliases to `claire` without duplicating rows
    const ctrl = await controlProjectAgent(db, {
      projectId: project.id,
      name: "coordinator",
      action: "switch_model",
      model: "claude-sonnet-4-6",
      actor: "owner@example.com",
    });
    expect(ctrl.agent.name).toBe("claire");
    expect(ctrl.wakeEvent.targetAgent).toBe("claire");
    expect((await listProjectAgents(db, project.id))).toHaveLength(1);

    // Board mentions: worker mentioning @coordinator or @claire both wake `claire`
    await createProjectAgents(db, {
      projectId: project.id,
      name: "verifier",
      role: "verifier",
      brief: "Check build",
    });
    const mentionCoord = await postBoardMessage(db, {
      projectId: project.id,
      agent: "verifier",
      text: "@coordinator [done] All tests green.",
    });
    expect(mentionCoord.wokenAgents).toEqual(["claire"]);

    const mentionClaire = await postBoardMessage(db, {
      projectId: project.id,
      agent: "verifier",
      text: "@claire follow-up note.",
    });
    expect(mentionClaire.wokenAgents).toEqual(["claire"]);

    // Posting as `coordinator` normalizes board author to `claire` and does NOT self-wake
    const coordPost = await postBoardMessage(db, {
      projectId: project.id,
      agent: "coordinator",
      text: "@claire internal check",
    });
    expect(coordPost.message.agent).toBe("claire");
    expect(coordPost.wokenAgents).toEqual([]);
  });

  it("tracks issueNumber on spawn/heartbeat/park/disconnect and updates live issue activity via update_issue_activity", async () => {
    const { db } = createSqliteD1();
    const env = makeEnv(db);
    const { project } = await createProject(db, {
      name: "Live Doing Demo",
      ownerEmail: "owner@example.com",
      initialContent: "# Status\nLive demo.\n",
    });
    const { token: agentToken } = await createApiToken(db, {
      userEmail: "owner@example.com",
      projectId: project.id,
      name: "Agent token",
      scope: "agent",
    });

    // Open an issue
    const openRes = await req(
      `/api/projects/${project.id}/agent/open_issue`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${agentToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          title: "Fix Stripe webhook retry",
          body: "Webhook retries drop idempotency key.",
          assigneeType: "bot",
        }),
      },
      env,
    );
    expect(openRes.status).toBe(200);
    const openJson = (await openRes.json()) as { issue: { number: number; id: string } };
    const issueNum = openJson.issue.number;

    // Acquire lock on issue:<N>
    const lockRes = await req(
      `/api/projects/${project.id}/locks/acquire`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${agentToken}`,
          "Content-Type": "application/json",
          "X-Declare-Agent": "claire",
        },
        body: JSON.stringify({
          scope: `issue:${issueNum}`,
          note: "Initial investigation",
        }),
      },
      env,
    );
    expect(lockRes.status).toBe(200);

    // Update live issue status via update_issue_activity -> updates worker run & syncs active lock note
    const statusRes = await req(
      `/api/projects/${project.id}/agent/update_issue_activity`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${agentToken}`,
          "Content-Type": "application/json",
          "X-Declare-Agent": "claire",
        },
        body: JSON.stringify({
          issueNumber: issueNum,
          status: "Running Stripe idempotency tests",
        }),
      },
      env,
    );
    expect(statusRes.status).toBe(200);

    // Heartbeat with issueNumber attaches live agent activity to the issue
    const hbRes = await req(
      `/api/projects/${project.id}/agents/claire/heartbeat`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${agentToken}`,
          "Content-Type": "application/json",
          "X-Declare-Agent": "claire",
        },
        body: JSON.stringify({
          state: "working",
          activityText: "Editing webhook.ts",
          issueNumber: issueNum,
        }),
      },
      env,
    );
    expect(hbRes.status).toBe(200);

    // Spawn a worker referencing `issue #<N>` in brief -> automatically binds issueNumber
    const spawnRes = await req(
      `/api/projects/${project.id}/agents`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${agentToken}`,
          "Content-Type": "application/json",
          "X-Declare-Agent": "claire",
        },
        body: JSON.stringify({
          name: "fixer",
          brief: `Investigate issue #${issueNum} logs`,
        }),
      },
      env,
    );
    expect(spawnRes.status).toBe(201);
    const spawnJson = (await spawnRes.json()) as {
      agent: { issueNumber: number | null };
      wakeEvents: Array<{ payload: { issueNumber?: number } }>;
    };
    expect(spawnJson.agent.issueNumber).toBe(issueNum);
    expect(spawnJson.wakeEvents[0].payload.issueNumber).toBe(issueNum);

    // Live delta includes synced lock note, running worker step, and agent issueNumber
    const delta = await getProjectLiveDelta(db, project.id);
    const claireAgent = delta.agents.find((a) => a.name === "claire");
    expect(claireAgent?.issueNumber).toBe(issueNum);
    expect(claireAgent?.activityText).toBe("Editing webhook.ts");
    const issueLock = delta.locks.find((l) => l.scope === `issue:${issueNum}`);
    expect(issueLock?.note).toBe("Running Stripe idempotency tests");
    const issueRun = delta.runs.find(
      (r) => r.role === "worker" && r.issueNumber === issueNum && r.status === "running",
    );
    expect(issueRun?.currentStep).toBe("Running Stripe idempotency tests");

    // Claim watcher then disconnect -> clears working agents and running runs
    await claimProjectWatcher(db, {
      projectId: project.id,
      watcherId: "watcher-live-1",
      label: "devbox",
    });
    const disconnectRes = await req(
      `/api/projects/${project.id}/events/disconnect`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${agentToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ watcherId: "watcher-live-1" }),
      },
      env,
    );
    expect(disconnectRes.status).toBe(200);

    const afterDisconnect = await getProjectLiveDelta(db, project.id);
    expect(afterDisconnect.watcherOnline).toBe(false);
    const claireAfter = afterDisconnect.agents.find((a) => a.name === "claire");
    expect(claireAfter?.state).toBe("waiting");
    expect(claireAfter?.activityText).toBeNull();
    expect(claireAfter?.issueNumber).toBeNull();
    expect(afterDisconnect.runs.every((r) => r.status !== "running")).toBe(true);
  });
});
