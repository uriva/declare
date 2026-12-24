import { describe, expect, it } from "vitest";
import type { Project, SharedFile } from "../src/types";
import { isSharedFilesPath, SHARED_FILES_PATH } from "../src/lib/urls";
import { isAllowedForHumanToken } from "../worker/lib/controlPlane";
import { buildCompactProjectState } from "../worker/lib/projectState";
import {
  buildSharedFileChangeDiff,
  connectSharedFileToProject,
  createSharedFile,
  deleteSharedFile,
  disconnectSharedFileFromProject,
  getSharedFileById,
  listProjectSharedFiles,
  listSharedFilesByOwner,
  notifyProjectOfSharedFileChange,
  shouldWakeSharedFileFromBody,
  shouldWakeSharedFileFromQuery,
  slugifySharedFileTitle,
  updateSharedFile,
} from "../worker/lib/sharedFiles";
import type { Env } from "../worker/types";

interface FakeSharedFileRow {
  id: string;
  owner_email: string;
  title: string;
  slug: string;
  content: string;
  version: number;
  created_at: number;
  updated_at: number;
}

interface FakeLinkRow {
  shared_file_id: string;
  project_id: string;
  connected_by: string;
  connected_at: number;
}

interface FakeEventRow {
  id: string;
  project_id: string;
  actor: string;
  action: string;
  summary: string;
  target_type: string | null;
  target_id: string | null;
  metadata_json: string | null;
}

interface FakeWakeRow {
  id: number;
  project_id: string;
  kind: string;
  actor: string;
  summary: string;
  payload_json: string;
  cause_event_id: string | null;
}

