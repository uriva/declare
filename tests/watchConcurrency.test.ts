import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildWatchRestartArgs,
  computeDefaultMaxTurnRamBytes,
  computeDefaultWatchConcurrency,
  describeWakeReason,
  extractHarnessActivityFromLine,
  formatByteSize,
  formatWatchDuration,
  formatWatchHeartbeatLine,
  formatWatchStatusLines,
  parseByteSizeFlag,
  parseLinuxMeminfoPercent,
  probeSystemdMemoryLimitSupport,
  resolveMaxTurnRamBytes,
  resolveWatchConcurrency,
  runHarnessProcess,
  syncInstalledCliFromServer,
  truncateAnsiVisible,
  WatchTransitionCoordinator,
  WatchTurnScheduler,
  wrapSpawnWithMemoryLimit,
  type HarnessProcessController,
  type WakeEventMsg,
  type WatchPendingTransition,
} from "../cli/declare";

const mkWake = (
  id: number,
  kind = "schedule.due",
  summary = `Event #${id}`,
): WakeEventMsg => ({
  id,
  projectId: "prj_1",
  kind,
  actor: "system",
  summary,
  payload: null,
  createdAt: id * 1000,
});

const stripAnsi = (s: string): string => s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "");

describe("watch concurrency defaults and flag parsing", () => {
  it("auto-sizes default concurrency dynamically from host RAM and CPUs (1–8)", () => {
    const GiB = 1024 ** 3;
    expect(computeDefaultWatchConcurrency(0, 4)).toBe(2);
    expect(computeDefaultWatchConcurrency(Number.NaN, 4)).toBe(2);
    expect(computeDefaultWatchConcurrency(2 * GiB, 2)).toBe(1);
    expect(computeDefaultWatchConcurrency(3 * GiB, 4)).toBe(1);
    expect(computeDefaultWatchConcurrency(8 * GiB, 1)).toBe(1);
    expect(computeDefaultWatchConcurrency(4 * GiB, 2)).toBe(2);
    expect(computeDefaultWatchConcurrency(8 * GiB, 4)).toBe(2);
    expect(computeDefaultWatchConcurrency(12 * GiB, 6)).toBe(3);
    expect(computeDefaultWatchConcurrency(16 * GiB, 8)).toBe(4);
    expect(computeDefaultWatchConcurrency(22 * GiB, 12)).toBe(5);
    expect(computeDefaultWatchConcurrency(32 * GiB, 12)).toBe(6);
    expect(computeDefaultWatchConcurrency(64 * GiB, 16)).toBe(8);
    expect(computeDefaultWatchConcurrency(128 * GiB, 32)).toBe(8);
    expect(computeDefaultWatchConcurrency(16 * GiB, 0)).toBe(4);
  });

  it("resolves explicit flag/env overrides and rejects invalid concurrency values", () => {
    const GiB = 1024 ** 3;
    expect(
      resolveWatchConcurrency({ totalMemBytes: 2 * GiB, cpuCount: 2 }),
    ).toEqual({ concurrency: 1, source: "auto" });
    expect(
      resolveWatchConcurrency({ flagValue: "4", envValue: "2", totalMemBytes: 2 * GiB, cpuCount: 2 }),
    ).toEqual({ concurrency: 4, source: "explicit" });
    expect(
      resolveWatchConcurrency({ envValue: "3", totalMemBytes: 2 * GiB, cpuCount: 2 }),
    ).toEqual({ concurrency: 3, source: "explicit" });
    expect(() => resolveWatchConcurrency({ flagValue: "0" })).toThrow(/Invalid --concurrency/);
    expect(() => resolveWatchConcurrency({ flagValue: "-2" })).toThrow(/Invalid --concurrency/);
    expect(() => resolveWatchConcurrency({ flagValue: "1.5" })).toThrow(/Invalid --concurrency/);
    expect(() => resolveWatchConcurrency({ flagValue: "many" })).toThrow(/Invalid --concurrency/);
  });
});

