import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { Project } from "../src/types";
import type { Env } from "../worker/types";
import {
  registerControlPlaneRoutes,
  type WorkerVariables,
} from "../worker/lib/agentApi";
import {
  buildDirectWakePayload,
  markClaireStartingIfWatched,
  wakeProjectAgents,
} from "../worker/lib/orchestrator";

describe("buildDirectWakePayload", () => {
  it("builds a manual ping payload when prompt is empty or whitespace", () => {
    const res = buildDirectWakePayload({
      actorEmail: "owner@example.com",
      prompt: "   \n  ",
    });
    expect(res.reason).toBe("Manual ping");
    expect(res.taskDescription).toContain("Manual ping from owner@example.com");
    expect(res.eventMetadata).toEqual({ requestedBy: "owner@example.com" });
  });

  it("frames direct user requests cleanly and preserves full multiline text", () => {
    const prompt = "Check #11 status\n\nAnd add a conversion funnel widget.";
    const res = buildDirectWakePayload({
      actorEmail: "alice@example.com",
      prompt,
    });
    expect(res.reason).toBe(
      "Request: Check #11 status And add a conversion funnel widget.",
    );
    expect(res.taskDescription).toContain(
      "Direct request from alice@example.com",
    );
    expect(res.taskDescription).toContain(prompt);
    expect(res.eventMetadata).toEqual({
      requestedBy: "alice@example.com",
      prompt,
    });
  });

  it("truncates long single-line reasons while keeping the full prompt intact", () => {
    const longPrompt = "A".repeat(250);
    const res = buildDirectWakePayload({
      actorEmail: "owner@example.com",
      prompt: longPrompt,
    });
    expect(res.reason.length).toBeLessThanOrEqual(140);
    expect(res.reason.endsWith("...")).toBe(true);
    expect(res.taskDescription).toContain(longPrompt);
    expect(res.eventMetadata.prompt).toBe(longPrompt);
  });
});

