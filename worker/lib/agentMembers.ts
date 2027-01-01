import type {
  AckClaimResult,
  AgentMember,
  AgentRole,
  AgentState,
  ApiTokenInfo,
  AssigneeType,
  ClaimedEventsResult,
  EventClaim,
  EventClaimStatus,
  ProjectEntityActivity,
  WakeDeliveryMode,
  WakeEvent,
} from "../../src/types";
import {
  getLatestWakeEventId,
  inferDefaultWakeDeliveryMode,
} from "./controlPlane";
import { newId } from "./crypto";
import { isBlockedPrivateHost } from "./vaultProxy";
import { heartbeatProjectAgent } from "./swarm";

type Row = Record<string, unknown>;

export const DEFAULT_EVENT_CLAIM_LEASE_SECONDS = 300;
export const MIN_EVENT_CLAIM_LEASE_SECONDS = 30;
export const MAX_EVENT_CLAIM_LEASE_SECONDS = 3_600;
export const DEFAULT_EVENT_CLAIM_LIMIT = 25;
export const MAX_EVENT_CLAIM_LIMIT = 100;
export const MAX_EVENT_DELIVERY_ATTEMPTS = 5;

const RESERVED_HANDLES = new Set(["human", "all", "system", "owner", "admin"]);

const parseJsonStringArrayOrNull = (raw: unknown): string[] | null => {
  if (raw === null || raw === undefined) return null;
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v).trim()).filter(Boolean);
  }
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return null;
    return parsed.map((v) => String(v).trim()).filter(Boolean);
  } catch {
    return null;
  }
};

export const sanitizeAgentMemberHandle = (raw: unknown): string => {
  if (typeof raw !== "string") {
    throw new Error("Agent handle is required");
  }
  let clean = raw
    .trim()
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  if (clean === "coordinator") clean = "claire";
  if (!clean || !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(clean)) {
    throw new Error(
      "Agent handle must start with a letter or digit and use only a-z, 0-9, -, _ (max 32 chars).",
    );
  }
  if (RESERVED_HANDLES.has(clean)) {
    throw new Error(`Agent handle "${clean}" is reserved.`);
  }
  return clean;
};

export const sanitizeOptionalAllowedSecrets = (
  raw: unknown,
): string[] | null | undefined => {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (!Array.isArray(raw)) {
    throw new Error("allowedSecrets must be an array of secret names or null");
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const name = String(item ?? "").trim().toUpperCase();
    if (!name) continue;
    if (!/^[A-Z0-9_.-]{1,64}$/.test(name)) {
      throw new Error(`Invalid secret name "${name}" in allowedSecrets`);
    }
    if (!seen.has(name)) {
      seen.add(name);
      out.push(name);
    }
  }
  return out;
};

export const sanitizeOptionalEventKinds = (
  raw: unknown,
): string[] | null | undefined => {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (!Array.isArray(raw)) {
    throw new Error("eventKinds must be an array of event patterns or null");
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const pat = String(item ?? "").trim().toLowerCase();
    if (!pat) continue;
    if (pat.length > 64 || !/^[a-z0-9_.*-]+$/.test(pat)) {
      throw new Error(`Invalid event kind pattern "${pat}"`);
    }
    if (!seen.has(pat)) {
      seen.add(pat);
      out.push(pat);
    }
  }
  return out;
};

export const sanitizeOptionalPushUrl = (
  raw: unknown,
): string | null | undefined => {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  if (trimmed.length > 500) {
    throw new Error("pushUrl must be at most 500 characters");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("pushUrl must be a valid https:// URL");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("pushUrl must use https://");
  }
  if (isBlockedPrivateHost(parsed.hostname)) {
    throw new Error("pushUrl host is not allowed (private or local network)");
  }
  return parsed.toString();
};

export const matchesEventKindPattern = (
  kind: string,
  pattern: string,
): boolean => {
  const k = kind.trim().toLowerCase();
  const p = pattern.trim().toLowerCase();
  if (!p) return false;
  if (p === "*") return true;
  if (p.endsWith(".*")) {
    const prefix = p.slice(0, -1); // keep trailing dot
    return k.startsWith(prefix);
  }
  if (p.endsWith("*")) {
    return k.startsWith(p.slice(0, -1));
  }
  return k === p;
};

export const doesEventMatchAgentSubscription = (
  event: Pick<WakeEvent, "kind" | "targetAgent">,
  agentHandle: string,
  eventKinds: string[] | null,
  role?: AgentRole | null,
): boolean => {
  const cleanHandle = agentHandle.trim().toLowerCase();
  const target = event.targetAgent?.trim().toLowerCase() || null;

  // Directed events ONLY go to their addressed target agent
  if (target) {
    return target === cleanHandle;
  }

  // Up-for-grabs ('claimable') & broadcast events (targetAgent == null):
  // - If explicit eventKinds filter is set, require a pattern match
  // - Otherwise only legacy coordinator-role agents default to wildcard;
  //   specialist agents default to direct/subscribed events unless eventKinds is configured
  if (eventKinds !== null) {
    if (eventKinds.length === 0) return false;
    return eventKinds.some((pat) => matchesEventKindPattern(event.kind, pat));
  }
  return role === "coordinator";
};

const mapAgentMember = (r: Row): AgentMember => {
  const handle = String(r.name);
  return {
    projectId: String(r.project_id),
    handle,
    displayName:
      typeof r.display_name === "string" && r.display_name.trim()
        ? r.display_name.trim()
        : handle.charAt(0).toUpperCase() + handle.slice(1),
    bio: typeof r.bio === "string" && r.bio.trim() ? r.bio.trim() : null,
    provider:
      typeof r.provider === "string" && r.provider.trim()
        ? r.provider.trim()
        : null,
    role: (String(r.role || "worker") as AgentRole) || "worker",
    state: (String(r.state || "waiting") as AgentState) || "waiting",
    allowedSecrets: parseJsonStringArrayOrNull(r.allowed_secrets_json),
    eventKinds: parseJsonStringArrayOrNull(r.event_kinds_json),
    pushUrl:
      typeof r.push_url === "string" && r.push_url.trim()
        ? r.push_url.trim()
        : null,
    hasPushSecret: Boolean(
      typeof r.push_secret === "string" && r.push_secret.trim(),
    ),
    activityText:
      typeof r.activity_text === "string" && r.activity_text.trim()
        ? r.activity_text.trim()
        : null,
    activityUpdatedAt:
      r.activity_updated_at == null ? null : Number(r.activity_updated_at),
    issueNumber:
      r.issue_number == null ? null : Number(r.issue_number) || null,
    lastWakeId: Number(r.last_wake_id ?? 0) || 0,
    createdAt: Number(r.created_at ?? 0) || 0,
    updatedAt: Number(r.updated_at ?? 0) || 0,
  };
};

export const getProjectAgentMember = async (
  db: D1Database,
  projectId: string,
  handle: string,
): Promise<AgentMember | null> => {
  const clean = sanitizeAgentMemberHandle(handle);
  try {
    const row = (await db
      .prepare(
        `SELECT * FROM project_agents
         WHERE project_id = ? AND name = ?
         LIMIT 1`,
      )
      .bind(projectId, clean)
      .first()) as Row | null;
    return row ? mapAgentMember(row) : null;
  } catch {
    return null;
  }
};