describe("WatchTurnScheduler", () => {
  it("enforces maxConcurrent, reports queue position, and prioritizes human wakes", async () => {
    const scheduler = new WatchTurnScheduler({ maxConcurrent: 1 });
    const queuedNotices: Array<{ project: string; position: number; totalQueued: number; runningLabels: string[] }> = [];

    const slotA = await scheduler.acquire({
      projectId: "prj_a",
      projectLabel: "alpha",
      priority: "normal",
      reason: "schedule",
      streaming: true,
    });
    expect(slotA).not.toBeNull();
    expect(scheduler.snapshot().running.map((r) => r.projectLabel)).toEqual(["alpha"]);

    const order: string[] = [];
    const pB = scheduler
      .acquire({
        projectId: "prj_b",
        projectLabel: "beta",
        priority: "normal",
        reason: "webhook",
        streaming: true,
        onQueued: (info) => queuedNotices.push({ project: "beta", ...info }),
      })
      .then((s) => {
        if (s) order.push("beta");
        return s;
      });
    const pC = scheduler
      .acquire({
        projectId: "prj_c",
        projectLabel: "gamma",
        priority: "high",
        reason: "human reply",
        streaming: true,
        onQueued: (info) => queuedNotices.push({ project: "gamma", ...info }),
      })
      .then((s) => {
        if (s) order.push("gamma");
        return s;
      });

    expect(queuedNotices).toEqual([
      { project: "beta", position: 1, totalQueued: 1, runningLabels: ["alpha"] },
      { project: "gamma", position: 1, totalQueued: 2, runningLabels: ["alpha"] },
    ]);

    slotA!.release();
    const slotC = await pC;
    expect(slotC?.projectId).toBe("prj_c");
    expect(order).toEqual(["gamma"]);

    slotC!.release();
    const slotB = await pB;
    expect(slotB?.projectId).toBe("prj_b");
    expect(order).toEqual(["gamma", "beta"]);
    slotB!.release();
  });

  it("promotes queued normal projects to high priority and preserves round-robin fairness", async () => {
    const scheduler = new WatchTurnScheduler({ maxConcurrent: 1 });

    // Run alpha once so it has a higher lastDispatchedSeq than beta
    const s1 = await scheduler.acquire({
      projectId: "prj_a",
      projectLabel: "alpha",
      priority: "normal",
      reason: "schedule",
      streaming: true,
    });
    s1!.release();

    // Hold the single slot with gamma
    const hold = await scheduler.acquire({
      projectId: "prj_g",
      projectLabel: "gamma",
      priority: "normal",
      reason: "schedule",
      streaming: true,
    });

    const gotOrder: string[] = [];
    const pA = scheduler
      .acquire({
        projectId: "prj_a",
        projectLabel: "alpha",
        priority: "normal",
        reason: "webhook",
        streaming: true,
      })
      .then((s) => {
        if (s) gotOrder.push("alpha");
        return s;
      });
    const pB = scheduler
      .acquire({
        projectId: "prj_b",
        projectLabel: "beta",
        priority: "normal",
        reason: "webhook",
        streaming: true,
      })
      .then((s) => {
        if (s) gotOrder.push("beta");
        return s;
      });

    // Without promotion, beta runs before alpha (round-robin fairness)
    expect(scheduler.snapshot().queued.map((q) => q.projectLabel)).toEqual(["beta", "alpha"]);

    // Promote alpha due to a human reply -> alpha jumps ahead of beta
    expect(scheduler.promote("prj_a", "high", "human reply")).toBe(true);
    expect(scheduler.snapshot().queued.map((q) => q.projectLabel)).toEqual(["alpha", "beta"]);

    hold!.release();
    const slotA = await pA;
    slotA!.release();
    const slotB = await pB;
    slotB!.release();
    expect(gotOrder).toEqual(["alpha", "beta"]);
  });

  it("supports live concurrency resizing, pause/resume, aborting queued items, and cancelling active turns", async () => {
    const scheduler = new WatchTurnScheduler({ maxConcurrent: 1 });
    const s1 = await scheduler.acquire({
      projectId: "prj_1",
      projectLabel: "one",
      priority: "normal",
      reason: "schedule",
      streaming: true,
    });
    let cancelCalled = false;
    s1!.setCancel(() => {
      cancelCalled = true;
    });

    const ac = new AbortController();
    const pAborted = scheduler.acquire({
      projectId: "prj_abort",
      projectLabel: "aborted",
      priority: "normal",
      reason: "schedule",
      streaming: true,
      signal: ac.signal,
    });
    ac.abort();
    expect(await pAborted).toBeNull();

    // Pause prevents draining even when concurrency increases
    scheduler.setPaused(true);
    const p2 = scheduler.acquire({
      projectId: "prj_2",
      projectLabel: "two",
      priority: "normal",
      reason: "schedule",
      streaming: true,
    });
    scheduler.setMaxConcurrent(2);
    expect(scheduler.snapshot().running.length).toBe(1);
    expect(scheduler.snapshot().queued.length).toBe(1);

    // Resuming immediately dispatches into the 2nd slot
    scheduler.setPaused(false);
    const s2 = await p2;
    expect(s2?.projectId).toBe("prj_2");
    expect(scheduler.snapshot().running.length).toBe(2);

    expect(scheduler.cancelRunning("prj_1")).toBe(true);
    expect(cancelCalled).toBe(true);

    s1!.release();
    s2!.release();
    expect(scheduler.snapshot().running.length).toBe(0);
  });
});

