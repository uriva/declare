import type {
  BoardMessage,
  DocVersion,
  HighlightKind,
  Issue,
  LedgerEvent,
  MovieHighlightBeat,
  MovieHighlightMetric,
  ProjectAgent,
  ProjectMember,
  ProjectSchedule,
  ProjectStatus,
  ProjectUsageSummary,
  SharedFile,
} from "../../src/types";
import { buildProjectMediaUrl, MEDIA_MIME_TABLE } from "../../src/lib/media";
import { listProjectSchedules } from "./controlPlane";
import { listProjectSharedFiles, listSharedFilesByOwner } from "./sharedFiles";
import { listBoardMessages, listProjectAgents } from "./swarm";
import {
  getIssuesWithComments,
  listProjectMembers,
  listProjects,
} from "./store";
import { getProjectUsageSummary } from "./usage";

type Row = Record<string, unknown>;

const SENSITIVE_METADATA_KEY_RE =
  /token|secret|password|authorization|api_?key|share_?url|share_?token|cookie|session|credential|private_?key|p256dh|^hint$/i;

const SENSITIVE_STRING_PATTERNS: RegExp[] = [
  /\bdcl_[A-Za-z0-9_-]{8,}\b/g,
  /\bwhk_[A-Za-z0-9_-]{8,}\b/g,
  /\bpq1:[A-Za-z0-9+/=._:-]+/g,
  /\/m\/[A-Za-z0-9_-]{10,}/g,
];

const redactSensitiveString = (raw: string): string => {
  let out = raw;
  for (const pattern of SENSITIVE_STRING_PATTERNS) {
    out = out.replace(pattern, "[redacted]");
  }
  return out;
};

/** Recursively removes token/secret-bearing keys and token-shaped strings from metadata objects. */
export const sanitizeExportMetadata = (
  value: unknown,
): Record<string, unknown> | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;

  const walk = (node: unknown): unknown => {
    if (node === null || node === undefined) return node;
    if (typeof node === "string") return redactSensitiveString(node);
    if (typeof node !== "object") return node;
    if (Array.isArray(node)) {
      return node.map((item) => walk(item));
    }
    const clean: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
      if (SENSITIVE_METADATA_KEY_RE.test(key)) continue;
      clean[key] = walk(val);
    }
    return clean;
  };

  const result = walk(value) as Record<string, unknown>;
  return Object.keys(result).length > 0 ? result : null;
};

const safeJsonParse = <T>(raw: unknown, fallback: T): T => {
  if (!raw || typeof raw !== "string") return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
};

export interface ExportedAccountProfile {
  email: string;
  createdAt: number | null;
  lastLoginAt: number | null;
  lastActiveAt: number | null;
  plan: string;
  subscriptionStatus: string | null;
  currentPeriodStart: number | null;
  currentPeriodEnd: number | null;
}

export interface ExportedHighlight {
  id: string;
  kind: HighlightKind;
  badge: string | null;
  title: string;
  tldr: string;
  author: string;
  issueNumber: number | null;
  docVersion: number | null;
  linkUrl: string | null;
  linkLabel: string | null;
  mediaUrl: string | null;
  mediaMime: string | null;
  mediaAlt: string | null;
  eventId: string | null;
  eventIds: string[] | null;
  metric: MovieHighlightMetric | null;
  createdAt: number;
}

export interface ExportedMovieCut {
  id: string;
  subtitle: string | null;
  beats: MovieHighlightBeat[];
  generatedAt: number;
  sourceVersion: number;
  sourceEventCount: number;
  isShared: boolean;
  sharedAt: number | null;
}

