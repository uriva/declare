import { describe, expect, it } from "vitest";
import { buildWakePrompt, isInterruptingWake } from "../cli/declare";
import type { Project } from "../src/types";
import type { Env } from "../worker/types";
import { isAllowedForHumanToken } from "../worker/lib/controlPlane";
import {
  GRAPH_PROJECT_WAKE_COOLDOWN_MS,
  GRAPH_SAME_HASH_COOLDOWN_MS,
  GRAPH_TRANSIENT_MIN_SPAN_MS,
  GRAPH_WAKE_GATE_HASH,
  isTransientGraphError,
  listActiveGraphFailures,
  recordGraphFailureAndMaybeWake,
  recordGraphSuccess,
} from "../worker/lib/graphHealth";

interface GraphFailureRow {
  project_id: string;
  graph_hash: string;
  kind: string;
  title: string | null;
  error_message: string;
  is_transient: number;
  consecutive_failures: number;
  first_failed_at: number;
  last_failed_at: number;
  notified_at: number | null;
}

interface WakeRow {
  id: number;
  project_id: string;
  kind: string;
  actor: string;
  summary: string;
  payload_json: string | null;
  cause_event_id: string | null;
  created_at: number;
}

const makeProject = (status: Project["status"] = "active"): Project => ({
  id: "prj_graph_test",
  slug: "graph-test",
  name: "Graph Test",
  ownerEmail: "owner@example.com",
  status,
  repoSlug: null,
  githubWebhookSecret: "secret",
  claireBotId: null,
  claireChatLink: null,
  claireConversationsLink: null,
  claireViewChatGroupId: null,
  maxOpenIssues: 30,
  maxHumanIssues: 3,
  createdAt: 1000,
  updatedAt: 1000,
});

