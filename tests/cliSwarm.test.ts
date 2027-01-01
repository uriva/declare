import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildExperimentPayload,
  buildHarnessInvocation,
  buildManagedWorktreeSpec,
  buildRuntimeTurnEnv,
  buildWakePrompt,
  classifyHarnessError,
  collectUnsupportedHarnessFlagWarnings,
  DEFAULT_NON_STREAMING_TURN_TIMEOUT_MINUTES,
  describeWakeActivity,
  extractHarnessActivityFromLine,
  extractHarnessContextTokens,
  extractIssueNumberFromHarnessLine,
  extractWakeIssueNumbers,
  findUnknownFlags,
  formatBoardWarmContext,
  HarnessProcessError,
  HELP,
  mergeWatchProjectState,
  normalizeRuntimeAgentName,
  parseArgs,
  resolveEffectiveTurnTimeoutMs,
  runHarnessProcess,
  SUBCOMMAND_HELP,
  WatchTurnScheduler,
  type WakeEventMsg,
} from "../cli/declare";

const mkWake = (
  id: number,
  kind: string,
  summary = `Event #${id}`,
  actor = "system",
): WakeEventMsg => ({
  id,
  projectId: "prj_alpha",
  kind,
  actor,
  summary,
  payload: null,
  createdAt: id * 1000,
});

