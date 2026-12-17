import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  appendSuggestedHost,
  inferHostsFromSecretName,
  inferHostsFromSecretValue,
  inferHostsFromSiblingSecrets,
  inferVaultHostSuggestion,
  isLikelyWebhookSecretName,
  parseVaultHosts,
} from "../src/lib/vaultHosts";
import { encryptSecretValue, sha256Hex } from "../worker/lib/crypto";
import {
  normalizeSecretHosts,
  updateVaultSecretHosts,
} from "../worker/lib/store";
import worker from "../worker/index";
import type { Env } from "../worker/types";

const SKILL_MD = readFileSync(
  resolve(process.cwd(), "skills/declare/SKILL.md"),
  "utf8",
);

describe("inferHostsFromSecretValue", () => {
  it("detects common provider prefixes and suggests expected hosts", () => {
    expect(inferHostsFromSecretValue("github_pat_11ABC_example")).toEqual({
      provider: "GitHub",
      hosts: ["api.github.com", "github.com"],
    });
    expect(inferHostsFromSecretValue("ghp_1234567890abcdef")).toEqual({
      provider: "GitHub",
      hosts: ["api.github.com", "github.com"],
    });
    expect(inferHostsFromSecretValue("cfat_abcdef123456")).toEqual({
      provider: "Cloudflare",
      hosts: ["api.cloudflare.com"],
    });
    expect(inferHostsFromSecretValue("phx_abcdef123456")).toEqual({
      provider: "PostHog",
      hosts: ["us.posthog.com", "eu.posthog.com"],
    });
    expect(inferHostsFromSecretValue("rk_live_abcdef123456")).toEqual({
      provider: "Stripe",
      hosts: ["api.stripe.com"],
    });
    expect(inferHostsFromSecretValue("sk-ant-api03-abcdef")).toEqual({
      provider: "Anthropic",
      hosts: ["api.anthropic.com"],
    });
    expect(inferHostsFromSecretValue("sk-proj-abcdef123456")).toEqual({
      provider: "OpenAI",
      hosts: ["api.openai.com"],
    });
    expect(inferHostsFromSecretValue("sk-or-v1-abcdef123456")).toEqual({
      provider: "OpenRouter",
      hosts: ["openrouter.ai"],
    });
    expect(
      inferHostsFromSecretValue("AIzaSyDummyKeyValue1234567890"),
    ).toEqual({
      provider: "Google / Gemini",
      hosts: ["generativelanguage.googleapis.com"],
    });
    expect(inferHostsFromSecretValue("glpat-abc123def456")).toEqual({
      provider: "GitLab",
      hosts: ["gitlab.com"],
    });
    expect(inferHostsFromSecretValue("xoxb-1234-5678-abcdef")).toEqual({
      provider: "Slack",
      hosts: ["slack.com"],
    });
    expect(inferHostsFromSecretValue("lin_api_abcdef123456")).toEqual({
      provider: "Linear",
      hosts: ["api.linear.app"],
    });
    expect(
      inferHostsFromSecretValue("st.abc1234567.xyz987654321"),
    ).toEqual({
      provider: "Infisical",
      hosts: ["us.infisical.com", "app.infisical.com", "eu.infisical.com"],
    });
    expect(
      inferHostsFromSecretValue("EAA1234567890abcdef1234567890abcdef"),
    ).toEqual({
      provider: "Meta / Facebook",
      hosts: ["graph.facebook.com"],
    });
    expect(
      inferHostsFromSecretValue("AAAAAAAAAAAAAAAAAAAAABBBBBBCCCCCCDDDDDD"),
    ).toEqual({
      provider: "X / Twitter",
      hosts: ["api.x.com", "ads-api.x.com", "upload.x.com"],
    });
  });

  it("ignores empty, unknown, or too-short ambiguous strings", () => {
    expect(inferHostsFromSecretValue("")).toBeNull();
    expect(inferHostsFromSecretValue("   ")).toBeNull();
    expect(inferHostsFromSecretValue("random-secret-value")).toBeNull();
    expect(inferHostsFromSecretValue("sk-short")).toBeNull();
    expect(inferHostsFromSecretValue("re_short")).toBeNull();
    expect(inferHostsFromSecretValue("SG.short")).toBeNull();
    expect(inferHostsFromSecretValue("st.short")).toBeNull();
    expect(inferHostsFromSecretValue("EAAshort")).toBeNull();
  });

  it("trims surrounding whitespace before matching", () => {
    expect(inferHostsFromSecretValue("  github_pat_abc  ")).toEqual({
      provider: "GitHub",
      hosts: ["api.github.com", "github.com"],
    });
  });
});

