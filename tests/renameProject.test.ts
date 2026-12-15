import { describe, expect, it } from "vitest";
import type { Project } from "../src/types";
import worker from "../worker/index";
import type { Env } from "../worker/types";
import { sha256Hex } from "../worker/lib/crypto";
import {
  MAX_PROJECT_NAME_LENGTH,
  normalizeProjectName,
  renameProject,
} from "../worker/lib/store";

const makeProject = (overrides?: Partial<Project>): Project => ({
  id: "prj_alpha",
  slug: "alpha-project",
  name: "Alpha Project",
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
  ...overrides,
});

interface MockDbState {
  projects: Map<string, Record<string, unknown>>;
  members: Array<{ project_id: string; email: string; role: string }>;
  sessions: Map<string, { email: string; expires_at: number }>;
  events: Array<{
    projectId: string;
    actor: string;
    action: string;
    summary: string;
    metadataJson: string | null;
  }>;
  updateCalls: number;
}

const createMockD1 = (initial?: {
  project?: Project;
  members?: Array<{ project_id: string; email: string; role: string }>;
  sessions?: Map<string, { email: string; expires_at: number }>;
}) => {
  const proj = initial?.project ?? makeProject();
  const state: MockDbState = {
    projects: new Map([
      [
        proj.id,
        {
          id: proj.id,
          slug: proj.slug,
          name: proj.name,
          owner_email: proj.ownerEmail,
          status: proj.status,
          repo_slug: proj.repoSlug,
          github_webhook_secret: proj.githubWebhookSecret,
          claire_bot_id: proj.claireBotId,
          claire_chat_link: proj.claireChatLink,
          claire_conversations_link: proj.claireConversationsLink,
          claire_view_chat_group_id: proj.claireViewChatGroupId,
          max_open_issues: proj.maxOpenIssues,
          max_human_issues: proj.maxHumanIssues,
          created_at: proj.createdAt,
          updated_at: proj.updatedAt,
        },
      ],
    ]),
    members: initial?.members ?? [
      { project_id: proj.id, email: proj.ownerEmail, role: "admin" },
    ],
    sessions: initial?.sessions ?? new Map(),
    events: [],
    updateCalls: 0,
  };

  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            async first() {
              if (sql.includes("FROM auth_sessions WHERE token_hash = ?")) {
                const session = state.sessions.get(String(args[0]));
                return session
                  ? {
                      token_hash: String(args[0]),
                      email: session.email,
                      expires_at: session.expires_at,
                    }
                  : null;
              }
              if (sql.includes("FROM projects WHERE id = ? OR slug = ?")) {
                const key = String(args[0]);
                for (const row of state.projects.values()) {
                  if (row.id === key || row.slug === key) {
                    return row;
                  }
                }
                return null;
              }
              if (
                sql.includes(
                  "SELECT role FROM project_members WHERE project_id = ? AND lower(email) = ?",
                )
              ) {
                const projectId = String(args[0]);
                const email = String(args[1]).toLowerCase();
                const match = state.members.find(
                  (m) =>
                    m.project_id === projectId &&
                    m.email.toLowerCase() === email,
                );
                return match ? { role: match.role } : null;
              }
              return null;
            },
            async run() {
              if (sql.includes("UPDATE projects SET name = ?, updated_at = ?")) {
                state.updateCalls += 1;
                const [name, updatedAt, id] = args;
                const row = state.projects.get(String(id));
                if (row) {
                  row.name = String(name);
                  row.updated_at = Number(updatedAt);
                }
                return { success: true };
              }
              if (sql.includes("INSERT INTO events")) {
                state.events.push({
                  projectId: String(args[1]),
                  actor: String(args[3]),
                  action: String(args[4]),
                  summary: String(args[5]),
                  metadataJson: args[9] == null ? null : String(args[9]),
                });
                return { success: true };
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

  return { db, state };
};

describe("renameProject store helper", () => {
  it("normalizes whitespace and newlines in project names", () => {
    expect(normalizeProjectName("  My\n\tCool   Project  ")).toBe(
      "My Cool Project",
    );
    expect(normalizeProjectName("   \n\t  ")).toBe("");
  });

  it("updates name, keeps slug immutable, and logs a project.renamed event", async () => {
    const project = makeProject();
    const { db, state } = createMockD1({ project });

    const res = await renameProject(db, {
      project,
      name: "  Beta   Launch  ",
      actorEmail: "Owner@Example.com",
    });

    expect(res.changed).toBe(true);
    expect(res.project.name).toBe("Beta Launch");
    expect(res.project.slug).toBe("alpha-project");
    expect(state.projects.get(project.id)?.name).toBe("Beta Launch");
    expect(state.projects.get(project.id)?.slug).toBe("alpha-project");
    expect(state.events).toHaveLength(1);
    expect(state.events[0]).toMatchObject({
      projectId: project.id,
      actor: "owner@example.com",
      action: "project.renamed",
      summary: 'Renamed project from "Alpha Project" to "Beta Launch"',
    });
    expect(JSON.parse(state.events[0].metadataJson ?? "{}")).toEqual({
      previousName: "Alpha Project",
      name: "Beta Launch",
    });
  });

  it("is a no-op when the normalized name matches the existing name", async () => {
    const project = makeProject({ name: "Alpha Project" });
    const { db, state } = createMockD1({ project });

    const res = await renameProject(db, {
      project,
      name: "  Alpha   Project ",
      actorEmail: "owner@example.com",
    });

    expect(res.changed).toBe(false);
    expect(res.event).toBeNull();
    expect(state.updateCalls).toBe(0);
    expect(state.events).toHaveLength(0);
  });

  it("rejects empty and overly long names", async () => {
    const project = makeProject();
    const { db } = createMockD1({ project });

    await expect(
      renameProject(db, {
        project,
        name: "   ",
        actorEmail: "owner@example.com",
      }),
    ).rejects.toThrow(/required/i);

    await expect(
      renameProject(db, {
        project,
        name: "a".repeat(MAX_PROJECT_NAME_LENGTH + 1),
        actorEmail: "owner@example.com",
      }),
    ).rejects.toThrow(/at most/i);
  });
});

describe("PATCH /api/projects/:id", () => {
  const makeSessionEnv = async (
    email: string,
    role: "admin" | "member" = "admin",
  ) => {
    const token = "raw-session-token";
    const hash = await sha256Hex(token);
    const project = makeProject();
    const sessions = new Map([
      [hash, { email, expires_at: Date.now() + 60_000 }],
    ]);
    const members = [
      { project_id: project.id, email: project.ownerEmail, role: "admin" },
      ...(email !== project.ownerEmail
        ? [{ project_id: project.id, email, role }]
        : []),
    ];
    const { db, state } = createMockD1({ project, members, sessions });
    const env = { DB: db } as unknown as Env;
    return { env, state, token, project };
  };

  it("requires authentication", async () => {
    const { db, project } = {
      ...createMockD1(),
      project: makeProject(),
    };
    const res = await worker.fetch(
      new Request(`https://declare.test/api/projects/${project.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Renamed" }),
      }),
      { DB: db } as unknown as Env,
    );
    expect(res.status).toBe(401);
  });

  it("forbids non-admin collaborators from renaming", async () => {
    const { env, token, project } = await makeSessionEnv(
      "collab@example.com",
      "member",
    );
    const res = await worker.fetch(
      new Request(`https://declare.test/api/projects/${project.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: `declare_session=${token}`,
        },
        body: JSON.stringify({ name: "New Name" }),
      }),
      env,
    );
    expect(res.status).toBe(403);
  });

  it("allows project admins to rename and preserves slug", async () => {
    const { env, state, token, project } = await makeSessionEnv(
      "owner@example.com",
      "admin",
    );
    const res = await worker.fetch(
      new Request(`https://declare.test/api/projects/${project.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: `declare_session=${token}`,
        },
        body: JSON.stringify({ name: "Renamed Project" }),
      }),
      env,
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as { project: Project; changed: boolean };
    expect(data.changed).toBe(true);
    expect(data.project.name).toBe("Renamed Project");
    expect(data.project.slug).toBe("alpha-project");
    expect(state.events[0]?.action).toBe("project.renamed");
  });

  it("rejects empty name with 400", async () => {
    const { env, token, project } = await makeSessionEnv(
      "owner@example.com",
      "admin",
    );
    const res = await worker.fetch(
      new Request(`https://declare.test/api/projects/${project.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: `declare_session=${token}`,
        },
        body: JSON.stringify({ name: "   " }),
      }),
      env,
    );
    expect(res.status).toBe(400);
  });
});
