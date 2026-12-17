import { describe, expect, it } from "vitest";
import worker from "../worker/index";
import type { Env } from "../worker/types";
import { encryptSecretValue, sha256Hex } from "../worker/lib/crypto";
import {
  buildOAuthAuthorizeUrl,
  generatePkcePair,
  resolveVaultSecretsWithOAuthRefresh,
  upsertOAuthVaultSecret,
  validateOAuthHttpsUrl,
} from "../worker/lib/oauth";

const createOAuthMockEnv = async (opts?: {
  sessionEmail?: string;
  apiToken?: string;
  expiredSecret?: boolean;
}) => {
  const masterSecret = "test-oauth-master-secret";
  const sessionToken = "tok_oauth_session";
  const sessionHash = await sha256Hex(sessionToken);
  const apiToken = opts?.apiToken ?? "dcl_agent_token_123";
  const apiTokenHash = await sha256Hex(apiToken);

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

  const issueRow: Record<string, unknown> = {
    id: "iss_34",
    project_id: "prj_alpha",
    number: 34,
    title: "Connect X Ads",
    body: "Connect OAuth",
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

  const pendingStates = new Map<string, Record<string, unknown>>();
  const secretsByName = new Map<string, Record<string, unknown>>();
  const comments: Array<Record<string, unknown>> = [];
  const wakeEvents: Array<Record<string, unknown>> = [];
  const vaultLogs: Array<Record<string, unknown>> = [];

  if (opts?.expiredSecret) {
    const encAccess = await encryptSecretValue(masterSecret, "old_access_tok_secret");
    const encCreds = await encryptSecretValue(
      masterSecret,
      JSON.stringify({
        refreshToken: "old_refresh_tok_secret",
        clientSecret: "super_client_secret",
      }),
    );
    secretsByName.set("X_OAUTH", {
      id: "sec_xoauth",
      project_id: "prj_alpha",
      name: "X_OAUTH",
      encrypted_value: encAccess,
      hosts_json: JSON.stringify(["ads-api.x.com", "api.x.com"]),
      hint: "old_…cret",
      secret_kind: "oauth2",
      oauth_meta_json: JSON.stringify({
        provider: "x",
        authorizeUrl: "https://x.com/i/oauth2/authorize",
        tokenUrl: "https://api.x.com/2/oauth2/token",
        clientId: "cid_123",
        scopes: ["ads.read"],
        tokenAuthMethod: "basic",
        usePkce: true,
        hasRefreshToken: true,
        hasClientSecret: true,
        expiresAt: Date.now() - 10_000,
        lastRefreshedAt: 1000,
        lastRefreshError: null,
      }),
      encrypted_oauth_json: encCreds,
      created_at: 1000,
      updated_at: 1000,
    });
  }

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
                      email: opts?.sessionEmail ?? "owner@example.com",
                      expires_at: Date.now() + 60_000,
                    }
                  : null;
              }
              if (sql.includes("FROM api_tokens") && sql.includes("WHERE token_hash = ?")) {
                return String(args[0]) === apiTokenHash
                  ? {
                      id: "tok_1",
                      user_email: "owner@example.com",
                      project_id: "prj_alpha",
                      scope: "agent",
                      revoked_at: null,
                    }
                  : null;
              }
              if (
                sql.includes("FROM projects WHERE id = ? OR slug = ?") ||
                sql.includes("FROM projects WHERE id = ? LIMIT 1")
              ) {
                return projectRow;
              }
              if (sql.includes("SELECT role FROM project_members")) {
                return { role: "admin" };
              }
              if (
                sql.includes("FROM project_secrets WHERE project_id = ? AND name = ?")
              ) {
                return secretsByName.get(String(args[1])) ?? null;
              }
              if (
                sql.includes("FROM project_secrets WHERE id = ? AND project_id = ?")
              ) {
                for (const row of secretsByName.values()) {
                  if (row.id === args[0] && row.project_id === args[1]) return { ...row };
                }
                return null;
              }
              if (sql.includes("FROM project_secrets WHERE id = ?")) {
                for (const row of secretsByName.values()) {
                  if (row.id === args[0]) return { ...row };
                }
                return null;
              }
              if (
                sql.includes("DELETE FROM oauth_pending_states WHERE state = ? RETURNING *")
              ) {
                const key = String(args[0]);
                const row = pendingStates.get(key) ?? null;
                if (row) pendingStates.delete(key);
                return row;
              }
              if (
                sql.includes("FROM issues WHERE project_id = ? AND id = ?") ||
                sql.includes("FROM issues WHERE project_id = ? AND number = ?")
              ) {
                if (String(args[1]) === "iss_34" || Number(args[1]) === 34) {
                  return { ...issueRow };
                }
                return null;
              }
              if (sql.includes("INSERT INTO wake_events")) {
                const evt = {
                  id: wakeEvents.length + 1,
                  project_id: args[0],
                  kind: args[1],
                  actor: args[2],
                  summary: args[3],
                  payload_json: args[4],
                  cause_event_id: args[5],
                  created_at: args[6],
                };
                wakeEvents.push(evt);
                return evt;
              }
              return null;
            },
            async all() {
              if (sql.includes("FROM project_secrets WHERE project_id = ?")) {
                return { results: Array.from(secretsByName.values()) };
              }
              if (sql.includes("FROM issue_comments WHERE issue_id = ?")) {
                return { results: comments };
              }
              return { results: [] };
            },
            async run() {
              if (sql.includes("INSERT INTO oauth_pending_states")) {
                pendingStates.set(String(args[0]), {
                  state: args[0],
                  project_id: args[1],
                  secret_name: args[2],
                  actor_email: args[3],
                  issue_id: args[4],
                  provider: args[5],
                  authorize_url: args[6],
                  token_url: args[7],
                  client_id: args[8],
                  encrypted_client_secret: args[9],
                  scopes_json: args[10],
                  hosts_json: args[11],
                  code_verifier: args[12],
                  use_pkce: args[13],
                  token_auth_method: args[14],
                  return_path: args[15],
                  expires_at: args[16],
                  created_at: args[17],
                });
              } else if (sql.includes("INSERT INTO project_secrets")) {
                const row: Record<string, unknown> = {
                  id: String(args[0]),
                  project_id: String(args[1]),
                  name: String(args[2]),
                  encrypted_value: String(args[3]),
                  hosts_json: String(args[4]),
                  hint: String(args[5]),
                  secret_kind: "oauth2",
                  oauth_meta_json: String(args[6]),
                  encrypted_oauth_json: String(args[7]),
                  created_at: Number(args[8]),
                  updated_at: Number(args[9]),
                };
                secretsByName.set(String(row.name), row);
              } else if (
                sql.includes("UPDATE project_secrets") &&
                sql.includes("encrypted_oauth_json = ?")
              ) {
                if (sql.includes("secret_kind = 'oauth2'")) {
                  for (const row of secretsByName.values()) {
                    if (row.id === args[6]) {
                      row.encrypted_value = args[0];
                      row.hosts_json = args[1];
                      row.hint = args[2];
                      row.secret_kind = "oauth2";
                      row.oauth_meta_json = args[3];
                      row.encrypted_oauth_json = args[4];
                      row.updated_at = args[5];
                    }
                  }
                } else {
                  for (const row of secretsByName.values()) {
                    if (row.id === args[5]) {
                      row.encrypted_value = args[0];
                      row.hint = args[1];
                      row.oauth_meta_json = args[2];
                      row.encrypted_oauth_json = args[3];
                      row.updated_at = args[4];
                    }
                  }
                }
              } else if (
                sql.includes("UPDATE project_secrets SET oauth_meta_json = ?")
              ) {
                for (const row of secretsByName.values()) {
                  if (row.id === args[2]) {
                    row.oauth_meta_json = args[0];
                    row.updated_at = args[1];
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
                issueRow.next_wake_at = args[2];
              } else if (sql.includes("INSERT INTO vault_access_logs")) {
                vaultLogs.push({ action: args[4], errorCode: args[10] });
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
    BASE_URL: "https://declare.example.com",
  } as unknown as Env;

  return {
    env,
    db,
    masterSecret,
    sessionToken,
    apiToken,
    pendingStates,
    secretsByName,
    comments,
    wakeEvents,
    vaultLogs,
    issueRow,
  };
};

describe("OAuth helpers", () => {
  it("validates public HTTPS URLs and blocks HTTP, localhost, and private IPs", () => {
    expect(validateOAuthHttpsUrl("https://x.com/i/oauth2/authorize")).toBe(
      "https://x.com/i/oauth2/authorize",
    );
    expect(() => validateOAuthHttpsUrl("http://x.com/auth")).toThrow(/https/);
    expect(() => validateOAuthHttpsUrl("https://localhost/auth")).toThrow(/private|localhost/i);
    expect(() => validateOAuthHttpsUrl("https://127.0.0.1/auth")).toThrow(/private|localhost/i);
    expect(() => validateOAuthHttpsUrl("https://10.0.0.1/auth")).toThrow(/private|localhost/i);
    expect(() => validateOAuthHttpsUrl("https://user:pass@x.com/auth")).toThrow(/credentials/i);
  });

  it("generates PKCE S256 verifier/challenge pairs and builds authorize URL", async () => {
    const pkce = await generatePkcePair();
    expect(pkce.codeVerifier.length).toBeGreaterThanOrEqual(40);
    expect(pkce.codeChallenge).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const authUrl = buildOAuthAuthorizeUrl({
      authorizeUrl: "https://x.com/i/oauth2/authorize",
      clientId: "client_123",
      redirectUri: "https://declare.example.com/oauth/callback",
      state: "st_abc",
      scopes: ["ads.read", "offline.access"],
      codeChallenge: pkce.codeChallenge,
    });
    const parsed = new URL(authUrl);
    expect(parsed.searchParams.get("client_id")).toBe("client_123");
    expect(parsed.searchParams.get("redirect_uri")).toBe(
      "https://declare.example.com/oauth/callback",
    );
    expect(parsed.searchParams.get("code_challenge_method")).toBe("S256");
    expect(parsed.searchParams.get("scope")).toBe("ads.read offline.access");
  });
});

describe("OAuth start and callback routes", () => {
  it("rejects API tokens on oauth/start and requires a browser session", async () => {
    const { env, apiToken } = await createOAuthMockEnv();
    const res = await worker.fetch(
      new Request("https://declare.example.com/api/projects/prj_alpha/oauth/start", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${apiToken}`,
        },
        body: JSON.stringify({
          provider: "x",
          name: "X_OAUTH",
          clientId: "cid_1",
        }),
      }),
      env,
      { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
    );
    expect(res.status).toBe(403);
  });

  it("completes browser OAuth callback, encrypts tokens, comments on issue, and wakes Claire once", async () => {
    const {
      env,
      sessionToken,
      secretsByName,
      comments,
      wakeEvents,
      issueRow,
    } = await createOAuthMockEnv();

    const startRes = await worker.fetch(
      new Request("https://declare.example.com/api/projects/prj_alpha/oauth/start", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `declare_session=${sessionToken}`,
        },
        body: JSON.stringify({
          provider: "x",
          name: "X_OAUTH",
          clientId: "cid_x_123",
          issueId: "34",
          returnPath: "/projects/alpha/issues/34",
        }),
      }),
      env,
      { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
    );
    expect(startRes.status).toBe(200);
    const startJson = (await startRes.json()) as {
      authorizeUrl: string;
      redirectUri: string;
      state: string;
    };
    expect(startJson.redirectUri).toBe("https://declare.example.com/oauth/callback");
    expect(startJson.authorizeUrl).toContain("https://x.com/i/oauth2/authorize");

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          access_token: "x_live_access_token_xyz",
          refresh_token: "x_live_refresh_token_xyz",
          expires_in: 7200,
          token_type: "bearer",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )) as typeof fetch;

    try {
      const cbRes = await worker.fetch(
        new Request(
          `https://declare.example.com/oauth/callback?state=${encodeURIComponent(startJson.state)}&code=auth_code_123`,
          {
            method: "GET",
            headers: { cookie: `declare_session=${sessionToken}` },
          },
        ),
        env,
        { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
      );
      expect(cbRes.status).toBe(302);
      expect(cbRes.headers.get("location")).toBe(
        "/projects/alpha/issues/34?oauth_connected=X_OAUTH",
      );

      expect(secretsByName.has("X_OAUTH")).toBe(true);
      expect(comments).toHaveLength(1);
      expect(String(comments[0].body)).not.toContain("x_live_access_token_xyz");
      expect(issueRow.assignee_type).toBe("bot");
      expect(wakeEvents).toHaveLength(1);
      expect(wakeEvents[0].kind).toBe("issue.human_replied");

      // Replaying the same state must fail
      const replayRes = await worker.fetch(
        new Request(
          `https://declare.example.com/oauth/callback?state=${encodeURIComponent(startJson.state)}&code=auth_code_123`,
          {
            method: "GET",
            headers: { cookie: `declare_session=${sessionToken}` },
          },
        ),
        env,
        { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
      );
      expect(replayRes.status).toBe(302);
      expect(replayRes.headers.get("location")).toContain("oauth_error=");
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("blocks CSRF callback when signed-in user mismatches pending OAuth state", async () => {
    const { env, db, masterSecret, sessionToken } = await createOAuthMockEnv({
      sessionEmail: "owner@example.com",
    });
    const startRes = await worker.fetch(
      new Request("https://declare.example.com/api/projects/prj_alpha/oauth/start", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `declare_session=${sessionToken}`,
        },
        body: JSON.stringify({
          provider: "x",
          name: "X_OAUTH",
          clientId: "cid_x_123",
        }),
      }),
      env,
      { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
    );
    const { state } = (await startRes.json()) as { state: string };

    // Callback arrives under a different signed-in browser session against the same DB
    const attackerSession = "tok_attacker_session";
    const attackerHash = await sha256Hex(attackerSession);
    const origPrepare = db.prepare.bind(db);
    const attackerDb = {
      prepare(sql: string) {
        if (sql.includes("FROM auth_sessions WHERE token_hash = ?")) {
          return {
            bind(hash: unknown) {
              return {
                async first() {
                  return String(hash) === attackerHash
                    ? {
                        token_hash: attackerHash,
                        email: "attacker@example.com",
                        expires_at: Date.now() + 60_000,
                      }
                    : null;
                },
                async all() {
                  return { results: [] };
                },
                async run() {
                  return { success: true };
                },
              };
            },
          };
        }
        return origPrepare(sql);
      },
    } as unknown as D1Database;

    const cbRes = await worker.fetch(
      new Request(
        `https://declare.example.com/oauth/callback?state=${encodeURIComponent(state)}&code=abc`,
        {
          method: "GET",
          headers: { cookie: `declare_session=${attackerSession}` },
        },
      ),
      { ...env, DB: attackerDb } as unknown as Env,
      { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
    );
    expect(cbRes.status).toBe(302);
    expect(decodeURIComponent(cbRes.headers.get("location") ?? "")).toContain(
      "does not match",
    );
  });
});

describe("OAuth auto-refresh in Vault proxy", () => {
  it("refreshes expired OAuth tokens automatically, rotates refresh_token, and skips refresh for disallowed hosts", async () => {
    const { db, masterSecret, env, apiToken } = await createOAuthMockEnv({
      expiredSecret: true,
    });

    // Disallowed host must NOT trigger refresh
    let refreshCalls = 0;
    const skipped = await resolveVaultSecretsWithOAuthRefresh({
      db,
      masterSecret,
      projectId: "prj_alpha",
      referencedNames: new Set(["x_oauth"]),
      targetHost: "evil.example.com",
      baseFetch: (async () => {
        refreshCalls += 1;
        return new Response("{}", { status: 200 });
      }) as typeof fetch,
    });
    expect(skipped.ok).toBe(true);
    expect(refreshCalls).toBe(0);

    // Allowed host triggers refresh & rotates refresh token
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "https://api.x.com/2/oauth2/token") {
        refreshCalls += 1;
        return new Response(
          JSON.stringify({
            access_token: "fresh_access_tok",
            refresh_token: "rotated_refresh_tok",
            expires_in: 7200,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      const reqHeaders = input instanceof Request ? input.headers : new Headers();
      return new Response(
        JSON.stringify({ ok: true, usedAuth: reqHeaders.get("authorization") }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

    try {
      const proxyRes = await worker.fetch(
        new Request("https://declare.example.com/api/projects/prj_alpha/vault/proxy", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${apiToken}`,
          },
          body: JSON.stringify({
            url: "https://ads-api.x.com/12/accounts",
            method: "GET",
            headers: { Authorization: "Bearer {{X_OAUTH}}" },
          }),
        }),
        env,
        { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
      );
      expect(proxyRes.status).toBe(200);
      expect(refreshCalls).toBe(1);

      const text = await proxyRes.text();
      expect(text).not.toContain("fresh_access_tok");
      expect(text).not.toContain("rotated_refresh_tok");
      expect(text).not.toContain("super_client_secret");

      // Second call within expiry window should NOT refresh again
      const proxyRes2 = await worker.fetch(
        new Request("https://declare.example.com/api/projects/prj_alpha/vault/proxy", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${apiToken}`,
          },
          body: JSON.stringify({
            url: "https://ads-api.x.com/12/accounts",
            method: "GET",
            headers: { Authorization: "Bearer {{X_OAUTH}}" },
          }),
        }),
        env,
        { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
      );
      expect(proxyRes2.status).toBe(200);
      expect(refreshCalls).toBe(1);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("returns oauth_refresh_failed 502 and scrubs secrets when upstream refresh errors", async () => {
    const { env, apiToken, vaultLogs } = await createOAuthMockEnv({
      expiredSecret: true,
    });

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          error: "invalid_grant",
          error_description:
            "Bad token old_refresh_tok_secret and super_client_secret",
        }),
        { status: 400, headers: { "content-type": "application/json" } },
      )) as typeof fetch;

    try {
      const proxyRes = await worker.fetch(
        new Request("https://declare.example.com/api/projects/prj_alpha/vault/proxy", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${apiToken}`,
          },
          body: JSON.stringify({
            url: "https://ads-api.x.com/12/accounts",
            method: "GET",
            headers: { Authorization: "Bearer {{X_OAUTH}}" },
          }),
        }),
        env,
        { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
      );
      expect(proxyRes.status).toBe(502);
      const bodyText = await proxyRes.text();
      expect(bodyText).not.toContain("old_refresh_tok_secret");
      expect(bodyText).not.toContain("super_client_secret");
      const parsed = JSON.parse(bodyText) as { code: string; secretName: string };
      expect(parsed.code).toBe("oauth_refresh_failed");
      expect(parsed.secretName).toBe("X_OAUTH");
      expect(vaultLogs.some((l) => l.errorCode === "oauth_refresh_failed")).toBe(
        true,
      );
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
