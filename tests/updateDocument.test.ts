import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import worker from "../worker/index";
import type { Env } from "../worker/types";
import { sha256Hex } from "../worker/lib/crypto";
import { resolveLatestProposedDocEdit } from "../worker/lib/projectState";

const SKILL_MD = readFileSync(
  resolve(process.cwd(), "skills/declare/SKILL.md"),
  "utf8",
);
const TEST_API_TOKEN = "dcl_test_update_document_token";

interface DocRow {
  id: string;
  project_id: string;
  version: number;
  content: string;
  commit_message: string;
  author: string;
  reason: string | null;
  issue_number: number | null;
  created_at: number;
}

interface IssueRow {
  id: string;
  project_id: string;
  number: number;
  title: string;
  body: string;
  kind: string;
  tag_label: string | null;
  tag_color: string | null;
  status: string;
  assignee_type: string;
  assignee_label: string;
  worker_bot_id: string | null;
  worker_conversations_link: string | null;
  parent_issue_id: string | null;
  doc_excerpt: string | null;
  proposed_doc_edit: string | null;
  actions_json: string | null;
  closure_receipt: string | null;
  next_wake_at: number | null;
  created_at: number;
  updated_at: number;
  closed_at: number | null;
}

interface CommentRow {
  id: string;
  issue_id: string;
  author: string;
  body: string;
  receipt: string | null;
  proposed_doc_edit: string | null;
  actions_json: string | null;
  created_at: number;
}

const TOOL_SECRET = "test-tool-secret";
const PROJECT_ID = "prj_doc_test";

const createMockD1 = (initial: {
  docs: DocRow[];
  issues: IssueRow[];
  comments: CommentRow[];
}) => {
  const docs = [...initial.docs];
  const issues = [...initial.issues];
  const comments = [...initial.comments];

  const projectRow = {
    id: PROJECT_ID,
    slug: "doc-test",
    name: "Doc Test",
    owner_email: "owner@example.com",
    status: "active",
    repo_slug: null,
    github_webhook_secret: "secret",
    claire_bot_id: null,
    claire_chat_link: null,
    claire_conversations_link: null,
    claire_view_chat_group_id: null,
    max_open_issues: 30,
    max_human_issues: 3,
    created_at: 1000,
    updated_at: 1000,
  };

  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            async first() {
              if (sql.includes("FROM api_tokens")) {
                const expectedHash = await sha256Hex(TEST_API_TOKEN);
                if (String(args[0]) === expectedHash) {
                  return {
                    id: "tok_test",
                    user_email: "owner@example.com",
                    project_id: PROJECT_ID,
                    name: "Test CLI",
                    token_hash: expectedHash,
                    token_prefix: TEST_API_TOKEN.slice(0, 12),
                    last_used_at: null,
                    created_at: 1000,
                    revoked_at: null,
                  };
                }
                return null;
              }
              if (sql.includes("FROM projects WHERE id = ?")) {
                return args[0] === PROJECT_ID ? projectRow : null;
              }
              if (sql.includes("FROM global_claire")) {
                return null;
              }
              if (
                sql.includes(
                  "FROM issues WHERE project_id = ? AND number = ? LIMIT 1",
                )
              ) {
                return (
                  issues.find(
                    (i) =>
                      i.project_id === String(args[0]) &&
                      i.number === Number(args[1]),
                  ) ?? null
                );
              }
              if (
                sql.includes(
                  "FROM doc_versions WHERE project_id = ? AND version = ?",
                )
              ) {
                return (
                  docs.find(
                    (d) =>
                      d.project_id === String(args[0]) &&
                      d.version === Number(args[1]),
                  ) ?? null
                );
              }
              if (
                sql.includes(
                  "FROM doc_versions WHERE project_id = ? ORDER BY version DESC LIMIT 1",
                )
              ) {
                const matching = docs
                  .filter((d) => d.project_id === String(args[0]))
                  .sort((a, b) => b.version - a.version);
                return matching[0] ?? null;
              }
              if (sql.includes("INSERT INTO doc_versions")) {
                const projectId = String(args[1]);
                const nextVersion =
                  docs
                    .filter((d) => d.project_id === projectId)
                    .reduce((max, d) => Math.max(max, d.version), 0) + 1;
                docs.push({
                  id: String(args[0]),
                  project_id: projectId,
                  version: nextVersion,
                  content: String(args[3]),
                  commit_message: String(args[4]),
                  author: String(args[5]),
                  reason: args[6] == null ? null : String(args[6]),
                  issue_number: args[7] == null ? null : Number(args[7]),
                  created_at: Number(args[8]),
                });
                return { version: nextVersion };
              }
              return null;
            },
            async all() {
              if (sql.includes("FROM issue_comments WHERE issue_id = ?")) {
                return {
                  results: comments
                    .filter((c) => c.issue_id === String(args[0]))
                    .sort((a, b) => a.created_at - b.created_at),
                };
              }
              return { results: [] };
            },
            async run() {
              return { success: true };
            },
          };
        },
        async first() {
          return null;
        },
        async all() {
          return { results: [] };
        },
        async run() {
          return { success: true };
        },
      };
    },
  } as unknown as D1Database;

  return { db, docs };
};