describe("extractHarnessActivityFromLine", () => {
  it("extracts concise tool/step labels for claude, agy, codex, and opencode", () => {
    expect(
      extractHarnessActivityFromLine(
        "claude",
        JSON.stringify({
          type: "assistant",
          message: {
            content: [{ type: "tool_use", name: "Bash", input: { command: "bun run test" } }],
          },
        }),
      ),
    ).toBe("Running bun run test");

    expect(
      extractHarnessActivityFromLine(
        "claude",
        JSON.stringify({
          type: "assistant",
          message: {
            content: [{ type: "tool_use", name: "Read", input: { file_path: "/repo/cli/declare.ts" } }],
          },
        }),
      ),
    ).toBe("Reading declare.ts");

    expect(
      extractHarnessActivityFromLine(
        "claude",
        JSON.stringify({
          type: "assistant",
          message: { content: [{ type: "thinking", thinking: "..." }] },
        }),
      ),
    ).toBe("Thinking");

    expect(
      extractHarnessActivityFromLine(
        "agy",
        JSON.stringify({
          event: "step_update",
          step_update: { step_type: "tool", tool_action: "Running unit tests" },
        }),
      ),
    ).toBe("Running unit tests");

    expect(
      extractHarnessActivityFromLine(
        "codex",
        JSON.stringify({
          type: "item.started",
          item: { type: "command_execution", command: "git status -sb" },
        }),
      ),
    ).toBe("Running git status -sb");

    expect(
      extractHarnessActivityFromLine(
        "opencode",
        JSON.stringify({
          part: { type: "tool", tool: "grep", input: { pattern: "WatchTurnScheduler" } },
        }),
      ),
    ).toBe("Searching WatchTurnScheduler");

    expect(extractHarnessActivityFromLine("claude", "not json")).toBeNull();
  });
});

describe("watch status footer and non-TTY heartbeat formatting", () => {
  it("formats durations, wake reasons, TTY footer, cancel picker, and non-TTY heartbeat cleanly", () => {
    expect(formatWatchDuration(4_500)).toBe("4s");
    expect(formatWatchDuration(74_000)).toBe("1m14s");
    expect(formatWatchDuration(3_720_000)).toBe("1h02m");

    expect(describeWakeReason([mkWake(1, "webhook.received"), mkWake(2, "issue.human_replied")])).toBe(
      "human reply",
    );
    expect(describeWakeReason([mkWake(1, "schedule.due")])).toBe("schedule");

    const now = 1_700_000_600_000;
    const snapshot = {
      maxConcurrent: 2,
      paused: false,
      running: [
        {
          projectId: "prj_1",
          projectLabel: "declare",
          priority: "high" as const,
          reason: "human reply",
          startedAt: now - 74_000,
          lastOutputAt: now - 3_000,
          activity: "Bash: bun test",
          streaming: true,
          stallWarned: false,
        },
        {
          projectId: "prj_2",
          projectLabel: "retype",
          priority: "normal" as const,
          reason: "schedule",
          startedAt: now - 260_000,
          lastOutputAt: now - 200_000,
          activity: "thinking",
          streaming: true,
          stallWarned: true,
        },
      ],
      queued: [
        {
          projectId: "prj_3",
          projectLabel: "agentmail",
          priority: "high" as const,
          reason: "human reply",
          enqueuedAt: now - 12_000,
        },
      ],
    };

    const ttyLines = formatWatchStatusLines({
      snapshot,
      harnessLabel: "claude (opus)",
      watchedCount: 6,
      now,
      spinnerIdx: 0,
      stallWarnMs: 180_000,
      memoryPercent: 64,
      width: 110,
    }).map(stripAnsi);
    expect(ttyLines[0]).toContain("2/2 running · 1 queued · 3 idle · RAM 64%");
    expect(ttyLines[1]).toContain("declare");
    expect(ttyLines[1]).toContain("1m14s");
    expect(ttyLines[1]).toContain("Bash: bun test (3s ago)");
    expect(ttyLines[2]).toContain("⚠");
    expect(ttyLines[2]).toContain("quiet 3m20s — may be stalled");
    expect(ttyLines[3]).toContain("queued (1): agentmail [human]");
    expect(ttyLines[4]).toContain("+/- concurrency (2)");

    const pickerLines = formatWatchStatusLines({
      snapshot,
      harnessLabel: "claude (opus)",
      watchedCount: 6,
      now,
      spinnerIdx: 0,
      stallWarnMs: 180_000,
      cancelPickerActive: true,
      width: 110,
    }).map(stripAnsi);
    expect(pickerLines[pickerLines.length - 1]).toContain("[1] declare  [2] retype  [Esc] abort");

    const hb = formatWatchHeartbeatLine({
      snapshot,
      now,
      stallWarnMs: 180_000,
      memoryPercent: 64,
    });
    expect(hb).toContain("2/2 running");
    expect(hb).toContain("declare: 1m14s (Bash: bun test, active 3s ago)");
    expect(hb).toContain("retype: 4m20s (thinking, STALLED? quiet 3m20s)");
    expect(hb).toContain("queued: 1 (agentmail[human])");
    expect(hb).toContain("RAM 64%");

    // ANSI-safe truncation preserves visible width cap
    const truncated = truncateAnsiVisible("\x1b[1mhello world from declare\x1b[0m", 10);
    expect(stripAnsi(truncated).length).toBe(10);
    expect(stripAnsi(truncated)).toBe("hello wor…");
  });
});

