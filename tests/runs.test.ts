import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
const SKILL_MD = readFileSync(
  resolve(process.cwd(), "skills/declare/SKILL.md"),
  "utf8",
);
import type { AgentRun, Issue, ProjectLock } from "../src/types";
import {
  CLAIRE_RUN_STALE_MS,
  doesLockMatchIssue,
  formatActiveIssueWorkNote,
  formatRunAgentLabel,
  getActiveIssueLock,
  getActiveIssueRun,
  getActiveIssueWork,
  isRunActive,
  WORKER_RUN_STALE_MS,
} from "../src/lib/runs";
import { reconcileWorkerRunsOnFinishCycle } from "../worker/lib/store";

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

    const runningWorkers = [
      { id: "run_18", issue_id: "iss_18", status: "running" },
      { id: "run_21", issue_id: "iss_21", status: "running" },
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
                if (sql.includes("SELECT id FROM agent_runs")) {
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
});
