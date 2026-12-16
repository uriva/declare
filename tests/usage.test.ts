import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildHarnessInvocation,
  collectAgyTranscriptUsageDelta,
  computeWakeDebounceMs,
  extractHarnessUsageFromStdout,
  getAgyThreadContextTokens,
  mergeWatchProjectState,
  resolveWatchTurnUsage,
  saveWatchProjectState,
  shouldRotateWatchThread,
  WatchWakeQueue,
  type WakeEventMsg,
} from "../cli/declare";
import { formatTokenCount, formatUsdCost } from "../src/lib/format";
import { summarizeUsageRows } from "../worker/lib/usage";

describe("formatTokenCount & formatUsdCost", () => {
  it("formats token counts compactly", () => {
    expect(formatTokenCount(0)).toBe("0");
    expect(formatTokenCount(842)).toBe("842");
    expect(formatTokenCount(14_250)).toBe("14.3K");
    expect(formatTokenCount(250_000)).toBe("250K");
    expect(formatTokenCount(2_340_000)).toBe("2.3M");
    expect(formatTokenCount(1_250_000_000)).toBe("1.25B");
  });

  it("formats optional USD costs cleanly", () => {
    expect(formatUsdCost(null)).toBeNull();
    expect(formatUsdCost(0)).toBeNull();
    expect(formatUsdCost(0.002)).toBe("<$0.01");
    expect(formatUsdCost(1.425)).toBe("$1.43");
    expect(formatUsdCost(12.34)).toBe("$12.3");
  });
});

describe("summarizeUsageRows", () => {
  it("aggregates 24h, 7d, all-time, and per-model breakdowns", () => {
    const now = 100 * 24 * 60 * 60 * 1000;
    const hour = 60 * 60 * 1000;
    const day = 24 * hour;

    const summary = summarizeUsageRows(
      [
        {
          harness: "agy",
          model: "gemini-4-neon-high",
          inputTokens: 10_000,
          cacheReadTokens: 100_000,
          cacheWriteTokens: 0,
          outputTokens: 2_000,
          costUsd: null,
          createdAt: now - 2 * hour,
        },
        {
          harness: "claude",
          model: "claude-sonnet-4",
          inputTokens: 5_000,
          cacheReadTokens: 20_000,
          cacheWriteTokens: 1_000,
          outputTokens: 1_500,
          costUsd: 0.25,
          createdAt: now - 3 * day,
        },
        {
          harness: "agy",
          model: "gemini-4-neon-high",
          inputTokens: 8_000,
          cacheReadTokens: 50_000,
          cacheWriteTokens: 0,
          outputTokens: 1_000,
          costUsd: null,
          createdAt: now - 14 * day,
        },
      ],
      now,
    );

    expect(summary.last24h.turns).toBe(1);
    expect(summary.last24h.totalTokens).toBe(112_000);
    expect(summary.last7d.turns).toBe(2);
    expect(summary.last7d.totalTokens).toBe(139_500);
    expect(summary.last7d.costUsd).toBeCloseTo(0.25);
    expect(summary.allTime.turns).toBe(3);
    expect(summary.allTime.totalTokens).toBe(198_500);
    expect(summary.lastTurnAt).toBe(now - 2 * hour);
    expect(summary.byModel[0]).toMatchObject({
      harness: "agy",
      model: "gemini-4-neon-high",
      turns: 2,
      totalTokens: 171_000,
    });
    expect(summary.byModel[1]).toMatchObject({
      harness: "claude",
      model: "claude-sonnet-4",
      turns: 1,
      totalTokens: 27_500,
    });

    expect(summary.hourly24h).toHaveLength(24);
    expect(summary.hourly24h![21]).toMatchObject({
      turns: 1,
      uncachedTokens: 12_000,
      cachedTokens: 100_000,
      totalTokens: 112_000,
    });

    expect(summary.daily14d).toHaveLength(14);
    expect(summary.daily14d![12]).toMatchObject({
      turns: 1,
      uncachedTokens: 12_000,
      cachedTokens: 100_000,
      totalTokens: 112_000,
    });
    expect(summary.daily14d![10]).toMatchObject({
      turns: 1,
      uncachedTokens: 6_500,
      cachedTokens: 21_000,
      totalTokens: 27_500,
    });
    expect(
      summary.daily14d!.reduce((sum, b) => sum + b.totalTokens, 0),
    ).toBe(139_500);
  });

  it("aligns hourly24h and daily14d buckets for mid-day timestamps", () => {
    const hour = 60 * 60 * 1000;
    const day = 24 * hour;
    const now = 100 * day + 12 * hour + 25 * 60_000;

    const summary = summarizeUsageRows(
      [
        {
          harness: "agy",
          model: "gemini-4-neon-high",
          inputTokens: 1_000,
          cacheReadTokens: 9_000,
          cacheWriteTokens: 0,
          outputTokens: 500,
          costUsd: null,
          createdAt: now - 2 * hour,
        },
        {
          harness: "agy",
          model: "gemini-4-neon-high",
          inputTokens: 400,
          cacheReadTokens: 2_000,
          cacheWriteTokens: 0,
          outputTokens: 100,
          costUsd: null,
          createdAt: now - 3 * day,
        },
      ],
      now,
    );

    expect(summary.hourly24h![21]).toMatchObject({
      turns: 1,
      uncachedTokens: 1_500,
      cachedTokens: 9_000,
      totalTokens: 10_500,
    });
    expect(summary.daily14d![13]).toMatchObject({
      turns: 1,
      uncachedTokens: 1_500,
      cachedTokens: 9_000,
      totalTokens: 10_500,
    });
    expect(summary.daily14d![10]).toMatchObject({
      turns: 1,
      uncachedTokens: 500,
      cachedTokens: 2_000,
      totalTokens: 2_500,
    });
  });
});