describe("runHarnessProcess stall timeout, turn timeout, and process-group cleanup", () => {
  it("interrupts a silent process on stallTimeoutMs with timeoutKind=stall", async () => {
    const script = 'setTimeout(() => process.exit(0), 10000);';
    const res = await runHarnessProcess({
      bin: process.execPath,
      args: ["-e", script],
      cwd: tmpdir(),
      stallTimeoutMs: 150,
      interruptGraceMs: 100,
    });
    expect(res.interrupted).toBe(true);
    expect(res.timeoutKind).toBe("stall");
  });

  it("resets stall timer on output and finishes cleanly", async () => {
    const script = [
      "let count = 0;",
      "const t = setInterval(() => {",
      "  count += 1;",
      "  console.log(JSON.stringify({ step: count }));",
      "  if (count >= 4) { clearInterval(t); process.exit(0); }",
      "}, 60);",
    ].join(" ");
    let activityTicks = 0;
    const res = await runHarnessProcess({
      bin: process.execPath,
      args: ["-e", script],
      cwd: tmpdir(),
      stallTimeoutMs: 220,
      onActivity: () => {
        activityTicks += 1;
      },
    });
    expect(res.interrupted).toBe(false);
    expect(res.timeoutKind).toBeUndefined();
    expect(activityTicks).toBeGreaterThanOrEqual(4);
  });

  it("interrupts an active process on turnTimeoutMs with timeoutKind=turn", async () => {
    const script = 'setInterval(() => console.log("tick"), 40);';
    const res = await runHarnessProcess({
      bin: process.execPath,
      args: ["-e", script],
      cwd: tmpdir(),
      stallTimeoutMs: 1000,
      turnTimeoutMs: 180,
      interruptGraceMs: 100,
    });
    expect(res.interrupted).toBe(true);
    expect(res.timeoutKind).toBe("turn");
  });

  it.skipIf(process.platform === "win32")(
    "terminates spawned child subprocesses in the same process group on interrupt",
    async () => {
      const parentScript = [
        'const { spawn } = require("node:child_process");',
        'const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });',
        'console.log(JSON.stringify({ childPid: child.pid }));',
        'setTimeout(() => {}, 30000);',
      ].join(" ");

      let childPid: number | null = null;
      let ctrlRef: HarnessProcessController | null = null;
      const res = await runHarnessProcess({
        bin: process.execPath,
        args: ["-e", parentScript],
        cwd: tmpdir(),
        interruptGraceMs: 120,
        onSpawn: (ctrl) => {
          ctrlRef = ctrl;
        },
        onStdoutLine: (line) => {
          try {
            const parsed = JSON.parse(line) as { childPid?: number };
            if (parsed.childPid) {
              childPid = parsed.childPid;
              ctrlRef?.interrupt();
            }
          } catch {
            // ignore
          }
        },
      });
      expect(res.interrupted).toBe(true);
      expect(childPid).toBeGreaterThan(0);

      // Give kernel a brief moment to reap the grandchild process
      await new Promise((r) => setTimeout(r, 100));
      let alive = true;
      try {
        process.kill(childPid!, 0);
      } catch {
        alive = false;
      }
      if (alive) {
        // Clean up just in case before asserting
        try {
          process.kill(childPid!, "SIGKILL");
        } catch {
          // ignore
        }
      }
      expect(alive).toBe(false);
    },
  );
});

