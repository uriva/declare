import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildHarnessInvocation,
  buildWakePrompt,
  computeInterruptCoalesceMs,
  detectHarnessJsonError,
  extractHarnessUsageFromStdout,
  extractThreadId,
  extractThreadIdFromLine,
  isAgyThreadMissing,
  isHarnessJsonInterrupted,
  isHarnessJsonSuccess,
  isInterruptingWake,
  isMissingThreadError,
  parseAvailableModels,
  runHarnessProcess,
  shouldRotateWatchThread,
  supportsMidTurnInterrupt,
  validateWatchModel,
  WatchWakeQueue,
  type HarnessProcessController,
  type WakeEventMsg,
} from "../cli/declare";

const mkWake = (id: number, kind = "issue.human_replied", summary = `Update #${id}`): WakeEventMsg => ({
  id,
  projectId: "prj_1",
  kind,
  actor: "uri@example.com",
  summary,
  payload: null,
  createdAt: id * 1000,
});

describe("buildHarnessInvocation streaming flags", () => {
  it("configures streaming JSON output for agy, claude, and codex", () => {
    const agyNew = buildHarnessInvocation({
      harness: "agy",
      cwd: "/repo",
      prompt: "build dashboard",
    });
    expect(agyNew.bin).toBe("agy");
    expect(agyNew.args).toEqual([
      "--dangerously-skip-permissions",
      "--output-format",
      "stream-json",
      "--print=build dashboard",
    ]);

    const claudeNew = buildHarnessInvocation({
      harness: "claude",
      cwd: "/repo",
      prompt: "build dashboard",
      model: "claude-sonnet-4",
    });
    expect(claudeNew.bin).toBe("claude");
    expect(claudeNew.args).toEqual([
      "-p",
      "build dashboard",
      "--output-format",
      "stream-json",
      "--verbose",
      "--permission-mode",
      "bypassPermissions",
      "--model",
      "claude-sonnet-4",
    ]);

    const claudeResume = buildHarnessInvocation({
      harness: "claude",
      cwd: "/repo",
      prompt: "wait plz",
      threadId: "sess_abc",
    });
    expect(claudeResume.args).toContain("--resume");
    expect(claudeResume.args).toContain("sess_abc");

    const codexNew = buildHarnessInvocation({
      harness: "codex",
      cwd: "/repo",
      prompt: "build dashboard",
    });
    expect(codexNew.bin).toBe("codex");
    expect(codexNew.args).toEqual(["exec", "--json", "--full-auto", "-"]);
    expect(codexNew.stdin).toBe("build dashboard");

    const codexResume = buildHarnessInvocation({
      harness: "codex",
      cwd: "/repo",
      prompt: "wait plz",
      threadId: "thr_xyz",
    });
    expect(codexResume.args).toEqual([
      "exec",
      "resume",
      "thr_xyz",
      "--json",
      "--full-auto",
      "-",
    ]);
    expect(codexResume.stdin).toBe("wait plz");
  });
});

describe("extractThreadIdFromLine & extractThreadId", () => {
  it("extracts thread IDs on line 1 and prevents bare message/item IDs from overriding them", () => {
    const agyInit = JSON.stringify({
      event: "init",
      conversation_id: "conv-agy-1",
      init: { cwd: "/repo", model: "gemini-4-neon-medium" },
    });
    const agyStep = JSON.stringify({
      event: "step_update",
      step_update: {
        conversation_id: "conv-agy-1",
        step_index: 1,
        state: "DONE",
        step_type: "tool",
      },
    });
    const agyResult = JSON.stringify({
      event: "result",
      result: {
        conversation_id: "conv-agy-1",
        status: "INTERRUPTED",
        response: "",
      },
    });
    expect(extractThreadIdFromLine(agyInit)).toBe("conv-agy-1");
    expect(extractThreadIdFromLine(agyStep)).toBe("conv-agy-1");
    expect(extractThreadId([agyInit, agyStep, agyResult].join("\n"))).toBe("conv-agy-1");

    const claudeInit = JSON.stringify({
      type: "system",
      subtype: "init",
      session_id: "sess-claude-9",
      model: "claude-sonnet-4",
    });
    const claudeAssistant = JSON.stringify({
      type: "assistant",
      id: "msg_01ABC",
      message: { id: "msg_01ABC", role: "assistant", content: [] },
    });
    expect(extractThreadIdFromLine(claudeInit)).toBe("sess-claude-9");
    expect(extractThreadIdFromLine(claudeAssistant)).toBeNull();
    expect(extractThreadId([claudeInit, claudeAssistant].join("\n"))).toBe("sess-claude-9");

    const codexInit = JSON.stringify({
      type: "thread.started",
      thread_id: "thr-codex-7",
    });
    const codexItem = JSON.stringify({
      type: "item.completed",
      id: "item_42",
      item: { id: "item_42", type: "command_execution" },
    });
    expect(extractThreadIdFromLine(codexInit)).toBe("thr-codex-7");
    expect(extractThreadIdFromLine(codexItem)).toBeNull();
    expect(extractThreadId([codexInit, codexItem].join("\n"))).toBe("thr-codex-7");
  });
});