export const listProjectAgentMembers = async (
  db: D1Database,
  projectId: string,
): Promise<AgentMember[]> => {
  try {
    const { results } = await db
      .prepare(
        `SELECT * FROM project_agents
         WHERE project_id = ? AND state != 'killed'
         ORDER BY
           CASE WHEN name = 'claire' THEN 0 ELSE 1 END,
           created_at ASC, name ASC`,
      )
      .bind(projectId)
      .all();
    return (results as Row[]).map(mapAgentMember);
  } catch {
    return [];
  }
};

export class AgentIdentityConflictError extends Error {
  readonly code: "handle_already_exists" | "name_already_exists";
  constructor(
    code: "handle_already_exists" | "name_already_exists",
    message: string,
  ) {
    super(message);
    this.name = "AgentIdentityConflictError";
    this.code = code;
  }
}

export const assertUniqueAgentIdentity = async (
  db: D1Database,
  input: {
    projectId: string;
    handle: string;
    displayName?: string | null;
    actorEmail?: string | null;
    createOnly?: boolean;
    isUpdate?: boolean;
    excludeHandle?: string | null;
  },
): Promise<void> => {
  const cleanHandle = sanitizeAgentMemberHandle(input.handle);
  const cleanExclude = input.excludeHandle
    ? sanitizeAgentMemberHandle(input.excludeHandle)
    : null;
  const members = await listProjectAgentMembers(db, input.projectId);
  const existingAtTarget = members.find(
    (m) => m.handle.trim().toLowerCase() === cleanHandle,
  );
  const selfRow = cleanExclude
    ? members.find((m) => m.handle.trim().toLowerCase() === cleanExclude)
    : existingAtTarget;

  // Load active token owners per agent handle on this project so another user can't hijack a keyed agent
  const tokenOwnersByHandle = new Map<string, Set<string>>();
  try {
    const { results } = await db
      .prepare(
        `SELECT LOWER(agent_handle) AS handle, LOWER(user_email) AS owner_email
         FROM api_tokens
         WHERE project_id = ? AND agent_handle IS NOT NULL AND trim(agent_handle) != ''
           AND revoked_at IS NULL`,
      )
      .bind(input.projectId)
      .all();
    for (const r of results as Row[]) {
      const h = String(r.handle ?? "").trim().toLowerCase();
      const owner = String(r.owner_email ?? "").trim().toLowerCase();
      if (!h) continue;
      let set = tokenOwnersByHandle.get(h);
      if (!set) {
        set = new Set<string>();
        tokenOwnersByHandle.set(h, set);
      }
      if (owner) set.add(owner);
    }
  } catch {
    // ignore in minimal mock DBs without api_tokens
  }

  // 1. Handle uniqueness check
  const isRenamingToOther = Boolean(cleanExclude && cleanHandle !== cleanExclude);
  if (existingAtTarget) {
    if (input.createOnly || isRenamingToOther) {
      throw new AgentIdentityConflictError(
        "handle_already_exists",
        `An agent with handle @${cleanHandle} already exists on this project. Choose a different handle.`,
      );
    }
    if (!input.isUpdate) {
      const actor = input.actorEmail?.trim().toLowerCase() ?? "";
      const owners = tokenOwnersByHandle.get(cleanHandle);
      const ownedByOther =
        Boolean(actor) &&
        Boolean(owners && owners.size > 0) &&
        !owners!.has(actor);
      if (ownedByOther) {
        throw new AgentIdentityConflictError(
          "handle_already_exists",
          `An agent with handle @${cleanHandle} already exists on this project. Choose a different handle.`,
        );
      }
    }
  }

  // 2. Display name uniqueness check across all other active agents on this project
  const effectiveDisplayName =
    input.displayName !== undefined
      ? input.displayName?.trim() ||
        cleanHandle.charAt(0).toUpperCase() + cleanHandle.slice(1)
      : selfRow?.displayName?.trim() ||
        cleanHandle.charAt(0).toUpperCase() + cleanHandle.slice(1);
  const normalizedTargetName = effectiveDisplayName.trim().toLowerCase();
  const ignoreHandle = cleanExclude ?? cleanHandle;

  if (normalizedTargetName) {
    for (const other of members) {
      const otherHandle = other.handle.trim().toLowerCase();
      if (otherHandle === ignoreHandle) continue;
      const otherName = other.displayName.trim().toLowerCase();
      if (
        otherName === normalizedTargetName ||
        otherHandle === normalizedTargetName
      ) {
        throw new AgentIdentityConflictError(
          "name_already_exists",
          `An agent named "${effectiveDisplayName}" already exists on this project. Choose a different name.`,
        );
      }
    }
  }
};