const createGraphTestEnv = () => {
  const failures = new Map<string, GraphFailureRow>();
  const wakes: WakeRow[] = [];
  const events: Array<Record<string, unknown>> = [];
  let ackedEventId = 0;
  let nextWakeId = 1;

  const keyFor = (projectId: string, graphHash: string) =>
    `${projectId}::${graphHash}`;

  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            async first() {
              if (sql.includes("FROM graph_failures") && sql.includes("LIMIT 1")) {
                return failures.get(keyFor(String(args[0]), String(args[1]))) ?? null;
              }
              if (sql.includes("FROM project_agent_state")) {
                return {
                  project_id: String(args[0]),
                  active_watcher_id: null,
                  active_watcher_label: null,
                  connected_at: null,
                  last_seen_at: null,
                  acked_event_id: ackedEventId,
                };
              }
              if (
                sql.includes("FROM wake_events") &&
                sql.includes("kind = 'graph.broken'")
              ) {
                const projectId = String(args[0]);
                const afterId = Number(args[1]);
                const cnt = wakes.filter(
                  (w) =>
                    w.project_id === projectId &&
                    w.kind === "graph.broken" &&
                    w.id > afterId,
                ).length;
                return { cnt };
              }
              if (
                sql.includes("INSERT INTO graph_failures") &&
                sql.includes("RETURNING notified_at")
              ) {
                const projectId = String(args[0]);
                const graphHash = String(args[1]);
                const firstFailedAt = Number(args[2]);
                const lastFailedAt = Number(args[3]);
                const notifiedAt = Number(args[4]);
                const cooldownMs = Number(args[5]);
                const k = keyFor(projectId, graphHash);
                const existing = failures.get(k);
                if (!existing) {
                  const row: GraphFailureRow = {
                    project_id: projectId,
                    graph_hash: graphHash,
                    kind: "gate",
                    title: null,
                    error_message: "",
                    is_transient: 0,
                    consecutive_failures: 1,
                    first_failed_at: firstFailedAt,
                    last_failed_at: lastFailedAt,
                    notified_at: notifiedAt,
                  };
                  failures.set(k, row);
                  return { notified_at: notifiedAt };
                }
                if (
                  existing.notified_at == null ||
                  notifiedAt - existing.notified_at >= cooldownMs
                ) {
                  existing.last_failed_at = lastFailedAt;
                  existing.notified_at = notifiedAt;
                  return { notified_at: notifiedAt };
                }
                return null;
              }
              if (sql.includes("INSERT INTO wake_events")) {
                const row: WakeRow = {
                  id: nextWakeId++,
                  project_id: String(args[0]),
                  kind: String(args[1]),
                  actor: String(args[2]),
                  summary: String(args[3]),
                  payload_json: args[4] == null ? null : String(args[4]),
                  cause_event_id: args[5] == null ? null : String(args[5]),
                  created_at: Number(args[6]),
                };
                wakes.push(row);
                return row;
              }
              return null;
            },
            async all() {
              if (sql.includes("FROM graph_failures")) {
                const projectId = String(args[0]);
                const excludedHash = String(args[1]);
                const results = Array.from(failures.values())
                  .filter(
                    (r) =>
                      r.project_id === projectId &&
                      r.graph_hash !== excludedHash,
                  )
                  .sort((a, b) => b.last_failed_at - a.last_failed_at);
                return { results };
              }
              return { results: [] };
            },
            async run() {
              if (sql.includes("DELETE FROM graph_failures")) {
                failures.delete(keyFor(String(args[0]), String(args[1])));
              } else if (
                sql.includes("INSERT INTO graph_failures") &&
                !sql.includes("RETURNING notified_at")
              ) {
                const k = keyFor(String(args[0]), String(args[1]));
                failures.set(k, {
                  project_id: String(args[0]),
                  graph_hash: String(args[1]),
                  kind: String(args[2]),
                  title: args[3] == null ? null : String(args[3]),
                  error_message: String(args[4]),
                  is_transient: Number(args[5]),
                  consecutive_failures: Number(args[6]),
                  first_failed_at: Number(args[7]),
                  last_failed_at: Number(args[8]),
                  notified_at: args[9] == null ? null : Number(args[9]),
                });
              } else if (
                sql.includes("UPDATE graph_failures SET notified_at = ?")
              ) {
                const row = failures.get(
                  keyFor(String(args[1]), String(args[2])),
                );
                if (row) row.notified_at = Number(args[0]);
              } else if (sql.includes("INSERT INTO events")) {
                events.push({
                  id: String(args[0]),
                  project_id: String(args[1]),
                  action: String(args[4]),
                  summary: String(args[5]),
                });
              }
              return { success: true };
            },
          };
        },
      };
    },
  } as unknown as D1Database;

  return {
    env: { DB: db } as unknown as Env,
    failures,
    wakes,
    events,
    ackAllWakes: () => {
      ackedEventId = wakes.reduce((max, w) => Math.max(max, w.id), ackedEventId);
    },
  };
};

