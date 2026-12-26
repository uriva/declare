import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildHarnessEnv,
  buildHarnessInvocation,
  buildTurnHeaders,
  buildUsageQueryPath,
  collectAgyTranscriptUsageDelta,
  computeWakeDebounceMs,
  extractHarnessUsageFromStdout,
  extractWakeIssueNumbers,
  getAgyThreadContextTokens,
  mergeWatchProjectState,
  resolveWatchTurnUsage,
  saveWatchProjectState,
  shouldRotateWatchThread,
  WatchWakeQueue,
  type WakeEventMsg,
} from "../cli/declare";
import { buildIssueThreadEntries } from "../src/lib/comments";
import {
  formatCommentModelTitle,
  formatIssueUsageLabel,
  formatIssueUsageTitle,
  formatModelShort,
  formatTokenCount,
  formatUsdCost,
} from "../src/lib/format";
import {
  buildProjectUsageQueryResult,
  parseUsageTimestamp,
  recordProjectUsage,
  summarizeCompactUsage,
  summarizeIssueUsage,
  summarizeUsageRows,
  type UsageDetailRow,
} from "../worker/lib/usage";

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
      "stream-json",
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

describe("parseUsageTimestamp, summarizeCompactUsage & buildProjectUsageQueryResult", () => {
  it("parses epoch ms, numeric strings, and ISO timestamps without rescaling synthetic ms", () => {
    const syntheticMs = 100 * 24 * 60 * 60 * 1000;
    expect(parseUsageTimestamp(syntheticMs)).toBe(syntheticMs);
    expect(parseUsageTimestamp(String(syntheticMs))).toBe(syntheticMs);
    expect(parseUsageTimestamp("2026-12-16T12:00:00Z")).toBe(
      Date.parse("2026-12-16T12:00:00Z"),
    );
    expect(parseUsageTimestamp("")).toBeNull();
    expect(parseUsageTimestamp(null)).toBeNull();
    expect(parseUsageTimestamp(undefined)).toBeNull();
    expect(parseUsageTimestamp(0)).toBeNull();
    expect(parseUsageTimestamp(-500)).toBeNull();
    expect(parseUsageTimestamp("not-a-date")).toBeNull();
  });

  it("computes compact burn windows (1h, 24h, 7d, allTime) with burn rates", () => {
    const now = 100 * 24 * 60 * 60 * 1000;
    const hour = 60 * 60 * 1000;
    const day = 24 * hour;

    const compact = summarizeCompactUsage(
      [
        {
          harness: "agy",
          model: "gemini-4-neon-medium",
          inputTokens: 10_000,
          cacheReadTokens: 100_000,
          cacheWriteTokens: 0,
          outputTokens: 2_000,
          costUsd: 0.1,
          createdAt: now - 20 * 60_000,
        },
        {
          harness: "agy",
          model: "gemini-4-neon-medium",
          inputTokens: 5_000,
          cacheReadTokens: 50_000,
          cacheWriteTokens: 0,
          outputTokens: 1_000,
          costUsd: 0.05,
          createdAt: now - 5 * hour,
        },
        {
          harness: "claude",
          model: "claude-sonnet-4",
          inputTokens: 4_000,
          cacheReadTokens: 10_000,
          cacheWriteTokens: 0,
          outputTokens: 1_000,
          costUsd: 0.2,
          createdAt: now - 3 * day,
        },
      ],
      now,
    );

    expect(compact.lastTurnAt).toBe(now - 20 * 60_000);
    expect(compact.last1h).toEqual({
      turns: 1,
      uncachedTokens: 12_000,
      cachedTokens: 100_000,
      totalTokens: 112_000,
      costUsd: 0.1,
      avgUncachedTokensPerTurn: 12_000,
    });
    expect(compact.last24h).toEqual({
      turns: 2,
      uncachedTokens: 18_000,
      cachedTokens: 150_000,
      totalTokens: 168_000,
      costUsd: 0.15000000000000002,
      avgUncachedTokensPerTurn: 9_000,
      uncachedTokensPerHour: Math.round(18_000 / 24),
    });
    expect(compact.last7d).toEqual({
      turns: 3,
      uncachedTokens: 23_000,
      cachedTokens: 160_000,
      totalTokens: 183_000,
      costUsd: 0.35000000000000003,
      avgUncachedTokensPerTurn: Math.round(23_000 / 3),
      uncachedTokensPerDay: Math.round(23_000 / 7),
    });
    expect(compact.allTime.totalTokens).toBe(183_000);
  });

  it("filters usage queries by hours, days, since/until, model, harness, turns, and includeBuckets", () => {
    const now = 200 * 24 * 60 * 60 * 1000;
    const hour = 60 * 60 * 1000;
    const day = 24 * hour;

    const rows: UsageDetailRow[] = [
      {
        id: "usg_1",
        harness: "agy",
        model: "gemini-4-neon-medium",
        threadId: "thr_1",
        inputTokens: 2_000,
        cacheReadTokens: 20_000,
        cacheWriteTokens: 0,
        outputTokens: 500,
        costUsd: null,
        durationMs: 12_000,
        subagentCount: 2,
        createdAt: now - 30 * 60_000,
      },
      {
        id: "usg_2",
        harness: "agy",
        model: "gemini-4-flash",
        threadId: "thr_1",
        inputTokens: 1_000,
        cacheReadTokens: 5_000,
        cacheWriteTokens: 0,
        outputTokens: 300,
        costUsd: null,
        durationMs: 4_000,
        subagentCount: 0,
        createdAt: now - 6 * hour,
      },
      {
        id: "usg_3",
        harness: "claude",
        model: "claude-sonnet-4",
        threadId: "thr_2",
        inputTokens: 4_000,
        cacheReadTokens: 10_000,
        cacheWriteTokens: 1_000,
        outputTokens: 1_000,
        costUsd: 0.25,
        durationMs: 8_000,
        subagentCount: 1,
        createdAt: now - 3 * day,
      },
      {
        id: "usg_4",
        harness: "agy",
        model: "gemini-4-neon-medium",
        threadId: "thr_3",
        inputTokens: 5_000,
        cacheReadTokens: 30_000,
        cacheWriteTokens: 0,
        outputTokens: 1_000,
        costUsd: null,
        durationMs: null,
        subagentCount: 0,
        createdAt: now - 10 * day,
      },
    ];

    // Unfiltered: omits window, returns recentTurns newest-first
    const unfiltered = buildProjectUsageQueryResult(rows, undefined, now);
    expect(unfiltered.window).toBeUndefined();
    expect(unfiltered.totalMatchingTurns).toBe(4);
    expect(unfiltered.recentTurns.map((t) => t.id)).toEqual([
      "usg_1",
      "usg_2",
      "usg_3",
      "usg_4",
    ]);
    expect(unfiltered.usage.hourly24h).toHaveLength(24);

    // Filter by --hours 12 and includeBuckets=false
    const last12h = buildProjectUsageQueryResult(
      rows,
      { hours: 12, includeBuckets: false },
      now,
    );
    expect(last12h.usage.hourly24h).toBeUndefined();
    expect(last12h.usage.daily14d).toBeUndefined();
    expect(last12h.totalMatchingTurns).toBe(2);
    expect(last12h.window).toBeDefined();
    expect(last12h.window!.hours).toBe(12);
    expect(last12h.window!.totals.turns).toBe(2);
    expect(last12h.window!.totals.totalTokens).toBe(28_800);
    expect(last12h.window!.totals.totalSubagents).toBe(2);
    expect(last12h.window!.totals.avgDurationMs).toBe(8_000);
    expect(last12h.window!.totals.avgUncachedTokensPerTurn).toBe(1_900);
    expect(last12h.window!.totals.uncachedTokensPerHour).toBe(
      Math.round(3_800 / 12),
    );

    // Filter by --days 5 and --model neon (substring match) and --turns 0
    const modelFiltered = buildProjectUsageQueryResult(
      rows,
      { days: 5, model: "neon", turns: 0 },
      now,
    );
    expect(modelFiltered.totalMatchingTurns).toBe(1);
    expect(modelFiltered.recentTurns).toEqual([]);
    expect(modelFiltered.window!.totals.totalTokens).toBe(22_500);

    // Filter by --since / --until and --harness
    const harnessWindow = buildProjectUsageQueryResult(
      rows,
      {
        since: now - 4 * day,
        until: now - 2 * day,
        harness: "CLAUDE",
      },
      now,
    );
    expect(harnessWindow.totalMatchingTurns).toBe(1);
    expect(harnessWindow.recentTurns[0].id).toBe("usg_3");
    expect(harnessWindow.window!.totals.costUsd).toBeCloseTo(0.25);
  });
});