const createMockDb = () => {
  const files = new Map<string, FakeSharedFileRow>();
  const links: FakeLinkRow[] = [];
  const events: FakeEventRow[] = [];
  const wakes: FakeWakeRow[] = [];
  let nextWakeId = 1;

  const runSql = (sql: string, args: unknown[]) => {
    const q = sql.replace(/\s+/g, " ").trim();

    if (q.startsWith("INSERT INTO shared_files")) {
      const row: FakeSharedFileRow = {
        id: String(args[0]),
        owner_email: String(args[1]),
        title: String(args[2]),
        slug: String(args[3]),
        content: String(args[4]),
        version: 1,
        created_at: Number(args[5]),
        updated_at: Number(args[6]),
      };
      files.set(row.id, row);
      return { success: true, meta: { changes: 1 } };
    }

    if (q.startsWith("UPDATE shared_files SET title = ?")) {
      const id = String(args[5]);
      const existing = files.get(id);
      if (existing) {
        existing.title = String(args[0]);
        existing.slug = String(args[1]);
        existing.content = String(args[2]);
        existing.version = Number(args[3]);
        existing.updated_at = Number(args[4]);
      }
      return { success: true, meta: { changes: existing ? 1 : 0 } };
    }

    if (q.startsWith("DELETE FROM shared_file_projects WHERE shared_file_id = ? AND project_id = ?")) {
      const sfId = String(args[0]);
      const pid = String(args[1]);
      const idx = links.findIndex(
        (l) => l.shared_file_id === sfId && l.project_id === pid,
      );
      if (idx >= 0) links.splice(idx, 1);
      return { success: true, meta: { changes: idx >= 0 ? 1 : 0 } };
    }

    if (q.startsWith("DELETE FROM shared_file_projects WHERE shared_file_id = ?")) {
      const sfId = String(args[0]);
      for (let i = links.length - 1; i >= 0; i--) {
        if (links[i].shared_file_id === sfId) links.splice(i, 1);
      }
      return { success: true, meta: { changes: 1 } };
    }

    if (q.startsWith("DELETE FROM shared_files WHERE id = ?")) {
      files.delete(String(args[0]));
      return { success: true, meta: { changes: 1 } };
    }

    if (q.startsWith("INSERT INTO shared_file_projects")) {
      links.push({
        shared_file_id: String(args[0]),
        project_id: String(args[1]),
        connected_by: String(args[2]),
        connected_at: Number(args[3]),
      });
      return { success: true, meta: { changes: 1 } };
    }

    if (q.startsWith("INSERT INTO events")) {
      events.push({
        id: String(args[0]),
        project_id: String(args[1]),
        actor: String(args[3]),
        action: String(args[4]),
        summary: String(args[5]),
        target_type: args[6] ? String(args[6]) : null,
        target_id: args[7] ? String(args[7]) : null,
        metadata_json: args[9] ? String(args[9]) : null,
      });
      return { success: true, meta: { changes: 1 } };
    }

    if (q.startsWith("INSERT INTO wake_events")) {
      const id = nextWakeId++;
      wakes.push({
        id,
        project_id: String(args[0]),
        kind: String(args[1]),
        actor: String(args[2]),
        summary: String(args[3]),
        payload_json: String(args[4]),
        cause_event_id: args[5] ? String(args[5]) : null,
      });
      return { success: true, meta: { changes: 1, last_row_id: id } };
    }

    return { success: true, meta: { changes: 0 } };
  };

  const firstSql = (sql: string, args: unknown[]) => {
    const q = sql.replace(/\s+/g, " ").trim();

    if (q.includes("FROM shared_files WHERE id = ?")) {
      const row = files.get(String(args[0]));
      return row ? { ...row } : null;
    }

    if (q.includes("FROM shared_files WHERE LOWER(owner_email) = ? AND slug = ?")) {
      const email = String(args[0]).toLowerCase();
      const slug = String(args[1]);
      for (const row of files.values()) {
        if (row.owner_email.toLowerCase() === email && row.slug === slug) {
          return { id: row.id };
        }
      }
      return null;
    }

    if (q.includes("FROM shared_file_projects WHERE shared_file_id = ? AND project_id = ?")) {
      const sfId = String(args[0]);
      const pid = String(args[1]);
      const found = links.find(
        (l) => l.shared_file_id === sfId && l.project_id === pid,
      );
      return found ? { 1: 1 } : null;
    }

    if (q.startsWith("INSERT INTO wake_events")) {
      const id = nextWakeId++;
      const row = {
        id,
        project_id: String(args[0]),
        kind: String(args[1]),
        actor: String(args[2]),
        summary: String(args[3]),
        payload_json: args[4] ? String(args[4]) : "{}",
        cause_event_id: args[5] ? String(args[5]) : null,
        created_at: Number(args[6] ?? Date.now()),
      };
      wakes.push(row);
      return row;
    }

    if (q.includes("FROM wake_events WHERE id = ?")) {
      const id = Number(args[0]);
      const found = wakes.find((w) => w.id === id);
      return found
        ? { ...found, created_at: Date.now() }
        : null;
    }

    return null;
  };

  const allSql = (sql: string, args: unknown[]) => {
    const q = sql.replace(/\s+/g, " ").trim();

    if (q.includes("FROM shared_files WHERE LOWER(owner_email) = ?")) {
      const email = String(args[0]).toLowerCase();
      const rows = [...files.values()]
        .filter((r) => r.owner_email.toLowerCase() === email)
        .sort((a, b) => b.updated_at - a.updated_at);
      return { results: rows.map((r) => ({ ...r })) };
    }

    if (q.includes("FROM shared_files sf INNER JOIN shared_file_projects sfp")) {
      const pid = String(args[0]);
      const matching = links
        .filter((l) => l.project_id === pid)
        .sort((a, b) => a.connected_at - b.connected_at)
        .map((l) => files.get(l.shared_file_id))
        .filter((f): f is FakeSharedFileRow => Boolean(f));
      return { results: matching.map((r) => ({ ...r })) };
    }

    if (q.includes("SELECT shared_file_id, project_id FROM shared_file_projects")) {
      const idSet = new Set(args.map((a) => String(a)));
      const matching = links
        .filter((l) => idSet.has(l.shared_file_id))
        .sort((a, b) => a.connected_at - b.connected_at);
      return { results: matching.map((l) => ({ ...l })) };
    }

    return { results: [] };
  };

  const db = {
    prepare(sql: string) {
      const bound = (args: unknown[]) => ({
        __sql: sql,
        __args: args,
        async run() {
          return runSql(sql, args);
        },
        async first() {
          return firstSql(sql, args);
        },
        async all() {
          return allSql(sql, args);
        },
      });
      return {
        bind: (...args: unknown[]) => bound(args),
        async run() {
          return runSql(sql, []);
        },
        async first() {
          return firstSql(sql, []);
        },
        async all() {
          return allSql(sql, []);
        },
      };
    },
    async batch(stmts: Array<{ run: () => Promise<unknown> }>) {
      const res = [];
      for (const s of stmts) {
        res.push(await s.run());
      }
      return res;
    },
  } as unknown as D1Database;

  return { db, files, links, events, wakes };
};

const makeProject = (overrides: Partial<Project> = {}): Project => ({
  id: "prj_1",
  slug: "demo-app",
  name: "Demo App",
  ownerEmail: "owner@example.com",
  status: "active",
  repoSlug: null,
  githubWebhookSecret: "sec",
  claireBotId: null,
  claireChatLink: null,
  claireConversationsLink: null,
  claireViewChatGroupId: null,
  maxOpenIssues: 8,
  maxHumanIssues: 3,
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
  ...overrides,
});

