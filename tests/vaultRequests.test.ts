import { describe, expect, it } from "vitest";
import {
  findLatestVaultRequestsTarget,
  isVaultRequestSatisfied,
  sanitizeIssueVaultRequests,
} from "../src/lib/vaultRequests";
import { addIssueComment, reassignIssue } from "../worker/lib/store";
import type { Issue, VaultSecret } from "../src/types";

describe("vaultRequests sanitizer & satisfaction", () => {
  it("sanitizes secret, host update, and oauth preset requests while blocking unsafe URLs", () => {
    const result = sanitizeIssueVaultRequests([
      {
        kind: "secret",
        name: " stripe key! ",
        hosts: ["https://api.stripe.com/v1", "API.STRIPE.COM"],
        description: "  Restricted key  ",
      },
      {
        kind: "secret",
        name: "stripe_key",
        hosts: ["evil.com"],
      },
      {
        kind: "hosts",
        secretName: "X_ADS_BEARER_TOKEN",
        addHosts: ["ads-api.x.com"],
      },
      {
        kind: "hosts",
        secretName: "x_ads_bearer_token",
        addHosts: ["upload.x.com", "ADS-API.X.COM"],
      },
      {
        kind: "oauth",
        provider: "x",
        name: "X_OAUTH",
        label: "X Ads",
      },
      {
        kind: "oauth",
        name: "BAD_HTTP",
        authorizeUrl: "http://example.com/auth",
        tokenUrl: "https://example.com/token",
      },
      {
        kind: "oauth",
        name: "BAD_LOCAL",
        authorizeUrl: "https://127.0.0.1/auth",
        tokenUrl: "https://example.com/token",
      },
    ]);

    expect(result).toEqual([
      {
        kind: "secret",
        name: "stripe_key",
        hosts: ["api.stripe.com"],
        description: "Restricted key",
      },
      {
        kind: "hosts",
        secretName: "X_ADS_BEARER_TOKEN",
        addHosts: ["ads-api.x.com", "upload.x.com"],
      },
      {
        kind: "oauth",
        name: "X_OAUTH",
        provider: "x",
        label: "X Ads",
        authorizeUrl: "https://x.com/i/oauth2/authorize",
        tokenUrl: "https://api.x.com/2/oauth2/token",
        scopes: ["ads.read", "ads.write", "media", "offline.access"],
        hosts: ["ads-api.x.com", "api.x.com", "upload.x.com"],
        requireClientSecret: false,
        usePkce: true,
        tokenAuthMethod: "auto",
      },
    ]);
  });

  it("caps vault requests at 8 items", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      kind: "secret",
      name: `KEY_${i}`,
      hosts: ["api.example.com"],
    }));
    const res = sanitizeIssueVaultRequests(many);
    expect(res).toHaveLength(8);
  });

  it("evaluates satisfaction including wildcards and OAuth errors", () => {
    const secrets: VaultSecret[] = [
      {
        id: "sec_1",
        projectId: "prj_1",
        name: "X_KEY",
        hosts: ["*.x.com"],
        hint: "x…1",
        kind: "static",
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "sec_2",
        projectId: "prj_1",
        name: "X_OAUTH",
        hosts: ["ads-api.x.com", "api.x.com"],
        hint: "oa…2",
        kind: "oauth2",
        oauth: {
          provider: "x",
          authorizeUrl: "https://x.com/i/oauth2/authorize",
          tokenUrl: "https://api.x.com/2/oauth2/token",
          clientId: "cid",
          scopes: ["ads.read"],
          tokenAuthMethod: "auto",
          usePkce: true,
          hasRefreshToken: true,
          hasClientSecret: false,
          expiresAt: 9999999999999,
          lastRefreshedAt: 1,
          lastRefreshError: null,
        },
        createdAt: 1,
        updatedAt: 1,
      },
    ];

    expect(
      isVaultRequestSatisfied(
        { kind: "secret", name: "X_KEY", hosts: ["ads-api.x.com"] },
        secrets,
      ),
    ).toBe(true);
    expect(
      isVaultRequestSatisfied(
        { kind: "hosts", secretName: "X_OAUTH", addHosts: ["upload.x.com"] },
        secrets,
      ),
    ).toBe(false);
    expect(
      isVaultRequestSatisfied(
        {
          kind: "oauth",
          name: "X_OAUTH",
          authorizeUrl: "https://x.com/i/oauth2/authorize",
          tokenUrl: "https://api.x.com/2/oauth2/token",
          scopes: [],
          hosts: ["ads-api.x.com"],
        },
        secrets,
      ),
    ).toBe(true);

    const brokenOAuth: VaultSecret = {
      ...secrets[1],
      oauth: { ...secrets[1].oauth!, lastRefreshError: "invalid_grant" },
    };
    expect(
      isVaultRequestSatisfied(
        {
          kind: "oauth",
          name: "X_OAUTH",
          authorizeUrl: "https://x.com/i/oauth2/authorize",
          tokenUrl: "https://api.x.com/2/oauth2/token",
          scopes: [],
          hosts: ["ads-api.x.com"],
        },
        [brokenOAuth],
      ),
    ).toBe(false);
  });

  it("finds latest vaultRequests target in issue thread", () => {
    const req = { kind: "secret" as const, name: "K", hosts: ["api.x.com"] };
    const issue = {
      vaultRequests: [req],
      comments: [
        { id: "cmt_1", vaultRequests: null },
        { id: "cmt_2", vaultRequests: [req] },
      ],
    };
    expect(findLatestVaultRequestsTarget(issue)).toBe("cmt_2");
    expect(findLatestVaultRequestsTarget({ vaultRequests: [req], comments: [] })).toBe(
      "issue",
    );
  });
});

