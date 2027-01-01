import type {
  ChatMessage,
  ChatMessageAuthorType,
  PendingProjectChatSummary,
  ProjectChatState,
} from "../../src/types";
import { newId } from "./crypto";

type Row = Record<string, unknown>;

export const MAX_CHAT_MESSAGE_LENGTH = 16_000;
export const DEFAULT_CHAT_LIST_LIMIT = 80;
export const MAX_CHAT_LIST_LIMIT = 200;

export const normalizeChatEmail = (email: string): string =>
  email.trim().toLowerCase();

export const normalizeChatAgentHandle = (handle?: string | null): string => {
  const clean = (handle ?? "").trim().toLowerCase().replace(/^@+/, "");
  if (!clean || clean === "coordinator") return "claire";
  return clean.slice(0, 32);
};

const isMissingChatColumnOrTableError = (err: unknown): boolean => {
  const msg = err instanceof Error ? err.message : String(err);
  return /no such column|has no column named|no such table/i.test(msg);
};

const clampChatLimit = (limit?: number | null): number => {
  if (limit == null || !Number.isFinite(limit)) return DEFAULT_CHAT_LIST_LIMIT;
  return Math.max(1, Math.min(MAX_CHAT_LIST_LIMIT, Math.floor(limit)));
};

const mapChatMessage = (r: Row): ChatMessage => ({
  id: String(r.id),
  projectId: String(r.project_id),
  userEmail: String(r.user_email),
  agentHandle: r.agent_handle ? String(r.agent_handle) : "claire",
  authorType:
    String(r.author_type) === "agent" ? "agent" : ("human" as ChatMessageAuthorType),
  authorName: String(r.author_name),
  body: String(r.body),
  model: r.model ? String(r.model) : null,
  turnId: r.turn_id ? String(r.turn_id) : null,
  createdAt: Number(r.created_at),
});

export const listUserChatMessages = async (
  db: D1Database,
  projectId: string,
  userEmail: string,
  opts?: { limit?: number | null; since?: number | null; agentHandle?: string | null },
): Promise<ChatMessage[]> => {
  const email = normalizeChatEmail(userEmail);
  if (!email) return [];
  const agentHandle = normalizeChatAgentHandle(opts?.agentHandle);
  const limit = clampChatLimit(opts?.limit);
  const since =
    opts?.since != null && Number.isFinite(opts.since) && opts.since > 0
      ? Math.floor(opts.since)
      : null;

  try {
    if (since != null) {
      const { results } = await db
        .prepare(
          `SELECT id, project_id, user_email, agent_handle, author_type, author_name, body, model, turn_id, created_at
           FROM project_chat_messages
           WHERE project_id = ? AND user_email = ? AND agent_handle = ? AND created_at > ?
           ORDER BY created_at ASC, id ASC
           LIMIT ?`,
        )
        .bind(projectId, email, agentHandle, since, limit)
        .all();
      return (results as Row[]).map(mapChatMessage);
    }

    // Fetch newest N then reverse so client gets chronological order
    const { results } = await db
      .prepare(
        `SELECT id, project_id, user_email, agent_handle, author_type, author_name, body, model, turn_id, created_at
         FROM project_chat_messages
         WHERE project_id = ? AND user_email = ? AND agent_handle = ?
         ORDER BY created_at DESC, id DESC
         LIMIT ?`,
      )
      .bind(projectId, email, agentHandle, limit)
      .all();
    return (results as Row[]).map(mapChatMessage).reverse();
  } catch (err) {
    if (isMissingChatColumnOrTableError(err) && agentHandle === "claire") {
      try {
        const { results } = await db
          .prepare(
            `SELECT id, project_id, user_email, author_type, author_name, body, model, turn_id, created_at
             FROM project_chat_messages
             WHERE project_id = ? AND user_email = ?
             ORDER BY created_at DESC, id DESC
             LIMIT ?`,
          )
          .bind(projectId, email, limit)
          .all();
        return (results as Row[]).map(mapChatMessage).reverse();
      } catch {
        return [];
      }
    }
    return [];
  }
};

export const getUserChatReadAt = async (
  db: D1Database,
  projectId: string,
  userEmail: string,
  agentHandle?: string | null,
): Promise<number | null> => {
  const email = normalizeChatEmail(userEmail);
  if (!email) return null;
  const handle = normalizeChatAgentHandle(agentHandle);
  try {
    const row = (await db
      .prepare(
        `SELECT last_read_at FROM project_chat_agent_reads
         WHERE project_id = ? AND user_email = ? AND agent_handle = ?`,
      )
      .bind(projectId, email, handle)
      .first()) as Row | null;
    if (row?.last_read_at != null) return Number(row.last_read_at);
  } catch {
    // fallback below for pre-0043 tables
  }
  if (handle !== "claire") return null;
  try {
    const row = (await db
      .prepare(
        `SELECT last_read_at FROM project_chat_reads WHERE project_id = ? AND user_email = ?`,
      )
      .bind(projectId, email)
      .first()) as Row | null;
    return row?.last_read_at != null ? Number(row.last_read_at) : null;
  } catch {
    return null;
  }
};

