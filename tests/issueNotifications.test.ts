import { describe, expect, it } from "vitest";
import { isAllowedForHumanToken } from "../worker/lib/controlPlane";
import {
  acknowledgeIssueNotification,
  addIssueComment,
  notifyIssueUser,
  resolveNotificationTargetEmail,
} from "../worker/lib/store";
import { mergeAssignedIssues } from "../src/lib/commandPalette";
import {
  applyOptimisticReplyToDetail,
  applyServerReplyToDetail,
} from "../src/lib/comments";
import {
  isAcknowledgeableByViewer,
  reconcileAssignedIssuesWithPendingAcknowledges,
  reconcileDetailWithPendingAcknowledges,
  reconcileProjectsWithPendingAcknowledges,
  shouldShowIssueReplyComposer,
} from "../src/lib/issues";
import type {
  AssignedIssueSummary,
  Issue,
  Project,
  ProjectDetail,
  ProjectSummary,
} from "../src/types";

const makeProject = (overrides: Partial<Project> = {}): Project => ({
  id: "prj_1",
  slug: "prompt2bot",
  name: "prompt2bot",
  ownerEmail: "owner@example.com",
  status: "active",
  repoSlug: null,
  githubWebhookSecret: "sec",
  claireBotId: null,
  claireChatLink: null,
  claireConversationsLink: null,
  claireViewChatGroupId: null,
  maxOpenIssues: 20,
  maxHumanIssues: 10,
  createdAt: 1000,
  updatedAt: 1000,
  ...overrides,
});

const makeIssue = (overrides: Partial<Issue> = {}): Issue => ({
  id: "iss_13",
  projectId: "prj_1",
  number: 13,
  title: "Launch a profitable Meta video ad campaign",
  body: "Body",
  kind: "goal_blocker",
  status: "open",
  assigneeType: "bot",
  assigneeLabel: "claire",
  workerBotId: null,
  workerConversationsLink: null,
  parentIssueId: null,
  docExcerpt: null,
  proposedDocEdit: null,
  closureReceipt: null,
  lastCheckedAt: null,
  nextWakeAt: null,
  createdAt: 1000,
  updatedAt: 2000,
  closedAt: null,
  comments: [],
  ...overrides,
});

