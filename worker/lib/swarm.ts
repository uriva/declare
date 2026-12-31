import type {
  AgentControlAction,
  AgentErrorKind,
  AgentRole,
  AgentState,
  AgentWakeMode,
  AgentWatcher,
  AgentWorkspaceMode,
  BoardMessage,
  CrossProjectLiveLine,
  Project,
  ProjectAgent,
  ProjectLiveDelta,
  WakeEvent,
} from "../../src/types";
import { buildLiveStatusLines } from "../../src/lib/runs";
import { getUserChatLiveSummary } from "./chat";
import {
  enqueueWakeEvent,
  listActiveProjectLocks,
  listActiveProjectLocksByProjectIds,
  listConnectedAgentWatchers,
} from "./controlPlane";
import {
  listAgentRuns,
  listLiveStatusIssuesByProjectIds,
  listRunningAgentRunsByProjectIds,
} from "./store";

type Row = Record<string, unknown>;

export const VALID_AGENT_ROLES: readonly AgentRole[] = [
  "coordinator",
  "ops",
  "strategist",
  "red-teamer",
  "experimenter",
  "verifier",
  "worker",
] as const;

const VALID_AGENT_ROLE_SET = new Set<string>(VALID_AGENT_ROLES);
const VALID_AGENT_STATES = new Set<string>(["waiting", "working", "stopped", "killed"]);
const VALID_WAKE_MODES = new Set<string>(["mentions", "all"]);
const VALID_ERROR_KINDS = new Set<string>(["quota", "rate_limit", "error", "timeout"]);
const VALID_CONTROL_ACTIONS = new Set<string>(["none", "cancel", "kill", "switch_model"]);
const VALID_WORKSPACE_MODES = new Set<string>(["inherit", "share"]);

const isUniqueConstraintError = (err: unknown): boolean => {
  const msg = err instanceof Error ? err.message : String(err);
  return /UNIQUE constraint failed|SQLITE_CONSTRAINT/i.test(msg);
};

const parseTimestampMs = (raw: unknown, fallback = Date.now()): number => {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return fallback;
    if (/^\d+$/.test(trimmed)) {
      const n = Number(trimmed);
      return Number.isFinite(n) ? n : fallback;
    }
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
};

const parseJsonArray = (raw: unknown, fallback: string[] = []): string[] => {
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v).trim()).filter(Boolean);
  }
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return fallback;
    return parsed.map((v) => String(v).trim()).filter(Boolean);
  } catch {
    return fallback;
  }
};

const parseJsonObject = (raw: unknown): Record<string, unknown> | null => {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
};

const isMissingColumnError = (err: unknown): boolean => {
  const msg = err instanceof Error ? err.message : String(err);
  return /no such column|has no column named/i.test(msg);
};