describe("wakeProjectAgents immediate run creation", () => {
  const makeEnv = (hasActiveWatcher: boolean): Env => {
    let wakeSeq = 0;
    const runs: Array<Record<string, unknown>> = [];
    const now = Date.now();
    const db = {
      prepare(sql: string) {
        return {
          bind(...args: unknown[]) {
            return {
              async first() {
                if (sql.includes("INSERT INTO wake_events")) {
                  wakeSeq += 1;
                  return {
                    id: wakeSeq,
                    project_id: args[0],
                    kind: args[1],
                    actor: args[2],
                    summary: args[3],
                    payload_json: args[4],
                    cause_event_id: args[5],
                    created_at: args[6],
                  };
                }
                if (sql.includes("FROM project_agent_state")) {
                  if (!hasActiveWatcher) return null;
                  return {
                    project_id: args[0],
                    active_watcher_id: "host-prj_1",
                    active_watcher_label: "laptop",
                    connected_at: now - 5_000,
                    last_seen_at: now - 1_000,
                    acked_event_id: 0,
                  };
                }
                if (sql.includes("FROM agent_runs") && sql.includes("role = 'claire'")) {
                  return runs.find((r) => r.status === "running") ?? null;
                }
                return null;
              },
              async run() {
                if (sql.includes("INSERT INTO agent_runs")) {
                  runs.push({
                    id: args[0],
                    project_id: args[1],
                    agent_name: args[2],
                    role: args[3],
                    issue_id: args[4],
                    issue_number: args[5],
                    status: "running",
                    current_step: args[6],
                    conversations_link: args[7],
                    started_at: args[8],
                    updated_at: args[9],
                  });
                }
                return { success: true, meta: { changes: 1 } };
              },
            };
          },
        };
      },
    } as unknown as D1Database;
    return { DB: db } as Env;
  };

  const project: Project = {
    id: "prj_1",
    slug: "test-proj",
    name: "Test",
    ownerEmail: "uri@example.com",
    status: "active",
    repoSlug: null,
    githubWebhookSecret: "secret_1",
    claireBotId: null,
    claireChatLink: null,
    claireConversationsLink: null,
    claireViewChatGroupId: null,
    maxOpenIssues: 30,
    maxHumanIssues: 3,
    createdAt: 1000,
    updatedAt: 1000,
  };

  it("starts and returns an active AgentRun immediately when a watcher is connected", async () => {
    const res = await wakeProjectAgents(makeEnv(true), project, {
      kind: "manual.request",
      reason: "Request: check signup funnel",
      actorEmail: "uri@example.com",
    });

    expect(res.woken).toBe(true);
    expect(res.wakeEvent?.id).toBe(1);
    expect(res.run).toMatchObject({
      projectId: "prj_1",
      agentName: "claire",
      role: "claire",
      status: "running",
      currentStep: "Starting: Request: check signup funnel",
    });
  });

  it("returns run: null when no watcher is connected", async () => {
    const res = await wakeProjectAgents(makeEnv(false), project, {
      kind: "manual.request",
      reason: "Request: check signup funnel",
      actorEmail: "uri@example.com",
    });

    expect(res.woken).toBe(true);
    expect(res.wakeEvent?.id).toBe(1);
    expect(res.run).toBeNull();
  });

  it("markClaireStartingIfWatched creates a running Claire row only when a watcher is connected", async () => {
    const activeRun = await markClaireStartingIfWatched(
      makeEnv(true).DB,
      project.id,
      "GitHub issue #824 opened",
    );
    expect(activeRun).toMatchObject({
      projectId: "prj_1",
      agentName: "claire",
      role: "claire",
      status: "running",
      currentStep: "Starting: GitHub issue #824 opened",
    });

    const inactiveRun = await markClaireStartingIfWatched(
      makeEnv(false).DB,
      project.id,
      "GitHub issue #824 opened",
    );
    expect(inactiveRun).toBeNull();
  });

  it("starts a live Claire run immediately on waking webhooks and POST /events when watched (and skips log-only webhooks)", async () => {
    const createTestApp = (opts: { hasWatcher: boolean; filterCode?: string | null }) => {
      let wakeSeq = 0;
      const insertedRuns: Array<Record<string, unknown>> = [];
      const now = Date.now();
      const db = {
        prepare(sql: string) {
          return {
            bind(...args: unknown[]) {
              return {
                async all() {
                  return { results: [] };
                },
                async first() {
                  if (sql.includes("FROM project_webhooks") && sql.includes("token_hash")) {
                    return {
                      id: "whk_1",
                      project_id: project.id,
                      name: "github",
                      token_hash: args[0],
                      token_prefix: "whk_test",
                      secret_name: null,
                      signature_header: null,
                      filter_code: opts.filterCode ?? null,
                      created_at: now - 10_000,
                      last_triggered_at: null,
                      trigger_count: 0,
                    };
                  }
                  if (sql.includes("FROM projects WHERE id = ?")) {
                    return {
                      id: project.id,
                      slug: project.slug,
                      name: project.name,
                      owner_email: project.ownerEmail,
                      status: project.status,
                      repo_slug: null,
                      github_webhook_secret: project.githubWebhookSecret,
                      claire_bot_id: null,
                      claire_chat_link: null,
                      claire_conversations_link: null,
                      claire_view_chat_group_id: null,
                      max_open_issues: 30,
                      max_human_issues: 3,
                      created_at: project.createdAt,
                      updated_at: project.updatedAt,
                    };
                  }
                  if (sql.includes("SELECT COUNT(*) AS cnt") && sql.includes("FROM wake_events")) {
                    return { cnt: 0 };
                  }
                  if (sql.includes("INSERT INTO wake_events")) {
                    wakeSeq += 1;
                    return {
                      id: wakeSeq,
                      project_id: args[0],
                      kind: args[1],
                      actor: args[2],
                      summary: args[3],
                      payload_json: args[4],
                      cause_event_id: args[5],
                      created_at: args[6],
                    };
                  }
                  if (sql.includes("FROM project_agent_state")) {
                    if (!opts.hasWatcher) return null;
                    return {
                      project_id: args[0],
                      active_watcher_id: "host-prj_1",
                      active_watcher_label: "laptop",
                      connected_at: now - 5_000,
                      last_seen_at: now - 1_000,
                      acked_event_id: 0,
                    };
                  }
                  if (sql.includes("FROM agent_runs") && sql.includes("role = 'claire'")) {
                    return insertedRuns.find((r) => r.status === "running") ?? null;
                  }
                  return null;
                },
                async run() {
                  if (sql.includes("INSERT INTO agent_runs")) {
                    insertedRuns.push({
                      id: args[0],
                      project_id: args[1],
                      agent_name: args[2],
                      role: args[3],
                      status: "running",
                      current_step: args[6],
                      started_at: args[8],
                      updated_at: args[9],
                    });
                  }
                  return { success: true, meta: { changes: 1 } };
                },
              };
            },
          };
        },
      } as unknown as D1Database;

      const app = new Hono<{ Bindings: Env; Variables: WorkerVariables }>();
      app.use("*", async (c, next) => {
        c.set("userEmail", project.ownerEmail);
        c.set("authType", "token");
        c.set("tokenScope", "agent");
        await next();
      });
      registerControlPlaneRoutes(app, {
        getProjectAccess: async () => ({ project, role: "admin" }),
        runInBackground: (_c, task) => {
          void task;
        },
      });
      return { app, env: { DB: db, VAULT_KEY: "test-key" } as unknown as Env, insertedRuns };
    };

    // 1. Waking webhook creates a running Claire run immediately when watched
    const wakingHook = createTestApp({
      hasWatcher: true,
      filterCode: `main = (body: any) => ({ log: true, notify: true, summary: "GitHub issue #" + body.number + " opened" })`,
    });
    const hookRes = await wakingHook.app.request(
      "http://localhost/hooks/tok_1",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ number: 824 }),
      },
      wakingHook.env,
    );
    expect(hookRes.status).toBe(200);
    expect(wakingHook.insertedRuns).toHaveLength(1);
    expect(wakingHook.insertedRuns[0].current_step).toBe(
      "Starting: GitHub issue #824 opened",
    );

    // 2. Log-only webhook (notify: false) does NOT show a working spinner
    const quietHook = createTestApp({
      hasWatcher: true,
      filterCode: `main = (body: any) => ({ log: true, notify: false, summary: "GitHub issue #" + body.number + " labeled" })`,
    });
    const quietRes = await quietHook.app.request(
      "http://localhost/hooks/tok_1",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ number: 824 }),
      },
      quietHook.env,
    );
    expect(quietRes.status).toBe(200);
    expect(quietHook.insertedRuns).toHaveLength(0);

    // 3. POST /api/projects/:id/events with wake: true starts a live Claire run when watched
    const wakingEvent = createTestApp({ hasWatcher: true });
    const evRes = await wakingEvent.app.request(
      "http://localhost/api/projects/prj_1/events",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "ci.failed",
          summary: "Nightly test suite failed",
          wake: true,
        }),
      },
      wakingEvent.env,
    );
    expect(evRes.status).toBe(201);
    expect(wakingEvent.insertedRuns).toHaveLength(1);
    expect(wakingEvent.insertedRuns[0].current_step).toBe(
      "Starting: Nightly test suite failed",
    );
  });
});