describe("stream-json status, error & usage extraction", () => {
  it("detects success, interrupted, and error states across agy, claude, and codex", () => {
    const agySuccess = [
      JSON.stringify({ event: "init", conversation_id: "c1" }),
      JSON.stringify({
        event: "result",
        result: { conversation_id: "c1", status: "SUCCESS", response: "ok" },
      }),
    ].join("\n");
    expect(isHarnessJsonSuccess(agySuccess)).toBe(true);
    expect(isHarnessJsonInterrupted(agySuccess)).toBe(false);
    expect(detectHarnessJsonError(agySuccess)).toBeNull();

    const agyInterrupted = JSON.stringify({
      event: "result",
      result: { conversation_id: "c1", status: "INTERRUPTED", response: "" },
    });
    expect(isHarnessJsonSuccess(agyInterrupted)).toBe(false);
    expect(isHarnessJsonInterrupted(agyInterrupted)).toBe(true);
    expect(detectHarnessJsonError(agyInterrupted)).toBeNull();

    const agyError = JSON.stringify({
      event: "result",
      result: { conversation_id: "c1", status: "ERROR", error: "bad model" },
    });
    expect(detectHarnessJsonError(agyError)).toBe("bad model");

    const claudeOk = JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: false,
      session_id: "s1",
    });
    expect(isHarnessJsonSuccess(claudeOk)).toBe(true);
    expect(detectHarnessJsonError(claudeOk)).toBeNull();

    const claudeErr = JSON.stringify({
      type: "result",
      subtype: "error_during_execution",
      is_error: true,
      errors: ["Permission denied", "Aborted"],
    });
    expect(isHarnessJsonSuccess(claudeErr)).toBe(false);
    expect(detectHarnessJsonError(claudeErr)).toBe("Permission denied; Aborted");

    const codexOk = [
      JSON.stringify({ type: "thread.started", thread_id: "t1" }),
      JSON.stringify({ type: "turn.completed", usage: { input_tokens: 10, output_tokens: 5 } }),
    ].join("\n");
    expect(isHarnessJsonSuccess(codexOk)).toBe(true);
    expect(detectHarnessJsonError(codexOk)).toBeNull();

    const codexFailed = JSON.stringify({
      type: "turn.failed",
      error: { message: "Stream disconnected" },
    });
    expect(isHarnessJsonSuccess(codexFailed)).toBe(false);
    expect(detectHarnessJsonError(codexFailed)).toBe("Stream disconnected");
  });

  it("extracts usage from agy and claude stream-json without double-counting and handles interrupted partials", () => {
    const agyCompleted = [
      JSON.stringify({
        event: "init",
        conversation_id: "c1",
        init: { model: "gemini-4-neon-medium" },
      }),
      JSON.stringify({
        event: "step_update",
        step_update: {
          step_index: 2,
          state: "DONE",
          usage: { input_tokens: 1000, cache_read_tokens: 5000, output_tokens: 100 },
        },
      }),
      JSON.stringify({
        event: "result",
        result: {
          conversation_id: "c1",
          status: "SUCCESS",
          usage: { input_tokens: 1200, cache_read_tokens: 6000, output_tokens: 150 },
        },
      }),
    ].join("\n");
    expect(extractHarnessUsageFromStdout("agy", agyCompleted)).toEqual({
      harness: "agy",
      model: "gemini-4-neon-medium",
      inputTokens: 1200,
      cacheReadTokens: 6000,
      cacheWriteTokens: 0,
      outputTokens: 150,
      costUsd: null,
      subagentCount: 0,
    });

    const agyInterruptedPartial = [
      JSON.stringify({
        event: "init",
        conversation_id: "c1",
        init: { model: "gemini-4-neon-medium" },
      }),
      JSON.stringify({
        event: "step_update",
        step_update: {
          step_index: 2,
          state: "ACTIVE",
          usage: { input_tokens: 9999, output_tokens: 999 },
        },
      }),
      JSON.stringify({
        event: "step_update",
        step_update: {
          step_index: 2,
          state: "DONE",
          usage: { input_tokens: 400, cache_read_tokens: 2000, output_tokens: 80 },
        },
      }),
      JSON.stringify({
        event: "step_update",
        step_update: {
          step_index: 3,
          state: "DONE",
          usage: { input_tokens: 300, cache_read_tokens: 2200, output_tokens: 40 },
        },
      }),
    ].join("\n");
    expect(extractHarnessUsageFromStdout("agy", agyInterruptedPartial)).toEqual({
      harness: "agy",
      model: "gemini-4-neon-medium",
      inputTokens: 700,
      cacheReadTokens: 4200,
      cacheWriteTokens: 0,
      outputTokens: 120,
      costUsd: null,
      subagentCount: 0,
    });

    const claudeCompleted = [
      JSON.stringify({
        type: "system",
        subtype: "init",
        session_id: "s1",
        model: "claude-sonnet-4",
      }),
      JSON.stringify({
        type: "assistant",
        message: {
          id: "msg_1",
          model: "claude-sonnet-4",
          usage: { input_tokens: 500, cache_read_input_tokens: 1000, output_tokens: 50 },
        },
      }),
      JSON.stringify({
        type: "result",
        session_id: "s1",
        is_error: false,
        total_cost_usd: 0.08,
        usage: {
          input_tokens: 800,
          cache_read_input_tokens: 3000,
          cache_creation_input_tokens: 200,
          output_tokens: 120,
        },
      }),
    ].join("\n");
    expect(extractHarnessUsageFromStdout("claude", claudeCompleted)).toEqual({
      harness: "claude",
      model: "claude-sonnet-4",
      inputTokens: 800,
      cacheReadTokens: 3000,
      cacheWriteTokens: 200,
      outputTokens: 120,
      costUsd: 0.08,
      subagentCount: 0,
    });

    const claudePartial = [
      JSON.stringify({ type: "system", subtype: "init", session_id: "s1" }),
      JSON.stringify({
        type: "assistant",
        message: {
          id: "msg_1",
          model: "claude-opus-4",
          usage: { input_tokens: 100, output_tokens: 10 },
        },
      }),
      JSON.stringify({
        type: "assistant",
        message: {
          id: "msg_1",
          model: "claude-opus-4",
          usage: { input_tokens: 100, cache_read_input_tokens: 500, output_tokens: 45 },
        },
      }),
    ].join("\n");
    expect(extractHarnessUsageFromStdout("claude", claudePartial)).toEqual({
      harness: "claude",
      model: "claude-opus-4",
      inputTokens: 100,
      cacheReadTokens: 500,
      cacheWriteTokens: 0,
      outputTokens: 45,
      costUsd: null,
      subagentCount: 0,
    });
  });
});

