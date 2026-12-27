import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import {
  buildModelMenuChoices,
  filterWatchableAdminProjects,
  formatShortHomePath,
  matchSelectedProjects,
  MODEL_CHOICE_CUSTOM,
  MODEL_CHOICE_DEFAULT,
  parseAvailableModelEntries,
  parseExplicitProjectFilter,
  parseKeyTokens,
} from "../cli/declare";
import { registerControlPlaneRoutes, type WorkerVariables } from "../worker/lib/agentApi";
import { listConnectedAgentWatchersByProjectIds } from "../worker/lib/controlPlane";
import type { Env } from "../worker/types";
import type { Project, ProjectMemberRole } from "../src/types";

describe("dcl watch interactive setup helpers", () => {
  it("parses display names and IDs from agy models and opencode models", () => {
    const agyStdout = [
      "Fetching available models...",
      "gemini-4-neon-high\tGemini Neon (High)",
      "claude-opus-5-5-high\tClaude Opus 5.5 (High)",
      "gemini-4-neon-high\tGemini Neon (High)",
    ].join("\n");
    expect(parseAvailableModelEntries("agy", agyStdout)).toEqual([
      { id: "gemini-4-neon-high", label: "Gemini Neon (High)", hint: "gemini-4-neon-high" },
      { id: "claude-opus-5-5-high", label: "Claude Opus 5.5 (High)", hint: "claude-opus-5-5-high" },
    ]);

    const opencodeStdout = [
      "opencode/big-pickle",
      "anthropic/claude-sonnet-4-5",
      "not-a-model",
    ].join("\n");
    expect(parseAvailableModelEntries("opencode", opencodeStdout)).toEqual([
      { id: "opencode/big-pickle", label: "opencode/big-pickle" },
      { id: "anthropic/claude-sonnet-4-5", label: "anthropic/claude-sonnet-4-5" },
    ]);
  });

  it("builds model menu choices with harness default, presets/live models, last-used custom model, and custom option", () => {
    const claudeChoices = buildModelMenuChoices("claude", null, "claude-opus-4-6");
    expect(claudeChoices[0].value).toBe(MODEL_CHOICE_DEFAULT);
    expect(claudeChoices[1]).toEqual({
      value: "claude-opus-4-6",
      label: "claude-opus-4-6",
      hint: "last used",
    });
    expect(claudeChoices.some((c) => c.value === "opus")).toBe(true);
    expect(claudeChoices.some((c) => c.value === "sonnet")).toBe(true);
    expect(claudeChoices[claudeChoices.length - 1].value).toBe(MODEL_CHOICE_CUSTOM);

    const agyChoices = buildModelMenuChoices(
      "agy",
      [{ id: "gemini-4-neon-high", label: "Gemini Neon (High)", hint: "gemini-4-neon-high" }],
      "gemini-4-neon-high",
    );
    expect(agyChoices.map((c) => c.value)).toEqual([
      MODEL_CHOICE_DEFAULT,
      "gemini-4-neon-high",
      MODEL_CHOICE_CUSTOM,
    ]);
  });

  it("filters watchable projects strictly to active admin projects (excluding collaborators and paused projects)", () => {
    const projects = [
      { id: "prj_1", slug: "mine", status: "active", viewerRole: "admin" as const },
      { id: "prj_2", slug: "friends-proj", status: "active", viewerRole: "member" as const },
      { id: "prj_3", slug: "paused-proj", status: "paused", viewerRole: "admin" as const },
      { id: "prj_4", slug: "killed-proj", status: "killed", viewerRole: "admin" as const },
      { id: "prj_5", slug: "legacy-no-role", status: "active" },
    ];
    const watchable = filterWatchableAdminProjects(projects);
    expect(watchable.map((p) => p.id)).toEqual(["prj_1", "prj_5"]);
  });

  it("parses and matches explicit --projects lists by id, slug, or name", () => {
    expect(parseExplicitProjectFilter("declare, prj_2 ,  ")).toEqual(["declare", "prj_2"]);
    const matched = matchSelectedProjects(
      [
        { id: "prj_1", slug: "declare", name: "Declare" },
        { id: "prj_2", slug: "other", name: "Other App" },
        { id: "prj_3", slug: "third", name: "Third" },
      ],
      ["DECLARE", "Other App"],
    );
    expect(matched.map((p) => p.id)).toEqual(["prj_1", "prj_2"]);
  });

  it("parses terminal key escape sequences cleanly", () => {
    expect(parseKeyTokens("\x1b[A\x1b[B\r")).toEqual(["\x1b[A", "\x1b[B", "\r"]);
    expect(parseKeyTokens("\x1b")).toEqual(["\x1b"]);
    expect(parseKeyTokens("ab\x7f\x03")).toEqual(["a", "b", "\x7f", "\x03"]);
  });

  it("shortens home paths nicely for menu hints", () => {
    expect(formatShortHomePath("/Users/uri/.local/bin/claude", "/Users/uri")).toBe(
      "~/.local/bin/claude",
    );
    expect(formatShortHomePath("/usr/local/bin/codex", "/Users/uri")).toBe(
      "/usr/local/bin/codex",
    );
  });
});

