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
import {
  removeProjectMember,
  resolveProjectCoordinatorEmail,
  updateProjectMemberRole,
} from "../worker/lib/store";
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

  it("filters watchable projects strictly to active admin projects where viewer is coordinator", () => {
    const projects = [
      { id: "prj_1", slug: "mine", status: "active", viewerRole: "admin" as const, canCoordinate: true },
      { id: "prj_2", slug: "friends-proj", status: "active", viewerRole: "member" as const, canCoordinate: false },
      { id: "prj_3", slug: "paused-proj", status: "paused", viewerRole: "admin" as const, canCoordinate: true },
      { id: "prj_4", slug: "killed-proj", status: "killed", viewerRole: "admin" as const, canCoordinate: true },
      { id: "prj_5", slug: "legacy-no-role", status: "active" },
      { id: "prj_6", slug: "other-admin-coord", status: "active", viewerRole: "admin" as const, canCoordinate: false },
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

  it("restricts coordinator watcher endpoints to the selected admin and allows switching", async () => {
    const buildApp = (actorEmail: string, coordinatorEmail: string | null) => {
      const app = new Hono<{ Bindings: Env; Variables: WorkerVariables }>();
      app.use("*", async (c, next) => {
        c.set("userEmail", actorEmail);
        c.set("authType", "token");
        c.set("tokenProjectId", null);
        c.set("tokenScope", "agent");
        await next();
      });
      const proj: Project = {
        ...makeProject("prj_1"),
        ownerEmail: "rachel@example.com",
        coordinatorEmail,
      };
      registerControlPlaneRoutes(app, {
        getProjectAccess: async () => ({ project: proj, role: "admin" }),
        runInBackground: () => {},
      });
      const fakeDb = {
        prepare: (sql: string) => ({
          bind: (...args: unknown[]) => ({
            all: async () => ({ results: [] }),
            first: async () => {
              if (sql.includes("FROM project_members")) {
                const email = String(args[1] ?? "").toLowerCase();
                if (email === "rachel@example.com" || email === "uri@example.com") {
                  return { role: "admin" };
                }
                return null;
              }
              return null;
            },
            run: async () => ({ meta: { changes: 0 } }),
          }),
        }),
      } as unknown as D1Database;
      const env = { DB: fakeDb } as unknown as Env;
      return { app, env };
    };

    // Default (coordinatorEmail = null -> owner rachel@example.com): uri is blocked with 409 coordinator_mismatch
    {
      const { app, env } = buildApp("uri@example.com", null);
      for (const path of ["/api/projects/prj_1/events/stream", "/api/projects/prj_1/events/wake"]) {
        const res = await app.request(path, { method: "GET" }, env);
        expect(res.status, path).toBe(409);
        const data = (await res.json()) as { code?: string; coordinatorEmail?: string };
        expect(data.code).toBe("coordinator_mismatch");
        expect(data.coordinatorEmail).toBe("rachel@example.com");
      }
    }

    // Switched to uri@example.com: rachel is blocked and uri is allowed
    {
      const { app, env } = buildApp("rachel@example.com", "uri@example.com");
      const res = await app.request("/api/projects/prj_1/events/wake", { method: "GET" }, env);
      expect(res.status).toBe(409);
      const data = (await res.json()) as { code?: string; coordinatorEmail?: string };
      expect(data.code).toBe("coordinator_mismatch");
      expect(data.coordinatorEmail).toBe("uri@example.com");
    }
    {
      const { app, env } = buildApp("uri@example.com", "uri@example.com");
      const res = await app.request("/api/projects/prj_1/events/wake", { method: "GET" }, env);
      expect(res.status).toBe(200);
    }
  });

  it("resolves effective coordinator email and reassigns on admin demotion or removal", async () => {
    expect(
      resolveProjectCoordinatorEmail({
        ownerEmail: "Rachel@Example.com",
        coordinatorEmail: null,
      }),
    ).toBe("rachel@example.com");
    expect(
      resolveProjectCoordinatorEmail({
        ownerEmail: "rachel@example.com",
        coordinatorEmail: "Uri@Example.com",
      }),
    ).toBe("uri@example.com");

    let currentCoordinator: string | null = "uri@example.com";
    const members = [
      {
        project_id: "prj_1",
        email: "rachel@example.com",
        role: "admin",
        invited_by: "rachel@example.com",
        created_at: 1000,
      },
      {
        project_id: "prj_1",
        email: "uri@example.com",
        role: "admin",
        invited_by: "rachel@example.com",
        created_at: 2000,
      },
    ];

    const fakeDb = {
      prepare: (sql: string) => ({
        bind: (...args: unknown[]) => ({
          all: async () => {
            if (sql.includes("FROM project_members")) {
              return { results: members.map((m) => ({ ...m })) };
            }
            return { results: [] };
          },
          first: async () => {
            if (sql.includes("FROM projects WHERE id = ?")) {
              return {
                id: "prj_1",
                slug: "ensemble",
                name: "Ensemble",
                owner_email: "rachel@example.com",
                coordinator_email: currentCoordinator,
                status: "active",
                repo_slug: null,
                github_webhook_secret: "sec",
                claire_bot_id: null,
                claire_chat_link: null,
                claire_conversations_link: null,
                claire_view_chat_group_id: null,
                max_open_issues: 30,
                max_human_issues: 3,
                created_at: 1000,
                updated_at: 1000,
              };
            }
            return null;
          },
          run: async () => {
            if (sql.includes("UPDATE projects SET coordinator_email = ?")) {
              currentCoordinator = String(args[0]);
            }
            if (sql.includes("UPDATE project_members SET role = ?")) {
              const target = members.find((m) => m.email === String(args[2]));
              if (target) target.role = String(args[0]);
            }
            return { meta: { changes: 1 } };
          },
        }),
      }),
      batch: async (stmts: Array<{ run?: () => Promise<unknown> }>) => stmts.map(() => ({ results: [] })),
    } as unknown as D1Database;

    const demoted = await updateProjectMemberRole(fakeDb, {
      projectId: "prj_1",
      email: "uri@example.com",
      role: "member",
      actorEmail: "rachel@example.com",
    });
    expect(demoted.coordinatorReassignedTo).toBe("rachel@example.com");
    expect(currentCoordinator).toBe("rachel@example.com");

    // Promote uri back and remove rachel -> coordinator moves to uri
    members[1].role = "admin";
    const removed = await removeProjectMember(fakeDb, {
      projectId: "prj_1",
      email: "rachel@example.com",
      actorEmail: "uri@example.com",
    });
    expect(removed.coordinatorReassignedTo).toBe("uri@example.com");
    expect(currentCoordinator).toBe("uri@example.com");
  });
});