export const renameProjectAgentHandle = async (
  db: D1Database,
  input: {
    projectId: string;
    oldHandle: string;
    newHandle: string;
    now?: number;
  },
): Promise<string> => {
  const from = sanitizeAgentMemberHandle(input.oldHandle);
  const to = sanitizeAgentMemberHandle(input.newHandle);
  if (from === to) return to;
  const now = input.now ?? Date.now();

  // Remove any killed tombstone at the target handle before renaming
  await db
    .prepare(
      `DELETE FROM project_agents
       WHERE project_id = ? AND name = ? AND state = 'killed'`,
    )
    .bind(input.projectId, to)
    .run()
    .catch(() => undefined);

  await db
    .prepare(
      `UPDATE project_agents
       SET name = ?, updated_at = ?
       WHERE project_id = ? AND name = ?`,
    )
    .bind(to, now, input.projectId, from)
    .run();

  const bestEffortStatements: Array<Promise<unknown>> = [
    db
      .prepare(
        `UPDATE api_tokens SET agent_handle = ?
         WHERE project_id = ? AND LOWER(agent_handle) = ?`,
      )
      .bind(to, input.projectId, from)
      .run(),
    db
      .prepare(
        `UPDATE OR IGNORE issue_agent_subscriptions SET agent_handle = ?
         WHERE project_id = ? AND LOWER(agent_handle) = ?`,
      )
      .bind(to, input.projectId, from)
      .run(),
    db
      .prepare(
        `DELETE FROM issue_agent_subscriptions
         WHERE project_id = ? AND LOWER(agent_handle) = ?`,
      )
      .bind(input.projectId, from)
      .run(),
    db
      .prepare(
        `UPDATE event_claims SET agent_handle = ?
         WHERE project_id = ? AND LOWER(agent_handle) = ?`,
      )
      .bind(to, input.projectId, from)
      .run(),
    db
      .prepare(
        `UPDATE OR IGNORE event_deliveries SET delivery_scope = ?
         WHERE project_id = ? AND LOWER(delivery_scope) = ?`,
      )
      .bind(to, input.projectId, from)
      .run(),
    db
      .prepare(
        `DELETE FROM event_deliveries
         WHERE project_id = ? AND LOWER(delivery_scope) = ?`,
      )
      .bind(input.projectId, from)
      .run(),
    db
      .prepare(
        `UPDATE event_deliveries SET claimed_by_agent = ?
         WHERE project_id = ? AND LOWER(claimed_by_agent) = ?`,
      )
      .bind(to, input.projectId, from)
      .run(),
    db
      .prepare(
        `UPDATE project_chat_messages SET agent_handle = ?
         WHERE project_id = ? AND LOWER(agent_handle) = ?`,
      )
      .bind(to, input.projectId, from)
      .run(),
    db
      .prepare(
        `UPDATE project_chat_messages SET author_name = ?
         WHERE project_id = ? AND author_type = 'agent' AND LOWER(author_name) = ?`,
      )
      .bind(to, input.projectId, from)
      .run(),
    db
      .prepare(
        `UPDATE OR IGNORE project_chat_agent_reads SET agent_handle = ?
         WHERE project_id = ? AND LOWER(agent_handle) = ?`,
      )
      .bind(to, input.projectId, from)
      .run(),
    db
      .prepare(
        `DELETE FROM project_chat_agent_reads
         WHERE project_id = ? AND LOWER(agent_handle) = ?`,
      )
      .bind(input.projectId, from)
      .run(),
    db
      .prepare(
        `UPDATE wake_events SET target_agent = ?
         WHERE project_id = ? AND LOWER(target_agent) = ?`,
      )
      .bind(to, input.projectId, from)
      .run(),
    db
      .prepare(
        `UPDATE project_webhooks SET target_agent = ?
         WHERE project_id = ? AND LOWER(target_agent) = ?`,
      )
      .bind(to, input.projectId, from)
      .run(),
    db
      .prepare(
        `UPDATE project_schedules SET target_agent = ?
         WHERE project_id = ? AND LOWER(target_agent) = ?`,
      )
      .bind(to, input.projectId, from)
      .run(),
    db
      .prepare(
        `UPDATE issues SET assignee_label = ?
         WHERE project_id = ? AND LOWER(assignee_label) = ?`,
      )
      .bind(to, input.projectId, from)
      .run(),
    db
      .prepare(
        `UPDATE issues SET author = ?
         WHERE project_id = ? AND LOWER(author) = ?`,
      )
      .bind(to, input.projectId, from)
      .run(),
    db
      .prepare(
        `UPDATE issue_comments SET author = ?
         WHERE issue_id IN (SELECT id FROM issues WHERE project_id = ?)
           AND LOWER(author) = ?`,
      )
      .bind(to, input.projectId, from)
      .run(),
    db
      .prepare(
        `UPDATE project_locks SET owner = ?
         WHERE project_id = ? AND LOWER(owner) = ?`,
      )
      .bind(to, input.projectId, from)
      .run(),
  ];
  await Promise.all(bestEffortStatements.map((p) => p.catch(() => undefined)));

  // Also rewrite any per-secret allowed_agents_json entries referencing the old handle
  try {
    const { results } = await db
      .prepare(
        `SELECT name, allowed_agents_json FROM project_secrets
         WHERE project_id = ? AND allowed_agents_json IS NOT NULL`,
      )
      .bind(input.projectId)
      .all();
    for (const row of results as Row[]) {
      const raw = typeof row.allowed_agents_json === "string" ? row.allowed_agents_json : "";
      if (!raw) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        continue;
      }
      if (!Array.isArray(parsed)) continue;
      let changed = false;
      const next = Array.from(
        new Set(
          parsed
            .map((v) => String(v ?? "").trim().toLowerCase())
            .filter(Boolean)
            .map((h) => {
              if (h === from) {
                changed = true;
                return to;
              }
              return h;
            }),
        ),
      );
      if (changed) {
        await db
          .prepare(
            `UPDATE project_secrets SET allowed_agents_json = ?, updated_at = ?
             WHERE project_id = ? AND name = ?`,
          )
          .bind(JSON.stringify(next), now, input.projectId, String(row.name))
          .run()
          .catch(() => undefined);
      }
    }
  } catch {
    // ignore in minimal mock DBs without project_secrets.allowed_agents_json
  }

  return to;
};

