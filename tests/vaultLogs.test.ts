import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../worker/index";
import type { Env } from "../worker/types";
import { encryptSecretValue, sha256Hex } from "../worker/lib/crypto";
import {
  appendVaultAccessLog,
  listEvents,
  listVaultAccessLogs,
} from "../worker/lib/store";
import {
  filterVaultAccessLogs,
  formatVaultAccessErrorCode,
} from "../src/lib/vaultLogs";
import type { VaultAccessLog } from "../src/types";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

const makeLog = (overrides: Partial<VaultAccessLog> = {}): VaultAccessLog => ({
  id: "val_1",
  projectId: "prj_1",
  timestamp: 1000,
  actor: "claire",
  action: "vault.proxy",
  method: "POST",
  host: "api.view-chat.com",
  path: "/mcp",
  status: 200,
  secretsUsed: ["VIEW_CHAT_TOKEN"],
  errorCode: null,
  summary: "Proxied POST api.view-chat.com/mcp (200) using VIEW_CHAT_TOKEN",
  metadata: null,
  ...overrides,
});

describe("vaultLogs helpers", () => {
  const sampleLogs: VaultAccessLog[] = [
    makeLog({
      id: "val_1",
      timestamp: 2000,
      actor: "claire",
      action: "vault.proxy",
      method: "POST",
      host: "api.view-chat.com",
      path: "/mcp",
      status: 200,
      secretsUsed: ["VIEW_CHAT_TOKEN"],
    }),
    makeLog({
      id: "val_2",
      timestamp: 3000,
      actor: "bot:worker",
      action: "vault.proxy_blocked",
      method: "GET",
      host: "evil.example.com",
      path: "/leak",
      status: null,
      secretsUsed: ["GITHUB_TOKEN"],
      errorCode: "host_not_allowed",
      summary: "Blocked vault proxy GET evil.example.com/leak for GITHUB_TOKEN",
    }),
  ];

  it("filters logs by query across fields and by blocked status", () => {
    expect(filterVaultAccessLogs(sampleLogs)).toHaveLength(2);
    expect(filterVaultAccessLogs(sampleLogs, { query: "view_chat_token" })).toEqual([
      sampleLogs[0],
    ]);
    expect(filterVaultAccessLogs(sampleLogs, { query: "/mcp" })).toEqual([
      sampleLogs[0],
    ]);
    expect(filterVaultAccessLogs(sampleLogs, { query: "200" })).toEqual([
      sampleLogs[0],
    ]);
    expect(filterVaultAccessLogs(sampleLogs, { query: "bot:worker" })).toEqual([
      sampleLogs[1],
    ]);
    expect(
      filterVaultAccessLogs(sampleLogs, { query: "host_not_allowed" }),
    ).toEqual([sampleLogs[1]]);
    expect(filterVaultAccessLogs(sampleLogs, { onlyBlocked: true })).toEqual([
      sampleLogs[1],
    ]);
    expect(
      filterVaultAccessLogs(sampleLogs, { query: "view_chat", onlyBlocked: true }),
    ).toEqual([]);
  });

  it("formats vault access error codes cleanly", () => {
    expect(formatVaultAccessErrorCode("host_not_allowed")).toBe(
      "Host not allowed",
    );
    expect(formatVaultAccessErrorCode("blocked_host")).toBe(
      "Blocked private or disallowed host",
    );
    expect(formatVaultAccessErrorCode("custom_code")).toBe("custom_code");
    expect(formatVaultAccessErrorCode(null)).toBeNull();
    expect(formatVaultAccessErrorCode("  ")).toBeNull();
  });
});