export const sanitizeOptionalIssueNumber = (raw: unknown): number | null => {
  if (raw == null || raw === "") return null;
  const cleaned =
    typeof raw === "string" ? raw.trim().replace(/^#/, "") : raw;
  const n = Number(cleaned);
  return Number.isInteger(n) && n > 0 ? n : null;
};

export const inferIssueNumberFromBrief = (text: string): number | null => {
  const m = text.match(/\bissue\s*(?:#|:|\s)\s*(\d+)\b/i);
  if (!m) return null;
  return sanitizeOptionalIssueNumber(m[1]);
};

export const canonicalizeSwarmAgentName = (raw: string): string => {
  const lower = raw.trim().toLowerCase();
  return lower === "coordinator" ? "claire" : lower;
};

export const sanitizeSwarmAgentName = (
  raw: unknown,
  opts?: { allowReserved?: boolean },
): string => {
  if (typeof raw !== "string") throw new Error("Agent name is required");
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[^a-z0-9]+|-+$/g, "")
    .slice(0, 40);
  if (!cleaned) {
    throw new Error("Agent name must start with a letter or digit (a-z, 0-9, -, _)");
  }
  if (cleaned === "all") {
    throw new Error('Agent name "all" is reserved');
  }
  if (
    !opts?.allowReserved &&
    (cleaned === "coordinator" ||
      cleaned.startsWith("coordinator-") ||
      cleaned === "claire" ||
      cleaned.startsWith("claire-"))
  ) {
    throw new Error(`Agent name "${cleaned}" is reserved`);
  }
  if (opts?.allowReserved && cleaned === "coordinator") {
    return "claire";
  }
  return cleaned;
};

export const sanitizeAgentRole = (raw: unknown, fallback: AgentRole = "worker"): AgentRole => {
  if (typeof raw !== "string") return fallback;
  const cleaned = raw.trim().toLowerCase();
  return VALID_AGENT_ROLE_SET.has(cleaned) ? (cleaned as AgentRole) : fallback;
};

export const sanitizeAgentState = (raw: unknown, fallback: AgentState = "waiting"): AgentState => {
  if (typeof raw !== "string") return fallback;
  const cleaned = raw.trim().toLowerCase();
  return VALID_AGENT_STATES.has(cleaned) ? (cleaned as AgentState) : fallback;
};

export const sanitizeWakeMode = (raw: unknown, fallback: AgentWakeMode = "mentions"): AgentWakeMode => {
  if (typeof raw !== "string") return fallback;
  const cleaned = raw.trim().toLowerCase();
  return VALID_WAKE_MODES.has(cleaned) ? (cleaned as AgentWakeMode) : fallback;
};

export const sanitizeErrorKind = (raw: unknown): AgentErrorKind | null => {
  if (raw == null || raw === "") return null;
  const cleaned = String(raw).trim().toLowerCase();
  return VALID_ERROR_KINDS.has(cleaned) ? (cleaned as AgentErrorKind) : null;
};

export const sanitizeControlAction = (raw: unknown): AgentControlAction => {
  const cleaned = String(raw ?? "none").trim().toLowerCase();
  if (!VALID_CONTROL_ACTIONS.has(cleaned)) {
    throw new Error("Invalid control action; expected cancel, kill, or switch_model");
  }
  return cleaned as AgentControlAction;
};

export const sanitizeWorkspaceMode = (raw: unknown): AgentWorkspaceMode => {
  const cleaned = String(raw ?? "inherit").trim().toLowerCase();
  return VALID_WORKSPACE_MODES.has(cleaned) ? (cleaned as AgentWorkspaceMode) : "inherit";
};

export const sanitizeBoardChannel = (raw: unknown): string => {
  if (typeof raw !== "string" || !raw.trim()) return "main";
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^#/, "")
    .replace(/[^a-z0-9:._/-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return cleaned || "main";
};

export const parseBoardMentions = (text: string): string[] => {
  const found = new Set<string>();
  const re = /(?:^|[^a-zA-Z0-9._-])@([a-zA-Z0-9][a-zA-Z0-9_-]{0,39}|#[a-zA-Z0-9][a-zA-Z0-9:._/-]{0,59})\b/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const token = match[1].toLowerCase();
    found.add(token);
  }
  return Array.from(found);
};

export const matchesAgentMention = (
  agentName: string,
  agentChannels: readonly string[],
  mentions: readonly string[],
): boolean => {
  const lower = agentName.toLowerCase();
  for (const m of mentions) {
    if (m === "all") return true;
    if (m.startsWith("#")) {
      const ch = m.slice(1);
      if (ch && ch !== "main" && agentChannels.includes(ch)) return true;
      continue;
    }
    if (m === lower) return true;
    // Allow @claire to wake coordinator and vice-versa
    if ((m === "claire" && lower === "coordinator") || (m === "coordinator" && lower === "claire")) {
      return true;
    }
    // Group prefix mention: @author wakes author-1, author-2, ...
    if (lower.startsWith(`${m}-`) && /^\d+$/.test(lower.slice(m.length + 1))) {
      return true;
    }
  }
  return false;
};

const mapProjectAgent = (r: Row): ProjectAgent => ({
  projectId: String(r.project_id),
  name: String(r.name),
  role: sanitizeAgentRole(r.role, "worker"),
  parentName: r.parent_name ? String(r.parent_name) : null,
  brief: r.brief ? String(r.brief) : null,
  harness: r.harness ? String(r.harness) : null,
  model: r.model ? String(r.model) : null,
  state: sanitizeAgentState(r.state, "waiting"),
  wakeMode: sanitizeWakeMode(r.wake_mode, "mentions"),
  lastReadSeq: Number(r.last_read_seq ?? 0),
  lastPostSeq: Number(r.last_post_seq ?? 0),
  lastWakeId: Number(r.last_wake_id ?? 0),
  channels: parseJsonArray(r.channels_json, ["main"]),
  workspaceMode: sanitizeWorkspaceMode(r.workspace_mode),
  workspaceBranch: r.workspace_branch ? String(r.workspace_branch) : null,
  workspacePath: r.workspace_path ? String(r.workspace_path) : null,
  activityText: r.activity_text ? String(r.activity_text) : null,
  activityUpdatedAt: r.activity_updated_at != null ? Number(r.activity_updated_at) : null,
  issueNumber: r.issue_number != null ? sanitizeOptionalIssueNumber(r.issue_number) : null,
  lastErrorKind: sanitizeErrorKind(r.last_error_kind),
  lastErrorDetail: r.last_error_detail ? String(r.last_error_detail) : null,
  quota: parseJsonObject(r.quota_json),
  desiredAction: VALID_CONTROL_ACTIONS.has(String(r.desired_action ?? "none"))
    ? (String(r.desired_action) as AgentControlAction)
    : "none",
  desiredModel: r.desired_model ? String(r.desired_model) : null,
  controlId: Number(r.control_id ?? 0),
  ackedControlId: Number(r.acked_control_id ?? 0),
  createdAt: Number(r.created_at ?? 0),
  updatedAt: Number(r.updated_at ?? 0),
});

const mapBoardMessage = (r: Row): BoardMessage => ({
  projectId: String(r.project_id),
  seq: Number(r.seq),
  channel: String(r.channel || "main"),
  agent: String(r.agent),
  text: String(r.text),
  mentions: parseJsonArray(r.mentions_json, []),
  issueNumber: r.issue_number != null ? Number(r.issue_number) : null,
  createdAt: parseTimestampMs(r.created_at),
});

const mergeCoordinatorPair = (
  a: ProjectAgent,
  b: ProjectAgent,
): ProjectAgent => {
  const [primary, secondary] =
    a.updatedAt >= b.updatedAt ? [a, b] : [b, a];
  const controlId = Math.max(primary.controlId, secondary.controlId);
  const ackedControlId = Math.max(
    primary.ackedControlId,
    secondary.ackedControlId,
  );
  const controlCleared = ackedControlId >= controlId;
  const controlSource =
    primary.controlId >= secondary.controlId ? primary : secondary;
  return {
    ...primary,
    name: "claire",
    role: "coordinator",
    harness: primary.harness ?? secondary.harness,
    model: primary.model ?? secondary.model,
    issueNumber: primary.issueNumber ?? secondary.issueNumber ?? null,
    lastReadSeq: Math.max(primary.lastReadSeq, secondary.lastReadSeq),
    lastPostSeq: Math.max(primary.lastPostSeq, secondary.lastPostSeq),
    lastWakeId: Math.max(primary.lastWakeId, secondary.lastWakeId),
    channels: Array.from(new Set([...primary.channels, ...secondary.channels])),
    controlId,
    ackedControlId,
    desiredAction: controlCleared ? "none" : controlSource.desiredAction,
    desiredModel: controlCleared ? null : controlSource.desiredModel,
    createdAt:
      primary.createdAt && secondary.createdAt
        ? Math.min(primary.createdAt, secondary.createdAt)
        : primary.createdAt || secondary.createdAt,
    updatedAt: Math.max(primary.updatedAt, secondary.updatedAt),
  };
};

/**
 * Ensures any legacy `name = 'coordinator'` row in `project_agents` is migrated/merged
 * into the single canonical `name = 'claire'` row so duplicates never accumulate.
 */
const consolidateLegacyCoordinatorRow = async (
  db: D1Database,
  projectId: string,
): Promise<ProjectAgent | null> => {
  try {
    const { results } = await db
      .prepare(
        `SELECT * FROM project_agents
         WHERE project_id = ? AND name IN ('claire', 'coordinator')`,
      )
      .bind(projectId)
      .all();
    const mapped = (results as Row[]).map(mapProjectAgent);
    const claireRow = mapped.find((a) => a.name === "claire") ?? null;
    const legacyRow = mapped.find((a) => a.name === "coordinator") ?? null;
    if (!legacyRow) return claireRow;

    if (!claireRow) {
      try {
        await db
          .prepare(
            `UPDATE project_agents
             SET name = 'claire', role = 'coordinator'
             WHERE project_id = ? AND name = 'coordinator'`,
          )
          .bind(projectId)
          .run();
        return { ...legacyRow, name: "claire", role: "coordinator" };
      } catch (err) {
        if (!isUniqueConstraintError(err)) throw err;
        // Concurrent insert created `claire`; fall through to merge + delete
      }
    }

    const currentClaire =
      claireRow ??
      (await db
        .prepare(
          "SELECT * FROM project_agents WHERE project_id = ? AND name = 'claire' LIMIT 1",
        )
        .bind(projectId)
        .first()
        .then((r) => (r ? mapProjectAgent(r as Row) : null)));
    const merged = currentClaire
      ? mergeCoordinatorPair(currentClaire, legacyRow)
      : { ...legacyRow, name: "claire", role: "coordinator" as AgentRole };

    await db
      .prepare(
        `UPDATE project_agents
         SET role = 'coordinator',
             harness = COALESCE(harness, ?),
             model = COALESCE(model, ?),
             last_read_seq = MAX(last_read_seq, ?),
             last_post_seq = MAX(last_post_seq, ?),
             last_wake_id = MAX(last_wake_id, ?),
             control_id = MAX(control_id, ?),
             acked_control_id = MAX(acked_control_id, ?),
             desired_action = ?,
             desired_model = ?,
             updated_at = MAX(updated_at, ?)
         WHERE project_id = ? AND name = 'claire'`,
      )
      .bind(
        merged.harness,
        merged.model,
        merged.lastReadSeq,
        merged.lastPostSeq,
        merged.lastWakeId,
        merged.controlId,
        merged.ackedControlId,
        merged.desiredAction,
        merged.desiredModel,
        merged.updatedAt,
        projectId,
      )
      .run();
    await db
      .prepare(
        "DELETE FROM project_agents WHERE project_id = ? AND name = 'coordinator'",
      )
      .bind(projectId)
      .run();
    return merged;
  } catch {
    return null;
  }
};

export const listProjectAgents = async (
  db: D1Database,
  projectId: string,
): Promise<ProjectAgent[]> => {
  try {
    const { results } = await db
      .prepare(
        `SELECT * FROM project_agents
         WHERE project_id = ?
         ORDER BY
           CASE WHEN name IN ('coordinator', 'claire') THEN 0 ELSE 1 END,
           CASE state WHEN 'working' THEN 0 WHEN 'waiting' THEN 1 WHEN 'stopped' THEN 2 ELSE 3 END,
           updated_at DESC`,
      )
      .bind(projectId)
      .all();
    const mapped = (results as Row[]).map(mapProjectAgent);
    let coordAgent: ProjectAgent | null = null;
    const others: ProjectAgent[] = [];
    for (const agent of mapped) {
      if (agent.name === "claire" || agent.name === "coordinator") {
        const normalized: ProjectAgent = {
          ...agent,
          name: "claire",
          role: "coordinator",
        };
        coordAgent = coordAgent
          ? mergeCoordinatorPair(coordAgent, normalized)
          : normalized;
      } else {
        others.push(agent);
      }
    }
    return coordAgent ? [coordAgent, ...others] : others;
  } catch {
    return [];
  }
};

export const listWorkingProjectAgentsByProjectIds = async (
  db: D1Database,
  projectIds: string[],
): Promise<Map<string, ProjectAgent[]>> => {
  const result = new Map<string, ProjectAgent[]>();
  if (projectIds.length === 0) return result;
  const uniqueIds = Array.from(new Set(projectIds));
  const placeholders = uniqueIds.map(() => "?").join(", ");
  try {
    const { results } = await db
      .prepare(
        `SELECT * FROM project_agents
         WHERE project_id IN (${placeholders}) AND state = 'working'
         ORDER BY updated_at DESC`,
      )
      .bind(...uniqueIds)
      .all();
    const coordByProject = new Map<string, ProjectAgent>();
    const othersByProject = new Map<string, ProjectAgent[]>();
    for (const row of (results ?? []) as Row[]) {
      const agent = mapProjectAgent(row);
      if (agent.name === "claire" || agent.name === "coordinator") {
        const normalized: ProjectAgent = {
          ...agent,
          name: "claire",
          role: "coordinator",
        };
        const existing = coordByProject.get(agent.projectId);
        coordByProject.set(
          agent.projectId,
          existing ? mergeCoordinatorPair(existing, normalized) : normalized,
        );
      } else {
        const list = othersByProject.get(agent.projectId) ?? [];
        list.push(agent);
        othersByProject.set(agent.projectId, list);
      }
    }
    for (const pid of uniqueIds) {
      const coord = coordByProject.get(pid);
      const others = othersByProject.get(pid) ?? [];
      if (coord || others.length > 0) {
        result.set(pid, coord ? [coord, ...others] : others);
      }
    }
  } catch {
    // Gracefully handle pre-migration DBs/mocks without project_agents
  }
  return result;
};

export const listCrossProjectLiveActivity = async (
  db: D1Database,
  projects: readonly Pick<Project, "id" | "slug" | "name" | "status">[],
  watcherByProject: ReadonlyMap<string, AgentWatcher>,
  now = Date.now(),
): Promise<CrossProjectLiveLine[]> => {
  const onlineActive = projects.filter(
    (p) => p.status === "active" && watcherByProject.has(p.id),
  );
  if (onlineActive.length === 0) return [];
  const onlineIds = onlineActive.map((p) => p.id);

  const [agentsByProject, locksByProject, runsByProject, issuesByProject] =
    await Promise.all([
      listWorkingProjectAgentsByProjectIds(db, onlineIds),
      listActiveProjectLocksByProjectIds(db, onlineIds, now),
      listRunningAgentRunsByProjectIds(db, onlineIds),
      listLiveStatusIssuesByProjectIds(db, onlineIds, now),
    ]);

  const lines: CrossProjectLiveLine[] = [];
  for (const project of onlineActive) {
    const agents = agentsByProject.get(project.id) ?? [];
    const locks = locksByProject.get(project.id) ?? [];
    const runs = runsByProject.get(project.id) ?? [];
    if (agents.length === 0 && locks.length === 0 && runs.length === 0) {
      continue;
    }
    const issues = issuesByProject.get(project.id) ?? [];
    const projectLines = buildLiveStatusLines({
      issues,
      runs,
      locks,
      agents,
      now,
    });
    for (const line of projectLines) {
      lines.push({
        ...line,
        id: `${project.id}:${line.id}`,
        projectId: project.id,
        projectSlug: project.slug,
        projectName: project.name,
      });
    }
  }

  lines.sort((a, b) => {
    const aHasIssue = a.issueNumber != null ? 0 : 1;
    const bHasIssue = b.issueNumber != null ? 0 : 1;
    if (aHasIssue !== bHasIssue) return aHasIssue - bHasIssue;
    if (a.startedAt !== b.startedAt) return a.startedAt - b.startedAt;
    const nameCmp = a.projectName.localeCompare(b.projectName);
    if (nameCmp !== 0) return nameCmp;
    return a.id.localeCompare(b.id);
  });

  return lines;
};

export const getProjectAgent = async (
  db: D1Database,
  projectId: string,
  name: string,
): Promise<ProjectAgent | null> => {
  try {
    const clean = canonicalizeSwarmAgentName(name);
    if (clean === "claire") {
      const { results } = await db
        .prepare(
          `SELECT * FROM project_agents
           WHERE project_id = ? AND name IN ('claire', 'coordinator')`,
        )
        .bind(projectId)
        .all();
      const mapped = (results as Row[]).map(mapProjectAgent);
      if (mapped.length === 0) return null;
      let merged: ProjectAgent = {
        ...mapped[0],
        name: "claire",
        role: "coordinator",
      };
      for (let i = 1; i < mapped.length; i++) {
        merged = mergeCoordinatorPair(merged, {
          ...mapped[i],
          name: "claire",
          role: "coordinator",
        });
      }
      return merged;
    }
    const row = (await db
      .prepare("SELECT * FROM project_agents WHERE project_id = ? AND name = ? LIMIT 1")
      .bind(projectId, clean)
      .first()) as Row | null;
    return row ? mapProjectAgent(row) : null;
  } catch {
    return null;
  }
};

export const getLatestBoardSeq = async (
  db: D1Database,
  projectId: string,
): Promise<number> => {
  try {
    const row = (await db
      .prepare("SELECT COALESCE(MAX(seq), 0) AS max_seq FROM board_messages WHERE project_id = ?")
      .bind(projectId)
      .first()) as Row | null;
    return Number(row?.max_seq ?? 0);
  } catch {
    return 0;
  }
};

export const postBoardMessage = async (
  db: D1Database,
  input: {
    projectId: string;
    agent: string;
    text: string;
    channel?: string | null;
    issueNumber?: number | null;
    park?: boolean;
    wakeMode?: AgentWakeMode;
    skipWakes?: boolean;
    now?: number;
  },
): Promise<{ message: BoardMessage; wokenAgents: string[]; wakeEvents: WakeEvent[] }> => {
  const text = input.text.trim();
  if (!text) throw new Error("Board message text is required");
  if (text.length > 16_000) {
    throw new Error("Board message exceeds 16,000 characters");
  }

  const rawAgent = input.agent.trim().slice(0, 80) || "claire";
  const agent =
    rawAgent.toLowerCase() === "coordinator" || rawAgent.toLowerCase() === "claire"
      ? "claire"
      : rawAgent;
  const agentLower = agent.toLowerCase();
  const channel = sanitizeBoardChannel(input.channel);
  const mentions = parseBoardMentions(text);
  const mentionsJson = JSON.stringify(mentions);
  const issueNumber =
    input.issueNumber != null && Number.isInteger(input.issueNumber) && input.issueNumber > 0
      ? input.issueNumber
      : null;
  const now = input.now ?? Date.now();
  const createdAtIso = new Date(now).toISOString();

  let inserted: Row | null = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      inserted = (await db
        .prepare(
          `INSERT INTO board_messages
           (project_id, seq, channel, agent, text, mentions_json, issue_number, created_at)
           VALUES (
             ?,
             (SELECT COALESCE(MAX(seq), 0) + 1 FROM board_messages WHERE project_id = ?),
             ?, ?, ?, ?, ?, ?
           )
           RETURNING *`,
        )
        .bind(
          input.projectId,
          input.projectId,
          channel,
          agent,
          text,
          mentionsJson,
          issueNumber,
          createdAtIso,
        )
        .first()) as Row | null;
      if (inserted) break;
    } catch (err) {
      if (attempt < 4 && isUniqueConstraintError(err)) continue;
      throw err;
    }
  }

  if (!inserted) {
    throw new Error("Failed to allocate board message sequence number");
  }
  const message = mapBoardMessage(inserted);

  // Update poster's last_post_seq / last_read_seq (and optionally park in one round trip)
  const wakeMode = input.wakeMode ? sanitizeWakeMode(input.wakeMode) : null;
  const posterMatchSql =
    agentLower === "claire" ? "name IN ('claire', 'coordinator')" : "name = ?";
  const posterBindArgs = agentLower === "claire" ? [input.projectId] : [input.projectId, agentLower];
  if (input.park) {
    await db
      .prepare(
        `UPDATE project_agents
         SET last_post_seq = MAX(last_post_seq, ?),
             last_read_seq = MAX(last_read_seq, ?),
             state = 'waiting',
             wake_mode = COALESCE(?, wake_mode),
             updated_at = ?
         WHERE project_id = ? AND ${posterMatchSql}`,
      )
      .bind(message.seq, message.seq, wakeMode, now, ...posterBindArgs)
      .run()
      .catch(() => {});
  } else {
    await db
      .prepare(
        `UPDATE project_agents
         SET last_post_seq = MAX(last_post_seq, ?),
             last_read_seq = MAX(last_read_seq, ?),
             updated_at = ?
         WHERE project_id = ? AND ${posterMatchSql}`,
      )
      .bind(message.seq, message.seq, now, ...posterBindArgs)
      .run()
      .catch(() => {});
  }

  const wokenAgents: string[] = [];
  const wakeEvents: WakeEvent[] = [];

  if (!input.skipWakes) {
    const agents = await listProjectAgents(db, input.projectId);
    const liveTargets = new Set<string>();

    for (const target of agents) {
      if (target.state === "killed") continue;
      if (target.name.toLowerCase() === agentLower) continue;

      const mentioned = matchesAgentMention(target.name, target.channels, mentions);
      const wantsAllInChannel =
        target.wakeMode === "all" &&
        (channel === "main" || target.channels.includes(channel));

      if (mentioned || wantsAllInChannel) {
        liveTargets.add(target.name);
      }
    }

    // If coordinator isn't registered yet in project_agents, still wake claire when @coordinator/@claire/@all mentioned
    if (
      agents.every((a) => a.name !== "coordinator" && a.name !== "claire") &&
      agentLower !== "coordinator" &&
      agentLower !== "claire" &&
      matchesAgentMention("claire", ["main"], mentions)
    ) {
      liveTargets.add("claire");
    }

    const snippet = text.replace(/\s+/g, " ").slice(0, 180);
    for (const targetName of liveTargets) {
      const wakeEvent = await enqueueWakeEvent(db, {
        projectId: input.projectId,
        kind: "board.mention",
        actor: agent,
        summary: `Board #${message.seq} (${channel}) from ${agent}: ${snippet}`,
        targetAgent: targetName,
        payload: {
          seq: message.seq,
          channel,
          from: agent,
          mentions,
          issueNumber,
          targetAgent: targetName,
        },
        now,
      });
      wokenAgents.push(targetName);
      wakeEvents.push(wakeEvent);
    }
  }

  return { message, wokenAgents, wakeEvents };
};

export const listBoardMessages = async (
  db: D1Database,
  projectId: string,
  opts?: {
    since?: number | null;
    seqs?: number[] | null;
    channel?: string | null;
    limit?: number | null;
    readerAgent?: string | null;
    now?: number;
  },
): Promise<{ messages: BoardMessage[]; latestSeq: number }> => {
  const latestSeq = await getLatestBoardSeq(db, projectId);
  const safeLimit = Math.max(1, Math.min(200, Math.floor(Number(opts?.limit ?? 50) || 50)));
  const rawChannel = opts?.channel?.trim() || null;
  const channelFilter =
    rawChannel && rawChannel !== "*" ? sanitizeBoardChannel(rawChannel) : null;

  let messages: BoardMessage[] = [];
  try {
    if (opts?.seqs && opts.seqs.length > 0) {
      const uniqueSeqs = Array.from(
        new Set(
          opts.seqs
            .map((s) => Math.floor(Number(s)))
            .filter((s) => Number.isFinite(s) && s > 0),
        ),
      ).slice(0, 100);
      if (uniqueSeqs.length > 0) {
        const placeholders = uniqueSeqs.map(() => "?").join(", ");
        const { results } = await db
          .prepare(
            `SELECT * FROM board_messages
             WHERE project_id = ? AND seq IN (${placeholders})
             ORDER BY seq ASC`,
          )
          .bind(projectId, ...uniqueSeqs)
          .all();
        messages = (results as Row[]).map(mapBoardMessage);
      }
    } else if (opts?.since != null && Number.isFinite(opts.since)) {
      const safeSince = Math.max(0, Math.floor(opts.since));
      const stmt = channelFilter
        ? db
            .prepare(
              `SELECT * FROM board_messages
               WHERE project_id = ? AND channel = ? AND seq > ?
               ORDER BY seq ASC
               LIMIT ?`,
            )
            .bind(projectId, channelFilter, safeSince, safeLimit)
        : db
            .prepare(
              `SELECT * FROM board_messages
               WHERE project_id = ? AND seq > ?
               ORDER BY seq ASC
               LIMIT ?`,
            )
            .bind(projectId, safeSince, safeLimit);
      const { results } = await stmt.all();
      messages = (results as Row[]).map(mapBoardMessage);
    } else {
      const stmt = channelFilter
        ? db
            .prepare(
              `SELECT * FROM board_messages
               WHERE project_id = ? AND channel = ?
               ORDER BY seq DESC
               LIMIT ?`,
            )
            .bind(projectId, channelFilter, safeLimit)
        : db
            .prepare(
              `SELECT * FROM board_messages
               WHERE project_id = ?
               ORDER BY seq DESC
               LIMIT ?`,
            )
            .bind(projectId, safeLimit);
      const { results } = await stmt.all();
      messages = (results as Row[]).map(mapBoardMessage).reverse();
    }
  } catch {
    return { messages: [], latestSeq };
  }

  // Auto-advance last_read_seq for the reading agent
  const rawReader = opts?.readerAgent?.trim();
  const reader = rawReader ? canonicalizeSwarmAgentName(rawReader) : "";
  if (reader) {
    const maxSeen =
      messages.length > 0
        ? Math.max(...messages.map((m) => m.seq))
        : opts?.since != null
          ? Math.max(0, Math.floor(opts.since))
          : latestSeq;
    if (maxSeen > 0) {
      if (reader === "claire") {
        await db
          .prepare(
            `UPDATE project_agents
             SET last_read_seq = MAX(last_read_seq, ?), updated_at = ?
             WHERE project_id = ? AND name IN ('claire', 'coordinator')`,
          )
          .bind(maxSeen, opts?.now ?? Date.now(), projectId)
          .run()
          .catch(() => {});
      } else {
        await db
          .prepare(
            `UPDATE project_agents
             SET last_read_seq = MAX(last_read_seq, ?), updated_at = ?
             WHERE project_id = ? AND name = ?`,
          )
          .bind(maxSeen, opts?.now ?? Date.now(), projectId, reader)
          .run()
          .catch(() => {});
      }
    }
  }

  return { messages, latestSeq };
};

export const createProjectAgents = async (
  db: D1Database,
  input: {
    projectId: string;
    name: string;
    role?: AgentRole;
    parentName?: string | null;
    brief: string;
    harness?: string | null;
    model?: string | null;
    channel?: string | null;
    channels?: string[] | null;
    workspaceMode?: AgentWorkspaceMode;
    workspaceBranch?: string | null;
    workspacePath?: string | null;
    tasks?: string[] | null;
    count?: number | null;
    forkFrom?: string | null;
    issueNumber?: number | null;
    now?: number;
  },
): Promise<{ agents: ProjectAgent[]; messages: BoardMessage[]; wakeEvents: WakeEvent[] }> => {
  const baseName = sanitizeSwarmAgentName(input.name);
  const brief = input.brief.trim();
  if (!brief) throw new Error("Worker brief is required");

  const role = sanitizeAgentRole(input.role, "worker");
  const parentName = input.parentName?.trim()
    ? canonicalizeSwarmAgentName(input.parentName)
    : "claire";
  const channel = sanitizeBoardChannel(input.channel);
  const channelSet = new Set<string>(["main", channel]);
  for (const ch of input.channels ?? []) {
    channelSet.add(sanitizeBoardChannel(ch));
  }
  const channels = Array.from(channelSet);
  const channelsJson = JSON.stringify(channels);
  const workspaceMode = sanitizeWorkspaceMode(input.workspaceMode);
  const now = input.now ?? Date.now();
  const latestSeq = await getLatestBoardSeq(db, input.projectId);

  const specs: Array<{ name: string; fullBrief: string }> = [];
  if (Array.isArray(input.tasks) && input.tasks.length > 0) {
    const cleanTasks = input.tasks.map((t) => String(t).trim()).filter(Boolean).slice(0, 12);
    cleanTasks.forEach((task, idx) => {
      specs.push({
        name: sanitizeSwarmAgentName(`${baseName}-${idx + 1}`),
        fullBrief: `${brief}\n\nAssigned slice: ${task}`,
      });
    });
  } else if (input.count && input.count > 1) {
    const n = Math.min(12, Math.floor(input.count));
    for (let i = 1; i <= n; i++) {
      specs.push({
        name: sanitizeSwarmAgentName(`${baseName}-${i}`),
        fullBrief: brief,
      });
    }
  } else {
    specs.push({ name: baseName, fullBrief: brief });
  }

  const createdAgents: ProjectAgent[] = [];
  const messages: BoardMessage[] = [];
  const wakeEvents: WakeEvent[] = [];

  const explicitIssueNumber = sanitizeOptionalIssueNumber(input.issueNumber);

  for (const spec of specs) {
    const existing = await getProjectAgent(db, input.projectId, spec.name);
    if (existing && existing.state !== "killed") {
      throw new Error(`Agent "${spec.name}" already exists (state: ${existing.state})`);
    }
    if (existing && existing.state === "killed") {
      throw new Error(`Agent name "${spec.name}" was permanently killed; choose a new name`);
    }

    const resolvedIssueNumber =
      explicitIssueNumber ?? inferIssueNumberFromBrief(spec.fullBrief);

    try {
      await db
        .prepare(
          `INSERT INTO project_agents
           (project_id, name, role, parent_name, brief, harness, model, state, wake_mode, last_read_seq, last_post_seq, last_wake_id, channels_json, workspace_mode, workspace_branch, workspace_path, issue_number, desired_action, control_id, acked_control_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'waiting', 'mentions', ?, 0, 0, ?, ?, ?, ?, ?, 'none', 0, 0, ?, ?)`,
        )
        .bind(
          input.projectId,
          spec.name,
          role,
          parentName,
          spec.fullBrief.slice(0, 4000),
          input.harness?.trim() || null,
          input.model?.trim() || null,
          latestSeq,
          channelsJson,
          workspaceMode,
          input.workspaceBranch?.trim() || null,
          input.workspacePath?.trim() || null,
          resolvedIssueNumber,
          now,
          now,
        )
        .run();
    } catch (err) {
      if (!isMissingColumnError(err)) throw err;
      await db
        .prepare(
          `INSERT INTO project_agents
           (project_id, name, role, parent_name, brief, harness, model, state, wake_mode, last_read_seq, last_post_seq, last_wake_id, channels_json, workspace_mode, workspace_branch, workspace_path, desired_action, control_id, acked_control_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'waiting', 'mentions', ?, 0, 0, ?, ?, ?, ?, 'none', 0, 0, ?, ?)`,
        )
        .bind(
          input.projectId,
          spec.name,
          role,
          parentName,
          spec.fullBrief.slice(0, 4000),
          input.harness?.trim() || null,
          input.model?.trim() || null,
          latestSeq,
          channelsJson,
          workspaceMode,
          input.workspaceBranch?.trim() || null,
          input.workspacePath?.trim() || null,
          now,
          now,
        )
        .run();
    }

    const agent = (await getProjectAgent(db, input.projectId, spec.name))!;
    createdAgents.push(agent);

    const posted = await postBoardMessage(db, {
      projectId: input.projectId,
      agent: parentName,
      channel,
      issueNumber: resolvedIssueNumber,
      text: `@${spec.name} ${spec.fullBrief}`,
      skipWakes: true,
      now,
    });
    messages.push(posted.message);

    const wakeEvent = await enqueueWakeEvent(db, {
      projectId: input.projectId,
      kind: "agent.spawned",
      actor: parentName,
      summary: `Spawned ${spec.name} (${role}): ${spec.fullBrief.replace(/\s+/g, " ").slice(0, 140)}`,
      targetAgent: spec.name,
      payload: {
        agentName: spec.name,
        role,
        parentName,
        boardSeq: posted.message.seq,
        channel,
        ...(resolvedIssueNumber != null ? { issueNumber: resolvedIssueNumber } : {}),
        workspaceMode,
        workspaceBranch: input.workspaceBranch?.trim() || null,
        workspacePath: input.workspacePath?.trim() || null,
        model: input.model?.trim() || null,
        forkFrom: input.forkFrom?.trim() || null,
        brief: spec.fullBrief,
      },
      now,
    });
    wakeEvents.push(wakeEvent);
  }

  return { agents: createdAgents, messages, wakeEvents };
};

export const heartbeatProjectAgent = async (
  db: D1Database,
  input: {
    projectId: string;
    name: string;
    role?: AgentRole;
    harness?: string | null;
    model?: string | null;
    state?: AgentState;
    activityText?: string | null;
    issueNumber?: number | null;
    lastErrorKind?: AgentErrorKind | null;
    lastErrorDetail?: string | null;
    quota?: Record<string, unknown> | null;
    workspaceBranch?: string | null;
    workspacePath?: string | null;
    ackControlId?: number | null;
    now?: number;
  },
): Promise<ProjectAgent> => {
  const name = sanitizeSwarmAgentName(input.name, { allowReserved: true });
  const now = input.now ?? Date.now();
  const existing =
    name === "claire"
      ? await consolidateLegacyCoordinatorRow(db, input.projectId)
      : await getProjectAgent(db, input.projectId, name);
  const role: AgentRole =
    existing?.role ??
    sanitizeAgentRole(
      input.role,
      name === "coordinator" || name === "claire" ? "coordinator" : "worker",
    );
  const nextState =
    input.state !== undefined
      ? sanitizeAgentState(input.state, existing?.state ?? "waiting")
      : existing?.state ?? "waiting";
  const nextHarness =
    input.harness !== undefined ? input.harness?.trim() || null : existing?.harness ?? null;
  const nextModel =
    input.model !== undefined ? input.model?.trim() || null : existing?.model ?? null;
  const nextActivity =
    input.activityText !== undefined
      ? input.activityText?.trim().slice(0, 240) || null
      : existing?.activityText ?? null;
  const nextActivityAt =
    input.activityText !== undefined
      ? nextActivity
        ? now
        : null
      : existing?.activityUpdatedAt ?? null;
  const nextIssueNumber =
    input.issueNumber !== undefined
      ? sanitizeOptionalIssueNumber(input.issueNumber)
      : nextState !== "working"
        ? null
        : existing?.issueNumber ?? null;
  const nextErrorKind =
    input.lastErrorKind !== undefined
      ? sanitizeErrorKind(input.lastErrorKind)
      : existing?.lastErrorKind ?? null;
  const nextErrorDetail =
    input.lastErrorDetail !== undefined
      ? input.lastErrorDetail?.trim().slice(0, 500) || null
      : existing?.lastErrorDetail ?? null;
  const nextQuota =
    input.quota !== undefined ? input.quota : existing?.quota ?? null;
  const nextWorkspaceBranch =
    input.workspaceBranch !== undefined
      ? input.workspaceBranch?.trim() || null
      : existing?.workspaceBranch ?? null;
  const nextWorkspacePath =
    input.workspacePath !== undefined
      ? input.workspacePath?.trim() || null
      : existing?.workspacePath ?? null;

  const existingControlId = existing?.controlId ?? 0;
  const nextAckedControlId = Math.max(
    existing?.ackedControlId ?? 0,
    Math.floor(Number(input.ackControlId ?? 0) || 0),
  );
  const nextDesiredAction: AgentControlAction =
    nextAckedControlId >= existingControlId
      ? "none"
      : existing?.desiredAction ?? "none";
  const nextDesiredModel =
    nextAckedControlId >= existingControlId
      ? null
      : existing?.desiredModel ?? null;

  try {
    await db
      .prepare(
        `INSERT INTO project_agents
         (project_id, name, role, harness, model, state, activity_text, activity_updated_at, issue_number, last_error_kind, last_error_detail, quota_json, workspace_branch, workspace_path, desired_action, desired_model, control_id, acked_control_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(project_id, name) DO UPDATE SET
           harness = excluded.harness,
           model = excluded.model,
           state = CASE WHEN project_agents.state = 'killed' AND excluded.state != 'killed' THEN 'killed' ELSE excluded.state END,
           activity_text = excluded.activity_text,
           activity_updated_at = excluded.activity_updated_at,
           issue_number = excluded.issue_number,
           last_error_kind = excluded.last_error_kind,
           last_error_detail = excluded.last_error_detail,
           quota_json = excluded.quota_json,
           workspace_branch = excluded.workspace_branch,
           workspace_path = excluded.workspace_path,
           desired_action = CASE
             WHEN MAX(project_agents.acked_control_id, excluded.acked_control_id) >= project_agents.control_id
               THEN 'none'
             ELSE project_agents.desired_action
           END,
           desired_model = CASE
             WHEN MAX(project_agents.acked_control_id, excluded.acked_control_id) >= project_agents.control_id
               THEN NULL
             ELSE project_agents.desired_model
           END,
           acked_control_id = MAX(project_agents.acked_control_id, excluded.acked_control_id),
           updated_at = excluded.updated_at`,
      )
      .bind(
        input.projectId,
        name,
        role,
        nextHarness,
        nextModel,
        nextState,
        nextActivity,
        nextActivityAt,
        nextIssueNumber,
        nextErrorKind,
        nextErrorDetail,
        nextQuota ? JSON.stringify(nextQuota) : null,
        nextWorkspaceBranch,
        nextWorkspacePath,
        nextDesiredAction,
        nextDesiredModel,
        existingControlId,
        nextAckedControlId,
        existing?.createdAt ?? now,
        now,
      )
      .run();
  } catch (err) {
    if (!isMissingColumnError(err)) throw err;
    await db
      .prepare(
        `INSERT INTO project_agents
         (project_id, name, role, harness, model, state, activity_text, activity_updated_at, last_error_kind, last_error_detail, quota_json, workspace_branch, workspace_path, desired_action, desired_model, control_id, acked_control_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(project_id, name) DO UPDATE SET
           harness = excluded.harness,
           model = excluded.model,
           state = CASE WHEN project_agents.state = 'killed' AND excluded.state != 'killed' THEN 'killed' ELSE excluded.state END,
           activity_text = excluded.activity_text,
           activity_updated_at = excluded.activity_updated_at,
           last_error_kind = excluded.last_error_kind,
           last_error_detail = excluded.last_error_detail,
           quota_json = excluded.quota_json,
           workspace_branch = excluded.workspace_branch,
           workspace_path = excluded.workspace_path,
           desired_action = CASE
             WHEN MAX(project_agents.acked_control_id, excluded.acked_control_id) >= project_agents.control_id
               THEN 'none'
             ELSE project_agents.desired_action
           END,
           desired_model = CASE
             WHEN MAX(project_agents.acked_control_id, excluded.acked_control_id) >= project_agents.control_id
               THEN NULL
             ELSE project_agents.desired_model
           END,
           acked_control_id = MAX(project_agents.acked_control_id, excluded.acked_control_id),
           updated_at = excluded.updated_at`,
      )
      .bind(
        input.projectId,
        name,
        role,
        nextHarness,
        nextModel,
        nextState,
        nextActivity,
        nextActivityAt,
        nextErrorKind,
        nextErrorDetail,
        nextQuota ? JSON.stringify(nextQuota) : null,
        nextWorkspaceBranch,
        nextWorkspacePath,
        nextDesiredAction,
        nextDesiredModel,
        existingControlId,
        nextAckedControlId,
        existing?.createdAt ?? now,
        now,
      )
      .run();
  }

  return (await getProjectAgent(db, input.projectId, name))!;
};

export const controlProjectAgent = async (
  db: D1Database,
  input: {
    projectId: string;
    name: string;
    action: AgentControlAction;
    model?: string | null;
    force?: boolean;
    actor: string;
    now?: number;
  },
): Promise<{ agent: ProjectAgent; wakeEvent: WakeEvent; controlId: number }> => {
  const name = sanitizeSwarmAgentName(input.name, { allowReserved: true });
  const action = sanitizeControlAction(input.action);
  if (action === "none") {
    throw new Error("Control action must be cancel, kill, or switch_model");
  }
  const desiredModel =
    action === "switch_model" ? input.model?.trim().slice(0, 120) || null : null;
  if (action === "switch_model" && !desiredModel) {
    throw new Error("model is required when action is switch_model");
  }

  const now = input.now ?? Date.now();
  const existing =
    name === "claire"
      ? await consolidateLegacyCoordinatorRow(db, input.projectId)
      : await getProjectAgent(db, input.projectId, name);
  const role: AgentRole =
    existing?.role ??
    (name === "coordinator" || name === "claire" ? "coordinator" : "worker");
  const nextControlId = (existing?.controlId ?? 0) + 1;
  const nextState: AgentState =
    action === "kill" && existing?.state !== "working"
      ? "killed"
      : existing?.state ?? "waiting";

  await db
    .prepare(
      `INSERT INTO project_agents
       (project_id, name, role, state, desired_action, desired_model, control_id, acked_control_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
       ON CONFLICT(project_id, name) DO UPDATE SET
         state = CASE WHEN ? = 'kill' AND project_agents.state != 'working' THEN 'killed' ELSE project_agents.state END,
         desired_action = excluded.desired_action,
         desired_model = excluded.desired_model,
         control_id = project_agents.control_id + 1,
         updated_at = excluded.updated_at`,
    )
    .bind(
      input.projectId,
      name,
      role,
      nextState,
      action,
      desiredModel,
      nextControlId,
      now,
      now,
      action,
    )
    .run();

  const updated = (await getProjectAgent(db, input.projectId, name))!;
  const effectiveControlId = updated.controlId || nextControlId;

  const summary =
    action === "switch_model"
      ? `Control: switch ${name} model to ${desiredModel}`
      : action === "kill"
        ? `Control: kill ${name}`
        : `Control: cancel ${name} active turn`;

  const wakeEvent = await enqueueWakeEvent(db, {
    projectId: input.projectId,
    kind: "agent.control",
    actor: input.actor,
    summary,
    targetAgent: name,
    payload: {
      agentName: name,
      action,
      model: desiredModel,
      force: Boolean(input.force),
      controlId: effectiveControlId,
    },
    now,
  });

  return { agent: updated, wakeEvent, controlId: effectiveControlId };
};

export const parkProjectAgent = async (
  db: D1Database,
  input: {
    projectId: string;
    name: string;
    lastReadSeq?: number | null;
    wakeMode?: AgentWakeMode;
    now?: number;
  },
): Promise<ProjectAgent> => {
  const name = sanitizeSwarmAgentName(input.name, { allowReserved: true });
  const now = input.now ?? Date.now();
  const existing =
    name === "claire"
      ? await consolidateLegacyCoordinatorRow(db, input.projectId)
      : await getProjectAgent(db, input.projectId, name);
  const role: AgentRole =
    existing?.role ??
    (name === "coordinator" || name === "claire" ? "coordinator" : "worker");
  const wakeMode = sanitizeWakeMode(input.wakeMode, existing?.wakeMode ?? "mentions");
  const safeSeq = Math.max(
    existing?.lastReadSeq ?? 0,
    Math.floor(Number(input.lastReadSeq ?? 0) || 0),
  );

  try {
    await db
      .prepare(
        `INSERT INTO project_agents
         (project_id, name, role, state, wake_mode, last_read_seq, created_at, updated_at)
         VALUES (?, ?, ?, 'waiting', ?, ?, ?, ?)
         ON CONFLICT(project_id, name) DO UPDATE SET
           state = CASE WHEN project_agents.state = 'killed' THEN 'killed' ELSE 'waiting' END,
           wake_mode = excluded.wake_mode,
           last_read_seq = MAX(project_agents.last_read_seq, excluded.last_read_seq),
           activity_text = NULL,
           issue_number = NULL,
           updated_at = excluded.updated_at`,
      )
      .bind(input.projectId, name, role, wakeMode, safeSeq, now, now)
      .run();
  } catch (err) {
    if (!isMissingColumnError(err)) throw err;
    await db
      .prepare(
        `INSERT INTO project_agents
         (project_id, name, role, state, wake_mode, last_read_seq, created_at, updated_at)
         VALUES (?, ?, ?, 'waiting', ?, ?, ?, ?)
         ON CONFLICT(project_id, name) DO UPDATE SET
           state = CASE WHEN project_agents.state = 'killed' THEN 'killed' ELSE 'waiting' END,
           wake_mode = excluded.wake_mode,
           last_read_seq = MAX(project_agents.last_read_seq, excluded.last_read_seq),
           activity_text = NULL,
           updated_at = excluded.updated_at`,
      )
      .bind(input.projectId, name, role, wakeMode, safeSeq, now, now)
      .run();
  }

  return (await getProjectAgent(db, input.projectId, name))!;
};

export const clearWorkingAgentsOnDisconnect = async (
  db: D1Database,
  projectId: string,
  now = Date.now(),
): Promise<void> => {
  try {
    await db
      .prepare(
        `UPDATE project_agents
         SET state = 'waiting', activity_text = NULL, issue_number = NULL, updated_at = ?
         WHERE project_id = ? AND state = 'working'`,
      )
      .bind(now, projectId)
      .run();
  } catch (err) {
    if (!isMissingColumnError(err)) return;
    await db
      .prepare(
        `UPDATE project_agents
         SET state = 'waiting', activity_text = NULL, updated_at = ?
         WHERE project_id = ? AND state = 'working'`,
      )
      .bind(now, projectId)
      .run()
      .catch(() => {});
  }
};

export const ackAgentWakeEvents = async (
  db: D1Database,
  projectId: string,
  agentName: string,
  eventId: number,
  now = Date.now(),
): Promise<void> => {
  const clean = canonicalizeSwarmAgentName(agentName);
  const safeId = Math.max(0, Math.floor(Number(eventId) || 0));
  if (!clean || safeId <= 0) return;
  if (clean === "claire") {
    await db
      .prepare(
        `UPDATE project_agents
         SET last_wake_id = MAX(last_wake_id, ?), updated_at = ?
         WHERE project_id = ? AND name IN ('claire', 'coordinator')`,
      )
      .bind(safeId, now, projectId)
      .run()
      .catch(() => {});
    return;
  }
  await db
    .prepare(
      `UPDATE project_agents
       SET last_wake_id = MAX(last_wake_id, ?), updated_at = ?
       WHERE project_id = ? AND name = ?`,
    )
    .bind(safeId, now, projectId, clean)
    .run()
    .catch(() => {});
};

export const getProjectLiveDelta = async (
  db: D1Database,
  projectId: string,
  opts?: {
    sinceEventId?: string | null;
    sinceBoardSeq?: number | null;
    viewerEmail?: string | null;
    now?: number;
  },
): Promise<ProjectLiveDelta> => {
  const now = opts?.now ?? Date.now();
  const [
    latestEventRow,
    latestDocRow,
    connectedWatchers,
    runs,
    locks,
    agents,
    boardResult,
    chatSummary,
  ] = await Promise.all([
    db
      .prepare(
        "SELECT id, timestamp FROM events WHERE project_id = ? ORDER BY timestamp DESC LIMIT 1",
      )
      .bind(projectId)
      .first()
      .catch(() => null) as Promise<Row | null>,
    db
      .prepare(
        "SELECT COALESCE(MAX(version), 0) AS max_ver FROM doc_versions WHERE project_id = ?",
      )
      .bind(projectId)
      .first()
      .catch(() => null) as Promise<Row | null>,
    listConnectedAgentWatchers(db, projectId, now),
    listAgentRuns(db, projectId, 12),
    listActiveProjectLocks(db, projectId, now),
    listProjectAgents(db, projectId),
    listBoardMessages(db, projectId, {
      since:
        opts?.sinceBoardSeq != null && Number.isFinite(opts.sinceBoardSeq)
          ? opts.sinceBoardSeq
          : undefined,
      limit: 50,
    }),
    opts?.viewerEmail
      ? getUserChatLiveSummary(db, projectId, opts.viewerEmail)
      : Promise.resolve({ latestChatAt: 0, unreadChatCount: 0 }),
  ]);

  return {
    latestEventId: latestEventRow?.id ? String(latestEventRow.id) : null,
    latestEventTimestamp: latestEventRow?.timestamp ? Number(latestEventRow.timestamp) : 0,
    latestVersion: Number(latestDocRow?.max_ver ?? 0),
    latestBoardSeq: boardResult.latestSeq,
    latestChatAt: chatSummary.latestChatAt,
    unreadChatCount: chatSummary.unreadChatCount,
    watcherOnline: connectedWatchers.length > 0,
    connectedWatchers,
    runs,
    locks,
    agents,
    boardMessages: boardResult.messages,
  };
};
