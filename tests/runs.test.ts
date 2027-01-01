import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
const SKILL_MD = readFileSync(
  resolve(process.cwd(), "skills/declare/SKILL.md"),
  "utf8",
);
import type { AgentRun, Issue, ProjectAgent, ProjectLock } from "../src/types";
import {
  buildLiveActivityItems,
  buildLiveStatusLines,
  CLAIRE_RUN_STALE_MS,
  doesLockMatchIssue,
  extractEventIssueNumber,
  formatActiveIssueWorkNote,
  formatElapsedCompact,
  formatRelativeAge,
  formatRunAgentLabel,
  getActiveIssueLock,
  getActiveIssueRun,
  getActiveIssueWork,
  hasLiveAgentActivity,
  isAgentActivelyWorking,
  isRunActive,
  parseIssueNumberFromLockScope,
  WORKER_RUN_STALE_MS,
} from "../src/lib/runs";
import {
  reconcileWorkerRunsOnFinishCycle,
  updateClaireRunStep,
} from "../worker/lib/store";

const makeRun = (overrides: Partial<AgentRun> = {}): AgentRun => ({
  id: "run_1",
  projectId: "prj_1",
  agentName: "Claire",
  role: "worker",
  issueId: "iss_18",
  issueNumber: 18,
  status: "running",
  currentStep: "Background worker running",
  conversationsLink: null,
  startedAt: 1_000_000,
  updatedAt: 1_000_000,
  finishedAt: null,
  ...overrides,
});

const makeIssue = (
  overrides: Partial<
    Pick<Issue, "id" | "number" | "status" | "assigneeType" | "nextWakeAt">
  > = {},
): Pick<Issue, "id" | "number" | "status" | "assigneeType" | "nextWakeAt"> => ({
  id: "iss_18",
  number: 18,
  status: "open",
  assigneeType: "bot",
  nextWakeAt: null,
  ...overrides,
});

const makeLock = (overrides: Partial<ProjectLock> = {}): ProjectLock => ({
  projectId: "prj_1",
  scope: "issue:18",
  owner: "claire",
  note: "Implementing checkout fix",
  acquiredAt: 1_900_000,
  updatedAt: 1_950_000,
  expiresAt: 2_600_000,
  ...overrides,
});