describe("parseVaultHosts and appendSuggestedHost", () => {
  it("parses comma and whitespace separated hosts", () => {
    expect(parseVaultHosts("api.github.com, us.posthog.com  api.stripe.com")).toEqual([
      "api.github.com",
      "us.posthog.com",
      "api.stripe.com",
    ]);
  });

  it("appends suggested hosts without case-insensitive duplicates", () => {
    expect(appendSuggestedHost("", "api.github.com")).toBe("api.github.com");
    expect(appendSuggestedHost("us.posthog.com", "eu.posthog.com")).toBe(
      "us.posthog.com, eu.posthog.com",
    );
    expect(appendSuggestedHost("API.GITHUB.COM", "api.github.com")).toBe(
      "API.GITHUB.COM",
    );
  });

  it("normalizes and deduplicates hosts on the server", () => {
    expect(
      normalizeSecretHosts([
        "https://api.github.com/repos",
        " github.com ",
        "API.GITHUB.COM",
        "",
      ]),
    ).toEqual(["api.github.com", "github.com"]);
  });
});

describe("declare skill Vault widget & webhook guidance", () => {
  it("documents Vault secrets for live Safescript widgets and hosted webhooks", () => {
    expect(SKILL_MD).toContain("Live Safescript widgets");
    expect(SKILL_MD).toContain("Vault");
    expect(SKILL_MD).toContain("dcl webhook create");
  });
});