describe("interrupt policy, rotation guard & wake prompt", () => {
  it("classifies human wakes vs background wakes and checks harness interrupt support", () => {
    expect(isInterruptingWake(mkWake(1, "issue.human_replied"))).toBe(true);
    expect(isInterruptingWake(mkWake(2, "issue.human_opened"))).toBe(true);
    expect(isInterruptingWake(mkWake(3, "manual.request"))).toBe(true);
    expect(isInterruptingWake(mkWake(4, "manual.ping"))).toBe(true);
    expect(isInterruptingWake(mkWake(5, "webhook.received"))).toBe(false);
    expect(isInterruptingWake(mkWake(6, "schedule.due"))).toBe(false);
    expect(isInterruptingWake(mkWake(7, "issue.wake_due"))).toBe(false);

    expect(supportsMidTurnInterrupt("agy", false)).toBe(true);
    expect(supportsMidTurnInterrupt("claude", false)).toBe(true);
    expect(supportsMidTurnInterrupt("codex", false)).toBe(true);
    expect(supportsMidTurnInterrupt("opencode", false)).toBe(true);
    expect(supportsMidTurnInterrupt("gemini", false)).toBe(false);
    expect(supportsMidTurnInterrupt("gemini", true)).toBe(true);
    expect(supportsMidTurnInterrupt("t3", true)).toBe(false);
    expect(supportsMidTurnInterrupt(null, true)).toBe(false);

    expect(computeInterruptCoalesceMs([mkWake(1, "issue.human_replied")], 1500, 5000)).toBe(1500);
    expect(computeInterruptCoalesceMs([mkWake(1, "manual.request")], 1500, 5000)).toBe(250);
    expect(computeInterruptCoalesceMs([mkWake(1, "issue.human_replied")], 1500, 800)).toBe(800);
  });

  it("suppresses thread rotation when pending wakes are queued", () => {
    expect(
      shouldRotateWatchThread({
        hasThread: true,
        hasPendingWakes: true,
        contextTokens: 250_000,
        maxContextTokens: 150_000,
        threadTurns: 25,
        maxTurns: 12,
        maxIdleMinutes: 30,
      }),
    ).toBeNull();
  });

  it("prepends interruption notice to wake prompt when interruptedEvents are passed", () => {
    const prompt = buildWakePrompt(
      "prj_1",
      [mkWake(20, "issue.human_replied", "Reply on #34: wait plz")],
      {
        interruptedEvents: [
          mkWake(19, "issue.human_replied", "Reply on #34: build a dashboard"),
        ],
      },
    );
    expect(prompt).toContain("previous turn was interrupted mid-run");
    expect(prompt).toContain("[#19 issue.human_replied]");
    expect(prompt).toContain("build a dashboard");
    expect(prompt).toContain("[#20 issue.human_replied]");
    expect(prompt).toContain("wait plz");
  });

  it("tracks peekPending and hasInterruptingPending on WatchWakeQueue", () => {
    const q = new WatchWakeQueue();
    q.enqueue(mkWake(10, "webhook.received", "CI push"), 5);
    expect(q.hasInterruptingPending()).toBe(false);
    expect(q.peekPending().map((e) => e.id)).toEqual([10]);
    q.enqueue(mkWake(11, "issue.human_replied", "wait plz"), 5);
    expect(q.hasInterruptingPending()).toBe(true);
  });
});

