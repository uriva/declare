import { describe, expect, it } from "vitest";
import { isAllowedForHumanToken } from "../worker/lib/controlPlane";
import {
  snoozeIssueForUser,
  unsnoozeIssueForUser,
} from "../worker/lib/store";
import {
  filterAndSortIssues,
  isInUserQueue,
  isSnoozedForViewer,
  reconcileAssignedIssuesWithPendingSnoozes,
  reconcileDetailWithPendingSnoozes,
  reconcileProjectsWithPendingSnoozes,
} from "../src/lib/issues";
import {
  buildSnoozePresets,
  parseDateTimeLocalValue,
  toDateTimeLocalValue,
} from "../src/lib/snooze";
import { computeIssueUnread } from "../src/lib/unread";
import type {
  AssignedIssueSummary,
  Issue,
  Project,
  ProjectDetail,
  ProjectSummary,
} from "../src/types";

const makeIssue = (overrides: Partial<Issue> = {}): Issue => ({
  id: "iss_1",
  projectId: "prj_1",
  number: 1,
  title: "Review pricing page",
  body: "Check copy",
  kind: "goal_blocker",
  status: "open",
  assigneeType: "human",
  assigneeLabel: "owner@example.com",
  workerBotId: null,
  workerConversationsLink: null,
  parentIssueId: null,
  docExcerpt: null,
  proposedDocEdit: null,
  closureReceipt: null,
  lastCheckedAt: null,
  nextWakeAt: null,
  createdAt: 1_000,
  updatedAt: 2_000,
  closedAt: null,
  comments: [],
  ...overrides,
});

describe("issue snooze presets", () => {
  it("builds strictly increasing presets during the day", () => {
    // Thursday Dec 24, 2026 at 09:15 local time
    const now = new Date(2026, 11, 24, 9, 15, 0, 0).getTime();
    const presets = buildSnoozePresets(now);

    expect(presets.map((p) => p.id)).toEqual([
      "later_today",
      "tomorrow",
      "in_3_days",
      "next_week",
    ]);

    for (let i = 0; i < presets.length; i += 1) {
      expect(presets[i].at).toBeGreaterThan(now);
      if (i > 0) {
        expect(presets[i].at).toBeGreaterThan(presets[i - 1].at);
      }
    }

    const laterToday = new Date(presets[0].at);
    expect(laterToday.getDate()).toBe(24);
    expect(laterToday.getHours()).toBe(12);
    expect(laterToday.getMinutes()).toBe(30);

    const tomorrow = new Date(presets[1].at);
    expect(tomorrow.getDate()).toBe(25);
    expect(tomorrow.getHours()).toBe(9);

    const in3Days = new Date(presets[2].at);
    expect(in3Days.getDate()).toBe(27);
    expect(in3Days.getHours()).toBe(9);

    // Next Monday is Dec 28 (+4 days)
    const nextWeek = new Date(presets[3].at);
    expect(nextWeek.getDate()).toBe(28);
    expect(nextWeek.getHours()).toBe(9);
  });

  it("omits Later today late at night and keeps all presets strictly increasing on weekends", () => {
    // Friday Dec 25, 2026 at 21:30 local time
    const fridayNight = new Date(2026, 11, 25, 21, 30, 0, 0).getTime();
    const presets = buildSnoozePresets(fridayNight);

    expect(presets.map((p) => p.id)).toEqual([
      "tomorrow",
      "in_3_days",
      "next_week",
    ]);
    expect(presets[1].at).toBeGreaterThan(presets[0].at);
    expect(presets[2].at).toBeGreaterThan(presets[1].at);

    // Every day of the week produces strictly increasing presets
    for (let offset = 0; offset < 7; offset += 1) {
      const t = new Date(2026, 11, 21 + offset, 10, 0, 0, 0).getTime();
      const list = buildSnoozePresets(t);
      expect(list.length).toBe(4);
      for (let i = 1; i < list.length; i += 1) {
        expect(list[i].at).toBeGreaterThan(list[i - 1].at);
      }
    }
  });

  it("round-trips datetime-local values", () => {
    const target = new Date(2026, 11, 26, 14, 45, 0, 0).getTime();
    const formatted = toDateTimeLocalValue(target);
    expect(formatted).toBe("2026-12-26T14:45");
    expect(parseDateTimeLocalValue(formatted)).toBe(target);
    expect(parseDateTimeLocalValue("")).toBeNull();
  });
});

