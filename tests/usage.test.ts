import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  collectAgyTranscriptUsageDelta,
  extractHarnessUsageFromStdout,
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

      // Second read with saved cursors yields no duplicate usage
      const second = collectAgyTranscriptUsageDelta(rootId, first.nextCursors, dir);
      expect(second.usage).toBeNull();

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
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
