import { builtinUnaryFields, interpret, parse, tokenize } from "@uri/safescript";
import type {
  AgentWatcher,
  ApiTokenInfo,
  ProjectLock,
  ProjectSchedule,
  ProjectWebhook,
  WakeEvent,
} from "../../src/types";
import { newId, randomToken, sha256Hex } from "./crypto";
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

const mapApiToken = (r: Row): ApiTokenInfo => ({
  id: String(r.id),
  userEmail: String(r.user_email),
  projectId: r.project_id ? String(r.project_id) : null,
  name: String(r.name),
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
    name: string;
  },
): Promise<{ token: string; info: ApiTokenInfo }> => {
  const cleanName = input.name.trim().slice(0, 80) || "CLI token";
  const email = input.userEmail.trim().toLowerCase();
  const id = newId("tok");
  const rawToken = `dcl_${randomToken(24)}`;
  const tokenHash = await sha256Hex(rawToken);
  const tokenPrefix = rawToken.slice(0, 12);
  const now = Date.now();

  await db
    .prepare(
      `INSERT INTO api_tokens
       (id, user_email, project_id, name, token_hash, token_prefix, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      email,
      input.projectId ?? null,
      cleanName,
      tokenHash,
      tokenPrefix,
      now,
    )
    .run();

  return {
    token: rawToken,
    info: {
      id,
      userEmail: email,
      projectId: input.projectId ?? null,
      name: cleanName,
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

const mapWakeEvent = (r: Row): WakeEvent => ({
  id: Number(r.id),
  projectId: String(r.project_id),
  kind: String(r.kind),
  actor: String(r.actor),
  summary: String(r.summary),
  payload: r.payload_json
    ? (JSON.parse(String(r.payload_json)) as Record<string, unknown>)
    : null,
  causeEventId: r.cause_event_id ? String(r.cause_event_id) : null,
  createdAt: Number(r.created_at),
});

export const enqueueWakeEvent = async (
  db: D1Database,
  input: {
    projectId: string;
    kind: string;
    actor: string;
    summary: string;
    payload?: Record<string, unknown> | null;
    causeEventId?: string | null;
    now?: number;
  },
): Promise<WakeEvent> => {
  const now = input.now ?? Date.now();
  const payloadJson = input.payload ? JSON.stringify(input.payload) : null;
  const row = (await db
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
  if (!row) {
    return {
      id: 0,
      projectId: input.projectId,
      kind: input.kind,
      actor: input.actor,
      summary: input.summary.trim().slice(0, 500),
      payload: input.payload ?? null,
      causeEventId: input.causeEventId ?? null,
      createdAt: now,
    };
  }
  return mapWakeEvent(row);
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
  const now = input.now ?? Date.now();
  const windowMs = input.windowMs ?? WAKE_STORM_WINDOW_MS;
  const threshold = input.threshold ?? WAKE_STORM_THRESHOLD;
  const alertCooldownMs = input.alertCooldownMs ?? WAKE_STORM_ALERT_COOLDOWN_MS;

  const countRow = (await db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM wake_events
       WHERE project_id = ? AND actor = ? AND kind != 'wake.storm_detected' AND created_at >= ?`,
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

  const existingRow = (await db
    .prepare(
      "SELECT * FROM project_locks WHERE project_id = ? AND scope = ? LIMIT 1",
    )
    .bind(input.projectId, scope)
    .first()) as Row | null;

  if (existingRow) {
    const existing = mapLock(existingRow);
    const activeByOther =
      existing.expiresAt > now && existing.owner !== owner;
    if (activeByOther && !input.force) {
      return {
        acquired: false,
        lock: existing,
        heldBy: existing,
      };
    }

    const acquiredAt =
      existing.expiresAt > now && existing.owner === owner
        ? existing.acquiredAt
        : now;

    await db
      .prepare(
        `UPDATE project_locks
         SET owner = ?, note = ?, acquired_at = ?, updated_at = ?, expires_at = ?
         WHERE project_id = ? AND scope = ?`,
      )
      .bind(owner, note ?? existing.note, acquiredAt, now, expiresAt, input.projectId, scope)
      .run();

    return {
      acquired: true,
      lock: {
        projectId: input.projectId,
        scope,
        owner,
        note: note ?? existing.note,
        acquiredAt,
        updatedAt: now,
        expiresAt,
      },
    };
  }

  await db
    .prepare(
      `INSERT INTO project_locks
       (project_id, scope, owner, note, acquired_at, updated_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(input.projectId, scope, owner, note, now, now, expiresAt)
    .run();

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

// --- Hosted Webhooks (with Vault + Safescript filtering) ---

const mapWebhook = (r: Row): ProjectWebhook => ({
  id: String(r.id),
  projectId: String(r.project_id),
  name: String(r.name),
  tokenPrefix: String(r.token_prefix),
  filterCode: r.filter_code ? String(r.filter_code) : null,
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
  const program = parse(tokens, builtinUnaryFields);
  if (!program.functions.some((f) => f.name === "main")) {
    throw new Error('Webhook filter script must define a "main" function.');
  }
};

export const createProjectWebhook = async (
  db: D1Database,
  input: {
    projectId: string;
    name: string;
    filterCode?: string | null;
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
       (id, project_id, name, token_hash, token_prefix, filter_code, secret_name, signature_header, created_by, trigger_count, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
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
       SET name = ?, filter_code = ?, secret_name = ?, signature_header = ?, updated_at = ?
       WHERE id = ? AND project_id = ?`,
    )
    .bind(
      name,
      filterCode,
      secretName,
      signatureHeader,
      now,
      input.webhookId,
      input.projectId,
    )
    .run();

  return {
    ...existing,
    name,
    filterCode,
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
  const hexSig = rawSig.replace(/^sha256=/i, "").trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(hexSig)) return false;

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(input.secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBytes = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, encoder.encode(input.rawBody)),
  );
  const expected = Array.from(sigBytes, (b) => b.toString(16).padStart(2, "0")).join("");
  if (expected.length !== hexSig.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) {
    diff |= expected.charCodeAt(i) ^ hexSig.charCodeAt(i);
  }
  return diff === 0;
};

