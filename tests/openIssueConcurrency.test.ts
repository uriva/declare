import { describe, expect, it } from "vitest";
import type { Project } from "../src/types";
import { commitDocVersion, openIssue } from "../worker/lib/store";

const makeProject = (): Project => ({
  id: "prj_test",
  slug: "test-proj",
  name: "Test Proj",
  ownerEmail: "owner@example.com",
  status: "active",
  repoSlug: null,
  githubWebhookSecret: "secret",
  claireBotId: null,
  claireChatLink: null,
  claireConversationsLink: null,
  claireViewChatGroupId: null,
  maxOpenIssues: 30,
  maxHumanIssues: 3,
  createdAt: 1000,
  updatedAt: 1000,
});

const createMockD1 = (options?: { failFirstUniqueCount?: number }) => {
  let maxIssueNumber = 16;
  let openBotCount = 0;
  let maxDocVersion = 10;
  let remainingUniqueFailures = options?.failFirstUniqueCount ?? 0;
  const statements: string[] = [];
  const issuesById = new Map<string, Record<string, unknown>>();

  const db = {
    prepare(sql: string) {
      statements.push(sql);
      return {
        bind(...args: unknown[]) {
          return {
            async first() {
              if (sql.includes("SUM(CASE WHEN status = 'open'")) {
                return { open_total: openBotCount, open_human: 0 };
              }
              if (sql.includes("INSERT INTO issues") && sql.includes("RETURNING number")) {
                if (remainingUniqueFailures > 0) {
                  remainingUniqueFailures--;
                  throw new Error(
                    "D1_ERROR: UNIQUE constraint failed: issues.project_id, issues.number: SQLITE_CONSTRAINT",
                  );
                }
                maxIssueNumber += 1;
                openBotCount += 1;
                const id = String(args[0]);
                issuesById.set(id, {
                  id,
                  project_id: String(args[1]),
                  number: maxIssueNumber,
                  title: String(args[3]),
                  body: String(args[4]),
                  kind: String(args[5]),
                  tag_label: args[6] ?? null,
                  tag_color: args[7] ?? null,
                  status: "open",
                  assignee_type: String(args[8]),
                  assignee_label: String(args[9]),
                  worker_bot_id: null,
                  worker_conversations_link: null,
                  parent_issue_id: args[10] ?? null,
                  doc_excerpt: args[11] ?? null,
                  proposed_doc_edit: args[12] ?? null,
                  actions_json: args[13] ?? null,
                  closure_receipt: null,
                  last_checked_at: null,
                  next_wake_at: args[14] ?? null,
                  created_at: Number(args[15]),
                  updated_at: Number(args[16]),
                  closed_at: null,
                });
                return { number: maxIssueNumber };
              }
              if (sql.includes("SELECT * FROM issues WHERE project_id = ? AND id = ?")) {
                return issuesById.get(String(args[1])) ?? null;
              }
              if (sql.includes("FROM doc_versions WHERE project_id = ? ORDER BY version DESC")) {
                return {
                  id: `doc_${maxDocVersion}`,
                  project_id: "prj_test",
                  version: maxDocVersion,
                  content: `# Doc v${maxDocVersion}`,
                  commit_message: "prev",
                  author: "owner@example.com",
                  reason: null,
                  issue_number: null,
                  created_at: 1000,
                };
              }
              if (
                sql.includes("INSERT INTO doc_versions") &&
                sql.includes("RETURNING version")
              ) {
                if (remainingUniqueFailures > 0) {
                  remainingUniqueFailures--;
                  throw new Error(
                    "D1_ERROR: UNIQUE constraint failed: doc_versions.project_id, doc_versions.version: SQLITE_CONSTRAINT",
                  );
                }
                maxDocVersion += 1;
                return { version: maxDocVersion };
              }
              return null;
            },
            async run() {
              return { success: true };
            },
            async all() {
              return { results: [] };
            },
          };
        },
      };
    },
  } as unknown as D1Database;

  return { db, statements };
};

describe("concurrent openIssue & commitDocVersion", () => {
  it("allocates sequential issue numbers atomically without separate SELECT MAX round-trip", async () => {
    const { db, statements } = createMockD1();
    const project = makeProject();

    const results = await Promise.all(
      [1, 2, 3, 4].map((n) =>
        openIssue(db, {
          project,
          actor: "claire",
          title: `Parallel lever ${n}`,
          body: `Working on lever ${n}`,
          kind: "goal_blocker",
          assigneeType: "bot",
        }),
      ),
    );

    expect(results.map((r) => r.issue.number)).toEqual([17, 18, 19, 20]);
    expect(
      statements.some((s) =>
        s.includes("SELECT COALESCE(MAX(number), 0) AS max_num"),
      ),
    ).toBe(false);
    expect(
      statements.some(
        (s) =>
          s.includes("INSERT INTO issues") &&
          s.includes("COALESCE(MAX(number), 0) + 1") &&
          s.includes("RETURNING number"),
      ),
    ).toBe(true);
  });

  it("retries openIssue cleanly on transient UNIQUE constraint failure", async () => {
    const { db } = createMockD1({ failFirstUniqueCount: 2 });
    const res = await openIssue(db, {
      project: makeProject(),
      actor: "claire",
      title: "Retry test",
      body: "Body",
      kind: "goal_blocker",
      assigneeType: "bot",
    });

    expect(res.issue.number).toBe(17);
  });

  it("allocates doc versions atomically and retries on transient UNIQUE conflict", async () => {
    const { db, statements } = createMockD1({ failFirstUniqueCount: 1 });
    const res = await commitDocVersion(db, "prj_test", "# Updated doc", "claire", {
      message: "Atomic commit",
    });

    expect(res.version.version).toBe(11);
    expect(
      statements.some(
        (s) =>
          s.includes("INSERT INTO doc_versions") &&
          s.includes("COALESCE(MAX(version), 0) + 1") &&
          s.includes("RETURNING version"),
      ),
    ).toBe(true);
  });
});