describe("vault access log store helpers", () => {
  it("appends, lists, clamps limits, filters by secret, and handles pre-migration errors", async () => {
    const rows: Array<Record<string, unknown>> = [];
    let lastSql = "";
    let lastArgs: unknown[] = [];

    const db = {
      prepare(sql: string) {
        return {
          bind(...args: unknown[]) {
            lastSql = sql;
            lastArgs = args;
            return {
              async run() {
                if (sql.includes("INSERT INTO vault_access_logs")) {
                  rows.push({
                    id: args[0],
                    project_id: args[1],
                    timestamp: args[2],
                    actor: args[3],
                    action: args[4],
                    method: args[5],
                    host: args[6],
                    path: args[7],
                    status: args[8],
                    secrets_used_json: args[9],
                    error_code: args[10],
                    summary: args[11],
                    metadata_json: args[12],
                  });
                }
                return { success: true };
              },
              async all() {
                if (sql.includes("FROM vault_access_logs")) {
                  const projectId = String(args[0]);
                  const hasSecretFilter = sql.includes("json_each(secrets_used_json)");
                  const secretFilter = hasSecretFilter
                    ? String(args[1]).toLowerCase()
                    : null;
                  const limit = Number(hasSecretFilter ? args[2] : args[1]);
                  const matching = rows
                    .filter((r) => String(r.project_id) === projectId)
                    .filter((r) => {
                      if (!secretFilter) return true;
                      const list = JSON.parse(
                        String(r.secrets_used_json || "[]"),
                      ) as string[];
                      return list.some((s) => s.toLowerCase() === secretFilter);
                    })
                    .sort((a, b) => Number(b.timestamp) - Number(a.timestamp))
                    .slice(0, limit);
                  return { results: matching };
                }
                if (sql.includes("FROM events")) {
                  return { results: [] };
                }
                return { results: [] };
              },
            };
          },
        };
      },
    } as unknown as D1Database;

    const first = await appendVaultAccessLog(db, {
      projectId: "prj_1",
      actor: "claire",
      action: "vault.proxy",
      method: "POST",
      host: "api.view-chat.com",
      path: "/mcp",
      status: 200,
      secretsUsed: ["VIEW_CHAT_TOKEN"],
      summary: "Proxied POST api.view-chat.com/mcp (200) using VIEW_CHAT_TOKEN",
      metadata: { status: 200 },
    });
    expect(first.id).toMatch(/^val_/);

    // Ensure distinct timestamp for deterministic DESC ordering
    rows[0].timestamp = 1000;

    const second = await appendVaultAccessLog(db, {
      projectId: "prj_1",
      actor: "claire",
      action: "vault.proxy_blocked",
      method: "GET",
      host: "evil.com",
      path: "/x",
      status: null,
      secretsUsed: ["OTHER_KEY"],
      errorCode: "host_not_allowed",
      summary: "Blocked vault proxy GET evil.com/x for OTHER_KEY",
    });
    rows[1].timestamp = 2000;
    expect(second.action).toBe("vault.proxy_blocked");

    const all = await listVaultAccessLogs(db, "prj_1");
    expect(all.map((l) => l.id)).toEqual([second.id, first.id]);

    // Clamps limits to 1..500
    await listVaultAccessLogs(db, "prj_1", { limit: 0 });
    expect(lastArgs[1]).toBe(1);
    await listVaultAccessLogs(db, "prj_1", { limit: 9999 });
    expect(lastArgs[1]).toBe(500);

    const filtered = await listVaultAccessLogs(db, "prj_1", {
      secretName: "  VIEW_CHAT_TOKEN ",
    });
    expect(lastSql).toContain("json_each(secrets_used_json)");
    expect(lastArgs[1]).toBe("view_chat_token");
    expect(filtered).toHaveLength(1);
    expect(filtered[0].id).toBe(first.id);

    // listEvents excludes vault.proxy & vault.proxy_blocked in SQL
    await listEvents(db, "prj_1", 50);
    expect(lastSql).toContain(
      "action NOT IN ('vault.proxy', 'vault.proxy_blocked')",
    );

    // Pre-migration DB fallback returns []
    const brokenDb = {
      prepare() {
        return {
          bind() {
            return {
              async all() {
                throw new Error("no such table: vault_access_logs");
              },
            };
          },
        };
      },
    } as unknown as D1Database;
    expect(await listVaultAccessLogs(brokenDb, "prj_1")).toEqual([]);
  });
});

