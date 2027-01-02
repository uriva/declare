import {
  builtinRegistry,
  builtinUnaryFields,
  interpret,
  parse,
  tokenize,
  type OpEntry,
} from "@uri/safescript";
import type { DecisionProvider } from "@uriv/chaff";
import type {
  AgentWatcher,
  ApiTokenInfo,
  ApiTokenScope,
  AssigneeType,
  ProjectLock,
  ProjectSchedule,
  ProjectStatus,
  ProjectWebhook,
  WakeDeliveryMode,
  WakeEvent,
} from "../../src/types";
import { newId, randomToken, sha256Hex } from "./crypto";
import {
  containsAnyTrackedToken,
  createSecretGuardedRegistry,
  createSecretSentinelBindings,
  scrubUnknownDeep,
  verifySafescriptSecretPolicy,
  verifySafescriptSignatureStatic,
  type VaultSecretInput,
} from "./safescriptVault";
import {
  evaluateWebhookDecision,
  MAX_SAFESCRIPT_DECISION_CALLS_PER_RUN,
  sanitizeDecisionPrompt,
  sanitizeDecisionThreshold,
} from "./webhookDecision";
import { verifyHmacSha256Hex } from "@uriv/vault";
import { createGuardedWidgetFetch, scrubSecretsFromString } from "./widgets";

type Row = Record<string, unknown>;

export const MAX_AGENT_NAME_LENGTH = 80;
export const DEFAULT_LOCK_TTL_SECONDS = 15 * 60;
export const MIN_LOCK_TTL_SECONDS = 30;
export const MAX_LOCK_TTL_SECONDS = 24 * 60 * 60;
export const MIN_SCHEDULE_INTERVAL_MINUTES = 5;
export const MAX_SCHEDULE_INTERVAL_MINUTES = 30 * 24 * 60;

export const sanitizeAgentName = (raw: unknown, fallback = "claire"): string => {
  if (typeof raw !== "string") return fallback;
  const cleaned = raw.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, MAX_AGENT_NAME_LENGTH);
};

export const sanitizeLockScope = (raw: unknown): string => {
  if (typeof raw !== "string") throw new Error("Lock scope is required");
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9:._/-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
  if (!cleaned) throw new Error("Lock scope must contain letters or numbers");
  return cleaned;
};

export const clampLockTtlSeconds = (raw: unknown): number => {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_LOCK_TTL_SECONDS;
  return Math.max(
    MIN_LOCK_TTL_SECONDS,
    Math.min(MAX_LOCK_TTL_SECONDS, Math.round(n)),
  );
};

// --- API Tokens ---

export const sanitizeApiTokenScope = (raw: unknown): ApiTokenScope =>
  String(raw ?? "").trim().toLowerCase() === "human" ? "human" : "agent";

const HUMAN_TOKEN_ALLOWED_PATTERNS: Array<{ method: string; match: RegExp }> = [
  { method: "GET", match: /^\/api\/health$/ },
  { method: "GET", match: /^\/api\/auth\/me$/ },
  { method: "GET", match: /^\/api\/account\/export$/ },
  { method: "GET", match: /^\/api\/tokens$/ },
  { method: "GET", match: /^\/api\/highlights$/ },
  { method: "POST", match: /^\/api\/highlights\/(seen|unseen)$/ },
  { method: "GET", match: /^\/api\/shared-files$/ },
  { method: "POST", match: /^\/api\/shared-files$/ },
  { method: "GET", match: /^\/api\/shared-files\/[^/]+$/ },
  { method: "PATCH", match: /^\/api\/shared-files\/[^/]+$/ },
  { method: "DELETE", match: /^\/api\/shared-files\/[^/]+$/ },
  { method: "POST", match: /^\/api\/shared-files\/[^/]+\/wake$/ },
  { method: "PUT", match: /^\/api\/shared-files\/[^/]+\/projects$/ },
  { method: "POST", match: /^\/api\/shared-files\/[^/]+\/projects\/[^/]+$/ },
  { method: "DELETE", match: /^\/api\/shared-files\/[^/]+\/projects\/[^/]+$/ },
  { method: "GET", match: /^\/api\/projects$/ },
  { method: "GET", match: /^\/api\/projects\/[^/]+$/ },
  { method: "GET", match: /^\/api\/projects\/[^/]+\/(state|doc|chat|highlights|live|media|shared-files|models\/facts)$/ },
  { method: "POST", match: /^\/api\/projects\/[^/]+\/(doc|chat|highlights|media)$/ },
  { method: "POST", match: /^\/api\/projects\/[^/]+\/chat\/read$/ },
  { method: "GET", match: /^\/api\/projects\/[^/]+\/media\/[^/]+$/ },
  { method: "HEAD", match: /^\/api\/projects\/[^/]+\/media\/[^/]+$/ },
  { method: "GET", match: /^\/api\/projects\/[^/]+\/issues\/[^/]+$/ },
  { method: "POST", match: /^\/api\/projects\/[^/]+\/issues$/ },
  { method: "POST", match: /^\/api\/projects\/[^/]+\/issues\/read-all$/ },
  {
    method: "POST",
    match: /^\/api\/projects\/[^/]+\/issues\/[^/]+\/(comments|close|reopen|override|read|unread|acknowledge|snooze|unsnooze)$/,
  },
  { method: "GET", match: /^\/api\/projects\/[^/]+\/members\/agents$/ },
  { method: "POST", match: /^\/api\/projects\/[^/]+\/members\/agents$/ },
  { method: "PATCH", match: /^\/api\/projects\/[^/]+\/members\/agents\/[^/]+$/ },
  { method: "DELETE", match: /^\/api\/projects\/[^/]+\/members\/agents\/[^/]+$/ },
  { method: "DELETE", match: /^\/api\/projects\/[^/]+\/tokens\/[^/]+$/ },
  { method: "POST", match: /^\/api\/projects\/[^/]+\/(wake|claire\/wake)$/ },
  { method: "POST", match: /^\/api\/projects\/[^/]+\/widgets\/run$/ },
  { method: "POST", match: /^\/api\/projects\/[^/]+\/models\/run$/ },
  { method: "POST", match: /^\/api\/projects\/[^/]+\/graphs\/report-error$/ },
];

export const isAllowedForHumanToken = (
  method: string,
  path: string,
): boolean => {
  const m = method.trim().toUpperCase();
  const cleanPath = path.length > 1 ? path.replace(/\/+$/, "") : path;
  return HUMAN_TOKEN_ALLOWED_PATTERNS.some(
    (rule) => rule.method === m && rule.match.test(cleanPath),
  );
};

export const mentionsClaire = (text: string): boolean =>
  /(?:^|[^\w])@claire\b/i.test(text);

export const shouldWakeClaireOnHumanComment = (input: {
  projectStatus: ProjectStatus;
  resultingAssigneeType: AssigneeType;
  body: string;
  wakeClaire?: boolean;
}): boolean => {
  if (input.projectStatus !== "active") return false;
  if (input.wakeClaire === false) return false;
  if (input.resultingAssigneeType === "bot") return true;
  if (input.wakeClaire === true) return true;
  return mentionsClaire(input.body);
};

export const shouldWakeClaireOnHumanIssueOpen = (input: {
  projectStatus: ProjectStatus;
  assigneeType: AssigneeType;
  title: string;
  body: string;
  wakeClaire?: boolean;
}): boolean => {
  if (input.projectStatus !== "active") return false;
  if (input.wakeClaire === false) return false;
  if (input.assigneeType === "bot") return true;
  if (input.wakeClaire === true) return true;
  return mentionsClaire(input.title) || mentionsClaire(input.body);
};

const mapApiToken = (r: Row): ApiTokenInfo => ({
  id: String(r.id),
  userEmail: String(r.user_email),
  projectId: r.project_id ? String(r.project_id) : null,
  agentHandle: r.agent_handle ? String(r.agent_handle) : null,
  name: String(r.name),
  scope: sanitizeApiTokenScope(r.scope),
  tokenPrefix: String(r.token_prefix),
  lastUsedAt: r.last_used_at == null ? null : Number(r.last_used_at),
  createdAt: Number(r.created_at),
  revokedAt: r.revoked_at == null ? null : Number(r.revoked_at),
});