describe("runHarnessProcess streaming & interrupt lifecycle", () => {
  it("streams init line immediately and resolves interrupted=true on SIGINT", async () => {
    const script = [
      'process.on("SIGINT", () => {',
      '  console.log(JSON.stringify({ event: "result", result: { conversation_id: "conv_live_1", status: "INTERRUPTED" } }));',
      '  process.exit(130);',
      '});',
      'console.log(JSON.stringify({ event: "init", conversation_id: "conv_live_1" }));',
      'setTimeout(() => { process.exit(0); }, 10000);',
    ].join(" ");

    const lines: string[] = [];
    let controllerRef: HarnessProcessController | null = null;
    const res = await runHarnessProcess({
      bin: process.execPath,
      args: ["-e", script],
      cwd: tmpdir(),
      onSpawn: (ctrl) => {
        controllerRef = ctrl;
      },
      onStdoutLine: (line) => {
        lines.push(line);
        if (extractThreadIdFromLine(line) === "conv_live_1") {
          controllerRef?.interrupt();
        }
      },
    });

    expect(res.interrupted).toBe(true);
    expect(lines.length).toBeGreaterThanOrEqual(1);
    expect(extractThreadIdFromLine(lines[0])).toBe("conv_live_1");
    expect(extractThreadId(res.stdout)).toBe("conv_live_1");
    expect(isHarnessJsonInterrupted(res.stdout)).toBe(true);
  });

  it("escalates to SIGTERM/SIGKILL when a child ignores SIGINT", async () => {
    const script = [
      'process.on("SIGINT", () => {});',
      'console.log(JSON.stringify({ type: "thread.started", thread_id: "thr_stubborn" }));',
      'setInterval(() => {}, 1000);',
    ].join(" ");

    let controllerRef: HarnessProcessController | null = null;
    const res = await runHarnessProcess({
      bin: process.execPath,
      args: ["-e", script],
      cwd: tmpdir(),
      interruptGraceMs: 150,
      onSpawn: (ctrl) => {
        controllerRef = ctrl;
      },
      onStdoutLine: (line) => {
        if (extractThreadIdFromLine(line) === "thr_stubborn") {
          controllerRef?.interrupt();
        }
      },
    });

    expect(res.interrupted).toBe(true);
    expect(extractThreadId(res.stdout)).toBe("thr_stubborn");
  });
});