describe("extractHarnessUsageFromStdout", () => {
  it("extracts usage from claude JSON output", () => {
    const stdout = JSON.stringify({
      session_id: "sess_1",
      total_cost_usd: 0.12,
      modelUsage: { "claude-sonnet-4": {} },
      usage: {
        input_tokens: 1200,
        cache_read_input_tokens: 40000,
        cache_creation_input_tokens: 3000,
        output_tokens: 800,
      },
    });
    expect(extractHarnessUsageFromStdout("claude", stdout)).toEqual({
      harness: "claude",
      model: "claude-sonnet-4",
      inputTokens: 1200,
      cacheReadTokens: 40000,
      cacheWriteTokens: 3000,
      outputTokens: 800,
      costUsd: 0.12,
      subagentCount: 0,
    });
  });

  it("extracts usage from codex JSONL output without double-counting cached input", () => {
    const stdout = [
      JSON.stringify({ type: "thread.started", thread_id: "t_1" }),
      JSON.stringify({
        type: "turn.completed",
        usage: {
          input_tokens: 25000,
          cached_input_tokens: 20000,
          output_tokens: 900,
        },
      }),
    ].join("\n");
    expect(extractHarnessUsageFromStdout("codex", stdout)).toEqual({
      harness: "codex",
      model: null,
      inputTokens: 5000,
      cacheReadTokens: 20000,
      cacheWriteTokens: 0,
      outputTokens: 900,
      costUsd: null,
      subagentCount: 0,
    });
  });

  it("extracts usage from gemini and opencode JSON outputs", () => {
    const geminiOut = JSON.stringify({
      session_id: "g_1",
      stats: {
        models: {
          "gemini-2.5-pro": {
            tokens: { prompt: 10000, cached: 6000, candidates: 500, thoughts: 300 },
          },
        },
      },
    });
    expect(extractHarnessUsageFromStdout("gemini", geminiOut)).toEqual({
      harness: "gemini",
      model: "gemini-2.5-pro",
      inputTokens: 4000,
      cacheReadTokens: 6000,
      cacheWriteTokens: 0,
      outputTokens: 800,
      costUsd: null,
      subagentCount: 0,
    });

    const opencodeOut = JSON.stringify({
      type: "step_finish",
      part: {
        modelID: "anthropic/claude-sonnet-4",
        cost: 0.04,
        tokens: { input: 900, output: 300, reasoning: 100, cache: { read: 5000, write: 200 } },
      },
    });
    expect(extractHarnessUsageFromStdout("opencode", opencodeOut)).toEqual({
      harness: "opencode",
      model: "anthropic/claude-sonnet-4",
      inputTokens: 900,
      cacheReadTokens: 5000,
      cacheWriteTokens: 200,
      outputTokens: 400,
      costUsd: 0.04,
      subagentCount: 0,
    });
  });
});