describe("buildUsageQueryPath", () => {
  it("constructs encoded usage query URLs from CLI flags", () => {
    expect(buildUsageQueryPath("prj_abc", {})).toBe("/api/projects/prj_abc/usage");
    expect(
      buildUsageQueryPath("my slug", {
        hours: "24",
        turns: "10",
        model: "neon",
        harness: "agy",
        "no-buckets": true,
      }),
    ).toBe(
      "/api/projects/my%20slug/usage?hours=24&turns=10&model=neon&harness=agy&includeBuckets=false",
    );
    expect(
      buildUsageQueryPath("prj_1", {
        days: "7",
        since: "2026-12-10T00:00:00Z",
        until: "2026-12-16T00:00:00Z",
        limit: "5",
      }),
    ).toBe(
      "/api/projects/prj_1/usage?days=7&since=2026-12-10T00%3A00%3A00Z&until=2026-12-16T00%3A00%3A00Z&turns=5",
    );
  });
});

describe("turn correlation, model formatting & per-issue usage", () => {
  it("builds turn/model headers from env and propagates extraEnv into harness", () => {
    expect(buildTurnHeaders({})).toEqual({});
    expect(
      buildTurnHeaders({
        DECLARE_TURN_ID: "turn_abc123",
        DECLARE_MODEL: "claude-sonnet-4-5",
      }),
    ).toEqual({
      "X-Declare-Turn-Id": "turn_abc123",
      "X-Declare-Model": "claude-sonnet-4-5",
    });

    const env = buildHarnessEnv("/usr/local/bin/claude", {
      env: { PATH: "/usr/bin", DECLARE_MODEL: "stale-model" },
      extraEnv: {
        DECLARE_TURN_ID: "turn_fresh",
        DECLARE_MODEL: undefined,
        DECLARE_HARNESS: "claude",
      },
      platform: "linux",
      dirExists: () => false,
    });
    expect(env.DECLARE_TURN_ID).toBe("turn_fresh");
    expect(env.DECLARE_HARNESS).toBe("claude");
    expect(env.DECLARE_MODEL).toBeUndefined();
  });

  it("extracts unique positive issue numbers from wake event batches", () => {
    const events: WakeEventMsg[] = [
      {
        id: 1,
        projectId: "prj_1",
        kind: "issue.commented",
        actor: "uri@example.com",
        summary: "Commented on #12",
        payload: { issueNumber: 12 },
        createdAt: 1000,
      },
      {
        id: 2,
        projectId: "prj_1",
        kind: "issue.opened",
        actor: "uri@example.com",
        summary: "Opened #15",
        payload: { number: 15 },
        createdAt: 2000,
      },
      {
        id: 3,
        projectId: "prj_1",
        kind: "issue.commented",
        actor: "uri@example.com",
        summary: "Duplicate #12",
        payload: { issueNumber: 12 },
        createdAt: 3000,
      },
      {
        id: 4,
        projectId: "prj_1",
        kind: "doc.updated",
        actor: "uri@example.com",
        summary: "Edited doc",
        payload: null,
        createdAt: 4000,
      },
    ];
    expect(extractWakeIssueNumbers(events)).toEqual([12, 15]);
  });

  it("aggregates exact single-issue turns and splits shared multi-issue turns", () => {
    const { byIssueId, byTurnId } = summarizeIssueUsage(
      [
        {
          turnId: "turn_1",
          harness: "claude",
          model: "claude-sonnet-4-5-20250929",
          inputTokens: 8_000,
          cacheReadTokens: 40_000,
          cacheWriteTokens: 2_000,
          outputTokens: 2_000,
          costUsd: 0.2,
        },
        {
          turnId: "turn_2",
          harness: "agy",
          model: "Gemini Neon (High)",
          inputTokens: 6_000,
          cacheReadTokens: 30_000,
          cacheWriteTokens: 0,
          outputTokens: 2_000,
          costUsd: 0.1,
        },
        // Unlinked turn (doc-only): tracked in byTurnId, not attributed to any issue
        {
          turnId: "turn_doc",
          harness: "agy",
          model: "Gemini Neon (High)",
          inputTokens: 1_000,
          cacheReadTokens: 5_000,
          cacheWriteTokens: 0,
          outputTokens: 500,
          costUsd: null,
        },
      ],
      [
        { turnId: "turn_1", issueId: "iss_a" },
        { turnId: "turn_2", issueId: "iss_a" },
        { turnId: "turn_2", issueId: "iss_b" },
      ],
    );

    expect(byTurnId.get("turn_1")).toEqual({
      model: "claude-sonnet-4-5-20250929",
      harness: "claude",
      uncachedTokens: 10_000,
      cachedTokens: 42_000,
      totalTokens: 52_000,
      costUsd: 0.2,
    });
    expect(byTurnId.get("turn_doc")?.uncachedTokens).toBe(1_500);

    // iss_a: 100% of turn_1 (10K) + 50% of turn_2 (4K) = 14K uncached, estimated=true
    expect(byIssueId.get("iss_a")).toEqual({
      turns: 2,
      uncachedTokens: 14_000,
      cachedTokens: 57_000,
      totalTokens: 71_000,
      costUsd: 0.25,
      estimated: true,
      models: ["claude-sonnet-4-5-20250929", "Gemini Neon (High)"],
    });

    // iss_b: 50% of turn_2 = 4K uncached, estimated=true
    expect(byIssueId.get("iss_b")).toEqual({
      turns: 1,
      uncachedTokens: 4_000,
      cachedTokens: 15_000,
      totalTokens: 19_000,
      costUsd: 0.05,
      estimated: true,
      models: ["Gemini Neon (High)"],
    });

    // Pure single-issue turn is not marked estimated
    const exactOnly = summarizeIssueUsage(
      [
        {
          turnId: "turn_exact",
          harness: "codex",
          model: "gpt-5.4",
          inputTokens: 3_000,
          cacheReadTokens: 12_000,
          cacheWriteTokens: 0,
          outputTokens: 1_000,
          costUsd: null,
        },
      ],
      [{ turnId: "turn_exact", issueId: "iss_exact" }],
    );
    expect(exactOnly.byIssueId.get("iss_exact")?.estimated).toBe(false);
  });

  it("backfills comment/issue models and applies wakeIssueNumbers fallback in recordProjectUsage", async () => {
    const calls: Array<{ sql: string; args: unknown[] }> = [];
    const mockDb = {
      prepare(sql: string) {
        return {
          bind(...args: unknown[]) {
            return {
              async run() {
                calls.push({ sql, args });
                return { success: true, meta: { changes: 1 } };
              },
              async first() {
                calls.push({ sql, args });
                if (sql.includes("SELECT COUNT(*) AS cnt FROM project_turn_issues")) {
                  return { cnt: 0 };
                }
                if (sql.includes("SELECT id FROM issues WHERE project_id = ? AND number = ?")) {
                  return { id: `iss_${args[1]}` };
                }
                return null;
              },
            };
          },
        };
      },
    } as unknown as D1Database;

    await recordProjectUsage(mockDb, {
      projectId: "prj_1",
      harness: "claude",
      model: "claude-sonnet-4-5",
      turnId: "turn_99",
      wakeIssueNumbers: [42],
      inputTokens: 2_000,
      outputTokens: 500,
    });

    expect(calls.some((c) => c.sql.includes("UPDATE issue_comments"))).toBe(true);
    expect(calls.some((c) => c.sql.includes("UPDATE issues"))).toBe(true);
    expect(
      calls.some(
        (c) =>
          c.sql.includes("INSERT OR IGNORE INTO project_turn_issues") &&
          c.args[1] === "turn_99" &&
          c.args[2] === "iss_42",
      ),
    ).toBe(true);
  });

  it("formats short model names, issue usage labels/tooltips, and thread entries", () => {
    expect(formatModelShort("anthropic/claude-sonnet-4-5-20250929")).toBe(
      "claude-sonnet-4-5",
    );
    expect(formatModelShort("Gemini Neon (High)")).toBe("Gemini Neon (High)");
    expect(formatModelShort("openai/gpt-5.4")).toBe("gpt-5.4");

    const usage = {
      turns: 2,
      uncachedTokens: 14_200,
      cachedTokens: 80_000,
      totalTokens: 94_200,
      costUsd: 0.32,
      estimated: true,
      models: ["claude-sonnet-4-5"],
    };
    expect(formatIssueUsageLabel(usage)).toBe("~14.2K tokens");
    expect(formatIssueUsageLabel({ ...usage, estimated: false })).toBe(
      "14.2K tokens",
    );
    expect(formatIssueUsageTitle(usage)).toContain("14.2K uncached");
    expect(formatIssueUsageTitle(usage)).toContain("80K cached");
    expect(formatIssueUsageTitle(usage)).toContain("$0.32");
    expect(formatIssueUsageTitle(usage)).toContain("estimated across shared turns");

    expect(
      formatCommentModelTitle("claude-sonnet-4-5", {
        model: "claude-sonnet-4-5",
        harness: "claude",
        uncachedTokens: 4_200,
        cachedTokens: 30_000,
        totalTokens: 34_200,
        costUsd: 0.08,
      }),
    ).toBe("claude-sonnet-4-5 · claude · 4.2K uncached (30K cached) · $0.08");

    const entries = buildIssueThreadEntries({
      id: "iss_1",
      body: "Opened issue body",
      proposedDocEdit: null,
      actions: null,
      vaultRequests: null,
      authorModel: "claude-sonnet-4-5",
      openingTurnUsage: {
        model: "claude-sonnet-4-5",
        harness: "claude",
        uncachedTokens: 5_000,
        cachedTokens: 20_000,
        totalTokens: 25_000,
        costUsd: null,
      },
      createdAt: 1000,
      comments: [
        {
          id: "cmt_1",
          issueId: "iss_1",
          projectId: "prj_1",
          author: "claire",
          body: "Done!",
          receipt: null,
          proposedDocEdit: null,
          model: "Gemini Neon (High)",
          createdAt: 2000,
        },
      ],
    });
    expect(entries[0].model).toBe("claude-sonnet-4-5");
    expect(entries[0].turnUsage?.uncachedTokens).toBe(5_000);
    expect(entries[1].model).toBe("Gemini Neon (High)");
  });
});