describe("issue snooze queue & unread semantics", () => {
  it("hides actively snoozed issues from the user queue and unread state, while keeping them in All open", () => {
    const now = Date.now();
    const snoozed = makeIssue({ snoozedUntil: now + 3_600_000 });
    const active = makeIssue({ id: "iss_2", number: 2, snoozedUntil: null });

    expect(isSnoozedForViewer(snoozed, now)).toBe(true);
    expect(isInUserQueue(snoozed, "owner@example.com", now)).toBe(false);
    expect(
      computeIssueUnread(snoozed, "owner@example.com", null, { now }),
    ).toBe(false);

    expect(
      filterAndSortIssues([snoozed, active], "mine", "owner@example.com").map(
        (i) => i.id,
      ),
    ).toEqual(["iss_2"]);

    expect(
      filterAndSortIssues([snoozed, active], "open", "owner@example.com").map(
        (i) => i.id,
      ),
    ).toEqual(["iss_2", "iss_1"]);
  });

  it("marks an issue unread again once its snooze time has elapsed", () => {
    const now = 60_000;
    const issue = makeIssue({ snoozedUntil: null });

    // Read at 10_000 when snoozed until 50_000; now at 60_000 it is unread again
    expect(
      computeIssueUnread(issue, "owner@example.com", 10_000, {
        now,
        expiredSnoozeAt: 50_000,
      }),
    ).toBe(true);

    // Once read again after 50_000, it is read
    expect(
      computeIssueUnread(issue, "owner@example.com", 55_000, {
        now,
        expiredSnoozeAt: 50_000,
      }),
    ).toBe(false);
  });
});

describe("issue snooze backend store & permissions", () => {
  it("allows human-scoped tokens to snooze and unsnooze issues", () => {
    expect(
      isAllowedForHumanToken("POST", "/api/projects/prj_1/issues/1/snooze"),
    ).toBe(true);
    expect(
      isAllowedForHumanToken("POST", "/api/projects/prj_1/issues/1/unsnooze"),
    ).toBe(true);
  });

  it("upserts snooze, marks read, clears pending emails, and removes on unsnooze", async () => {
    const snoozes = new Map<string, number>();
    const reads = new Map<string, number>();
    const pendingEmails = new Set<string>(["owner@example.com::iss_1"]);

    const db = {
      prepare(sql: string) {
        const makeStmt = (args: unknown[]) => ({
          sql,
          args,
          async first() {
            if (sql.includes("FROM issues")) {
              return { id: "iss_1", status: "open", updated_at: 2_000 };
            }
            return null;
          },
          async run() {
            if (sql.includes("INSERT INTO issue_snoozes")) {
              snoozes.set(`${args[0]}::${args[1]}`, Number(args[3]));
            } else if (sql.includes("DELETE FROM issue_snoozes")) {
              snoozes.delete(`${args[0]}::${args[1]}`);
            } else if (sql.includes("INSERT INTO issue_reads")) {
              reads.set(`${args[0]}::${args[1]}`, Number(args[3]));
            } else if (sql.includes("DELETE FROM pending_issue_emails")) {
              pendingEmails.delete(`${args[0]}::${args[1]}`);
            }
            return { success: true, meta: { changes: 1 } };
          },
        });
        return {
          bind(...args: unknown[]) {
            return makeStmt(args);
          },
        };
      },
      async batch(stmts: Array<{ run: () => Promise<unknown> }>) {
        return Promise.all(stmts.map((s) => s.run()));
      },
    } as unknown as D1Database;

    const res = await snoozeIssueForUser(db, {
      projectId: "prj_1",
      issueId: "iss_1",
      userEmail: "Owner@Example.com",
      snoozedUntil: 100_000,
      now: 10_000,
    });

    expect(res).toEqual({ snoozedUntil: 100_000, lastReadAt: 10_000 });
    expect(snoozes.get("owner@example.com::iss_1")).toBe(100_000);
    expect(reads.get("owner@example.com::iss_1")).toBe(10_000);
    expect(pendingEmails.size).toBe(0);

    await expect(
      snoozeIssueForUser(db, {
        projectId: "prj_1",
        issueId: "iss_1",
        userEmail: "owner@example.com",
        snoozedUntil: 5_000,
        now: 10_000,
      }),
    ).rejects.toThrow(/future/i);

    await unsnoozeIssueForUser(db, {
      projectId: "prj_1",
      issueId: "iss_1",
      userEmail: "owner@example.com",
    });
    expect(snoozes.has("owner@example.com::iss_1")).toBe(false);
  });
});