describe("updateVaultSecretHosts & PATCH /api/projects/:id/secrets/:secretId", () => {
  const createSecretMockDb = async (opts?: {
    projectStatus?: string;
    initialHosts?: string[];
  }) => {
    const masterSecret = "test-vault-master-secret";
    const plaintext = "github_pat_test_value_1234567890";
    const encrypted = await encryptSecretValue(masterSecret, plaintext);
    const sessionToken = "tok_vault_edit_test";
    const sessionHash = await sha256Hex(sessionToken);

    const projectRow = {
      id: "prj_alpha",
      slug: "alpha",
      name: "Alpha",
      owner_email: "owner@example.com",
      status: opts?.projectStatus ?? "active",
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

    const secretRow = {
      id: "sec_gh",
      project_id: "prj_alpha",
      name: "GITHUB_TOKEN",
      encrypted_value: encrypted,
      hosts_json: JSON.stringify(opts?.initialHosts ?? ["api.github.com"]),
      hint: "gith…7890",
      created_at: 1000,
      updated_at: 1000,
    };

    const events: Array<{ action: string; summary: string }> = [];

    const db = {
      prepare(sql: string) {
        return {
          bind(...args: unknown[]) {
            return {
              async first() {
                if (sql.includes("FROM auth_sessions WHERE token_hash = ?")) {
                  if (String(args[0]) === sessionHash) {
                    return {
                      token_hash: sessionHash,
                      email: "owner@example.com",
                      expires_at: Date.now() + 60_000,
                    };
                  }
                  return null;
                }
                if (sql.includes("FROM projects WHERE id = ? OR slug = ?")) {
                  const key = String(args[0]);
                  if (key === projectRow.id || key === projectRow.slug) {
                    return projectRow;
                  }
                  return null;
                }
                if (
                  sql.includes(
                    "SELECT role FROM project_members WHERE project_id = ? AND lower(email) = ?",
                  )
                ) {
                  return { role: "admin" };
                }
                if (
                  sql.includes("FROM project_secrets WHERE id = ? AND project_id = ?")
                ) {
                  if (args[0] === secretRow.id && args[1] === secretRow.project_id) {
                    return { ...secretRow };
                  }
                  return null;
                }
                if (sql.includes("FROM project_secrets WHERE id = ?")) {
                  if (args[0] === secretRow.id) {
                    return { ...secretRow };
                  }
                  return null;
                }
                return null;
              },
              async run() {
                if (sql.includes("UPDATE project_secrets SET hosts_json = ?")) {
                  secretRow.hosts_json = String(args[0]);
                  secretRow.updated_at = Number(args[1]);
                } else if (sql.includes("INSERT INTO events")) {
                  events.push({
                    action: String(args[4]),
                    summary: String(args[5]),
                  });
                }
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

    return { db, masterSecret, plaintext, sessionToken, secretRow, events };
  };

  it("updates hosts, decrypts stored value for Claire re-sync, and skips no-op updates", async () => {
    const { db, masterSecret, plaintext, secretRow, events } =
      await createSecretMockDb();

    const unchanged = await updateVaultSecretHosts(db, masterSecret, {
      projectId: "prj_alpha",
      secretId: "sec_gh",
      actorEmail: "owner@example.com",
      hosts: ["api.github.com"],
    });
    expect(unchanged.changed).toBe(false);
    expect(unchanged.event).toBeNull();
    expect(unchanged.value).toBe(plaintext);
    expect(events).toHaveLength(0);

    const updated = await updateVaultSecretHosts(db, masterSecret, {
      projectId: "prj_alpha",
      secretId: "sec_gh",
      actorEmail: "owner@example.com",
      hosts: ["https://api.github.com/", "github.com", "GITHUB.COM"],
    });
    expect(updated.changed).toBe(true);
    expect(updated.value).toBe(plaintext);
    expect(updated.secret.hosts).toEqual(["api.github.com", "github.com"]);
    expect(JSON.parse(secretRow.hosts_json)).toEqual([
      "api.github.com",
      "github.com",
    ]);
    expect(events).toHaveLength(1);
    expect(events[0].action).toBe("secret.updated");
  });

  it("exposes PATCH /api/projects/:id/secrets/:secretId without leaking plaintext", async () => {
    const { db, masterSecret, plaintext, sessionToken } =
      await createSecretMockDb();
    const env = {
      DB: db,
      AUTH_SECRET: masterSecret,
      VAULT_ENCRYPTION_KEY: masterSecret,
      TOOL_SECRET: "tool",
    } as unknown as Env;

    const res = await worker.fetch(
      new Request("https://declare.example.com/api/projects/prj_alpha/secrets/sec_gh", {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          cookie: `declare_session=${sessionToken}`,
        },
        body: JSON.stringify({ hosts: ["api.github.com", "github.com"] }),
      }),
      env,
      { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
    );

    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(plaintext);
    const json = JSON.parse(text) as {
      secret: { hosts: string[] };
      changed: boolean;
    };
    expect(json.changed).toBe(true);
    expect(json.secret.hosts).toEqual(["api.github.com", "github.com"]);
  });

  it("rejects PATCH on killed projects", async () => {
    const { db, masterSecret, sessionToken } = await createSecretMockDb({
      projectStatus: "killed",
    });
    const env = {
      DB: db,
      AUTH_SECRET: masterSecret,
      VAULT_ENCRYPTION_KEY: masterSecret,
      TOOL_SECRET: "tool",
    } as unknown as Env;

    const res = await worker.fetch(
      new Request("https://declare.example.com/api/projects/prj_alpha/secrets/sec_gh", {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          cookie: `declare_session=${sessionToken}`,
        },
        body: JSON.stringify({ hosts: ["api.github.com", "github.com"] }),
      }),
      env,
      { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
    );

    expect(res.status).toBe(400);
  });
});

describe("name and sibling Vault host inference", () => {
  it("recognizes provider names and excludes webhook signing secrets", () => {
    expect(inferHostsFromSecretName("X_ADS_CONSUMER_KEY")).toEqual({
      provider: "X Ads",
      hosts: ["ads-api.x.com", "api.x.com", "upload.x.com"],
    });
    expect(inferHostsFromSecretName("X_BEARER_TOKEN")).toEqual({
      provider: "X / Twitter",
      hosts: ["api.x.com", "ads-api.x.com", "upload.x.com"],
    });
    expect(inferHostsFromSecretName("STRIPE_RESTRICTED_KEY")).toEqual({
      provider: "Stripe",
      hosts: ["api.stripe.com"],
    });
    expect(inferHostsFromSecretName("VIEW_CHAT_TOKEN")).toEqual({
      provider: "View Chat",
      hosts: ["api.view-chat.com"],
    });
    expect(inferHostsFromSecretName("SUPERGREEN_TWITTER_TOKEN")).toEqual({
      provider: "Supergreen",
      hosts: ["api.supergreen.cc"],
    });
    expect(isLikelyWebhookSecretName("GITHUB_WEBHOOK_SECRET")).toBe(true);
    expect(inferHostsFromSecretName("GITHUB_WEBHOOK_SECRET")).toBeNull();
  });

  it("infers hosts from sibling secrets with longest shared prefix and rejects generic prefixes", () => {
    const existing = [
      { name: "X_ADS_CONSUMER_KEY", hosts: ["ads-api.x.com", "api.x.com"] },
      { name: "API_FOO_KEY", hosts: ["foo.example.com"] },
      { name: "EMPTY_SERVICE_KEY", hosts: [] },
    ];
    expect(inferHostsFromSiblingSecrets("X_ADS_CLIENT_SECRET", existing)).toEqual({
      provider: "X_ADS_CONSUMER_KEY",
      hosts: ["ads-api.x.com", "api.x.com"],
    });
    expect(inferHostsFromSiblingSecrets("X_ADS_CONSUMER_KEY", existing)).toBeNull();
    expect(inferHostsFromSiblingSecrets("API_BAR_KEY", existing)).toBeNull();
    expect(inferHostsFromSiblingSecrets("EMPTY_SERVICE_SECRET", existing)).toBeNull();
  });

  it("prioritizes sibling -> value -> name in inferVaultHostSuggestion", () => {
    const existing = [
      { name: "CUSTOM_CRM_KEY", hosts: ["crm.example.com"] },
    ];
    expect(
      inferVaultHostSuggestion({
        name: "CUSTOM_CRM_SECRET",
        value: "ghp_1234567890abcdef",
        existingSecrets: existing,
      }),
    ).toEqual({
      provider: "CUSTOM_CRM_KEY",
      hosts: ["crm.example.com"],
      source: "sibling",
    });
    expect(
      inferVaultHostSuggestion({
        name: "STRIPE_SOMETHING",
        value: "phx_1234567890abcdef",
        existingSecrets: [],
      }),
    ).toEqual({
      provider: "PostHog",
      hosts: ["us.posthog.com", "eu.posthog.com"],
      source: "value",
    });
    expect(
      inferVaultHostSuggestion({
        name: "CLOUDFLARE_API_TOKEN",
        value: "opaque-value",
        existingSecrets: [],
      }),
    ).toEqual({
      provider: "Cloudflare",
      hosts: ["api.cloudflare.com"],
      source: "name",
    });
  });
});

describe("POST /api/projects/:id/secrets/batch", () => {
  it("saves multiple secrets, merges host updates, posts one issue reply, and fires one wake", async () => {
    const masterSecret = "test-vault-batch-secret";
    const sessionToken = "tok_batch_test";
    const sessionHash = await sha256Hex(sessionToken);
    const existingEnc = await encryptSecretValue(masterSecret, "bearer-secret-val");

    const projectRow = {
      id: "prj_alpha",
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

    const secretsMap = new Map<string, Record<string, unknown>>([
      [
        "X_ADS_BEARER_TOKEN",
        {
          id: "sec_bearer",
          project_id: "prj_alpha",
          name: "X_ADS_BEARER_TOKEN",
          encrypted_value: existingEnc,
          hosts_json: JSON.stringify(["api.x.com"]),
          hint: "bear…-val",
          secret_kind: "static",
          oauth_meta_json: null,
          encrypted_oauth_json: null,
          created_at: 1000,
          updated_at: 1000,
        },
      ],
    ]);

    const issueRow: Record<string, unknown> = {
      id: "iss_34",
      project_id: "prj_alpha",
      number: 34,
      title: "Connect X Ads",
      body: "Need keys",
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
      updated_at: 1000,
      closed_at: null,
    };

    const comments: Array<Record<string, unknown>> = [];
    const wakeEvents: Array<{ kind: string; summary: string }> = [];

    const db = {
      prepare(sql: string) {
        return {
          bind(...args: unknown[]) {
            return {
              async first() {
                if (sql.includes("FROM auth_sessions WHERE token_hash = ?")) {
                  return String(args[0]) === sessionHash
                    ? {
                        token_hash: sessionHash,
                        email: "owner@example.com",
                        expires_at: Date.now() + 60_000,
                      }
                    : null;
                }
                if (sql.includes("FROM projects WHERE id = ? OR slug = ?")) {
                  return projectRow;
                }
                if (sql.includes("SELECT role FROM project_members")) {
                  return { role: "admin" };
                }
                if (sql.includes("SELECT id FROM project_secrets WHERE project_id = ? AND name = ?")) {
                  const found = secretsMap.get(String(args[1]));
                  return found ? { id: found.id } : null;
                }
                if (sql.includes("FROM project_secrets WHERE id = ? AND project_id = ?")) {
                  for (const s of secretsMap.values()) {
                    if (s.id === args[0] && s.project_id === args[1]) return { ...s };
                  }
                  return null;
                }
                if (sql.includes("FROM project_secrets WHERE id = ?")) {
                  for (const s of secretsMap.values()) {
                    if (s.id === args[0]) return { ...s };
                  }
                  return null;
                }
                if (sql.includes("FROM issues WHERE project_id = ? AND id = ?") || sql.includes("FROM issues WHERE project_id = ? AND number = ?")) {
                  if (String(args[1]) === "iss_34" || Number(args[1]) === 34) {
                    return { ...issueRow };
                  }
                  return null;
                }
                if (sql.includes("INSERT INTO wake_events")) {
                  const evt = {
                    id: wakeEvents.length + 1,
                    project_id: args[0],
                    kind: String(args[1]),
                    actor: String(args[2]),
                    summary: String(args[3]),
                    payload_json: args[4],
                    cause_event_id: args[5],
                    created_at: args[6],
                  };
                  wakeEvents.push({ kind: evt.kind, summary: evt.summary });
                  return evt;
                }
                return null;
              },
              async all() {
                if (sql.includes("FROM project_secrets WHERE project_id = ?")) {
                  return { results: Array.from(secretsMap.values()) };
                }
                if (sql.includes("FROM issue_comments WHERE issue_id = ?")) {
                  return { results: comments };
                }
                return { results: [] };
              },
              async run() {
                if (sql.includes("INSERT INTO project_secrets")) {
                  const row = {
                    id: String(args[0]),
                    project_id: String(args[1]),
                    name: String(args[2]),
                    encrypted_value: String(args[3]),
                    hosts_json: String(args[4]),
                    hint: String(args[5]),
                    secret_kind: "static",
                    oauth_meta_json: null,
                    encrypted_oauth_json: null,
                    created_at: Number(args[6]),
                    updated_at: Number(args[7]),
                  };
                  secretsMap.set(row.name, row);
                } else if (sql.includes("UPDATE project_secrets SET hosts_json = ?")) {
                  for (const s of secretsMap.values()) {
                    if (s.id === args[2]) {
                      s.hosts_json = String(args[0]);
                      s.updated_at = Number(args[1]);
                    }
                  }
                } else if (sql.includes("INSERT INTO issue_comments")) {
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
                  issueRow.assignee_type = args[0];
                  issueRow.assignee_label = args[1];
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
      AUTH_SECRET: masterSecret,
      VAULT_ENCRYPTION_KEY: masterSecret,
      TOOL_SECRET: "tool",
    } as unknown as Env;

    const secretA = "super-secret-consumer-key";
    const secretB = "super-secret-consumer-secret";
    const res = await worker.fetch(
      new Request("https://declare.example.com/api/projects/prj_alpha/secrets/batch", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `declare_session=${sessionToken}`,
        },
        body: JSON.stringify({
          issueId: "iss_34",
          secrets: [
            { name: "X_ADS_CONSUMER_KEY", value: secretA, hosts: ["ads-api.x.com"] },
            { name: "X_ADS_CONSUMER_SECRET", value: secretB, hosts: ["ads-api.x.com"] },
          ],
          hostUpdates: [
            { secretName: "X_ADS_BEARER_TOKEN", addHosts: ["ads-api.x.com", "API.X.COM"] },
          ],
        }),
      }),
      env,
      { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
    );

    expect(res.status).toBe(200);
    const bodyText = await res.text();
    expect(bodyText).not.toContain(secretA);
    expect(bodyText).not.toContain(secretB);

    const parsed = JSON.parse(bodyText) as {
      secrets: Array<{ name: string }>;
      updatedHostSecrets: Array<{ name: string; hosts: string[] }>;
      issue?: { assigneeType: string };
      comment?: { body: string };
    };
    expect(parsed.secrets.map((s) => s.name)).toEqual([
      "X_ADS_CONSUMER_KEY",
      "X_ADS_CONSUMER_SECRET",
    ]);
    expect(parsed.updatedHostSecrets[0]?.hosts).toEqual([
      "api.x.com",
      "ads-api.x.com",
    ]);
    expect(parsed.issue?.assigneeType).toBe("bot");
    expect(parsed.comment?.body).not.toContain(secretA);
    expect(wakeEvents).toHaveLength(1);
    expect(wakeEvents[0].kind).toBe("issue.human_replied");
  });
});