export const upsertProjectAgentMember = async (
  db: D1Database,
  input: {
    projectId: string;
    handle: string;
    displayName?: string | null;
    bio?: string | null;
    provider?: string | null;
    role?: AgentRole;
    allowedSecrets?: string[] | null;
    eventKinds?: string[] | null;
    defaultEventKinds?: string[] | null;
    startFromLatest?: boolean;
    pushUrl?: string | null;
    pushSecret?: string | null;
    now?: number;
  },
): Promise<AgentMember> => {
  const handle = sanitizeAgentMemberHandle(input.handle);
  const now = input.now ?? Date.now();
  const existing = await getProjectAgentMember(db, input.projectId, handle);

  const displayName =
    input.displayName !== undefined
      ? input.displayName?.trim().slice(0, 80) || null
      : existing?.displayName ?? null;
  const bio =
    input.bio !== undefined
      ? input.bio?.trim().slice(0, 500) || null
      : existing?.bio ?? null;
  const provider =
    input.provider !== undefined
      ? input.provider?.trim().toLowerCase().slice(0, 40) || null
      : existing?.provider ?? null;
  const role: AgentRole =
    input.role ??
    existing?.role ??
    (handle === "claire" ? "coordinator" : "worker");

  const allowedSecrets = sanitizeOptionalAllowedSecrets(input.allowedSecrets);
  const nextAllowedSecrets =
    allowedSecrets !== undefined ? allowedSecrets : existing?.allowedSecrets ?? null;
  const eventKinds = sanitizeOptionalEventKinds(input.eventKinds);
  const defaultEventKinds = sanitizeOptionalEventKinds(input.defaultEventKinds);
  const nextEventKinds =
    eventKinds !== undefined
      ? eventKinds
      : existing
        ? existing.eventKinds ?? null
        : defaultEventKinds !== undefined
          ? defaultEventKinds
          : null;
  const pushUrl = sanitizeOptionalPushUrl(input.pushUrl);
  const nextPushUrl =
    pushUrl !== undefined ? pushUrl : existing?.pushUrl ?? null;

  let nextPushSecret: string | null | undefined;
  if (input.pushSecret !== undefined) {
    nextPushSecret = input.pushSecret?.trim().slice(0, 200) || null;
  }

  const allowedSecretsJson =
    nextAllowedSecrets === null ? null : JSON.stringify(nextAllowedSecrets);
  const eventKindsJson =
    nextEventKinds === null ? null : JSON.stringify(nextEventKinds);

  if (existing) {
    if (nextPushSecret !== undefined) {
      await db
        .prepare(
          `UPDATE project_agents
           SET role = ?, display_name = ?, bio = ?, provider = ?,
               allowed_secrets_json = ?, event_kinds_json = ?,
               push_url = ?, push_secret = ?,
               state = CASE WHEN state = 'killed' THEN 'waiting' ELSE state END,
               updated_at = ?
           WHERE project_id = ? AND name = ?`,
        )
        .bind(
          role,
          displayName,
          bio,
          provider,
          allowedSecretsJson,
          eventKindsJson,
          nextPushUrl,
          nextPushSecret,
          now,
          input.projectId,
          handle,
        )
        .run();
    } else {
      await db
        .prepare(
          `UPDATE project_agents
           SET role = ?, display_name = ?, bio = ?, provider = ?,
               allowed_secrets_json = ?, event_kinds_json = ?,
               push_url = ?,
               state = CASE WHEN state = 'killed' THEN 'waiting' ELSE state END,
               updated_at = ?
           WHERE project_id = ? AND name = ?`,
        )
        .bind(
          role,
          displayName,
          bio,
          provider,
          allowedSecretsJson,
          eventKindsJson,
          nextPushUrl,
          now,
          input.projectId,
          handle,
        )
        .run();
    }
  } else {
    const initialLastWakeId = input.startFromLatest
      ? await getLatestWakeEventId(db, input.projectId).catch(() => 0)
      : 0;
    await db
      .prepare(
        `INSERT INTO project_agents
         (project_id, name, role, state, wake_mode, last_read_seq, last_post_seq, last_wake_id,
          channels_json, workspace_mode, desired_action, control_id, acked_control_id,
          display_name, bio, provider, allowed_secrets_json, event_kinds_json, push_url, push_secret,
          created_at, updated_at)
         VALUES (?, ?, ?, 'waiting', 'mentions', 0, 0, ?, '["main"]', 'inherit', 'none', 0, 0,
                 ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        input.projectId,
        handle,
        role,
        initialLastWakeId,
        displayName,
        bio,
        provider,
        allowedSecretsJson,
        eventKindsJson,
        nextPushUrl,
        nextPushSecret ?? null,
        now,
        now,
      )
      .run();
  }

  return (await getProjectAgentMember(db, input.projectId, handle))!;
};

export const deleteProjectAgentMember = async (
  db: D1Database,
  projectId: string,
  handle: string,
  now = Date.now(),
): Promise<{ deleted: boolean; revokedTokens: number }> => {
  const clean = sanitizeAgentMemberHandle(handle);
  const res = await db
    .prepare("DELETE FROM project_agents WHERE project_id = ? AND name = ?")
    .bind(projectId, clean)
    .run();
  const tokRes = await db
    .prepare(
      `UPDATE api_tokens
       SET revoked_at = ?
       WHERE project_id = ? AND agent_handle = ? AND revoked_at IS NULL`,
    )
    .bind(now, projectId, clean)
    .run()
    .catch(() => ({ meta: { changes: 0 } }));
  await db
    .prepare(
      `UPDATE event_claims
       SET status = 'released', updated_at = ?
       WHERE project_id = ? AND agent_handle = ? AND status = 'active'`,
    )
    .bind(now, projectId, clean)
    .run()
    .catch(() => {});
  return {
    deleted: (res.meta?.changes ?? 0) > 0,
    revokedTokens: tokRes.meta?.changes ?? 0,
  };
};

export const checkAgentVaultSecretAccess = async (
  db: D1Database,
  projectId: string,
  agentHandle: string,
  referencedNames: Iterable<string>,
): Promise<
  | { ok: true }
  | { ok: false; disallowedSecrets: string[]; allowedSecrets: string[] }
> => {
  const names = Array.from(referencedNames);
  if (names.length === 0) return { ok: true };

  let cleanHandle: string;
  try {
    cleanHandle = sanitizeAgentMemberHandle(agentHandle);
  } catch {
    cleanHandle = agentHandle.trim().toLowerCase();
  }

  let member: AgentMember | null = null;
  try {
    member = await getProjectAgentMember(db, projectId, cleanHandle);
  } catch {
    member = null;
  }

  const memberAllowSet =
    member && member.allowedSecrets !== null
      ? new Set(member.allowedSecrets.map((s) => s.toUpperCase()))
      : null;

  // Also check per-secret allowed_agents_json (NULL = all agents allowed by default)
  const secretAllowMap = new Map<string, Set<string>>();
  try {
    const { results } = await db
      .prepare(
        `SELECT name, allowed_agents_json
         FROM project_secrets
         WHERE project_id = ? AND allowed_agents_json IS NOT NULL`,
      )
      .bind(projectId)
      .all();
    for (const row of results as Row[]) {
      const secretName = String(row.name ?? "").trim().toUpperCase();
      if (!secretName) continue;
      const parsed = parseJsonStringArrayOrNull(row.allowed_agents_json);
      if (parsed !== null) {
        secretAllowMap.set(
          secretName,
          new Set(parsed.map((h) => h.trim().toLowerCase()).filter(Boolean)),
        );
      }
    }
  } catch {
    // Pre-0044 database without allowed_agents_json column: default everyone allowed
  }

  const disallowed: string[] = [];
  for (const name of names) {
    const upper = name.trim().toUpperCase();
    if (!upper) continue;
    const blockedByAgentAllowlist =
      memberAllowSet !== null && !memberAllowSet.has(upper);
    const secretAllowedHandles = secretAllowMap.get(upper);
    const blockedBySecretAllowlist =
      secretAllowedHandles !== undefined &&
      !secretAllowedHandles.has(cleanHandle);
    if (
      (blockedByAgentAllowlist || blockedBySecretAllowlist) &&
      !disallowed.includes(upper)
    ) {
      disallowed.push(upper);
    }
  }
  if (disallowed.length > 0) {
    return {
      ok: false,
      disallowedSecrets: disallowed,
      allowedSecrets: member?.allowedSecrets ?? [],
    };
  }
  return { ok: true };
};

// --- Issue Thread Subscriptions & @mention Routing ---

export const subscribeAgentToIssue = async (
  db: D1Database,
  projectId: string,
  issueId: string,
  agentHandle: string,
  now = Date.now(),
): Promise<{ subscribed: boolean; agentHandle: string }> => {
  const handle = sanitizeAgentMemberHandle(agentHandle);
  await db
    .prepare(
      `INSERT INTO issue_agent_subscriptions (project_id, issue_id, agent_handle, subscribed_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(project_id, issue_id, agent_handle) DO UPDATE SET
         subscribed_at = excluded.subscribed_at`,
    )
    .bind(projectId, issueId, handle, now)
    .run();
  return { subscribed: true, agentHandle: handle };
};

export const unsubscribeAgentFromIssue = async (
  db: D1Database,
  projectId: string,
  issueId: string,
  agentHandle: string,
): Promise<{ unsubscribed: boolean; agentHandle: string }> => {
  const handle = sanitizeAgentMemberHandle(agentHandle);
  const res = await db
    .prepare(
      `DELETE FROM issue_agent_subscriptions
       WHERE project_id = ? AND issue_id = ? AND agent_handle = ?`,
    )
    .bind(projectId, issueId, handle)
    .run();
  return {
    unsubscribed: (res.meta?.changes ?? 0) > 0,
    agentHandle: handle,
  };
};

export const listIssueSubscribedAgents = async (
  db: D1Database,
  projectId: string,
  issueId: string,
): Promise<string[]> => {
  try {
    const { results } = await db
      .prepare(
        `SELECT agent_handle FROM issue_agent_subscriptions
         WHERE project_id = ? AND issue_id = ?
         ORDER BY subscribed_at ASC`,
      )
      .bind(projectId, issueId)
      .all();
    return (results as Row[]).map((r) => String(r.agent_handle));
  } catch {
    return [];
  }
};

export const extractMentionedAgentHandles = (
  text: string,
  registeredHandles: readonly string[],
): string[] => {
  if (!text || registeredHandles.length === 0) return [];
  const handleSet = new Set(registeredHandles.map((h) => h.trim().toLowerCase()));
  const found: string[] = [];
  const seen = new Set<string>();
  const re = /(?:^|[^a-zA-Z0-9_@])@([a-zA-Z0-9][a-zA-Z0-9_-]{0,31})\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    let h = m[1].toLowerCase();
    if (h === "coordinator") h = "claire";
    if (handleSet.has(h) && !seen.has(h)) {
      seen.add(h);
      found.push(h);
    }
  }
  return found;
};

const GENERIC_AGENT_LABELS = new Set(["agent", "bot", "coordinator"]);

const listReachableAgentHandles = async (
  db: D1Database,
  projectId: string,
  members: ReadonlyArray<AgentMember>,
): Promise<Set<string>> => {
  const reachable = new Set<string>();
  const activeMemberHandles = new Set(
    members.map((m) => m.handle.trim().toLowerCase()).filter(Boolean),
  );
  for (const m of members) {
    if (m.pushUrl) {
      reachable.add(m.handle.trim().toLowerCase());
    }
  }
  try {
    const { results } = await db
      .prepare(
        `SELECT DISTINCT LOWER(agent_handle) AS handle
         FROM api_tokens
         WHERE project_id = ? AND agent_handle IS NOT NULL AND trim(agent_handle) != ''
           AND revoked_at IS NULL`,
      )
      .bind(projectId)
      .all();
    for (const r of results as Row[]) {
      const h = String(r.handle ?? "").trim().toLowerCase();
      if (h && (activeMemberHandles.size === 0 || activeMemberHandles.has(h))) {
        reachable.add(h);
      }
    }
  } catch {
    // ignore if api_tokens unavailable in minimal mock DB
  }
  return reachable;
};

/**
 * Resolves all direct agent targets for activity on a specific issue thread:
 * 1) Current bot assignee (if it is an active, reachable agent — otherwise falls back to claimable pool)
 * 2) Agents explicitly subscribed to this issue thread
 * 3) Registered project agents explicitly @mentioned in the comment/body
 */
export const resolveIssueDirectWakeAgents = async (
  db: D1Database,
  input: {
    projectId: string;
    issueId: string;
    assigneeType: AssigneeType;
    assigneeLabel?: string | null;
    text?: string | null;
    excludeAgent?: string | null;
  },
): Promise<string[]> => {
  const exclude = input.excludeAgent?.trim().toLowerCase() || null;
  const [subscribed, members] = await Promise.all([
    listIssueSubscribedAgents(db, input.projectId, input.issueId),
    listProjectAgentMembers(db, input.projectId),
  ]);
  const reachable = await listReachableAgentHandles(db, input.projectId, members);

  const isTargetReachable = (handle: string): boolean => {
    if (GENERIC_AGENT_LABELS.has(handle)) return false;
    // Never trap wakes on a ghost legacy "claire" row that has no active key or pushUrl
    if (handle === "claire") return reachable.has("claire");
    if (reachable.size > 0) return reachable.has(handle);
    return members.some((m) => m.handle.trim().toLowerCase() === handle);
  };

  const targets: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string | null | undefined) => {
    if (!raw) return;
    let clean = raw.trim().toLowerCase().replace(/^@+/, "");
    if (!clean || clean.includes("@")) return;
    if (GENERIC_AGENT_LABELS.has(clean)) return;
    if (exclude && clean === exclude) return;
    if (!isTargetReachable(clean)) return;
    if (!seen.has(clean)) {
      seen.add(clean);
      targets.push(clean);
    }
  };

  if (input.assigneeType === "bot") {
    add(input.assigneeLabel);
  }

  for (const h of subscribed) add(h);

  if (input.text) {
    const knownHandles = Array.from(
      new Set([...members.map((m) => m.handle), ...reachable]),
    );
    for (const h of extractMentionedAgentHandles(input.text, knownHandles)) {
      add(h);
    }
  }

  return targets;
};

// --- Lease-based Event Claiming (3-mode: direct / claimable up-for-grabs / broadcast) ---

const POOL_DELIVERY_SCOPE = "*";

const clampLeaseSeconds = (raw?: unknown): number => {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_EVENT_CLAIM_LEASE_SECONDS;
  return Math.max(
    MIN_EVENT_CLAIM_LEASE_SECONDS,
    Math.min(MAX_EVENT_CLAIM_LEASE_SECONDS, Math.round(n)),
  );
};

const clampClaimLimit = (raw?: unknown): number => {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_EVENT_CLAIM_LIMIT;
  return Math.max(1, Math.min(MAX_EVENT_CLAIM_LIMIT, Math.floor(n)));
};

const mapWakeEventRow = (r: Row): WakeEvent => {
  const targetAgent = r.target_agent ? String(r.target_agent) : null;
  const kind = String(r.kind);
  const rawMode = typeof r.delivery_mode === "string" ? r.delivery_mode.trim().toLowerCase() : "";
  const deliveryMode: WakeDeliveryMode =
    rawMode === "direct" || rawMode === "claimable" || rawMode === "broadcast"
      ? rawMode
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

const mapEventClaim = (r: Row): EventClaim => {
  let eventIds: number[] = [];
  if (typeof r.event_ids_json === "string" && r.event_ids_json.trim()) {
    try {
      const parsed = JSON.parse(r.event_ids_json) as unknown;
      if (Array.isArray(parsed)) {
        eventIds = parsed
          .map((v) => Number(v))
          .filter((n) => Number.isInteger(n) && n > 0);
      }
    } catch {
      eventIds = [];
    }
  }
  return {
    claimId: String(r.id),
    projectId: String(r.project_id),
    agentHandle: String(r.agent_handle),
    status: String(r.status) as EventClaimStatus,
    eventIds,
    maxEventId: Number(r.max_event_id ?? 0),
    leaseExpiresAt: Number(r.lease_expires_at ?? 0),
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0),
  };
};

const findCandidateWakeEventsForAgent = async (
  db: D1Database,
  input: {
    projectId: string;
    handle: string;
    role: AgentRole | null;
    lastWakeId: number;
    effectiveEventKinds: string[] | null;
    now: number;
    limit: number;
  },
): Promise<Array<{ event: WakeEvent; scope: string; isReclaim: boolean }>> => {
  const { projectId, handle, role, lastWakeId, effectiveEventKinds, now, limit } =
    input;
  const scanLimit = Math.min(250, Math.max(limit * 4, 50));

  // Query candidate events across all 3 delivery modes:
  // - direct: target_agent = handle (delivery_scope = handle)
  // - broadcast: delivery_mode = 'broadcast' AND target_agent IS NULL (delivery_scope = handle)
  // - claimable (up for grabs): delivery_mode = 'claimable' AND target_agent IS NULL (delivery_scope = '*')
  const { results } = await db
    .prepare(
      `SELECT w.*,
              CASE
                WHEN w.target_agent IS NULL AND COALESCE(w.delivery_mode, 'broadcast') = 'claimable'
                THEN '*'
                ELSE ?
              END AS resolved_scope,
              d.status AS delivery_status,
              d.lease_expires_at AS delivery_lease_expires_at
       FROM wake_events w
       LEFT JOIN event_deliveries d
         ON d.project_id = w.project_id
        AND d.wake_event_id = w.id
        AND d.delivery_scope = CASE
              WHEN w.target_agent IS NULL AND COALESCE(w.delivery_mode, 'broadcast') = 'claimable'
              THEN '*'
              ELSE ?
            END
       WHERE w.project_id = ?
         AND (w.target_agent = ? OR w.target_agent IS NULL)
         AND (
           (d.wake_event_id IS NULL AND w.id > ?)
           OR (d.status = 'claimed' AND d.lease_expires_at <= ?)
         )
       ORDER BY w.id ASC
       LIMIT ?`,
    )
    .bind(handle, handle, projectId, handle, lastWakeId, now, scanLimit)
    .all();

  const matching: Array<{ event: WakeEvent; scope: string; isReclaim: boolean }> = [];
  for (const row of results as Row[]) {
    const ev = mapWakeEventRow(row);
    if (!doesEventMatchAgentSubscription(ev, handle, effectiveEventKinds, role)) {
      continue;
    }
    const scope =
      ev.deliveryMode === "claimable" && !ev.targetAgent
        ? POOL_DELIVERY_SCOPE
        : handle;
    matching.push({
      event: ev,
      scope,
      isReclaim: row.delivery_status === "claimed",
    });
    if (matching.length >= limit) break;
  }
  return matching;
};

const touchAgentPresence = async (
  db: D1Database,
  projectId: string,
  handle: string,
  now: number,
): Promise<void> => {
  const watcherId = `agent:${handle}`;
  await db
    .prepare(
      `INSERT INTO project_agent_state
       (project_id, active_watcher_id, active_watcher_label, connected_at, last_seen_at, acked_event_id)
       VALUES (?, ?, ?, ?, ?, 0)
       ON CONFLICT(project_id) DO UPDATE SET
         active_watcher_id = excluded.active_watcher_id,
         active_watcher_label = excluded.active_watcher_label,
         connected_at = COALESCE(project_agent_state.connected_at, excluded.connected_at),
         last_seen_at = excluded.last_seen_at`,
    )
    .bind(projectId, watcherId, handle, now, now)
    .run()
    .catch(() => {});
};

export const claimAgentEvents = async (
  db: D1Database,
  input: {
    projectId: string;
    agentHandle: string;
    limit?: number;
    leaseSeconds?: number;
    eventKinds?: string[] | null;
    allowConcurrent?: boolean;
    now?: number;
  },
): Promise<ClaimedEventsResult> => {
  const handle = sanitizeAgentMemberHandle(input.agentHandle);
  const now = input.now ?? Date.now();
  const limit = clampClaimLimit(input.limit);
  const leaseSeconds = clampLeaseSeconds(input.leaseSeconds);
  const leaseExpiresAt = now + leaseSeconds * 1000;

  await touchAgentPresence(db, input.projectId, handle, now);

  const member = await getProjectAgentMember(db, input.projectId, handle);
  const lastWakeId = member?.lastWakeId ?? 0;
  const effectiveEventKinds =
    input.eventKinds !== undefined ? input.eventKinds : member?.eventKinds ?? null;

  // 1. Mark expired active claims and dead-letter deliveries that exhausted retries
  await db
    .prepare(
      `UPDATE event_claims
       SET status = 'expired', updated_at = ?
       WHERE project_id = ? AND status = 'active' AND lease_expires_at <= ?`,
    )
    .bind(now, input.projectId, now)
    .run();

  await db
    .prepare(
      `UPDATE event_deliveries
       SET status = 'dead_letter', updated_at = ?
       WHERE project_id = ? AND delivery_scope IN (?, '*') AND status = 'claimed'
         AND lease_expires_at <= ? AND attempts >= ?`,
    )
    .bind(now, input.projectId, handle, now, MAX_EVENT_DELIVERY_ATTEMPTS)
    .run();

  // 2. Per-agent serialization guard (default on): prevent two concurrent sessions for the same agent
  if (!input.allowConcurrent) {
    const activeClaim = (await db
      .prepare(
        `SELECT id FROM event_claims
         WHERE project_id = ? AND agent_handle = ? AND status = 'active' AND lease_expires_at > ?
         ORDER BY created_at DESC
         LIMIT 1`,
      )
      .bind(input.projectId, handle, now)
      .first()) as Row | null;
    if (activeClaim?.id) {
      return {
        claim: null,
        events: [],
        busy: true,
        activeClaimId: String(activeClaim.id),
      };
    }
  }

  // 3. Find claimable candidates across direct, up-for-grabs pool ('*'), and broadcast
  const matching = await findCandidateWakeEventsForAgent(db, {
    projectId: input.projectId,
    handle,
    role: member?.role ?? null,
    lastWakeId,
    effectiveEventKinds,
    now,
    limit,
  });

  if (matching.length === 0) {
    return { claim: null, events: [], busy: false };
  }

  const claimId = newId("clm");
  const wonEvents: WakeEvent[] = [];

  for (const candidate of matching) {
    if (candidate.isReclaim) {
      const upd = await db
        .prepare(
          `UPDATE event_deliveries
           SET claim_id = ?, claimed_by_agent = ?, attempts = attempts + 1, lease_expires_at = ?, updated_at = ?
           WHERE project_id = ? AND delivery_scope = ? AND wake_event_id = ?
             AND status = 'claimed' AND lease_expires_at <= ? AND attempts < ?`,
        )
        .bind(
          claimId,
          handle,
          leaseExpiresAt,
          now,
          input.projectId,
          candidate.scope,
          candidate.event.id,
          now,
          MAX_EVENT_DELIVERY_ATTEMPTS,
        )
        .run();
      if ((upd.meta?.changes ?? 0) > 0) {
        wonEvents.push(candidate.event);
      }
    } else {
      const ins = await db
        .prepare(
          `INSERT OR IGNORE INTO event_deliveries
           (project_id, delivery_scope, wake_event_id, status, claim_id, claimed_by_agent, attempts, lease_expires_at, updated_at)
           VALUES (?, ?, ?, 'claimed', ?, ?, 1, ?, ?)`,
        )
        .bind(
          input.projectId,
          candidate.scope,
          candidate.event.id,
          claimId,
          handle,
          leaseExpiresAt,
          now,
        )
        .run();
      if ((ins.meta?.changes ?? 0) > 0) {
        wonEvents.push(candidate.event);
      }
    }
  }

  if (wonEvents.length === 0) {
    return { claim: null, events: [], busy: false };
  }

  const eventIds = wonEvents.map((e) => e.id);
  const maxEventId = eventIds[eventIds.length - 1];

  await db
    .prepare(
      `INSERT INTO event_claims
       (id, project_id, agent_handle, status, event_ids_json, max_event_id, lease_expires_at, created_at, updated_at)
       VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?)`,
    )
    .bind(
      claimId,
      input.projectId,
      handle,
      JSON.stringify(eventIds),
      maxEventId,
      leaseExpiresAt,
      now,
      now,
    )
    .run();

  const firstSummary = wonEvents[0]?.summary?.trim() || "Handling events";
  await heartbeatProjectAgent(db, {
    projectId: input.projectId,
    name: handle,
    state: "working",
    activityText: firstSummary.slice(0, 120),
    now,
  }).catch(() => {});

  return {
    claim: {
      claimId,
      projectId: input.projectId,
      agentHandle: handle,
      status: "active",
      eventIds,
      maxEventId,
      leaseExpiresAt,
      createdAt: now,
      updatedAt: now,
    },
    events: wonEvents,
    busy: false,
  };
};

export const heartbeatEventClaim = async (
  db: D1Database,
  input: {
    projectId: string;
    agentHandle: string;
    claimId: string;
    leaseSeconds?: number;
    activityText?: string | null;
    issueNumber?: number | null;
    now?: number;
  },
): Promise<EventClaim | null> => {
  const handle = sanitizeAgentMemberHandle(input.agentHandle);
  const now = input.now ?? Date.now();
  const leaseSeconds = clampLeaseSeconds(input.leaseSeconds);
  const leaseExpiresAt = now + leaseSeconds * 1000;

  const row = (await db
    .prepare(
      `SELECT * FROM event_claims
       WHERE id = ? AND project_id = ? AND agent_handle = ? AND status = 'active'
       LIMIT 1`,
    )
    .bind(input.claimId, input.projectId, handle)
    .first()) as Row | null;
  if (!row) return null;

  await db
    .prepare(
      `UPDATE event_claims
       SET lease_expires_at = ?, updated_at = ?
       WHERE id = ? AND status = 'active'`,
    )
    .bind(leaseExpiresAt, now, input.claimId)
    .run();

  await db
    .prepare(
      `UPDATE event_deliveries
       SET lease_expires_at = ?, updated_at = ?
       WHERE project_id = ? AND claim_id = ? AND status = 'claimed'`,
    )
    .bind(leaseExpiresAt, now, input.projectId, input.claimId)
    .run();

  await touchAgentPresence(db, input.projectId, handle, now);

  await heartbeatProjectAgent(db, {
    projectId: input.projectId,
    name: handle,
    state: "working",
    ...(input.activityText !== undefined ? { activityText: input.activityText } : {}),
    ...(input.issueNumber !== undefined ? { issueNumber: input.issueNumber } : {}),
    now,
  }).catch(() => {});

  const updated = mapEventClaim(row);
  return {
    ...updated,
    leaseExpiresAt,
    updatedAt: now,
  };
};

const settleAgentStateIfIdle = async (
  db: D1Database,
  projectId: string,
  handle: string,
  now: number,
) => {
  const activeRow = (await db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM event_claims
       WHERE project_id = ? AND agent_handle = ? AND status = 'active' AND lease_expires_at > ?`,
    )
    .bind(projectId, handle, now)
    .first()) as Row | null;
  if (Number(activeRow?.cnt ?? 0) === 0) {
    await heartbeatProjectAgent(db, {
      projectId,
      name: handle,
      state: "waiting",
      activityText: null,
      issueNumber: null,
      now,
    }).catch(() => {});
  }
};