describe("classifyHarnessError (pre-truncation) & HarnessProcessError", () => {
  it("classifies quota_exhausted even when buried past 600 chars of stderr", () => {
    const padding = "x".repeat(900);
    const res = classifyHarnessError("", `${padding}\nError: Your usage quota has been exhausted for this model.`);
    expect(res.kind).toBe("quota_exhausted");
    expect(res.retryable).toBe(false);
  });

  it("classifies transient 429 / rate_limit separately from hard quota exhaustion", () => {
    const res = classifyHarnessError("", "HTTP 429 Too Many Requests: rate limit exceeded, try again in 15s");
    expect(res.kind).toBe("rate_limit");
    expect(res.retryable).toBe(true);
  });

  it("classifies missing_thread from JSON stdout and timeout from timeoutKind", () => {
    const jsonStdout = JSON.stringify({
      event: "result",
      result: { status: "ERROR", error: "Conversation sess_999 not found" },
    });
    expect(classifyHarnessError(jsonStdout, "", { threadId: "sess_999" }).kind).toBe(
      "missing_thread",
    );
    expect(classifyHarnessError("", "", { timeoutKind: "turn" }).kind).toBe("timeout");
    expect(classifyHarnessError("", "random syntax failure").kind).toBe("other");
  });

  it("attaches pre-truncation classification on HarnessProcessError in runHarnessProcess", async () => {
    const script = `process.stderr.write("a".repeat(900) + "\\nError: credit balance is too low\\n"); process.exit(1);`;
    let caught: unknown;
    try {
      await runHarnessProcess({
        bin: process.execPath,
        args: ["-e", script],
        cwd: tmpdir(),
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(HarnessProcessError);
    expect((caught as HarnessProcessError).classification.kind).toBe("quota_exhausted");
    expect((caught as HarnessProcessError).classification.retryable).toBe(false);
  });
});

describe("extractHarnessContextTokens across harnesses", () => {
  it("extracts latest-step context tokens for claude, codex, gemini, opencode, and agy", () => {
    const claudeStdout = [
      JSON.stringify({
        type: "assistant",
        message: { usage: { input_tokens: 1200, cache_read_input_tokens: 40_000 } },
      }),
      JSON.stringify({
        type: "assistant",
        message: { usage: { input_tokens: 2500, cache_read_input_tokens: 85_000 } },
      }),
    ].join("\n");
    expect(extractHarnessContextTokens("claude", claudeStdout)).toBe(87_500);

    const codexStdout = JSON.stringify({
      type: "turn.completed",
      usage: { input_tokens: 62_000, cached_input_tokens: 55_000, output_tokens: 800 },
    });
    expect(extractHarnessContextTokens("codex", codexStdout)).toBe(62_000);

    const geminiStdout = JSON.stringify({
      stats: { models: { "gemini-2.5-pro": { tokens: { prompt: 48_000, cached: 30_000 } } } },
    });
    expect(extractHarnessContextTokens("gemini", geminiStdout)).toBe(48_000);

    const opencodeStdout = JSON.stringify({
      part: { tokens: { input: 5_000, cache: { read: 33_000 } } },
    });
    expect(extractHarnessContextTokens("opencode", opencodeStdout)).toBe(38_000);

    const agyStdout = JSON.stringify({
      event: "step_update",
      step_update: { state: "DONE", usage: { input_tokens: 4_000, cache_read_tokens: 91_000 } },
    });
    expect(extractHarnessContextTokens("agy", agyStdout)).toBe(95_000);
  });
});

describe("buildWakePrompt proactive banners, worker role, and anti-hibernation fix", () => {
  it("emits open-ended, peer-swarm proactive banners for goal.stagnant, explore.empty_pipeline, model.stale_bet, experiment.eval_due, and swarm.stall", () => {
    const stagnant = buildWakePrompt("prj_1", [mkWake(1, "goal.stagnant", "MRR flat 14d")]);
    expect(stagnant).toContain("GOAL STAGNANT");
    expect(stagnant).toContain("live primary data outside `# Strategy`");
    expect(stagnant).toContain("dcl worker add explore --n 2");
    expect(stagnant).not.toContain("red-teamer");
    expect(stagnant).toContain("no brainstorming fluff");

    const empty = buildWakePrompt("prj_1", [mkWake(2, "explore.empty_pipeline", "Idle unmet goal")]);
    expect(empty).toContain("IDLE UNMET GOAL");
    expect(empty).toContain("optional `--kind experiment`");
    expect(empty).toContain("Default-proactive, opt-out");
    expect(empty).toContain("Approve & run");
    expect(empty).toContain("Run similar tests on your own");
    expect(empty).toContain("Slow down / do less");
    expect(empty).not.toContain("Autonomous Experiment Guardrails");

    const staleBet = buildWakePrompt("prj_1", [mkWake(3, "model.stale_bet", "Untested bet")]);
    expect(staleBet).toContain("STALE STRATEGY BET");

    const evalDue = buildWakePrompt("prj_1", [mkWake(4, "experiment.eval_due", "Eval #12")]);
    expect(evalDue).toContain("EXPERIMENT EVALUATION DUE");
    expect(evalDue).toContain("dcl issue verdict");

    const stall = buildWakePrompt("prj_1", [mkWake(5, "swarm.stall", "@peer unanswered")]);
    expect(stall).toContain("SWARM STALL");
    expect(stall).toContain("dcl worker model");
  });

  it("removes the unset-budget hibernation trap while preserving numeric budget guidance", () => {
    const prompt = buildWakePrompt("prj_1", [mkWake(10, "manual.ping", "Check in")]);
    expect(prompt).toContain("ONLY defer with `--wait-hours`");
    expect(prompt).toContain('never self-hibernate when no numeric cap is set');
    expect(prompt).not.toContain("while waiting for an unset budget confirmation");
  });

  it("embeds default-proactive opt-out autonomy, freeform Status Page, and peer-swarm rules in buildWakePrompt and SKILL.md", () => {
    const prompt = buildWakePrompt("prj_1", [mkWake(12, "manual.ping", "Check in")]);
    expect(prompt).toContain("Default-proactive, opt-out autonomy");
    expect(prompt).toContain("zero user setup");
    expect(prompt).toContain("Approve & run");
    expect(prompt).toContain("Run similar tests on your own");
    expect(prompt).toContain("Slow down / do less");
    expect(prompt).toContain("ask before doing X");
    expect(prompt).not.toContain("Autonomous Experiment Guardrails");

    expect(prompt).toContain("Dashboard");
    expect(prompt).toContain("short, easy to glance");
    expect(prompt).toContain("zero wiki links");
    expect(prompt).toContain("Remove any leftover `[[Page Name]]` wiki links");
    expect(prompt).toContain("NEVER tell the user what the project is on the Dashboard");
    expect(prompt).toContain('NEVER put a "Focus" / priorities prose section on the Dashboard');
    expect(prompt).toContain('legacy "Important to know"');
    expect(prompt).toContain("dcl highlight");
    expect(prompt).toContain("Knowledge tab");
    expect(prompt).toContain("internal Knowledge Base");
    expect(prompt).toContain("NEVER ask the owner to approve knowledge-base diffs");
    expect(prompt).toContain("dcl doc update --base-version <N>");
    expect(prompt).toContain("Use your own judgment on what to surface");
    expect(prompt).toContain('chart: "table"');
    expect(prompt).toContain("instrument it in the product first");
    expect(prompt).not.toContain("## Important to Know");

    const skillMd = readFileSync(resolve(process.cwd(), "skills/declare/SKILL.md"), "utf8");
    expect(skillMd).not.toContain("Autonomous Experiment Guardrails");
    expect(skillMd).not.toContain("red-teamer");
    expect(skillMd).not.toContain("## Important to Know");
    expect(skillMd).toContain("Default-proactive, opt-out autonomy");
    expect(skillMd).toContain("Approve & run");
    expect(skillMd).toContain("Run similar tests on your own");
    expect(skillMd).toContain("Slow down / do less");
    expect(skillMd).toContain("Dashboard (Page 1)");
    expect(skillMd).toContain("glance at it in 10 seconds");
    expect(skillMd).toContain("Zero wiki links");
    expect(skillMd).toContain("Do NOT explain what the project is on the Dashboard");
    expect(skillMd).toContain('Do NOT put a "Focus" / priorities / strategy prose section on the Dashboard');
    expect(skillMd).toContain('legacy "Important to know"');
    expect(skillMd).toContain("Knowledge tab");
    expect(skillMd).toContain("internal Knowledge Base");
    expect(skillMd).toContain('chart: "table"');
    expect(skillMd).toContain("Instrument missing product metrics yourself");
    expect(skillMd).toContain("dcl chat reply --user <email>");
    expect(skillMd).toContain("dcl worker add explore --n 2");
    expect(skillMd).toContain("There is no fixed org chart");
    expect(skillMd).toContain("Never open diff-approval issues (`--proposed-doc-edit`)");
    expect(skillMd).toContain("Use your own judgment on what to surface");
    expect(skillMd).toContain("NEVER attach a markdown diff");
    const cliRefSection = skillMd.split("## 3. CLI Command Reference")[1] ?? "";
    expect(cliRefSection).not.toContain("--proposed-doc-edit");
    expect(cliRefSection).not.toContain("--use-proposed");
    expect(cliRefSection).not.toContain("--role worker|verifier|strategist");
  });

  it("tailors prompt for worker roles with warmContext and forbids dcl finish", () => {
    const prompt = buildWakePrompt("prj_1", [mkWake(11, "board.mention", "@verifier check #4")], {
      isNewThread: true,
      skillPath: "/skills/SKILL.md",
      agentName: "verifier",
      agentRole: "verifier",
      warmContext: "Forked warm context from `coordinator`: #4 shipped PR",
    });
    expect(prompt).toContain("You are worker `verifier` (role: `verifier`)");
    expect(prompt).toContain("NEVER call `dcl finish`");
    expect(prompt).toContain("WARM CONTEXT");
    expect(prompt).toContain("dcl board post --project prj_1");
  });

  it("enforces strict zero-action --notify rule and child-issue handoff in buildWakePrompt and SKILL.md", () => {
    const prompt = buildWakePrompt("prj_1", [mkWake(15, "manual.ping", "Check in")]);
    expect(prompt).toContain("`--notify` (Acknowledge) is strictly zero-action");
    expect(prompt).toContain("NEVER put a human action request");
    expect(prompt).toContain("open a tiny dedicated human-assigned child issue");
    expect(prompt).toContain("--parent <N> --assignee human");

    const skillMd = readFileSync(resolve(process.cwd(), "skills/declare/SKILL.md"), "utf8");
    expect(skillMd).toContain("`--notify` (Acknowledge) is strictly zero-action");
    expect(skillMd).toContain("NEVER put a human action request");
    expect(skillMd).toContain("open a tiny dedicated human-assigned child issue");
    expect(skillMd).toContain("--parent <N> --assignee human");
  });

  it("canonicalizes coordinator runtime identity to DECLARE_AGENT=claire + DECLARE_ROLE=coordinator while preserving workers", () => {
    expect(normalizeRuntimeAgentName(undefined)).toBe("claire");
    expect(normalizeRuntimeAgentName("")).toBe("claire");
    expect(normalizeRuntimeAgentName("claire")).toBe("claire");
    expect(normalizeRuntimeAgentName("coordinator")).toBe("claire");
    expect(normalizeRuntimeAgentName("Coordinator")).toBe("claire");
    expect(normalizeRuntimeAgentName("verifier")).toBe("verifier");

    const coordEnv = buildRuntimeTurnEnv({
      turnId: "turn_1",
      harness: "claude",
      model: "opus",
      agentName: "coordinator",
      agentRole: "coordinator",
    });
    expect(coordEnv.DECLARE_AGENT).toBe("claire");
    expect(coordEnv.DECLARE_ROLE).toBe("coordinator");

    const defaultCoordEnv = buildRuntimeTurnEnv({
      turnId: "turn_2",
      harness: "agy",
    });
    expect(defaultCoordEnv.DECLARE_AGENT).toBe("claire");
    expect(defaultCoordEnv.DECLARE_ROLE).toBe("coordinator");

    const workerEnv = buildRuntimeTurnEnv({
      turnId: "turn_3",
      harness: "claude",
      agentName: "verifier",
      agentRole: "verifier",
      workspacePath: "/tmp/wt",
    });
    expect(workerEnv.DECLARE_AGENT).toBe("verifier");
    expect(workerEnv.DECLARE_ROLE).toBe("verifier");
    expect(workerEnv.DECLARE_WORKSPACE).toBe("/tmp/wt");
  });
});

describe("flag validation, timeout defaults, fork flags, worktrees, and experiments", () => {
  it("detects unknown flags and unsupported harness flags", () => {
    const parsed = parseArgs(["watch", "--harness", "claude", "--modle", "opus", "--effort", "high"]);
    expect(findUnknownFlags(parsed.flags, ["harness", "model", "effort"])).toEqual(["modle"]);

    const warnings = collectUnsupportedHarnessFlagWarnings({
      harness: "claude",
      effort: "high",
      worktree: "feat-x",
    });
    expect(warnings.some((w) => w.includes("--effort"))).toBe(true);
    expect(warnings.some((w) => w.includes("--worktree"))).toBe(true);
  });

  it("defaults turn-timeout to 20m for non-streaming harnesses or stallTimeoutMs=0", () => {
    expect(
      resolveEffectiveTurnTimeoutMs({
        stallTimeoutMs: 15 * 60_000,
        isStreamingHarness: false,
      }),
    ).toBe(DEFAULT_NON_STREAMING_TURN_TIMEOUT_MINUTES * 60_000);
    expect(
      resolveEffectiveTurnTimeoutMs({
        stallTimeoutMs: 0,
        isStreamingHarness: true,
      }),
    ).toBe(DEFAULT_NON_STREAMING_TURN_TIMEOUT_MINUTES * 60_000);
    expect(
      resolveEffectiveTurnTimeoutMs({
        rawTurnTimeout: "0",
        stallTimeoutMs: 0,
        isStreamingHarness: false,
      }),
    ).toBe(0);
    expect(
      resolveEffectiveTurnTimeoutMs({
        stallTimeoutMs: 15 * 60_000,
        isStreamingHarness: true,
      }),
    ).toBe(0);
  });

  it("adds native fork flags only for claude and opencode", () => {
    const claudeFork = buildHarnessInvocation({
      harness: "claude",
      cwd: "/repo",
      prompt: "inspect",
      threadId: "sess_1",
      forkSession: true,
    });
    expect(claudeFork.args).toContain("--fork-session");

    const opencodeFork = buildHarnessInvocation({
      harness: "opencode",
      cwd: "/repo",
      prompt: "inspect",
      threadId: "sess_2",
      forkSession: true,
    });
    expect(opencodeFork.args).toContain("--fork");

    const agyNoFork = buildHarnessInvocation({
      harness: "agy",
      cwd: "/repo",
      prompt: "inspect",
      threadId: "conv_1",
      forkSession: true,
    });
    expect(agyNoFork.args).not.toContain("--fork");
    expect(agyNoFork.args).not.toContain("--fork-session");
  });

  it("builds managed worktree paths outside target repos and formats board warm context", () => {
    const spec = buildManagedWorktreeSpec({
      projectId: "prj_1234567890",
      workerName: "author-1",
      homeDir: "/home/tester",
      shortId: "abc123",
    });
    expect(spec.worktreePath).toBe("/home/tester/.local/share/declare/worktrees/prj_1234567890/author-1");
    expect(spec.branchName).toBe("dcl/12345678/author-1-abc123");

    const warm = formatBoardWarmContext("coordinator", [
      { seq: 1, agent: "coordinator", text: "Starting sprint" },
      { seq: 2, agent: "ops", text: "Fixed CI" },
    ]);
    expect(warm).toContain("#1 (coordinator): Starting sprint");
  });

  it("builds and validates experiment payloads", () => {
    const now = 1_800_000_000_000;
    const payload = buildExperimentPayload(
      {
        hypothesis: "Live preview doubles activation",
        lever: "activation",
        "blast-radius": "auto",
        "cheapest-test": "50/50 flag on /try",
        "win-criteria": ">= 8% activation",
        "kill-criteria": "< 5% activation",
        "eval-days": "7",
        "bottleneck-ref": "model:activation_gap",
      },
      now,
    );
    expect(payload).toEqual({
      hypothesis: "Live preview doubles activation",
      lever: "activation",
      bottleneckRef: "model:activation_gap",
      blastRadius: "auto",
      cheapestTest: "50/50 flag on /try",
      winCriteria: ">= 8% activation",
      killCriteria: "< 5% activation",
      evalAt: now + 7 * 86_400_000,
      verdict: "running",
    });

    expect(() => buildExperimentPayload({ hypothesis: "only this" }, now)).toThrow(
      /--kind experiment requires/,
    );
  });

  it("merges multi-agent watch state and schedules with project-first fairness + split cancel mode", async () => {
    const merged = mergeWatchProjectState(
      {
        harness: "agy",
        threadId: "t1",
        lastEventId: 10,
        agents: {
          verifier: { harness: "agy", threadId: "v1", lastEventId: 9, ackedControlId: 2 },
        },
      },
      {
        harness: "agy",
        threadId: "t1",
        lastEventId: 12,
        agents: {
          verifier: { harness: "agy", threadId: "v1", lastEventId: 11, ackedControlId: 1 },
          ops: { harness: "agy", threadId: "o1", lastEventId: 12 },
        },
      },
    );
    expect(merged.lastEventId).toBe(12);
    expect(merged.agents?.verifier.lastEventId).toBe(11);
    expect(merged.agents?.verifier.ackedControlId).toBe(2);
    expect(merged.agents?.ops.threadId).toBe("o1");

    const scheduler = new WatchTurnScheduler({ maxConcurrent: 1 });
    const hold = await scheduler.acquire({
      projectId: "prj_a",
      agentName: "claire",
      projectLabel: "alpha",
      priority: "normal",
      reason: "schedule",
      streaming: true,
    });
    let cancelMode: string | undefined;
    hold!.setCancel((m) => {
      cancelMode = m;
    });

    const pWorkerA = scheduler.acquire({
      projectId: "prj_a",
      agentName: "worker-1",
      projectLabel: "alpha/worker-1",
      priority: "normal",
      reason: "board",
      streaming: true,
    });
    const pCoordB = scheduler.acquire({
      projectId: "prj_b",
      agentName: "claire",
      projectLabel: "beta",
      priority: "normal",
      reason: "schedule",
      streaming: true,
    });

    // beta has lower project lastDispatchedSeq than alpha -> runs before alpha/worker-1!
    expect(scheduler.snapshot().queued.map((q) => q.projectLabel)).toEqual([
      "beta",
      "alpha/worker-1",
    ]);

    // Cancelling via legacy alias "coordinator" still cancels the "claire" slot
    expect(scheduler.cancelRunning("prj_a", "park", "coordinator")).toBe(true);
    expect(cancelMode).toBe("park");

    hold!.release();
    const sB = await pCoordB;
    expect(sB?.projectId).toBe("prj_b");
    sB!.release();
    const sWA = await pWorkerA;
    expect(sWA?.agentName).toBe("worker-1");
    sWA!.release();
  });

  it("exposes peer swarm, board, lock run, and optional experiment commands in HELP and SUBCOMMAND_HELP without rigid org-chart roles", () => {
    expect(HELP).toContain("dcl board post");
    expect(HELP).toContain("dcl worker add");
    expect(HELP).not.toContain("strategist|red-teamer");
    expect(HELP).toContain("dcl lock run");
    expect(HELP).toContain("dcl issue verdict");
    expect(HELP).toContain("--fallback-models");
    expect(SUBCOMMAND_HELP.board).toContain("dcl board park");
    expect(SUBCOMMAND_HELP.worker).toContain("dcl worker model");
    expect(SUBCOMMAND_HELP.worker).toContain("dcl worker add explore --n 3");
    expect(SUBCOMMAND_HELP.worker).not.toContain("strategist|red-teamer");
    expect(SUBCOMMAND_HELP.lock).toContain("dcl lock run");
    expect(SUBCOMMAND_HELP.issue).toContain("dcl issue verdict");
    expect(SUBCOMMAND_HELP.issue).toContain("dcl issue status");
    expect(SUBCOMMAND_HELP.worker).toContain("--issue <N>");
    expect(HELP).toContain("dcl issue status");
  });

  it("extracts human-friendly live activity and dynamic issue focus from harness streams and wake events", () => {
    // Claude tool_use with description preferred over raw shell command
    const claudeBash = JSON.stringify({
      type: "assistant",
      message: {
        content: [
          {
            type: "tool_use",
            name: "Bash",
            input: {
              command: "cd /home/uri/app && bun test tests/checkout.test.ts",
              description: "Run checkout unit tests",
            },
          },
        ],
      },
    });
    expect(extractHarnessActivityFromLine("claude", claudeBash)).toBe(
      "Run checkout unit tests",
    );

    // Friendly file edit verb
    const claudeEdit = JSON.stringify({
      type: "assistant",
      message: {
        content: [
          {
            type: "tool_use",
            name: "Edit",
            input: { file_path: "/repo/src/components/CheckoutForm.tsx" },
          },
        ],
      },
    });
    expect(extractHarnessActivityFromLine("claude", claudeEdit)).toBe(
      "Editing CheckoutForm.tsx",
    );

    // Suppresses dcl issue status / dcl lock bookkeeping so explicit notes aren't overwritten,
    // while still extracting the targeted issue number!
    const statusCmd = JSON.stringify({
      type: "assistant",
      message: {
        content: [
          {
            type: "tool_use",
            name: "Bash",
            input: {
              command: 'dcl issue status 14 "Testing Stripe retry backoff"',
              description: "Update issue status",
            },
          },
        ],
      },
    });
    expect(extractHarnessActivityFromLine("claude", statusCmd)).toBeNull();
    expect(extractIssueNumberFromHarnessLine("claude", statusCmd)).toBe(14);

    // Friendly dcl issue read + issue number detection on Codex
    const codexRead = JSON.stringify({
      type: "item.started",
      item: {
        type: "command_execution",
        command: "dcl issue read 27",
      },
    });
    expect(extractHarnessActivityFromLine("codex", codexRead)).toBe(
      "Reading issue #27",
    );
    expect(extractIssueNumberFromHarnessLine("codex", codexRead)).toBe(27);

    // Extracts wake issue numbers from issueNumber, issueNumbers array, and spawned brief
    expect(
      extractWakeIssueNumbers([
        { ...mkWake(1, "issue.wake_due"), payload: { issueNumbers: [8, 11] } },
        {
          ...mkWake(2, "agent.spawned"),
          payload: { brief: "Fix issue #19 mobile overflow" },
        },
      ]),
    ).toEqual([8, 11, 19]);
  });

  it("extracts rich tool activity and issue numbers from real agy stream-json tool_info.parameters", () => {
    const agyRunCmd = (CommandLine: string) =>
      JSON.stringify({
        event: "step_update",
        step_update: {
          step_index: 3,
          state: "ACTIVE",
          step_type: "tool",
          tool_name: "run_command",
          tool_info: {
            name: "run_command",
            parameters: { CommandLine },
          },
        },
      });

    // Reads issue number and crisp verb from agy run_command (never "Running command")
    const agyIssueRead = agyRunCmd("cd /home/uri/uriva/declare && dcl issue read 86");
    expect(extractHarnessActivityFromLine("agy", agyIssueRead)).toBe("Reading issue #86");
    expect(extractIssueNumberFromHarnessLine("agy", agyIssueRead)).toBe(86);

    // Suppresses dcl issue status while still attaching issue number
    const agyIssueStatus = agyRunCmd('dcl issue status 14 "Testing Stripe retry backoff"');
    expect(extractHarnessActivityFromLine("agy", agyIssueStatus)).toBeNull();
    expect(extractIssueNumberFromHarnessLine("agy", agyIssueStatus)).toBe(14);

    // Handles multiline heredocs, vault proxy hosts, chat replies, lock run unwrapping, curl, and inline python
    expect(
      extractHarnessActivityFromLine(
        "agy",
        agyRunCmd(
          "gh issue comment 8921 --repo recharts/recharts --body-file - <<'EOF'\nLooks good!\nEOF",
        ),
      ),
    ).toBe("Commenting on GitHub issue");
    expect(
      extractHarnessActivityFromLine(
        "agy",
        agyRunCmd('dcl vault proxy https://api.stripe.com/v1/charges -H "Authorization: Bearer {{STRIPE}}"'),
      ),
    ).toBe("Calling api.stripe.com");
    expect(
      extractHarnessActivityFromLine(
        "agy",
        agyRunCmd("dcl chat reply --user alice@example.com --body-file - <<'EOF'\nHi\nEOF"),
      ),
    ).toBe("Replying in chat");
    expect(
      extractHarnessActivityFromLine(
        "agy",
        agyRunCmd("dcl lock run issue:12 -- bun run test"),
      ),
    ).toBe("Running bun run test");
    expect(
      extractIssueNumberFromHarnessLine(
        "agy",
        agyRunCmd("dcl lock run issue:12 -- bun run test"),
      ),
    ).toBe(12);
    expect(
      extractHarnessActivityFromLine(
        "agy",
        agyRunCmd("curl -fsSL https://us.posthog.com/api/projects/1/query"),
      ),
    ).toBe("Calling us.posthog.com");
    expect(
      extractHarnessActivityFromLine(
        "agy",
        agyRunCmd('python3 -c "import json; print(1)"'),
      ),
    ).toBe("Running Python script");
    expect(
      extractIssueNumberFromHarnessLine(
        "agy",
        agyRunCmd('dcl worker add explore --issue 91 --brief "Audit funnel"'),
      ),
    ).toBe(91);

    // Non-shell agy tools read tool_info.parameters cleanly
    expect(
      extractHarnessActivityFromLine(
        "agy",
        JSON.stringify({
          event: "step_update",
          step_update: {
            step_type: "tool",
            state: "ACTIVE",
            tool_name: "read_file",
            tool_info: { name: "read_file", parameters: { Path: "/repo/src/App.tsx" } },
          },
        }),
      ),
    ).toBe("Reading App.tsx");
    expect(
      extractHarnessActivityFromLine(
        "agy",
        JSON.stringify({
          event: "step_update",
          step_update: {
            step_type: "tool",
            state: "ACTIVE",
            tool_name: "find_by_name",
            tool_info: { name: "find_by_name", parameters: { Pattern: "*.test.ts" } },
          },
        }),
      ),
    ).toBe("Searching *.test.ts");
    expect(
      extractHarnessActivityFromLine(
        "agy",
        JSON.stringify({
          event: "step_update",
          step_update: {
            step_type: "tool",
            state: "ACTIVE",
            tool_name: "invoke_subagent",
            tool_info: { name: "invoke_subagent", parameters: { Role: "Funnel Investigator" } },
          },
        }),
      ),
    ).toBe("Delegating: Funnel Investigator");

    // Never leaks raw agy internal step_type enum names
    expect(
      extractHarnessActivityFromLine(
        "agy",
        JSON.stringify({
          event: "step_update",
          step_update: { step_type: "user_input", state: "DONE" },
        }),
      ),
    ).toBeNull();
    expect(
      extractHarnessActivityFromLine(
        "agy",
        JSON.stringify({
          event: "step_update",
          step_update: { step_type: "agent_response", state: "DONE" },
        }),
      ),
    ).toBeNull();
    expect(
      extractHarnessActivityFromLine(
        "agy",
        JSON.stringify({
          event: "step_update",
          step_update: { step_type: "agent_response", state: "DONE", text_delta: "Done!\n" },
        }),
      ),
    ).toBe("Writing response");

    // OpenCode nested part.state.input unwrapping
    const opencodeCmd = JSON.stringify({
      part: {
        type: "tool",
        tool: "bash",
        state: {
          status: "running",
          input: { command: "dcl issue comment 44 --body-file -" },
        },
      },
    });
    expect(extractHarnessActivityFromLine("opencode", opencodeCmd)).toBe(
      "Posting update on #44",
    );
    expect(extractIssueNumberFromHarnessLine("opencode", opencodeCmd)).toBe(44);

    // Claude tool_result user frames do not flash noisy "Processing tool result"
    expect(
      extractHarnessActivityFromLine("claude", JSON.stringify({ type: "user" })),
    ).toBeNull();
  });

  it("describes initial wake activity cleanly instead of generic Starting", () => {
    expect(
      describeWakeActivity([{ ...mkWake(1, "chat.message"), payload: {} }]),
    ).toBe("Replying in chat");
    expect(
      describeWakeActivity([
        { ...mkWake(2, "issue.human_replied"), payload: { issueNumber: 86 } },
        { ...mkWake(3, "issue.human_replied"), payload: { issueNumber: 87 } },
      ]),
    ).toBe("Checking replies on #86, #87");
    expect(
      describeWakeActivity([
        { ...mkWake(4, "schedule.due"), payload: { name: "Daily funnel check" } },
      ]),
    ).toBe("Running schedule: Daily funnel check");
    expect(
      describeWakeActivity([
        { ...mkWake(5, "webhook.received"), payload: { webhookName: "GitHub CI" } },
      ]),
    ).toBe("Handling webhook: GitHub CI");
    expect(
      describeWakeActivity([{ ...mkWake(6, "metric.anomaly"), payload: {} }]),
    ).toBe("Investigating metric anomaly");
  });
});
