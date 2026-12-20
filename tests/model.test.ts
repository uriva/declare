import { describe, expect, it } from "vitest";
import {
  assembleModelResult,
  collapseDocumentModels,
  DEFAULT_MODEL_REFRESH_MINUTES,
  extractDocumentModelCodes,
  generateLiveFactsLean,
  MIN_MODEL_REFRESH_MINUTES,
  parseLeanDocAnnotations,
  parseModelDirectives,
  parsePrintAxiomsDiagnostics,
} from "../src/lib/modelSpec";
import {
  extractWidgetNumericFacts,
  normalizeWidgetData,
} from "../src/lib/widgetSpec";
import {
  MAX_DAILY_LEANWARP_RUNS_PER_PROJECT,
  verifyModelOnLeanWarp,
} from "../worker/lib/leanWarp";
import { runProjectDocumentModel } from "../worker/lib/models";
import type { Env } from "../worker/types";

const createFakeD1 = () => {
  const modelCache = new Map<string, Record<string, unknown>>();
  const lwState = new Map<string, { value: string; updated_at: number }>();
  const widgetCache = new Map<string, Record<string, unknown>>();
  let latestDoc: Record<string, unknown> | null = null;

  const db = {
    __setLatestDoc: (doc: Record<string, unknown> | null) => {
      latestDoc = doc;
    },
    __setWidgetCache: (projectId: string, codeHash: string, resultJson: string) => {
      widgetCache.set(`${projectId}::${codeHash}`, {
        project_id: projectId,
        code_hash: codeHash,
        result_json: resultJson,
      });
    },
    prepare: (sql: string) => {
      let args: unknown[] = [];
      const stmt = {
        bind: (...vals: unknown[]) => {
          args = vals;
          return stmt;
        },
        first: async () => {
          if (sql.includes("FROM doc_versions")) return latestDoc;
          if (sql.includes("FROM leanwarp_state")) {
            const key = String(args[0]);
            const entry = lwState.get(key);
            return entry ? { value: entry.value } : null;
          }
          if (sql.includes("FROM model_cache")) {
            return modelCache.get(`${args[0]}::${args[1]}`) ?? null;
          }
          if (sql.includes("FROM widget_cache")) {
            return widgetCache.get(`${args[0]}::${args[1]}`) ?? null;
          }
          return null;
        },
        all: async () => ({ results: [] }),
        run: async () => {
          if (sql.includes("INSERT INTO leanwarp_state")) {
            lwState.set(String(args[0]), {
              value: String(args[1]),
              updated_at: Number(args[2]),
            });
          } else if (sql.includes("INSERT INTO model_cache")) {
            modelCache.set(`${args[0]}::${args[1]}`, {
              project_id: args[0],
              code_hash: args[1],
              facts_hash: args[2],
              input_hash: args[3],
              lean_toolchain: args[4],
              verify_status: args[5],
              result_json: args[6],
              verified_at: args[7],
            });
          }
          return { success: true };
        },
      };
      return stmt;
    },
  };
  return db as unknown as D1Database & {
    __setLatestDoc: (doc: Record<string, unknown> | null) => void;
    __setWidgetCache: (projectId: string, codeHash: string, resultJson: string) => void;
  };
};