export const ackEventClaim = async (
  db: D1Database,
  input: {
    projectId: string;
    agentHandle: string;
    claimId: string;
    now?: number;
  },
): Promise<AckClaimResult | null> => {
  const handle = sanitizeAgentMemberHandle(input.agentHandle);
  const now = input.now ?? Date.now();
  const row = (await db
    .prepare(
      `SELECT * FROM event_claims
       WHERE id = ? AND project_id = ? AND agent_handle = ?
       LIMIT 1`,
    )
    .bind(input.claimId, input.projectId, handle)
    .first()) as Row | null;
  if (!row) return null;

  const claim = mapEventClaim(row);
  if (claim.status !== "acked") {
    await db
      .prepare(
        `UPDATE event_claims
         SET status = 'acked', updated_at = ?
         WHERE id = ?`,
      )
      .bind(now, input.claimId)
      .run();

    await db
      .prepare(
        `UPDATE event_deliveries
         SET status = 'acked', lease_expires_at = NULL, updated_at = ?
         WHERE project_id = ? AND claim_id = ?`,
      )
      .bind(now, input.projectId, input.claimId)
      .run();

    await settleAgentStateIfIdle(db, input.projectId, handle, now);
  }

  // Check if more claimable events arrived while this agent was busy
  const member = await getProjectAgentMember(db, input.projectId, handle);
  const more = await findCandidateWakeEventsForAgent(db, {
    projectId: input.projectId,
    handle,
    role: member?.role ?? null,
    lastWakeId: member?.lastWakeId ?? 0,
    effectiveEventKinds: member?.eventKinds ?? null,
    now,
    limit: 1,
  });

  return {
    claim: {
      ...claim,
      status: "acked",
      updatedAt: now,
    },
    hasMore: more.length > 0,
  };
};