describe("pending snooze reconciliation against stale polls", () => {
  const project: Project = {
    id: "prj_1",
    slug: "demo",
    name: "Demo",
    ownerEmail: "owner@example.com",
    status: "active",
    repoSlug: null,
    githubWebhookSecret: "",
    claireBotId: null,
    claireChatLink: null,
    claireConversationsLink: null,
    claireViewChatGroupId: null,
    maxOpenIssues: 10,
    maxHumanIssues: 5,
    createdAt: 1_000,
    updatedAt: 2_000,
  };

  it("keeps an in-flight snoozed issue hidden when a stale poll returns before POST /snooze finishes", () => {
    const now = Date.now();
    const snoozedUntil = now + 3_600_000;
    const staleOpenIssue = makeIssue({
      id: "iss_1",
      number: 1,
      snoozedUntil: null,
      isUnread: true,
      lastReadAt: null,
    });
    const otherIssue = makeIssue({
      id: "iss_2",
      number: 2,
      snoozedUntil: null,
      isUnread: true,
    });
    const closedIssue = makeIssue({
      id: "iss_3",
      number: 3,
      status: "closed",
      snoozedUntil: null,
    });

    const detail: ProjectDetail = {
      project,
      viewerRole: "admin",
      members: [],
      versions: [],
      issues: [staleOpenIssue, otherIssue, closedIssue],
      secrets: [],
      runs: [],
      events: [],
      movieHighlights: [],
    };
    const pending = [
      { projectId: project.id, issueId: "iss_1", snoozedUntil, updatedAt: now },
      { projectId: project.id, issueId: "iss_3", snoozedUntil, updatedAt: now },
    ];

    const reconciledDetail = reconcileDetailWithPendingSnoozes(
      detail,
      pending,
      now,
    );
    expect(reconciledDetail.issues[0].snoozedUntil).toBe(snoozedUntil);
    expect(reconciledDetail.issues[0].isUnread).toBe(false);
    expect(reconciledDetail.issues[0].lastReadAt).toBe(now);
    // Closed issues are never re-snoozed
    expect(reconciledDetail.issues[2].snoozedUntil).toBeNull();
    // Hidden immediately from "Assigned to you" queue
    expect(
      filterAndSortIssues(
        reconciledDetail.issues,
        "mine",
        "owner@example.com",
      ).map((i) => i.id),
    ).toEqual(["iss_2"]);

    const rawAssigned: AssignedIssueSummary[] = [
      {
        id: "iss_1",
        projectId: project.id,
        projectSlug: project.slug,
        projectName: project.name,
        number: 1,
        title: staleOpenIssue.title,
        kind: "goal_blocker",
        createdAt: 1_000,
        updatedAt: 2_000,
        isUnread: true,
      },
      {
        id: "iss_2",
        projectId: project.id,
        projectSlug: project.slug,
        projectName: project.name,
        number: 2,
        title: otherIssue.title,
        kind: "goal_blocker",
        createdAt: 1_000,
        updatedAt: 2_000,
        isUnread: true,
      },
    ];
    expect(
      reconcileAssignedIssuesWithPendingSnoozes(rawAssigned, pending, now).map(
        (i) => i.id,
      ),
    ).toEqual(["iss_2"]);

    const projects: ProjectSummary[] = [
      {
        ...project,
        latestVersion: 1,
        openIssuesCount: 2,
        humanIssuesCount: 2,
        unreadIssuesCount: 2,
        viewerRole: "admin",
      },
    ];
    expect(
      reconcileProjectsWithPendingSnoozes(
        projects,
        rawAssigned,
        pending,
        now,
      )[0].unreadIssuesCount,
    ).toBe(1);
  });

  it("clears stale snoozedUntil on pending unsnooze and ignores expired pending snoozes", () => {
    const now = 50_000;
    const staleSnoozed = makeIssue({
      id: "iss_1",
      number: 1,
      snoozedUntil: now + 3_600_000,
    });
    const active = makeIssue({
      id: "iss_2",
      number: 2,
      snoozedUntil: null,
    });
    const detail: ProjectDetail = {
      project,
      viewerRole: "admin",
      members: [],
      versions: [],
      issues: [staleSnoozed, active],
      secrets: [],
      runs: [],
      events: [],
      movieHighlights: [],
    };

    const reconciled = reconcileDetailWithPendingSnoozes(
      detail,
      [
        {
          projectId: project.id,
          issueId: "iss_1",
          snoozedUntil: null,
          updatedAt: now,
        },
        {
          projectId: project.id,
          issueId: "iss_2",
          snoozedUntil: now - 1_000,
          updatedAt: now - 2_000,
        },
      ],
      now,
    );
    expect(reconciled.issues[0].snoozedUntil).toBeNull();
    expect(reconciled.issues[1].snoozedUntil).toBeNull();
  });
});
