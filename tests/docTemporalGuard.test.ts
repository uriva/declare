import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import worker from "../worker/index";
import type { Env } from "../worker/types";
import { sha256Hex } from "../worker/lib/crypto";
import {
  detectDocumentRelativeTime,
  findNewDocumentRelativeTime,
  formatDocTemporalError,
} from "../src/lib/docTemporalGuard";

const SKILL_MD = readFileSync(
  resolve(process.cwd(), "skills/declare/SKILL.md"),
  "utf8",
);

describe("detectDocumentRelativeTime", () => {
  it("flags each relative-time rule in prose", () => {
    const cases: Array<{ text: string; expectedRule: string }> = [
      { text: "In the last 7 days, 59 people hit a usage limit.", expectedRule: "relative_past_window" },
      { text: "Traffic jumped over the past 30 days.", expectedRule: "relative_past_window" },
      { text: "Only 43 visitors arrived in the last two weeks.", expectedRule: "relative_past_window" },
      { text: "7 clarifications were created in the last 24 hours.", expectedRule: "relative_past_window" },
      { text: "We will judge that bet over the coming week.", expectedRule: "relative_future_window" },
      { text: "The 7 days before that had 57 limit hits.", expectedRule: "relative_prior_period" },
      { text: "Up from 11 in the prior 7 days.", expectedRule: "relative_prior_period" },
      { text: "Up from 83 the week before.", expectedRule: "relative_prior_period" },
      { text: "Down from around 15–20% a few weeks earlier.", expectedRule: "relative_prior_period" },
      { text: "Signups picked up this week.", expectedRule: "relative_calendar_period" },
      { text: "Search arrived this month.", expectedRule: "relative_calendar_period" },
      { text: "Only 46 people opened it last month.", expectedRule: "relative_calendar_period" },
      { text: "In December so far, 39 people used the app.", expectedRule: "relative_calendar_period" },
      { text: "Traffic doubled yesterday.", expectedRule: "relative_calendar_period" },
      { text: "4 of the last 5 new alerts notify instantly.", expectedRule: "relative_rolling_count" },
      { text: "Four of the last six started checkouts expired.", expectedRule: "relative_rolling_count" },
    ];

    for (const tc of cases) {
      const matches = detectDocumentRelativeTime(tc.text);
      expect(
        matches.some((m) => m.rule === tc.expectedRule),
        `Expected "${tc.text}" to match ${tc.expectedRule}, got ${JSON.stringify(matches)}`,
      ).toBe(true);
    }
  });

  it("scans doc-comment annotations inside model blocks while ignoring Lean code", () => {
    const doc = [
      "# Strategy",
      "",
      "```model",
      "-- title: Path to revenue",
      "/--",
      "@kind gap",
      "@title Checkout conversion improves",
      "@observed 2 of 8 checkouts paid in the last 7 days (25%)",
      "-/",
      "def checkoutFixTargetBps : Nat := 5000",
      "-- comment mentioning this week outside doc comment",
      "def lastWeekValue : Nat := 7",
      "```",
    ].join("\n");

    const matches = detectDocumentRelativeTime(doc);
    expect(matches.length).toBe(1);
    expect(matches[0].rule).toBe("relative_past_window");
    expect(matches[0].snippet).toContain("in the last 7 days");
  });

  it("ignores widget blocks, mermaid blocks, normal code blocks, inline code, and URLs", () => {
    const doc = [
      "# Home",
      "",
      "```widget",
      "// title: Signups (7d rolling)",
      `main = () => ({ value: "10", subtitle: "in the last 7 days", chart: "none" })`,
      "```",
      "",
      "```mermaid",
      "flowchart LR",
      '  A["Traffic this week"] --> B["Paid last month"]',
      "```",
      "",
      "```js",
      "// changed in the last 7 days",
      "const note = 'this month';",
      "```",
      "",
      "The SQL comment `in the last 7 days` and [link](https://example.com/yesterday) stay untouched.",
      "Bare URL https://example.com/in-the-last-7-days stays untouched.",
    ].join("\n");

    expect(detectDocumentRelativeTime(doc)).toEqual([]);
  });

  it("has zero false positives on timeless rules and explicit calendar dates", () => {
    const timeless = [
      "Paid acquisition pays back within 90 days.",
      "Grow Search & AI organic discovery to 500+ visitors per 30 days.",
      "Track 7-day rolling active users on Home.",
      "Rolling 7-day completed introductions update daily.",
      "At least 100 unique agents receive chats on a 7-day average.",
      "Four past-due subscriptions remain open.",
      "Invite codes apply when entered in the first 24 hours of usage.",
      "Customer value is calculated over 90 days.",
      "Free users convert after 7 days.",
      "The Meta video test ran Dec 9–14, 2026 and spent $40.07.",
      "In the week of Dec 7, 549 people exchanged messages.",
      "Google Search delivered 52 pageviews over 7 days ending Dec 12.",
      "Live metrics sit in the Paywall to Checkout widget.",
    ].join("\n");

    expect(detectDocumentRelativeTime(timeless)).toEqual([]);
  });

  it("ignores unchanged legacy lines via findNewDocumentRelativeTime while catching new or edited lines", () => {
    const previous = [
      "# Strategy",
      "",
      "Legacy line: only 16 visitors arrived in the past 30 days.",
      "",
      "---",
      "",
      "# Goals",
      "",
      "Reach 50 customers.",
    ].join("\n");

    const unchangedLegacy = [
      "# Strategy",
      "",
      "Legacy line: only 16 visitors arrived in the past 30 days.",
      "",
      "---",
      "",
      "# Goals",
      "",
      "Reach 100 customers.",
    ].join("\n");
    expect(findNewDocumentRelativeTime(unchangedLegacy, previous)).toEqual([]);

    const editedLine = unchangedLegacy.replace(
      "only 16 visitors",
      "only 18 visitors",
    );
    const editedMatches = findNewDocumentRelativeTime(editedLine, previous);
    expect(editedMatches.length).toBe(1);
    expect(editedMatches[0].line).toContain("only 18 visitors");

    const addedLine = `${unchangedLegacy}\n\nTraffic doubled this week.`;
    const addedMatches = findNewDocumentRelativeTime(addedLine, previous);
    expect(addedMatches.length).toBe(1);
    expect(addedMatches[0].rule).toBe("relative_calendar_period");
  });

  it("formats actionable error guidance", () => {
    const matches = detectDocumentRelativeTime("In the last 7 days, 3 paid.");
    const msg = formatDocTemporalError(matches, {
      field: "content",
      commandHint: "dcl doc update --file <path> ...",
    });
    expect(msg).toContain("relative_past_window");
    expect(msg).toContain("```widget");
    expect(msg).toContain("{{live_...}}");
    expect(msg).toContain("Dec 9–15, 2026");
    expect(msg).toContain("--allow-raw-body");
  });
});