const makeIssueRow = (overrides: Partial<IssueRow> = {}): IssueRow => ({
  id: "iss_13",
  project_id: PROJECT_ID,
  number: 13,
  title: "Add Strategy page",
  body: "May I add a Strategy page?",
  kind: "goal_blocker",
  tag_label: "doc edit",
  tag_color: "cyan",
  status: "open",
  assignee_type: "bot",
  assignee_label: "Claire",
  worker_bot_id: null,
  worker_conversations_link: null,
  parent_issue_id: null,
  doc_excerpt: null,
  proposed_doc_edit: "# Demo\n\nOpening proposal.",
  actions_json: null,
  closure_receipt: null,
  next_wake_at: null,
  created_at: 2000,
  updated_at: 2000,
  closed_at: null,
  ...overrides,
});

const callUpdateDocument = async (
  db: D1Database,
  params: Record<string, unknown>,
) => {
  const env = {
    DB: db,
    TOOL_SECRET,
  } as unknown as Env;
  const projectId = String(params.projectId ?? PROJECT_ID);
  const req = new Request(
    `https://declare.example.com/api/projects/${encodeURIComponent(projectId)}/agent/update_document`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TEST_API_TOKEN}`,
        "X-Declare-Agent": "Claire · Antigravity (ZenBook)",
      },
      body: JSON.stringify(params),
    },
  );
  const res = await worker.fetch(req, env);
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, json };
};

describe("resolveLatestProposedDocEdit", () => {
  it("prefers the latest comment proposal, falls back to issue proposal, and handles empty drafts", () => {
    expect(
      resolveLatestProposedDocEdit({
        proposedDocEdit: "# Opening",
        comments: [
          { id: "cmt_1", proposedDocEdit: "# First comment" },
          { id: "cmt_2", proposedDocEdit: null },
          { id: "cmt_3", proposedDocEdit: "  # Revised comment  " },
        ],
      }),
    ).toEqual({ source: "comment:cmt_3", text: "# Revised comment" });

    expect(
      resolveLatestProposedDocEdit({
        proposedDocEdit: "# Opening only",
        comments: [],
      }),
    ).toEqual({ source: "issue", text: "# Opening only" });

    expect(
      resolveLatestProposedDocEdit({
        proposedDocEdit: "   ",
        comments: [],
      }),
    ).toBeNull();
  });
});

describe("update_document useProposedDocEdit", () => {
  it("commits the latest comment proposedDocEdit without resending content", async () => {
    const largeDraft = `# Demo\n\nUpdated strategy page.\n\n${"Paragraph line.\n".repeat(1500)}`;
    const { db, docs } = createMockD1({
      docs: [
        {
          id: "doc_5",
          project_id: PROJECT_ID,
          version: 5,
          content: "# Demo\n\nOld text.",
          commit_message: "v5",
          author: "owner@example.com",
          reason: null,
          issue_number: null,
          created_at: 1000,
        },
      ],
      issues: [makeIssueRow()],
      comments: [
        {
          id: "cmt_owner",
          issue_id: "iss_13",
          author: "owner@example.com",
          body: "ok merge the latest and i will look",
          receipt: null,
          proposed_doc_edit: null,
          actions_json: null,
          created_at: 3000,
        },
        {
          id: "cmt_fixed",
          issue_id: "iss_13",
          author: "claire",
          body: "Updated draft",
          receipt: null,
          proposed_doc_edit: largeDraft,
          actions_json: null,
          created_at: 4000,
        },
      ],
    });

    const res = await callUpdateDocument(db, {
      projectId: PROJECT_ID,
      issueNumber: 13,
      useProposedDocEdit: true,
      baseVersion: 5,
      summary: "Add Strategy page and live charts",
      reason: "Owner approved merging the latest draft on #13",
    });

    expect(res.status).toBe(200);
    expect(res.json.ok).toBe(true);
    expect(res.json.receipt).toBe("doc@v6");
    expect(res.json.source).toBe("comment:cmt_fixed");
    expect(docs).toHaveLength(2);
    expect(docs[1].version).toBe(6);
    expect(docs[1].content).toBe(largeDraft.trim());
    expect(docs[1].issue_number).toBe(13);
  });

  it("falls back to the opening issue proposedDocEdit and runs 3-way merge against concurrent human edits", async () => {
    const baseContent = "# Demo\n\n## Goals\n- Reach 100 users\n\n## Constraints\n- Keep it simple";
    const humanLatestContent =
      "# Demo\n\n## Goals\n- Reach 100 users\n\n## Constraints\n- Keep it simple\n- Never spam users";
    const claireProposedContent =
      "# Demo\n\n## Goals\n- Reach 100 users\n- Track weekly retention\n\n## Constraints\n- Keep it simple";

    const { db, docs } = createMockD1({
      docs: [
        {
          id: "doc_5",
          project_id: PROJECT_ID,
          version: 5,
          content: baseContent,
          commit_message: "v5",
          author: "owner@example.com",
          reason: null,
          issue_number: null,
          created_at: 1000,
        },
        {
          id: "doc_6",
          project_id: PROJECT_ID,
          version: 6,
          content: humanLatestContent,
          commit_message: "Add anti-spam rule",
          author: "owner@example.com",
          reason: null,
          issue_number: null,
          created_at: 2000,
        },
      ],
      issues: [
        makeIssueRow({
          proposed_doc_edit: claireProposedContent,
        }),
      ],
      comments: [
        {
          id: "cmt_approve",
          issue_id: "iss_13",
          author: "owner@example.com",
          body: "Approved — please update the document",
          receipt: null,
          proposed_doc_edit: null,
          actions_json: null,
          created_at: 3000,
        },
      ],
    });

    const res = await callUpdateDocument(db, {
      projectId: PROJECT_ID,
      issueNumber: 13,
      useProposedDocEdit: true,
      baseVersion: 5,
      summary: "Add retention goal",
      reason: "Owner approved on #13",
    });

    expect(res.status).toBe(200);
    expect(res.json.receipt).toBe("doc@v7");
    expect(res.json.source).toBe("issue");
    const committed = docs[docs.length - 1];
    expect(committed.content).toContain("- Track weekly retention");
    expect(committed.content).toContain("- Never spam users");
  });

  it("rejects ambiguous, missing-proposal, or unapproved useProposedDocEdit calls", async () => {
    const { db } = createMockD1({
      docs: [
        {
          id: "doc_1",
          project_id: PROJECT_ID,
          version: 1,
          content: "# Demo",
          commit_message: "init",
          author: "owner@example.com",
          reason: null,
          issue_number: null,
          created_at: 1000,
        },
      ],
      issues: [
        makeIssueRow({
          id: "iss_no_prop",
          number: 14,
          proposed_doc_edit: null,
        }),
        makeIssueRow({
          id: "iss_unapproved",
          number: 15,
          proposed_doc_edit: "# Demo\n\nDraft",
        }),
      ],
      comments: [
        {
          id: "cmt_ok_14",
          issue_id: "iss_no_prop",
          author: "owner@example.com",
          body: "Approved",
          receipt: null,
          proposed_doc_edit: null,
          actions_json: null,
          created_at: 3000,
        },
      ],
    });

    const bothRes = await callUpdateDocument(db, {
      projectId: PROJECT_ID,
      issueNumber: 14,
      useProposedDocEdit: true,
      content: "# Conflict",
      summary: "Both",
      reason: "Test",
    });
    expect(bothRes.status).toBe(400);
    expect(String(bothRes.json.error)).toContain("not both");

    const noPropRes = await callUpdateDocument(db, {
      projectId: PROJECT_ID,
      issueNumber: 14,
      useProposedDocEdit: true,
      summary: "Missing",
      reason: "Test",
    });
    expect(noPropRes.status).toBe(400);
    expect(String(noPropRes.json.error)).toContain("No proposedDocEdit found");

    const missingIssueNumRes = await callUpdateDocument(db, {
      projectId: PROJECT_ID,
      useProposedDocEdit: true,
      summary: "No issue number",
      reason: "Test",
    });
    expect(missingIssueNumRes.status).toBe(400);
    expect(String(missingIssueNumRes.json.error)).toContain(
      "issueNumber is required when useProposedDocEdit is true",
    );

    const unapprovedRes = await callUpdateDocument(db, {
      projectId: PROJECT_ID,
      issueNumber: 15,
      useProposedDocEdit: true,
      summary: "Unapproved",
      reason: "Test",
    });
    expect(unapprovedRes.status).toBe(400);
    expect(String(unapprovedRes.json.error)).toContain(
      "no owner approval comment found",
    );

    const unapprovedContentRes = await callUpdateDocument(db, {
      projectId: PROJECT_ID,
      issueNumber: 15,
      content: "# Demo\n\nDirect autonomous update with issue attribution",
      summary: "Autonomous knowledge update",
      reason: "Claire updates knowledge directly without diff approval",
    });
    expect(unapprovedContentRes.status).toBe(200);
    expect(unapprovedContentRes.json.ok).toBe(true);
    expect(unapprovedContentRes.json.receipt).toBe("doc@v2");
  });

  it("allows autonomous direct commits without issueNumber and for bot-worked issues without proposedDocEdit", async () => {
    const baseContent = "# Demo\n\n## Goals\n- Reach 100 users\n\n## Constraints\n- Keep it simple";
    const humanLatestContent =
      "# Demo\n\n## Goals\n- Reach 100 users\n\n## Constraints\n- Keep it simple\n- Never spam users";
    const safescriptAdded =
      "# Demo\n\n## Goals\n- Reach 100 users\n\n```widget\n// title: Active Users\nmain = () => ({ value: '42', chart: 'none' })\n```\n\n## Constraints\n- Keep it simple";

    const { db, docs } = createMockD1({
      docs: [
        {
          id: "doc_1",
          project_id: PROJECT_ID,
          version: 1,
          content: baseContent,
          commit_message: "v1",
          author: "owner@example.com",
          reason: null,
          issue_number: null,
          created_at: 1000,
        },
        {
          id: "doc_2",
          project_id: PROJECT_ID,
          version: 2,
          content: humanLatestContent,
          commit_message: "v2",
          author: "owner@example.com",
          reason: null,
          issue_number: null,
          created_at: 2000,
        },
      ],
      issues: [
        makeIssueRow({
          id: "iss_bot",
          number: 18,
          title: "Fix broken PostHog widget",
          proposed_doc_edit: null,
        }),
      ],
      comments: [],
    });

    const standaloneRes = await callUpdateDocument(db, {
      projectId: PROJECT_ID,
      content: safescriptAdded,
      baseVersion: 1,
      summary: "Add live Active Users Safescript widget",
      reason: "Autonomous Safescript widget addition",
    });
    expect(standaloneRes.status).toBe(200);
    expect(standaloneRes.json.ok).toBe(true);
    expect(standaloneRes.json.receipt).toBe("doc@v3");
    expect(docs[docs.length - 1].issue_number).toBeNull();
    expect(docs[docs.length - 1].content).toContain("// title: Active Users");
    expect(docs[docs.length - 1].content).toContain("- Never spam users");

    const botLinkedRes = await callUpdateDocument(db, {
      projectId: PROJECT_ID,
      issueNumber: 18,
      content: `${docs[docs.length - 1].content}\n`,
      summary: "Fix PostHog widget query",
      reason: "Autonomous widget fix while working #18",
    });
    expect(botLinkedRes.status).toBe(200);
    expect(botLinkedRes.json.ok).toBe(true);
    expect(botLinkedRes.json.receipt).toBe("doc@v4");
    expect(docs[docs.length - 1].issue_number).toBe(18);
  });

  it("documents autonomous Status Page & Knowledge Base edits without diff approvals in the declare skill", () => {
    expect(SKILL_MD).toContain("--base-version");
    expect(SKILL_MD).toContain(
      "Autonomous Status Page & Knowledge Base — Never Ask for Diff Approvals",
    );
    expect(SKILL_MD).toContain("Never open diff-approval issues");
    expect(SKILL_MD).toContain("Use your own judgment on what to surface");
  });
});