export const markUserChatRead = async (
  db: D1Database,
  projectId: string,
  userEmail: string,
  at = Date.now(),
  agentHandle?: string | null,
): Promise<number> => {
  const email = normalizeChatEmail(userEmail);
  const handle = normalizeChatAgentHandle(agentHandle);
  const ts = Math.max(0, Math.floor(at));
  if (!email) return ts;
  try {
    await db
      .prepare(
        `INSERT INTO project_chat_agent_reads (project_id, user_email, agent_handle, last_read_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(project_id, user_email, agent_handle) DO UPDATE SET
           last_read_at = MAX(project_chat_agent_reads.last_read_at, excluded.last_read_at)`,
      )
      .bind(projectId, email, handle, ts)
      .run();
  } catch {
    // Non-fatal if migration 0043 not yet applied
  }
  if (handle === "claire") {
    try {
      await db
        .prepare(
          `INSERT INTO project_chat_reads (project_id, user_email, last_read_at)
           VALUES (?, ?, ?)
           ON CONFLICT(project_id, user_email) DO UPDATE SET
             last_read_at = MAX(project_chat_reads.last_read_at, excluded.last_read_at)`,
        )
        .bind(projectId, email, ts)
        .run();
    } catch {
      // Non-fatal if migration not yet applied
    }
  }
  return ts;
};

export const getUserChatState = async (
  db: D1Database,
  projectId: string,
  userEmail: string,
  limit = DEFAULT_CHAT_LIST_LIMIT,
  agentHandle?: string | null,
): Promise<ProjectChatState> => {
  const email = normalizeChatEmail(userEmail);
  const handle = normalizeChatAgentHandle(agentHandle);
  if (!email) {
    return { messages: [], lastReadAt: null, unreadCount: 0, agentHandle: handle };
  }

  const [messages, lastReadAt] = await Promise.all([
    listUserChatMessages(db, projectId, email, { limit, agentHandle: handle }),
    getUserChatReadAt(db, projectId, email, handle),
  ]);

  const readCutoff = lastReadAt ?? 0;
  let unreadCount = 0;
  for (const m of messages) {
    if (m.authorType === "agent" && m.createdAt > readCutoff) {
      unreadCount += 1;
    }
  }

  return {
    messages,
    lastReadAt,
    unreadCount,
    agentHandle: handle,
  };
};

