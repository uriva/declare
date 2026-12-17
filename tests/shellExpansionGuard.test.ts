import { describe, expect, it } from "vitest";
import {
  detectShellMangledText as cliDetectShellMangledText,
  findShellMangledFields as cliFindShellMangledFields,
  formatShellMangledError as cliFormatShellMangledError,
  resolveTextOption,
} from "../cli/declare";
import {
  detectShellMangledText as serverDetectShellMangledText,
  findShellMangledFields as serverFindShellMangledFields,
  formatShellMangledError as serverFormatShellMangledError,
} from "../src/lib/shellExpansionGuard";
import worker from "../worker/index";
import { sha256Hex } from "../worker/lib/crypto";
import type { Env } from "../worker/types";

const PRODUCTION_REGRESSIONS = [
  {
    name: "heyintro-me#34/cmt_08b78aca60044bab exact body",
    text: `Got those three keys. X only shows the Consumer Key, Consumer Secret, and Bearer Token when you first create an app, and the Bearer Token is read-only for app requests so it cannot run ad campaigns.

To get the other two keys:
1. In [console.x.com](https://console.x.com), open your app's **User authentication settings** and make sure **OAuth 1.0a** is enabled with **Read and write** permissions.
2. Open **Keys and Tokens** -> **Authentication Tokens** and click **Generate** next to **Access Token and Secret**.
3. Add them to Vault as  and .

**One host update needed too:** Right now your X keys only allow , while the X Ads API lives on  (and media uploads use ). Please set the allowed hosts to , , and  on all four OAuth keys (, , , and ).

On my side, OAuth 1.0a signing is already built, tested, and published to the Vault package, and I am deploying it into Declare in a few minutes as soon as npm finishes publishing the update.`,
  },
  {
    name: "heyintro-me#34/cmt_127abdfa8aa54020 ($50 -> 0)",
    text: "Tap below once you have applied or received approval and I will wire up the API and launch the 0 Hebrew video test.",
  },
  {
    name: "heyintro-me#21/cmt_02069a91eb9e4ad1 (stripped backticks)",
    text: "I can add  support to  in Supergreen (same as ) so it never hits the rate limit.",
  },
  {
    name: "prompt2bot#12/cmt_aef388927b10465f ($50 -> 0)",
    text: "I will only ask to turn on the 0 search test once completed.",
  },
  {
    name: "supergreen#4/cmt_24854e6bb9bb4014 ($20/mo -> 0/mo)",
    text: 'The banner still says "0/mo + phone number" in production.',
  },
];

const ADDITIONAL_MANGLED_CASES = [
  { name: "single erased backtick mid-sentence", text: "Run  before merging." },
  { name: "erased backtick at end", text: "Set the key to ." },
  { name: "erased backtick after open paren", text: "Check ( is required) first." },
  { name: "empty parens after preposition", text: "Credentials are stored in () for now." },
  { name: "spaced empty parens", text: "Leave ( ) empty." },
  { name: "empty markdown link", text: "Open [](https://console.x.com) to continue." },
  { name: "bare $100 -> 00", text: "We set a budget of 00 for this experiment." },
  { name: "bare $1000 -> 000", text: "With a cap of 000 per month." },
  { name: "bare $5/mo -> /mo", text: "It costs only /mo after the trial." },
  { name: "bare $4.99 -> .99", text: "The starter plan costs .99 right now." },
];