describe("per-turn RAM cap and host memory protection", () => {
  const GiB = 1024 ** 3;
  const MiB = 1024 ** 2;

  it("auto-sizes default per-turn RAM cap from host RAM (rounded to 256 MiB)", () => {
    expect(computeDefaultMaxTurnRamBytes(0)).toBe(4 * GiB);
    expect(computeDefaultMaxTurnRamBytes(Number.NaN)).toBe(4 * GiB);
    expect(computeDefaultMaxTurnRamBytes(2 * GiB)).toBe(1.25 * GiB);
    expect(computeDefaultMaxTurnRamBytes(4 * GiB)).toBe(1.5 * GiB);
    expect(computeDefaultMaxTurnRamBytes(8 * GiB)).toBe(2 * GiB);
    expect(computeDefaultMaxTurnRamBytes(16 * GiB)).toBe(4 * GiB);
    expect(computeDefaultMaxTurnRamBytes(22 * GiB)).toBe(5.5 * GiB);
    expect(computeDefaultMaxTurnRamBytes(32 * GiB)).toBe(8 * GiB);
    expect(computeDefaultMaxTurnRamBytes(64 * GiB)).toBe(12 * GiB);
  });

  it("parses and formats --max-turn-ram sizes and rejects invalid inputs", () => {
    expect(parseByteSizeFlag("0")).toBe(0);
    expect(parseByteSizeFlag("off")).toBe(0);
    expect(parseByteSizeFlag("none")).toBe(0);
    expect(parseByteSizeFlag("unlimited")).toBe(0);
    expect(parseByteSizeFlag("4G")).toBe(4 * GiB);
    expect(parseByteSizeFlag("5.5GiB")).toBe(5.5 * GiB);
    expect(parseByteSizeFlag("4096M")).toBe(4096 * MiB);
    expect(formatByteSize(5.5 * GiB)).toBe("5.5 GiB");
    expect(formatByteSize(4 * GiB)).toBe("4 GiB");
    expect(formatByteSize(512 * MiB)).toBe("512 MiB");

    expect(resolveMaxTurnRamBytes({ totalMemBytes: 22 * GiB })).toEqual({
      bytes: 5.5 * GiB,
      source: "auto",
    });
    expect(resolveMaxTurnRamBytes({ flagValue: "6G", envValue: "4G" })).toEqual({
      bytes: 6 * GiB,
      source: "explicit",
    });
    expect(resolveMaxTurnRamBytes({ envValue: "off" })).toEqual({
      bytes: 0,
      source: "disabled",
    });
    expect(() => parseByteSizeFlag("4")).toThrow(/Invalid --max-turn-ram/);
    expect(() => parseByteSizeFlag("128M")).toThrow(/Minimum cap is 256M/);
    expect(() => parseByteSizeFlag("lots")).toThrow(/Invalid --max-turn-ram/);
  });

  it("wraps spawned commands with systemd-run MemoryMax, MemorySwapMax=0, and OOMPolicy=continue when available", () => {
    const wrapped = wrapSpawnWithMemoryLimit({
      bin: "/usr/local/bin/agy",
      args: ["--prompt", "hi"],
      maxTurnRamBytes: 4 * GiB,
      systemdSupport: { bin: "/usr/bin/systemd-run", swapMax: true, oomContinue: true },
    });
    expect(wrapped).toEqual({
      bin: "/usr/bin/systemd-run",
      args: [
        "--user",
        "--scope",
        "--quiet",
        "-p",
        `MemoryMax=${4 * GiB}`,
        "-p",
        "MemorySwapMax=0",
        "-p",
        "OOMPolicy=continue",
        "--",
        "/usr/local/bin/agy",
        "--prompt",
        "hi",
      ],
      cgroupLimited: true,
    });

    const noSwap = wrapSpawnWithMemoryLimit({
      bin: "/usr/local/bin/agy",
      args: [],
      maxTurnRamBytes: 2 * GiB,
      systemdSupport: { bin: "/usr/bin/systemd-run", swapMax: false, oomContinue: false },
    });
    expect(noSwap.args).not.toContain("MemorySwapMax=0");
    expect(noSwap.args).not.toContain("OOMPolicy=continue");
    expect(noSwap.cgroupLimited).toBe(true);

    const disabled = wrapSpawnWithMemoryLimit({
      bin: "/usr/local/bin/agy",
      args: ["--x"],
      maxTurnRamBytes: 0,
      systemdSupport: { bin: "/usr/bin/systemd-run", swapMax: true, oomContinue: true },
    });
    expect(disabled).toEqual({
      bin: "/usr/local/bin/agy",
      args: ["--x"],
      cgroupLimited: false,
    });

    const unsupported = wrapSpawnWithMemoryLimit({
      bin: "/usr/local/bin/agy",
      args: ["--x"],
      maxTurnRamBytes: 4 * GiB,
      systemdSupport: null,
    });
    expect(unsupported.cgroupLimited).toBe(false);
    expect(unsupported.bin).toBe("/usr/local/bin/agy");
  });

  it("parses Linux /proc/meminfo using MemAvailable instead of MemFree", () => {
    const sample = [
      "MemTotal:       23068672 kB",
      "MemFree:          500000 kB",
      "MemAvailable:   14680064 kB",
      "Buffers:          100000 kB",
    ].join("\n");
    expect(parseLinuxMeminfoPercent(sample)).toBe(36);
    expect(parseLinuxMeminfoPercent("invalid")).toBeNull();
  });

  it("holds extra concurrent turns under high host RAM pressure until memory drops", async () => {
    let memPercent = 90;
    const scheduler = new WatchTurnScheduler({
      maxConcurrent: 3,
      getMemoryPercent: () => memPercent,
      highMemoryPercent: 85,
    });

    // First turn always starts even when host RAM is high so the watcher never deadlocks
    const slot1 = await scheduler.acquire({
      projectId: "prj_1",
      projectLabel: "p1",
      priority: "normal",
      reason: "schedule",
      streaming: true,
    });
    expect(slot1).not.toBeNull();
    expect(scheduler.snapshot().running).toHaveLength(1);

    // Second turn stays queued while RAM >= 85%
    let slot2Resolved = false;
    const p2 = scheduler
      .acquire({
        projectId: "prj_2",
        projectLabel: "p2",
        priority: "high",
        reason: "human reply",
        streaming: true,
      })
      .then((s) => {
        slot2Resolved = true;
        return s;
      });
    await Promise.resolve();
    expect(slot2Resolved).toBe(false);
    expect(scheduler.snapshot().queued).toHaveLength(1);

    // Once host RAM drops below threshold, pumpIfReady dispatches the queued turn
    memPercent = 70;
    scheduler.pumpIfReady();
    const slot2 = await p2;
    expect(slot2).not.toBeNull();
    expect(scheduler.snapshot().running).toHaveLength(2);
    slot1!.release();
    slot2!.release();
  });

  it.skipIf(!probeSystemdMemoryLimitSupport())(
    "enforces per-turn cgroup RAM limit via runHarnessProcess without killing parent",
    async () => {
      const res = await runHarnessProcess({
        bin: "/bin/sh",
        args: [
          "-c",
          `${JSON.stringify(process.execPath)} -e "const a = Buffer.alloc(400 * 1024 * 1024, 1); console.log(a.length);" ; echo CHILD_RC=$?`,
        ],
        cwd: tmpdir(),
        maxTurnRamBytes: 256 * MiB,
      });
      expect(res.exitCode).toBe(0);
      expect(res.stdout).toContain("CHILD_RC=137");
    },
  );
});