export const getUserChatLiveSummary = async (
  db: D1Database,
  projectId: string,
  userEmail: string,
): Promise<{ latestChatAt: number; unreadChatCount: number }> => {
  const email = normalizeChatEmail(userEmail);
  if (!email) return { latestChatAt: 0, unreadChatCount: 0 };
  try {
    const [latestRow, readRow] = await Promise.all([
      db
        .prepare(
          `SELECT COALESCE(MAX(created_at), 0) AS latest_at
           FROM project_chat_messages
           WHERE project_id = ? AND user_email = ?`,
        )
        .bind(projectId, email)
        .first() as Promise<Row | null>,
      db
        .prepare(
          `SELECT last_read_at
           FROM project_chat_reads
           WHERE project_id = ? AND user_email = ?`,
        )
        .bind(projectId, email)
        .first() as Promise<Row | null>,
    ]);

    const latestChatAt = Number(latestRow?.latest_at ?? 0);
    if (latestChatAt <= 0) {
      return { latestChatAt: 0, unreadChatCount: 0 };
    }
    const readCutoff = Number(readRow?.last_read_at ?? 0);
    const unreadRow = (await db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM project_chat_messages
         WHERE project_id = ? AND user_email = ? AND author_type = 'agent' AND created_at > ?`,
      )
      .bind(projectId, email, readCutoff)
      .first()) as Row | null;
    return {
      latestChatAt,
      unreadChatCount: Number(unreadRow?.cnt ?? 0),
    };
  } catch {
    return { latestChatAt: 0, unreadChatCount: 0 };
  }
};

export const appendUserChatMessage = async (
  db: D1Database,
  input: {
    projectId: string;
    userEmail: string;
    agentHandle?: string | null;
    authorType: ChatMessageAuthorType;
    authorName: string;
    body: string;
    model?: string | null;
    turnId?: string | null;
    createdAt?: number;
  },
): Promise<ChatMessage> => {
  const email = normalizeChatEmail(input.userEmail);
  if (!email) throw new Error("userEmail is required");
  const agentHandle = normalizeChatAgentHandle(
    input.agentHandle ??
      (input.authorType === "agent" ? input.authorName : "claire"),
  );
  const body = input.body.trim();
  if (!body) throw new Error("Chat message body is required");
  if (body.length > MAX_CHAT_MESSAGE_LENGTH) {
    throw new Error(
      `Chat message is too long (max ${MAX_CHAT_MESSAGE_LENGTH.toLocaleString()} characters).`,
    );
  }

  const id = newId("cht");
  const createdAt = input.createdAt ?? Date.now();
  const authorName =
    input.authorName.trim() ||
    (input.authorType === "agent" ? agentHandle : email);
  const model = input.model?.trim() || null;
  const turnId = input.turnId?.trim() || null;

  try {
    await db
      .prepare(
        `INSERT INTO project_chat_messages
         (id, project_id, user_email, agent_handle, author_type, author_name, body, model, turn_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.projectId,
        email,
        agentHandle,
        input.authorType,
        authorName,
        body,
        model,
        turnId,
        createdAt,
      )
      .run();
  } catch (err) {
    if (!isMissingChatColumnOrTableError(err)) throw err;
    await db
      .prepare(
        `INSERT INTO project_chat_messages
         (id, project_id, user_email, author_type, author_name, body, model, turn_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.projectId,
        email,
        input.authorType,
        authorName,
        body,
        model,
        turnId,
        createdAt,
      )
      .run();
  }

  if (input.authorType === "human") {
    await markUserChatRead(db, input.projectId, email, createdAt, agentHandle);
  }

  return {
    id,
    projectId: input.projectId,
    userEmail: email,
    agentHandle,
    authorType: input.authorType,
    authorName,
    body,
    model,
    turnId,
    createdAt,
  };
};

export const listProjectChatThreads = async (
  db: D1Database,
  projectId: string,
  opts?: {
    onlyUserEmail?: string | null;
    agentHandle?: string | null;
    pendingOnly?: boolean;
    limitUsers?: number;
    messagesPerUser?: number;
  },
): Promise<PendingProjectChatSummary[]> => {
  const limitUsers = Math.max(1, Math.min(30, opts?.limitUsers ?? 12));
  const messagesPerUser = Math.max(1, Math.min(10, opts?.messagesPerUser ?? 4));
  const onlyEmail = opts?.onlyUserEmail
    ? normalizeChatEmail(opts.onlyUserEmail)
    : null;
  const agentHandle = normalizeChatAgentHandle(opts?.agentHandle);

  try {
    let users: Row[];
    try {
      const query = onlyEmail
        ? db
            .prepare(
              `SELECT user_email, COUNT(*) AS message_count, MAX(created_at) AS latest_at
               FROM project_chat_messages
               WHERE project_id = ? AND user_email = ? AND agent_handle = ?
               GROUP BY user_email
               ORDER BY latest_at DESC
               LIMIT ?`,
            )
            .bind(projectId, onlyEmail, agentHandle, limitUsers)
        : db
            .prepare(
              `SELECT user_email, COUNT(*) AS message_count, MAX(created_at) AS latest_at
               FROM project_chat_messages
               WHERE project_id = ? AND agent_handle = ?
               GROUP BY user_email
               ORDER BY latest_at DESC
               LIMIT ?`,
            )
            .bind(projectId, agentHandle, limitUsers);
      const { results } = await query.all();
      users = results as Row[];
    } catch (err) {
      if (!isMissingChatColumnOrTableError(err) || agentHandle !== "claire") {
        throw err;
      }
      const query = onlyEmail
        ? db
            .prepare(
              `SELECT user_email, COUNT(*) AS message_count, MAX(created_at) AS latest_at
               FROM project_chat_messages
               WHERE project_id = ? AND user_email = ?
               GROUP BY user_email
               ORDER BY latest_at DESC
               LIMIT ?`,
            )
            .bind(projectId, onlyEmail, limitUsers)
        : db
            .prepare(
              `SELECT user_email, COUNT(*) AS message_count, MAX(created_at) AS latest_at
               FROM project_chat_messages
               WHERE project_id = ?
               GROUP BY user_email
               ORDER BY latest_at DESC
               LIMIT ?`,
            )
            .bind(projectId, limitUsers);
      const { results } = await query.all();
      users = results as Row[];
    }
    if (users.length === 0) return [];

    const threads = await Promise.all(
      users.map(async (u) => {
        const email = String(u.user_email);
        const recent = await listUserChatMessages(db, projectId, email, {
          limit: messagesPerUser,
          agentHandle,
        });
        const last = recent[recent.length - 1] ?? null;
        const awaitingReply = last?.authorType === "human";
        return {
          userEmail: email,
          agentHandle,
          messageCount: Number(u.message_count ?? recent.length),
          latestMessageAt: Number(u.latest_at ?? last?.createdAt ?? 0),
          awaitingReply,
          recentMessages: recent,
        } satisfies PendingProjectChatSummary;
      }),
    );

    return opts?.pendingOnly
      ? threads.filter((t) => t.awaitingReply)
      : threads;
  } catch {
    return [];
  }
};

export const deleteProjectChatData = async (
  db: D1Database,
  projectId: string,
): Promise<void> => {
  await db
    .prepare("DELETE FROM project_chat_messages WHERE project_id = ?")
    .bind(projectId)
    .run()
    .catch(() => {});
  await db
    .prepare("DELETE FROM project_chat_reads WHERE project_id = ?")
    .bind(projectId)
    .run()
    .catch(() => {});
  await db
    .prepare("DELETE FROM project_chat_agent_reads WHERE project_id = ?")
    .bind(projectId)
    .run()
    .catch(() => {});
};