export const createApiToken = async (
  db: D1Database,
  input: {
    userEmail: string;
    projectId?: string | null;
    agentHandle?: string | null;
    name: string;
    scope?: ApiTokenScope;
  },
): Promise<{ token: string; info: ApiTokenInfo }> => {
  const scope = sanitizeApiTokenScope(input.scope);
  const agentHandle =
    typeof input.agentHandle === "string" && input.agentHandle.trim()
      ? input.agentHandle.trim().toLowerCase().slice(0, 32)
      : null;
  if (agentHandle && !input.projectId) {
    throw new Error("Agent-bound tokens must be scoped to a specific projectId");
  }
  const defaultName =
    scope === "human"
      ? "Human API token"
      : agentHandle
        ? `${agentHandle} agent token`
        : "CLI token";
  const cleanName = input.name.trim().slice(0, 80) || defaultName;
  const email = input.userEmail.trim().toLowerCase();
  const id = newId("tok");
  const rawToken = `dcl_${randomToken(24)}`;
  const tokenHash = await sha256Hex(rawToken);
  const tokenPrefix = rawToken.slice(0, 12);
  const now = Date.now();

  if (agentHandle) {
    try {
      await db
        .prepare(
          `INSERT INTO api_tokens
           (id, user_email, project_id, agent_handle, name, scope, token_hash, token_prefix, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          id,
          email,
          input.projectId ?? null,
          agentHandle,
          cleanName,
          scope,
          tokenHash,
          tokenPrefix,
          now,
        )
        .run();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/no such column|has no column named/i.test(msg)) throw err;
      await db
        .prepare(
          `INSERT INTO api_tokens
           (id, user_email, project_id, name, scope, token_hash, token_prefix, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          id,
          email,
          input.projectId ?? null,
          cleanName,
          scope,
          tokenHash,
          tokenPrefix,
          now,
        )
        .run();
    }
  } else {
    await db
      .prepare(
        `INSERT INTO api_tokens
         (id, user_email, project_id, name, scope, token_hash, token_prefix, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        email,
        input.projectId ?? null,
        cleanName,
        scope,
        tokenHash,
        tokenPrefix,
        now,
      )
      .run();
  }

  return {
    token: rawToken,
    info: {
      id,
      userEmail: email,
      projectId: input.projectId ?? null,
      agentHandle,
      name: cleanName,
      scope,
      tokenPrefix,
      lastUsedAt: null,
      createdAt: now,
      revokedAt: null,
    },
  };
};

export const listApiTokens = async (
  db: D1Database,
  userEmail: string,
  projectId?: string | null,
): Promise<ApiTokenInfo[]> => {
  const email = userEmail.trim().toLowerCase();
  const query = projectId
    ? db
        .prepare(
          `SELECT * FROM api_tokens
           WHERE user_email = ? AND (project_id = ? OR project_id IS NULL) AND revoked_at IS NULL
           ORDER BY created_at DESC`,
        )
        .bind(email, projectId)
    : db
        .prepare(
          `SELECT * FROM api_tokens
           WHERE user_email = ? AND revoked_at IS NULL
           ORDER BY created_at DESC`,
        )
        .bind(email);
  const { results } = await query.all();
  return (results as Row[]).map(mapApiToken);
};

export const listProjectAccessTokens = async (
  db: D1Database,
  projectId: string,
  memberEmails: ReadonlyArray<string>,
): Promise<ApiTokenInfo[]> => {
  const cleanEmails = Array.from(
    new Set(memberEmails.map((e) => e.trim().toLowerCase()).filter(Boolean)),
  );
  try {
    const query =
      cleanEmails.length > 0
        ? db
            .prepare(
              `SELECT * FROM api_tokens
               WHERE revoked_at IS NULL
                 AND (
                   project_id = ?
                   OR (project_id IS NULL AND LOWER(user_email) IN (${cleanEmails.map(() => "?").join(", ")}))
                 )
               ORDER BY created_at DESC`,
            )
            .bind(projectId, ...cleanEmails)
        : db
            .prepare(
              `SELECT * FROM api_tokens
               WHERE revoked_at IS NULL AND project_id = ?
               ORDER BY created_at DESC`,
            )
            .bind(projectId);
    const { results } = await query.all();
    return (results as Row[]).map(mapApiToken);
  } catch {
    return [];
  }
};

export const revokeApiToken = async (
  db: D1Database,
  userEmail: string,
  tokenId: string,
): Promise<boolean> => {
  const res = await db
    .prepare(
      `UPDATE api_tokens
       SET revoked_at = ?
       WHERE id = ? AND user_email = ? AND revoked_at IS NULL`,
    )
    .bind(Date.now(), tokenId, userEmail.trim().toLowerCase())
    .run();
  return (res.meta?.changes ?? 0) > 0;
};

export const revokeProjectScopedToken = async (
  db: D1Database,
  projectId: string,
  tokenId: string,
): Promise<boolean> => {
  const res = await db
    .prepare(
      `UPDATE api_tokens
       SET revoked_at = ?
       WHERE id = ? AND project_id = ? AND revoked_at IS NULL`,
    )
    .bind(Date.now(), tokenId, projectId)
    .run();
  return (res.meta?.changes ?? 0) > 0;
};

export const resolveApiToken = async (
  db: D1Database,
  rawToken: string | null | undefined,
): Promise<ApiTokenInfo | null> => {
  const cleaned = (rawToken ?? "").trim();
  if (!cleaned || !cleaned.startsWith("dcl_")) return null;
  const tokenHash = await sha256Hex(cleaned);
  const row = (await db
    .prepare(
      `SELECT * FROM api_tokens
       WHERE token_hash = ? AND revoked_at IS NULL
       LIMIT 1`,
    )
    .bind(tokenHash)
    .first()) as Row | null;
  if (!row) return null;
  const now = Date.now();
  // Best-effort touch last_used_at (avoid throwing on concurrent updates)
  await db
    .prepare("UPDATE api_tokens SET last_used_at = ? WHERE id = ?")
    .bind(now, String(row.id))
    .run()
    .catch(() => {});
  return { ...mapApiToken(row), lastUsedAt: now };
};

// --- Wake Events ---

export const inferDefaultWakeDeliveryMode = (
  kind: string,
  targetAgent?: string | null,
): WakeDeliveryMode => {
  if (targetAgent && targetAgent.trim()) return "direct";
  const k = kind.trim().toLowerCase();
  if (
    k === "doc.created" ||
    k === "doc.updated" ||
    k === "document.updated" ||
    k === "vault.updated" ||
    k.startsWith("shared_file.")
  ) {
    return "broadcast";
  }
  return "claimable";
};

export const sanitizeWakeDeliveryMode = (
  raw: unknown,
  fallback: WakeDeliveryMode = "broadcast",
): WakeDeliveryMode => {
  const s = String(raw ?? "").trim().toLowerCase();
  if (s === "direct" || s === "claimable" || s === "broadcast") return s;
  return fallback;
};

const mapWakeEvent = (r: Row): WakeEvent => {
  const targetAgent = r.target_agent ? String(r.target_agent) : null;
  const kind = String(r.kind);
  const deliveryMode: WakeDeliveryMode = r.delivery_mode
    ? sanitizeWakeDeliveryMode(
        r.delivery_mode,
        inferDefaultWakeDeliveryMode(kind, targetAgent),
      )
    : inferDefaultWakeDeliveryMode(kind, targetAgent);
  return {
    id: Number(r.id),
    projectId: String(r.project_id),
    kind,
    actor: String(r.actor),
    summary: String(r.summary),
    payload: r.payload_json
      ? (JSON.parse(String(r.payload_json)) as Record<string, unknown>)
      : null,
    causeEventId: r.cause_event_id ? String(r.cause_event_id) : null,
    ...(targetAgent ? { targetAgent } : {}),
    deliveryMode,
    createdAt: Number(r.created_at),
  };
};

export const enqueueWakeEvent = async (
  db: D1Database,
  input: {
    projectId: string;
    kind: string;
    actor: string;
    summary: string;
    payload?: Record<string, unknown> | null;
    causeEventId?: string | null;
    targetAgent?: string | null;
    deliveryMode?: WakeDeliveryMode | null;
    now?: number;
  },
): Promise<WakeEvent> => {
  const now = input.now ?? Date.now();
  const payloadJson = input.payload ? JSON.stringify(input.payload) : null;
  const targetAgent =
    typeof input.targetAgent === "string" && input.targetAgent.trim()
      ? input.targetAgent.trim().toLowerCase().slice(0, 40)
      : null;
  const deliveryMode: WakeDeliveryMode = targetAgent
    ? "direct"
    : input.deliveryMode
      ? sanitizeWakeDeliveryMode(
          input.deliveryMode,
          inferDefaultWakeDeliveryMode(input.kind, null),
        )
      : inferDefaultWakeDeliveryMode(input.kind, null);

  let row: Row | null = null;
  try {
    row = (await db
      .prepare(
        `INSERT INTO wake_events
         (project_id, kind, actor, summary, payload_json, cause_event_id, target_agent, delivery_mode, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         RETURNING *`,
      )
      .bind(
        input.projectId,
        input.kind,
        input.actor,
        input.summary.trim().slice(0, 500),
        payloadJson,
        input.causeEventId ?? null,
        targetAgent,
        deliveryMode,
        now,
      )
      .first()) as Row | null;
  } catch {
    if (targetAgent) {
      try {
        row = (await db
          .prepare(
            `INSERT INTO wake_events
             (project_id, kind, actor, summary, payload_json, cause_event_id, target_agent, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             RETURNING *`,
          )
          .bind(
            input.projectId,
            input.kind,
            input.actor,
            input.summary.trim().slice(0, 500),
            payloadJson,
            input.causeEventId ?? null,
            targetAgent,
            now,
          )
          .first()) as Row | null;
      } catch {
        row = (await db
          .prepare(
            `INSERT INTO wake_events
             (project_id, kind, actor, summary, payload_json, cause_event_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             RETURNING *`,
          )
          .bind(
            input.projectId,
            input.kind,
            input.actor,
            input.summary.trim().slice(0, 500),
            payloadJson,
            input.causeEventId ?? null,
            now,
          )
          .first()) as Row | null;
      }
    } else {
      row = (await db
        .prepare(
          `INSERT INTO wake_events
           (project_id, kind, actor, summary, payload_json, cause_event_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           RETURNING *`,
        )
        .bind(
          input.projectId,
          input.kind,
          input.actor,
          input.summary.trim().slice(0, 500),
          payloadJson,
          input.causeEventId ?? null,
          now,
        )
        .first()) as Row | null;
    }
  }
  if (!row) {
    return {
      id: 0,
      projectId: input.projectId,
      kind: input.kind,
      actor: input.actor,
      summary: input.summary.trim().slice(0, 500),
      payload: input.payload ?? null,
      causeEventId: input.causeEventId ?? null,
      ...(targetAgent ? { targetAgent } : {}),
      deliveryMode,
      createdAt: now,
    };
  }
  const mapped = mapWakeEvent(row);
  return { ...mapped, deliveryMode: mapped.deliveryMode ?? deliveryMode };
};

export const listWakeEventsAfter = async (
  db: D1Database,
  projectId: string,
  afterId = 0,
  limit = 50,
): Promise<WakeEvent[]> => {
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  const safeAfter = Math.max(0, Math.floor(afterId));
  const { results } = await db
    .prepare(
      `SELECT * FROM wake_events
       WHERE project_id = ? AND id > ?
       ORDER BY id ASC
       LIMIT ?`,
    )
    .bind(projectId, safeAfter, safeLimit)
    .all();
  return (results as Row[]).map(mapWakeEvent);
};

export const listRecentWakeEvents = async (
  db: D1Database,
  projectId: string,
  limit = 20,
): Promise<WakeEvent[]> => {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const { results } = await db
    .prepare(
      `SELECT * FROM wake_events
       WHERE project_id = ?
       ORDER BY id DESC
       LIMIT ?`,
    )
    .bind(projectId, safeLimit)
    .all();
  return (results as Row[]).map(mapWakeEvent).reverse();
};

export const WAKE_STORM_WINDOW_MS = 10 * 60_000;
export const WAKE_STORM_THRESHOLD = 6;
export const WAKE_STORM_ALERT_COOLDOWN_MS = 30 * 60_000;

export const checkExternalWakeStorm = async (
  db: D1Database,
  input: {
    projectId: string;
    actor: string;
    kind?: string;
    now?: number;
    windowMs?: number;
    threshold?: number;
    alertCooldownMs?: number;
  },
): Promise<{
  throttled: boolean;
  recentCount: number;
  shouldAlert: boolean;
}> => {
  if (input.kind === "agent.control") {
    return { throttled: false, recentCount: 0, shouldAlert: false };
  }
  const now = input.now ?? Date.now();
  const windowMs = input.windowMs ?? WAKE_STORM_WINDOW_MS;
  const threshold = input.threshold ?? WAKE_STORM_THRESHOLD;
  const alertCooldownMs = input.alertCooldownMs ?? WAKE_STORM_ALERT_COOLDOWN_MS;

  const countRow = (await db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM wake_events
       WHERE project_id = ? AND actor = ? AND kind NOT IN ('wake.storm_detected', 'agent.control') AND created_at >= ?`,
    )
    .bind(input.projectId, input.actor, now - windowMs)
    .first()) as { cnt?: number } | null;
  const recentCount = Number(countRow?.cnt ?? 0);
  if (recentCount < threshold) {
    return { throttled: false, recentCount, shouldAlert: false };
  }

  const alertRow = (await db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM wake_events
       WHERE project_id = ? AND actor = ? AND kind = 'wake.storm_detected' AND created_at >= ?`,
    )
    .bind(input.projectId, input.actor, now - alertCooldownMs)
    .first()) as { cnt?: number } | null;
  const alreadyAlerted = Number(alertRow?.cnt ?? 0) > 0;

  return {
    throttled: true,
    recentCount,
    shouldAlert: !alreadyAlerted,
  };
};

export const getLatestWakeEventId = async (
  db: D1Database,
  projectId: string,
): Promise<number> => {
  const row = (await db
    .prepare("SELECT COALESCE(MAX(id), 0) AS max_id FROM wake_events WHERE project_id = ?")
    .bind(projectId)
    .first()) as Row | null;
  return Number(row?.max_id ?? 0);
};

// --- Cooperative TTL Locks ---

const mapLock = (r: Row): ProjectLock => ({
  projectId: String(r.project_id),
  scope: String(r.scope),
  owner: String(r.owner),
  note: r.note ? String(r.note) : null,
  acquiredAt: Number(r.acquired_at),
  updatedAt: Number(r.updated_at),
  expiresAt: Number(r.expires_at),
});

export const listActiveProjectLocks = async (
  db: D1Database,
  projectId: string,
  now = Date.now(),
): Promise<ProjectLock[]> => {
  const { results } = await db
    .prepare(
      `SELECT * FROM project_locks
       WHERE project_id = ? AND expires_at > ?
       ORDER BY scope ASC`,
    )
    .bind(projectId, now)
    .all();
  return (results as Row[]).map(mapLock);
};

export const listActiveProjectLocksByProjectIds = async (
  db: D1Database,
  projectIds: string[],
  now = Date.now(),
): Promise<Map<string, ProjectLock[]>> => {
  const result = new Map<string, ProjectLock[]>();
  if (projectIds.length === 0) return result;
  const uniqueIds = Array.from(new Set(projectIds));
  const placeholders = uniqueIds.map(() => "?").join(", ");
  try {
    const { results } = await db
      .prepare(
        `SELECT * FROM project_locks
         WHERE project_id IN (${placeholders}) AND expires_at > ?
         ORDER BY scope ASC`,
      )
      .bind(...uniqueIds, now)
      .all();
    for (const row of (results ?? []) as Row[]) {
      const lock = mapLock(row);
      const list = result.get(lock.projectId) ?? [];
      list.push(lock);
      result.set(lock.projectId, list);
    }
  } catch {
    // Gracefully handle pre-migration DBs/mocks without project_locks
  }
  return result;
};

export const acquireProjectLock = async (
  db: D1Database,
  input: {
    projectId: string;
    scope: string;
    owner: string;
    note?: string | null;
    ttlSeconds?: number;
    force?: boolean;
    now?: number;
  },
): Promise<{ acquired: boolean; lock: ProjectLock; heldBy?: ProjectLock }> => {
  const scope = sanitizeLockScope(input.scope);
  const owner = sanitizeAgentName(input.owner, "Agent");
  const note =
    typeof input.note === "string" && input.note.trim()
      ? input.note.trim().slice(0, 240)
      : null;
  const ttlSeconds = clampLockTtlSeconds(input.ttlSeconds);
  const now = input.now ?? Date.now();
  const expiresAt = now + ttlSeconds * 1000;
  const forceFlag = input.force ? 1 : 0;

  // Atomic SQLite CAS upsert: acquires iff no row exists, existing lease expired,
  // caller already owns it, or force=true.
  const casRow = (await db
    .prepare(
      `INSERT INTO project_locks
       (project_id, scope, owner, note, acquired_at, updated_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(project_id, scope) DO UPDATE SET
         owner = excluded.owner,
         note = COALESCE(excluded.note, project_locks.note),
         acquired_at = CASE
           WHEN project_locks.expires_at > ? AND project_locks.owner = excluded.owner
             THEN project_locks.acquired_at
           ELSE excluded.acquired_at
         END,
         updated_at = excluded.updated_at,
         expires_at = excluded.expires_at
       WHERE project_locks.expires_at <= ?
          OR project_locks.owner = excluded.owner
          OR ? = 1
       RETURNING *`,
    )
    .bind(
      input.projectId,
      scope,
      owner,
      note,
      now,
      now,
      expiresAt,
      now,
      now,
      forceFlag,
    )
    .first()) as Row | null;

  if (casRow) {
    return {
      acquired: true,
      lock: mapLock(casRow),
    };
  }

  const existingRow = (await db
    .prepare(
      "SELECT * FROM project_locks WHERE project_id = ? AND scope = ? LIMIT 1",
    )
    .bind(input.projectId, scope)
    .first()) as Row | null;

  if (existingRow) {
    const existing = mapLock(existingRow);
    return {
      acquired: false,
      lock: existing,
      heldBy: existing,
    };
  }

  return {
    acquired: true,
    lock: {
      projectId: input.projectId,
      scope,
      owner,
      note,
      acquiredAt: now,
      updatedAt: now,
      expiresAt,
    },
  };
};

export const renewProjectLock = async (
  db: D1Database,
  input: {
    projectId: string;
    scope: string;
    owner: string;
    note?: string | null;
    ttlSeconds?: number;
    now?: number;
  },
): Promise<{ renewed: boolean; lock: ProjectLock | null }> => {
  const scope = sanitizeLockScope(input.scope);
  const owner = sanitizeAgentName(input.owner, "Agent");
  const now = input.now ?? Date.now();
  const ttlSeconds = clampLockTtlSeconds(input.ttlSeconds);
  const expiresAt = now + ttlSeconds * 1000;

  const existingRow = (await db
    .prepare(
      "SELECT * FROM project_locks WHERE project_id = ? AND scope = ? LIMIT 1",
    )
    .bind(input.projectId, scope)
    .first()) as Row | null;
  if (!existingRow) return { renewed: false, lock: null };

  const existing = mapLock(existingRow);
  if (existing.owner !== owner || existing.expiresAt <= now) {
    return { renewed: false, lock: existing.expiresAt > now ? existing : null };
  }

  const nextNote =
    input.note !== undefined
      ? typeof input.note === "string" && input.note.trim()
        ? input.note.trim().slice(0, 240)
        : null
      : existing.note;

  await db
    .prepare(
      `UPDATE project_locks
       SET note = ?, updated_at = ?, expires_at = ?
       WHERE project_id = ? AND scope = ? AND owner = ?`,
    )
    .bind(nextNote, now, expiresAt, input.projectId, scope, owner)
    .run();

  return {
    renewed: true,
    lock: {
      ...existing,
      note: nextNote,
      updatedAt: now,
      expiresAt,
    },
  };
};

export const releaseProjectLock = async (
  db: D1Database,
  input: {
    projectId: string;
    scope: string;
    owner?: string | null;
    force?: boolean;
    now?: number;
  },
): Promise<{ released: boolean; heldBy?: ProjectLock }> => {
  const scope = sanitizeLockScope(input.scope);
  const existingRow = (await db
    .prepare(
      "SELECT * FROM project_locks WHERE project_id = ? AND scope = ? LIMIT 1",
    )
    .bind(input.projectId, scope)
    .first()) as Row | null;
  if (!existingRow) return { released: false };

  const existing = mapLock(existingRow);
  const owner = input.owner ? sanitizeAgentName(input.owner) : null;
  const now = input.now ?? Date.now();
  if (
    !input.force &&
    owner &&
    existing.owner !== owner &&
    existing.expiresAt > now
  ) {
    return { released: false, heldBy: existing };
  }

  await db
    .prepare("DELETE FROM project_locks WHERE project_id = ? AND scope = ?")
    .bind(input.projectId, scope)
    .run();
  return { released: true };
};

// --- Hosted Webhooks (with Vault + Safescript filtering + chaff decision models) ---

const WEBHOOK_SAFESCRIPT_UNARY_FIELDS: ReadonlyMap<string, string> = new Map([
  ...builtinUnaryFields.entries(),
  ["decisionModel", "question"],
  ["decision", "question"],
]);

const makeDecisionOpEntry = (
  run: (params: unknown) => Promise<boolean>,
): OpEntry => ({
  staticFields: new Set<string>(),
  unaryField: "question",
  create: () =>
    ({
      _tag: "dag-op",
      name: "decisionModel",
      manifest: {
        memoryBytes: 4096,
        runtimeMs: 2000,
        diskBytes: 0,
        hosts: new Set<string>(),
        tags: new Set(["network"]),
        emits: new Set<string>(),
      },
      run,
    }) as unknown as ReturnType<OpEntry["create"]>,
});

const WEBHOOK_STATIC_DECISION_ENTRY = makeDecisionOpEntry(async () => false);

const WEBHOOK_STATIC_REGISTRY: ReadonlyMap<string, OpEntry> = new Map([
  ...builtinRegistry.entries(),
  ["decisionModel", WEBHOOK_STATIC_DECISION_ENTRY],
  ["decision", WEBHOOK_STATIC_DECISION_ENTRY],
]);

const mapWebhook = (r: Row): ProjectWebhook => ({
  id: String(r.id),
  projectId: String(r.project_id),
  name: String(r.name),
  tokenPrefix: String(r.token_prefix),
  filterCode: r.filter_code ? String(r.filter_code) : null,
  decisionPrompt: r.decision_prompt ? String(r.decision_prompt) : null,
  decisionThreshold:
    r.decision_threshold === null || r.decision_threshold === undefined
      ? null
      : Number(r.decision_threshold),
  secretName: r.secret_name ? String(r.secret_name) : null,
  signatureHeader: r.signature_header ? String(r.signature_header) : null,
  createdBy: String(r.created_by),
  lastTriggeredAt: r.last_triggered_at == null ? null : Number(r.last_triggered_at),
  triggerCount: Number(r.trigger_count ?? 0),
  createdAt: Number(r.created_at),
  updatedAt: Number(r.updated_at),
});

const validateWebhookFilterCode = (filterCode: string): void => {
  const tokens = tokenize(filterCode);
  if (tokens.some((t) => t.kind === "import")) {
    throw new Error("Webhook filter scripts cannot use import statements.");
  }
  const program = parse(tokens, WEBHOOK_SAFESCRIPT_UNARY_FIELDS);
  if (!program.functions.some((f) => f.name === "main")) {
    throw new Error('Webhook filter script must define a "main" function.');
  }
  verifySafescriptSignatureStatic({
    program,
    entryName: "main",
    contextLabel: "webhook filter",
    registry: WEBHOOK_STATIC_REGISTRY,
  });
};

export const createProjectWebhook = async (
  db: D1Database,
  input: {
    projectId: string;
    name: string;
    filterCode?: string | null;
    decisionPrompt?: string | null;
    decisionThreshold?: number | null;
    secretName?: string | null;
    signatureHeader?: string | null;
    createdBy: string;
  },
): Promise<{ webhook: ProjectWebhook; token: string }> => {
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new Error("Webhook name is required");

  const filterCode = input.filterCode?.trim() || null;
  if (filterCode) {
    validateWebhookFilterCode(filterCode);
  }
  const decisionPrompt = sanitizeDecisionPrompt(input.decisionPrompt);
  const decisionThreshold = sanitizeDecisionThreshold(input.decisionThreshold);

  const id = newId("whk");
  const rawToken = `whk_${randomToken(24)}`;
  const tokenHash = await sha256Hex(rawToken);
  const tokenPrefix = rawToken.slice(0, 12);
  const now = Date.now();
  const secretName = input.secretName?.trim() || null;
  const signatureHeader = input.signatureHeader?.trim().toLowerCase() || null;
  const createdBy = sanitizeAgentName(input.createdBy, "owner");

  await db
    .prepare(
      `INSERT INTO project_webhooks
       (id, project_id, name, token_hash, token_prefix, filter_code, secret_name, signature_header, created_by, trigger_count, created_at, updated_at, decision_prompt, decision_threshold)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      input.projectId,
      name,
      tokenHash,
      tokenPrefix,
      filterCode,
      secretName,
      signatureHeader,
      createdBy,
      now,
      now,
      decisionPrompt,
      decisionThreshold,
    )
    .run();

  return {
    token: rawToken,
    webhook: {
      id,
      projectId: input.projectId,
      name,
      tokenPrefix,
      filterCode,
      decisionPrompt,
      decisionThreshold,
      secretName,
      signatureHeader,
      createdBy,
      lastTriggeredAt: null,
      triggerCount: 0,
      createdAt: now,
      updatedAt: now,
    },
  };
};

export const listProjectWebhooks = async (
  db: D1Database,
  projectId: string,
): Promise<ProjectWebhook[]> => {
  const { results } = await db
    .prepare(
      `SELECT * FROM project_webhooks
       WHERE project_id = ?
       ORDER BY created_at DESC`,
    )
    .bind(projectId)
    .all();
  return (results as Row[]).map(mapWebhook);
};

export const updateProjectWebhook = async (
  db: D1Database,
  input: {
    projectId: string;
    webhookId: string;
    name?: string;
    filterCode?: string | null;
    decisionPrompt?: string | null;
    decisionThreshold?: number | null;
    secretName?: string | null;
    signatureHeader?: string | null;
  },
): Promise<ProjectWebhook | null> => {
  const existingRow = (await db
    .prepare(
      "SELECT * FROM project_webhooks WHERE id = ? AND project_id = ? LIMIT 1",
    )
    .bind(input.webhookId, input.projectId)
    .first()) as Row | null;
  if (!existingRow) return null;
  const existing = mapWebhook(existingRow);

  const name =
    input.name !== undefined ? input.name.trim().slice(0, 80) : existing.name;
  if (!name) throw new Error("Webhook name is required");

  const filterCode =
    input.filterCode !== undefined
      ? input.filterCode?.trim() || null
      : existing.filterCode;
  if (filterCode) {
    validateWebhookFilterCode(filterCode);
  }

  const decisionPrompt =
    input.decisionPrompt !== undefined
      ? sanitizeDecisionPrompt(input.decisionPrompt)
      : (existing.decisionPrompt ?? null);
  const decisionThreshold =
    input.decisionThreshold !== undefined
      ? sanitizeDecisionThreshold(input.decisionThreshold)
      : (existing.decisionThreshold ?? null);

  const secretName =
    input.secretName !== undefined
      ? input.secretName?.trim() || null
      : existing.secretName;
  const signatureHeader =
    input.signatureHeader !== undefined
      ? input.signatureHeader?.trim().toLowerCase() || null
      : existing.signatureHeader;
  const now = Date.now();

  await db
    .prepare(
      `UPDATE project_webhooks
       SET name = ?, filter_code = ?, secret_name = ?, signature_header = ?, updated_at = ?, decision_prompt = ?, decision_threshold = ?
       WHERE id = ? AND project_id = ?`,
    )
    .bind(
      name,
      filterCode,
      secretName,
      signatureHeader,
      now,
      decisionPrompt,
      decisionThreshold,
      input.webhookId,
      input.projectId,
    )
    .run();

  return {
    ...existing,
    name,
    filterCode,
    decisionPrompt,
    decisionThreshold,
    secretName,
    signatureHeader,
    updatedAt: now,
  };
};

export const deleteProjectWebhook = async (
  db: D1Database,
  projectId: string,
  webhookId: string,
): Promise<boolean> => {
  const res = await db
    .prepare("DELETE FROM project_webhooks WHERE id = ? AND project_id = ?")
    .bind(webhookId, projectId)
    .run();
  return (res.meta?.changes ?? 0) > 0;
};

export const findProjectWebhookByToken = async (
  db: D1Database,
  rawToken: string,
): Promise<ProjectWebhook | null> => {
  const cleaned = rawToken.trim();
  if (!cleaned) return null;
  const tokenHash = await sha256Hex(cleaned);
  const row = (await db
    .prepare("SELECT * FROM project_webhooks WHERE token_hash = ? LIMIT 1")
    .bind(tokenHash)
    .first()) as Row | null;
  return row ? mapWebhook(row) : null;
};

export const recordWebhookTrigger = async (
  db: D1Database,
  webhookId: string,
  now = Date.now(),
): Promise<void> => {
  await db
    .prepare(
      `UPDATE project_webhooks
       SET last_triggered_at = ?, trigger_count = trigger_count + 1, updated_at = ?
       WHERE id = ?`,
    )
    .bind(now, now, webhookId)
    .run();
};

export const verifyWebhookHmacSha256 = async (input: {
  secret: string;
  rawBody: string;
  signatureHeaderValue: string | null;
}): Promise<boolean> => {
  const rawSig = (input.signatureHeaderValue ?? "").trim();
  if (!rawSig || !input.secret) return false;
  return verifyHmacSha256Hex(input.secret, input.rawBody, rawSig);
};

export const executeWebhookSafescriptFilter = async (input: {
  code: string;
  request: {
    method: string;
    headers: Record<string, string>;
    body: unknown;
    rawBody: string;
  };
  vaultSecrets: VaultSecretInput[];
  baseFetch?: typeof fetch;
  decisionConfig?: {
    apiKey?: string | null;
    provider?: DecisionProvider | null;
  };
}): Promise<{
  notify: boolean;
  log: boolean;
  summary: string | null;
  payload: Record<string, unknown> | null;
}> => {
  const tokens = tokenize(input.code);
  if (tokens.some((t) => t.kind === "import")) {
    throw new Error("Webhook filter scripts cannot use import statements.");
  }
  const program = parse(tokens, WEBHOOK_SAFESCRIPT_UNARY_FIELDS);
  const entry = program.functions.find((f) => f.name === "main");
  if (!entry) {
    throw new Error('Webhook filter script must define a "main" function.');
  }

  const secretByLower = new Map(
    input.vaultSecrets.map((s) => [s.name.toLowerCase(), s]),
  );
  const args: Record<string, unknown> = {};
  const boundSecretParams: Array<{ paramName: string; secret: VaultSecretInput }> = [];

  for (const param of entry.params) {
    const key = param.name.toLowerCase();
    if (key === "body" || key === "payload" || key === "event") {
      args[param.name] = input.request.body;
    } else if (key === "rawbody" || key === "raw_body") {
      args[param.name] = input.request.rawBody;
    } else if (key === "headers") {
      args[param.name] = input.request.headers;
    } else if (key === "method") {
      args[param.name] = input.request.method;
    } else if (key === "request" || key === "req") {
      args[param.name] = input.request;
    } else {
      const secret = secretByLower.get(key);
      if (secret) {
        boundSecretParams.push({ paramName: param.name, secret });
      } else {
        args[param.name] = null;
      }
    }
  }

  // Bind opaque per-execution sentinels instead of plaintext secrets so raw
  // secret values never enter the Safescript interpreter.
  const bindings = createSecretSentinelBindings(boundSecretParams);
  for (const [paramName, placeholder] of bindings.placeholderByParam) {
    args[paramName] = placeholder;
  }

  // Run Safescript static signature + per-secret host policy check before execution.
  const { secretsFlowingToHost } = verifySafescriptSecretPolicy({
    program,
    entryName: "main",
    secretByParam: bindings.secretByParam,
    contextLabel: "webhook filter",
    registry: WEBHOOK_STATIC_REGISTRY,
  });

  let decisionCallsUsed = 0;
  const runSafescriptDecisionModel = async (
    rawParams: unknown,
  ): Promise<boolean> => {
    if (decisionCallsUsed >= MAX_SAFESCRIPT_DECISION_CALLS_PER_RUN) {
      throw new Error(
        `Decision model call limit (${MAX_SAFESCRIPT_DECISION_CALLS_PER_RUN}) exceeded for this webhook run.`,
      );
    }
    if (containsAnyTrackedToken(rawParams, bindings.trackedSentinels)) {
      throw new Error(
        "Vault secrets are opaque handles and cannot be sent to 'decisionModel'.",
      );
    }
    decisionCallsUsed += 1;

    const normalized =
      typeof rawParams === "string"
        ? { question: rawParams }
        : rawParams && typeof rawParams === "object" && !Array.isArray(rawParams)
          ? (rawParams as {
              question?: unknown;
              context?: unknown;
              data?: unknown;
              instructions?: unknown;
              threshold?: unknown;
            })
          : {};

    const patterns = bindings.getAllRedactionPatterns();
    const rawQuestion =
      typeof normalized.question === "string"
        ? normalized.question
        : normalized.question != null
          ? JSON.stringify(normalized.question)
          : "Should this webhook event trigger the agent?";
    const question = scrubSecretsFromString(rawQuestion, patterns);
    const instructions =
      typeof normalized.instructions === "string"
        ? scrubSecretsFromString(normalized.instructions, patterns)
        : undefined;
    const rawContext =
      normalized.context !== undefined && normalized.data !== undefined
        ? { context: normalized.context, data: normalized.data }
        : normalized.context !== undefined
          ? normalized.context
          : normalized.data !== undefined
            ? normalized.data
            : input.request.body;
    const context = scrubUnknownDeep(rawContext, patterns);
    const threshold = sanitizeDecisionThreshold(normalized.threshold);

    const res = await evaluateWebhookDecision({
      question,
      instructions,
      context,
      threshold,
      apiKey: input.decisionConfig?.apiKey ?? null,
      provider: input.decisionConfig?.provider ?? null,
    });
    return res.trigger;
  };

  const decisionEntry = makeDecisionOpEntry(runSafescriptDecisionModel);
  const extraOps = new Map<string, OpEntry>([
    ["decisionModel", decisionEntry],
    ["decision", decisionEntry],
  ]);

  const guardedRegistry = createSecretGuardedRegistry({
    trackedSentinels: bindings.trackedSentinels,
    extraSentinelRedactions: bindings.extraSentinelRedactions,
    secretsFlowingToHost,
    extraOps,
  });

  const guardedFetch = createGuardedWidgetFetch({
    secretsByPlaceholder: bindings.secretsByPlaceholder,
    getRedactionPatterns: bindings.getAllRedactionPatterns,
    baseFetch: input.baseFetch,
  });

  let rawResult: unknown;
  try {
    rawResult = await interpret(
      program,
      "main",
      args,
      { fetch: guardedFetch },
      guardedRegistry,
    );
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    throw new Error(
      scrubSecretsFromString(rawMsg, bindings.getAllRedactionPatterns()),
    );
  }

  const allPatterns = bindings.getAllRedactionPatterns();

  if (rawResult === null || rawResult === undefined || rawResult === false) {
    return { notify: false, log: false, summary: null, payload: null };
  }
  if (typeof rawResult === "string") {
    const summary = scrubSecretsFromString(rawResult.trim(), allPatterns);
    const hasText = summary.length > 0;
    return {
      notify: hasText,
      log: hasText,
      summary: summary || null,
      payload: null,
    };
  }
  if (typeof rawResult === "object") {
    const rec = rawResult as Record<string, unknown>;
    const rawSummary =
      typeof rec.summary === "string"
        ? rec.summary.trim()
        : typeof rec.message === "string"
          ? rec.message.trim()
          : null;
    const summary = rawSummary
      ? scrubSecretsFromString(rawSummary, allPatterns)
      : null;
    const suppressed =
      rec.notify === false || rec.ignore === true || rec.skip === true;
    if (suppressed) {
      if (rec.log === true) {
        const scrubbedPayload = scrubUnknownDeep(
          rec,
          allPatterns,
        ) as Record<string, unknown>;
        return { notify: false, log: true, summary, payload: scrubbedPayload };
      }
      return { notify: false, log: false, summary: null, payload: null };
    }
    const scrubbedPayload = scrubUnknownDeep(
      rec,
      allPatterns,
    ) as Record<string, unknown>;
    return {
      notify: true,
      log: rec.log !== false,
      summary,
      payload: scrubbedPayload,
    };
  }
  const truthy = Boolean(rawResult);
  return { notify: truthy, log: truthy, summary: null, payload: null };
};

const INJECTED_EVENT_ACTION_RE = /[^a-z0-9._-]+/g;
const INJECTED_EVENT_ACTOR_RE = /[^a-zA-Z0-9._@:+-]+/g;
const MAX_INJECTED_METADATA_BYTES = 8_192;

export interface SanitizedInjectedEvent {
  summary: string;
  action: string;
  actor: string;
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown> | null;
  wake: boolean;
}

export const sanitizeInjectedEventInput = (
  body: Record<string, unknown>,
  defaultActor: string,
): { ok: true; value: SanitizedInjectedEvent } | { ok: false; error: string } => {
  const rawSummary = typeof body.summary === "string" ? body.summary.trim() : "";
  if (!rawSummary) {
    return { ok: false, error: "summary is required" };
  }
  const summary = rawSummary.slice(0, 1000);

  const rawAction =
    typeof body.action === "string" && body.action.trim()
      ? body.action.trim().toLowerCase()
      : "external.event";
  const action =
    rawAction.replace(INJECTED_EVENT_ACTION_RE, "_").replace(/^_+|_+$/g, "").slice(0, 64) ||
    "external.event";

  const rawActor =
    typeof body.actor === "string" && body.actor.trim()
      ? body.actor.trim()
      : defaultActor.trim() || "external";
  const actor =
    rawActor.replace(INJECTED_EVENT_ACTOR_RE, "-").replace(/^-+|-+$/g, "").slice(0, 80) ||
    "external";

  const targetType =
    typeof body.targetType === "string" && body.targetType.trim()
      ? body.targetType.trim().slice(0, 40)
      : null;
  const targetId =
    typeof body.targetId === "string" && body.targetId.trim()
      ? body.targetId.trim().slice(0, 120)
      : null;

  let metadata: Record<string, unknown> | null = null;
  if (body.metadata !== undefined && body.metadata !== null) {
    if (typeof body.metadata !== "object" || Array.isArray(body.metadata)) {
      return { ok: false, error: "metadata must be a JSON object" };
    }
    const serialized = JSON.stringify(body.metadata);
    if (serialized.length > MAX_INJECTED_METADATA_BYTES) {
      return {
        ok: false,
        error: `metadata exceeds maximum size of ${MAX_INJECTED_METADATA_BYTES} bytes`,
      };
    }
    metadata = body.metadata as Record<string, unknown>;
  }

  const wake = body.wake === true;
  return {
    ok: true,
    value: {
      summary,
      action,
      actor,
      targetType,
      targetId,
      metadata,
      wake,
    },
  };
};

// --- Recurring Schedules (D1 + Worker Cron) ---

const mapSchedule = (r: Row): ProjectSchedule => {
  const intervalMinutes = Number(r.interval_minutes);
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    name: String(r.name),
    prompt: String(r.prompt),
    intervalMinutes,
    ...(intervalMinutes <= 0 ? { oneShot: true } : {}),
    nextRunAt: Number(r.next_run_at),
    lastRunAt: r.last_run_at == null ? null : Number(r.last_run_at),
    enabled: Number(r.enabled) !== 0,
    createdBy: String(r.created_by),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
};

export const createProjectSchedule = async (
  db: D1Database,
  input: {
    projectId: string;
    name: string;
    prompt: string;
    intervalMinutes?: number | null;
    oneShot?: boolean;
    delayMinutes?: number | null;
    firstRunAt?: number | null;
    createdBy: string;
    now?: number;
  },
): Promise<ProjectSchedule> => {
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new Error("Schedule name is required");
  const prompt = input.prompt.trim().slice(0, 1000);
  if (!prompt) throw new Error("Schedule prompt is required");

  const now = input.now ?? Date.now();
  const isOneShot = input.oneShot === true || input.intervalMinutes === 0;
  let intervalMinutes: number;
  let nextRunAt: number;

  if (isOneShot) {
    intervalMinutes = 0;
    const minAt = now + MIN_SCHEDULE_INTERVAL_MINUTES * 60_000;
    const maxAt = now + MAX_SCHEDULE_INTERVAL_MINUTES * 60_000;
    let rawTarget: number | null = null;
    if (typeof input.firstRunAt === "number" && Number.isFinite(input.firstRunAt)) {
      rawTarget = Math.round(input.firstRunAt);
    } else if (
      typeof input.delayMinutes === "number" &&
      Number.isFinite(input.delayMinutes) &&
      input.delayMinutes > 0
    ) {
      rawTarget = now + Math.round(input.delayMinutes * 60_000);
    } else {
      throw new Error("One-shot schedule requires firstRunAt or positive delayMinutes");
    }
    nextRunAt = Math.max(minAt, Math.min(maxAt, rawTarget));
  } else {
    const rawInterval = Math.round(Number(input.intervalMinutes));
    if (!Number.isFinite(rawInterval)) {
      throw new Error("intervalMinutes must be a number");
    }
    intervalMinutes = Math.max(
      MIN_SCHEDULE_INTERVAL_MINUTES,
      Math.min(MAX_SCHEDULE_INTERVAL_MINUTES, rawInterval),
    );
    nextRunAt =
      typeof input.firstRunAt === "number" &&
      Number.isFinite(input.firstRunAt) &&
      input.firstRunAt > now
        ? Math.round(input.firstRunAt)
        : now + intervalMinutes * 60_000;
  }

  const id = newId("sch");
  const createdBy = sanitizeAgentName(input.createdBy, "Agent");

  await db
    .prepare(
      `INSERT INTO project_schedules
       (id, project_id, name, prompt, interval_minutes, next_run_at, enabled, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    )
    .bind(
      id,
      input.projectId,
      name,
      prompt,
      intervalMinutes,
      nextRunAt,
      createdBy,
      now,
      now,
    )
    .run();

  return {
    id,
    projectId: input.projectId,
    name,
    prompt,
    intervalMinutes,
    ...(isOneShot ? { oneShot: true } : {}),
    nextRunAt,
    lastRunAt: null,
    enabled: true,
    createdBy,
    createdAt: now,
    updatedAt: now,
  };
};

export const listProjectSchedules = async (
  db: D1Database,
  projectId: string,
): Promise<ProjectSchedule[]> => {
  const { results } = await db
    .prepare(
      `SELECT * FROM project_schedules
       WHERE project_id = ?
       ORDER BY next_run_at ASC`,
    )
    .bind(projectId)
    .all();
  return (results as Row[]).map(mapSchedule);
};

export const deleteProjectSchedule = async (
  db: D1Database,
  projectId: string,
  scheduleId: string,
): Promise<boolean> => {
  const res = await db
    .prepare("DELETE FROM project_schedules WHERE id = ? AND project_id = ?")
    .bind(scheduleId, projectId)
    .run();
  return (res.meta?.changes ?? 0) > 0;
};

export const listDueProjectSchedules = async (
  db: D1Database,
  projectId: string,
  now = Date.now(),
): Promise<ProjectSchedule[]> => {
  const { results } = await db
    .prepare(
      `SELECT * FROM project_schedules
       WHERE project_id = ? AND enabled = 1 AND next_run_at <= ?
       ORDER BY next_run_at ASC`,
    )
    .bind(projectId, now)
    .all();
  return (results as Row[]).map(mapSchedule);
};

export const advanceProjectSchedule = async (
  db: D1Database,
  schedule: ProjectSchedule,
  now = Date.now(),
): Promise<number | null> => {
  if (schedule.intervalMinutes <= 0) {
    await db
      .prepare("DELETE FROM project_schedules WHERE id = ?")
      .bind(schedule.id)
      .run();
    return null;
  }
  const intervalMs = Math.max(MIN_SCHEDULE_INTERVAL_MINUTES, schedule.intervalMinutes) * 60_000;
  let nextRunAt = schedule.nextRunAt + intervalMs;
  if (nextRunAt <= now) {
    nextRunAt = now + intervalMs;
  }
  await db
    .prepare(
      `UPDATE project_schedules
       SET last_run_at = ?, next_run_at = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(now, nextRunAt, now, schedule.id)
    .run();
  return nextRunAt;
};

// --- Single Active Agent Watcher & Server-Side Event Cursor ---

export const WATCHER_ONLINE_TTL_MS = 60_000;
export const WATCHER_RECONNECT_COOLDOWN_MS = 30 * 60_000;

export interface ProjectAgentState {
  projectId: string;
  activeWatcherId: string | null;
  activeWatcherLabel: string | null;
  connectedAt: number | null;
  lastSeenAt: number | null;
  ackedEventId: number;
}

const mapAgentState = (r: Row): ProjectAgentState => ({
  projectId: String(r.project_id),
  activeWatcherId: r.active_watcher_id ? String(r.active_watcher_id) : null,
  activeWatcherLabel: r.active_watcher_label ? String(r.active_watcher_label) : null,
  connectedAt: r.connected_at == null ? null : Number(r.connected_at),
  lastSeenAt: r.last_seen_at == null ? null : Number(r.last_seen_at),
  ackedEventId: Number(r.acked_event_id ?? 0),
});

export const getProjectAgentState = async (
  db: D1Database,
  projectId: string,
): Promise<ProjectAgentState> => {
  const row = (await db
    .prepare("SELECT * FROM project_agent_state WHERE project_id = ? LIMIT 1")
    .bind(projectId)
    .first()) as Row | null;
  if (!row) {
    return {
      projectId,
      activeWatcherId: null,
      activeWatcherLabel: null,
      connectedAt: null,
      lastSeenAt: null,
      ackedEventId: 0,
    };
  }
  return mapAgentState(row);
};

export const claimProjectWatcher = async (
  db: D1Database,
  input: {
    projectId: string;
    watcherId: string;
    label?: string | null;
    takeover?: boolean;
    now?: number;
    ttlMs?: number;
    reconnectCooldownMs?: number;
  },
): Promise<{
  claimed: boolean;
  isNewConnection: boolean;
  state: ProjectAgentState;
  activeWatcher?: AgentWatcher;
}> => {
  const watcherId = input.watcherId.trim().slice(0, 120);
  if (!watcherId) throw new Error("watcherId is required");
  const label = sanitizeAgentName(input.label, "claire");
  const now = input.now ?? Date.now();
  const ttlMs = input.ttlMs ?? WATCHER_ONLINE_TTL_MS;
  const reconnectCooldownMs = Math.max(
    ttlMs,
    input.reconnectCooldownMs ?? WATCHER_RECONNECT_COOLDOWN_MS,
  );
  const staleCutoff = now - ttlMs;
  const sameWatcherCutoff = now - reconnectCooldownMs;
  const takeoverFlag = input.takeover ? 1 : 0;

  const prev = await getProjectAgentState(db, input.projectId);
  const isSameWatcherWithinCooldown =
    prev.activeWatcherId === watcherId &&
    prev.connectedAt != null &&
    prev.lastSeenAt != null &&
    prev.lastSeenAt >= sameWatcherCutoff;

  // Atomic SQLite CAS upsert: claims iff no active watcher, same watcher,
  // previous watcher expired (last_seen_at < staleCutoff), or takeover=true.
  const casRow = (await db
    .prepare(
      `INSERT INTO project_agent_state
       (project_id, active_watcher_id, active_watcher_label, connected_at, last_seen_at, acked_event_id)
       VALUES (?, ?, ?, ?, ?, 0)
       ON CONFLICT(project_id) DO UPDATE SET
         active_watcher_id = excluded.active_watcher_id,
         active_watcher_label = excluded.active_watcher_label,
         connected_at = CASE
           WHEN project_agent_state.active_watcher_id = excluded.active_watcher_id
            AND project_agent_state.connected_at IS NOT NULL
            AND project_agent_state.last_seen_at IS NOT NULL
            AND project_agent_state.last_seen_at >= ?
             THEN project_agent_state.connected_at
           ELSE excluded.connected_at
         END,
         last_seen_at = excluded.last_seen_at
       WHERE project_agent_state.active_watcher_id IS NULL
          OR project_agent_state.active_watcher_id = excluded.active_watcher_id
          OR project_agent_state.last_seen_at IS NULL
          OR project_agent_state.last_seen_at < ?
          OR ? = 1
       RETURNING *`,
    )
    .bind(
      input.projectId,
      watcherId,
      label,
      now,
      now,
      sameWatcherCutoff,
      staleCutoff,
      takeoverFlag,
    )
    .first()) as Row | null;

  if (!casRow) {
    const current = await getProjectAgentState(db, input.projectId);
    return {
      claimed: false,
      isNewConnection: false,
      state: current,
      activeWatcher: {
        projectId: input.projectId,
        watcherId: current.activeWatcherId ?? "unknown",
        label: current.activeWatcherLabel || "claire",
        connectedAt: current.connectedAt ?? now,
        lastSeenAt: current.lastSeenAt ?? now,
      },
    };
  }

  const nextState = mapAgentState(casRow);
  return {
    claimed: true,
    isNewConnection:
      !isSameWatcherWithinCooldown && nextState.connectedAt === now,
    state: nextState,
  };
};

export const heartbeatProjectWatcher = async (
  db: D1Database,
  input: {
    projectId: string;
    watcherId: string;
    label?: string | null;
    now?: number;
  },
): Promise<boolean> => {
  const watcherId = input.watcherId.trim().slice(0, 120);
  if (!watcherId) return false;
  const label = sanitizeAgentName(input.label, "claire");
  const now = input.now ?? Date.now();
  const res = await db
    .prepare(
      `UPDATE project_agent_state
       SET active_watcher_label = ?, last_seen_at = ?
       WHERE project_id = ? AND active_watcher_id = ?`,
    )
    .bind(label, now, input.projectId, watcherId)
    .run();
  return (res.meta?.changes ?? 0) > 0;
};

export const releaseProjectWatcher = async (
  db: D1Database,
  projectId: string,
  watcherId: string,
): Promise<boolean> => {
  const cleanId = watcherId.trim().slice(0, 120);
  if (!cleanId) return false;
  const res = await db
    .prepare(
      `UPDATE project_agent_state
       SET active_watcher_id = NULL, active_watcher_label = NULL, connected_at = NULL, last_seen_at = NULL
       WHERE project_id = ? AND active_watcher_id = ?`,
    )
    .bind(projectId, cleanId)
    .run();
  return (res.meta?.changes ?? 0) > 0;
};

export const clearProjectWatcher = async (
  db: D1Database,
  projectId: string,
): Promise<void> => {
  await db
    .prepare(
      `UPDATE project_agent_state
       SET active_watcher_id = NULL, active_watcher_label = NULL, connected_at = NULL, last_seen_at = NULL
       WHERE project_id = ?`,
    )
    .bind(projectId)
    .run();
};

export const ackProjectWakeEvents = async (
  db: D1Database,
  projectId: string,
  eventId: number,
): Promise<number> => {
  const safeId = Math.max(0, Math.floor(Number(eventId) || 0));
  const current = await getProjectAgentState(db, projectId);
  const nextAcked = Math.max(current.ackedEventId, safeId);
  await db
    .prepare(
      `INSERT INTO project_agent_state (project_id, acked_event_id)
       VALUES (?, ?)
       ON CONFLICT(project_id) DO UPDATE SET
         acked_event_id = MAX(project_agent_state.acked_event_id, excluded.acked_event_id)`,
    )
    .bind(projectId, nextAcked)
    .run();
  return nextAcked;
};

export const listConnectedAgentWatchers = async (
  db: D1Database,
  projectId: string,
  now = Date.now(),
  ttlMs = WATCHER_ONLINE_TTL_MS,
): Promise<AgentWatcher[]> => {
  const state = await getProjectAgentState(db, projectId);
  if (
    !state.activeWatcherId ||
    state.lastSeenAt == null ||
    state.lastSeenAt < now - ttlMs
  ) {
    return [];
  }
  return [
    {
      projectId,
      watcherId: state.activeWatcherId,
      label: state.activeWatcherLabel || "claire",
      connectedAt: state.connectedAt ?? state.lastSeenAt,
      lastSeenAt: state.lastSeenAt,
    },
  ];
};

export const listConnectedAgentWatchersByProjectIds = async (
  db: D1Database,
  projectIds: string[],
  now = Date.now(),
  ttlMs = WATCHER_ONLINE_TTL_MS,
): Promise<Map<string, AgentWatcher>> => {
  const result = new Map<string, AgentWatcher>();
  if (projectIds.length === 0) return result;
  const uniqueIds = Array.from(new Set(projectIds));
  const cutoff = now - ttlMs;
  const placeholders = uniqueIds.map(() => "?").join(", ");
  const { results } = await db
    .prepare(
      `SELECT project_id, active_watcher_id, active_watcher_label, connected_at, last_seen_at
       FROM project_agent_state
       WHERE project_id IN (${placeholders})
         AND active_watcher_id IS NOT NULL
         AND last_seen_at >= ?`,
    )
    .bind(...uniqueIds, cutoff)
    .all();
  for (const row of results ?? []) {
    const projectId = String(row.project_id ?? "");
    const watcherId = String(row.active_watcher_id ?? "");
    const lastSeenAt = Number(row.last_seen_at ?? 0);
    if (!projectId || !watcherId || !Number.isFinite(lastSeenAt)) continue;
    result.set(projectId, {
      projectId,
      watcherId,
      label: String(row.active_watcher_label || "claire"),
      connectedAt:
        row.connected_at != null ? Number(row.connected_at) : lastSeenAt,
      lastSeenAt,
    });
  }
  return result;
};

const sanitizeInstallerVersion = (version?: string | null): string =>
  (version ?? "").replace(/["`$\\\r\n]+/g, "").trim();

export const buildCliInstallScript = (
  origin: string,
  version?: string | null,
): string => {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const cleanVersion = sanitizeInstallerVersion(version);
  const versionSuffix = cleanVersion ? ` v${cleanVersion}` : "";
  const installedVersionLine = cleanVersion
    ? `echo "  Version: v${cleanVersion}"\n`
    : "";
  return `#!/usr/bin/env sh
set -eu

BASE_URL="\${DECLARE_INSTALL_BASE_URL:-${cleanOrigin}}"
BIN_DIR="\${DECLARE_BIN_DIR:-\$HOME/.local/bin}"
SHARE_DIR="\${DECLARE_SHARE_DIR:-\$HOME/.local/share/declare}"
SKILL_DIR="\${DECLARE_SKILL_DIR:-\$HOME/.agents/skills/declare}"
CLAUDE_SKILL_DIR="\${DECLARE_CLAUDE_SKILL_DIR:-\$HOME/.claude/skills/declare}"
BUN_INSTALL_DIR="\${BUN_INSTALL:-\$HOME/.bun}"

mkdir -p "\$BIN_DIR" "\$SHARE_DIR" "\$SKILL_DIR" "\$CLAUDE_SKILL_DIR"

echo "Installing declare CLI (dcl)${versionSuffix} and skill from \$BASE_URL ..."
curl -fsSL "\$BASE_URL/cli/dcl.ts" -o "\$SHARE_DIR/dcl.ts"
curl -fsSL "\$BASE_URL/cli/SKILL.md" -o "\$SKILL_DIR/SKILL.md"
if [ "\$CLAUDE_SKILL_DIR" != "\$SKILL_DIR" ]; then
  cp "\$SKILL_DIR/SKILL.md" "\$CLAUDE_SKILL_DIR/SKILL.md"
fi

cat > "\$BIN_DIR/dcl" <<'EOF'
#!/usr/bin/env sh
set -eu
BUN_BIN="\${BUN_BIN:-}"
if [ -z "\$BUN_BIN" ]; then
  if command -v bun >/dev/null 2>&1; then
    BUN_BIN="\$(command -v bun)"
  elif [ -x "\${BUN_INSTALL:-\$HOME/.bun}/bin/bun" ]; then
    BUN_BIN="\${BUN_INSTALL:-\$HOME/.bun}/bin/bun"
  elif [ -x "\$HOME/.bun/bin/bun" ]; then
    BUN_BIN="\$HOME/.bun/bin/bun"
  else
    echo "dcl requires bun (https://bun.sh). Install it with:" >&2
    echo "  curl -fsSL https://bun.sh/install | bash" >&2
    exit 1
  fi
fi
exec "\$BUN_BIN" "\${DECLARE_SHARE_DIR:-\$HOME/.local/share/declare}/dcl.ts" "\$@"
EOF

chmod +x "\$BIN_DIR/dcl"

has_bun() {
  if [ -n "\${BUN_BIN:-}" ] && [ -x "\${BUN_BIN:-}" ]; then return 0; fi
  if command -v bun >/dev/null 2>&1; then return 0; fi
  if [ -x "\$BUN_INSTALL_DIR/bin/bun" ]; then return 0; fi
  if [ -x "\$HOME/.bun/bin/bun" ]; then return 0; fi
  return 1
}

if ! has_bun; then
  echo ""
  echo "bun not found — installing bun (https://bun.sh) ..."
  if ! command -v bash >/dev/null 2>&1; then
    echo "Error: bash is required to install bun automatically." >&2
    echo "Install bun manually from https://bun.sh and then run dcl." >&2
    exit 1
  fi
  BUN_INSTALL_SCRIPT="\$SHARE_DIR/.bun-install.\$\$.sh"
  if ! curl -fsSL "\${DECLARE_BUN_INSTALL_URL:-https://bun.sh/install}" -o "\$BUN_INSTALL_SCRIPT" || ! bash "\$BUN_INSTALL_SCRIPT"; then
    rm -f "\$BUN_INSTALL_SCRIPT"
    echo "Error: failed to install bun automatically." >&2
    echo "Install bun manually with: curl -fsSL https://bun.sh/install | bash" >&2
    exit 1
  fi
  rm -f "\$BUN_INSTALL_SCRIPT"
  if ! has_bun; then
    echo "Error: bun installer finished, but bun binary was not found." >&2
    echo "Install bun manually from https://bun.sh and then run dcl." >&2
    exit 1
  fi
fi

find_browse() {
  if [ -x "\$BIN_DIR/browse" ]; then printf '%s' "\$BIN_DIR/browse"; return 0; fi
  if [ -x "\$HOME/.local/bin/browse" ]; then printf '%s' "\$HOME/.local/bin/browse"; return 0; fi
  if [ -n "\${OPENCODE_BROWSER_HOME:-}" ] && [ -x "\$OPENCODE_BROWSER_HOME/bin/browse" ]; then
    printf '%s' "\$OPENCODE_BROWSER_HOME/bin/browse"; return 0
  fi
  if command -v browse >/dev/null 2>&1; then
    FOUND_BROWSE="\$(command -v browse)"
    case "\$FOUND_BROWSE" in
      /usr/bin/browse|/bin/browse) ;;
      *)
        if [ ! -L "\$FOUND_BROWSE" ] || ! readlink "\$FOUND_BROWSE" 2>/dev/null | grep -Eq 'xdg-open|run-mailcap'; then
          printf '%s' "\$FOUND_BROWSE"; return 0
        fi
        ;;
    esac
  fi
  return 1
}

if [ "\${DECLARE_SKIP_BROWSE:-0}" != "1" ] && ! find_browse >/dev/null 2>&1; then
  echo ""
  echo "Installing browse CLI (https://opencode.ai/browse) for browser tasks ..."
  BROWSE_INSTALL_SCRIPT="\$SHARE_DIR/.browse-install.\$\$.sh"
  if curl -fsSL "\${DECLARE_BROWSE_INSTALL_URL:-https://opencode.ai/browse/install}" -o "\$BROWSE_INSTALL_SCRIPT" && XDG_BIN_HOME="\$BIN_DIR" sh "\$BROWSE_INSTALL_SCRIPT" --no-setup; then
    rm -f "\$BROWSE_INSTALL_SCRIPT"
  else
    rm -f "\$BROWSE_INSTALL_SCRIPT"
    echo "Note: could not install browse automatically (optional — Claire can set it up later if needed)." >&2
  fi
fi

echo ""
echo "Installed:"
${installedVersionLine}echo "  CLI:     \$BIN_DIR/dcl"
echo "  Skill:   \$SKILL_DIR/SKILL.md"
if [ "\$CLAUDE_SKILL_DIR" != "\$SKILL_DIR" ]; then
  echo "           \$CLAUDE_SKILL_DIR/SKILL.md"
fi
INSTALLED_BROWSE="\$(find_browse 2>/dev/null || true)"
if [ -n "\$INSTALLED_BROWSE" ]; then
  echo "  Browser: \$INSTALLED_BROWSE"
fi

case ":\${PATH:-}:" in
  *":\$BIN_DIR:"*) ;;
  *)
    PATH_EXPORT="export PATH=\\"\$BIN_DIR:\\\$PATH\\""
    SHELL_RC=""
    if [ "\${DECLARE_NO_MODIFY_PATH:-0}" != "1" ]; then
      case "\${SHELL:-}" in
        */zsh) SHELL_RC="\$HOME/.zshrc" ;;
        */bash)
          if [ -f "\$HOME/.bashrc" ]; then
            SHELL_RC="\$HOME/.bashrc"
          elif [ -f "\$HOME/.bash_profile" ]; then
            SHELL_RC="\$HOME/.bash_profile"
          else
            SHELL_RC="\$HOME/.bashrc"
          fi
          ;;
        *)
          if [ "\$(uname -s 2>/dev/null || true)" = "Darwin" ]; then
            SHELL_RC="\$HOME/.zshrc"
          elif [ -f "\$HOME/.bashrc" ]; then
            SHELL_RC="\$HOME/.bashrc"
          elif [ -f "\$HOME/.profile" ]; then
            SHELL_RC="\$HOME/.profile"
          fi
          ;;
      esac
    fi
    if [ -n "\$SHELL_RC" ] && { [ -w "\$SHELL_RC" ] || { [ ! -e "\$SHELL_RC" ] && [ -w "\$HOME" ]; }; }; then
      ALREADY_IN_RC=0
      if [ -f "\$SHELL_RC" ]; then
        if grep -F "\$BIN_DIR" "\$SHELL_RC" >/dev/null 2>&1; then
          ALREADY_IN_RC=1
        elif [ "\$BIN_DIR" = "\$HOME/.local/bin" ] && grep -F '.local/bin' "\$SHELL_RC" >/dev/null 2>&1; then
          ALREADY_IN_RC=1
        fi
      fi
      if [ "\$ALREADY_IN_RC" = "0" ]; then
        {
          echo ""
          echo "# declare"
          echo "\$PATH_EXPORT"
        } >> "\$SHELL_RC"
        echo ""
        echo "Added \$BIN_DIR to \$SHELL_RC."
      fi
      echo ""
      echo "To use dcl in this terminal now, run (or open a new terminal):"
      echo "  \$PATH_EXPORT"
    else
      echo ""
      echo "Add \$BIN_DIR to your PATH (e.g. in ~/.bashrc or ~/.zshrc):"
      echo "  \$PATH_EXPORT"
    fi
    ;;
esac

echo ""
echo "Next steps:"
echo "  1. Sign in at \$BASE_URL/#sign-in and create an agent token in Members"
echo "  2. dcl login --url \$BASE_URL --token <YOUR_TOKEN>   (or just run: dcl login)"
echo "  3. dcl watch   # interactive menu to choose harness, model, and projects"
`;
};

export const buildCliInstallPowerShellScript = (
  origin: string,
  version?: string | null,
): string => {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const cleanVersion = sanitizeInstallerVersion(version);
  const versionSuffix = cleanVersion ? ` v${cleanVersion}` : "";
  const installedVersionLine = cleanVersion
    ? `Write-Host "  Version: v${cleanVersion}"\n`
    : "";
  return `$ErrorActionPreference = "Stop"

$BaseUrl = if ($env:DECLARE_INSTALL_BASE_URL) { $env:DECLARE_INSTALL_BASE_URL.TrimEnd("/") } else { "${cleanOrigin}" }
$ShareDir = if ($env:DECLARE_SHARE_DIR) { $env:DECLARE_SHARE_DIR } else { Join-Path $env:LOCALAPPDATA "declare" }
$BinDir = if ($env:DECLARE_BIN_DIR) { $env:DECLARE_BIN_DIR } else { Join-Path $ShareDir "bin" }
$SkillDir = if ($env:DECLARE_SKILL_DIR) { $env:DECLARE_SKILL_DIR } else { Join-Path $env:USERPROFILE ".agents\\skills\\declare" }
$ClaudeSkillDir = if ($env:DECLARE_CLAUDE_SKILL_DIR) { $env:DECLARE_CLAUDE_SKILL_DIR } else { Join-Path $env:USERPROFILE ".claude\\skills\\declare" }
$BunInstallDir = if ($env:BUN_INSTALL) { $env:BUN_INSTALL } else { Join-Path $env:USERPROFILE ".bun" }
$BunBinDir = Join-Path $BunInstallDir "bin"
$BunExePath = Join-Path $BunBinDir "bun.exe"

New-Item -ItemType Directory -Force -Path $ShareDir, $BinDir, $SkillDir, $ClaudeSkillDir | Out-Null

Write-Host "Installing declare CLI (dcl)${versionSuffix} and skill from $BaseUrl ..."
Invoke-WebRequest -UseBasicParsing -Uri "$BaseUrl/cli/dcl.ts" -OutFile (Join-Path $ShareDir "dcl.ts")
Invoke-WebRequest -UseBasicParsing -Uri "$BaseUrl/cli/SKILL.md" -OutFile (Join-Path $SkillDir "SKILL.md")
if ($ClaudeSkillDir -ne $SkillDir) {
  Copy-Item -Force -Path (Join-Path $SkillDir "SKILL.md") -Destination (Join-Path $ClaudeSkillDir "SKILL.md")
}

$ShimPath = Join-Path $BinDir "dcl.cmd"
$Shim = @'
@echo off
setlocal
set "DCL_SCRIPT=%DECLARE_SHARE_DIR%\\dcl.ts"
if "%DECLARE_SHARE_DIR%"=="" set "DCL_SCRIPT=%LOCALAPPDATA%\\declare\\dcl.ts"
where bun >nul 2>nul
if %errorlevel%==0 (
  bun "%DCL_SCRIPT%" %*
  exit /b %errorlevel%
)
if not "%BUN_INSTALL%"=="" if exist "%BUN_INSTALL%\\bin\\bun.exe" (
  "%BUN_INSTALL%\\bin\\bun.exe" "%DCL_SCRIPT%" %*
  exit /b %errorlevel%
)
if exist "%USERPROFILE%\\.bun\\bin\\bun.exe" (
  "%USERPROFILE%\\.bun\\bin\\bun.exe" "%DCL_SCRIPT%" %*
  exit /b %errorlevel%
)
echo dcl requires bun (https://bun.sh). Install it in PowerShell with: 1>&2
echo   irm bun.sh/install.ps1 ^| iex 1>&2
exit /b 1
'@
Set-Content -Path $ShimPath -Value $Shim -Encoding Ascii

function Test-HasBun {
  if (Get-Command bun -ErrorAction SilentlyContinue) { return $true }
  if (Test-Path $BunExePath) { return $true }
  if (Test-Path (Join-Path $env:USERPROFILE ".bun\\bin\\bun.exe")) { return $true }
  return $false
}

if (-not (Test-HasBun)) {
  Write-Host ""
  Write-Host "bun not found - installing bun (https://bun.sh) ..."
  $PrevPath = $env:Path
  $BunInstallUrl = if ($env:DECLARE_BUN_INSTALL_URL) { $env:DECLARE_BUN_INSTALL_URL } else { "https://bun.sh/install.ps1" }
  $BunScript = Invoke-RestMethod -UseBasicParsing -Uri $BunInstallUrl
  & ([scriptblock]::Create($BunScript))
  $env:Path = $PrevPath
  if ((Test-Path $BunBinDir) -and (-not (($env:Path -split ";") -contains $BunBinDir))) {
    $env:Path = "$BunBinDir;$env:Path"
  }
  if (-not (Test-HasBun)) {
    throw "Failed to install bun automatically. Install it manually with: irm bun.sh/install.ps1 | iex"
  }
}

$BrowseExePath = Join-Path $BinDir "browse.exe"
function Test-HasBrowse {
  if (Get-Command browse -ErrorAction SilentlyContinue) { return $true }
  if (Test-Path $BrowseExePath) { return $true }
  if (Test-Path (Join-Path $env:USERPROFILE ".local\\bin\\browse.exe")) { return $true }
  return $false
}

if (($env:DECLARE_SKIP_BROWSE -ne "1") -and (-not (Test-HasBrowse))) {
  Write-Host ""
  Write-Host "Installing browse CLI (https://opencode.ai/browse) for browser tasks ..."
  $PrevXdgBinHome = $env:XDG_BIN_HOME
  try {
    $env:XDG_BIN_HOME = $BinDir
    $BrowseInstallUrl = if ($env:DECLARE_BROWSE_INSTALL_URL) { $env:DECLARE_BROWSE_INSTALL_URL } else { "https://opencode.ai/browse/install.ps1" }
    $BrowseScript = Invoke-RestMethod -UseBasicParsing -Uri $BrowseInstallUrl
    & ([scriptblock]::Create($BrowseScript)) --no-setup
  } catch {
    Write-Warning "Could not install browse automatically (optional - Claire can set it up later if needed)."
  } finally {
    $env:XDG_BIN_HOME = $PrevXdgBinHome
  }
}

$UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
$PathEntries = if ($UserPath) { $UserPath.Split(";") | Where-Object { $_ -ne "" } } else { @() }
if (-not ($PathEntries -contains $BinDir)) {
  $NextPath = (($PathEntries + $BinDir) -join ";")
  [Environment]::SetEnvironmentVariable("Path", $NextPath, "User")
  Write-Host "Added $BinDir to your user PATH."
}
if (-not (($env:Path -split ";") -contains $BinDir)) {
  $env:Path = "$BinDir;$env:Path"
}

Write-Host ""
Write-Host "Installed:"
${installedVersionLine}Write-Host "  CLI:     $ShimPath"
Write-Host "  Skill:   $(Join-Path $SkillDir 'SKILL.md')"
if ($ClaudeSkillDir -ne $SkillDir) {
  Write-Host "           $(Join-Path $ClaudeSkillDir 'SKILL.md')"
}
if (Test-Path $BrowseExePath) {
  Write-Host "  Browser: $BrowseExePath"
} elseif (Test-Path (Join-Path $env:USERPROFILE ".local\\bin\\browse.exe")) {
  Write-Host "  Browser: $(Join-Path $env:USERPROFILE '.local\bin\browse.exe')"
} elseif (Get-Command browse -ErrorAction SilentlyContinue) {
  Write-Host "  Browser: $((Get-Command browse).Source)"
}

Write-Host ""
Write-Host "Next steps:"
Write-Host "  1. Sign in at $BaseUrl/#sign-in and create an agent token in Members"
Write-Host "  2. dcl login --url $BaseUrl --token <YOUR_TOKEN>   (or just run: dcl login)"
Write-Host "  3. dcl watch   # interactive menu to choose harness, model, and projects"
`;
};

const stripFrontmatter = (skillMarkdown: string, cleanOrigin: string): string =>
  skillMarkdown
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n*/, "")
    .replace(/https:\/\/your-declare-url/g, cleanOrigin)
    .trim();

export const buildHumanLlmsTxt = (origin: string): string => {
  const cleanOrigin = origin.replace(/\/+$/, "");
  return [
    "# declare — Human Collaborator & Personal Assistant API",
    "",
    `> Participate in a Declare project strictly as yourself using a \`human\`-scoped API token on ${cleanOrigin}.`,
    "",
    "## When to use this guide",
    "- You are a human project owner or collaborator interacting via scripts, curl, or your own personal AI assistant on your behalf.",
    "- Every mutation using a `human`-scoped token is attributed to **your email** (`author: <your-email>`). You cannot call `/agent/*`, manage locks/webhooks/schedules/Vault secrets, or act as Claire.",
    "",
    "## 1. Authentication (`human`-scoped token)",
    "1. Open any project in Declare, click the terminal/API icon, pick **Connect via API as you**, and create a token (`dcl_...`).",
    "2. Pass it as `Authorization: Bearer dcl_...`.",
    "3. Confirm your identity and token scope anytime:",
    "```bash",
    `curl -s -H "Authorization: Bearer dcl_..." ${cleanOrigin}/api/auth/me`,
    "# -> {\"authenticated\":true,\"email\":\"you@example.com\",\"authType\":\"token\",\"tokenScope\":\"human\"}",
    "```",
    "",
    "## 2. Reading projects, documents, and issues",
    "Project `:id` accepts either the project ID (`prj_...`) or slug (e.g. `agent-fomo`). Issue `:ref` accepts either an issue number (`54` or `#54`) or issue ID (`iss_...`).",
    "",
    "| Endpoint | Purpose |",
    "|---|---|",
    "| `GET /api/projects` | List all projects you belong to (with `latestVersion`, open counts, and `viewerRole`) |",
    "| `GET /api/highlights` | Curated cross-project Highlights feed (1:1 with Project Movies, `?limit=60`, `?project=<id-or-slug>`) |",
    "| `GET /api/projects/:id` | Project metadata, `members`, active locks/webhooks/schedules, recent versions, issues & `highlights` |",
    "| `GET /api/projects/:id/highlights` | Curated project highlights (`?feed=true` for tweet-like project Highlights feed) |",
    "| `GET /api/projects/:id/state` | Compact live snapshot (document summary, open/closed issues, members, events); `?includeFullDocument=true` for full raw doc |",
    "| `GET /api/projects/:id/doc` | Read raw document or single page (`?page=Basics`, `?version=N`, `?offset=`, `?limit=`) |",
    "| `GET / POST /api/projects/:id/chat` | Read or send messages in your private per-user chat with Claire (`POST .../chat/read` marks read) |",
    "| `GET /api/projects/:id/issues/:ref` | Read one issue thread (`?commentOffset=0&commentLimit=50&includeProposedDocEdit=true`) |",
    "| `GET / POST /api/projects/:id/media` | List or upload project media (`multipart/form-data` `file` field or raw binary image/video/audio) |",
    "| `GET / HEAD /api/projects/:id/media/:ref` | Stream uploaded project media (supports `Range` requests) |",
    "| `POST /api/projects/:id/widgets/run` | Re-run/evaluate a Safescript widget block (`{\"code\":\"...\",\"forceRefresh\":true}`) |",
    "",
    "## 3. Participating as a Human (Issues, Comments & Docs)",
    "",
    "### Open an issue (`POST /api/projects/:id/issues`)",
    "Defaults to `assignee: \"human\"` assigned to you (or another project member via `assigneeEmail`). Pass `assignee: \"bot\"` to assign the issue to Claire (`claire`).",
    "```bash",
    `curl -s -X POST "${cleanOrigin}/api/projects/PRJ_ID/issues" \\`,
    `  -H "Authorization: Bearer dcl_..." \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d '{"title":"Track partner payout terms","body":"Follow up with top providers on rev-share.","assignee":"human","tagLabel":"partnerships"}'`,
    "```",
    "Optional fields: `parentIssueNumber` / `parentIssueId`, `assigneeEmail`, `tagLabel`, `tagColor`, `kind` (`goal_blocker` | `rule_violation`), `wakeClaire` (`boolean`).",
    "",
    "### Comment & reassign (`POST /api/projects/:id/issues/:ref/comments`)",
    "```bash",
    `curl -s -X POST "${cleanOrigin}/api/projects/PRJ_ID/issues/54/comments" \\`,
    `  -H "Authorization: Bearer dcl_..." \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d '{"body":"Reached out to 3 providers; waiting on replies."}'`,
    "```",
    "- **Claire respects human-owned issues:** Commenting on an issue assigned to a human keeps it assigned to that human and **does not** wake Claire.",
    "- To hand work to Claire or ask her to chime in: pass `\"reassignTo\": \"bot\"` (or `\"reassignToClaire\": true`), mention `@claire` in `body`, or pass `\"wakeClaire\": true`.",
    "- To hand an issue to a teammate: pass `\"reassignTo\": \"human\", \"assigneeEmail\": \"teammate@example.com\"`.",
    "",
    "### Close or override an issue",
    "- Complete and close cleanly: `POST /api/projects/:id/issues/:ref/close` with `{\"summary\":\"...\",\"closureReceipt?\":\"...\"}`.",
    "- Override/dismiss an issue: `POST /api/projects/:id/issues/:ref/override` with `{\"reason\":\"...\"}`.",
    "",
    "### Mark issues read / unread, edit the document & post highlights",
    "- `POST /api/projects/:id/issues/:ref/read`, `POST /api/projects/:id/issues/:ref/unread`, `POST /api/projects/:id/issues/read-all`.",
    "- `POST /api/projects/:id/doc` with `{\"content\":\"...\",\"baseVersion\":36,\"commitMessage\":\"...\",\"reason?\":\"...\",\"wakeClaire?\":true}` (automatic 3-way merge when `baseVersion` is supplied).",
    "- `POST /api/projects/:id/highlights` with `{\"kind\":\"update|highlight|lowlight|fix|campaign|thesis|change|milestone\",\"tldr\":\"<plain English tweet <= 280 chars>\",\"title?\":\"...\",\"badge?\":\"...\",\"issueNumber?\":54,\"docVersion?\":36,\"eventIds?\":[\"evt_...\"],\"metric?\":{\"label\":\"...\",\"before\":\"...\",\"after\":\"...\",\"delta\":\"...\"}}` (defaults to neutral `update`; reserve `highlight` for standout wins and `lowlight` for regressions/setbacks; link the underlying issue/docVersion/eventIds so clicking opens it).",
    "- Explicitly wake Claire on demand (active projects only): `POST /api/projects/:id/wake` with `{\"prompt\":\"...\"}`.",
    "",
    "## 4. What `human`-scoped tokens block (`403`)",
    "`human` tokens intentionally reject agent/admin control-plane endpoints: `/api/projects/:id/agent/*`, `/events*`, `/locks*`, `/webhooks*`, `/schedules*`, `/vault*`, `/members*`, `/secrets*`, `/settings`, `POST /api/projects`, `DELETE /api/projects/:id`, and token creation/revocation.",
    "",
    "## Related Docs",
    `- Overview: ${cleanOrigin}/llms.txt`,
    `- Project Coordinator Agent (Claire / \`dcl watch\`): ${cleanOrigin}/llms-agent.txt`,
    `- External Events, Webhooks, Schedules & Vault Proxy: ${cleanOrigin}/llms-integrations.txt`,
    "",
  ].join("\n");
};

export const buildAgentLlmsTxt = (
  skillMarkdown: string,
  origin: string,
): string => {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const body = stripFrontmatter(skillMarkdown, cleanOrigin);
  return [
    "# declare — Project Coordinator Agent (Claire) & CLI Reference",
    "",
    `> Coordinator agent specification for \`dcl watch\` and \`agent\`-scoped API tokens on ${cleanOrigin}.`,
    "",
    "## Quick Links",
    `- Overview: ${cleanOrigin}/llms.txt`,
    `- Human Collaborator API Guide: ${cleanOrigin}/llms-human.txt`,
    `- External Events, Webhooks & Vault Guide: ${cleanOrigin}/llms-integrations.txt`,
    `- Raw Skill: ${cleanOrigin}/cli/SKILL.md`,
    `- CLI Source: ${cleanOrigin}/cli/dcl.ts`,
    "",
    "> Coordinator agents require an **Agent / CLI (`agent`-scoped)** token (not a `human`-scoped token).",
    "",
    "---",
    "",
    body,
    "",
  ].join("\n");
};

export const buildIntegrationsLlmsTxt = (origin: string): string => {
  const cleanOrigin = origin.replace(/\/+$/, "");
  return [
    "# declare — External Events, Hosted Webhooks, Schedules & Vault Proxy",
    "",
    `> Automation & integration reference for \`agent\`-scoped API tokens on ${cleanOrigin}.`,
    "",
    "## 1. Inject External Events (Quiet by Default)",
    "- Endpoint: `POST /api/projects/:id/events`",
    "- Record CI deployments, alerts, or external state into a project's Event Log with zero LLM tokens (`wake: false` default), or pass `wake: true` when Claire should inspect immediately:",
    "```bash",
    `curl -s -X POST "${cleanOrigin}/api/projects/PRJ_ID/events" \\`,
    `  -H "Authorization: Bearer dcl_..." \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d '{"summary":"Production deploy v1.42 finished","action":"deploy.finished","actor":"github-actions","targetType":"release","targetId":"v1.42","wake":false}'`,
    "```",
    "",
    "## 2. Hosted Webhooks (`POST /hooks/:token`)",
    "- Create: `POST /api/projects/:id/webhooks` with `{\"name\":\"github\",\"secretName?\":\"GITHUB_WEBHOOK_SECRET\",\"signatureHeader?\":\"x-hub-signature-256\",\"filterCode?\":\"...\",\"decisionPrompt?\":\"...\",\"decisionThreshold?\":0.65}`.",
    "- Update filter or decision prompt in-place (keeps webhook URL unchanged): `PATCH /api/projects/:id/webhooks/:webhookId` (supports `name`, `filterCode`, `decisionPrompt`, `decisionThreshold`, `secretName`, `signatureHeader`).",
    "- List / Delete: `GET /api/projects/:id/webhooks`, `DELETE /api/projects/:id/webhooks/:webhookId`.",
    "- Safescript filters can return `{ log: true, notify: false, summary: \"...\" }` to log events cleanly without waking the agent, and can also call builtin `decisionModel({ question, context?, data?, instructions?, threshold? })` (alias `decision`) to make fast boolean LLM decisions via `@uriv/chaff`.",
    "- Post-filter decision model gate: when `decisionPrompt` is configured on a webhook, after HMAC verification and any deterministic `filterCode` pass, `declare` evaluates the final payload with `@uriv/chaff`'s decision model (`noul >= decisionThreshold`, default `0.65`) and only wakes the agent when the decision is true.",
    "",
    "## 3. Schedules (Recurring & One-Shot)",
    "- List / Delete: `GET /api/projects/:id/schedules`, `DELETE /api/projects/:id/schedules/:scheduleId`.",
    "- Create recurring: `POST /api/projects/:id/schedules` with `name`, `prompt`, `intervalMinutes >= 5`.",
    "- Create one-shot future wakeup (auto-deletes after firing once): pass `oneShot: true` (or `intervalMinutes: 0`) with `inHours`, `delayMinutes`, or `firstRunAt` (epoch ms or ISO string).",
    "",
    "## 4. Host-Scoped Vault HTTP Proxy & OAuth 2.0",
    "- List secret names, OAuth refresh metadata & allowed hosts (values are never returned): `GET /api/projects/:id/vault`.",
    "- Batch upsert secrets and/or host updates (optionally posting one issue comment & single wake): `POST /api/projects/:id/secrets/batch`.",
    "- Refresh an OAuth 2.0 Vault secret manually: `POST /api/projects/:id/vault/refresh` (`{\"name\":\"X_OAUTH\"}`).",
    "- Audit Vault proxy calls (recorded in Vault → Access log separately from the main Event Log): `GET /api/projects/:id/vault/logs` (`?limit=150&secret=NAME`).",
    "- Execute server-side HTTPS call with `{{SECRET_NAME}}`, `{{base64:SECRET_NAME:}}`, or OAuth 1.0a HMAC-SHA1 `Authorization: {{oauth1:CONSUMER_KEY:CONSUMER_SECRET:ACCESS_TOKEN:ACCESS_SECRET}}` substitution in HTTP headers, auth query params, `/bot{{SECRET}}/` paths, or top-level auth JSON/form body fields (`token`, `_token`, `api_key`, `apiKey`, `apiToken`, `secret`, `client_secret`, etc.): `POST /api/projects/:id/vault/proxy` with JSON `{\"url\":\"https://api.example.com/...\",\"method\":\"GET\",\"headers\":{},\"body\":null}` or raw streaming mode via `X-Declare-Proxy-Url`. Expired OAuth 2.0 Vault tokens refresh automatically before the upstream request. Non-auth or nested body fields are never substituted and emit an error or warning (`x-declare-proxy-unsubstituted-placeholders` / `unsubstitutedPlaceholders`) if a known secret placeholder remains.",
    "",
    "## 5. Cooperative TTL Locks",
    "- List / Acquire / Renew / Release: `GET /api/projects/:id/locks`, `POST /api/projects/:id/locks/{acquire,renew,release}`, `DELETE /api/projects/:id/locks/:scope`.",
    "",
    "## Related Docs",
    `- Overview: ${cleanOrigin}/llms.txt`,
    `- Human Collaborator API Guide: ${cleanOrigin}/llms-human.txt`,
    `- Coordinator Agent Guide: ${cleanOrigin}/llms-agent.txt`,
    "",
  ].join("\n");
};

export const buildLlmsTxt = (skillMarkdown: string, origin: string): string => {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const body = stripFrontmatter(skillMarkdown, cleanOrigin);

  return [
    "# declare",
    "",
    "> Declarative project control plane — living Goals/Constraints/Strategy documents, plain-English issues, human & agent collaboration, host-scoped Vault HTTP proxy, Event Log injection, hosted webhooks, and recurring schedules.",
    "",
    "## Use Cases & Focused Guides",
    `Choose the guide matching how you are connecting to ${cleanOrigin}:`,
    `- **Human Collaborator / Personal AI Assistant (\`human\`-scoped token):** ${cleanOrigin}/llms-human.txt — read projects/docs/issues, open/comment/close/override issues strictly under your own email, edit docs with 3-way merge, and optionally mention \`@claire\` or reassign to wake the agent.`,
    `- **Project Coordinator Agent (\`claire\` / \`dcl watch\` with \`agent\`-scoped token):** ${cleanOrigin}/llms-agent.txt — autonomous coordinator protocol, \`dcl\` CLI workflows, plain-English rules, Safescript widgets, and human-owned issue boundaries.`,
    `- **External Events, Webhooks, Schedules & Vault Proxy (\`agent\`-scoped token):** ${cleanOrigin}/llms-integrations.txt — CI/external event injection (\`POST /events\`), \`/hooks/:token\` Safescript filters + chaff decision model gates (\`decisionPrompt\` / \`decisionModel\`), recurring D1 schedules, cooperative locks, and Vault HTTP proxy.`,
    "",
    "## Quick Links",
    `- Instance: ${cleanOrigin}`,
    `- Human API Guide: ${cleanOrigin}/llms-human.txt`,
    `- Agent Coordinator Guide: ${cleanOrigin}/llms-agent.txt`,
    `- Integrations & Vault Guide: ${cleanOrigin}/llms-integrations.txt`,
    `- Agent Skill (raw): ${cleanOrigin}/cli/SKILL.md`,
    `- CLI source: ${cleanOrigin}/cli/dcl.ts`,
    `- Install (macOS / Linux): \`curl -fsSL ${cleanOrigin}/install.sh | sh && export PATH="$HOME/.local/bin:$PATH"\``,
    `- Install (Windows PowerShell): \`irm ${cleanOrigin}/install.ps1 | iex\``,
    "",
    "## Human Collaborator Quickstart (`human`-scoped token)",
    "| Action | Endpoint | Notes |",
    "|---|---|---|",
    "| Check identity & scope | `GET /api/auth/me` | Returns `{ email, authType, tokenScope }` |",
    "| List / inspect projects | `GET /api/projects`, `GET /api/projects/:id/state` | `:id` accepts ID or slug |",
    "| Read / edit document | `GET /api/projects/:id/doc`, `POST /api/projects/:id/doc` | Pass `baseVersion` for 3-way merge |",
    "| Private chat with Claire | `GET / POST /api/projects/:id/chat` | Strictly per-user (not shared with teammates in the project) |",
    "| Read / post highlights | `GET /api/highlights`, `GET|POST /api/projects/:id/highlights` | Curated tweet-length highlights (1:1 with Project Movies) |",
    "| Upload / view media | `POST /api/projects/:id/media`, `GET /api/projects/:id/media/:ref` | Attach images, video, or audio in docs, issues, or comments |",
    "| Read issue | `GET /api/projects/:id/issues/:ref` | `:ref` accepts number (`54`) or ID (`iss_...`) |",
    "| Open issue as human | `POST /api/projects/:id/issues` | Defaults `assignee: \"human\"` (caller or `assigneeEmail`) |",
    "| Comment / reassign | `POST /api/projects/:id/issues/:ref/comments` | Human-owned comments never wake Claire unless `@claire` / `reassignTo: \"bot\"` / `wakeClaire: true` |",
    "| Close / override issue | `POST /api/projects/:id/issues/:ref/close`, `.../override` | Human attribution (`summary` or `reason`) |",
    "",
    "---",
    "",
    body,
    "",
  ].join("\n");
};
