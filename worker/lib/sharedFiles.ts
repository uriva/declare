import type { Project, SharedFile } from "../../src/types";
import type { Env } from "../types";
import { newId } from "./crypto";
import { formatUnifiedDiff } from "./diff";
import { wakeProjectAgents } from "./orchestrator";
import { appendEvent, getProjectById } from "./store";

type Row = Record<string, unknown>;

export const MAX_SHARED_FILE_TITLE_LENGTH = 120;
export const MAX_SHARED_FILE_CONTENT_LENGTH = 100_000;

export const slugifySharedFileTitle = (title: string): string => {
  const base = title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return base || "shared-file";
};

const normalizeOwner = (email: string): string => email.trim().toLowerCase();

const mapSharedFileRow = (r: Row, projectIds: string[]): SharedFile => ({
  id: String(r.id),
  ownerEmail: String(r.owner_email),
  title: String(r.title),
  slug: String(r.slug),
  content: String(r.content ?? ""),
  version: Number(r.version ?? 1),
  projectIds,
  createdAt: Number(r.created_at),
  updatedAt: Number(r.updated_at),
});

const fetchLinksBySharedFileIds = async (
  db: D1Database,
  ids: string[],
): Promise<Map<string, string[]>> => {
  const map = new Map<string, string[]>();
  if (ids.length === 0) return map;
  const placeholders = ids.map(() => "?").join(", ");
  const { results } = await db
    .prepare(
      `SELECT shared_file_id, project_id
       FROM shared_file_projects
       WHERE shared_file_id IN (${placeholders})
       ORDER BY connected_at ASC`,
    )
    .bind(...ids)
    .all();
  for (const row of results as Row[]) {
    const sfId = String(row.shared_file_id);
    const pid = String(row.project_id);
    const list = map.get(sfId) ?? [];
    list.push(pid);
    map.set(sfId, list);
  }
  return map;
};

export const listSharedFilesByOwner = async (
  db: D1Database,
  ownerEmail: string,
): Promise<SharedFile[]> => {
  const email = normalizeOwner(ownerEmail);
  try {
    const { results } = await db
      .prepare(
        `SELECT * FROM shared_files
         WHERE LOWER(owner_email) = ?
         ORDER BY updated_at DESC, created_at DESC`,
      )
      .bind(email)
      .all();
    const rows = results as Row[];
    if (rows.length === 0) return [];
    const links = await fetchLinksBySharedFileIds(
      db,
      rows.map((r) => String(r.id)),
    );
    return rows.map((r) => mapSharedFileRow(r, links.get(String(r.id)) ?? []));
  } catch {
    return [];
  }
};

export const listProjectSharedFiles = async (
  db: D1Database,
  projectId: string,
): Promise<SharedFile[]> => {
  try {
    const { results } = await db
      .prepare(
        `SELECT sf.*
         FROM shared_files sf
         INNER JOIN shared_file_projects sfp
           ON sfp.shared_file_id = sf.id
         WHERE sfp.project_id = ?
         ORDER BY sfp.connected_at ASC, sf.title ASC`,
      )
      .bind(projectId)
      .all();
    const rows = results as Row[];
    if (rows.length === 0) return [];
    const links = await fetchLinksBySharedFileIds(
      db,
      rows.map((r) => String(r.id)),
    );
    return rows.map((r) => mapSharedFileRow(r, links.get(String(r.id)) ?? []));
  } catch {
    return [];
  }
};

export const getSharedFileById = async (
  db: D1Database,
  id: string,
): Promise<SharedFile | null> => {
  try {
    const row = await db
      .prepare("SELECT * FROM shared_files WHERE id = ? LIMIT 1")
      .bind(id)
      .first();
    if (!row) return null;
    const links = await fetchLinksBySharedFileIds(db, [String(row.id)]);
    return mapSharedFileRow(row as Row, links.get(String(row.id)) ?? []);
  } catch {
    return null;
  }
};

const pickUniqueSlug = async (
  db: D1Database,
  ownerEmail: string,
  title: string,
  excludeId?: string,
): Promise<string> => {
  const email = normalizeOwner(ownerEmail);
  const base = slugifySharedFileTitle(title);
  let candidate = base;
  for (let i = 1; i <= 100; i++) {
    const existing = await db
      .prepare(
        "SELECT id FROM shared_files WHERE LOWER(owner_email) = ? AND slug = ? LIMIT 1",
      )
      .bind(email, candidate)
      .first();
    if (!existing || (excludeId && String(existing.id) === excludeId)) {
      return candidate;
    }
    candidate = `${base}-${i + 1}`;
  }
  return `${base}-${newId("sf").slice(-6)}`;
};