describe("modelSpec parsing and assembly", () => {
  it("extracts and collapses ```model blocks with cost-safe refresh bounds", () => {
    const md = `# Strategy\n\nSome prose.\n\n\`\`\`model\n-- title: Growth plan\n-- refresh: 5m\n-- facts: MRR, Funnel\n-- sandbox: liveDays=65, liveNewMrr=50, planDays=180, planNewMrr=170, targetMrr=1000\nnamespace Plan\ntheorem ok : True := trivial\nend Plan\n\`\`\`\n`;
    const blocks = extractDocumentModelCodes(md);
    expect(blocks).toHaveLength(1);

    const directives = parseModelDirectives(blocks[0]);
    expect(directives.title).toBe("Growth plan");
    expect(directives.refreshMinutes).toBe(MIN_MODEL_REFRESH_MINUTES); // clamped up from 5m to 60m
    expect(directives.facts).toEqual(["MRR", "Funnel"]);
    expect(directives.sandbox).toEqual({
      liveDays: 65,
      liveNewMrr: 50,
      planDays: 180,
      planNewMrr: 170,
      targetMrr: 1000,
    });

    const defaultDirs = parseModelDirectives("theorem ok : True := trivial");
    expect(defaultDirs.refreshMinutes).toBe(DEFAULT_MODEL_REFRESH_MINUTES);

    const collapsed = collapseDocumentModels(md);
    expect(collapsed.modelCount).toBe(1);
    expect(collapsed.content).toContain("[model: Growth plan]");
    expect(collapsed.content).not.toContain("theorem ok");
  });

  it("extracts numeric widget facts and emits valid LiveSnapshot.lean", () => {
    const normalized = normalizeWidgetData({
      title: "Monthly Recurring Revenue",
      value: "$170",
      current: 170,
      target: 1000,
      facts: {
        mrr_usd: 170,
        active_slots: 17,
        avg_lifetime_days: 65.4,
        bad_neg: -5,
      },
    });
    const facts = extractWidgetNumericFacts("Monthly Recurring Revenue", normalized);
    expect(facts.live_mrr_usd).toBe(170);
    expect(facts.live_active_slots).toBe(17);
    expect(facts.live_avg_lifetime_days).toBe(65);
    expect(facts.live_widget_monthly_recurring_revenue).toBe(170);
    expect(facts.live_bad_neg).toBeUndefined();

    const lean = generateLiveFactsLean(facts, 14, "2026-12-20T05:00:00Z");
    expect(lean).toContain("namespace LiveSnapshot");
    expect(lean).toContain("def live_doc_version : Nat := 14");
    expect(lean).toContain("def live_mrr_usd : Nat := 170");
    expect(lean).toContain("def live_avg_lifetime_days : Nat := 65");
  });

  it("parses #print axioms, flags unregistered axioms, and builds plain-English summary", () => {
    const code = [
      "-- title: Channel plan",
      "namespace Plan",
      "/--",
      "@kind diagnosis",
      "@title Reddit traffic at 1.5% CTR yields ${{live_reddit_mrr}}/mo",
      "@observed {{live_reddit_views}} views",
      "-/",
      "theorem diag_reddit : 1 < 2 := by omega",
      "/--",
      "@kind bet",
      "@title Reddit conversion holds above 1.5%",
      "@risk high",
      "@issue 25",
      "-/",
      "axiom bet_reddit_ctr : 150 ≥ 100",
      "/--",
      "@kind gap",
      "@title Publish weekly Reddit post",
      "@issue 25",
      "-/",
      "theorem gap_reddit : True := by sorry",
      "/--",
      "@kind goal",
      "@title Reach target",
      "@root",
      "-/",
      "theorem goal_root : 150 ≥ 100 ∧ True := ⟨bet_reddit_ctr, gap_reddit⟩",
      "end Plan",
    ].join("\n");

    const anns = parseLeanDocAnnotations(code);
    expect(anns).toHaveLength(4);

    const parsedAxioms = parsePrintAxiomsDiagnostics([
      { severity: "info", message: "'Plan.diag_reddit' depends on axioms: [propext, Classical.choice, Quot.sound]" },
      { severity: "info", message: "'Plan.goal_root' depends on axioms: [sorryAx, Plan.bet_reddit_ctr, Plan.sneaky_hidden_ax]" },
    ]);
    expect(parsedAxioms["Plan.diag_reddit"]).toEqual(["propext", "Classical.choice", "Quot.sound"]);

    const res = assembleModelResult({
      code,
      facts: { live_reddit_mrr: 40, live_reddit_views: 4000 },
      boundWidgets: ["Reddit Funnel"],
      factsHash: "fh1",
      leanToolchain: "leanprover/lean4:v4.37.1",
      diagnostics: [],
      auditDiagnostics: [
        { severity: "info", message: "'Plan.diag_reddit' depends on axioms: [propext, Classical.choice, Quot.sound]" },
        { severity: "info", message: "'Plan.goal_root' depends on axioms: [sorryAx, Plan.bet_reddit_ctr, Plan.sneaky_hidden_ax]" },
      ],
      declarations: [
        { name: "Plan.diag_reddit", kind: "theorem", type: "1 < 2", local_dependencies: [] },
        { name: "Plan.bet_reddit_ctr", kind: "axiom", type: "150 >= 100", local_dependencies: [] },
        { name: "Plan.gap_reddit", kind: "theorem", type: "True", dependencies: ["sorryAx"], local_dependencies: [] },
        {
          name: "Plan.goal_root",
          kind: "theorem",
          type: "And ...",
          local_dependencies: ["Plan.bet_reddit_ctr", "Plan.gap_reddit"],
        },
      ],
      holes: [
        {
          declaration: "Plan.gap_reddit",
          kind: "sorry",
          unfinished: true,
          goals: [{ target: "True" }],
        },
      ],
      verifiedAt: 1700000000000,
      cached: false,
    });

    expect(res.audit.unregisteredAxioms).toEqual(["Plan.sneaky_hidden_ax"]);
    expect(res.audit.summaryStatus).toBe("needs_attention");
    expect(res.audit.openGapCount).toBe(1);
    expect(res.audit.betCount).toBe(1);
    expect(res.audit.diagnosisCount).toBe(1);
    const diagNode = res.nodes.find((n) => n.id === "Plan.diag_reddit");
    expect(diagNode?.title).toContain("$40/mo");
    expect(diagNode?.status).toBe("proved_diagnosis");
    const gapNode = res.nodes.find((n) => n.id === "Plan.gap_reddit");
    expect(gapNode?.openGoal).toBe("True");
    expect(gapNode?.status).toBe("open_gap");
  });
});

