import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildDefaultAgentIdentity,
  buildExperimentPayload,
  buildHarnessInvocation,
  buildRuntimeTurnEnv,
  buildTurnHeaders,
  buildWakePrompt,
  buildWatchAgentSelectionOptions,
  classifyHarnessError,
  collectUnsupportedHarnessFlagWarnings,
  DEFAULT_DECLARE_PUBLIC_URL,
  DEFAULT_NON_STREAMING_TURN_TIMEOUT_MINUTES,
  describeWakeActivity,
  ensureProjectAgentCredentials,
  extractHarnessActivityFromLine,
  extractHarnessContextTokens,
  extractIssueNumberFromHarnessLine,
  extractWakeIssueNumbers,
  findUnknownFlags,
  formatExternalAttributionSignature,
  HarnessProcessError,
  HELP,
  mergeWatchProjectState,
  parseArgs,
  resolveDefaultAgentHandle,
  resolveEffectiveTurnTimeoutMs,
  runHarnessProcess,
  sanitizeCliAgentHandle,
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

describe("buildWakePrompt proactive banners, agent handle identity, and runtime env isolation", () => {
  it("emits proactive banners for goal.stagnant, explore.empty_pipeline, model.stale_bet, and experiment.eval_due", () => {
    const stagnant = buildWakePrompt("prj_1", [mkWake(1, "goal.stagnant", "MRR flat 14d")]);
    expect(stagnant).toContain("GOAL STAGNANT");
    expect(stagnant).toContain("live primary data outside `# Strategy`");
    expect(stagnant).not.toContain("dcl worker");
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
  });

  it("omits removed token usage and legacy Claire copy from wake prompts and includes dynamic external attribution", () => {
    expect(DEFAULT_DECLARE_PUBLIC_URL).toBe("https://declare.uriv.me");
    expect(
      formatExternalAttributionSignature({ agentName: "agy" }),
    ).toBe("- antigravity via declare.uriv.me on behalf of the user");
    expect(
      formatExternalAttributionSignature({
        agentName: "claude",
        serverUrl: "https://custom.declare.example/foo",
      }),
    ).toBe("- claude via custom.declare.example on behalf of the user");

    const prompt = buildWakePrompt("prj_1", [mkWake(10, "manual.ping", "Check in")], {
      isNewThread: true,
      skillPath: "/skills/SKILL.md",
      agentName: "agy",
      serverUrl: DEFAULT_DECLARE_PUBLIC_URL,
    });
    expect(prompt).toContain("You are agent `@agy` for project `prj_1`");
    expect(prompt).toContain("- antigravity via declare.uriv.me on behalf of the user");
    expect(prompt).toContain("dcl issue subscribe <N>");
    expect(prompt).not.toContain("dcl usage");
    expect(prompt).not.toContain("claire");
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

  it("sanitizes agent handles, builds Claire default identity, selects project agents, and injects isolated env + harness headers", () => {
    expect(sanitizeCliAgentHandle("@My Agent!")).toBe("my-agent");
    expect(sanitizeCliAgentHandle("Uri's Antigravity")).toBe("uri-antigravity");
    expect(sanitizeCliAgentHandle("")).toBe("agent");
    expect(
      buildDefaultAgentIdentity({
        email: "uri.valevski@gmail.com",
        harness: "agy",
      }),
    ).toEqual({
      displayName: "Claire",
      handle: "claire",
    });
    expect(
      buildDefaultAgentIdentity({ email: null, harness: "claude" }),
    ).toEqual({
      displayName: "Claire",
      handle: "claire",
    });
    expect(
      formatExternalAttributionSignature({
        harness: "agy",
        agentName: "claire",
        displayName: "Claire",
      }),
    ).toBe("- antigravity via declare.uriv.me on behalf of the user");
    expect(
      formatExternalAttributionSignature({
        agentName: "bob-marketing",
        displayName: "Bob from marketing",
      }),
    ).toBe("- Bob from marketing via declare.uriv.me on behalf of the user");
    expect(resolveDefaultAgentHandle({ harness: "agy" })).toBe("claire");
    expect(resolveDefaultAgentHandle({ explicitHandle: "@Muse", harness: "agy" })).toBe("muse");
    expect(resolveDefaultAgentHandle({ explicitName: "Bob from marketing", harness: "agy" })).toBe("bob-from-marketing");
    expect(resolveDefaultAgentHandle({ customCmd: "echo hi" })).toBe("claire");

    expect(
      buildWatchAgentSelectionOptions([
        [
          { handle: "bob", displayName: "Bob from marketing" },
          { handle: "claire", displayName: "Claire" },
        ],
        [
          { handle: "claire", displayName: "Claire" },
          { handle: "muse", displayName: "Muse" },
        ],
        [
          { handle: "claire", displayName: "Claire" },
          { handle: "muse", displayName: "Muse" },
        ],
      ]),
    ).toEqual([
      { handle: "claire", displayName: "Claire", projectCount: 3 },
      { handle: "muse", displayName: "Muse", projectCount: 2 },
      { handle: "bob", displayName: "Bob from marketing", projectCount: 1 },
    ]);

    const env = buildRuntimeTurnEnv({
      turnId: "turn_1",
      url: "https://declare.test",
      token: "dcl_agt_scoped_123",
      projectId: "prj_alpha",
      harness: "agy",
      model: "gemini-4-neon-medium",
      agentName: "claire",
    });
    expect(env).toEqual({
      DECLARE_TURN_ID: "turn_1",
      DECLARE_URL: "https://declare.test",
      DECLARE_TOKEN: "dcl_agt_scoped_123",
      DECLARE_PROJECT: "prj_alpha",
      DECLARE_HARNESS: "agy",
      DECLARE_MODEL: "gemini-4-neon-medium",
      DECLARE_AGENT: "claire",
    });
    expect(buildTurnHeaders(env)).toEqual({
      "X-Declare-Turn-Id": "turn_1",
      "X-Declare-Harness": "agy",
      "X-Declare-Model": "gemini-4-neon-medium",
    });
  });

  it("auto-enrolls project-scoped agent credentials and caches or re-enrolls cleanly", async () => {
    // 1. Reuses cached token when handle matches
    const cached = await ensureProjectAgentCredentials({
      url: "https://declare.test",
      authToken: "dcl_human_master",
      projectId: "prj_1",
      handle: "agy",
      harness: "agy",
      cached: { agentHandle: "agy", agentToken: "dcl_agt_cached" },
    });
    expect(cached).toEqual({ handle: "agy", token: "dcl_agt_cached", enrolled: false });

    // 2. Uses bound project token directly when already scoped to this project
    const bound = await ensureProjectAgentCredentials({
      url: "https://declare.test",
      authToken: "dcl_agt_bound",
      projectId: "prj_1",
      handle: "agy",
      boundTokenProjectId: "prj_1",
      boundTokenAgentHandle: "muse",
    });
    expect(bound).toEqual({ handle: "muse", token: "dcl_agt_bound", enrolled: false });

    // 3. Calls POST /members/agents when uncached or forceReenroll=true
    let capturedUrl = "";
    let capturedBody: Record<string, unknown> = {};
    const enrolled = await ensureProjectAgentCredentials({
      url: "https://declare.test",
      authToken: "dcl_human_master",
      projectId: "prj_1",
      handle: "agy",
      harness: "agy",
      cached: { agentHandle: "agy", agentToken: "dcl_agt_revoked" },
      forceReenroll: true,
      fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
        capturedUrl = String(input);
        capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            agent: { handle: "agy" },
            token: "dcl_agt_fresh_999",
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch,
    });
    expect(capturedUrl).toBe("https://declare.test/api/projects/prj_1/members/agents");
    expect(capturedBody.handle).toBe("agy");
    expect(capturedBody.defaultEventKinds).toEqual(["*"]);
    expect(capturedBody.startFromLatest).toBe(true);
    expect(capturedBody.createToken).toBe(true);
    expect(enrolled).toEqual({ handle: "agy", token: "dcl_agt_fresh_999", enrolled: true });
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

  it("merges per-project watch state with cached agent credentials and schedules with project-first fairness", async () => {
    const merged = mergeWatchProjectState(
      {
        harness: "agy",
        threadId: "t1",
        lastEventId: 10,
        threadTurns: 3,
        agentHandle: "agy",
        agentToken: "dcl_agt_saved",
      },
      {
        harness: "agy",
        threadId: "t1",
        lastEventId: 12,
        threadTurns: 4,
      },
    );
    expect(merged.lastEventId).toBe(12);
    expect(merged.threadTurns).toBe(4);
    expect(merged.agentHandle).toBe("agy");
    expect(merged.agentToken).toBe("dcl_agt_saved");

    const scheduler = new WatchTurnScheduler({ maxConcurrent: 1 });
    const hold = await scheduler.acquire({
      projectId: "prj_a",
      agentName: "agy",
      projectLabel: "alpha",
      priority: "normal",
      reason: "schedule",
      streaming: true,
    });
    let cancelMode: string | undefined;
    hold!.setCancel((m) => {
      cancelMode = m;
    });

    const pSecondA = scheduler.acquire({
      projectId: "prj_a",
      agentName: "claude",
      projectLabel: "alpha/claude",
      priority: "normal",
      reason: "issue",
      streaming: true,
    });
    const pProjB = scheduler.acquire({
      projectId: "prj_b",
      agentName: "agy",
      projectLabel: "beta",
      priority: "normal",
      reason: "schedule",
      streaming: true,
    });

    // beta has lower project lastDispatchedSeq than alpha -> runs before alpha/claude!
    expect(scheduler.snapshot().queued.map((q) => q.projectLabel)).toEqual([
      "beta",
      "alpha/claude",
    ]);

    expect(scheduler.cancelRunning("prj_a", "park", "agy")).toBe(true);
    expect(cancelMode).toBe("park");

    hold!.release();
    const sB = await pProjB;
    expect(sB?.projectId).toBe("prj_b");
    sB!.release();
    const sA2 = await pSecondA;
    expect(sA2?.agentName).toBe("claude");
    sA2!.release();
  });

  it("exposes per-project watch, issue subscribe, lock run, and experiment commands without dead board/worker/usage commands", () => {
    expect(HELP).not.toContain("dcl board post");
    expect(HELP).not.toContain("dcl worker add");
    expect(HELP).not.toContain("dcl usage");
    expect(HELP).toContain("dcl issue subscribe");
    expect(HELP).toContain("dcl issue unsubscribe");
    expect(HELP).toContain("--handle <name>");
    expect(HELP).toContain("dcl lock run");
    expect(HELP).toContain("dcl issue verdict");
    expect(HELP).toContain("--fallback-models");
    expect(SUBCOMMAND_HELP.board).toBeUndefined();
    expect(SUBCOMMAND_HELP.worker).toBeUndefined();
    expect(SUBCOMMAND_HELP.lock).toContain("dcl lock run");
    expect(SUBCOMMAND_HELP.issue).toContain("dcl issue verdict");
    expect(SUBCOMMAND_HELP.issue).toContain("dcl issue status");
    expect(SUBCOMMAND_HELP.issue).toContain("dcl issue subscribe");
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