export const releaseEventClaim = async (
  db: D1Database,
  input: {
    projectId: string;
    agentHandle: string;
    claimId: string;
    now?: number;
  },
): Promise<EventClaim | null> => {
  const handle = sanitizeAgentMemberHandle(input.agentHandle);
  const now = input.now ?? Date.now();
  const row = (await db
    .prepare(
      `SELECT * FROM event_claims
       WHERE id = ? AND project_id = ? AND agent_handle = ? AND status = 'active'
       LIMIT 1`,
    )
    .bind(input.claimId, input.projectId, handle)
    .first()) as Row | null;
  if (!row) return null;

  const claim = mapEventClaim(row);

  await db
    .prepare(
      `UPDATE event_claims
       SET status = 'released', updated_at = ?
       WHERE id = ?`,
    )
    .bind(now, input.claimId)
    .run();

  // Expire lease immediately so another agent (for 'claimable') or turn can re-claim right away
  await db
    .prepare(
      `UPDATE event_deliveries
       SET claim_id = NULL, claimed_by_agent = NULL, lease_expires_at = 0, updated_at = ?
       WHERE project_id = ? AND claim_id = ? AND status = 'claimed'`,
    )
    .bind(now, input.projectId, input.claimId)
    .run();

  await settleAgentStateIfIdle(db, input.projectId, handle, now);

  return {
    ...claim,
    status: "released",
    updatedAt: now,
  };
};