describe("LeanWarp cost protection and stop guarantee", () => {
  it("always calls /stop even when a LeanWarp operation fails", async () => {
    const db = createFakeD1();
    const calls: string[] = [];
    const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push(`${method} ${url}`);
      if (url.endsWith("/environments")) {
        return new Response(JSON.stringify({ environment_id: "env-1", state: "ready" }), { status: 200 });
      }
      if (url.endsWith("/workspaces")) {
        return new Response(JSON.stringify({ workspace_id: "ws-1", revision: 0 }), { status: 201 });
      }
      if (url.endsWith("/files")) {
        return new Response(JSON.stringify({ workspace_id: "ws-1", revision: 1 }), { status: 200 });
      }
      if (url.endsWith("/operations")) {
        return new Response(JSON.stringify({ error: { message: "boom" } }), { status: 500 });
      }
      if (url.endsWith("/stop")) {
        return new Response(JSON.stringify({ state: "stopping" }), { status: 202 });
      }
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    const env = { DB: db, AUTH_SECRET: "a", TOOL_SECRET: "t", LEANWARP_API_KEY: "lw_test" } as unknown as Env;
    await expect(
      verifyModelOnLeanWarp({
        env,
        projectId: "prj_1",
        modelLean: "theorem a : True := trivial",
        liveFactsLean: "",
        auditLean: "",
        baseFetch: fakeFetch,
        now: 1700000000000,
      }),
    ).rejects.toThrow("boom");

    expect(calls.some((c) => c.endsWith("/workspaces/ws-1/stop") && c.startsWith("POST"))).toBe(true);
  });

  it("enforces daily quota cap per project", async () => {
    const db = createFakeD1();
    const day = new Date(1700000000000).toISOString().slice(0, 10);
    await db
      .prepare("INSERT INTO leanwarp_state (key, value, updated_at) VALUES (?, ?, ?)")
      .bind(`quota:prj_q:${day}`, String(MAX_DAILY_LEANWARP_RUNS_PER_PROJECT), 1700000000000)
      .run();

    let called = false;
    const fakeFetch = (async () => {
      called = true;
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    const env = { DB: db, AUTH_SECRET: "a", TOOL_SECRET: "t", LEANWARP_API_KEY: "lw_test" } as unknown as Env;
    await expect(
      verifyModelOnLeanWarp({
        env,
        projectId: "prj_q",
        modelLean: "theorem a : True := trivial",
        liveFactsLean: "",
        auditLean: "",
        baseFetch: fakeFetch,
        now: 1700000000000,
      }),
    ).rejects.toThrow(/Daily model verification cap reached/);
    expect(called).toBe(false);
  });

  it("skips LeanWarp inside the refresh window even if widget facts tick", async () => {
    const db = createFakeD1();
    const modelCode = [
      "-- title: Growth",
      "-- refresh: 12h",
      "namespace M",
      "/--",
      "@kind goal",
      "@title Ok",
      "@root",
      "-/",
      "theorem ok : True := trivial",
      "end M",
    ].join("\n");
    const docContent = `# Strategy\n\n\`\`\`model\n${modelCode}\n\`\`\`\n`;
    db.__setLatestDoc({ id: "doc_1", project_id: "prj_c", version: 1, content: docContent });

    let lwCalls = 0;
    const fakeFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("leanwarp")) lwCalls += 1;
      if (url.endsWith("/environments")) {
        return new Response(JSON.stringify({ environment_id: "env-1", state: "ready" }), { status: 200 });
      }
      if (url.endsWith("/workspaces")) {
        return new Response(JSON.stringify({ workspace_id: "ws-1", revision: 0 }), { status: 201 });
      }
      if (url.includes("/workspaces/ws-1") && !url.endsWith("/files") && !url.endsWith("/operations") && !url.endsWith("/stop")) {
        return new Response(JSON.stringify({ workspace_id: "ws-1", revision: 1 }), { status: 200 });
      }
      if (url.endsWith("/files")) {
        return new Response(JSON.stringify({ workspace_id: "ws-1", revision: 1 }), { status: 200 });
      }
      if (url.endsWith("/operations")) {
        return new Response(JSON.stringify({ operation_id: "op-1", state: "queued" }), { status: 202 });
      }
      if (url.includes("/operations/op-1")) {
        return new Response(
          JSON.stringify({
            state: "completed",
            result: { result: { diagnostics: [], declarations: [], holes: [] } },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ state: "stopping" }), { status: 202 });
    }) as typeof fetch;

    const env = { DB: db, AUTH_SECRET: "a", TOOL_SECRET: "t", LEANWARP_API_KEY: "lw_test" } as unknown as Env;
    const t0 = 1700000000000;
    const first = await runProjectDocumentModel(env, {
      projectId: "prj_c",
      code: modelCode,
      baseFetch: fakeFetch,
      now: t0,
    });
    expect(first.cached).toBe(false);
    const callsAfterFirst = lwCalls;
    expect(callsAfterFirst).toBeGreaterThan(0);

    // 30 minutes later with a different doc/widget facts tick → still cached, 0 extra LeanWarp calls!
    db.__setLatestDoc({
      id: "doc_1",
      project_id: "prj_c",
      version: 2,
      content: `${docContent}\n\`\`\`widget\n${JSON.stringify({ title: "Traffic", value: "999", current: 999 })}\n\`\`\`\n`,
    });
    const second = await runProjectDocumentModel(env, {
      projectId: "prj_c",
      code: modelCode,
      baseFetch: fakeFetch,
      now: t0 + 30 * 60_000,
    });
    expect(second.cached).toBe(true);
    expect(lwCalls).toBe(callsAfterFirst);
  });
});