const createTemporalMockEnv = (initialDocContent: string) => {
  const PROJECT_ID = "prj_temporal_guard";
  const AGENT_TOKEN = "dcl_agent_temporal_guard_token";
  const writes: string[] = [];
  const docs: Array<{
    id: string;
    project_id: string;
    version: number;
    content: string;
    commit_message: string;
    author: string;
    reason: string | null;
    issue_number: number | null;
    created_at: number;
  }> = [
    {
      id: "doc_1",
      project_id: PROJECT_ID,
      version: 1,
      content: initialDocContent,
      commit_message: "v1",
      author: "owner@example.com",
      reason: null,
      issue_number: null,
      created_at: 1000,
    },
  ];
  const issues = [
    {
      id: "iss_1",
      project_id: PROJECT_ID,
      number: 1,
      title: "Existing issue",
      body: "Body",
      kind: "goal_blocker",
      tag_label: null,
      tag_color: null,
      status: "open",
      assignee_type: "bot",
      assignee_label: "claire",
      worker_bot_id: null,
      worker_conversations_link: null,
      parent_issue_id: null,
      doc_excerpt: null,
      proposed_doc_edit: null,
      actions_json: null,
      closure_receipt: null,
      next_wake_at: null,
      created_at: 1000,
      updated_at: 1000,
      closed_at: null,
    },
  ];

  const projectRow = {
    id: PROJECT_ID,
    slug: "temporal-guard",
    name: "Temporal Guard",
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
                const hash = await sha256Hex(AGENT_TOKEN);
                if (String(args[0]) === hash) {
                  return {
                    id: "tok_agent",
                    user_email: "owner@example.com",
                    project_id: PROJECT_ID,
                    name: "Agent CLI",
                    scope: "agent",
                    token_hash: hash,
                    token_prefix: AGENT_TOKEN.slice(0, 12),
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
              if (sql.includes("FROM global_claire")) return null;
              if (sql.includes("FROM doc_versions WHERE project_id = ? ORDER BY version DESC LIMIT 1")) {
                return docs[docs.length - 1] ?? null;
              }
              if (sql.includes("FROM doc_versions WHERE project_id = ? AND version = ?")) {
                return docs.find((d) => d.version === Number(args[1])) ?? null;
              }
              if (sql.includes("SUM(CASE WHEN status = 'open'")) {
                return { open_total: issues.length, open_human: 0 };
              }
              if (sql.includes("INSERT INTO issues")) {
                writes.push("issue");
                return { number: issues.length + 1 };
              }
              if (sql.includes("INSERT INTO doc_versions")) {
                writes.push("doc");
                const nextVersion = docs.length + 1;
                docs.push({
                  id: `doc_${nextVersion}`,
                  project_id: PROJECT_ID,
                  version: nextVersion,
                  content: String(args[3]),
                  commit_message: String(args[4]),
                  author: String(args[5]),
                  reason: args[6] ? String(args[6]) : null,
                  issue_number: args[7] != null ? Number(args[7]) : null,
                  created_at: Date.now(),
                });
                return { version: nextVersion };
              }
              if (sql.includes("FROM issues WHERE project_id = ? AND number = ?")) {
                return issues.find((i) => i.number === Number(args[1])) ?? null;
              }
              if (sql.includes("FROM issues WHERE project_id = ? AND id = ?")) {
                return issues.find((i) => i.id === String(args[1])) ?? (writes.includes("issue") ? issues[0] : null);
              }
              if (sql.includes("MAX(number)")) return { maxNum: issues.length };
              if (sql.includes("MAX(version)")) return { maxVersion: docs.length };
              if (sql.includes("COUNT(*)")) return { cnt: 0 };
              return null;
            },
            async all() {
              return { results: [] };
            },
            async run() {
              const trimmed = sql.trim();
              if (/^(?:INSERT|UPDATE|DELETE)\b/i.test(trimmed) && !sql.includes("api_tokens")) {
                writes.push(trimmed.slice(0, 60));
                if (sql.includes("INSERT INTO doc_versions")) {
                  docs.push({
                    id: `doc_${docs.length + 1}`,
                    project_id: PROJECT_ID,
                    version: docs.length + 1,
                    content: String(args[3]),
                    commit_message: String(args[4]),
                    author: String(args[5]),
                    reason: args[6] ? String(args[6]) : null,
                    issue_number: args[7] != null ? Number(args[7]) : null,
                    created_at: Date.now(),
                  });
                }
              }
              return { success: true, meta: { changes: 1 } };
            },
          };
        },
      };
    },
  } as unknown as D1Database;

  const env = {
    DB: db,
    TOOL_SECRET: "test-secret",
    BASE_URL: "https://declare.example.com",
  } as unknown as Env;

  const call = (path: string, body: Record<string, unknown>) =>
    worker.fetch(
      new Request(`https://declare.example.com${path}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${AGENT_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      }),
      env,
      { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext,
    );

  return { PROJECT_ID, writes, call };
};

describe("agentApi relative-time document guard", () => {
  it("rejects new relative-time prose on update_document with 400 and allows override", async () => {
    const mock = createTemporalMockEnv("# Strategy\n\nPayment is the bottleneck.");
    const badContent = "# Strategy\n\nIn the last 7 days, 59 people hit a limit.";

    const rejected = await mock.call(
      `/api/projects/${mock.PROJECT_ID}/agent/update_document`,
      {
        content: badContent,
        summary: "Update strategy",
        reason: "Refresh",
      },
    );
    expect(rejected.status).toBe(400);
    const errJson = (await rejected.json()) as {
      ok: boolean;
      code: string;
      error: string;
    };
    expect(errJson.ok).toBe(false);
    expect(errJson.code).toBe("relative_time_in_document");
    expect(errJson.error).toContain("relative_past_window");
    expect(mock.writes).toEqual([]);

    const allowed = await mock.call(
      `/api/projects/${mock.PROJECT_ID}/agent/update_document`,
      {
        content: badContent,
        summary: "Update strategy",
        reason: "Override",
        allowSuspiciousFormatting: true,
      },
    );
    expect(allowed.status).toBe(200);
    expect(mock.writes.length).toBeGreaterThan(0);
  });

  it("allows editing an unrelated page when a legacy relative-time line stays untouched", async () => {
    const initial = [
      "# Strategy",
      "",
      "Legacy observation: 16 visitors in the past 30 days.",
      "",
      "---",
      "",
      "# Goals",
      "",
      "Reach 50 paying customers.",
    ].join("\n");
    const mock = createTemporalMockEnv(initial);
    const updated = initial.replace("Reach 50 paying customers.", "Reach 60 paying customers.");

    const res = await mock.call(
      `/api/projects/${mock.PROJECT_ID}/agent/update_document`,
      {
        content: updated,
        summary: "Update goal target",
        reason: "Owner update",
      },
    );
    expect(res.status).toBe(200);
  });

  it("checks proposedDocEdit on open_issue and comment_issue while allowing relative time in issue body", async () => {
    const mock = createTemporalMockEnv("# Strategy\n\nDurable diagnosis.");

    const bodyAllowed = await mock.call(
      `/api/projects/${mock.PROJECT_ID}/agent/open_issue`,
      {
        title: "Traffic update",
        body: "Traffic rose this week after the launch.",
        assigneeType: "human",
      },
    );
    expect(bodyAllowed.status).toBe(200);

    const openRejected = await mock.call(
      `/api/projects/${mock.PROJECT_ID}/agent/open_issue`,
      {
        title: "Update strategy",
        body: "Traffic rose this week.",
        proposedDocEdit: "# Strategy\n\nIn the last 7 days, 12 checkouts started.",
      },
    );
    expect(openRejected.status).toBe(400);
    const openJson = (await openRejected.json()) as { code: string };
    expect(openJson.code).toBe("relative_time_in_document");

    const commentRejected = await mock.call(
      `/api/projects/${mock.PROJECT_ID}/agent/comment_issue`,
      {
        issueId: "1",
        body: "Traffic rose this week.",
        proposedDocEdit: "# Strategy\n\nTraffic doubled over the past 30 days.",
      },
    );
    expect(commentRejected.status).toBe(400);
    const commentJson = (await commentRejected.json()) as { code: string };
    expect(commentJson.code).toBe("relative_time_in_document");
  });
});

describe("declare SKILL.md temporal hygiene rules", () => {
  it("forbids relative-time prose and hardcoded live snapshots in Strategy and model annotations", () => {
    expect(SKILL_MD).toContain("No relative-time or self-expiring facts in document prose");
    expect(SKILL_MD).toContain("in the last 7 days");
    expect(SKILL_MD).toContain("{{live_...}}");
    expect(SKILL_MD).toContain("hardcode static live numbers");
    expect(SKILL_MD).toContain("explicitly dated historical findings");
  });
});