describe("watch model validation", () => {
  it("parses agy and opencode model lists", () => {
    const agyOut = [
      "Fetching available models...",
      "gemini-4-neon-high\tGemini 4 Neon (High)",
      "gemini-helium-medium\tGemini Helium (Medium)",
      "gemini-helium-medium\tGemini Helium (Medium)",
      "",
    ].join("\n");
    expect(parseAvailableModels("agy", agyOut)).toEqual([
      "gemini-4-neon-high",
      "gemini-helium-medium",
    ]);

    const opencodeOut = [
      "anthropic/claude-sonnet-4.6",
      "google/gemini-3.5-flash",
      "",
    ].join("\n");
    expect(parseAvailableModels("opencode", opencodeOut)).toEqual([
      "anthropic/claude-sonnet-4.6",
      "google/gemini-3.5-flash",
    ]);

    expect(parseAvailableModels("claude", "some-output")).toEqual([]);
  });

  it("accepts valid models and returns suggestions for unknown ones", () => {
    const models = [
      "gemini-4-neon-high",
      "gemini-4-neon-medium",
      "gemini-helium-low",
      "gemini-helium-medium",
      "gemini-helium-high",
      "claude-sonnet-5-5-medium",
    ];
    expect(validateWatchModel("agy", "gemini-helium-medium", models)).toBeNull();
    expect(validateWatchModel("agy", "gemini-helium-medium", [])).toBeNull();

    const nonex = validateWatchModel("agy", "gemini-4-nonex", models);
    expect(nonex).toContain('Unknown model "gemini-4-nonex" for harness "agy".');
    expect(nonex).toContain("gemini-4-neon-high");
    expect(nonex).toContain("Run `agy models` to see all available models.");

    const helium = validateWatchModel("agy", "gemini-4-helium", models);
    expect(helium).toContain("gemini-helium-medium");
  });
});