describe("issue notifications and acknowledge flow", () => {
  it("allows human-scoped tokens to acknowledge notified issues", () => {
    expect(
      isAllowedForHumanToken(
        "POST",
        "/api/projects/prj_1/issues/13/acknowledge",
      ),
    ).toBe(true);
  });

  it("upserts notifications and clears them on acknowledge without mutating assignee", async () => {
    const notifications = new Map<
      string,
      { comment_id: string | null; notified_at: number }
    >();
    const reads = new Map<string, number>();

    const db = {
      prepare(sql: string) {
        const makeStmt = (args: unknown[]) => ({
          sql,
          args,
          async first() {
            if (sql.includes("FROM issue_notifications")) {
              const key = `${args[0]}::${args[1]}`;
              return notifications.has(key) ? { "1": 1 } : null;
            }
            if (sql.includes("SELECT updated_at FROM issues")) {
              return { updated_at: 2000 };
            }
            return null;
          },
          async run() {
            if (sql.includes("INSERT INTO issue_notifications")) {
              const key = `${args[0]}::${args[1]}`;
              notifications.set(key, {
                comment_id: args[3] ? String(args[3]) : null,
                notified_at: Number(args[4]),
              });
            } else if (sql.includes("DELETE FROM issue_notifications")) {
              const key = `${args[0]}::${args[1]}`;
              notifications.delete(key);
            } else if (sql.includes("INSERT INTO issue_reads")) {
              const key = `${args[0]}::${args[1]}`;
              reads.set(key, Number(args[3]));
            }
            return { success: true, meta: { changes: 1 } };
          },
        });
        return { bind: (...args: unknown[]) => makeStmt(args) };
      },
      async batch(stmts: Array<{ run: () => Promise<unknown> }>) {
        return Promise.all(stmts.map((s) => s.run()));
      },
    } as unknown as D1Database;

    const firstAt = await notifyIssueUser(db, {
      projectId: "prj_1",
      issueId: "iss_13",
      userEmail: "Owner@Example.com",
      commentId: "cmt_1",
      notifiedAt: 3000,
    });
    expect(firstAt).toBe(3000);
    expect(notifications.get("owner@example.com::iss_13")).toEqual({
      comment_id: "cmt_1",
      notified_at: 3000,
    });

    // Coalesces multiple notifications on the same issue to the latest comment
    await notifyIssueUser(db, {
      projectId: "prj_1",
      issueId: "iss_13",
      userEmail: "owner@example.com",
      commentId: "cmt_2",
      notifiedAt: 4000,
    });
    expect(notifications.get("owner@example.com::iss_13")).toEqual({
      comment_id: "cmt_2",
      notified_at: 4000,
    });

    // Acknowledge removes notification and marks read
    const ack = await acknowledgeIssueNotification(db, {
      projectId: "prj_1",
      issueId: "iss_13",
      userEmail: "owner@example.com",
    });
    expect(ack.acknowledged).toBe(true);
    expect(notifications.has("owner@example.com::iss_13")).toBe(false);
    expect(reads.get("owner@example.com::iss_13")).toBeGreaterThanOrEqual(2000);

    // Second acknowledge is idempotent
    const ackAgain = await acknowledgeIssueNotification(db, {
      projectId: "prj_1",
      issueId: "iss_13",
      userEmail: "owner@example.com",
    });
    expect(ackAgain.acknowledged).toBe(false);
  });

  it("resolves default notification target to latest human commenter, falling back to owner", async () => {
    const project = makeProject({ ownerEmail: "owner@example.com" });
    const makeDb = (latestHumanAuthor: string | null, memberEmails: string[]) =>
      ({
        prepare(sql: string) {
          return {
            bind: (..._args: unknown[]) => ({
              async first() {
                if (sql.includes("FROM issue_comments")) {
                  return latestHumanAuthor ? { author: latestHumanAuthor } : null;
                }
                return null;
              },
              async all() {
                if (sql.includes("FROM project_members")) {
                  return {
                    results: memberEmails.map((email) => ({
                      project_id: project.id,
                      email,
                      role: "member",
                      invited_by: project.ownerEmail,
                      created_at: 1000,
                    })),
                  };
                }
                return { results: [] };
              },
            }),
          };
        },
      }) as unknown as D1Database;

    expect(
      await resolveNotificationTargetEmail(
        makeDb("collab@example.com", ["collab@example.com"]),
        project,
        "iss_13",
      ),
    ).toBe("collab@example.com");

    expect(
      await resolveNotificationTargetEmail(makeDb(null, []), project, "iss_13"),
    ).toBe("owner@example.com");

    expect(
      await resolveNotificationTargetEmail(
        makeDb("collab@example.com", ["collab@example.com", "other@example.com"]),
        project,
        "iss_13",
        "other@example.com",
      ),
    ).toBe("other@example.com");
  });

  it("merges notified bot-assigned issues into the single queue and drops them when acknowledged", () => {
    const project = makeProject();
    const notifiedBot = makeIssue({
      id: "iss_13",
      number: 13,
      assigneeType: "bot",
      isNotified: true,
      notifiedAt: 3000,
      notifiedCommentId: "cmt_9",
      isUnread: true,
    });
    const silentBot = makeIssue({
      id: "iss_14",
      number: 14,
      assigneeType: "bot",
      isNotified: false,
    });

    const merged = mergeAssignedIssues(
      [],
      { project, issues: [notifiedBot, silentBot] },
      "owner@example.com",
    );
    expect(merged.map((i) => i.id)).toEqual(["iss_13"]);
    expect(merged[0].isNotified).toBe(true);
    expect(merged[0].notifiedCommentId).toBe("cmt_9");

    const afterAck = mergeAssignedIssues(
      merged,
      {
        project,
        issues: [{ ...notifiedBot, isNotified: false, isUnread: false }, silentBot],
      },
      "owner@example.com",
    );
    expect(afterAck).toEqual([]);
  });

  it("clears isNotified optimistically and on server reply confirmation", () => {
    const project = makeProject();
    const notifiedBot = makeIssue({
      isNotified: true,
      notifiedAt: 3000,
      notifiedCommentId: "cmt_9",
      isUnread: true,
    });
    const detail: ProjectDetail = {
      project,
      viewerRole: "admin",
      members: [],
      versions: [],
      issues: [notifiedBot],
      secrets: [],
      runs: [],
      events: [],
      movieHighlights: [],
    };

    const optimistic = applyOptimisticReplyToDetail(detail, {
      projectId: project.id,
      issueId: notifiedBot.id,
      baseCommentCount: 0,
      reassignToClaire: true,
      comment: {
        id: "opt_1",
        issueId: notifiedBot.id,
        projectId: project.id,
        author: "owner@example.com",
        body: "Thanks!",
        receipt: null,
        proposedDocEdit: null,
        createdAt: 4000,
      },
      rollback: null,
    });
    expect(optimistic.issues[0].isNotified).toBe(false);
    expect(optimistic.issues[0].notifiedCommentId).toBeNull();

    const confirmed = applyServerReplyToDetail(optimistic, {
      projectId: project.id,
      issueId: notifiedBot.id,
      serverIssue: { ...notifiedBot, updatedAt: 4000 },
      commentCreatedAt: 4000,
    });
    expect(confirmed.issues[0].isNotified).toBe(false);
    expect(confirmed.issues[0].isUnread).toBe(false);
  });

  it("suppresses stale polled notifications while an acknowledge is in flight, without hiding newer notifications", () => {
    const project = makeProject();
    const staleNotified = makeIssue({
      id: "iss_13",
      isNotified: true,
      notifiedAt: 3000,
      notifiedCommentId: "cmt_9",
      isUnread: true,
    });
    const newerNotified = makeIssue({
      id: "iss_14",
      number: 14,
      isNotified: true,
      notifiedAt: 6000,
      notifiedCommentId: "cmt_10",
      isUnread: true,
    });
    const detail: ProjectDetail = {
      project,
      viewerRole: "admin",
      members: [],
      versions: [],
      issues: [staleNotified, newerNotified],
      secrets: [],
      runs: [],
      events: [],
      movieHighlights: [],
    };
    const pending = [
      { projectId: project.id, issueId: "iss_13", acknowledgedAt: 5000 },
      { projectId: project.id, issueId: "iss_14", acknowledgedAt: 5000 },
    ];

    const reconciledDetail = reconcileDetailWithPendingAcknowledges(
      detail,
      pending,
      "owner@example.com",
    );
    expect(reconciledDetail.issues[0].isNotified).toBe(false);
    expect(reconciledDetail.issues[0].isUnread).toBe(false);
    expect(reconciledDetail.issues[0].notifiedAt).toBeNull();
    // Newer notification arriving after acknowledgedAt is preserved
    expect(reconciledDetail.issues[1].isNotified).toBe(true);
    expect(reconciledDetail.issues[1].isUnread).toBe(true);

    const rawAssigned: AssignedIssueSummary[] = [
      {
        id: "iss_13",
        projectId: project.id,
        projectSlug: project.slug,
        projectName: project.name,
        number: 13,
        title: staleNotified.title,
        kind: "goal_blocker",
        createdAt: 1000,
        updatedAt: 2000,
        isUnread: true,
        isNotified: true,
        notifiedAt: 3000,
        notifiedCommentId: "cmt_9",
      },
      {
        id: "iss_14",
        projectId: project.id,
        projectSlug: project.slug,
        projectName: project.name,
        number: 14,
        title: newerNotified.title,
        kind: "goal_blocker",
        createdAt: 1000,
        updatedAt: 2000,
        isUnread: true,
        isNotified: true,
        notifiedAt: 6000,
        notifiedCommentId: "cmt_10",
      },
    ];
    const reconciledAssigned = reconcileAssignedIssuesWithPendingAcknowledges(
      rawAssigned,
      pending,
    );
    expect(reconciledAssigned.map((i) => i.id)).toEqual(["iss_14"]);

    const projects: ProjectSummary[] = [
      {
        ...project,
        latestVersion: 1,
        openIssuesCount: 2,
        humanIssuesCount: 0,
        unreadIssuesCount: 2,
        viewerRole: "admin",
      },
    ];
    const reconciledProjects = reconcileProjectsWithPendingAcknowledges(
      projects,
      rawAssigned,
      pending,
    );
    expect(reconciledProjects[0].unreadIssuesCount).toBe(1);
  });

  it("hides the reply composer by default on acknowledgeable issues until opened", () => {
    const notifiedBotIssue = makeIssue({
      id: "iss_20",
      number: 20,
      assigneeType: "bot",
      assigneeLabel: "Claire",
      isNotified: true,
    });
    const humanIssue = makeIssue({
      id: "iss_21",
      number: 21,
      assigneeType: "human",
      assigneeLabel: "owner@example.com",
      isNotified: true,
    });
    const plainBotIssue = makeIssue({
      id: "iss_22",
      number: 22,
      assigneeType: "bot",
      assigneeLabel: "Claire",
      isNotified: false,
    });

    expect(
      isAcknowledgeableByViewer(notifiedBotIssue, "owner@example.com"),
    ).toBe(true);
    expect(isAcknowledgeableByViewer(humanIssue, "owner@example.com")).toBe(
      false,
    );
    expect(isAcknowledgeableByViewer(plainBotIssue, "owner@example.com")).toBe(
      false,
    );

    expect(
      shouldShowIssueReplyComposer({
        canAcknowledge: true,
        isComposerOpen: false,
        hasDraftOrUpload: false,
      }),
    ).toBe(false);
    expect(
      shouldShowIssueReplyComposer({
        canAcknowledge: true,
        isComposerOpen: true,
        hasDraftOrUpload: false,
      }),
    ).toBe(true);
    expect(
      shouldShowIssueReplyComposer({
        canAcknowledge: true,
        isComposerOpen: false,
        hasDraftOrUpload: true,
      }),
    ).toBe(true);
    expect(
      shouldShowIssueReplyComposer({
        canAcknowledge: false,
        isComposerOpen: false,
        hasDraftOrUpload: false,
      }),
    ).toBe(true);
  });

  it("batches comment insert, reassignment, notification clear, snooze clear, and read mark atomically for human replies", async () => {
    const batchedSqls: string[][] = [];
    const notifications = new Set<string>(["owner@example.com::iss_13"]);
    const snoozes = new Set<string>(["owner@example.com::iss_13"]);
    const reads = new Map<string, number>();
    const pendingEmails = new Set<string>(["owner@example.com::iss_13"]);
    const issueRow = {
      id: "iss_13",
      project_id: "prj_1",
      number: 13,
      title: "Needs review",
      body: "Please check",
      kind: "goal_blocker",
      tag_label: null,
      tag_color: null,
      status: "open",
      assignee_type: "human",
      assignee_label: "owner@example.com",
      worker_bot_id: null,
      worker_conversations_link: null,
      parent_issue_id: null,
      doc_excerpt: null,
      proposed_doc_edit: null,
      actions_json: null,
      vault_requests_json: null,
      closure_receipt: null,
      last_checked_at: null,
      next_wake_at: null,
      created_at: 1000,
      updated_at: 2000,
      closed_at: null,
    };

    const db = {
      prepare(sql: string) {
        return {
          bind(...args: unknown[]) {
            return {
              sql,
              args,
              async first() {
                if (sql.includes("FROM issues WHERE project_id = ? AND id = ?")) {
                  return { ...issueRow };
                }
                return null;
              },
              async all() {
                return { results: [] };
              },
              async run() {
                if (sql.includes("UPDATE issues")) {
                  issueRow.assignee_type = String(args[0]);
                  issueRow.assignee_label = String(args[1]);
                  issueRow.updated_at = Number(args[5]);
                } else if (sql.includes("DELETE FROM issue_notifications")) {
                  notifications.delete(`${args[0]}::${args[1]}`);
                } else if (sql.includes("DELETE FROM issue_snoozes")) {
                  snoozes.delete(`${args[0]}::${args[1]}`);
                } else if (sql.includes("INSERT INTO issue_reads")) {
                  reads.set(`${args[0]}::${args[1]}`, Number(args[3]));
                } else if (sql.includes("DELETE FROM pending_issue_emails")) {
                  pendingEmails.delete(`${args[0]}::${args[1]}`);
                }
                return { success: true, meta: { changes: 1 } };
              },
            };
          },
        };
      },
      async batch(stmts: Array<{ sql: string; run: () => Promise<unknown> }>) {
        batchedSqls.push(stmts.map((s) => s.sql));
        return Promise.all(stmts.map((s) => s.run()));
      },
    } as unknown as D1Database;

    const res = await addIssueComment(db, {
      projectId: "prj_1",
      issueId: "iss_13",
      author: "Owner@Example.com",
      body: "Go ahead",
      reassignTo: "bot",
      reassignLabel: "claire",
    });

    expect(res.issue.assigneeType).toBe("bot");
    expect(res.issue.assigneeLabel).toBe("claire");
    expect(batchedSqls).toHaveLength(1);
    expect(batchedSqls[0].some((s) => s.includes("INSERT INTO issue_comments"))).toBe(true);
    expect(batchedSqls[0].some((s) => s.includes("UPDATE issues"))).toBe(true);
    expect(batchedSqls[0].some((s) => s.includes("DELETE FROM issue_notifications"))).toBe(true);
    expect(batchedSqls[0].some((s) => s.includes("DELETE FROM issue_snoozes"))).toBe(true);
    expect(batchedSqls[0].some((s) => s.includes("INSERT INTO issue_reads"))).toBe(true);
    expect(batchedSqls[0].some((s) => s.includes("DELETE FROM pending_issue_emails"))).toBe(true);
    expect(notifications.size).toBe(0);
    expect(snoozes.size).toBe(0);
    expect(pendingEmails.size).toBe(0);
    expect(reads.get("owner@example.com::iss_13")).toBeGreaterThanOrEqual(2000);
  });
});