export const executeWebhookSafescriptFilter = async (input: {
  code: string;
  request: {
    method: string;
    headers: Record<string, string>;
    body: unknown;
    rawBody: string;
  };
  vaultSecrets: Array<{ name: string; value: string; hosts: string[] }>;
  baseFetch?: typeof fetch;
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
  const program = parse(tokens, builtinUnaryFields);
  const entry = program.functions.find((f) => f.name === "main");
  if (!entry) {
    throw new Error('Webhook filter script must define a "main" function.');
  }

  const secretByLower = new Map(
    input.vaultSecrets.map((s) => [s.name.toLowerCase(), s]),
  );
  const args: Record<string, unknown> = {};
  const usedSecrets: Array<{ name: string; value: string; hosts: string[] }> = [];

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
        args[param.name] = secret.value;
        usedSecrets.push(secret);
      } else {
        args[param.name] = null;
      }
    }
  }

  const hostLists = usedSecrets.map((s) => s.hosts).filter((h) => h.length > 0);
  const allowedHosts =
    hostLists.length > 0 ? Array.from(new Set(hostLists.flat())) : null;
  const guardedFetch = createGuardedWidgetFetch({
    allowedHosts,
    baseFetch: input.baseFetch,
  });

  const secretValues = usedSecrets.map((s) => s.value);
  const rawResult = await interpret(program, "main", args, {
    fetch: guardedFetch,
  });

  if (rawResult === null || rawResult === undefined || rawResult === false) {
    return { notify: false, log: false, summary: null, payload: null };
  }
  if (typeof rawResult === "string") {
    const summary = scrubSecretsFromString(rawResult.trim(), secretValues);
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
      ? scrubSecretsFromString(rawSummary, secretValues)
      : null;
    const suppressed =
      rec.notify === false || rec.ignore === true || rec.skip === true;
    if (suppressed) {
      if (rec.log === true) {
        const scrubbedPayload = JSON.parse(
          scrubSecretsFromString(JSON.stringify(rec), secretValues),
        ) as Record<string, unknown>;
        return { notify: false, log: true, summary, payload: scrubbedPayload };
      }
      return { notify: false, log: false, summary: null, payload: null };
    }
    const scrubbedPayload = JSON.parse(
      scrubSecretsFromString(JSON.stringify(rec), secretValues),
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

const mapSchedule = (r: Row): ProjectSchedule => ({
  id: String(r.id),
  projectId: String(r.project_id),
  name: String(r.name),
  prompt: String(r.prompt),
  intervalMinutes: Number(r.interval_minutes),
  nextRunAt: Number(r.next_run_at),
  lastRunAt: r.last_run_at == null ? null : Number(r.last_run_at),
  enabled: Number(r.enabled) !== 0,
  createdBy: String(r.created_by),
  createdAt: Number(r.created_at),
  updatedAt: Number(r.updated_at),
});

export const createProjectSchedule = async (
  db: D1Database,
  input: {
    projectId: string;
    name: string;
    prompt: string;
    intervalMinutes: number;
    firstRunAt?: number | null;
    createdBy: string;
    now?: number;
  },
): Promise<ProjectSchedule> => {
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new Error("Schedule name is required");
  const prompt = input.prompt.trim().slice(0, 1000);
  if (!prompt) throw new Error("Schedule prompt is required");

  const rawInterval = Math.round(Number(input.intervalMinutes));
  if (!Number.isFinite(rawInterval)) {
    throw new Error("intervalMinutes must be a number");
  }
  const intervalMinutes = Math.max(
    MIN_SCHEDULE_INTERVAL_MINUTES,
    Math.min(MAX_SCHEDULE_INTERVAL_MINUTES, rawInterval),
  );
  const now = input.now ?? Date.now();
  const nextRunAt =
    typeof input.firstRunAt === "number" &&
    Number.isFinite(input.firstRunAt) &&
    input.firstRunAt > now
      ? Math.round(input.firstRunAt)
      : now + intervalMinutes * 60_000;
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
): Promise<number> => {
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

export const WATCHER_ONLINE_TTL_MS = 20_000;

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
  },
): Promise<{
  claimed: boolean;
  state: ProjectAgentState;
  activeWatcher?: AgentWatcher;
}> => {
  const watcherId = input.watcherId.trim().slice(0, 120);
  if (!watcherId) throw new Error("watcherId is required");
  const label = sanitizeAgentName(input.label, "claire");
  const now = input.now ?? Date.now();
  const ttlMs = input.ttlMs ?? WATCHER_ONLINE_TTL_MS;

  const current = await getProjectAgentState(db, input.projectId);
  const heldByOther =
    Boolean(current.activeWatcherId) &&
    current.activeWatcherId !== watcherId &&
    current.lastSeenAt != null &&
    current.lastSeenAt >= now - ttlMs;

  if (heldByOther && !input.takeover) {
    return {
      claimed: false,
      state: current,
      activeWatcher: {
        projectId: input.projectId,
        watcherId: current.activeWatcherId!,
        label: current.activeWatcherLabel || "claire",
        connectedAt: current.connectedAt ?? now,
        lastSeenAt: current.lastSeenAt ?? now,
      },
    };
  }

  const connectedAt =
    current.activeWatcherId === watcherId &&
    current.connectedAt != null &&
    current.lastSeenAt != null &&
    current.lastSeenAt >= now - ttlMs
      ? current.connectedAt
      : now;

  await db
    .prepare(
      `INSERT INTO project_agent_state
       (project_id, active_watcher_id, active_watcher_label, connected_at, last_seen_at, acked_event_id)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(project_id) DO UPDATE SET
         active_watcher_id = excluded.active_watcher_id,
         active_watcher_label = excluded.active_watcher_label,
         connected_at = excluded.connected_at,
         last_seen_at = excluded.last_seen_at`,
    )
    .bind(
      input.projectId,
      watcherId,
      label,
      connectedAt,
      now,
      current.ackedEventId,
    )
    .run();

  return {
    claimed: true,
    state: {
      projectId: input.projectId,
      activeWatcherId: watcherId,
      activeWatcherLabel: label,
      connectedAt,
      lastSeenAt: now,
      ackedEventId: current.ackedEventId,
    },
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
): Promise<void> => {
  const cleanId = watcherId.trim().slice(0, 120);
  if (!cleanId) return;
  await db
    .prepare(
      `UPDATE project_agent_state
       SET active_watcher_id = NULL, active_watcher_label = NULL, connected_at = NULL, last_seen_at = NULL
       WHERE project_id = ? AND active_watcher_id = ?`,
    )
    .bind(projectId, cleanId)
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

export const buildCliInstallScript = (origin: string): string => {
  const cleanOrigin = origin.replace(/\/+$/, "");
  return `#!/usr/bin/env sh
set -eu

BASE_URL="\${DECLARE_INSTALL_BASE_URL:-${cleanOrigin}}"
BIN_DIR="\${DECLARE_BIN_DIR:-\$HOME/.local/bin}"
SHARE_DIR="\${DECLARE_SHARE_DIR:-\$HOME/.local/share/declare}"
SKILL_DIR="\${DECLARE_SKILL_DIR:-\$HOME/.agents/skills/declare}"

mkdir -p "\$BIN_DIR" "\$SHARE_DIR" "\$SKILL_DIR"

echo "Installing declare CLI (dcl) and skill from \$BASE_URL ..."
curl -fsSL "\$BASE_URL/cli/dcl.ts" -o "\$SHARE_DIR/dcl.ts"
curl -fsSL "\$BASE_URL/cli/SKILL.md" -o "\$SKILL_DIR/SKILL.md"

cat > "\$BIN_DIR/dcl" <<'EOF'
#!/usr/bin/env sh
set -eu
BUN_BIN="\${BUN_BIN:-}"
if [ -z "\$BUN_BIN" ]; then
  if command -v bun >/dev/null 2>&1; then
    BUN_BIN="\$(command -v bun)"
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

echo ""
echo "Installed:"
echo "  CLI:   \$BIN_DIR/dcl"
echo "  Skill: \$SKILL_DIR/SKILL.md"

if ! command -v bun >/dev/null 2>&1 && [ ! -x "\$HOME/.bun/bin/bun" ]; then
  echo ""
  echo "Note: bun is not installed yet. Install it first:"
  echo "  curl -fsSL https://bun.sh/install | bash"
fi

case ":\${PATH:-}:" in
  *":\$BIN_DIR:"*) ;;
  *)
    echo ""
    echo "Add \$BIN_DIR to your PATH (e.g. in ~/.bashrc or ~/.zshrc):"
    echo "  export PATH=\\"\$BIN_DIR:\\\$PATH\\""
    ;;
esac

echo ""
echo "Next steps:"
echo "  dcl --help"
echo "  dcl login --url \$BASE_URL --token <YOUR_TOKEN>"
echo "  dcl watch"
`;
};

export const buildCliInstallPowerShellScript = (origin: string): string => {
  const cleanOrigin = origin.replace(/\/+$/, "");
  return `$ErrorActionPreference = "Stop"

$BaseUrl = if ($env:DECLARE_INSTALL_BASE_URL) { $env:DECLARE_INSTALL_BASE_URL.TrimEnd("/") } else { "${cleanOrigin}" }
$ShareDir = if ($env:DECLARE_SHARE_DIR) { $env:DECLARE_SHARE_DIR } else { Join-Path $env:LOCALAPPDATA "declare" }
$BinDir = if ($env:DECLARE_BIN_DIR) { $env:DECLARE_BIN_DIR } else { Join-Path $ShareDir "bin" }
$SkillDir = if ($env:DECLARE_SKILL_DIR) { $env:DECLARE_SKILL_DIR } else { Join-Path $env:USERPROFILE ".agents\\skills\\declare" }

New-Item -ItemType Directory -Force -Path $ShareDir, $BinDir, $SkillDir | Out-Null

Write-Host "Installing declare CLI (dcl) and skill from $BaseUrl ..."
Invoke-WebRequest -UseBasicParsing -Uri "$BaseUrl/cli/dcl.ts" -OutFile (Join-Path $ShareDir "dcl.ts")
Invoke-WebRequest -UseBasicParsing -Uri "$BaseUrl/cli/SKILL.md" -OutFile (Join-Path $SkillDir "SKILL.md")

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
if exist "%USERPROFILE%\\.bun\\bin\\bun.exe" (
  "%USERPROFILE%\\.bun\\bin\\bun.exe" "%DCL_SCRIPT%" %*
  exit /b %errorlevel%
)
echo dcl requires bun (https://bun.sh). Install it in PowerShell with: 1>&2
echo   irm bun.sh/install.ps1 ^| iex 1>&2
exit /b 1
'@
Set-Content -Path $ShimPath -Value $Shim -Encoding Ascii

$UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
$PathEntries = if ($UserPath) { $UserPath.Split(";") | Where-Object { $_ -ne "" } } else { @() }
if (-not ($PathEntries -contains $BinDir)) {
  $NextPath = (($PathEntries + $BinDir) -join ";")
  [Environment]::SetEnvironmentVariable("Path", $NextPath, "User")
  Write-Host "Added $BinDir to your user PATH."
}
if (-not (($env:Path.Split(";")) -contains $BinDir)) {
  $env:Path = "$BinDir;$env:Path"
}

Write-Host ""
Write-Host "Installed:"
Write-Host "  CLI:   $ShimPath"
Write-Host "  Skill: $(Join-Path $SkillDir 'SKILL.md')"

if (-not (Get-Command bun -ErrorAction SilentlyContinue) -and -not (Test-Path (Join-Path $env:USERPROFILE ".bun\\bin\\bun.exe"))) {
  Write-Host ""
  Write-Host "Note: bun is not installed yet. Install it first:"
  Write-Host "  irm bun.sh/install.ps1 | iex"
}

Write-Host ""
Write-Host "Next steps:"
Write-Host "  dcl --help"
Write-Host "  dcl login --url $BaseUrl --token <YOUR_TOKEN>"
Write-Host "  dcl watch"
`;
};

export const buildLlmsTxt = (skillMarkdown: string, origin: string): string => {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const body = skillMarkdown
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n*/, "")
    .replace(/https:\/\/your-declare-url/g, cleanOrigin)
    .trim();

  return [
    "# declare",
    "",
    "> Declarative project control plane — living Goals/Constraints/Strategy documents, plain-English issues, host-scoped Vault HTTP proxy, Event Log injection, hosted webhooks, and recurring schedules.",
    "",
    "## Quick Links",
    `- Instance: ${cleanOrigin}`,
    `- Agent Skill (raw): ${cleanOrigin}/cli/SKILL.md`,
    `- CLI source: ${cleanOrigin}/cli/dcl.ts`,
    `- Install (macOS / Linux): \`curl -fsSL ${cleanOrigin}/install.sh | sh\``,
    `- Install (Windows PowerShell): \`irm ${cleanOrigin}/install.ps1 | iex\``,
    "",
    "---",
    "",
    body,
    "",
  ].join("\n");
};