describe("live harness/model switching and graceful restart", () => {
  it("renders waiting-for-sessions status banners and controls for pending switch and restart", () => {
    const now = 1_700_000_600_000;
    const snapshot = {
      maxConcurrent: 2,
      paused: false,
      draining: true,
      running: [
        {
          projectId: "prj_1",
          projectLabel: "declare",
          priority: "high" as const,
          reason: "human reply",
          startedAt: now - 30_000,
          lastOutputAt: now - 2_000,
          activity: "Running tests",
          streaming: true,
          stallWarned: false,
        },
        {
          projectId: "prj_2",
          projectLabel: "supergreen",
          priority: "normal" as const,
          reason: "schedule",
          startedAt: now - 15_000,
          lastOutputAt: now - 1_000,
          activity: "Thinking",
          streaming: true,
          stallWarned: false,
        },
      ],
      queued: [],
    };

    const switchLines = formatWatchStatusLines({
      snapshot,
      harnessLabel: "@claire · agy (gemini-4-neon)",
      watchedCount: 4,
      now,
      spinnerIdx: 0,
      stallWarnMs: 180_000,
      pendingTransition: {
        kind: "switch",
        targetLabel: "claude (claude-opus-4-6)",
        requestedAt: now - 2_000,
      },
      width: 140,
    }).map(stripAnsi);

    expect(switchLines[0]).toContain("[SWITCHING]");
    expect(switchLines[1]).toContain(
      "Switching to claude (claude-opus-4-6) — waiting for 2 active sessions to finish",
    );
    expect(switchLines[switchLines.length - 1]).toContain("Esc cancel switch");

    const restartLines = formatWatchStatusLines({
      snapshot,
      harnessLabel: "@claire · agy (gemini-4-neon)",
      watchedCount: 4,
      now,
      spinnerIdx: 0,
      stallWarnMs: 180_000,
      pendingTransition: {
        kind: "restart",
        requestedAt: now - 1_000,
      },
      width: 140,
    }).map(stripAnsi);

    expect(restartLines[0]).toContain("[RESTARTING]");
    expect(restartLines[1]).toContain(
      "Restarting dcl watch — waiting for 2 active sessions to finish",
    );
    expect(restartLines[restartLines.length - 1]).toContain("Esc cancel restart");

    const normalLines = formatWatchStatusLines({
      snapshot: { ...snapshot, draining: false, running: [] },
      harnessLabel: "@claire · agy",
      watchedCount: 4,
      now,
      spinnerIdx: 0,
      stallWarnMs: 180_000,
      width: 140,
    }).map(stripAnsi);
    expect(normalLines[normalLines.length - 1]).toContain("h harness · m model · R restart");

    const customCmdLines = formatWatchStatusLines({
      snapshot: { ...snapshot, draining: false, running: [] },
      harnessLabel: "@claire · custom cmd",
      watchedCount: 4,
      now,
      spinnerIdx: 0,
      stallWarnMs: 180_000,
      allowHarnessSwitch: false,
      width: 140,
    }).map(stripAnsi);
    expect(customCmdLines[customCmdLines.length - 1]).not.toContain("h harness");
    expect(customCmdLines[customCmdLines.length - 1]).toContain("R restart");

    expect(
      formatWatchHeartbeatLine({
        snapshot,
        now,
        stallWarnMs: 180_000,
        pendingTransition: {
          kind: "switch",
          targetLabel: "claude (opus)",
          requestedAt: now,
        },
      }),
    ).toContain("SWITCHING -> claude (opus) (waiting for 2 sessions)");

    expect(
      formatWatchHeartbeatLine({
        snapshot,
        now,
        stallWarnMs: 180_000,
        pendingTransition: { kind: "restart", requestedAt: now },
      }),
    ).toContain("RESTARTING (waiting for 2 sessions)");
  });

  it("waits for active sessions to finish before switching harness/model, holds queued turns, and resumes cleanly", async () => {
    const scheduler = new WatchTurnScheduler({ maxConcurrent: 2 });
    const activeTurnPromises = new Set<Promise<void>>();
    const logs: string[] = [];
    const pendingHistory: Array<WatchPendingTransition | null> = [];
    const applied: Array<{ harness: string | null; model?: string; revision: number }> = [];

    const coordinator = new WatchTransitionCoordinator({
      scheduler,
      activeTurnPromises,
      initial: { harness: "agy", resolvedHarnessBin: "/usr/bin/agy", model: "gemini-4-neon" },
      onPendingChange: (p) => pendingHistory.push(p),
      onApplyConfig: (next) => {
        applied.push({ harness: next.harness, model: next.model, revision: next.revision });
      },
      log: (line) => logs.push(line),
    });

    // Start an active session
    const slot1 = await scheduler.acquire({
      projectId: "prj_1",
      projectLabel: "supergreen",
      priority: "high",
      reason: "chat message",
      streaming: true,
    });
    expect(slot1).not.toBeNull();

    // Request live switch while session is active
    const configChangePromise = coordinator.waitForConfigChange(0);
    const switchPromise = coordinator.requestSwitch({
      harness: "claude",
      resolvedHarnessBin: "/usr/bin/claude",
      model: "claude-opus-4-6",
    });

    // Drain gate must be active and queued turns must wait (even though maxConcurrent=2!)
    expect(scheduler.isDraining()).toBe(true);
    expect(coordinator.getPending()?.kind).toBe("switch");
    expect(logs.some((l) => l.includes("waiting for 1 active session to finish (supergreen)"))).toBe(true);

    let queuedDispatched = false;
    const queuedPromise = scheduler
      .acquire({
        projectId: "prj_2",
        projectLabel: "declare",
        priority: "high",
        reason: "human reply",
        streaming: true,
      })
      .then((s) => {
        queuedDispatched = true;
        return s;
      });

    await Promise.resolve();
    expect(queuedDispatched).toBe(false);
    expect(applied).toHaveLength(0);

    // Finish active session -> switch applies immediately and queued turn dispatches
    slot1!.release();
    expect(await switchPromise).toBe("applied");
    expect(await configChangePromise).toBe(true);
    expect(coordinator.getConfig()).toEqual({
      harness: "claude",
      resolvedHarnessBin: "/usr/bin/claude",
      model: "claude-opus-4-6",
      revision: 1,
    });
    expect(applied).toEqual([{ harness: "claude", model: "claude-opus-4-6", revision: 1 }]);
    expect(scheduler.isDraining()).toBe(false);
    expect(pendingHistory[pendingHistory.length - 1]).toBeNull();
    expect(logs.some((l) => l.includes("all active sessions finished — switched to claude"))).toBe(true);

    const slot2 = await queuedPromise;
    expect(slot2).not.toBeNull();
    slot2!.setStreaming(false);
    expect(scheduler.snapshot().running[0].streaming).toBe(false);
    slot2!.release();
  });

  it("supports cancelling a pending switch or restart with Esc and resuming queued turns", async () => {
    const scheduler = new WatchTurnScheduler({ maxConcurrent: 2 });
    const activeTurnPromises = new Set<Promise<void>>();
    const logs: string[] = [];
    let restartTriggered = false;

    const coordinator = new WatchTransitionCoordinator({
      scheduler,
      activeTurnPromises,
      initial: { harness: "claude", resolvedHarnessBin: "/usr/bin/claude", model: "sonnet" },
      onReadyToRestart: () => {
        restartTriggered = true;
      },
      log: (line) => logs.push(line),
    });

    const slot1 = await scheduler.acquire({
      projectId: "prj_1",
      projectLabel: "alpha",
      priority: "normal",
      reason: "schedule",
      streaming: true,
    });

    const restartPromise = coordinator.requestRestart();
    expect(scheduler.isDraining()).toBe(true);
    expect(coordinator.getPending()?.kind).toBe("restart");

    // Switching while restart is pending is blocked
    expect(
      await coordinator.requestSwitch({
        harness: "codex",
        resolvedHarnessBin: "/usr/bin/codex",
        model: undefined,
      }),
    ).toBe("blocked");

    // Cancel pending restart -> resumes immediately without restarting
    expect(coordinator.cancelPending()).toBe(true);
    expect(await restartPromise).toBe("cancelled");
    expect(scheduler.isDraining()).toBe(false);
    expect(coordinator.getPending()).toBeNull();
    expect(restartTriggered).toBe(false);

    // Queue a second turn to confirm scheduler resumed
    const slot2 = await scheduler.acquire({
      projectId: "prj_2",
      projectLabel: "beta",
      priority: "normal",
      reason: "schedule",
      streaming: true,
    });
    expect(slot2).not.toBeNull();

    // Now request restart for real and wait for BOTH slots + activeTurnPromises to finish
    let resolveTurnCleanup: () => void = () => {};
    const cleanupPromise = new Promise<void>((res) => {
      resolveTurnCleanup = res;
    });
    activeTurnPromises.add(cleanupPromise);

    const restart2 = coordinator.requestRestart();
    expect(logs.some((l) => l.includes("waiting for 2 active sessions to finish"))).toBe(true);

    slot1!.release();
    slot2!.release();
    await Promise.resolve();
    expect(restartTriggered).toBe(false);

    activeTurnPromises.delete(cleanupPromise);
    resolveTurnCleanup();
    expect(await restart2).toBe("restarting");
    expect(restartTriggered).toBe(true);
    expect(coordinator.isRestarting()).toBe(true);
  });

  it("builds restart argv preserving live harness, model, scope, handle, and concurrency without --new-thread", () => {
    const args = buildWatchRestartArgs({
      harness: "claude",
      model: "claude-opus-4-6",
      selectedProjectIds: ["prj_1", "prj_2"],
      agentHandle: "claire",
      agentDisplayName: "Claire",
      concurrency: 4,
      fallbackModels: ["claude-sonnet-4-6"],
      pollSeconds: "5",
      inlineSkill: true,
    });
    expect(args).toEqual([
      "--harness",
      "claude",
      "--model",
      "claude-opus-4-6",
      "--projects",
      "prj_1,prj_2",
      "--handle",
      "claire",
      "--name",
      "Claire",
      "--concurrency",
      "4",
      "--fallback-models",
      "claude-sonnet-4-6",
      "--poll-seconds",
      "5",
      "--inline-skill",
    ]);

    const allArgs = buildWatchRestartArgs({
      harness: "agy",
      model: undefined,
      forceAllProjects: true,
      agentHandle: "claire",
      concurrency: 2,
    });
    expect(allArgs).toEqual([
      "--harness",
      "agy",
      "--all",
      "--handle",
      "claire",
      "--concurrency",
      "2",
    ]);
  });

  it("syncs installed dcl.ts from server on restart only when running from the installed path", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dcl-cli-sync-"));
    try {
      const installedPath = join(dir, "dcl.ts");
      const localRepoPath = join(dir, "repo-declare.ts");
      writeFileSync(installedPath, "// old\nexport const HELP = 'old';\n", "utf8");
      writeFileSync(localRepoPath, "// repo\nexport const HELP = 'repo';\n", "utf8");

      let fetchCalls = 0;
      const fakeFetch: typeof fetch = (async () => {
        fetchCalls += 1;
        return new Response("// new\nexport const HELP = 'new';\n", { status: 200 });
      }) as typeof fetch;

      // Local repo checkout is never overwritten
      const repoRes = await syncInstalledCliFromServer({
        baseUrl: "https://declare.example",
        scriptPath: localRepoPath,
        installedPath,
        fetchImpl: fakeFetch,
      });
      expect(repoRes).toEqual({ checked: false, updated: false });
      expect(fetchCalls).toBe(0);

      // Installed share path updates atomically
      const installedRes = await syncInstalledCliFromServer({
        baseUrl: "https://declare.example",
        scriptPath: installedPath,
        installedPath,
        fetchImpl: fakeFetch,
      });
      expect(installedRes).toEqual({ checked: true, updated: true });
      expect(readFileSync(installedPath, "utf8")).toContain("HELP = 'new'");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
