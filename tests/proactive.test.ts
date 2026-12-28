import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import type { Env } from "../worker/types";
import { claimProjectWatcher } from "../worker/lib/controlPlane";
import { sha256Hex } from "../worker/lib/crypto";
import {
  detectWidgetStagnation,
  EMPTY_PIPELINE_COOLDOWN_MS,
  EMPTY_PIPELINE_IDLE_THRESHOLD_MS,
  evaluateProjectProactiveChecks,
  hasDocGoalOrFocus,
  isProactiveOptedOut,
  parseDocDailyTokenBudget,
  runProactiveChecks,
  SWARM_STALL_BACKOFF_MS,
  SWARM_STALL_MENTION_GRACE_MS,
} from "../worker/lib/proactive";
import {
  commitDocVersion,
  createProject,
  openIssue,
  recordExperimentVerdict,
  startAgentRun,
} from "../worker/lib/store";
import {
  createProjectAgents,
  heartbeatProjectAgent,
  postBoardMessage,
} from "../worker/lib/swarm";
import { recordProjectUsage } from "../worker/lib/usage";

const createSqliteD1 = (): { db: D1Database; raw: DatabaseSync } => {
  const raw = new DatabaseSync(":memory:");
  const migrationsDir = resolve(process.cwd(), "migrations");
  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    raw.exec(readFileSync(resolve(migrationsDir, file), "utf8"));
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
      for (const s of stmts) out.push(await s.run());
      return out;
    },
  } as unknown as D1Database;

  return { db, raw };
};

const makeEnv = (db: D1Database): Env => ({
  DB: db,
  ASSETS: { fetch: async () => new Response("ok") } as unknown as Fetcher,
  AUTH_SECRET: "auth",
  TOOL_SECRET: "tool",
  BASE_URL: "https://declare.test",
});