describe("shared files", () => {
  it("slugifies titles and deduplicates slugs per owner", async () => {
    expect(slugifySharedFileTitle("Marketing & SEO!")).toBe("marketing-seo");
    expect(slugifySharedFileTitle("   ")).toBe("shared-file");

    const { db } = createMockDb();
    const first = await createSharedFile(db, {
      ownerEmail: "owner@example.com",
      title: "Marketing & SEO",
      content: "Use Google Search Console regularly to optimize marketing.",
    });
    const second = await createSharedFile(db, {
      ownerEmail: "owner@example.com",
      title: "Marketing & SEO",
      content: "Another copy",
    });
    expect(first.slug).toBe("marketing-seo");
    expect(second.slug).toBe("marketing-seo-2");
  });

  it("connects, updates, and disconnects projects while emitting diffs and wake events", async () => {
    const { db, events, wakes } = createMockDb();
    const env = { DB: db } as unknown as Env;
    const activeProject = makeProject({ id: "prj_a", name: "App A", status: "active" });
    const pausedProject = makeProject({ id: "prj_b", name: "App B", status: "paused" });

    const created = await createSharedFile(db, {
      ownerEmail: "owner@example.com",
      title: "Marketing Practices",
      content: "# Marketing\n- Use Google Search Console regularly to optimize marketing.\n",
    });

    // Connect to active project -> wakes with addition diff
    const conn1 = await connectSharedFileToProject(db, {
      sharedFileId: created.id,
      projectId: activeProject.id,
      connectedBy: "owner@example.com",
    });
    expect(conn1.connected).toBe(true);

    // Idempotent second connect does not re-connect
    const conn1Again = await connectSharedFileToProject(db, {
      sharedFileId: created.id,
      projectId: activeProject.id,
      connectedBy: "owner@example.com",
    });
    expect(conn1Again.connected).toBe(false);

    const fileAfterConnect = (await getSharedFileById(db, created.id))!;
    expect(fileAfterConnect.projectIds).toEqual(["prj_a"]);

    // Connect to active project: quiet by default (no wake unless wake: true)
    const notifyConnectQuiet = await notifyProjectOfSharedFileChange(
      env,
      activeProject,
      {
        kind: "connected",
        file: fileAfterConnect,
        actorEmail: "owner@example.com",
      },
    );
    expect(notifyConnectQuiet.woken).toBe(false);
    expect(wakes).toHaveLength(0);

    // Connect with explicit wake: true -> wakes with addition diff
    const notifyConnect = await notifyProjectOfSharedFileChange(env, activeProject, {
      kind: "connected",
      file: fileAfterConnect,
      actorEmail: "owner@example.com",
      wake: true,
    });
    expect(notifyConnect.woken).toBe(true);
    expect(notifyConnect.diff).toContain(
      "+ - Use Google Search Console regularly to optimize marketing.",
    );
    expect(wakes).toHaveLength(1);
    expect(wakes[0].kind).toBe("shared_file.connected");
    expect(wakes[0].payload_json).toContain(
      "+ - Use Google Search Console regularly",
    );

    // Connect to paused project -> logs event but does NOT wake even with wake: true
    await connectSharedFileToProject(db, {
      sharedFileId: created.id,
      projectId: pausedProject.id,
      connectedBy: "owner@example.com",
    });
    const notifyPaused = await notifyProjectOfSharedFileChange(env, pausedProject, {
      kind: "connected",
      file: fileAfterConnect,
      actorEmail: "owner@example.com",
      wake: true,
    });
    expect(notifyPaused.woken).toBe(false);
    expect(wakes).toHaveLength(1);

    // Update content -> bumps version & wakes active project only when wake: true
    const updated = await updateSharedFile(db, created.id, {
      content:
        "# Marketing\n- Use Google Search Console weekly to optimize marketing.\n- Track branded vs non-branded queries.\n",
    });
    expect(updated.changed).toBe(true);
    expect(updated.file.version).toBe(2);

    const notifyUpdate = await notifyProjectOfSharedFileChange(env, activeProject, {
      kind: "updated",
      file: updated.file,
      previousContent: updated.previous.content,
      actorEmail: "owner@example.com",
      wake: true,
    });
    expect(notifyUpdate.woken).toBe(true);
    expect(notifyUpdate.diff).toContain(
      "- - Use Google Search Console regularly",
    );
    expect(notifyUpdate.diff).toContain(
      "+ - Use Google Search Console weekly",
    );
    expect(notifyUpdate.diff).toContain(
      "+ - Track branded vs non-branded queries.",
    );
    expect(wakes).toHaveLength(2);
    expect(wakes[1].kind).toBe("shared_file.updated");

    // Disconnect active project -> wakes with removal diff when wake: true
    const disc = await disconnectSharedFileFromProject(db, {
      sharedFileId: created.id,
      projectId: activeProject.id,
    });
    expect(disc.disconnected).toBe(true);

    const notifyDisconnect = await notifyProjectOfSharedFileChange(
      env,
      activeProject,
      {
        kind: "disconnected",
        file: updated.file,
        actorEmail: "owner@example.com",
        wake: true,
      },
    );
    expect(notifyDisconnect.woken).toBe(true);
    expect(notifyDisconnect.diff).toContain(
      "- - Use Google Search Console weekly",
    );
    expect(wakes).toHaveLength(3);
    expect(wakes[2].kind).toBe("shared_file.disconnected");

    const remainingForA = await listProjectSharedFiles(db, activeProject.id);
    expect(remainingForA).toEqual([]);
    const remainingForB = await listProjectSharedFiles(db, pausedProject.id);
    expect(remainingForB.map((f) => f.id)).toEqual([created.id]);

    // Delete removes file and links
    await deleteSharedFile(db, created.id);
    expect(await listSharedFilesByOwner(db, "owner@example.com")).toEqual([]);
    expect(await listProjectSharedFiles(db, pausedProject.id)).toEqual([]);
    expect(events.some((e) => e.action === "shared_file.connected")).toBe(true);
    expect(events.some((e) => e.action === "shared_file.updated")).toBe(true);
    expect(events.some((e) => e.action === "shared_file.disconnected")).toBe(true);
  });

  it("exposes connected sharedFiles in compact project state", () => {
    const sf: SharedFile = {
      id: "shf_1",
      ownerEmail: "owner@example.com",
      title: "Marketing Practices",
      slug: "marketing-practices",
      content: "Use Google Search Console regularly to optimize marketing.",
      version: 3,
      projectIds: ["prj_1"],
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_001_000,
    };

    const state = buildCompactProjectState({
      project: makeProject(),
      members: [],
      vaultSecrets: [],
      latest: null,
      previous: null,
      issues: [],
      events: [],
      sharedFiles: [sf],
    });

    expect(state.sharedFiles).toEqual([
      {
        id: "shf_1",
        title: "Marketing Practices",
        slug: "marketing-practices",
        version: 3,
        updatedAt: 1_700_000_001_000,
        content: "Use Google Search Console regularly to optimize marketing.",
      },
    ]);

    const emptyState = buildCompactProjectState({
      project: makeProject(),
      members: [],
      vaultSecrets: [],
      latest: null,
      previous: null,
      issues: [],
      events: [],
      sharedFiles: [],
    });
    expect(emptyState.sharedFiles).toBeUndefined();
  });

  it("handles empty diff gracefully and allows human tokens + /shared URL", () => {
    const emptyFile: SharedFile = {
      id: "shf_empty",
      ownerEmail: "owner@example.com",
      title: "Empty",
      slug: "empty",
      content: "",
      version: 1,
      projectIds: [],
      createdAt: 1,
      updatedAt: 1,
    };
    expect(
      buildSharedFileChangeDiff({ kind: "connected", file: emptyFile }),
    ).toBe("");

    expect(SHARED_FILES_PATH).toBe("/shared");
    expect(isSharedFilesPath("/shared")).toBe(true);
    expect(isSharedFilesPath("/shared/")).toBe(true);
    expect(isSharedFilesPath("/highlights")).toBe(false);

    expect(isAllowedForHumanToken("GET", "/api/shared-files")).toBe(true);
    expect(isAllowedForHumanToken("POST", "/api/shared-files")).toBe(true);
    expect(isAllowedForHumanToken("PATCH", "/api/shared-files/shf_1")).toBe(true);
    expect(isAllowedForHumanToken("DELETE", "/api/shared-files/shf_1")).toBe(true);
    expect(isAllowedForHumanToken("POST", "/api/shared-files/shf_1/wake")).toBe(true);
    expect(
      isAllowedForHumanToken("POST", "/api/shared-files/shf_1/projects/prj_1"),
    ).toBe(true);
    expect(
      isAllowedForHumanToken("DELETE", "/api/shared-files/shf_1/projects/prj_1"),
    ).toBe(true);
    expect(
      isAllowedForHumanToken("PUT", "/api/shared-files/shf_1/projects"),
    ).toBe(true);
    expect(
      isAllowedForHumanToken("GET", "/api/projects/prj_1/shared-files"),
    ).toBe(true);

    expect(shouldWakeSharedFileFromBody({})).toBe(false);
    expect(shouldWakeSharedFileFromBody({ wake: false })).toBe(false);
    expect(shouldWakeSharedFileFromBody({ wake: true })).toBe(true);
    expect(shouldWakeSharedFileFromBody({ wakeClaire: true })).toBe(true);

    expect(shouldWakeSharedFileFromQuery(undefined)).toBe(false);
    expect(shouldWakeSharedFileFromQuery("false")).toBe(false);
    expect(shouldWakeSharedFileFromQuery("0")).toBe(false);
    expect(shouldWakeSharedFileFromQuery("true")).toBe(true);
    expect(shouldWakeSharedFileFromQuery("1")).toBe(true);
  });
});