describe("Worker vault proxy logging & /api/projects/:id/vault/logs", () => {
  const setupMockEnv = async () => {
    const masterSecret = "test-vault-master-secret";
    const secretPlaintext = "vc_live_secret_token_987654";
    const encrypted = await encryptSecretValue(masterSecret, secretPlaintext);
    const sessionToken = "tok_vault_logs_session";
    const sessionHash = await sha256Hex(sessionToken);
    const agentToken = "dcl_agent_vault_logs_test";
    const agentTokenHash = await sha256Hex(agentToken);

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

    const secretRow = {
      id: "sec_vc",
      project_id: "prj_alpha",
      name: "VIEW_CHAT_TOKEN",
      encrypted_value: encrypted,
      hosts_json: JSON.stringify(["api.view-chat.com"]),
      hint: "vc_l…7654",
      created_at: 1000,
      updated_at: 1000,
    };

    const vaultAccessLogs: Array<Record<string, unknown>> = [];
    const events: Array<Record<string, unknown>> = [];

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
                if (sql.includes("FROM api_tokens")) {
                  if (String(args[0]) === agentTokenHash) {
                    return {
                      id: "tok_1",
                      user_email: "owner@example.com",
                      project_id: "prj_alpha",
                      name: "Agent CLI",
                      scope: "agent",
                      token_prefix: "dcl_agen",
                      last_used_at: null,
                      created_at: 1000,
                      revoked_at: null,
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
                if (sql.includes("COALESCE(MAX(id), 0) AS max_id FROM wake_events")) {
                  return { max_id: 0 };
                }
                return null;
              },
              async run() {
                if (sql.includes("INSERT INTO vault_access_logs")) {
                  vaultAccessLogs.push({
                    id: args[0],
                    project_id: args[1],
                    timestamp: args[2],
                    actor: args[3],
                    action: args[4],
                    method: args[5],
                    host: args[6],
                    path: args[7],
                    status: args[8],
                    secrets_used_json: args[9],
                    error_code: args[10],
                    summary: args[11],
                    metadata_json: args[12],
                  });
                } else if (sql.includes("INSERT INTO events")) {
                  events.push({
                    id: args[0],
                    project_id: args[1],
                    timestamp: args[2],
                    actor: args[3],
                    action: args[4],
                    summary: args[5],
                  });
                }
                return { success: true, meta: { changes: 1 } };
              },
              async all() {
                if (sql.includes("FROM project_secrets WHERE project_id = ?")) {
                  return { results: [{ ...secretRow }] };
                }
                if (sql.includes("FROM vault_access_logs")) {
                  const projectId = String(args[0]);
                  const hasSecretFilter = sql.includes("json_each(secrets_used_json)");
                  const secretFilter = hasSecretFilter
                    ? String(args[1]).toLowerCase()
                    : null;
                  const limit = Number(hasSecretFilter ? args[2] : args[1]);
                  const matching = vaultAccessLogs
                    .filter((r) => String(r.project_id) === projectId)
                    .filter((r) => {
                      if (!secretFilter) return true;
                      const list = JSON.parse(
                        String(r.secrets_used_json || "[]"),
                      ) as string[];
                      return list.some((s) => s.toLowerCase() === secretFilter);
                    })
                    .sort((a, b) => Number(b.timestamp) - Number(a.timestamp))
                    .slice(0, limit);
                  return { results: matching };
                }
                if (sql.includes("FROM events")) {
                  const filtered = sql.includes(
                    "action NOT IN ('vault.proxy', 'vault.proxy_blocked')",
                  )
                    ? events.filter(
                        (e) =>
                          e.action !== "vault.proxy" &&
                          e.action !== "vault.proxy_blocked",
                      )
                    : events;
                  return { results: filtered };
                }
                return { results: [] };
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

    const ctx = {
      waitUntil() {},
      passThroughOnException() {},
    } as unknown as ExecutionContext;

    return {
      env,
      ctx,
      sessionToken,
      agentToken,
      vaultAccessLogs,
      events,
    };
  };

  it("writes proxy calls and blocked calls to vault_access_logs instead of events and serves GET /vault/logs", async () => {
    const { env, ctx, sessionToken, agentToken, vaultAccessLogs, events } =
      await setupMockEnv();

    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;

    // 1. Successful proxy request
    const proxyRes = await worker.fetch(
      new Request("https://declare.example.com/api/projects/prj_alpha/vault/proxy", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${agentToken}`,
        },
        body: JSON.stringify({
          url: "https://api.view-chat.com/mcp",
          method: "POST",
          headers: { Authorization: "Bearer {{VIEW_CHAT_TOKEN}}" },
          body: JSON.stringify({ ping: true }),
        }),
      }),
      env,
      ctx,
    );
    expect(proxyRes.status).toBe(200);
    expect(events).toHaveLength(0);
    expect(vaultAccessLogs).toHaveLength(1);
    expect(vaultAccessLogs[0].action).toBe("vault.proxy");
    expect(vaultAccessLogs[0].summary).toBe(
      "Proxied POST api.view-chat.com/mcp (200) using VIEW_CHAT_TOKEN",
    );
    // Ensure distinct timestamp for deterministic ordering
    vaultAccessLogs[0].timestamp = 1000;

    // 2. Blocked host proxy request
    const blockedRes = await worker.fetch(
      new Request("https://declare.example.com/api/projects/prj_alpha/vault/proxy", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${agentToken}`,
        },
        body: JSON.stringify({
          url: "https://evil.example.com/steal",
          method: "GET",
          headers: { Authorization: "Bearer {{VIEW_CHAT_TOKEN}}" },
        }),
      }),
      env,
      ctx,
    );
    expect(blockedRes.status).toBe(403);
    expect(events).toHaveLength(0);
    expect(vaultAccessLogs).toHaveLength(2);
    expect(vaultAccessLogs[1].action).toBe("vault.proxy_blocked");
    expect(vaultAccessLogs[1].error_code).toBe("host_not_allowed");
    vaultAccessLogs[1].timestamp = 2000;

    // 3. Browser session cookie reads /vault/logs
    const sessionLogsRes = await worker.fetch(
      new Request("https://declare.example.com/api/projects/prj_alpha/vault/logs", {
        headers: { cookie: `declare_session=${sessionToken}` },
      }),
      env,
      ctx,
    );
    expect(sessionLogsRes.status).toBe(200);
    const sessionLogsJson = (await sessionLogsRes.json()) as {
      logs: VaultAccessLog[];
    };
    expect(sessionLogsJson.logs).toHaveLength(2);
    expect(sessionLogsJson.logs[0].action).toBe("vault.proxy_blocked");
    expect(sessionLogsJson.logs[1].action).toBe("vault.proxy");
    expect(sessionLogsJson.logs[1].secretsUsed).toEqual(["VIEW_CHAT_TOKEN"]);

    // 4. Agent token reads /vault/logs with ?secret= and ?limit=
    const agentLogsRes = await worker.fetch(
      new Request(
        "https://declare.example.com/api/projects/prj_alpha/vault/logs?secret=VIEW_CHAT_TOKEN&limit=1",
        {
          headers: { authorization: `Bearer ${agentToken}` },
        },
      ),
      env,
      ctx,
    );
    expect(agentLogsRes.status).toBe(200);
    const agentLogsJson = (await agentLogsRes.json()) as {
      logs: VaultAccessLog[];
    };
    expect(agentLogsJson.logs).toHaveLength(1);
    expect(agentLogsJson.logs[0].action).toBe("vault.proxy_blocked");

    // 5. Unauthenticated returns 401; unknown project returns 404
    const unauthRes = await worker.fetch(
      new Request("https://declare.example.com/api/projects/prj_alpha/vault/logs"),
      env,
      ctx,
    );
    expect(unauthRes.status).toBe(401);

    const missingRes = await worker.fetch(
      new Request("https://declare.example.com/api/projects/prj_missing/vault/logs", {
        headers: { cookie: `declare_session=${sessionToken}` },
      }),
      env,
      ctx,
    );
    expect(missingRes.status).toBe(404);

    // 6. Main project detail events remain clean of vault proxy calls
    const detailRes = await worker.fetch(
      new Request("https://declare.example.com/api/projects/prj_alpha", {
        headers: { cookie: `declare_session=${sessionToken}` },
      }),
      env,
      ctx,
    );
    expect(detailRes.status).toBe(200);
    const detailJson = (await detailRes.json()) as {
      events: Array<{ action: string }>;
    };
    expect(detailJson.events).toEqual([]);
  });
});