export const createSharedFile = async (
  db: D1Database,
  input: {
    ownerEmail: string;
    title: string;
    content?: string;
  },
): Promise<SharedFile> => {
  const ownerEmail = normalizeOwner(input.ownerEmail);
  const title = input.title.trim().slice(0, MAX_SHARED_FILE_TITLE_LENGTH);
  if (!title) {
    throw new Error("Title is required");
  }
  const content = (input.content ?? "").replace(/\r\n/g, "\n");
  if (content.length > MAX_SHARED_FILE_CONTENT_LENGTH) {
    throw new Error(
      `Shared file content exceeds ${MAX_SHARED_FILE_CONTENT_LENGTH} characters`,
    );
  }

  const id = newId("shf");
  const slug = await pickUniqueSlug(db, ownerEmail, title);
  const now = Date.now();

  await db
    .prepare(
      `INSERT INTO shared_files (id, owner_email, title, slug, content, version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
    )
    .bind(id, ownerEmail, title, slug, content, now, now)
    .run();

  return {
    id,
    ownerEmail,
    title,
    slug,
    content,
    version: 1,
    projectIds: [],
    createdAt: now,
    updatedAt: now,
  };
};

export const updateSharedFile = async (
  db: D1Database,
  id: string,
  input: {
    title?: string;
    content?: string;
  },
): Promise<{
  file: SharedFile;
  previous: SharedFile;
  changed: boolean;
  contentChanged: boolean;
}> => {
  const previous = await getSharedFileById(db, id);
  if (!previous) {
    throw new Error("Shared file not found");
  }

  const nextTitle =
    input.title !== undefined
      ? input.title.trim().slice(0, MAX_SHARED_FILE_TITLE_LENGTH)
      : previous.title;
  if (!nextTitle) {
    throw new Error("Title is required");
  }
  const nextContent =
    input.content !== undefined
      ? input.content.replace(/\r\n/g, "\n")
      : previous.content;
  if (nextContent.length > MAX_SHARED_FILE_CONTENT_LENGTH) {
    throw new Error(
      `Shared file content exceeds ${MAX_SHARED_FILE_CONTENT_LENGTH} characters`,
    );
  }

  const titleChanged = nextTitle !== previous.title;
  const contentChanged = nextContent !== previous.content;
  const changed = titleChanged || contentChanged;

  if (!changed) {
    return { file: previous, previous, changed: false, contentChanged: false };
  }

  const nextSlug = titleChanged
    ? await pickUniqueSlug(db, previous.ownerEmail, nextTitle, previous.id)
    : previous.slug;
  const nextVersion = previous.version + 1;
  const now = Date.now();

  await db
    .prepare(
      `UPDATE shared_files
       SET title = ?, slug = ?, content = ?, version = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(nextTitle, nextSlug, nextContent, nextVersion, now, id)
    .run();

  const file: SharedFile = {
    ...previous,
    title: nextTitle,
    slug: nextSlug,
    content: nextContent,
    version: nextVersion,
    updatedAt: now,
  };
  return { file, previous, changed: true, contentChanged };
};

export const deleteSharedFile = async (
  db: D1Database,
  id: string,
): Promise<void> => {
  await db.batch([
    db
      .prepare("DELETE FROM shared_file_projects WHERE shared_file_id = ?")
      .bind(id),
    db.prepare("DELETE FROM shared_files WHERE id = ?").bind(id),
  ]);
};

export const connectSharedFileToProject = async (
  db: D1Database,
  input: {
    sharedFileId: string;
    projectId: string;
    connectedBy: string;
  },
): Promise<{ connected: boolean }> => {
  const existing = await db
    .prepare(
      "SELECT 1 FROM shared_file_projects WHERE shared_file_id = ? AND project_id = ? LIMIT 1",
    )
    .bind(input.sharedFileId, input.projectId)
    .first();
  if (existing) {
    return { connected: false };
  }
  await db
    .prepare(
      `INSERT INTO shared_file_projects (shared_file_id, project_id, connected_by, connected_at)
       VALUES (?, ?, ?, ?)`,
    )
    .bind(
      input.sharedFileId,
      input.projectId,
      normalizeOwner(input.connectedBy),
      Date.now(),
    )
    .run();
  return { connected: true };
};

export const disconnectSharedFileFromProject = async (
  db: D1Database,
  input: {
    sharedFileId: string;
    projectId: string;
  },
): Promise<{ disconnected: boolean }> => {
  const existing = await db
    .prepare(
      "SELECT 1 FROM shared_file_projects WHERE shared_file_id = ? AND project_id = ? LIMIT 1",
    )
    .bind(input.sharedFileId, input.projectId)
    .first();
  if (!existing) {
    return { disconnected: false };
  }
  await db
    .prepare(
      "DELETE FROM shared_file_projects WHERE shared_file_id = ? AND project_id = ?",
    )
    .bind(input.sharedFileId, input.projectId)
    .run();
  return { disconnected: true };
};

export type SharedFileChangeKind = "connected" | "disconnected" | "updated";

export const buildSharedFileChangeDiff = (input: {
  kind: SharedFileChangeKind;
  file: SharedFile;
  previousContent?: string;
}): string => {
  const prev =
    input.kind === "connected"
      ? ""
      : input.kind === "disconnected"
        ? input.file.content
        : (input.previousContent ?? "");
  const next =
    input.kind === "disconnected" ? "" : input.file.content;
  if (!prev && !next) return "";
  return formatUnifiedDiff(prev, next, {
    context: 2,
    maxChars: 6000,
  });
};

export const shouldWakeSharedFileFromBody = (
  body: { wake?: boolean; wakeClaire?: boolean } | null | undefined,
): boolean => body?.wake === true || body?.wakeClaire === true;

export const shouldWakeSharedFileFromQuery = (
  wakeParam: string | undefined | null,
): boolean => wakeParam === "true" || wakeParam === "1";

export const notifyProjectOfSharedFileChange = async (
  env: Env,
  project: Project,
  input: {
    kind: SharedFileChangeKind;
    file: SharedFile;
    previousContent?: string;
    previousTitle?: string;
    actorEmail: string;
    wake?: boolean;
  },
): Promise<{ woken: boolean; diff: string }> => {
  const diff = buildSharedFileChangeDiff({
    kind: input.kind,
    file: input.file,
    previousContent: input.previousContent,
  });

  const action =
    input.kind === "connected"
      ? "shared_file.connected"
      : input.kind === "disconnected"
        ? "shared_file.disconnected"
        : "shared_file.updated";

  const summary =
    input.kind === "connected"
      ? `Connected shared file "${input.file.title}" (v${input.file.version})`
      : input.kind === "disconnected"
        ? `Disconnected shared file "${input.file.title}"`
        : `Shared file "${input.file.title}" updated to v${input.file.version}`;

  const metadata: Record<string, unknown> = {
    sharedFileId: input.file.id,
    title: input.file.title,
    slug: input.file.slug,
    version: input.file.version,
    ...(input.previousTitle && input.previousTitle !== input.file.title
      ? { previousTitle: input.previousTitle }
      : {}),
  };

  const event = await appendEvent(env.DB, {
    projectId: project.id,
    actor: input.actorEmail,
    action,
    summary,
    targetType: "shared_file",
    targetId: input.file.id,
    metadata,
  });

  if (input.wake !== true || project.status !== "active") {
    return { woken: false, diff };
  }

  const diffBlock = diff
    ? `\n\nDiff:\n\`\`\`diff\n${diff.slice(0, 6000)}\n\`\`\``
    : "";

  const taskDescription =
    input.kind === "connected"
      ? `Shared file "${input.file.title}" (v${input.file.version}) was connected to this project. Treat its practices/rules as active for this project alongside the project document (local project # Constraints override if explicitly conflicted).${diffBlock}`
      : input.kind === "disconnected"
        ? `Shared file "${input.file.title}" was disconnected from this project and no longer applies.${diffBlock}`
        : `Shared file "${input.file.title}" was updated to v${input.file.version}.${diffBlock}`;

  const res = await wakeProjectAgents(env, project, {
    kind: action,
    reason: summary,
    actorEmail: input.actorEmail,
    causeEventId: event.id,
    eventMetadata: metadata,
    taskDescription,
  });

  return { woken: res.woken, diff };
};

export const updateAndNotifySharedFile = async (
  env: Env,
  input: {
    id: string;
    title?: string;
    content?: string;
    actor: string;
    wake?: boolean;
    skipWakeProjectId?: string | null;
  },
): Promise<{
  file: SharedFile;
  previous: SharedFile;
  changed: boolean;
  contentChanged: boolean;
  wokenProjectIds: string[];
}> => {
  const result = await updateSharedFile(env.DB, input.id, {
    title: input.title,
    content: input.content,
  });

  const wokenProjectIds: string[] = [];
  if (result.changed) {
    for (const pid of result.file.projectIds) {
      const project = await getProjectById(env.DB, pid);
      if (!project) continue;
      const shouldWakeProject =
        input.wake === true &&
        (!input.skipWakeProjectId || pid !== input.skipWakeProjectId);
      const res = await notifyProjectOfSharedFileChange(env, project, {
        kind: "updated",
        file: result.file,
        previousContent: result.previous.content,
        previousTitle: result.previous.title,
        actorEmail: input.actor,
        wake: shouldWakeProject,
      });
      if (res.woken) wokenProjectIds.push(project.id);
    }
  }

  return { ...result, wokenProjectIds };
};