describe("graphHealth error classification and anti-spam notification", () => {
  it("classifies deterministic vs transient graph errors accurately", () => {
    expect(isTransientGraphError("mermaid", "Syntax error in text")).toBe(false);
    expect(
      isTransientGraphError(
        "widget",
        "Missing Vault secret: POSTHOG_PERSONAL_API_KEY",
      ),
    ).toBe(false);
    expect(
      isTransientGraphError(
        "widget",
        'Host "evil.example.com" is not in the Vault secret\'s allowed hosts (api.stripe.com).',
      ),
    ).toBe(false);
    expect(
      isTransientGraphError("widget", "Error: PostHog HTTP 400"),
    ).toBe(false);
    expect(
      isTransientGraphError("widget", "Error: PostHog HTTP 403"),
    ).toBe(false);
    expect(
      isTransientGraphError(
        "widget",
        "OAuth token refresh failed for HUBSPOT_OAUTH: invalid_grant",
      ),
    ).toBe(false);

    expect(
      isTransientGraphError("widget", "Error: PostHog HTTP 500"),
    ).toBe(true);
    expect(
      isTransientGraphError("widget", "Err: PostHog 503"),
    ).toBe(true);
    expect(
      isTransientGraphError("widget", "Error: PostHog HTTP 429"),
    ).toBe(true);
    expect(
      isTransientGraphError("widget", "The operation was aborted due to timeout"),
    ).toBe(true);
    expect(
      isTransientGraphError("widget", "Error: Stripe API request failed"),
    ).toBe(true);
  });

  it("wakes Claire once on deterministic failure and deduplicates identical retries for 24h", async () => {
    const ctx = createGraphTestEnv();
    const project = makeProject("active");
    const code = '// title: Weekly Visitors\nmain = () => { return { value: "Err" }; }';

    const r1 = await recordGraphFailureAndMaybeWake(ctx.env, {
      project,
      kind: "widget",
      code,
      title: "Weekly Visitors",
      errorMessage: "Error: PostHog HTTP 400",
      actorEmail: "uri@example.com",
      now: 1_000_000,
    });
    expect(r1.recorded).toBe(true);
    expect(r1.woke).toBe(true);
    expect(r1.reason).toBe("notified");
    expect(ctx.wakes).toHaveLength(1);
    expect(ctx.wakes[0].kind).toBe("graph.broken");

    ctx.ackAllWakes();

    const r2 = await recordGraphFailureAndMaybeWake(ctx.env, {
      project,
      kind: "widget",
      code,
      title: "Weekly Visitors",
      errorMessage: "Error: PostHog HTTP 400",
      actorEmail: "uri@example.com",
      now: 1_000_000 + GRAPH_PROJECT_WAKE_COOLDOWN_MS + 1_000,
    });
    expect(r2.woke).toBe(false);
    expect(r2.reason).toBe("graph_cooldown");
    expect(ctx.wakes).toHaveLength(1);

    const r3 = await recordGraphFailureAndMaybeWake(ctx.env, {
      project,
      kind: "widget",
      code,
      title: "Weekly Visitors",
      errorMessage: "Error: PostHog HTTP 400",
      actorEmail: "uri@example.com",
      now: 1_000_000 + GRAPH_SAME_HASH_COOLDOWN_MS + 1_000,
    });
    expect(r3.woke).toBe(true);
    expect(ctx.wakes).toHaveLength(2);
  });

  it("ignores one-off transient glitches and wakes only when transient failures persist >= 2m", async () => {
    const ctx = createGraphTestEnv();
    const project = makeProject("active");
    const code = '// title: Weekly SEO Visitors\nmain = (ph: string) => { return { value: "0" }; }';

    // 1st transient timeout -> recorded, no wake
    const t0 = 5_000_000;
    const f1 = await recordGraphFailureAndMaybeWake(ctx.env, {
      project,
      kind: "widget",
      code,
      title: "Weekly SEO Visitors",
      errorMessage: "The operation was aborted due to timeout",
      now: t0,
    });
    expect(f1.recorded).toBe(true);
    expect(f1.woke).toBe(false);
    expect(f1.reason).toBe("transient_waiting_confirmation");
    expect(ctx.wakes).toHaveLength(0);

    // Rapid retry 10s later -> still within 2m span, no wake
    const f2 = await recordGraphFailureAndMaybeWake(ctx.env, {
      project,
      kind: "widget",
      code,
      title: "Weekly SEO Visitors",
      errorMessage: "Error: PostHog HTTP 500",
      now: t0 + 10_000,
    });
    expect(f2.woke).toBe(false);
    expect(f2.reason).toBe("transient_waiting_confirmation");
    expect(ctx.wakes).toHaveLength(0);

    // Retry >= 2m later -> confirms persistent outage, wakes Claire once
    const f3 = await recordGraphFailureAndMaybeWake(ctx.env, {
      project,
      kind: "widget",
      code,
      title: "Weekly SEO Visitors",
      errorMessage: "Error: PostHog HTTP 500",
      now: t0 + GRAPH_TRANSIENT_MIN_SPAN_MS + 1_000,
    });
    expect(f3.woke).toBe(true);
    expect(f3.reason).toBe("notified");
    expect(ctx.wakes).toHaveLength(1);

    // Recovery clears the failure record cleanly
    await recordGraphSuccess(ctx.env.DB, project.id, "widget", code);
    const active = await listActiveGraphFailures(
      ctx.env.DB,
      project.id,
      `\`\`\`widget\n${code}\n\`\`\``,
    );
    expect(active).toEqual([]);
  });

  it("coalesces bursts of multiple broken widgets into one wake while listing all broken graphs in state", async () => {
    const ctx = createGraphTestEnv();
    const project = makeProject("active");
    const w1 = '// title: MRR\nmain = () => { return { value: "Err" }; }';
    const w2 = '// title: Funnel\nmain = () => { return { value: "Err" }; }';
    const d1 = '%% title: Growth\nflowchart LR\n  A[broken ->';
    const removedWidget = '// title: Old\nmain = () => { return { value: "Err" }; }';

    const results = await Promise.all([
      recordGraphFailureAndMaybeWake(ctx.env, {
        project,
        kind: "widget",
        code: w1,
        title: "MRR",
        errorMessage: "Missing Vault secret: STRIPE_API_KEY",
        now: 10_000_000,
      }),
      recordGraphFailureAndMaybeWake(ctx.env, {
        project,
        kind: "widget",
        code: w2,
        title: "Funnel",
        errorMessage: "Error: PostHog HTTP 401",
        now: 10_000_001,
      }),
      recordGraphFailureAndMaybeWake(ctx.env, {
        project,
        kind: "mermaid",
        code: d1,
        title: "Growth",
        errorMessage: "Parse error on line 2",
        now: 10_000_002,
      }),
      recordGraphFailureAndMaybeWake(ctx.env, {
        project,
        kind: "widget",
        code: removedWidget,
        title: "Old",
        errorMessage: "Error: PostHog HTTP 404",
        now: 10_000_003,
      }),
    ]);

    expect(results.filter((r) => r.woke)).toHaveLength(1);
    expect(ctx.wakes).toHaveLength(1);
    expect(ctx.failures.has(`${project.id}::${GRAPH_WAKE_GATE_HASH}`)).toBe(true);

    const doc = [
      `\`\`\`widget\n${w1}\n\`\`\``,
      `\`\`\`widget\n${w2}\n\`\`\``,
      `\`\`\`mermaid\n${d1}\n\`\`\``,
    ].join("\n\n");

    const active = await listActiveGraphFailures(ctx.env.DB, project.id, doc);
    expect(active).toHaveLength(3);
    expect(active.map((a) => a.title).sort()).toEqual(["Funnel", "Growth", "MRR"]);
  });

  it("never wakes on agent-initiated runs or paused/killed projects", async () => {
    const ctx = createGraphTestEnv();
    const activeProject = makeProject("active");
    const pausedProject = makeProject("paused");
    const code = '// title: MRR\nmain = () => { return { value: "Err" }; }';

    const agentRes = await recordGraphFailureAndMaybeWake(ctx.env, {
      project: activeProject,
      kind: "widget",
      code,
      title: "MRR",
      errorMessage: "Error: PostHog HTTP 400",
      suppressWake: true,
      now: 1_000_000,
    });
    expect(agentRes.recorded).toBe(true);
    expect(agentRes.woke).toBe(false);
    expect(agentRes.reason).toBe("agent_caller");
    expect(ctx.wakes).toHaveLength(0);

    const pausedRes = await recordGraphFailureAndMaybeWake(ctx.env, {
      project: pausedProject,
      kind: "widget",
      code,
      title: "MRR",
      errorMessage: "Error: PostHog HTTP 400",
      now: 1_000_000,
    });
    expect(pausedRes.recorded).toBe(false);
    expect(pausedRes.woke).toBe(false);
    expect(pausedRes.reason).toBe("project_not_active");
    expect(ctx.wakes).toHaveLength(0);
  });

  it("adds non-interrupting broken-graph instructions to CLI wake prompt and allows human token reporting", () => {
    expect(isInterruptingWake({ kind: "graph.broken" })).toBe(false);
    expect(
      isAllowedForHumanToken("POST", "/api/projects/prj_1/graphs/report-error"),
    ).toBe(true);

    const prompt = buildWakePrompt("find-scene", [
      {
        id: 42,
        projectId: "prj_1",
        kind: "graph.broken",
        actor: "system",
        summary: 'Broken widget "Weekly Visitors": PostHog HTTP 400',
        payload: null,
        createdAt: Date.now(),
      },
    ]);
    expect(prompt).toContain("BROKEN GRAPH:");
    expect(prompt).toContain("brokenGraphs");
    expect(prompt).toContain("/widgets/run");
  });
});