describe("per-issue run liveness", () => {
  it("treats running rows as active only within their staleness TTL", () => {
    const base = 10_000_000;
    const claireRun = makeRun({
      role: "claire",
      issueId: null,
      issueNumber: null,
      startedAt: base,
      updatedAt: base,
    });
    const workerRun = makeRun({
      role: "worker",
      startedAt: base,
      updatedAt: base,
    });

    expect(isRunActive(claireRun, base + CLAIRE_RUN_STALE_MS - 1000)).toBe(true);
    expect(isRunActive(claireRun, base + CLAIRE_RUN_STALE_MS + 1000)).toBe(false);
    expect(isRunActive(workerRun, base + WORKER_RUN_STALE_MS - 1000)).toBe(true);
    expect(isRunActive(workerRun, base + WORKER_RUN_STALE_MS + 1000)).toBe(false);
    expect(isRunActive({ ...workerRun, status: "done" }, base + 1000)).toBe(false);
  });

  it("matches an active worker run only for open Claire issues without a future timer", () => {
    const now = 2_000_000;
    const runs = [
      makeRun({ id: "run_old", issueId: "iss_18", updatedAt: now - 30_000 }),
      makeRun({
        id: "run_new",
        issueId: "iss_18",
        currentStep: "Working on issue",
        updatedAt: now - 5_000,
      }),
    ];

    expect(getActiveIssueRun(runs, makeIssue(), now)?.id).toBe("run_new");
    // Future scheduled wait should never pulse as actively running
    expect(
      getActiveIssueRun(runs, makeIssue({ nextWakeAt: now + 3_600_000 }), now),
    ).toBeNull();
    // Human-assigned or closed issues never pulse
    expect(
      getActiveIssueRun(runs, makeIssue({ assigneeType: "human" }), now),
    ).toBeNull();
    expect(
      getActiveIssueRun(runs, makeIssue({ status: "closed" }), now),
    ).toBeNull();
    // Stale worker run stops pulsing
    expect(
      getActiveIssueRun(runs, makeIssue(), now + WORKER_RUN_STALE_MS + 1000),
    ).toBeNull();
  });

  it("formats agent labels cleanly with issue number when present", () => {
    expect(formatRunAgentLabel(makeRun({ issueNumber: 18 }))).toBe("Claire #18");
    expect(formatRunAgentLabel(makeRun({ issueNumber: null }))).toBe("Claire");
  });

  it("matches active issue locks accurately and combines locks with worker runs", () => {
    const now = 2_000_000;
    const issue10 = makeIssue({ id: "iss_10", number: 10 });
    const issue1 = makeIssue({ id: "iss_1", number: 1 });

    expect(doesLockMatchIssue(makeLock({ scope: "issue:10" }), issue10, now)).toBe(true);
    expect(doesLockMatchIssue(makeLock({ scope: "issue:10:deploy" }), issue10, now)).toBe(true);
    expect(doesLockMatchIssue(makeLock({ scope: "issue:10/frontend" }), issue10, now)).toBe(true);
    expect(doesLockMatchIssue(makeLock({ scope: "issue:iss_10" }), issue10, now)).toBe(true);
    // issue:10 must never match issue #1
    expect(doesLockMatchIssue(makeLock({ scope: "issue:10" }), issue1, now)).toBe(false);
    // Expired locks never match
    expect(
      doesLockMatchIssue(makeLock({ scope: "issue:10", expiresAt: now - 1 }), issue10, now),
    ).toBe(false);
    // Closed issues never surface active lock work
    expect(
      getActiveIssueLock(
        [makeLock({ scope: "issue:10" })],
        makeIssue({ id: "iss_10", number: 10, status: "closed" }),
        now,
      ),
    ).toBeNull();

    // Active lock takes priority and surfaces its explicit note even without a running worker row
    const lockWork = getActiveIssueWork(
      [],
      [makeLock({ scope: "issue:10", note: "Rules and landing page polish" })],
      issue10,
      now,
    );
    expect(lockWork).toMatchObject({
      source: "lock",
      agentName: "claire",
      note: "Rules and landing page polish",
    });

    // When a lock has no note, falls back to the active run step
    const lockWithRunStep = getActiveIssueWork(
      [makeRun({ issueId: "iss_10", issueNumber: 10, currentStep: "Responding to reply", updatedAt: now - 5_000 })],
      [makeLock({ scope: "issue:10", note: null })],
      issue10,
      now,
    );
    expect(lockWithRunStep).toMatchObject({
      source: "lock",
      note: "Responding to reply",
    });

    // Falls back to worker run when no lock exists, suppressing generic placeholder note
    expect(
      getActiveIssueWork(
        [makeRun({ issueId: "iss_10", issueNumber: 10, currentStep: "Working on issue", updatedAt: now - 5_000 })],
        [],
        issue10,
        now,
      ),
    ).toMatchObject({
      source: "run",
      agentName: "Claire",
      note: null,
    });
    expect(formatActiveIssueWorkNote("Working on issue")).toBeNull();
    expect(formatActiveIssueWorkNote("Responding to reply")).toBe("Responding to reply");
  });

  it("reconciles worker runs on finish_cycle and flags untracked leaf issues without flagging parent Goals", async () => {
    const openIssues = [
      // Parent Goal with an open child (#18) -> NOT flagged as untracked leaf
      {
        id: "iss_12",
        number: 12,
        title: "Goal: Grow Berlin users",
        assignee_type: "bot",
        next_wake_at: null,
        parent_issue_id: null,
      },
      // Active background worker (#18) -> stays running
      {
        id: "iss_18",
        number: 18,
        title: "Weekly feature updates",
        assignee_type: "bot",
        next_wake_at: null,
        parent_issue_id: "iss_12",
      },
      // Dropped leaf issue (#21) -> worker finished & flagged as untracked
      {
        id: "iss_21",
        number: 21,
        title: "Track live production exceptions",
        assignee_type: "bot",
        next_wake_at: null,
        parent_issue_id: null,
      },
      // Scheduled wait (#16) -> NOT flagged
      {
        id: "iss_16",
        number: 16,
        title: "Check retention",
        assignee_type: "bot",
        next_wake_at: Date.now() + 86_400_000,
        parent_issue_id: null,
      },
      // Human issue (#22) -> NOT flagged
      {
        id: "iss_22",
        number: 22,
        title: "Approve doc update",
        assignee_type: "human",
        next_wake_at: null,
        parent_issue_id: null,
      },
    ];

    const now = Date.now();
    const runningWorkers = [
      { id: "run_18", issue_id: "iss_18", status: "running", started_at: now - 10_000, updated_at: now - 5_000 },
      { id: "run_21", issue_id: "iss_21", status: "running", started_at: now - 10_000, updated_at: now - 5_000 },
    ];
    const finishedRunIds: string[] = [];
    const touchedRunIds: string[] = [];

    const db = {
      prepare(sql: string) {
        return {
          bind(...args: unknown[]) {
            return {
              async all() {
                if (sql.includes("FROM issues")) {
                  return { results: openIssues };
                }
                if (sql.includes("FROM agent_runs") && sql.includes("role = 'worker'")) {
                  return { results: runningWorkers };
                }
                return { results: [] };
              },
              async first() {
                if (sql.includes("FROM agent_runs") && sql.includes("role = 'worker'")) {
                  const issueId = String(args[1]);
                  return runningWorkers.find((w) => w.issue_id === issueId) ?? null;
                }
                return null;
              },
              async run() {
                if (sql.includes("SET status = 'done'")) {
                  finishedRunIds.push(String(args[2]));
                } else if (sql.includes("current_step = ?")) {
                  touchedRunIds.push(String(args[args.length - 1]));
                }
                return { success: true };
              },
            };
          },
        };
      },
    } as unknown as D1Database;

    const result = await reconcileWorkerRunsOnFinishCycle(db, {
      projectId: "prj_1",
      activeIssueNumbers: [18],
    });

    expect(result.activeIssueNumbers).toEqual([18]);
    expect(finishedRunIds).toEqual(["run_21"]);
    expect(touchedRunIds).toEqual(["run_18"]);
    expect(result.untrackedClaireIssues).toEqual([
      {
        id: "iss_21",
        number: 21,
        title: "Track live production exceptions",
      },
    ]);
  });

  it("documents coordinator subagent delegation and cooperative locks in the declare skill", () => {
    expect(SKILL_MD).toContain("subagents must NEVER call `dcl finish`");
    expect(SKILL_MD).toContain("dcl lock acquire");
    expect(SKILL_MD).toContain("dcl finish");
  });

  it("builds deduplicated live activity items and formats ages/issue links cleanly", () => {
    expect(parseIssueNumberFromLockScope("issue:42")).toBe(42);
    expect(parseIssueNumberFromLockScope("issue:#7/sub")).toBe(7);
    expect(parseIssueNumberFromLockScope("deploy")).toBeNull();

    expect(
      extractEventIssueNumber({
        targetType: "issue",
        metadata: { issueNumber: 12 },
        summary: "Closed #12",
      }),
    ).toBe(12);
    expect(
      extractEventIssueNumber({
        targetType: "issue",
        metadata: { number: 9 },
        summary: "Opened #9",
      }),
    ).toBe(9);
    expect(
      extractEventIssueNumber({
        targetType: "issue",
        metadata: null,
        summary: "Commented on #27",
      }),
    ).toBe(27);
    expect(
      extractEventIssueNumber({
        targetType: "doc",
        metadata: { version: 3 },
        summary: "Updated doc v3",
      }),
    ).toBeNull();

    expect(formatElapsedCompact(20_000)).toBe("20s");
    expect(formatElapsedCompact(135_000)).toBe("2m 15s");
    expect(formatElapsedCompact(3_840_000)).toBe("1h 4m");

    const now = 5_000_000;
    expect(formatRelativeAge(now - 2_000, now)).toBe("just now");
    expect(formatRelativeAge(now - 20_000, now)).toBe("20s ago");
    expect(formatRelativeAge(now - 180_000, now)).toBe("3m ago");
    expect(formatRelativeAge(now - 7_200_000, now)).toBe("2h ago");
    expect(formatRelativeAge(now - 172_800_000, now)).toBe("2d ago");

    const items = buildLiveActivityItems(
      [
        makeRun({
          id: "run_claire",
          role: "claire",
          issueId: null,
          issueNumber: null,
          currentStep: "Reading project state",
          startedAt: now - 40_000,
          updatedAt: now - 5_000,
        }),
        makeRun({
          id: "run_w18",
          role: "worker",
          issueId: "iss_18",
          issueNumber: 18,
          currentStep: "Working on issue",
          startedAt: now - 30_000,
          updatedAt: now - 5_000,
        }),
      ],
      [
        makeLock({
          scope: "issue:18",
          owner: "claire",
          note: "Fixing webhook retry",
          acquiredAt: now - 25_000,
          updatedAt: now - 5_000,
          expiresAt: now + 600_000,
        }),
      ],
      now,
    );
    // Worker run #18 is deduplicated into lock #18; coordinator run stays separate
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      label: "Claire",
      detail: "Reading project state",
      issueNumber: null,
    });
    expect(items[1]).toMatchObject({
      label: "claire #18",
      detail: "Fixing webhook retry",
      issueNumber: 18,
    });
  });

  it("gates live working activity on having a connected watcher", () => {
    const now = 5_000_000;
    const activeRun = makeRun({
      role: "claire",
      issueId: null,
      issueNumber: null,
      startedAt: now - 30_000,
      updatedAt: now - 5_000,
    });
    const unexpiredLock = makeLock({
      scope: "repo:safeapp-telemetry-ci",
      acquiredAt: now - 600_000,
      updatedAt: now - 600_000,
      expiresAt: now + 1_200_000,
    });

    // When no watcher is connected, lingering locks or runs must never report live activity
    expect(hasLiveAgentActivity([activeRun], [unexpiredLock], false, now)).toBe(false);
    expect(hasLiveAgentActivity([], [unexpiredLock], false, now)).toBe(false);
    expect(hasLiveAgentActivity([activeRun], [], false, now)).toBe(false);

    // When a watcher IS connected, active runs or unexpired locks report live activity
    expect(hasLiveAgentActivity([activeRun], [], true, now)).toBe(true);
    expect(hasLiveAgentActivity([], [unexpiredLock], true, now)).toBe(true);
    expect(hasLiveAgentActivity([], [], true, now)).toBe(false);
  });

  it("retires stale running Claire runs instead of reviving them with ancient startedAt", async () => {
    const now = 10_000_000;
    const staleRow = {
      id: "run_stale",
      project_id: "prj_1",
      agent_name: "claire",
      role: "claire",
      issue_id: null,
      issue_number: null,
      status: "running",
      current_step: "Old step",
      conversations_link: null,
      started_at: now - 48 * 3600 * 1000,
      updated_at: now - CLAIRE_RUN_STALE_MS - 60_000,
      finished_at: null,
    };

    let retiredStale = false;
    let insertedRun = false;

    const db = {
      prepare(sql: string) {
        return {
          bind(..._args: unknown[]) {
            return {
              async first() {
                if (sql.includes("SELECT * FROM agent_runs")) {
                  return staleRow;
                }
                return null;
              },
              async run() {
                if (sql.includes("SET status = 'done'")) {
                  retiredStale = true;
                }
                if (sql.includes("INSERT INTO agent_runs")) {
                  insertedRun = true;
                }
                return { success: true };
              },
            };
          },
        };
      },
    } as unknown as D1Database;

    const nextRun = await updateClaireRunStep(
      db,
      "prj_1",
      "Reading document & project state",
      null,
      "claire",
      now,
    );
    expect(retiredStale).toBe(true);
    expect(insertedRun).toBe(true);
    expect(nextRun.id).not.toBe("run_stale");
    expect(nextRun.startedAt).toBeGreaterThanOrEqual(now - 5_000);
  });

  it("merges live streaming ProjectAgent activity with locks/runs per issue and builds stable Status Page lines", () => {
    const now = 5_000_000;
    const makeAgent = (overrides: Partial<ProjectAgent> = {}): ProjectAgent => ({
      projectId: "prj_1",
      name: "claire",
      role: "coordinator",
      parentName: null,
      brief: null,
      harness: "claude",
      model: "claude-sonnet-4-6",
      state: "working",
      wakeMode: "mentions",
      lastReadSeq: 0,
      lastPostSeq: 0,
      lastWakeId: 0,
      channels: ["main"],
      workspaceMode: "inherit",
      workspaceBranch: null,
      workspacePath: null,
      activityText: "Editing webhook.ts",
      activityUpdatedAt: now - 2_000,
      issueNumber: 12,
      lastErrorKind: null,
      lastErrorDetail: null,
      quota: null,
      desiredAction: "none",
      desiredModel: null,
      controlId: 0,
      ackedControlId: 0,
      createdAt: now - 60_000,
      updatedAt: now - 2_000,
      ...overrides,
    });

    const issue12 = {
      ...makeIssue({ id: "iss_12", number: 12 }),
      title: "Fix Stripe webhook retry",
    };
    const issue15 = {
      ...makeIssue({ id: "iss_15", number: 15 }),
      title: "Audit signup funnel",
    };
    const issueClosed = {
      ...makeIssue({ id: "iss_19", number: 19, status: "closed" }),
      title: "Already closed",
    };

    // Stale working agent is ignored
    const staleAgent = makeAgent({
      name: "stale-worker",
      issueNumber: 15,
      activityUpdatedAt: now - WORKER_RUN_STALE_MS - 1_000,
      updatedAt: now - WORKER_RUN_STALE_MS - 1_000,
    });
    expect(isAgentActivelyWorking(staleAgent, now)).toBe(false);
    expect(hasLiveAgentActivity([], [], true, now, [staleAgent])).toBe(false);
    expect(hasLiveAgentActivity([], [], false, now, [makeAgent()])).toBe(false);
    expect(hasLiveAgentActivity([], [], true, now, [makeAgent()])).toBe(true);

    // Explicit lock note + live harness step combine into one crisp doing line
    const combined = getActiveIssueWork(
      [],
      [
        makeLock({
          scope: "issue:12",
          owner: "claire",
          note: "Fixing Stripe retry",
          acquiredAt: now - 40_000,
          updatedAt: now - 20_000,
          expiresAt: now + 600_000,
        }),
      ],
      issue12,
      now,
      [makeAgent({ issueNumber: 12, activityText: "Editing webhook.ts" })],
    );
    expect(combined).toMatchObject({
      source: "lock",
      agentName: "claire",
      doingLine: "Fixing Stripe retry · Editing webhook.ts",
    });

    // Generic fallback steps ("Running command", etc.) never pollute explicit issue notes
    const genericIgnored = getActiveIssueWork(
      [],
      [
        makeLock({
          scope: "issue:12",
          owner: "claire",
          note: "Fixing Stripe retry",
          acquiredAt: now - 40_000,
          updatedAt: now - 20_000,
          expiresAt: now + 600_000,
        }),
      ],
      issue12,
      now,
      [makeAgent({ issueNumber: 12, activityText: "Running command" })],
    );
    expect(genericIgnored).toMatchObject({
      source: "lock",
      agentName: "claire",
      doingLine: "Fixing Stripe retry",
    });

    // Live harness step replaces generic server wake default ("Responding to reply") cleanly
    const liveReplacesAutoWake = getActiveIssueWork(
      [
        makeRun({
          issueId: "iss_15",
          issueNumber: 15,
          currentStep: "Responding to reply",
          startedAt: now - 15_000,
          updatedAt: now - 15_000,
        }),
      ],
      [],
      issue15,
      now,
      [
        makeAgent({
          name: "explore-1",
          role: "worker",
          issueNumber: 15,
          activityText: "Querying PostHog funnel",
        }),
      ],
    );
    expect(liveReplacesAutoWake).toMatchObject({
      source: "agent",
      agentName: "explore-1",
      doingLine: "Querying PostHog funnel",
    });

    // Closed issues never surface live doing lines
    expect(
      getActiveIssueWork(
        [],
        [],
        issueClosed,
        now,
        [makeAgent({ issueNumber: 19, activityText: "Finishing" })],
      ),
    ).toBeNull();

    // Status Page lines: issue-backed lines first (ordered stably by startedAt ASC), deduplicated
    const statusLines = buildLiveStatusLines({
      issues: [issue15, issue12, issueClosed],
      runs: [
        makeRun({
          id: "run_claire",
          role: "claire",
          issueId: null,
          issueNumber: null,
          currentStep: "Starting: review",
          startedAt: now - 50_000,
          updatedAt: now - 10_000,
        }),
      ],
      locks: [
        makeLock({
          scope: "issue:12",
          owner: "claire",
          note: "Fixing Stripe retry",
          acquiredAt: now - 40_000,
          updatedAt: now - 20_000,
          expiresAt: now + 600_000,
        }),
      ],
      agents: [
        makeAgent({
          name: "claire",
          issueNumber: 12,
          activityText: "Editing webhook.ts",
          activityUpdatedAt: now - 2_000,
        }),
        makeAgent({
          name: "explore-1",
          role: "worker",
          issueNumber: 15,
          activityText: "Querying PostHog funnel",
          activityUpdatedAt: now - 10_000,
        }),
        makeAgent({
          name: "metrics-bot",
          role: "worker",
          issueNumber: null,
          activityText: "Refreshing conversion widget",
          activityUpdatedAt: now - 5_000,
        }),
      ],
      now,
    });

    // #12 (started -40s), #15 (started -10s), then general worker metrics-bot (claire generic run deduplicated)
    expect(statusLines.map((l) => l.id)).toEqual([
      "issue:12",
      "issue:15",
      "agent:metrics-bot",
    ]);
    expect(statusLines[0]).toMatchObject({
      issueNumber: 12,
      issueTitle: "Fix Stripe webhook retry",
      doingLine: "Fixing Stripe retry · Editing webhook.ts",
    });
    expect(statusLines[1]).toMatchObject({
      issueNumber: 15,
      issueTitle: "Audit signup funnel",
      agentName: "explore-1",
      doingLine: "Querying PostHog funnel",
    });
    expect(statusLines[2]).toMatchObject({
      issueNumber: null,
      agentName: "metrics-bot",
      doingLine: "Refreshing conversion widget",
    });
  });
});