describe("issue auto-handoff guardrail & reassignIssue", () => {
  const createIssueDb = () => {
    const projectRow = {
      id: "prj_1",
      slug: "alpha",
      name: "Alpha",
      owner_email: "owner@example.com",
      status: "active",
      repo_slug: null,
      github_webhook_secret: "whsec",
      claire_bot_id: null,
      claire_chat_link: null,
      claire_conversations_link: null,
      claire_view_chat_group_id: null,
      max_open_issues: 30,
      max_human_issues: 3,
      created_at: 1000,
      updated_at: 1000,
    };

    const issueRow: Record<string, unknown> = {
      id: "iss_1",
      project_id: "prj_1",
      number: 1,
      title: "Test",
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
      vault_requests_json: null,
      closure_receipt: null,
      last_checked_at: null,
      next_wake_at: null,
      created_at: 1000,
      updated_at: 1000,
      closed_at: null,
    };

    const comments: Array<Record<string, unknown>> = [];
    const events: Array<{ action: string }> = [];

    const db = {
      prepare(sql: string) {
        return {
          bind(...args: unknown[]) {
            return {
              async first() {
                if (sql.includes("FROM projects WHERE id = ? OR slug = ?")) {
                  return projectRow;
                }
                if (sql.includes("FROM issues WHERE project_id = ? AND id = ?")) {
                  return args[1] === "iss_1" ? { ...issueRow } : null;
                }
                return null;
              },
              async all() {
                if (sql.includes("FROM issue_comments WHERE issue_id = ?")) {
                  return { results: comments };
                }
                return { results: [] };
              },
              async run() {
                if (sql.includes("INSERT INTO issue_comments")) {
                  comments.push({
                    id: args[0],
                    issue_id: args[1],
                    project_id: args[2],
                    author: args[3],
                    body: args[4],
                    receipt: args[5],
                    proposed_doc_edit: args[6],
                    actions_json: args[7],
                    created_at: args[8],
                    vault_requests_json: args[9],
                  });
                } else if (sql.includes("UPDATE issues")) {
                  if (sql.includes("tag_label = ?")) {
                    issueRow.assignee_type = args[0];
                    issueRow.assignee_label = args[1];
                    issueRow.next_wake_at = args[2];
                  } else {
                    issueRow.assignee_type = args[0];
                    issueRow.assignee_label = args[1];
                    issueRow.next_wake_at = args[2];
                  }
                } else if (sql.includes("INSERT INTO events")) {
                  events.push({ action: String(args[4]) });
                }
                return { success: true, meta: { changes: 1 } };
              },
            };
          },
        };
      },
    } as unknown as D1Database;

    return { db, issueRow, comments, events };
  };

  it("auto-reassigns bot issue to human when agent attaches actions or vaultRequests", async () => {
    const { db, comments } = createIssueDb();
    const res = await addIssueComment(db, {
      projectId: "prj_1",
      issueId: "iss_1",
      author: "claire",
      body: "Please connect X Ads below.",
      vaultRequests: [{ kind: "oauth", provider: "x", name: "X_OAUTH" }],
    });
    expect(res.issue.assigneeType).toBe("human");
    expect(res.issue.assigneeLabel).toBe("owner@example.com");
    expect(comments).toHaveLength(1);
  });

  it("reassigns issue without creating a filler comment", async () => {
    const { db, comments, events } = createIssueDb();
    const res = await reassignIssue(db, {
      projectId: "prj_1",
      issueId: "iss_1",
      actor: "claire",
      reassignTo: "human",
    });
    expect(res.issue.assigneeType).toBe("human");
    expect(res.issue.assigneeLabel).toBe("owner@example.com");
    expect(comments).toHaveLength(0);
    expect(events.some((e) => e.action === "issue.assigned")).toBe(true);
  });
});