describe("missing/stale thread detection and recovery across harnesses", () => {
  it("recognizes missing/invalid thread errors for agy, claude, codex, gemini, opencode, and t3", () => {
    const positiveCases: Array<[string, string | undefined]> = [
      // agy
      ['agy exited with code 1: error: conversation "b55c782d-052e-4548-9046-e9c866e6db0b" not found', "b55c782d-052e-4548-9046-e9c866e6db0b"],
      ['agy error: conversation "b55c782d-052e-4548-9046-e9c866e6db0b" not found', "b55c782d-052e-4548-9046-e9c866e6db0b"],
      // claude
      ["claude exited with code 1: No conversation found with session ID: sess_1234", "sess_1234"],
      ["claude error: Invalid session ID: sess_1234", "sess_1234"],
      // codex
      ["codex exited with code 1: No recorded session found with id thr_abc123", "thr_abc123"],
      ["codex error: Could not find rollout for thread thr_abc123", "thr_abc123"],
      ["codex exited with code 1: thread not found", "thr_abc123"],
      // gemini
      ['gemini exited with code 1: Error resuming session: Invalid session identifier "gem_99"', "gem_99"],
      ["gemini exited with code 1: No previous sessions found for this project.", "gem_99"],
      ['gemini exited with code 1: Session "gem_99" not found', "gem_99"],
      // opencode
      ["opencode exited with code 1: NotFoundError: Session not found: ses_xyz", "ses_xyz"],
      ["opencode error: Unknown session ses_xyz", "ses_xyz"],
      // t3
      ["t3 exited with code 1: Thread not found: thr_t3_1", "thr_t3_1"],
      ["t3 exited with code 1: thread thr_t3_1 does not exist", "thr_t3_1"],
      // generic error citing the exact threadId
      ["Failed to resume: abcdef-1234 does not exist", "abcdef-1234"],
    ];

    for (const [msg, tid] of positiveCases) {
      expect(isMissingThreadError(msg, tid), msg).toBe(true);
    }

    const negativeCases: Array<[string, string | undefined]> = [
      ["agy exited with code 1: 429 Too Many Requests: rate limit exceeded", "b55c782d"],
      ["claude exited with code 1: 401 Unauthorized: API key not found", "sess_1234"],
      ['agy exited with code 1: model "gemini-4-nonex" not found', "b55c782d"],
      ["spawn claude ENOENT: command not found", "sess_1234"],
      ["codex exited with code 1: file not found: /tmp/foo.txt", "thr_abc123"],
      ["gemini exited with code 1: ECONNRESET network error", "gem_99"],
    ];

    for (const [msg, tid] of negativeCases) {
      expect(isMissingThreadError(msg, tid), msg).toBe(false);
    }
  });

  it("detects missing agy local thread files only when the agy conversations dir exists", () => {
    const root = mkdtempSync(join(tmpdir(), "declare-agy-thread-"));
    try {
      const convDir = join(root, "conversations");
      const brainDir = join(root, "brain");

      // When conversationsDir does not exist (e.g. custom AGY data dir), never false-positive
      expect(isAgyThreadMissing("tid-missing", { conversationsDir: convDir, brainDir })).toBe(false);

      mkdirSync(convDir, { recursive: true });
      mkdirSync(brainDir, { recursive: true });

      // Neither .db nor brain transcript exists -> missing
      expect(isAgyThreadMissing("tid-missing", { conversationsDir: convDir, brainDir })).toBe(true);

      // Present in conversations/<id>.db -> exists
      writeFileSync(join(convDir, "tid-db.db"), "");
      expect(isAgyThreadMissing("tid-db", { conversationsDir: convDir, brainDir })).toBe(false);

      // Present in brain/<id>/.system_generated/logs/transcript.jsonl -> exists
      const logDir = join(brainDir, "tid-brain", ".system_generated", "logs");
      mkdirSync(logDir, { recursive: true });
      writeFileSync(join(logDir, "transcript.jsonl"), "");
      expect(isAgyThreadMissing("tid-brain", { conversationsDir: convDir, brainDir })).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rotates immediately when shouldRotateWatchThread is given threadMissing: true (even with pending wakes)", () => {
    expect(
      shouldRotateWatchThread({
        hasThread: true,
        hasPendingWakes: true,
        threadMissing: true,
        maxContextTokens: 150_000,
        maxTurns: 12,
        maxIdleMinutes: 30,
      }),
    ).toBe("saved thread missing locally");

    // Explicit --thread is still respected
    expect(
      shouldRotateWatchThread({
        hasThread: true,
        explicitThreadId: "pinned-thread",
        threadMissing: true,
        maxContextTokens: 150_000,
        maxTurns: 12,
        maxIdleMinutes: 30,
      }),
    ).toBeNull();
  });

  it("surfaces JSON stdout errors even when stderr has unrelated startup noise", async () => {
    expect(
      detectHarnessJsonError(
        JSON.stringify({ error: { message: 'Session "gem_99" not found' } }),
      ),
    ).toBe('Session "gem_99" not found');

    const script = [
      'process.stderr.write("Loaded cached credentials.\\n");',
      'process.stdout.write(JSON.stringify({ type: "result", is_error: true, result: "No conversation found with session ID: sess_dead" }) + "\\n");',
      "process.exit(1);",
    ].join(" ");

    let caught = "";
    try {
      await runHarnessProcess({
        bin: process.execPath,
        args: ["-e", script],
        cwd: tmpdir(),
      });
    } catch (err) {
      caught = err instanceof Error ? err.message : String(err);
    }

    expect(caught).toContain("No conversation found with session ID: sess_dead");
    expect(isMissingThreadError(caught, "sess_dead")).toBe(true);
  });
});