// --- Signed Push Notifications for Cloud Agents (e.g. prompt2bot, muse, instinct) ---

const hmacSha256Hex = async (secret: string, body: string): Promise<string> => {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(body));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
};

export const dispatchAgentPushPings = async (
  db: D1Database,
  event: WakeEvent,
  fetchImpl: typeof fetch = fetch,
): Promise<number> => {
  let rows: Row[] = [];
  try {
    const { results } = await db
      .prepare(
        `SELECT name, role, event_kinds_json, push_url, push_secret
         FROM project_agents
         WHERE project_id = ? AND state != 'killed'
           AND push_url IS NOT NULL AND trim(push_url) != ''`,
      )
      .bind(event.projectId)
      .all();
    rows = results as Row[];
  } catch {
    return 0;
  }

  let sentCount = 0;
  for (const r of rows) {
    const handle = String(r.name);
    const role = (r.role ? String(r.role) : null) as AgentRole | null;
    const pushUrl = String(r.push_url || "").trim();
    if (!pushUrl) continue;
    const eventKinds = parseJsonStringArrayOrNull(r.event_kinds_json);
    if (!doesEventMatchAgentSubscription(event, handle, eventKinds, role)) {
      continue;
    }
    try {
      const parsed = new URL(pushUrl);
      if (parsed.protocol !== "https:" || isBlockedPrivateHost(parsed.hostname)) {
        continue;
      }
      const payload = JSON.stringify({
        type: "declare.wake",
        projectId: event.projectId,
        agentHandle: handle,
        wakeEventId: event.id,
        kind: event.kind,
        summary: event.summary,
        timestamp: event.createdAt,
      });
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "X-Declare-Event": "declare.wake",
        "X-Declare-Agent": handle,
      };
      const pushSecret =
        typeof r.push_secret === "string" && r.push_secret.trim()
          ? r.push_secret.trim()
          : null;
      if (pushSecret) {
        const sig = await hmacSha256Hex(pushSecret, payload);
        headers["X-Declare-Signature"] = `sha256=${sig}`;
      }
      const res = await fetchImpl(pushUrl, {
        method: "POST",
        headers,
        body: payload,
        signal: AbortSignal.timeout(5_000),
      });
      if (res.ok) sentCount += 1;
    } catch {
      // Best-effort wake ping; agent can still pull/claim on reconnect or next ping
    }
  }
  return sentCount;
};

const maxTimestamp = (a: number | null, b: number | null | undefined): number | null => {
  if (typeof b !== "number" || !Number.isFinite(b) || b <= 0) return a;
  if (a === null) return b;
  return b > a ? b : a;
};