describe("anti-waste proactive engine (proactive.ts)", () => {
  it("parses numeric daily uncached token budgets and treats 'No daily token cap' as unlimited", () => {
    expect(parseDocDailyTokenBudget("Daily uncached token budget: 5M")).toBe(5_000_000);
    expect(parseDocDailyTokenBudget("Token cap: 500k / day")).toBe(500_000);
    expect(parseDocDailyTokenBudget("No daily token cap — push hard.")).toBeNull();
    expect(parseDocDailyTokenBudget("Daily uncached token budget: 5M\nNo daily token cap")).toBeNull();
    expect(parseDocDailyTokenBudget("# Goals\nGrow MRR")).toBeNull();
  });

  it("detects flat/declining widgets (>=10 points, <5% improvement) and ignores growing ones", () => {
    const flatSeries = Array.from({ length: 14 }, (_, i) => ({
      label: `Day ${i + 1}`,
      date: `2026-12-${String(i + 1).padStart(2, "0")}`,
      value: 10,
    }));
    const stagnant = detectWidgetStagnation("Daily Signups", "h1", {
      value: "10",
      series: flatSeries,
    });
    expect(stagnant).not.toBeNull();
    expect(stagnant?.pctChange).toBe(0);

    const growingSeries = [
      ...Array.from({ length: 7 }, (_, i) => ({
        label: `Day ${i + 1}`,
        date: `2026-12-0${i + 1}`,
        value: 10,
      })),
      ...Array.from({ length: 7 }, (_, i) => ({
        label: `Day ${i + 8}`,
        date: `2026-12-${10 + i}`,
        value: 15,
      })),
    ];
    expect(
      detectWidgetStagnation("Daily Signups", "h2", { value: "15", series: growingSeries }),
    ).toBeNull();
  });

  it("Gate 1 & Gate 2 & Gate 3: skips offline watchers, running turns, and budget-capped projects", async () => {
    const { db } = createSqliteD1();
    const env = makeEnv(db);
    const t0 = Date.now();

    const { project } = await createProject(db, {
      name: "Guarded Proj",
      ownerEmail: "owner@example.com",
      initialContent: "# Goals\nReach 100 users.\n",
    });
    await commitDocVersion(
      db,
      project.id,
      "# Constraints\nDaily uncached token budget: 1M\n",
      "owner@example.com",
      { message: "Set 1M cap" },
    );
    await openIssue(db, {
      project,
      actor: "owner@example.com",
      title: "Reach 100 users",
      body: "Goal unmet",
      kind: "goal_blocker",
      assigneeType: "bot",
    });
    // Backdate events so idle > 24h
    await db
      .prepare("UPDATE events SET timestamp = ? WHERE project_id = ?")
      .bind(t0 - 48 * 3600_000, project.id)
      .run();

    // Gate 1: offline watcher -> skipped!
    const offline = await evaluateProjectProactiveChecks(env, project, t0);
    expect(offline.skippedReason).toBe("watcher_offline");
    expect(offline.fired).toEqual([]);
    expect(await runProactiveChecks(env, t0)).toEqual([]);

    // Connect watcher online
    await claimProjectWatcher(db, {
      projectId: project.id,
      watcherId: "w-1",
      label: "laptop",
      now: t0,
    });

    // Gate 2: running turn -> skipped!
    await startAgentRun(db, {
      projectId: project.id,
      agentName: "claire",
      role: "claire",
      currentStep: "Working",
    });
    await db
      .prepare("UPDATE agent_runs SET started_at = ?, updated_at = ? WHERE project_id = ?")
      .bind(t0 - 10_000, t0 - 10_000, project.id)
      .run();
    const busy = await evaluateProjectProactiveChecks(env, project, t0);
    expect(busy.skippedReason).toBe("turn_running");
    expect(busy.fired).toEqual([]);

    // Mark run done
    await db
      .prepare("UPDATE agent_runs SET status = 'done' WHERE project_id = ?")
      .bind(project.id)
      .run();

    // Gate 3: 24h uncached burn >= 80% of 1M cap -> skipped!
    await recordProjectUsage(db, {
      projectId: project.id,
      harness: "agy",
      model: "gemini-4",
      inputTokens: 700_000,
      outputTokens: 150_000,
      createdAt: t0 - 3600_000,
    });
    const capped = await evaluateProjectProactiveChecks(env, project, t0);
    expect(capped.skippedReason).toBe("budget_headroom_exhausted");
    expect(capped.fired).toEqual([]);
  });

  it("fires goal.stagnant noting repeated non-scaling lever without mandating red-teamer + respects 7d cooldown", async () => {
    const { db } = createSqliteD1();
    const env = makeEnv(db);
    const t0 = Date.now();

    const { project } = await createProject(db, {
      name: "Flatline Startup",
      ownerEmail: "owner@example.com",
      initialContent: "# Goals\nReach 200 DAU.\n",
    });
    const widgetCode = `// title: Daily Active Users\nmain = () => { return { value: "12" } }`;
    await commitDocVersion(
      db,
      project.id,
      `# Goals\nReach 200 DAU.\n\n\`\`\`widget\n${widgetCode}\n\`\`\`\n`,
      "owner@example.com",
      { message: "Home widget" },
    );
    const widgetHash = await sha256Hex(widgetCode);
    const flatSeries = Array.from({ length: 14 }, (_, i) => ({
      date: `2026-12-${String(i + 1).padStart(2, "0")}`,
      value: 12,
    }));
    await db
      .prepare(
        `INSERT INTO widget_cache (project_id, code_hash, result_json, fetched_at)
         VALUES (?, ?, ?, ?)`,
      )
      .bind(
        project.id,
        widgetHash,
        JSON.stringify({ title: "Daily Active Users", value: "12", series: flatSeries }),
        t0,
      )
      .run();

    // Open unmet goal issue + 2 killed experiments in same lever ("social")
    await openIssue(db, {
      project,
      actor: "owner@example.com",
      title: "Grow DAU to 200",
      body: "Stuck at 12",
      kind: "goal_blocker",
      assigneeType: "bot",
    });
    for (let i = 1; i <= 2; i++) {
      const exp = await openIssue(db, {
        project,
        actor: "claire",
        title: `Social test ${i}`,
        body: "Post on X",
        kind: "experiment",
        assigneeType: "bot",
        experiment: {
          hypothesis: `Social post ${i} lifts DAU`,
          lever: "social",
          blastRadius: "auto",
          cheapestTest: "Post thread",
          winCriteria: ">= 25 DAU",
          killCriteria: "< 15 DAU",
          evalAt: t0 + 86_400_000,
          verdict: "running",
        },
      });
      await recordExperimentVerdict(db, {
        projectId: project.id,
        issueId: exp.issue.id,
        verdict: "kill",
        learning: "Zero lift from social post",
        now: t0 - i * 3600_000,
      });
    }

    await claimProjectWatcher(db, {
      projectId: project.id,
      watcherId: "w-1",
      now: t0,
    });

    const first = await evaluateProjectProactiveChecks(env, project, t0);
    expect(first.fired).toEqual(["goal.stagnant"]);

    const wake = (await db
      .prepare("SELECT kind, summary, payload_json FROM wake_events WHERE project_id = ? ORDER BY id DESC LIMIT 1")
      .bind(project.id)
      .first()) as { kind: string; summary: string; payload_json: string };
    expect(wake.kind).toBe("goal.stagnant");
    expect(wake.payload_json).not.toContain("red-teamer");
    const payload = JSON.parse(wake.payload_json) as {
      repeatedLever?: string;
    };
    expect(payload.repeatedLever).toBe("social");

    // Ack wake, then verify 7d cooldown suppresses repeat wake
    await db
      .prepare("UPDATE project_agent_state SET acked_event_id = 999 WHERE project_id = ?")
      .bind(project.id)
      .run();
    const second = await evaluateProjectProactiveChecks(env, project, t0 + 3600_000);
    expect(second.fired).toEqual([]);
  });

  it("blocks explore.empty_pipeline when an experiment is open, respects 12h idle + 72h cooldown, and supports doc # Goals / ## Focus fallback", async () => {
    expect(EMPTY_PIPELINE_IDLE_THRESHOLD_MS).toBe(12 * 3600_000);
    expect(EMPTY_PIPELINE_COOLDOWN_MS).toBe(72 * 3600_000);

    const { db } = createSqliteD1();
    const env = makeEnv(db);
    const t0 = Date.now();

    const { project } = await createProject(db, {
      name: "Pipeline Test",
      ownerEmail: "owner@example.com",
      initialContent: "# Goals\nGrow.\n",
    });
    await openIssue(db, {
      project,
      actor: "owner@example.com",
      title: "Unmet Goal",
      body: "Need growth",
      kind: "goal_blocker",
      assigneeType: "bot",
    });
    const exp = await openIssue(db, {
      project,
      actor: "claire",
      title: "Active exp",
      body: "Running",
      kind: "experiment",
      assigneeType: "bot",
      experiment: {
        hypothesis: "H1",
        lever: "activation",
        blastRadius: "auto",
        cheapestTest: "Test",
        winCriteria: "Win",
        killCriteria: "Kill",
        evalAt: t0 + 7 * 86_400_000,
        verdict: "running",
      },
    });
    await db
      .prepare("UPDATE events SET timestamp = ? WHERE project_id = ?")
      .bind(t0 - 48 * 3600_000, project.id)
      .run();
    await claimProjectWatcher(db, {
      projectId: project.id,
      watcherId: "w-1",
      now: t0,
    });

    // Active experiment blocks explore.empty_pipeline
    const blocked = await evaluateProjectProactiveChecks(env, project, t0);
    expect(blocked.fired).toEqual([]);

    // Close experiment, idle only 6h (< 12h threshold) -> still suppressed
    await recordExperimentVerdict(db, {
      projectId: project.id,
      issueId: exp.issue.id,
      verdict: "kill",
      learning: "Did not work",
      now: t0 - 6 * 3600_000,
    });
    await db
      .prepare("UPDATE events SET timestamp = ? WHERE project_id = ?")
      .bind(t0 - 6 * 3600_000, project.id)
      .run();
    const tooRecent = await evaluateProjectProactiveChecks(env, project, t0);
    expect(tooRecent.fired).toEqual([]);

    // Idle 13h (>= 12h threshold) -> explore.empty_pipeline fires!
    await db
      .prepare("UPDATE events SET timestamp = ? WHERE project_id = ?")
      .bind(t0 - 13 * 3600_000, project.id)
      .run();

    const fired = await evaluateProjectProactiveChecks(env, project, t0);
    expect(fired.fired).toEqual(["explore.empty_pipeline"]);

    const wake = (await db
      .prepare("SELECT summary, payload_json FROM wake_events WHERE project_id = ? ORDER BY id DESC LIMIT 1")
      .bind(project.id)
      .first()) as { summary: string; payload_json: string };
    expect(wake.summary).toContain("Idle >=12h");
    expect(wake.payload_json).not.toContain("Autonomous Experiment Guardrails");
    expect(wake.payload_json).not.toContain("red-teamer");

    // Strict 72h cooldown suppresses repeat firing even after acking + 24h idle
    await db
      .prepare("UPDATE project_agent_state SET acked_event_id = 999 WHERE project_id = ?")
      .bind(project.id)
      .run();
    const tCooldown = t0 + 24 * 3600_000;
    await claimProjectWatcher(db, {
      projectId: project.id,
      watcherId: "w-1",
      now: tCooldown,
    });
    const inCooldown = await evaluateProjectProactiveChecks(env, project, tCooldown);
    expect(inCooldown.fired).toEqual([]);

    // Doc-goal fallback: existing project with 0 open goal issues + ## Focus in doc fires after 12h idle
    const { project: docOnlyProj } = await createProject(db, {
      name: "Doc Focus Only",
      ownerEmail: "owner@example.com",
      initialContent: "# Doc Focus Only\n\nLive in production.\n\n## Focus\n- Lift onboarding completion to 40%\n",
    });
    await db
      .prepare("UPDATE events SET timestamp = ? WHERE project_id = ?")
      .bind(t0 - 14 * 3600_000, docOnlyProj.id)
      .run();
    await claimProjectWatcher(db, {
      projectId: docOnlyProj.id,
      watcherId: "w-1",
      now: t0,
    });
    const docFired = await evaluateProjectProactiveChecks(env, docOnlyProj, t0);
    expect(docFired.fired).toEqual(["explore.empty_pipeline"]);
    const docWake = (await db
      .prepare("SELECT payload_json FROM wake_events WHERE project_id = ? ORDER BY id DESC LIMIT 1")
      .bind(docOnlyProj.id)
      .first()) as { payload_json: string };
    expect(JSON.parse(docWake.payload_json).goalSource).toBe("doc");

    // Starter doc with neither open goal issues nor # Goals / ## Focus does NOT fire
    const { project: emptyDocProj } = await createProject(db, {
      name: "Blank Scratchpad",
      ownerEmail: "owner@example.com",
      initialContent: "# Blank Scratchpad\nJust parked notes.\n",
    });
    await db
      .prepare("UPDATE events SET timestamp = ? WHERE project_id = ?")
      .bind(t0 - 48 * 3600_000, emptyDocProj.id)
      .run();
    await claimProjectWatcher(db, {
      projectId: emptyDocProj.id,
      watcherId: "w-1",
      now: t0,
    });
    const noGoalRes = await evaluateProjectProactiveChecks(env, emptyDocProj, t0);
    expect(noGoalRes.fired).toEqual([]);
  });

  it("detects opt-out directives and doc Goals/Focus sections accurately", () => {
    expect(isProactiveOptedOut("# Constraints\n- Pause proactive wakes until Q2")).toBe(true);
    expect(isProactiveOptedOut("# Constraints\nStop proactive experiments")).toBe(true);
    expect(isProactiveOptedOut("# Constraints\nNo autonomous experiments")).toBe(true);
    expect(isProactiveOptedOut("# Constraints\nDisable proactive wakes")).toBe(true);
    expect(isProactiveOptedOut("# Constraints\nOpt out of proactive")).toBe(true);
    expect(isProactiveOptedOut("# Constraints\nProactive: off")).toBe(true);
    expect(isProactiveOptedOut("# Strategy\nDefault-proactive, opt-out autonomy.\n")).toBe(false);
    expect(isProactiveOptedOut("# Goals\n```widget\n// pause proactive\n```\n")).toBe(false);
    expect(isProactiveOptedOut(null)).toBe(false);

    expect(hasDocGoalOrFocus("# Goals\nReach 100 users.")).toBe(true);
    expect(hasDocGoalOrFocus("# My App\n\n## Focus\n- Grow signups\n")).toBe(true);
    expect(hasDocGoalOrFocus("# My App\n\n---\n\n# Goals\n\n## Q1\nHit $5k MRR\n")).toBe(true);
    expect(hasDocGoalOrFocus("# Goals\n\n---\n\n# Basics\nSome facts\n")).toBe(false);
    expect(hasDocGoalOrFocus("# My App\n\n```md\n## Focus\nFake\n```\n")).toBe(false);
    expect(hasDocGoalOrFocus("# My App\nJust notes.\n")).toBe(false);
  });

  it("suppresses goal.stagnant, explore.empty_pipeline, and model.stale_bet when opted out, while still allowing swarm.stall", async () => {
    const { db } = createSqliteD1();
    const env = makeEnv(db);
    const t0 = Date.now();

    const widgetCode = `// title: Signups\nmain = () => { return { value: "5" } }`;
    const modelCode = `-- title: Funnel Model\ntheorem goal : True := by trivial`;
    const { project } = await createProject(db, {
      name: "Opted Out Proj",
      ownerEmail: "owner@example.com",
      initialContent: [
        "# Opted Out Proj",
        "",
        "## Focus",
        "- Grow signups",
        "",
        "```widget",
        widgetCode,
        "```",
        "",
        "---",
        "",
        "# Constraints",
        "- Pause proactive wakes for now.",
        "",
        "---",
        "",
        "# Strategy",
        "```model",
        modelCode,
        "```",
      ].join("\n"),
    });

    const widgetHash = await sha256Hex(widgetCode);
    const flatSeries = Array.from({ length: 14 }, (_, i) => ({
      date: `2026-12-${String(i + 1).padStart(2, "0")}`,
      value: 5,
    }));
    await db
      .prepare(
        `INSERT INTO widget_cache (project_id, code_hash, result_json, fetched_at)
         VALUES (?, ?, ?, ?)`,
      )
      .bind(project.id, widgetHash, JSON.stringify({ title: "Signups", value: "5", series: flatSeries }), t0)
      .run();

    const modelHash = await sha256Hex(modelCode);
    await db
      .prepare(
        `INSERT INTO model_cache (project_id, code_hash, facts_hash, input_hash, lean_toolchain, verify_status, result_json, verified_at)
         VALUES (?, ?, 'f', 'i', 'lean4', 'verified', ?, ?)`,
      )
      .bind(
        project.id,
        modelHash,
        JSON.stringify({
          title: "Funnel Model",
          summary: "Untested",
          audit: {
            rootId: "goal",
            altRootId: null,
            summaryStatus: "conditional_on_assumptions",
            rootUsesSorry: false,
            openGaps: [],
            openGapCount: 0,
            bets: ["b1"],
            betCount: 1,
            diagnoses: [],
            diagnosisCount: 0,
            unregisteredAxioms: [],
            liveVerifiedCount: 0,
            provedCount: 1,
            errorCount: 0,
            leanToolchain: "lean4",
          },
          nodes: [
            {
              id: "b1",
              shortName: "b1",
              kind: "bet",
              title: "Risky bet",
              detail: "Untested",
              issue: null,
              widget: null,
              observed: null,
              target: "10%",
              risk: "high",
              status: "untested_bet",
              isAxiom: true,
              usesSorry: false,
              transitiveAxioms: [],
              children: [],
              leanType: "Prop",
              leanSource: "axiom b1 : Prop",
            },
          ],
          diagnostics: [],
          boundWidgets: [],
          factCount: 0,
          factsHash: "h",
          verifiedAt: t0 - 10 * 24 * 3600_000,
          cached: true,
        }),
        t0 - 10 * 24 * 3600_000,
      )
      .run();

    await openIssue(db, {
      project,
      actor: "owner@example.com",
      title: "Unmet Goal",
      body: "Stuck",
      kind: "goal_blocker",
      assigneeType: "bot",
    });
    await db
      .prepare("UPDATE events SET timestamp = ? WHERE project_id = ?")
      .bind(t0 - 48 * 3600_000, project.id)
      .run();
    await claimProjectWatcher(db, {
      projectId: project.id,
      watcherId: "w-1",
      now: t0,
    });

    // Opt-out suppresses goal.stagnant, explore.empty_pipeline, and model.stale_bet
    const suppressed = await evaluateProjectProactiveChecks(env, project, t0);
    expect(suppressed.skippedReason).toBe("proactive_opted_out");
    expect(suppressed.fired).toEqual([]);

    // swarm.stall MUST still fire even when proactive exploration is opted out
    await createProjectAgents(db, {
      projectId: project.id,
      name: "verifier",
      role: "verifier",
      brief: "Verify fix",
      now: t0 - SWARM_STALL_MENTION_GRACE_MS - 60_000,
    });
    await db
      .prepare("UPDATE project_agent_state SET acked_event_id = 100 WHERE project_id = ?")
      .bind(project.id)
      .run();

    const stallRes = await evaluateProjectProactiveChecks(env, project, t0);
    expect(stallRes.fired).toEqual(["swarm.stall"]);
  });

  it("handles swarm.stall unanswered @mentions (re-ping once, escalate on repeat, auto-silence on [done]) and quota alerts", async () => {
    const { db } = createSqliteD1();
    const env = makeEnv(db);
    const t0 = Date.now();

    const { project } = await createProject(db, {
      name: "Swarm Stall Test",
      ownerEmail: "owner@example.com",
      initialContent: "# Goals\nVerify stalls.\n",
    });
    await claimProjectWatcher(db, {
      projectId: project.id,
      watcherId: "w-1",
      now: t0,
    });
    await createProjectAgents(db, {
      projectId: project.id,
      name: "verifier",
      role: "verifier",
      brief: "Check PR",
      now: t0 - SWARM_STALL_MENTION_GRACE_MS - 60_000,
    });
    // Ack initial spawn wake so Gate 2 passes
    await db
      .prepare("UPDATE project_agent_state SET acked_event_id = 100 WHERE project_id = ?")
      .bind(project.id)
      .run();

    // First stall tick: re-pings @verifier directly
    const s1 = await evaluateProjectProactiveChecks(env, project, t0);
    expect(s1.fired).toEqual(["swarm.stall"]);
    const w1 = (await db
      .prepare("SELECT kind, target_agent, payload_json FROM wake_events WHERE project_id = ? ORDER BY id DESC LIMIT 1")
      .bind(project.id)
      .first()) as { kind: string; target_agent: string | null; payload_json: string };
    expect(w1.kind).toBe("swarm.stall");
    expect(w1.target_agent).toBe("verifier");

    // Advance past 10m backoff WITHOUT advancing coordinator acked_event_id ->
    // worker-targeted swarm.stall from attempt #1 must NOT wedge Gate 2, so attempt #2 escalates!
    const t2 = t0 + SWARM_STALL_BACKOFF_MS + 1_000;
    await claimProjectWatcher(db, {
      projectId: project.id,
      watcherId: "w-1",
      now: t2,
    });

    const s2 = await evaluateProjectProactiveChecks(env, project, t2);
    expect(s2.fired).toEqual(["swarm.stall"]);
    const w2 = (await db
      .prepare("SELECT kind, summary, payload_json FROM wake_events WHERE project_id = ? ORDER BY id DESC LIMIT 1")
      .bind(project.id)
      .first()) as { kind: string; summary: string; payload_json: string };
    expect(w2.summary).toContain("[stall]");
    expect(JSON.parse(w2.payload_json).stallType).toBe("unanswered_mention_escalated");

    // Coordinator posts [done] -> stall detector auto-silences even if worker hits quota!
    const t3 = t2 + SWARM_STALL_BACKOFF_MS + 1_000;
    await claimProjectWatcher(db, {
      projectId: project.id,
      watcherId: "w-1",
      now: t3,
    });
    await heartbeatProjectAgent(db, {
      projectId: project.id,
      name: "verifier",
      lastErrorKind: "quota",
      now: t3,
    });
    await postBoardMessage(db, {
      projectId: project.id,
      agent: "coordinator",
      text: "[done] All work complete.",
      skipWakes: true,
      now: t3,
    });
    await db
      .prepare("UPDATE project_agent_state SET acked_event_id = 300 WHERE project_id = ?")
      .bind(project.id)
      .run();

    const s3 = await evaluateProjectProactiveChecks(env, project, t3);
    expect(s3.fired).toEqual([]);
  });

  it("fires model.stale_bet when a cached Lean model has stale high-risk bets/gaps >7d with no linked experiment", async () => {
    const { db } = createSqliteD1();
    const env = makeEnv(db);
    const t0 = Date.now();

    const { project } = await createProject(db, {
      name: "Model Gap Proj",
      ownerEmail: "owner@example.com",
      initialContent: "# Goals\nReach $5k MRR.\n",
    });
    const modelCode = `-- title: MRR Model\ntheorem goal : True := by trivial`;
    await commitDocVersion(
      db,
      project.id,
      `# Goals\nReach $5k MRR.\n\n\`\`\`model\n${modelCode}\n\`\`\`\n`,
      "owner@example.com",
      { message: "Add model" },
    );
    const codeHash = await sha256Hex(modelCode);
    const cachedModel = {
      title: "MRR Model",
      summary: "Depends on untested conversion bet",
      audit: {
        rootId: "goal",
        altRootId: null,
        summaryStatus: "conditional_on_assumptions",
        rootUsesSorry: false,
        openGaps: [],
        openGapCount: 0,
        bets: ["conversion_bet"],
        betCount: 1,
        diagnoses: [],
        diagnosisCount: 0,
        unregisteredAxioms: [],
        liveVerifiedCount: 0,
        provedCount: 1,
        errorCount: 0,
        leanToolchain: "leanprover/lean4:v4.37.1",
      },
      nodes: [
        {
          id: "conversion_bet",
          shortName: "conversion_bet",
          kind: "bet",
          title: "Landing page converts at 5%",
          detail: "Untested assumption",
          issue: null,
          widget: null,
          observed: null,
          target: "5%",
          risk: "high",
          status: "untested_bet",
          isAxiom: true,
          usesSorry: false,
          transitiveAxioms: [],
          children: [],
          leanType: "Prop",
          leanSource: "axiom conversion_bet : Prop",
        },
      ],
      diagnostics: [],
      boundWidgets: [],
      factCount: 0,
      factsHash: "h",
      verifiedAt: t0 - 10 * 24 * 3600_000,
      cached: true,
    };

    await db
      .prepare(
        `INSERT INTO model_cache (project_id, code_hash, facts_hash, input_hash, lean_toolchain, verify_status, result_json, verified_at)
         VALUES (?, ?, 'f', 'i', 'lean4', 'verified', ?, ?)`,
      )
      .bind(project.id, codeHash, JSON.stringify(cachedModel), t0 - 10 * 24 * 3600_000)
      .run();

    await claimProjectWatcher(db, {
      projectId: project.id,
      watcherId: "w-1",
      now: t0,
    });

    const fired = await evaluateProjectProactiveChecks(env, project, t0);
    expect(fired.fired).toEqual(["model.stale_bet"]);
  });
});