const LEGITIMATE_CASES = [
  {
    name: "properly preserved backticks",
    text: "Add `X_ADS_ACCESS_TOKEN` and `X_ADS_ACCESS_TOKEN_SECRET`, and set allowed hosts to `ads-api.x.com`, `api.x.com`, and `upload.x.com`.",
  },
  {
    name: "double-backtick spans",
    text: "Use ``a`b`` for keys containing backticks.",
  },
  {
    name: "fenced code blocks with triple backticks and tildes",
    text: [
      "Example output:",
      "```",
      "hosts to , , and  on 00 .",
      "```",
      "~~~sh",
      "echo '  ' () /mo",
      "~~~",
    ].join("\n"),
  },
  {
    name: "markdown tables",
    text: "| Key  | Value  |\n| --- | --- |\n| Host  | ads-api.x.com  |",
  },
  {
    name: "horizontal rules",
    text: "Section one.\n\n---\n\n* * *\n\nSection two.",
  },
  {
    name: "list indentation and hard line breaks",
    text: "- Parent item\n  - Nested item  \n  Next line here",
  },
  {
    name: "two spaces after sentence-ending period",
    text: "Done.  Next step is verification.",
  },
  {
    name: "dotfiles and relative paths",
    text: "Edit .env and check .github/workflows/deploy.yml, then run ./build.sh.",
  },
  {
    name: "ellipses and decimals and dollar amounts",
    text: "Wait ... pricing is 0.99 or $4.99, $0/mo free tier, $10/day, $50 cap, $100 budget.",
  },
  {
    name: "legitimate zero counts and times and status codes",
    text: "Available for 0 users with had 0 errors, a 0% fee, a 0.5x lift, the 0-to-1 phase, the 0 to 1 journey, a 0 or 1 flag, at 10:00 returning HTTP 200.",
  },
  {
    name: "adjacent bold spans",
    text: "**24-hour Meta ad check:** **$9.08** spent across 1 campaign.",
  },
  {
    name: "markdown image with empty alt",
    text: "![](https://example.com/a.png)",
  },
  {
    name: "function calls",
    text: "Call main() before returning.",
  },
  {
    name: "Hebrew text",
    text: "מחפשים להכיר את האדם הנכון לעסק, בלי לרדוף אחרי אנשים בלינקדאין? זה חינמי לגמרי.",
  },
  {
    name: "redacted secrets",
    text: "Using key sk_live_**** from Vault.",
  },
];

describe("shellExpansionGuard detection & CLI/server parity", () => {
  for (const tc of PRODUCTION_REGRESSIONS) {
    it(`catches production regression: ${tc.name}`, () => {
      const serverMatches = serverDetectShellMangledText(tc.text);
      const cliMatches = cliDetectShellMangledText(tc.text);
      expect(serverMatches.length).toBeGreaterThan(0);
      expect(cliMatches).toEqual(serverMatches);
    });
  }

  for (const tc of ADDITIONAL_MANGLED_CASES) {
    it(`catches shell-mangle signature: ${tc.name}`, () => {
      const serverMatches = serverDetectShellMangledText(tc.text);
      const cliMatches = cliDetectShellMangledText(tc.text);
      expect(serverMatches.length).toBeGreaterThan(0);
      expect(cliMatches).toEqual(serverMatches);
    });
  }

  for (const tc of LEGITIMATE_CASES) {
    it(`allows legitimate Markdown/prose without false positives: ${tc.name}`, () => {
      const serverMatches = serverDetectShellMangledText(tc.text);
      const cliMatches = cliDetectShellMangledText(tc.text);
      expect(serverMatches).toEqual([]);
      expect(cliMatches).toEqual([]);
    });
  }

  it("formats identical error messages in CLI and server", () => {
    const fields = { body: PRODUCTION_REGRESSIONS[0].text };
    const serverFields = serverFindShellMangledFields(fields);
    const cliFields = cliFindShellMangledFields(fields);
    expect(cliFields).toEqual(serverFields);
    expect(
      cliFormatShellMangledError(cliFields, {
        commandHint: "dcl issue comment 34 --body-file - <<'EOF'",
      }),
    ).toBe(
      serverFormatShellMangledError(serverFields, {
        commandHint: "dcl issue comment 34 --body-file - <<'EOF'",
      }),
    );
  });
});

describe("CLI resolveTextOption", () => {
  it("reads stdin for --body-file -, --body -, and --body-stdin", () => {
    const stdinText = "Keep `X_ADS_ACCESS_TOKEN` and $50 intact.\n";
    expect(
      resolveTextOption({ "body-file": "-" }, "body", "body-file", {
        stdinKey: "body-stdin",
        readStdin: () => stdinText,
      }),
    ).toEqual({ value: stdinText, source: "stdin" });

    expect(
      resolveTextOption({ body: "-" }, "body", "body-file", {
        stdinKey: "body-stdin",
        readStdin: () => stdinText,
      }),
    ).toEqual({ value: stdinText, source: "stdin" });

    expect(
      resolveTextOption({ "body-stdin": true }, "body", "body-file", {
        stdinKey: "body-stdin",
        readStdin: () => stdinText,
      }),
    ).toEqual({ value: stdinText, source: "stdin" });
  });

  it("reads file path for --body-file <path>, inline for --body 'text', and none when omitted", () => {
    expect(
      resolveTextOption({ "body-file": "note.md" }, "body", "body-file", {
        readFile: (p) => `from:${p}`,
      }),
    ).toEqual({ value: "from:note.md", source: "file" });

    expect(
      resolveTextOption({ body: "inline text" }, "body", "body-file"),
    ).toEqual({ value: "inline text", source: "flag" });

    expect(resolveTextOption({}, "body", "body-file")).toEqual({
      value: undefined,
      source: "none",
    });
  });
});