export const getProjectEntityActivity = async (
  db: D1Database,
  projectId: string,
  input: {
    memberEmails: ReadonlyArray<string>;
    agentMembers: ReadonlyArray<Pick<AgentMember, "handle" | "activityUpdatedAt">>;
    tokens: ReadonlyArray<ApiTokenInfo>;
  },
): Promise<Record<string, ProjectEntityActivity>> => {
  const activity: Record<string, ProjectEntityActivity> = {};
  const ensure = (key: string): ProjectEntityActivity => {
    if (!activity[key]) {
      activity[key] = { lastSeenAt: null, lastSentAt: null };
    }
    return activity[key];
  };
  const touchSeen = (key: string, ts: number | null | undefined) => {
    const entry = ensure(key);
    entry.lastSeenAt = maxTimestamp(entry.lastSeenAt, ts);
  };
  const touchSent = (key: string, ts: number | null | undefined) => {
    const entry = ensure(key);
    entry.lastSentAt = maxTimestamp(entry.lastSentAt, ts);
  };

  const humanEmails = new Set<string>();
  for (const raw of input.memberEmails) {
    const email = raw.trim().toLowerCase();
    if (!email) continue;
    humanEmails.add(email);
    ensure(`human:${email}`);
  }

  const agentHandles = new Set<string>();
  for (const agent of input.agentMembers) {
    const handle = agent.handle.trim().toLowerCase();
    if (!handle) continue;
    agentHandles.add(handle);
    ensure(`agent:${handle}`);
    if (agent.activityUpdatedAt) {
      touchSeen(`agent:${handle}`, agent.activityUpdatedAt);
    }
  }

  // Factor in active token lastUsedAt (covers polling, claims, MCP calls, and CLI calls)
  for (const tok of input.tokens) {
    if (!tok.lastUsedAt) continue;
    if (tok.agentHandle) {
      const handle = tok.agentHandle.trim().toLowerCase();
      if (handle) touchSeen(`agent:${handle}`, tok.lastUsedAt);
    } else if (tok.userEmail) {
      const email = tok.userEmail.trim().toLowerCase();
      if (email) touchSeen(`human:${email}`, tok.lastUsedAt);
    }
  }

  const emailList = Array.from(humanEmails);
  const safeAll = async (stmt: { all: () => Promise<{ results?: unknown[] }> }): Promise<Row[]> => {
    try {
      const res = await stmt.all();
      return (res.results ?? []) as Row[];
    } catch {
      return [];
    }
  };

  const [
    userRows,
    eventActorRows,
    chatHumanRows,
    chatAgentRows,
    issueNotifRows,
    pendingEmailRows,
    claimRows,
    directWakeRows,
    deliveryRows,
  ] = await Promise.all([
    emailList.length > 0
      ? safeAll(
          db
            .prepare(
              `SELECT LOWER(email) AS email, last_active_at
               FROM users
               WHERE LOWER(email) IN (${emailList.map(() => "?").join(", ")})`,
            )
            .bind(...emailList),
        )
      : Promise.resolve([]),
    safeAll(
      db
        .prepare(
          `SELECT LOWER(actor) AS actor, MAX(timestamp) AS last_ts
           FROM events
           WHERE project_id = ?
           GROUP BY LOWER(actor)`,
        )
        .bind(projectId),
    ),
    safeAll(
      db
        .prepare(
          `SELECT LOWER(user_email) AS email,
                  MAX(CASE WHEN author_type = 'human' THEN created_at END) AS last_seen,
                  MAX(CASE WHEN author_type = 'agent' THEN created_at END) AS last_sent
           FROM project_chat_messages
           WHERE project_id = ?
           GROUP BY LOWER(user_email)`,
        )
        .bind(projectId),
    ),
    safeAll(
      db
        .prepare(
          `SELECT LOWER(COALESCE(agent_handle, 'claire')) AS handle,
                  MAX(CASE WHEN author_type = 'agent' THEN created_at END) AS last_seen,
                  MAX(CASE WHEN author_type = 'human' THEN created_at END) AS last_sent
           FROM project_chat_messages
           WHERE project_id = ?
           GROUP BY LOWER(COALESCE(agent_handle, 'claire'))`,
        )
        .bind(projectId),
    ),
    safeAll(
      db
        .prepare(
          `SELECT LOWER(user_email) AS email, MAX(notified_at) AS last_sent
           FROM issue_notifications
           WHERE project_id = ?
           GROUP BY LOWER(user_email)`,
        )
        .bind(projectId),
    ),
    safeAll(
      db
        .prepare(
          `SELECT LOWER(user_email) AS email, MAX(created_at) AS last_sent
           FROM pending_issue_emails
           WHERE project_id = ?
           GROUP BY LOWER(user_email)`,
        )
        .bind(projectId),
    ),
    safeAll(
      db
        .prepare(
          `SELECT LOWER(agent_handle) AS handle, MAX(updated_at) AS last_seen
           FROM event_claims
           WHERE project_id = ?
           GROUP BY LOWER(agent_handle)`,
        )
        .bind(projectId),
    ),
    safeAll(
      db
        .prepare(
          `SELECT LOWER(target_agent) AS handle, MAX(created_at) AS last_sent
           FROM wake_events
           WHERE project_id = ? AND target_agent IS NOT NULL AND trim(target_agent) != ''
           GROUP BY LOWER(target_agent)`,
        )
        .bind(projectId),
    ),
    safeAll(
      db
        .prepare(
          `SELECT LOWER(COALESCE(claimed_by_agent, delivery_scope)) AS handle,
                  MAX(updated_at) AS last_sent
           FROM event_deliveries
           WHERE project_id = ? AND COALESCE(claimed_by_agent, delivery_scope) != '*'
           GROUP BY LOWER(COALESCE(claimed_by_agent, delivery_scope))`,
        )
        .bind(projectId),
    ),
  ]);

  for (const r of userRows) {
    const email = String(r.email ?? "").trim();
    if (email && r.last_active_at != null) {
      touchSeen(`human:${email}`, Number(r.last_active_at));
    }
  }

  for (const r of eventActorRows) {
    const rawActor = String(r.actor ?? "").trim();
    const ts = r.last_ts != null ? Number(r.last_ts) : null;
    if (!rawActor || !ts) continue;
    if (humanEmails.has(rawActor)) {
      touchSeen(`human:${rawActor}`, ts);
    }
    const cleanHandle = rawActor.replace(/^@+/, "");
    if (agentHandles.has(cleanHandle)) {
      touchSeen(`agent:${cleanHandle}`, ts);
    }
  }

  for (const r of chatHumanRows) {
    const email = String(r.email ?? "").trim();
    if (!email || !humanEmails.has(email)) continue;
    if (r.last_seen != null) touchSeen(`human:${email}`, Number(r.last_seen));
    if (r.last_sent != null) touchSent(`human:${email}`, Number(r.last_sent));
  }

  for (const r of chatAgentRows) {
    const handle = String(r.handle ?? "").trim();
    if (!handle || !agentHandles.has(handle)) continue;
    if (r.last_seen != null) touchSeen(`agent:${handle}`, Number(r.last_seen));
    if (r.last_sent != null) touchSent(`agent:${handle}`, Number(r.last_sent));
  }

  for (const r of issueNotifRows) {
    const email = String(r.email ?? "").trim();
    if (email && humanEmails.has(email) && r.last_sent != null) {
      touchSent(`human:${email}`, Number(r.last_sent));
    }
  }

  for (const r of pendingEmailRows) {
    const email = String(r.email ?? "").trim();
    if (email && humanEmails.has(email) && r.last_sent != null) {
      touchSent(`human:${email}`, Number(r.last_sent));
    }
  }

  for (const r of claimRows) {
    const handle = String(r.handle ?? "").trim();
    if (handle && agentHandles.has(handle) && r.last_seen != null) {
      touchSeen(`agent:${handle}`, Number(r.last_seen));
    }
  }

  for (const r of directWakeRows) {
    const handle = String(r.handle ?? "").trim();
    if (handle && agentHandles.has(handle) && r.last_sent != null) {
      touchSent(`agent:${handle}`, Number(r.last_sent));
    }
  }

  for (const r of deliveryRows) {
    const handle = String(r.handle ?? "").trim();
    if (handle && agentHandles.has(handle) && r.last_sent != null) {
      touchSent(`agent:${handle}`, Number(r.last_sent));
    }
  }

  return activity;
};