export interface ExportedWebhook {
  id: string;
  name: string;
  filterCode: string | null;
  decisionPrompt: string | null;
  decisionThreshold: number | null;
  secretName: string | null;
  signatureHeader: string | null;
  createdBy: string;
  lastTriggeredAt: number | null;
  triggerCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface ExportedVaultSecretMeta {
  name: string;
  hosts: string[];
  kind: "static" | "oauth2";
  oauth: {
    provider: string | null;
    scopes: string[];
  } | null;
  createdAt: number;
  updatedAt: number;
}

export interface ExportedMediaItem {
  id: string;
  filename: string;
  mimeType: string;
  mediaKind: string;
  sizeBytes: number;
  sha256: string;
  width: number | null;
  height: number | null;
  alt: string | null;
  createdBy: string;
  createdAt: number;
  url: string;
  downloadUrl: string;
}

export interface ExportedUsageTurn {
  id: string;
  harness: string;
  model: string | null;
  threadId: string | null;
  turnId: string | null;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  costUsd: number | null;
  durationMs: number | null;
  subagentCount: number;
  createdAt: number;
}

export interface ExportedProject {
  id: string;
  slug: string;
  name: string;
  status: ProjectStatus;
  viewerRole: "admin" | "member";
  ownerEmail: string;
  repoSlug: string | null;
  maxOpenIssues: number;
  maxHumanIssues: number;
  createdAt: number;
  updatedAt: number;
  members: ProjectMember[];
  sharedFileIds: string[];
  documents: DocVersion[];
  issues: Issue[];
  highlights: ExportedHighlight[];
  movieCuts: ExportedMovieCut[];
  events: LedgerEvent[];
  schedules: ProjectSchedule[];
  webhooks: ExportedWebhook[];
  vaultSecrets: ExportedVaultSecretMeta[];
  media: ExportedMediaItem[];
  usage: {
    summary: ProjectUsageSummary;
    turns: ExportedUsageTurn[];
  };
  agents?: ProjectAgent[];
  boardMessages?: BoardMessage[];
  proactiveState?: Array<{
    kind: string;
    targetKey: string;
    lastFiredAt: string;
    cooldownUntil: string;
    fireCount: number;
  }>;
  userState: {
    issueReads: Array<{ issueId: string; lastReadAt: number }>;
    issueSnoozes: Array<{
      issueId: string;
      snoozedUntil: number;
      createdAt: number;
    }>;
  };
}

export interface AccountDataExport {
  formatVersion: 1;
  exportedAt: string;
  exportedBy: string;
  excludedNote: string;
  account: ExportedAccountProfile;
  sharedFiles: SharedFile[];
  projects: ExportedProject[];
}

export const buildAccountExportFilename = (now = Date.now()): string => {
  const isoDate = new Date(now).toISOString().slice(0, 10);
  return `declare-export-${isoDate}.json`;
};

const fetchAccountProfile = async (
  db: D1Database,
  email: string,
): Promise<ExportedAccountProfile> => {
  const row = (await db
    .prepare(
      `SELECT email, created_at, last_login_at, last_active_at, plan,
              subscription_status, current_period_start, current_period_end
       FROM users
       WHERE lower(email) = ?
       LIMIT 1`,
    )
    .bind(email)
    .first()
    .catch(() => null)) as Row | null;

  return {
    email,
    createdAt: row?.created_at != null ? Number(row.created_at) : null,
    lastLoginAt: row?.last_login_at != null ? Number(row.last_login_at) : null,
    lastActiveAt: row?.last_active_at != null ? Number(row.last_active_at) : null,
    plan: row?.plan ? String(row.plan) : "free",
    subscriptionStatus: row?.subscription_status
      ? String(row.subscription_status)
      : null,
    currentPeriodStart:
      row?.current_period_start != null
        ? Number(row.current_period_start)
        : null,
    currentPeriodEnd:
      row?.current_period_end != null ? Number(row.current_period_end) : null,
  };
};

const fetchAllDocVersions = async (
  db: D1Database,
  projectId: string,
): Promise<DocVersion[]> => {
  const { results } = await db
    .prepare(
      `SELECT id, project_id, version, content, commit_message, author, reason, issue_number, created_at
       FROM doc_versions
       WHERE project_id = ?
       ORDER BY version ASC`,
    )
    .bind(projectId)
    .all();

  return (results as Row[]).map((r) => ({
    id: String(r.id),
    projectId: String(r.project_id),
    version: Number(r.version),
    content: String(r.content),
    commitMessage: String(r.commit_message),
    author: r.author ? String(r.author) : "owner",
    reason: r.reason ? String(r.reason) : null,
    issueNumber: r.issue_number != null ? Number(r.issue_number) : null,
    createdAt: Number(r.created_at),
  }));
};

const fetchAllHighlights = async (
  db: D1Database,
  projectId: string,
): Promise<ExportedHighlight[]> => {
  try {
    const { results } = await db
      .prepare(
        `SELECT id, kind, badge, title, body, author, issue_number, doc_version,
                link_url, link_label, media_url, media_mime, media_alt,
                event_id, event_ids_json, metric_json, created_at
         FROM project_highlights
         WHERE project_id = ?
         ORDER BY created_at DESC`,
      )
      .bind(projectId)
      .all();

    return (results as Row[]).map((r) => {
      const eventIds = safeJsonParse<string[] | null>(r.event_ids_json, null);
      const metric = safeJsonParse<MovieHighlightMetric | null>(
        r.metric_json,
        null,
      );
      const title = String(r.title ?? "");
      const body = r.body ? String(r.body) : "";
      return {
        id: String(r.id),
        kind: String(r.kind || "highlight") as HighlightKind,
        badge: r.badge ? String(r.badge) : null,
        title,
        tldr: body || title,
        author: String(r.author ?? "claire"),
        issueNumber: r.issue_number != null ? Number(r.issue_number) : null,
        docVersion: r.doc_version != null ? Number(r.doc_version) : null,
        linkUrl: r.link_url ? String(r.link_url) : null,
        linkLabel: r.link_label ? String(r.link_label) : null,
        mediaUrl: r.media_url ? String(r.media_url) : null,
        mediaMime: r.media_mime ? String(r.media_mime) : null,
        mediaAlt: r.media_alt ? String(r.media_alt) : null,
        eventId: r.event_id ? String(r.event_id) : null,
        eventIds: Array.isArray(eventIds) && eventIds.length > 0 ? eventIds : null,
        metric,
        createdAt: Number(r.created_at),
      };
    });
  } catch {
    return [];
  }
};

const fetchAllMovieCuts = async (
  db: D1Database,
  projectId: string,
): Promise<ExportedMovieCut[]> => {
  try {
    const { results } = await db
      .prepare(
        `SELECT id, subtitle, beats_json, generated_at, source_version, source_event_count,
                CASE WHEN share_token IS NOT NULL THEN 1 ELSE 0 END AS is_shared,
                shared_at
         FROM project_movie_cuts
         WHERE project_id = ?
         ORDER BY generated_at DESC`,
      )
      .bind(projectId)
      .all();

    return (results as Row[]).map((r) => ({
      id: String(r.id),
      subtitle: r.subtitle ? String(r.subtitle) : null,
      beats: safeJsonParse<MovieHighlightBeat[]>(r.beats_json, []),
      generatedAt: Number(r.generated_at),
      sourceVersion: Number(r.source_version ?? 0),
      sourceEventCount: Number(r.source_event_count ?? 0),
      isShared: Number(r.is_shared ?? 0) === 1,
      sharedAt: r.shared_at != null ? Number(r.shared_at) : null,
    }));
  } catch {
    return [];
  }
};

const fetchAllEvents = async (
  db: D1Database,
  projectId: string,
): Promise<LedgerEvent[]> => {
  const { results } = await db
    .prepare(
      `SELECT id, project_id, timestamp, actor, action, summary, target_type, target_id, cause_event_id, metadata_json
       FROM events
       WHERE project_id = ?
         AND action NOT IN ('vault.proxy', 'vault.proxy_blocked')
       ORDER BY timestamp ASC`,
    )
    .bind(projectId)
    .all();

  return (results as Row[]).map((r) => {
    const rawMeta = safeJsonParse<Record<string, unknown> | null>(
      r.metadata_json,
      null,
    );
    return {
      id: String(r.id),
      projectId: String(r.project_id),
      timestamp: Number(r.timestamp),
      actor: String(r.actor),
      action: String(r.action),
      summary: redactSensitiveString(String(r.summary ?? "")),
      targetType: r.target_type ? String(r.target_type) : null,
      targetId: r.target_id ? String(r.target_id) : null,
      causeEventId: r.cause_event_id ? String(r.cause_event_id) : null,
      metadata: sanitizeExportMetadata(rawMeta),
    };
  });
};

const fetchWebhooksMetadata = async (
  db: D1Database,
  projectId: string,
): Promise<ExportedWebhook[]> => {
  try {
    const { results } = await db
      .prepare(
        `SELECT id, name, filter_code, decision_prompt, decision_threshold,
                secret_name, signature_header, created_by,
                last_triggered_at, trigger_count, created_at, updated_at
         FROM project_webhooks
         WHERE project_id = ?
         ORDER BY created_at DESC`,
      )
      .bind(projectId)
      .all();

    return (results as Row[]).map((r) => ({
      id: String(r.id),
      name: String(r.name),
      filterCode: r.filter_code ? String(r.filter_code) : null,
      decisionPrompt: r.decision_prompt ? String(r.decision_prompt) : null,
      decisionThreshold:
        r.decision_threshold === null || r.decision_threshold === undefined
          ? null
          : Number(r.decision_threshold),
      secretName: r.secret_name ? String(r.secret_name) : null,
      signatureHeader: r.signature_header ? String(r.signature_header) : null,
      createdBy: String(r.created_by ?? "owner"),
      lastTriggeredAt:
        r.last_triggered_at != null ? Number(r.last_triggered_at) : null,
      triggerCount: Number(r.trigger_count ?? 0),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    }));
  } catch {
    return [];
  }
};

const fetchVaultSecretsMetadata = async (
  db: D1Database,
  projectId: string,
): Promise<ExportedVaultSecretMeta[]> => {
  try {
    const { results } = await db
      .prepare(
        `SELECT name, hosts_json, secret_kind, oauth_meta_json, created_at, updated_at
         FROM project_secrets
         WHERE project_id = ?
         ORDER BY name ASC`,
      )
      .bind(projectId)
      .all();

    return (results as Row[]).map((r) => {
      const kind =
        String(r.secret_kind ?? "static") === "oauth2" ? "oauth2" : "static";
      const rawOAuth =
        kind === "oauth2"
          ? safeJsonParse<{ provider?: unknown; scopes?: unknown } | null>(
              r.oauth_meta_json,
              null,
            )
          : null;
      return {
        name: String(r.name),
        hosts: safeJsonParse<string[]>(r.hosts_json, []),
        kind,
        oauth:
          kind === "oauth2"
            ? {
                provider:
                  typeof rawOAuth?.provider === "string"
                    ? rawOAuth.provider
                    : null,
                scopes: Array.isArray(rawOAuth?.scopes)
                  ? rawOAuth.scopes.map(String)
                  : [],
              }
            : null,
        createdAt: Number(r.created_at),
        updatedAt: Number(r.updated_at),
      };
    });
  } catch {
    return [];
  }
};

const fetchAllMediaMetadata = async (
  db: D1Database,
  projectId: string,
): Promise<ExportedMediaItem[]> => {
  try {
    const { results } = await db
      .prepare(
        `SELECT id, filename, mime_type, media_kind, size_bytes, sha256,
                width, height, alt, created_by, created_at
         FROM project_media
         WHERE project_id = ?
         ORDER BY created_at DESC`,
      )
      .bind(projectId)
      .all();

    return (results as Row[]).map((r) => {
      const id = String(r.id);
      const mimeType = String(r.mime_type);
      const ext = MEDIA_MIME_TABLE[mimeType]?.ext ?? "bin";
      const url = buildProjectMediaUrl(projectId, id, ext);
      return {
        id,
        filename: String(r.filename),
        mimeType,
        mediaKind: String(r.media_kind),
        sizeBytes: Number(r.size_bytes ?? 0),
        sha256: String(r.sha256 ?? ""),
        width: r.width != null ? Number(r.width) : null,
        height: r.height != null ? Number(r.height) : null,
        alt: r.alt ? String(r.alt) : null,
        createdBy: String(r.created_by ?? "owner"),
        createdAt: Number(r.created_at),
        url,
        downloadUrl: `${url}?download=1`,
      };
    });
  } catch {
    return [];
  }
};

const fetchAllUsageTurns = async (
  db: D1Database,
  projectId: string,
): Promise<ExportedUsageTurn[]> => {
  try {
    let results: Row[] = [];
    try {
      const q = await db
        .prepare(
          `SELECT id, harness, model, thread_id, turn_id, input_tokens,
                  cache_read_tokens, cache_write_tokens, output_tokens,
                  cost_usd, duration_ms, subagent_count, created_at
           FROM project_usage
           WHERE project_id = ?
           ORDER BY created_at ASC`,
        )
        .bind(projectId)
        .all();
      results = q.results as Row[];
    } catch {
      const q = await db
        .prepare(
          `SELECT id, harness, model, thread_id, input_tokens,
                  cache_read_tokens, cache_write_tokens, output_tokens,
                  cost_usd, duration_ms, subagent_count, created_at
           FROM project_usage
           WHERE project_id = ?
           ORDER BY created_at ASC`,
        )
        .bind(projectId)
        .all();
      results = q.results as Row[];
    }

    return results.map((r) => ({
      id: String(r.id),
      harness: String(r.harness ?? "unknown"),
      model: r.model ? String(r.model) : null,
      threadId: r.thread_id ? String(r.thread_id) : null,
      turnId: r.turn_id ? String(r.turn_id) : null,
      inputTokens: Number(r.input_tokens ?? 0),
      cacheReadTokens: Number(r.cache_read_tokens ?? 0),
      cacheWriteTokens: Number(r.cache_write_tokens ?? 0),
      outputTokens: Number(r.output_tokens ?? 0),
      costUsd: r.cost_usd != null ? Number(r.cost_usd) : null,
      durationMs: r.duration_ms != null ? Number(r.duration_ms) : null,
      subagentCount: Number(r.subagent_count ?? 0),
      createdAt: Number(r.created_at),
    }));
  } catch {
    return [];
  }
};

const fetchUserProjectState = async (
  db: D1Database,
  projectId: string,
  userEmail: string,
): Promise<ExportedProject["userState"]> => {
  const [readsRes, snoozesRes] = await Promise.all([
    db
      .prepare(
        `SELECT issue_id, last_read_at
         FROM issue_reads
         WHERE project_id = ? AND lower(user_email) = ?
         ORDER BY last_read_at DESC`,
      )
      .bind(projectId, userEmail)
      .all()
      .catch(() => ({ results: [] as Row[] })),
    db
      .prepare(
        `SELECT issue_id, snoozed_until, created_at
         FROM issue_snoozes
         WHERE project_id = ? AND lower(user_email) = ?
         ORDER BY snoozed_until ASC`,
      )
      .bind(projectId, userEmail)
      .all()
      .catch(() => ({ results: [] as Row[] })),
  ]);

  return {
    issueReads: (readsRes.results as Row[]).map((r) => ({
      issueId: String(r.issue_id),
      lastReadAt: Number(r.last_read_at),
    })),
    issueSnoozes: (snoozesRes.results as Row[]).map((r) => ({
      issueId: String(r.issue_id),
      snoozedUntil: Number(r.snoozed_until),
      createdAt: Number(r.created_at),
    })),
  };
};

const fetchProactiveState = async (
  db: D1Database,
  projectId: string,
): Promise<NonNullable<ExportedProject["proactiveState"]>> => {
  try {
    const { results } = await db
      .prepare(
        `SELECT kind, target_key, last_fired_at, cooldown_until, fire_count
         FROM proactive_state
         WHERE project_id = ?
         ORDER BY last_fired_at DESC`,
      )
      .bind(projectId)
      .all();
    return (results as Row[]).map((r) => ({
      kind: String(r.kind),
      targetKey: String(r.target_key),
      lastFiredAt: String(r.last_fired_at),
      cooldownUntil: String(r.cooldown_until),
      fireCount: Number(r.fire_count ?? 1),
    }));
  } catch {
    return [];
  }
};

export const exportAccountData = async (
  db: D1Database,
  userEmail: string,
  now = Date.now(),
): Promise<AccountDataExport> => {
  const normalizedEmail = userEmail.trim().toLowerCase();
  const [account, sharedFiles, projects] = await Promise.all([
    fetchAccountProfile(db, normalizedEmail),
    listSharedFilesByOwner(db, normalizedEmail),
    listProjects(db, normalizedEmail),
  ]);

  const exportedProjects: ExportedProject[] = [];
  for (const project of projects) {
    const [
      members,
      connectedSharedFiles,
      documents,
      issues,
      highlights,
      movieCuts,
      events,
      schedules,
      webhooks,
      vaultSecrets,
      media,
      usageSummary,
      usageTurns,
      agents,
      boardResult,
      proactiveState,
      userState,
    ] = await Promise.all([
      listProjectMembers(db, project.id),
      listProjectSharedFiles(db, project.id),
      fetchAllDocVersions(db, project.id),
      getIssuesWithComments(db, project.id, normalizedEmail),
      fetchAllHighlights(db, project.id),
      fetchAllMovieCuts(db, project.id),
      fetchAllEvents(db, project.id),
      listProjectSchedules(db, project.id).catch(() => []),
      fetchWebhooksMetadata(db, project.id),
      fetchVaultSecretsMetadata(db, project.id),
      fetchAllMediaMetadata(db, project.id),
      getProjectUsageSummary(db, project.id, now),
      fetchAllUsageTurns(db, project.id),
      listProjectAgents(db, project.id).catch(() => []),
      listBoardMessages(db, project.id, { limit: 200 }).catch(() => ({
        messages: [] as BoardMessage[],
        latestSeq: 0,
      })),
      fetchProactiveState(db, project.id),
      fetchUserProjectState(db, project.id, normalizedEmail),
    ]);

    exportedProjects.push({
      id: project.id,
      slug: project.slug,
      name: project.name,
      status: project.status,
      viewerRole: project.viewerRole,
      ownerEmail: project.ownerEmail,
      repoSlug: project.repoSlug,
      maxOpenIssues: project.maxOpenIssues,
      maxHumanIssues: project.maxHumanIssues,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
      members,
      sharedFileIds: connectedSharedFiles.map((sf) => sf.id),
      documents,
      issues,
      highlights,
      movieCuts,
      events,
      schedules,
      webhooks,
      vaultSecrets,
      media,
      usage: {
        summary: usageSummary,
        turns: usageTurns,
      },
      ...(agents.length > 0 ? { agents } : {}),
      ...(boardResult.messages.length > 0 ? { boardMessages: boardResult.messages } : {}),
      ...(proactiveState.length > 0 ? { proactiveState } : {}),
      userState,
    });
  }

  return {
    formatVersion: 1,
    exportedAt: new Date(now).toISOString(),
    exportedBy: normalizedEmail,
    excludedNote:
      "API tokens, session tokens, login codes, Vault secret values and hints, OAuth tokens and client secrets, webhook tokens, public movie share tokens, and push notification keys are excluded from this export.",
    account,
    sharedFiles,
    projects: exportedProjects,
  };
};