const createGuardMockD1 = () => {
  const AGENT_TOKEN = "dcl_guard_agent_token";
  const HUMAN_TOKEN = "dcl_guard_human_token";
  const PROJECT_ID = "prj_guard";
  const writes: string[] = [];

  const projectRow = {
    id: PROJECT_ID,
    slug: "guard-test",
    name: "Guard Test",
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

  const issueRow = {
    id: "iss_1",
    project_id: PROJECT_ID,
    number: 1,
    title: "Existing issue",
    body: "Existing body",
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
  };

  const docRows = [
    {
      id: "doc_1",
      project_id: PROJECT_ID,
      version: 1,
      content: "# Guard Test\n\nValid doc.",
      commit_message: "Init",
      author: "claire",
      reason: "Init",
      issue_number: null,
      created_at: 1000,
    },
  ];

  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            async first() {
              if (sql.includes("FROM api_tokens")) {
                const hash = String(args[0]);
                const agentHash = await sha256Hex(AGENT_TOKEN);
                const humanHash = await sha256Hex(HUMAN_TOKEN);
                if (hash === agentHash) {
                  return {
                    id: "tok_agent",
                    user_email: "owner@example.com",
                    project_id: PROJECT_ID,
                    name: "Agent CLI",
                    scope: "agent",
                    token_hash: agentHash,
                    token_prefix: AGENT_TOKEN.slice(0, 12),
                    last_used_at: null,
                    created_at: 1000,
                    revoked_at: null,
                  };
                }
                if (hash === humanHash) {
                  return {
                    id: "tok_human",
                    user_email: "owner@example.com",
                    project_id: PROJECT_ID,
                    name: "Human CLI",
                    scope: "human",
                    token_hash: humanHash,
                    token_prefix: HUMAN_TOKEN.slice(0, 12),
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
              if (sql.includes("SUM(CASE WHEN status = 'open'")) {
                return { open_total: 1, open_human: 0 };
              }
              if (sql.includes("FROM issues WHERE project_id = ? AND number = ?")) {
                return Number(args[1]) === 1 ? issueRow : null;
              }
              if (sql.includes("FROM issues WHERE project_id = ? AND id = ?")) {
                return args[1] === "iss_1" || writes.includes("issue")
                  ? issueRow
                  : null;
              }
              if (sql.includes("INSERT INTO issues")) {
                writes.push("issue");
                return { number: 2 };
              }
              if (
                sql.includes("FROM doc_versions WHERE project_id = ? ORDER BY version DESC LIMIT 1")
              ) {
                return docRows[docRows.length - 1];
              }
              if (sql.includes("INSERT INTO doc_versions")) {
                writes.push("doc");
                return { version: docRows.length + 1 };
              }
              return null;
            },
            async all() {
              return { results: [] };
            },
            async run() {
              const trimmed = sql.trim();
              if (/^(INSERT|UPDATE|DELETE)\b/i.test(trimmed) && !sql.includes("api_tokens")) {
                writes.push(trimmed.slice(0, 40));
              }
              return { success: true, meta: { changes: 1 } };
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
          return { success: true, meta: { changes: 1 } };
        },
      };
    },
  } as unknown as D1Database;

  const env = { DB: db, VAULT_SECRET: "test-secret" } as unknown as Env;
  const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;

  const call = (path: string, body: Record<string, unknown>, token = AGENT_TOKEN) =>
    worker.fetch(
      new Request(`https://declare.example.com${path}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      }),
      env,
      ctx,
    );

  return { writes, call, PROJECT_ID, AGENT_TOKEN, HUMAN_TOKEN };
};

describe("server-side shell-expansion guard", () => {
  const mangledBody = "Add them to Vault as  and .";

  it("rejects mangled agent actions with HTTP 400 shell_mangled_text and performs zero writes, unless allowSuspiciousFormatting is true", async () => {
    const cases: Array<{
      action: string;
      payload: Record<string, unknown>;
      allowPayload: Record<string, unknown>;
    }> = [
      {
        action: "open_issue",
        payload: { title: "Vault setup", body: mangledBody, assigneeType: "human" },
        allowPayload: {
          title: "Vault setup",
          body: mangledBody,
          assigneeType: "human",
          allowSuspiciousFormatting: true,
        },
      },
      {
        action: "comment_issue",
        payload: { issueId: "1", body: mangledBody },
        allowPayload: {
          issueId: "1",
          body: mangledBody,
          allowSuspiciousFormatting: true,
        },
      },
      {
        action: "close_issue",
        payload: {
          issueId: "1",
          summary: mangledBody,
          closureReceipt: "https://example.com/pr/1",
        },
        allowPayload: {
          issueId: "1",
          summary: mangledBody,
          closureReceipt: "https://example.com/pr/1",
          allowSuspiciousFormatting: true,
        },
      },
      {
        action: "post_highlight",
        payload: { title: "Update", tldr: "Launch the 0 Hebrew video test now." },
        allowPayload: {
          title: "Update",
          tldr: "Launch the 0 Hebrew video test now.",
          allowSuspiciousFormatting: true,
        },
      },
      {
        action: "update_document",
        payload: {
          content: "# Guard Test\n\nUpdated body.",
          summary: mangledBody,
          reason: "Test",
        },
        allowPayload: {
          content: "# Guard Test\n\nUpdated body.",
          summary: mangledBody,
          reason: "Test",
          allowSuspiciousFormatting: true,
        },
      },
      {
        action: "finish_cycle",
        payload: { summary: "Launch the 0 Hebrew video test." },
        allowPayload: {
          summary: "Launch the 0 Hebrew video test.",
          allowSuspiciousFormatting: true,
        },
      },
    ];

    for (const tc of cases) {
      const mock = createGuardMockD1();
      const rejected = await mock.call(
        `/api/projects/${mock.PROJECT_ID}/agent/${tc.action}`,
        tc.payload,
      );
      expect(rejected.status, `${tc.action} should return 400`).toBe(400);
      const errJson = (await rejected.json()) as {
        ok: boolean;
        code: string;
        error: string;
      };
      expect(errJson.ok).toBe(false);
      expect(errJson.code).toBe("shell_mangled_text");
      expect(errJson.error).toContain("--body-file");
      expect(mock.writes).toEqual([]);

      const allowed = await mock.call(
        `/api/projects/${mock.PROJECT_ID}/agent/${tc.action}`,
        tc.allowPayload,
      );
      expect(allowed.status, `${tc.action} with override should succeed`).toBe(200);
      expect(mock.writes.length).toBeGreaterThan(0);
    }
  });

  it("enforces guard on POST /api/projects/:id/highlights for agent tokens only", async () => {
    const mock = createGuardMockD1();
    const mangledTldr = "Hosts must allow , , and  now.";

    const rejected = await mock.call(
      `/api/projects/${mock.PROJECT_ID}/highlights`,
      { tldr: mangledTldr },
      mock.AGENT_TOKEN,
    );
    expect(rejected.status).toBe(400);
    const rejData = (await rejected.json()) as { code: string };
    expect(rejData.code).toBe("shell_mangled_text");
    expect(mock.writes).toEqual([]);

    const agentAllowed = await mock.call(
      `/api/projects/${mock.PROJECT_ID}/highlights`,
      { tldr: mangledTldr, allowSuspiciousFormatting: true },
      mock.AGENT_TOKEN,
    );
    expect(agentAllowed.status).toBe(201);

    const humanAllowed = await mock.call(
      `/api/projects/${mock.PROJECT_ID}/highlights`,
      { tldr: mangledTldr },
      mock.HUMAN_TOKEN,
    );
    expect(humanAllowed.status).toBe(201);
  });

  it("does not check full document content on update_document", async () => {
    const mock = createGuardMockD1();
    const res = await mock.call(
      `/api/projects/${mock.PROJECT_ID}/agent/update_document`,
      {
        content: "# Doc\n\nHosts:  and , , and .",
        summary: "Clean summary",
        reason: "Clean reason",
      },
    );
    expect(res.status).toBe(200);
  });
});