describe("collectAgyTranscriptUsageDelta", () => {
  it("reads root and spawned subagent transcripts incrementally without double-counting", () => {
    const dir = mkdtempSync(join(tmpdir(), "declare-agy-usage-"));
    try {
      const rootId = "11111111-1111-4111-8111-111111111111";
      const childId = "22222222-2222-4222-8222-222222222222";

      const writeLog = (id: string, lines: unknown[]) => {
        const logDir = join(dir, id, ".system_generated", "logs");
        mkdirSync(logDir, { recursive: true });
        writeFileSync(
          join(logDir, "transcript.jsonl"),
          lines.map((l) => JSON.stringify(l)).join("\n") + "\n",
          "utf8",
        );
      };

      writeLog(rootId, [
        {
          step_index: 1,
          model: "gemini-4-neon-high",
          input_tokens: 1000,
          cache_read_tokens: 5000,
          output_tokens: 200,
        },
        {
          step_index: 2,
          content: `Created the following subagent:\n{\n  "conversationId": "${childId}"\n}`,
        },
      ]);
      writeLog(childId, [
        {
          step_index: 1,
          model: "gemini-4-neon-high",
          input_tokens: 400,
          cache_read_tokens: 2000,
          output_tokens: 150,
        },
      ]);

      const first = collectAgyTranscriptUsageDelta(rootId, {}, dir);
      expect(first.usage).toEqual({
        harness: "agy",
        model: "gemini-4-neon-high",
        inputTokens: 1400,
        cacheReadTokens: 7000,
        cacheWriteTokens: 0,
        outputTokens: 350,
        costUsd: null,
        subagentCount: 1,
      });
      expect(first.nextCursors).toEqual({ [rootId]: 2, [childId]: 1 });
      expect(first.rootContextTokens).toBe(6000);
      expect(getAgyThreadContextTokens(rootId, dir)).toBe(6000);

      // Second read with saved cursors yields no duplicate usage
      const second = collectAgyTranscriptUsageDelta(rootId, first.nextCursors, dir);
      expect(second.usage).toBeNull();
      expect(second.rootContextTokens).toBe(6000);

      // New step appended to root is picked up cleanly
      writeLog(rootId, [
        {
          step_index: 1,
          model: "gemini-4-neon-high",
          input_tokens: 1000,
          cache_read_tokens: 5000,
          output_tokens: 200,
        },
        {
          step_index: 2,
          content: `Created the following subagent:\n{\n  "conversationId": "${childId}"\n}`,
        },
        {
          step_index: 3,
          model: "gemini-4-neon-high",
          input_tokens: 300,
          cache_read_tokens: 9000,
          output_tokens: 100,
        },
      ]);
      const third = collectAgyTranscriptUsageDelta(rootId, second.nextCursors, dir);
      expect(third.usage).toEqual({
        harness: "agy",
        model: "gemini-4-neon-high",
        inputTokens: 300,
        cacheReadTokens: 9000,
        cacheWriteTokens: 0,
        outputTokens: 100,
        costUsd: null,
        subagentCount: 0,
      });
      expect(third.rootContextTokens).toBe(9300);
      expect(getAgyThreadContextTokens(rootId, dir)).toBe(9300);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("selects the dominant model by total tokens across root and subagents", () => {
    const dir = mkdtempSync(join(tmpdir(), "declare-agy-dominant-model-"));
    try {
      const rootA = "33333333-3333-4333-8333-333333333331";
      const childA = "44444444-4444-4444-8444-444444444441";
      const rootB = "33333333-3333-4333-8333-333333333332";
      const childB = "44444444-4444-4444-8444-444444444442";

      const writeLog = (id: string, lines: unknown[]) => {
        const logDir = join(dir, id, ".system_generated", "logs");
        mkdirSync(logDir, { recursive: true });
        writeFileSync(
          join(logDir, "transcript.jsonl"),
          lines.map((l) => JSON.stringify(l)).join("\n") + "\n",
          "utf8",
        );
      };

      // Case A: root uses neon-medium (50K total) and subagent uses hydrogen-high (5K total) -> neon-medium wins
      writeLog(rootA, [
        {
          step_index: 1,
          model: "gemini-4-neon-medium",
          input_tokens: 10_000,
          cache_read_tokens: 39_000,
          output_tokens: 1_000,
        },
        {
          step_index: 2,
          content: `Created the following subagent:\n{"conversationId": "${childA}"}`,
        },
      ]);
      writeLog(childA, [
        {
          step_index: 1,
          model: "gemini-4-hydrogen-high",
          input_tokens: 1_000,
          cache_read_tokens: 3_800,
          output_tokens: 200,
        },
      ]);
      const resA = collectAgyTranscriptUsageDelta(rootA, {}, dir);
      expect(resA.usage?.model).toBe("gemini-4-neon-medium");
      expect(resA.usage?.subagentCount).toBe(1);

      // Case B: subagent dominates with 100K hydrogen-high tokens vs 10K root neon-medium -> hydrogen-high wins
      writeLog(rootB, [
        {
          step_index: 1,
          model: "gemini-4-neon-medium",
          input_tokens: 2_000,
          cache_read_tokens: 7_500,
          output_tokens: 500,
        },
        {
          step_index: 2,
          content: `Created the following subagent:\n{"conversationId": "${childB}"}`,
        },
      ]);
      writeLog(childB, [
        {
          step_index: 1,
          model: "gemini-4-hydrogen-high",
          input_tokens: 20_000,
          cache_read_tokens: 78_000,
          output_tokens: 2_000,
        },
      ]);
      const resB = collectAgyTranscriptUsageDelta(rootB, {}, dir);
      expect(resB.usage?.model).toBe("gemini-4-hydrogen-high");
      expect(resB.usage?.subagentCount).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("resolveWatchTurnUsage", () => {
  it("prefers transcriptUsage over stdoutUsage for agy so subagents and real model are preserved", () => {
    const stdoutUsage = {
      harness: "agy" as const,
      model: null,
      inputTokens: 500_000,
      cacheReadTokens: 3_300_000,
      cacheWriteTokens: 0,
      outputTokens: 50_000,
      costUsd: null,
      subagentCount: 0,
    };
    const transcriptUsage = {
      harness: "agy" as const,
      model: "gemini-4-hydrogen-high",
      inputTokens: 1_300_000,
      cacheReadTokens: 27_800_000,
      cacheWriteTokens: 0,
      outputTokens: 290_000,
      costUsd: null,
      subagentCount: 2,
    };

    expect(
      resolveWatchTurnUsage({
        harness: "agy",
        stdoutUsage,
        transcriptUsage,
        fallbackModel: "gemini-4-neon-medium",
      }),
    ).toEqual(transcriptUsage);
  });

  it("falls back to stdoutUsage with fallbackModel when agy transcript is unavailable, and keeps stdoutUsage for other harnesses", () => {
    const stdoutUsageNoModel = {
      harness: "agy" as const,
      model: null,
      inputTokens: 1000,
      cacheReadTokens: 5000,
      cacheWriteTokens: 0,
      outputTokens: 200,
      costUsd: null,
      subagentCount: 0,
    };
    expect(
      resolveWatchTurnUsage({
        harness: "agy",
        stdoutUsage: stdoutUsageNoModel,
        transcriptUsage: null,
        fallbackModel: "gemini-4-neon-medium",
      }),
    ).toEqual({
      ...stdoutUsageNoModel,
      model: "gemini-4-neon-medium",
    });

    const claudeStdout = {
      harness: "claude" as const,
      model: "claude-sonnet-4",
      inputTokens: 1200,
      cacheReadTokens: 40000,
      cacheWriteTokens: 3000,
      outputTokens: 800,
      costUsd: 0.12,
      subagentCount: 0,
    };
    expect(
      resolveWatchTurnUsage({
        harness: "claude",
        stdoutUsage: claudeStdout,
        transcriptUsage: null,
        fallbackModel: "ignored",
      }),
    ).toEqual(claudeStdout);
  });
});

const makeWake = (id: number): WakeEventMsg => ({
  id,
  projectId: "prj_1",
  kind: "issue.human_replied",
  actor: "uri@example.com",
  summary: `Reply #${id}`,
  payload: null,
  createdAt: id * 1000,
});

describe("WatchWakeQueue", () => {
  it("prevents duplicate re-delivery when SSE reconnects mid-turn", () => {
    const q = new WatchWakeQueue();
    let lastEventId = 160;

    expect(q.isIdle()).toBe(true);
    expect(q.enqueue(makeWake(163), lastEventId)).toBe(true);
    expect(q.enqueue(makeWake(163), lastEventId)).toBe(false);
    expect(q.streamCursor(lastEventId)).toBe(163);

    // Start flushing #163 (in flight)
    const batch1 = q.takeBatch(lastEventId);
    expect(batch1.map((e) => e.id)).toEqual([163]);
    expect(q.isIdle()).toBe(false);
    expect(q.hasPending()).toBe(false);

    // SSE reconnects after 25s while #163 is still running:
    // streamCursor covers in-flight #163, AND even if server replays #163 it is rejected!
    expect(q.streamCursor(lastEventId)).toBe(163);
    expect(q.enqueue(makeWake(163), lastEventId)).toBe(false);

    // Meanwhile a brand-new event #164 arrives during #163
    expect(q.enqueue(makeWake(164), lastEventId)).toBe(true);
    expect(q.streamCursor(lastEventId)).toBe(164);

    // Turn 1 finishes -> lastEventId advances to 163, only #164 remains pending
    lastEventId = 163;
    q.completeBatch(batch1, lastEventId);
    expect(q.hasPending()).toBe(true);
    const batch2 = q.takeBatch(lastEventId);
    expect(batch2.map((e) => e.id)).toEqual([164]);

    lastEventId = 164;
    q.completeBatch(batch2, lastEventId);
    expect(q.isIdle()).toBe(true);
    expect(q.hasPending()).toBe(false);
  });

  it("requeues failed batches cleanly without duplicating newly arrived events", () => {
    const q = new WatchWakeQueue();
    const lastEventId = 10;
    q.enqueue(makeWake(11), lastEventId);
    const batch = q.takeBatch(lastEventId);
    q.enqueue(makeWake(12), lastEventId);

    q.requeueBatch(batch, lastEventId);
    expect(q.hasPending()).toBe(true);
    const retryBatch = q.takeBatch(lastEventId);
    expect(retryBatch.map((e) => e.id)).toEqual([11, 12]);
  });
});

describe("mergeWatchProjectState & saveWatchProjectState", () => {
  it("merges cursors without clobbering sibling projects or regressing step cursors", () => {
    const dir = mkdtempSync(join(tmpdir(), "declare-watch-state-"));
    const statePath = join(dir, "watch-state.json");
    try {
      saveWatchProjectState(
        "prj_a",
        {
          harness: "agy",
          threadId: "t_a",
          lastEventId: 10,
          agyStepCursors: { t_a: 50, sub_1: 12 },
        },
        statePath,
      );
      saveWatchProjectState(
        "prj_b",
        {
          harness: "agy",
          threadId: "t_b",
          lastEventId: 20,
          agyStepCursors: { t_b: 30 },
        },
        statePath,
      );

      // Update prj_a without agyStepCursors (e.g. from connected/lastEventId update): preserves disk cursors
      const merged = saveWatchProjectState(
        "prj_a",
        {
          harness: "agy",
          threadId: "t_a",
          lastEventId: 15,
        },
        statePath,
      );
      expect(merged).toEqual({
        harness: "agy",
        threadId: "t_a",
        lastEventId: 15,
        agyStepCursors: { t_a: 50, sub_1: 12 },
      });

      // Rotating thread clears stale agyStepCursors cleanly
      const rotated = mergeWatchProjectState(merged, {
        harness: "agy",
        lastEventId: 16,
      });
      expect(rotated).toEqual({
        harness: "agy",
        lastEventId: 16,
      });

      // Sibling project prj_b was untouched on disk
      const onDisk = JSON.parse(readFileSync(statePath, "utf8")) as Record<string, unknown>;
      expect(onDisk.prj_b).toEqual({
        harness: "agy",
        threadId: "t_b",
        lastEventId: 20,
        agyStepCursors: { t_b: 30 },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("shouldRotateWatchThread", () => {
  it("rotates on context, turn count, or idle gap, and respects pins and zero-disabled caps", () => {
    const now = 1_000_000_000;

    // Below all limits -> stay on thread
    expect(
      shouldRotateWatchThread({
        hasThread: true,
        contextTokens: 80_000,
        maxContextTokens: 150_000,
        threadTurns: 4,
        maxTurns: 12,
        lastTurnAt: now - 10 * 60_000,
        maxIdleMinutes: 30,
        now,
      }),
    ).toBeNull();

    // Exceeds context limit
    expect(
      shouldRotateWatchThread({
        hasThread: true,
        contextTokens: 160_000,
        maxContextTokens: 150_000,
        threadTurns: 2,
        maxTurns: 12,
        lastTurnAt: now - 60_000,
        maxIdleMinutes: 30,
        now,
      }),
    ).toContain("context 160.0K >= 150.0K");

    // Exceeds turn limit (protects non-agy harnesses)
    expect(
      shouldRotateWatchThread({
        hasThread: true,
        contextTokens: 0,
        maxContextTokens: 150_000,
        threadTurns: 12,
        maxTurns: 12,
        lastTurnAt: now - 60_000,
        maxIdleMinutes: 30,
        now,
      }),
    ).toBe("12 turns >= 12 limit");

    // Exceeds idle limit (avoids cold cache miss)
    expect(
      shouldRotateWatchThread({
        hasThread: true,
        contextTokens: 60_000,
        maxContextTokens: 150_000,
        threadTurns: 3,
        maxTurns: 12,
        lastTurnAt: now - 45 * 60_000,
        maxIdleMinutes: 30,
        now,
      }),
    ).toBe("idle 45m >= 30m limit");

    // Pinned --thread or 0 caps never rotate
    expect(
      shouldRotateWatchThread({
        hasThread: true,
        explicitThreadId: "pinned_1",
        contextTokens: 500_000,
        maxContextTokens: 150_000,
        threadTurns: 50,
        maxTurns: 12,
        lastTurnAt: now - 120 * 60_000,
        maxIdleMinutes: 30,
        now,
      }),
    ).toBeNull();
    expect(
      shouldRotateWatchThread({
        hasThread: true,
        contextTokens: 500_000,
        maxContextTokens: 0,
        threadTurns: 50,
        maxTurns: 0,
        lastTurnAt: now - 120 * 60_000,
        maxIdleMinutes: 0,
        now,
      }),
    ).toBeNull();
  });
});

describe("buildHarnessInvocation model & effort flags", () => {
  it("passes --model and --effort cleanly to supported harnesses", () => {
    const agyInv = buildHarnessInvocation({
      harness: "agy",
      cwd: "/tmp",
      prompt: "hi",
      threadId: "conv_1",
      model: "gemini-4-flash",
      effort: "medium",
    });
    expect(agyInv.args).toEqual([
      "--dangerously-skip-permissions",
      "--output-format",
      "json",
      "--model",
      "gemini-4-flash",
      "--effort",
      "medium",
      "--conversation",
      "conv_1",
      "--print=hi",
    ]);

    const claudeInv = buildHarnessInvocation({
      harness: "claude",
      cwd: "/tmp",
      prompt: "hi",
      model: "claude-sonnet-4",
    });
    expect(claudeInv.args).toContain("--model");
    expect(claudeInv.args).toContain("claude-sonnet-4");
  });
});

describe("computeWakeDebounceMs", () => {
  it("fast-flushes manual Ctrl+K steering/pings and keeps default debounce for background events", () => {
    const mk = (kind: string): WakeEventMsg => ({
      id: 1,
      projectId: "prj_1",
      kind,
      actor: "uri@example.com",
      summary: "test",
      payload: null,
      createdAt: 1000,
    });

    expect(computeWakeDebounceMs([mk("manual.request")], 5_000)).toBe(250);
    expect(computeWakeDebounceMs([mk("manual.ping")], 5_000)).toBe(250);
    expect(computeWakeDebounceMs([mk("manual.request")], 100)).toBe(100);
    expect(computeWakeDebounceMs([mk("webhook.received")], 5_000)).toBe(5_000);
    expect(computeWakeDebounceMs([mk("issue.human_replied")], 5_000)).toBe(5_000);
    expect(
      computeWakeDebounceMs([mk("webhook.received"), mk("manual.request")], 5_000),
    ).toBe(250);
  });
});