describe("orchestrator admin-only enforcement and batch watcher lookup", () => {
  const makeProject = (id = "prj_1"): Project => ({
    id,
    slug: "demo",
    name: "Demo",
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

  const createTestApp = (role: ProjectMemberRole) => {
    const app = new Hono<{ Bindings: Env; Variables: WorkerVariables }>();
    app.use("*", async (c, next) => {
      c.set("userEmail", role === "admin" ? "owner@example.com" : "friend@example.com");
      c.set("authType", "token");
      c.set("tokenProjectId", null);
      c.set("tokenScope", "agent");
      await next();
    });
    registerControlPlaneRoutes(app, {
      getProjectAccess: async () => ({ project: makeProject("prj_1"), role }),
      runInBackground: () => {},
    });
    const fakeDb = {
      prepare: () => ({
        bind: () => ({
          all: async () => ({ results: [] }),
          first: async () => null,
          run: async () => ({ meta: { changes: 0 } }),
        }),
      }),
    } as unknown as D1Database;
    const env = { DB: fakeDb } as unknown as Env;
    return { app, env };
  };

  it("blocks member collaborators (403 admin_required) from connecting an orchestrator or mutating agent resources", async () => {
    const { app, env } = createTestApp("member");

    const blockedRoutes: Array<[string, string, unknown?]> = [
      ["GET", "/api/projects/prj_1/events/stream"],
      ["GET", "/api/projects/prj_1/events/wake"],
      ["POST", "/api/projects/prj_1/events/ack", { eventId: 1 }],
      ["POST", "/api/projects/prj_1/events/disconnect", { watcherId: "w1" }],
      ["POST", "/api/projects/prj_1/agent/open_issue", { title: "Hi", body: "Test" }],
      ["POST", "/api/projects/prj_1/events", { summary: "Deploy" }],
      ["POST", "/api/projects/prj_1/locks/acquire", { scope: "issue:1" }],
      ["POST", "/api/projects/prj_1/locks/renew", { scope: "issue:1" }],
      ["POST", "/api/projects/prj_1/locks/release", { scope: "issue:1" }],
      ["DELETE", "/api/projects/prj_1/locks/issue:1"],
      ["POST", "/api/projects/prj_1/webhooks", { name: "gh" }],
      ["PATCH", "/api/projects/prj_1/webhooks/whk_1", { name: "gh2" }],
      ["DELETE", "/api/projects/prj_1/webhooks/whk_1"],
      ["POST", "/api/projects/prj_1/schedules", { name: "daily", prompt: "hi" }],
      ["DELETE", "/api/projects/prj_1/schedules/sch_1"],
      ["POST", "/api/projects/prj_1/vault/proxy", { url: "https://example.com" }],
      ["POST", "/api/projects/prj_1/vault/refresh", { name: "X_OAUTH" }],
      ["POST", "/api/projects/prj_1/usage", { harness: "claude", inputTokens: 100 }],
    ];

    for (const [method, path, body] of blockedRoutes) {
      const res = await app.request(
        path,
        {
          method,
          ...(body !== undefined
            ? {
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
              }
            : {}),
        },
        env,
      );
      expect(res.status, `${method} ${path}`).toBe(403);
      const data = (await res.json()) as { code?: string };
      expect(data.code, `${method} ${path}`).toBe("admin_required");
    }

    // Read-only listing endpoints remain accessible to project members
    for (const path of [
      "/api/projects/prj_1/locks",
      "/api/projects/prj_1/webhooks",
      "/api/projects/prj_1/schedules",
    ]) {
      const res = await app.request(path, { method: "GET" }, env);
      expect(res.status, `GET ${path}`).toBe(200);
    }
  });

  it("returns active watchers in batch via listConnectedAgentWatchersByProjectIds", async () => {
    const now = 1_700_000_000_000;
    const rows = [
      {
        project_id: "prj_1",
        active_watcher_id: "macbook-prj_1",
        active_watcher_label: "Uri MacBook",
        connected_at: now - 5_000,
        last_seen_at: now - 1_000,
      },
    ];
    let boundArgs: unknown[] = [];
    const fakeDb = {
      prepare: () => ({
        bind: (...args: unknown[]) => {
          boundArgs = args;
          return {
            all: async () => ({ results: rows }),
          };
        },
      }),
    } as unknown as D1Database;

    const map = await listConnectedAgentWatchersByProjectIds(
      fakeDb,
      ["prj_1", "prj_2", "prj_1"],
      now,
      45_000,
    );
    expect(boundArgs).toEqual(["prj_1", "prj_2", now - 45_000]);
    expect(map.get("prj_1")).toEqual({
      projectId: "prj_1",
      watcherId: "macbook-prj_1",
      label: "Uri MacBook",
      connectedAt: now - 5_000,
      lastSeenAt: now - 1_000,
    });
    expect(map.has("prj_2")).toBe(false);
  });
});
