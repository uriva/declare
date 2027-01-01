import type {
  AgentRun,
  AssignedIssueSummary,
  AssigneeType,
  DocVersion,
  ExperimentBaseline,
  ExperimentBlastRadius,
  ExperimentSpec,
  ExperimentVerdict,
  HighlightFeedItem,
  HighlightKind,
  Issue,
  IssueComment,
  IssueKind,
  IssueStatus,
  LedgerEvent,
  MovieHighlightBeat,
  MovieHighlightBeatKind,
  MovieHighlightMetric,
  Project,
  ProjectHighlight,
  ProjectMember,
  ProjectMemberRole,
  ProjectMovieHighlights,
  ProjectStatus,
  ProjectSummary,
  PublicMovieDiffEntry,
  PublicMoviePayload,
  VaultAccessLog,
  VaultAccessLogAction,
  VaultSecret,
  VaultSecretOAuthInfo,
} from "../../src/types";
import {
  isPaidPlanId,
  resolveEffectivePlanId,
  type PlanId,
} from "../../src/lib/pricing";
import { parseDocGraph } from "../../src/lib/docGraph";
import {
  extractDocumentWidgetCodes,
  parseWidgetBlock,
  type WidgetMetricData,
} from "../../src/lib/widgetSpec";
import { computeIssueUnread } from "../../src/lib/unread";
import { CLAIRE_RUN_STALE_MS, WORKER_RUN_STALE_MS } from "../../src/lib/runs";
import { formatUserHandle, isAgentAuthor } from "../../src/lib/format";
import {
  clampTweetText,
  dedupeAndSortHighlightFeedItems,
  HIGHLIGHT_KIND_LABELS,
  mapExplicitHighlightToFeedItem,
  mapMovieBeatToFeedItem,
  sanitizeHighlightKind,
  sanitizeHighlightMetric,
  stripMarkdownToPlainTweet,
} from "../../src/lib/highlightsFeed";
import { sanitizeTagColor, sanitizeTagLabel } from "../../src/lib/issueTag";
import {
  parseStoredIssueActions,
  sanitizeIssueActions,
} from "../../src/lib/issueActions";
import {
  parseStoredIssueVaultRequests,
  sanitizeIssueVaultRequests,
} from "../../src/lib/vaultRequests";
import { normalizeWidgetData } from "../../src/lib/widgetSpec";
import {
  decryptSecretValue,
  encryptSecretValue,
  maskSecretValue,
  newId,
  randomToken,
  sha256Hex,
  timingSafeEqual,
} from "./crypto";
import { compactDiffLines, summarizeDiff } from "./diff";

type Row = Record<string, unknown>;

const DEFAULT_OWNER_EMAIL = "owner@localhost";

export const resolveProjectCoordinatorEmail = (
  project: Pick<Project, "ownerEmail" | "coordinatorEmail">,
): string => {
  const explicit = project.coordinatorEmail?.trim().toLowerCase();
  if (explicit) return explicit;
  return project.ownerEmail.trim().toLowerCase();
};

const mapProject = (r: Row): Project => ({
  id: String(r.id),
  slug: String(r.slug),
  name: String(r.name),
  ownerEmail: r.owner_email ? String(r.owner_email) : DEFAULT_OWNER_EMAIL,
  coordinatorEmail: r.coordinator_email
    ? String(r.coordinator_email).trim().toLowerCase()
    : null,
  status: String(r.status) as ProjectStatus,
  repoSlug: r.repo_slug ? String(r.repo_slug) : null,
  githubWebhookSecret: String(r.github_webhook_secret),
  claireBotId: r.claire_bot_id ? String(r.claire_bot_id) : null,
  claireChatLink: r.claire_chat_link ? String(r.claire_chat_link) : null,
  claireConversationsLink: r.claire_conversations_link
    ? String(r.claire_conversations_link)
    : null,
  claireViewChatGroupId: r.claire_view_chat_group_id
    ? String(r.claire_view_chat_group_id)
    : null,
  maxOpenIssues: Number(r.max_open_issues),
  maxHumanIssues: Number(r.max_human_issues),
  createdAt: Number(r.created_at),
  updatedAt: Number(r.updated_at),
});

const mapDocVersion = (r: Row): DocVersion => ({
  id: String(r.id),
  projectId: String(r.project_id),
  version: Number(r.version),
  content: String(r.content),
  commitMessage: String(r.commit_message),
  author: r.author ? String(r.author) : "owner",
  reason: r.reason ? String(r.reason) : null,
  issueNumber: r.issue_number != null ? Number(r.issue_number) : null,
  createdAt: Number(r.created_at),
});

const parseStoredExperimentSpec = (raw: unknown): ExperimentSpec | null => {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || typeof parsed.hypothesis !== "string") {
      return null;
    }
    return parsed as unknown as ExperimentSpec;
  } catch {
    return null;
  }
};

export const sanitizeExperimentSpec = (
  raw: unknown,
  now = Date.now(),
): ExperimentSpec => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(
      "Experiment issues require an experiment object ({ hypothesis, lever, cheapestTest, winCriteria, killCriteria, evalAt }).",
    );
  }
  const rec = raw as Record<string, unknown>;
  const hypothesis = typeof rec.hypothesis === "string" ? rec.hypothesis.trim().slice(0, 600) : "";
  const lever = typeof rec.lever === "string" ? rec.lever.trim().slice(0, 80) : "";
  const cheapestTest =
    typeof rec.cheapestTest === "string" ? rec.cheapestTest.trim().slice(0, 600) : "";
  const winCriteria =
    typeof rec.winCriteria === "string" ? rec.winCriteria.trim().slice(0, 400) : "";
  const killCriteria =
    typeof rec.killCriteria === "string" ? rec.killCriteria.trim().slice(0, 400) : "";

  if (!hypothesis) throw new Error("experiment.hypothesis is required");
  if (!lever) throw new Error("experiment.lever is required");
  if (!cheapestTest) throw new Error("experiment.cheapestTest is required");
  if (!winCriteria) throw new Error("experiment.winCriteria is required");
  if (!killCriteria) throw new Error("experiment.killCriteria is required");

  let evalAt: number | null = null;
  if (typeof rec.evalAt === "number" && Number.isFinite(rec.evalAt)) {
    evalAt = Math.floor(rec.evalAt);
  } else if (typeof rec.evalAt === "string" && rec.evalAt.trim()) {
    const parsed = /^\d+$/.test(rec.evalAt.trim())
      ? Number(rec.evalAt.trim())
      : Date.parse(rec.evalAt.trim());
    if (Number.isFinite(parsed)) evalAt = Math.floor(parsed);
  } else if (typeof rec.evalDays === "number" && Number.isFinite(rec.evalDays) && rec.evalDays > 0) {
    evalAt = now + Math.round(Math.min(30, Math.max(0.05, rec.evalDays)) * 24 * 3600_000);
  }
  if (evalAt == null || evalAt <= now) {
    throw new Error("experiment.evalAt must be a valid future timestamp (or positive evalDays)");
  }

  const rawBlast = String(rec.blastRadius ?? "gated").trim().toLowerCase();
  const blastRadius: ExperimentBlastRadius = rawBlast === "auto" ? "auto" : "gated";
  const rawVerdict = String(rec.verdict ?? "running").trim().toLowerCase();
  const verdict: ExperimentVerdict =
    rawVerdict === "scale" || rawVerdict === "pivot" || rawVerdict === "kill"
      ? rawVerdict
      : "running";

  const bottleneckRef =
    typeof rec.bottleneckRef === "string" && rec.bottleneckRef.trim()
      ? rec.bottleneckRef.trim().slice(0, 160)
      : null;
  const learning =
    typeof rec.learning === "string" && rec.learning.trim()
      ? rec.learning.trim().slice(0, 800)
      : null;

  let baseline: ExperimentBaseline | null = null;
  if (rec.baseline && typeof rec.baseline === "object" && !Array.isArray(rec.baseline)) {
    const b = rec.baseline as Record<string, unknown>;
    if (b.value !== undefined && b.value !== null && String(b.value).trim() !== "") {
      baseline = {
        widget: typeof b.widget === "string" && b.widget.trim() ? b.widget.trim().slice(0, 120) : null,
        value: typeof b.value === "number" ? b.value : String(b.value).trim().slice(0, 120),
        numericValue:
          typeof b.numericValue === "number" && Number.isFinite(b.numericValue)
            ? b.numericValue
            : typeof b.value === "number" && Number.isFinite(b.value)
              ? b.value
              : null,
        capturedAt:
          typeof b.capturedAt === "number" && Number.isFinite(b.capturedAt)
            ? Math.floor(b.capturedAt)
            : now,
      };
    }
  }

  return {
    hypothesis,
    lever,
    bottleneckRef,
    blastRadius,
    cheapestTest,
    baseline,
    winCriteria,
    killCriteria,
    evalAt,
    verdict,
    learning,
    verdictAt:
      typeof rec.verdictAt === "number" && Number.isFinite(rec.verdictAt)
        ? Math.floor(rec.verdictAt)
        : null,
  };
};

export const autoSnapshotExperimentBaseline = async (
  db: D1Database,
  projectId: string,
  latestDocContent: string | null,
  experiment: ExperimentSpec,
  preferredWidgetTitle?: string | null,
  now = Date.now(),
): Promise<ExperimentBaseline | null> => {
  if (experiment.baseline) return experiment.baseline;
  if (!latestDocContent) return null;

  const graph = parseDocGraph(latestDocContent);
  const homeCodes = extractDocumentWidgetCodes(graph.homePage?.rawMarkdown ?? latestDocContent);
  const allCodes = homeCodes.length > 0 ? homeCodes : extractDocumentWidgetCodes(latestDocContent);
  if (allCodes.length === 0) return null;

  const cacheByHash = new Map<string, WidgetMetricData>();
  try {
    const { results } = await db
      .prepare("SELECT code_hash, result_json FROM widget_cache WHERE project_id = ?")
      .bind(projectId)
      .all();
    for (const raw of results as Row[]) {
      if (typeof raw.code_hash !== "string" || typeof raw.result_json !== "string") continue;
      try {
        cacheByHash.set(raw.code_hash, JSON.parse(raw.result_json) as WidgetMetricData);
      } catch {
        // ignore invalid json
      }
    }
  } catch {
    return null;
  }

  const targetQuery = (preferredWidgetTitle || experiment.bottleneckRef || "").trim().toLowerCase();
  let fallback: ExperimentBaseline | null = null;

  for (const rawCode of allCodes) {
    const normalized = rawCode.replace(/\r\n/g, "\n").trim();
    if (!normalized) continue;
    const parsed = parseWidgetBlock(normalized);
    const title =
      (parsed.kind === "static" ? parsed.data.title : parsed.directives.title) ?? null;
    let data: WidgetMetricData | null = null;
    if (parsed.kind === "static") {
      data = parsed.data;
    } else {
      const hash = await sha256Hex(normalized);
      data = cacheByHash.get(hash) ?? null;
    }
    if (!data) continue;
    const resolvedTitle = (title || data.title || "Home metric").trim();
    const numericMatch = String(data.value ?? "").replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
    const numericValue =
      typeof data.current === "number" && Number.isFinite(data.current)
        ? data.current
        : numericMatch
          ? Number(numericMatch[0])
          : null;
    const snapshot: ExperimentBaseline = {
      widget: resolvedTitle,
      value: data.value,
      numericValue: numericValue != null && Number.isFinite(numericValue) ? numericValue : null,
      capturedAt: now,
    };
    if (!fallback) fallback = snapshot;
    if (targetQuery && resolvedTitle.toLowerCase().includes(targetQuery)) {
      return snapshot;
    }
  }

  return fallback;
};

const mapIssue = (r: Row): Issue => {
  const experiment = parseStoredExperimentSpec(r.experiment_json);
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    number: Number(r.number),
    title: String(r.title),
    body: String(r.body),
    kind: String(r.kind) as IssueKind,
    tagLabel: r.tag_label ? String(r.tag_label) : null,
    tagColor: r.tag_color ? String(r.tag_color) : null,
    status: String(r.status) as IssueStatus,
    assigneeType: String(r.assignee_type) as AssigneeType,
    assigneeLabel: String(r.assignee_label),
    workerBotId: r.worker_bot_id ? String(r.worker_bot_id) : null,
    workerConversationsLink: r.worker_conversations_link
      ? String(r.worker_conversations_link)
      : null,
    parentIssueId: r.parent_issue_id ? String(r.parent_issue_id) : null,
    docExcerpt: r.doc_excerpt ? String(r.doc_excerpt) : null,
    proposedDocEdit: r.proposed_doc_edit ? String(r.proposed_doc_edit) : null,
    actions: parseStoredIssueActions(r.actions_json),
    vaultRequests: parseStoredIssueVaultRequests(r.vault_requests_json),
    closureReceipt: r.closure_receipt ? String(r.closure_receipt) : null,
    lastCheckedAt: r.last_checked_at ? Number(r.last_checked_at) : null,
    nextWakeAt: r.next_wake_at ? Number(r.next_wake_at) : null,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    closedAt: r.closed_at ? Number(r.closed_at) : null,
    author: r.author ? String(r.author) : null,
    authorModel: r.author_model ? String(r.author_model) : null,
    authorTurnId: r.author_turn_id ? String(r.author_turn_id) : null,
    ...(experiment ? { experiment } : {}),
  };
};

const mapComment = (r: Row): IssueComment => ({
  id: String(r.id),
  issueId: String(r.issue_id),
  projectId: String(r.project_id),
  author: String(r.author),
  body: String(r.body),
  receipt: r.receipt ? String(r.receipt) : null,
  proposedDocEdit: r.proposed_doc_edit ? String(r.proposed_doc_edit) : null,
  actions: parseStoredIssueActions(r.actions_json),
  vaultRequests: parseStoredIssueVaultRequests(r.vault_requests_json),
  model: r.model ? String(r.model) : null,
  turnId: r.turn_id ? String(r.turn_id) : null,
  createdAt: Number(r.created_at),
});

const mapEvent = (r: Row): LedgerEvent => ({
  id: String(r.id),
  projectId: String(r.project_id),
  timestamp: Number(r.timestamp),
  actor: String(r.actor),
  action: String(r.action),
  summary: String(r.summary),
  targetType: r.target_type ? String(r.target_type) : null,
  targetId: r.target_id ? String(r.target_id) : null,
  causeEventId: r.cause_event_id ? String(r.cause_event_id) : null,
  metadata: r.metadata_json
    ? (JSON.parse(String(r.metadata_json)) as Record<string, unknown>)
    : null,
});

export const appendEvent = async (
  db: D1Database,
  input: {
    id?: string;
    projectId: string;
    actor: string;
    action: string;
    summary: string;
    targetType?: string | null;
    targetId?: string | null;
    causeEventId?: string | null;
    metadata?: Record<string, unknown> | null;
  },
): Promise<LedgerEvent> => {
  const id = input.id?.trim() || newId("evt");
  const timestamp = Date.now();
  const metadataJson = input.metadata ? JSON.stringify(input.metadata) : null;
  await db
    .prepare(
      `INSERT INTO events
       (id, project_id, timestamp, actor, action, summary, target_type, target_id, cause_event_id, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      input.projectId,
      timestamp,
      input.actor,
      input.action,
      input.summary,
      input.targetType ?? null,
      input.targetId ?? null,
      input.causeEventId ?? null,
      metadataJson,
    )
    .run();

  return {
    id,
    projectId: input.projectId,
    timestamp,
    actor: input.actor,
    action: input.action,
    summary: input.summary,
    targetType: input.targetType ?? null,
    targetId: input.targetId ?? null,
    causeEventId: input.causeEventId ?? null,
    metadata: input.metadata ?? null,
  };
};

export const slugify = (name: string): string =>
  name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "project";

export const EMAIL_AWAY_THRESHOLD_MS = 5 * 60 * 1000;

export const isUserRecentlyActive = (
  lastActiveAt: number | null | undefined,
  now = Date.now(),
  thresholdMs = EMAIL_AWAY_THRESHOLD_MS,
): boolean => {
  if (lastActiveAt == null || !Number.isFinite(lastActiveAt) || lastActiveAt <= 0) {
    return false;
  }
  return now - lastActiveAt < thresholdMs;
};

export interface PendingIssueEmail {
  userEmail: string;
  issueId: string;
  projectId: string;
  commentId: string | null;
  reason: string;
  baseUrl: string;
  causeEventId: string | null;
  createdAt: number;
}

export const recordUserLogin = async (
  db: D1Database,
  email: string,
): Promise<{ isNewUser: boolean }> => {
  const normalized = email.trim().toLowerCase();
  const now = Date.now();
  const inserted = await db
    .prepare(
      "INSERT OR IGNORE INTO users (email, created_at, last_login_at, last_active_at) VALUES (?, ?, ?, ?)",
    )
    .bind(normalized, now, now, now)
    .run();
  const isNewUser = (inserted.meta?.changes ?? 0) > 0;
  if (!isNewUser) {
    await db
      .prepare(
        "UPDATE users SET last_login_at = ?, last_active_at = ? WHERE email = ?",
      )
      .bind(now, now, normalized)
      .run();
  }
  return { isNewUser };
};

export const recordUserPresence = async (
  db: D1Database,
  email: string,
  now = Date.now(),
): Promise<void> => {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return;
  await db
    .prepare(
      `INSERT INTO users (email, created_at, last_login_at, last_active_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(email) DO UPDATE SET last_active_at = excluded.last_active_at`,
    )
    .bind(normalized, now, now, now)
    .run();
};

export const getUserLastActiveAt = async (
  db: D1Database,
  email: string,
): Promise<number | null> => {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;
  const row = await db
    .prepare("SELECT last_active_at FROM users WHERE email = ? LIMIT 1")
    .bind(normalized)
    .first();
  if (!row) return null;
  const raw = (row as Row).last_active_at;
  return raw == null ? null : Number(raw);
};

export const enqueuePendingIssueEmail = async (
  db: D1Database,
  input: PendingIssueEmail,
): Promise<void> => {
  const normalized = input.userEmail.trim().toLowerCase();
  await db
    .prepare(
      `INSERT INTO pending_issue_emails
        (user_email, issue_id, project_id, comment_id, reason, base_url, cause_event_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_email, issue_id) DO UPDATE SET
         comment_id = excluded.comment_id,
         reason = excluded.reason,
         base_url = excluded.base_url,
         cause_event_id = excluded.cause_event_id,
         created_at = excluded.created_at`,
    )
    .bind(
      normalized,
      input.issueId,
      input.projectId,
      input.commentId,
      input.reason,
      input.baseUrl,
      input.causeEventId,
      input.createdAt,
    )
    .run();
};

export const deletePendingIssueEmail = async (
  db: D1Database,
  userEmail: string,
  issueId: string,
): Promise<void> => {
  const normalized = userEmail.trim().toLowerCase();
  await db
    .prepare(
      "DELETE FROM pending_issue_emails WHERE user_email = ? AND issue_id = ?",
    )
    .bind(normalized, issueId)
    .run();
};

export const listPendingIssueEmails = async (
  db: D1Database,
): Promise<PendingIssueEmail[]> => {
  const { results } = await db
    .prepare("SELECT * FROM pending_issue_emails ORDER BY created_at ASC LIMIT 100")
    .all();
  return (results as Row[]).map((r) => ({
    userEmail: String(r.user_email),
    issueId: String(r.issue_id),
    projectId: String(r.project_id),
    commentId: r.comment_id ? String(r.comment_id) : null,
    reason: String(r.reason),
    baseUrl: String(r.base_url),
    causeEventId: r.cause_event_id ? String(r.cause_event_id) : null,
    createdAt: Number(r.created_at),
  }));
};

export const getIssueReadAt = async (
  db: D1Database,
  userEmail: string,
  issueId: string,
): Promise<number | null> => {
  const normalized = userEmail.trim().toLowerCase();
  const row = await db
    .prepare(
      "SELECT last_read_at FROM issue_reads WHERE user_email = ? AND issue_id = ? LIMIT 1",
    )
    .bind(normalized, issueId)
    .first();
  if (!row) return null;
  const raw = (row as Row).last_read_at;
  return raw == null ? null : Number(raw);
};

export const getIssueCommentById = async (
  db: D1Database,
  commentId: string,
): Promise<IssueComment | null> => {
  const row = await db
    .prepare("SELECT * FROM issue_comments WHERE id = ? LIMIT 1")
    .bind(commentId)
    .first();
  return row ? mapComment(row as Row) : null;
};

export const consumeMagicLinkQuota = async (
  db: D1Database,
  email: string,
  maxPerWindow = 5,
  windowMs = 15 * 60 * 1000,
): Promise<boolean> => {
  const normalized = email.trim().toLowerCase();
  const now = Date.now();
  const cutoff = now - windowMs;
  await db
    .prepare("DELETE FROM magic_link_requests WHERE created_at < ?")
    .bind(now - 60 * 60 * 1000)
    .run();
  const countRow = await db
    .prepare(
      "SELECT COUNT(*) AS cnt FROM magic_link_requests WHERE email = ? AND created_at >= ?",
    )
    .bind(normalized, cutoff)
    .first();
  if (Number((countRow as Row | null)?.cnt ?? 0) >= maxPerWindow) {
    return false;
  }
  await db
    .prepare(
      "INSERT INTO magic_link_requests (id, email, created_at) VALUES (?, ?, ?)",
    )
    .bind(newId("mlr"), normalized, now)
    .run();
  return true;
};

export const MAX_LOGIN_CODE_ATTEMPTS = 5;

export const createAuthLoginCode = async (
  db: D1Database,
  input: { email: string; codeHash: string; ttlMs: number; now?: number },
): Promise<string> => {
  const normalized = input.email.trim().toLowerCase();
  const now = input.now ?? Date.now();
  const id = newId("alc");
  await db
    .prepare("DELETE FROM auth_login_codes WHERE expires_at < ?")
    .bind(now - 24 * 60 * 60 * 1000)
    .run();
  await db
    .prepare(
      "INSERT INTO auth_login_codes (id, email, code_hash, attempts, expires_at, used_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(id, normalized, input.codeHash, 0, now + input.ttlMs, null, now)
    .run();
  return id;
};

export const deleteAuthLoginCode = async (
  db: D1Database,
  id: string,
): Promise<void> => {
  await db
    .prepare("DELETE FROM auth_login_codes WHERE id = ?")
    .bind(id)
    .run();
};

export const verifyAndConsumeAuthLoginCode = async (
  db: D1Database,
  input: {
    email: string;
    codeHash: string;
    maxAttempts?: number;
    now?: number;
  },
): Promise<
  { ok: true } | { ok: false; reason: "invalid" | "too_many_attempts" }
> => {
  const normalized = input.email.trim().toLowerCase();
  const now = input.now ?? Date.now();
  const maxAttempts = input.maxAttempts ?? MAX_LOGIN_CODE_ATTEMPTS;

  const { results } = await db
    .prepare(
      `SELECT id, code_hash, attempts, expires_at
       FROM auth_login_codes
       WHERE email = ? AND used_at IS NULL AND expires_at > ?
       ORDER BY created_at DESC
       LIMIT 10`,
    )
    .bind(normalized, now)
    .all();

  const rows = results as Row[];
  if (rows.length === 0) {
    return { ok: false, reason: "invalid" };
  }

  const eligible = rows.filter((r) => Number(r.attempts) < maxAttempts);
  if (eligible.length === 0) {
    return { ok: false, reason: "too_many_attempts" };
  }

  const matched = eligible.find((r) =>
    timingSafeEqual(String(r.code_hash), input.codeHash),
  );

  if (matched) {
    const consumed = await db
      .prepare(
        `UPDATE auth_login_codes
         SET used_at = ?
         WHERE id = ? AND used_at IS NULL AND expires_at > ? AND attempts < ?`,
      )
      .bind(now, String(matched.id), now, maxAttempts)
      .run();
    if ((consumed.meta?.changes ?? 0) !== 1) {
      return { ok: false, reason: "invalid" };
    }
    await db
      .prepare(
        "UPDATE auth_login_codes SET used_at = ? WHERE email = ? AND used_at IS NULL",
      )
      .bind(now, normalized)
      .run();
    return { ok: true };
  }

  await db
    .prepare(
      `UPDATE auth_login_codes
       SET attempts = attempts + 1
       WHERE email = ? AND used_at IS NULL AND expires_at > ? AND attempts < ?`,
    )
    .bind(normalized, now, maxAttempts)
    .run();

  if (eligible.every((r) => Number(r.attempts) + 1 >= maxAttempts)) {
    return { ok: false, reason: "too_many_attempts" };
  }
  return { ok: false, reason: "invalid" };
};

const mapMember = (r: Row): ProjectMember => ({
  projectId: String(r.project_id),
  email: String(r.email).toLowerCase(),
  role: String(r.role) === "admin" ? "admin" : "member",
  invitedBy: r.invited_by ? String(r.invited_by) : null,
  createdAt: Number(r.created_at),
});

export const listProjectMembers = async (
  db: D1Database,
  projectId: string,
): Promise<ProjectMember[]> => {
  const { results } = await db
    .prepare(
      `SELECT * FROM project_members
       WHERE project_id = ?
       ORDER BY CASE role WHEN 'admin' THEN 0 ELSE 1 END, created_at ASC`,
    )
    .bind(projectId)
    .all();
  return (results as Row[]).map(mapMember);
};

export const getProjectMemberRole = async (
  db: D1Database,
  project: Project,
  email: string,
): Promise<ProjectMemberRole | null> => {
  const normalized = email.trim().toLowerCase();
  const row = (await db
    .prepare(
      "SELECT role FROM project_members WHERE project_id = ? AND lower(email) = ? LIMIT 1",
    )
    .bind(project.id, normalized)
    .first()) as Row | null;
  if (row) {
    return String(row.role) === "admin" ? "admin" : "member";
  }
  if (project.ownerEmail.trim().toLowerCase() === normalized) {
    return "admin";
  }
  return null;
};

export const inviteProjectMember = async (
  db: D1Database,
  input: {
    projectId: string;
    email: string;
    role: ProjectMemberRole;
    invitedBy: string;
  },
): Promise<{ member: ProjectMember; alreadyMember: boolean; event: LedgerEvent }> => {
  const normalized = input.email.trim().toLowerCase();
  const inviter = input.invitedBy.trim().toLowerCase();
  const role: ProjectMemberRole = input.role === "admin" ? "admin" : "member";
  const now = Date.now();

  const existing = (await db
    .prepare(
      "SELECT * FROM project_members WHERE project_id = ? AND lower(email) = ? LIMIT 1",
    )
    .bind(input.projectId, normalized)
    .first()) as Row | null;

  if (existing) {
    if (String(existing.role) !== role) {
      await db
        .prepare(
          "UPDATE project_members SET role = ? WHERE project_id = ? AND lower(email) = ?",
        )
        .bind(role, input.projectId, normalized)
        .run();
    }
    const member: ProjectMember = {
      ...mapMember(existing),
      role,
    };
    const event = await appendEvent(db, {
      projectId: input.projectId,
      actor: inviter,
      action: "member.invited",
      summary: `Re-invited ${normalized} (${role})`,
      targetType: "member",
      targetId: normalized,
      metadata: { email: normalized, role, alreadyMember: true },
    });
    return { member, alreadyMember: true, event };
  }

  await db
    .prepare(
      `INSERT INTO project_members (project_id, email, role, invited_by, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(input.projectId, normalized, role, inviter, now)
    .run();

  const event = await appendEvent(db, {
    projectId: input.projectId,
    actor: inviter,
    action: "member.invited",
    summary: `Invited ${normalized} as ${role}`,
    targetType: "member",
    targetId: normalized,
    metadata: { email: normalized, role },
  });

  return {
    member: {
      projectId: input.projectId,
      email: normalized,
      role,
      invitedBy: inviter,
      createdAt: now,
    },
    alreadyMember: false,
    event,
  };
};

export const updateProjectMemberRole = async (
  db: D1Database,
  input: {
    projectId: string;
    email: string;
    role: ProjectMemberRole;
    actorEmail: string;
  },
): Promise<{
  member: ProjectMember;
  event: LedgerEvent;
  coordinatorReassignedTo?: string | null;
}> => {
  const normalized = input.email.trim().toLowerCase();
  const nextRole: ProjectMemberRole = input.role === "admin" ? "admin" : "member";
  const members = await listProjectMembers(db, input.projectId);
  const target = members.find((m) => m.email === normalized);
  if (!target) {
    throw new Error(`Member ${normalized} not found`);
  }

  let coordinatorReassignedTo: string | null = null;
  if (target.role === "admin" && nextRole !== "admin") {
    const remainingAdmins = members.filter(
      (m) => m.role === "admin" && m.email !== normalized,
    );
    if (remainingAdmins.length === 0) {
      throw new Error("Cannot demote the last admin on a project");
    }
    const project = await getProjectById(db, input.projectId);
    if (project && resolveProjectCoordinatorEmail(project) === normalized) {
      coordinatorReassignedTo = remainingAdmins[0].email;
      await db
        .prepare(
          "UPDATE projects SET coordinator_email = ?, updated_at = ? WHERE id = ?",
        )
        .bind(coordinatorReassignedTo, Date.now(), input.projectId)
        .run();
    }
  }

  await db
    .prepare(
      "UPDATE project_members SET role = ? WHERE project_id = ? AND lower(email) = ?",
    )
    .bind(nextRole, input.projectId, normalized)
    .run();

  const event = await appendEvent(db, {
    projectId: input.projectId,
    actor: input.actorEmail.trim().toLowerCase(),
    action: "member.role_updated",
    summary: coordinatorReassignedTo
      ? `Changed ${normalized} role to ${nextRole} and reassigned coordinator to ${coordinatorReassignedTo}`
      : `Changed ${normalized} role to ${nextRole}`,
    targetType: "member",
    targetId: normalized,
    metadata: {
      email: normalized,
      role: nextRole,
      ...(coordinatorReassignedTo ? { coordinatorReassignedTo } : {}),
    },
  });

  return { member: { ...target, role: nextRole }, event, coordinatorReassignedTo };
};

export const removeProjectMember = async (
  db: D1Database,
  input: {
    projectId: string;
    email: string;
    actorEmail: string;
  },
): Promise<{ event: LedgerEvent; coordinatorReassignedTo?: string | null }> => {
  const normalized = input.email.trim().toLowerCase();
  const members = await listProjectMembers(db, input.projectId);
  const target = members.find((m) => m.email === normalized);
  if (!target) {
    throw new Error(`Member ${normalized} not found`);
  }

  let coordinatorReassignedTo: string | null = null;
  if (target.role === "admin") {
    const remainingAdmins = members.filter(
      (m) => m.role === "admin" && m.email !== normalized,
    );
    if (remainingAdmins.length === 0) {
      throw new Error("Cannot remove the last admin from a project");
    }
    const project = await getProjectById(db, input.projectId);
    if (project && resolveProjectCoordinatorEmail(project) === normalized) {
      coordinatorReassignedTo = remainingAdmins[0].email;
      await db
        .prepare(
          "UPDATE projects SET coordinator_email = ?, updated_at = ? WHERE id = ?",
        )
        .bind(coordinatorReassignedTo, Date.now(), input.projectId)
        .run();
    }
  }

  await db.batch([
    db
      .prepare(
        "DELETE FROM project_members WHERE project_id = ? AND lower(email) = ?",
      )
      .bind(input.projectId, normalized),
    db
      .prepare(
        "DELETE FROM issue_reads WHERE project_id = ? AND lower(user_email) = ?",
      )
      .bind(input.projectId, normalized),
    db
      .prepare(
        "DELETE FROM pending_issue_emails WHERE project_id = ? AND lower(user_email) = ?",
      )
      .bind(input.projectId, normalized),
  ]);

  const event = await appendEvent(db, {
    projectId: input.projectId,
    actor: input.actorEmail.trim().toLowerCase(),
    action: "member.removed",
    summary: coordinatorReassignedTo
      ? `Removed ${normalized} from project and reassigned coordinator to ${coordinatorReassignedTo}`
      : `Removed ${normalized} from project`,
    targetType: "member",
    targetId: normalized,
    ...(coordinatorReassignedTo
      ? { metadata: { coordinatorReassignedTo } }
      : {}),
  });

  return { event, coordinatorReassignedTo };
};

export const resolveHumanAssigneeEmail = async (
  db: D1Database,
  project: Project,
  requestedEmail?: string | null,
): Promise<string> => {
  const clean = requestedEmail?.trim().toLowerCase();
  if (clean && clean.includes("@")) {
    const members = await listProjectMembers(db, project.id);
    const match = members.find((m) => m.email === clean);
    if (match) return match.email;
  }
  return project.ownerEmail.trim().toLowerCase();
};

export const listProjects = async (
  db: D1Database,
  viewerEmail: string,
): Promise<ProjectSummary[]> => {
  const normalizedViewer = viewerEmail.trim().toLowerCase();
  const now = Date.now();
  const { results } = await db
    .prepare(
      `SELECT p.*,
        COALESCE(pm.role, CASE WHEN lower(p.owner_email) = ? THEN 'admin' ELSE 'member' END) AS viewer_role,
        COALESCE((SELECT MAX(v.version) FROM doc_versions v WHERE v.project_id = p.id), 0) AS latest_version,
        (SELECT COUNT(*) FROM issues i WHERE i.project_id = p.id AND i.status = 'open') AS open_issues_count,
        (SELECT COUNT(*) FROM issues i WHERE i.project_id = p.id AND i.status = 'open' AND i.assignee_type = 'human') AS human_issues_count,
        (SELECT COUNT(*)
           FROM issues i
           LEFT JOIN issue_reads ir
             ON ir.issue_id = i.id AND ir.user_email = ?
           LEFT JOIN issue_notifications n
             ON n.issue_id = i.id AND n.user_email = ?
           LEFT JOIN issue_snoozes s
             ON s.issue_id = i.id AND s.user_email = ?
          WHERE i.project_id = p.id
            AND i.status = 'open'
            AND (s.snoozed_until IS NULL OR s.snoozed_until <= ?)
            AND (
              (i.assignee_type = 'human' AND (i.assignee_label NOT LIKE '%@%' OR lower(i.assignee_label) = ?))
              OR n.issue_id IS NOT NULL
            )
            AND (
              ir.last_read_at = 0
              OR (
                ir.last_read_at > 0
                AND MAX(
                  i.created_at,
                  COALESCE(n.notified_at, 0),
                  CASE WHEN s.snoozed_until IS NOT NULL AND s.snoozed_until <= ? THEN s.snoozed_until ELSE 0 END,
                  COALESCE((SELECT MAX(c.created_at) FROM issue_comments c WHERE c.issue_id = i.id AND lower(c.author) != ?), 0)
                ) > ir.last_read_at
              )
              OR (
                ir.last_read_at IS NULL
                AND MAX(
                  i.created_at,
                  COALESCE(n.notified_at, 0),
                  CASE WHEN s.snoozed_until IS NOT NULL AND s.snoozed_until <= ? THEN s.snoozed_until ELSE 0 END,
                  COALESCE((SELECT MAX(c.created_at) FROM issue_comments c WHERE c.issue_id = i.id AND lower(c.author) != ?), 0)
                ) > COALESCE((SELECT MAX(c.created_at) FROM issue_comments c WHERE c.issue_id = i.id AND lower(c.author) = ?), 0)
              )
            )
        ) AS unread_issues_count
       FROM projects p
       LEFT JOIN project_members pm
         ON pm.project_id = p.id AND lower(pm.email) = ?
       WHERE pm.email IS NOT NULL OR lower(p.owner_email) = ?
       ORDER BY CASE p.status WHEN 'active' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END, p.updated_at DESC`,
    )
    .bind(
      normalizedViewer,
      normalizedViewer,
      normalizedViewer,
      normalizedViewer,
      now,
      normalizedViewer,
      now,
      normalizedViewer,
      now,
      normalizedViewer,
      normalizedViewer,
      normalizedViewer,
      normalizedViewer,
    )
    .all();

  return (results as Row[]).map((r) => {
    const project = mapProject(r);
    const viewerRole: ProjectMemberRole =
      String(r.viewer_role) === "admin" ? "admin" : "member";
    const effectiveCoordinator = resolveProjectCoordinatorEmail(project);
    return {
      ...project,
      latestVersion: Number(r.latest_version ?? 0),
      openIssuesCount: Number(r.open_issues_count ?? 0),
      humanIssuesCount: Number(r.human_issues_count ?? 0),
      unreadIssuesCount: Number(r.unread_issues_count ?? 0),
      viewerRole,
      canCoordinate:
        viewerRole === "admin" && normalizedViewer === effectiveCoordinator,
    };
  });
};

export const listAssignedIssues = async (
  db: D1Database,
  viewerEmail: string,
): Promise<AssignedIssueSummary[]> => {
  const normalizedViewer = viewerEmail.trim().toLowerCase();
  const now = Date.now();
  const { results } = await db
    .prepare(
      `SELECT
        i.id,
        i.project_id,
        p.slug AS project_slug,
        p.name AS project_name,
        i.number,
        i.title,
        i.kind,
        i.tag_label,
        i.tag_color,
        i.doc_excerpt,
        i.created_at,
        i.updated_at,
        CASE WHEN n.issue_id IS NOT NULL THEN 1 ELSE 0 END AS is_notified,
        n.notified_at,
        n.comment_id AS notified_comment_id,
        CASE WHEN (
          ir.last_read_at = 0
          OR (
            ir.last_read_at > 0
            AND MAX(
              i.created_at,
              COALESCE(n.notified_at, 0),
              CASE WHEN s.snoozed_until IS NOT NULL AND s.snoozed_until <= ? THEN s.snoozed_until ELSE 0 END,
              COALESCE((SELECT MAX(c.created_at) FROM issue_comments c WHERE c.issue_id = i.id AND lower(c.author) != ?), 0)
            ) > ir.last_read_at
          )
          OR (
            ir.last_read_at IS NULL
            AND MAX(
              i.created_at,
              COALESCE(n.notified_at, 0),
              CASE WHEN s.snoozed_until IS NOT NULL AND s.snoozed_until <= ? THEN s.snoozed_until ELSE 0 END,
              COALESCE((SELECT MAX(c.created_at) FROM issue_comments c WHERE c.issue_id = i.id AND lower(c.author) != ?), 0)
            ) > COALESCE((SELECT MAX(c.created_at) FROM issue_comments c WHERE c.issue_id = i.id AND lower(c.author) = ?), 0)
          )
        ) THEN 1 ELSE 0 END AS is_unread
       FROM issues i
       INNER JOIN projects p ON p.id = i.project_id
       LEFT JOIN issue_reads ir
         ON ir.issue_id = i.id AND ir.user_email = ?
       LEFT JOIN issue_notifications n
         ON n.issue_id = i.id AND n.user_email = ?
       LEFT JOIN issue_snoozes s
         ON s.issue_id = i.id AND s.user_email = ?
       WHERE (
         lower(p.owner_email) = ?
         OR EXISTS (
           SELECT 1 FROM project_members pm
           WHERE pm.project_id = p.id AND lower(pm.email) = ?
         )
       )
         AND p.status != 'killed'
         AND i.status = 'open'
         AND (s.snoozed_until IS NULL OR s.snoozed_until <= ?)
         AND (
           (i.assignee_type = 'human' AND (i.assignee_label NOT LIKE '%@%' OR lower(i.assignee_label) = ?))
           OR n.issue_id IS NOT NULL
         )
       ORDER BY is_unread DESC, i.updated_at DESC, i.number DESC`,
    )
    .bind(
      now,
      normalizedViewer,
      now,
      normalizedViewer,
      normalizedViewer,
      normalizedViewer,
      normalizedViewer,
      normalizedViewer,
      normalizedViewer,
      normalizedViewer,
      now,
      normalizedViewer,
    )
    .all();

  return (results as Row[]).map((r) => ({
    id: String(r.id),
    projectId: String(r.project_id),
    projectSlug: String(r.project_slug),
    projectName: String(r.project_name),
    number: Number(r.number),
    title: String(r.title),
    kind: String(r.kind) as IssueKind,
    tagLabel: r.tag_label ? String(r.tag_label) : null,
    tagColor: r.tag_color ? String(r.tag_color) : null,
    docExcerpt: r.doc_excerpt ? String(r.doc_excerpt) : null,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    isUnread: Number(r.is_unread) === 1,
    isNotified: Number(r.is_notified) === 1,
    notifiedAt: r.notified_at != null ? Number(r.notified_at) : null,
    notifiedCommentId: r.notified_comment_id ? String(r.notified_comment_id) : null,
  }));
};

export const getProjectById = async (
  db: D1Database,
  projectId: string,
): Promise<Project | null> => {
  const row = await db
    .prepare("SELECT * FROM projects WHERE id = ? OR slug = ? LIMIT 1")
    .bind(projectId, projectId)
    .first();
  return row ? mapProject(row as Row) : null;
};

export const DEFAULT_MAX_OPEN_ISSUES = 30;
export const DEFAULT_MAX_HUMAN_ISSUES = 3;
export const MAX_PROJECT_NAME_LENGTH = 120;

export const normalizeProjectName = (raw: string): string =>
  raw.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();

export const renameProject = async (
  db: D1Database,
  input: {
    project: Project;
    name: string;
    actorEmail: string;
  },
): Promise<{ project: Project; changed: boolean; event: LedgerEvent | null }> => {
  const nextName = normalizeProjectName(input.name);
  if (!nextName) {
    throw new Error("Project name is required");
  }
  if (nextName.length > MAX_PROJECT_NAME_LENGTH) {
    throw new Error(
      `Project name must be at most ${MAX_PROJECT_NAME_LENGTH} characters`,
    );
  }
  if (nextName === input.project.name) {
    return { project: input.project, changed: false, event: null };
  }

  const now = Date.now();
  const previousName = input.project.name;
  await db
    .prepare("UPDATE projects SET name = ?, updated_at = ? WHERE id = ?")
    .bind(nextName, now, input.project.id)
    .run();

  const event = await appendEvent(db, {
    projectId: input.project.id,
    actor: input.actorEmail.trim().toLowerCase(),
    action: "project.renamed",
    summary: `Renamed project from "${previousName}" to "${nextName}"`,
    targetType: "project",
    targetId: input.project.id,
    metadata: { previousName, name: nextName },
  });

  return {
    project: {
      ...input.project,
      name: nextName,
      updatedAt: now,
    },
    changed: true,
    event,
  };
};

export const createProject = async (
  db: D1Database,
  input: {
    name: string;
    ownerEmail: string;
    repoSlug?: string | null;
    initialContent: string;
  },
): Promise<{ project: Project; version: DocVersion; event: LedgerEvent }> => {
  const id = newId("prj");
  const baseSlug = slugify(input.name);
  const existing = await db
    .prepare("SELECT id FROM projects WHERE slug = ?")
    .bind(baseSlug)
    .first();
  const slug = existing ? `${baseSlug}-${randomToken(2)}` : baseSlug;
  const now = Date.now();
  const webhookSecret = randomToken(20);
  const ownerEmail = input.ownerEmail.trim().toLowerCase() || DEFAULT_OWNER_EMAIL;

  await db
    .prepare(
      `INSERT INTO projects
       (id, slug, name, owner_email, status, repo_slug, github_webhook_secret, max_open_issues, max_human_issues, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      slug,
      input.name.trim(),
      ownerEmail,
      input.repoSlug?.trim() || null,
      webhookSecret,
      DEFAULT_MAX_OPEN_ISSUES,
      DEFAULT_MAX_HUMAN_ISSUES,
      now,
      now,
    )
    .run();

  await db
    .prepare(
      `INSERT OR IGNORE INTO project_members (project_id, email, role, invited_by, created_at)
       VALUES (?, ?, 'admin', ?, ?)`,
    )
    .bind(id, ownerEmail, ownerEmail, now)
    .run();

  // Seed each new project with a default non-human agent identity ("Claire") that any harness can connect to or rename
  await db
    .prepare(
      `INSERT OR IGNORE INTO project_agents
       (project_id, name, role, state, wake_mode, last_read_seq, last_post_seq, last_wake_id,
        channels_json, workspace_mode, desired_action, control_id, acked_control_id,
        display_name, event_kinds_json, created_at, updated_at)
       VALUES (?, 'claire', 'coordinator', 'waiting', 'mentions', 0, 0, 0,
               '["main"]', 'inherit', 'none', 0, 0, 'Claire', '["*"]', ?, ?)`,
    )
    .bind(id, now, now)
    .run()
    .catch(() => undefined);

  const verId = newId("doc");
  await db
    .prepare(
      `INSERT INTO doc_versions (id, project_id, version, content, commit_message, author, reason, issue_number, created_at)
       VALUES (?, ?, 1, ?, 'Initial declaration', ?, 'Initial project declaration', NULL, ?)`,
    )
    .bind(verId, id, input.initialContent, ownerEmail, now)
    .run();

  const event = await appendEvent(db, {
    projectId: id,
    actor: ownerEmail,
    action: "doc.committed",
    summary: `Declared "${input.name.trim()}" (doc@v1)`,
    targetType: "doc",
    targetId: verId,
    metadata: { version: 1, author: ownerEmail },
  });

  const project = (await getProjectById(db, id))!;
  const version: DocVersion = {
    id: verId,
    projectId: id,
    version: 1,
    content: input.initialContent,
    commitMessage: "Initial declaration",
    author: ownerEmail,
    reason: "Initial project declaration",
    issueNumber: null,
    createdAt: now,
  };
  return { project, version, event };
};

const isUniqueConstraintError = (err: unknown): boolean => {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /UNIQUE constraint failed|SQLITE_CONSTRAINT_UNIQUE|SQLITE_CONSTRAINT/i.test(
    msg,
  );
};

export const commitDocVersion = async (
  db: D1Database,
  projectId: string,
  content: string,
  actor: string,
  options?: {
    message?: string;
    reason?: string | null;
    issueNumber?: number | null;
  },
): Promise<{ version: DocVersion; previous: DocVersion | null; event: LedgerEvent }> => {
  const id = newId("doc");
  const now = Date.now();
  const reason = options?.reason?.trim() || null;
  const issueNumber =
    typeof options?.issueNumber === "number" &&
    Number.isInteger(options.issueNumber) &&
    options.issueNumber > 0
      ? options.issueNumber
      : null;

  let previous: DocVersion | null = null;
  let autoMessage = options?.message?.trim() || "Initial declaration";
  let nextVersion = 1;

  for (let attempt = 0; attempt < 5; attempt++) {
    const prevRow = await db
      .prepare(
        "SELECT * FROM doc_versions WHERE project_id = ? ORDER BY version DESC LIMIT 1",
      )
      .bind(projectId)
      .first();
    previous = prevRow ? mapDocVersion(prevRow as Row) : null;
    autoMessage =
      options?.message?.trim() ||
      (previous ? summarizeDiff(previous.content, content) : "Initial declaration");

    try {
      const inserted = (await db
        .prepare(
          `INSERT INTO doc_versions (id, project_id, version, content, commit_message, author, reason, issue_number, created_at)
           VALUES (?, ?, (SELECT COALESCE(MAX(version), 0) + 1 FROM doc_versions WHERE project_id = ?), ?, ?, ?, ?, ?, ?)
           RETURNING version`,
        )
        .bind(
          id,
          projectId,
          projectId,
          content,
          autoMessage,
          actor,
          reason,
          issueNumber,
          now,
        )
        .first()) as Row | null;
      nextVersion = Number(inserted?.version ?? (previous?.version ?? 0) + 1);
      break;
    } catch (err) {
      if (attempt < 4 && isUniqueConstraintError(err)) continue;
      throw err;
    }
  }

  await db
    .prepare(`UPDATE projects SET updated_at = ? WHERE id = ?`)
    .bind(now, projectId)
    .run();

  const issueSuffix = issueNumber ? ` (#${issueNumber})` : "";
  const event = await appendEvent(db, {
    projectId,
    actor,
    action: "doc.committed",
    summary: `Saved doc@v${nextVersion}${issueSuffix}: ${autoMessage}`,
    targetType: "doc",
    targetId: id,
    metadata: { version: nextVersion, author: actor, reason, issueNumber },
  });

  return {
    version: {
      id,
      projectId,
      version: nextVersion,
      content,
      commitMessage: autoMessage,
      author: actor,
      reason,
      issueNumber,
      createdAt: now,
    },
    previous,
    event,
  };
};

export const getDocVersions = async (
  db: D1Database,
  projectId: string,
  limit = 50,
): Promise<DocVersion[]> => {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const { results } = await db
    .prepare(
      "SELECT * FROM doc_versions WHERE project_id = ? ORDER BY version DESC LIMIT ?",
    )
    .bind(projectId, safeLimit)
    .all();
  return (results as Row[]).map(mapDocVersion);
};

export const getLatestDocVersion = async (
  db: D1Database,
  projectId: string,
): Promise<DocVersion | null> => {
  const row = await db
    .prepare(
      "SELECT * FROM doc_versions WHERE project_id = ? ORDER BY version DESC LIMIT 1",
    )
    .bind(projectId)
    .first();
  return row ? mapDocVersion(row as Row) : null;
};

export const getDocVersionByNumber = async (
  db: D1Database,
  projectId: string,
  version: number,
): Promise<DocVersion | null> => {
  const row = await db
    .prepare(
      "SELECT * FROM doc_versions WHERE project_id = ? AND version = ? LIMIT 1",
    )
    .bind(projectId, version)
    .first();
  return row ? mapDocVersion(row as Row) : null;
};

export const getIssuesWithComments = async (
  db: D1Database,
  projectId: string,
  viewerEmail?: string | null,
): Promise<Issue[]> => {
  const normalizedViewer = viewerEmail?.trim().toLowerCase() || null;
  const now = Date.now();
  const [issuesRes, commentsRes, readsRes, notifsRes, snoozesRes, subsRes] = await Promise.all([
    db
      .prepare(
        `SELECT * FROM issues WHERE project_id = ?
         ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, number DESC`,
      )
      .bind(projectId)
      .all(),
    db
      .prepare(
        "SELECT * FROM issue_comments WHERE project_id = ? ORDER BY created_at ASC",
      )
      .bind(projectId)
      .all(),
    normalizedViewer
      ? db
          .prepare(
            "SELECT issue_id, last_read_at FROM issue_reads WHERE project_id = ? AND user_email = ?",
          )
          .bind(projectId, normalizedViewer)
          .all()
      : Promise.resolve({ results: [] as Row[] }),
    normalizedViewer
      ? db
          .prepare(
            "SELECT issue_id, comment_id, notified_at FROM issue_notifications WHERE project_id = ? AND user_email = ?",
          )
          .bind(projectId, normalizedViewer)
          .all()
      : Promise.resolve({ results: [] as Row[] }),
    normalizedViewer
      ? db
          .prepare(
            "SELECT issue_id, snoozed_until FROM issue_snoozes WHERE project_id = ? AND user_email = ?",
          )
          .bind(projectId, normalizedViewer)
          .all()
          .catch(() => ({ results: [] as Row[] }))
      : Promise.resolve({ results: [] as Row[] }),
    db
      .prepare(
        "SELECT issue_id, agent_handle FROM issue_agent_subscriptions WHERE project_id = ? ORDER BY subscribed_at ASC",
      )
      .bind(projectId)
      .all()
      .catch(() => ({ results: [] as Row[] })),
  ]);

  const byIssue = new Map<string, IssueComment[]>();
  for (const row of commentsRes.results as Row[]) {
    const c = mapComment(row);
    const list = byIssue.get(c.issueId) ?? [];
    list.push(c);
    byIssue.set(c.issueId, list);
  }

  const readMap = new Map<string, number>();
  for (const row of readsRes.results as Row[]) {
    readMap.set(String(row.issue_id), Number(row.last_read_at));
  }

  const notifMap = new Map<string, { commentId: string | null; notifiedAt: number }>();
  for (const row of notifsRes.results as Row[]) {
    notifMap.set(String(row.issue_id), {
      commentId: row.comment_id ? String(row.comment_id) : null,
      notifiedAt: Number(row.notified_at),
    });
  }

  const snoozeMap = new Map<string, number>();
  for (const row of snoozesRes.results as Row[]) {
    const until = Number(row.snoozed_until);
    if (Number.isFinite(until) && until > 0) {
      snoozeMap.set(String(row.issue_id), until);
    }
  }

  const subsByIssue = new Map<string, string[]>();
  for (const row of subsRes.results as Row[]) {
    const iid = String(row.issue_id);
    const handle = String(row.agent_handle);
    const list = subsByIssue.get(iid) ?? [];
    if (!list.includes(handle)) list.push(handle);
    subsByIssue.set(iid, list);
  }

  return (issuesRes.results as Row[]).map((r) => {
    const issue = mapIssue(r);
    issue.comments = byIssue.get(issue.id) ?? [];
    const subs = subsByIssue.get(issue.id);
    if (subs && subs.length > 0) {
      issue.subscribers = subs;
    }
    if (normalizedViewer) {
      const notif = notifMap.get(issue.id);
      issue.isNotified = issue.status === "open" && Boolean(notif);
      issue.notifiedAt = issue.isNotified ? (notif?.notifiedAt ?? null) : null;
      issue.notifiedCommentId = issue.isNotified ? (notif?.commentId ?? null) : null;
      const rawSnoozedUntil = snoozeMap.get(issue.id) ?? null;
      const activeSnoozedUntil =
        issue.status === "open" && rawSnoozedUntil != null && rawSnoozedUntil > now
          ? rawSnoozedUntil
          : null;
      const expiredSnoozeAt =
        issue.status === "open" && rawSnoozedUntil != null && rawSnoozedUntil <= now
          ? rawSnoozedUntil
          : null;
      issue.snoozedUntil = activeSnoozedUntil;
      const lastReadAt = readMap.has(issue.id)
        ? (readMap.get(issue.id) ?? null)
        : null;
      issue.lastReadAt = lastReadAt;
      issue.isUnread = computeIssueUnread(issue, normalizedViewer, lastReadAt, {
        now,
        expiredSnoozeAt,
      });
    }
    return issue;
  });
};

export const notifyIssueUser = async (
  db: D1Database,
  input: {
    projectId: string;
    issueId: string;
    userEmail: string;
    commentId?: string | null;
    notifiedAt?: number;
  },
): Promise<number> => {
  const normalized = input.userEmail.trim().toLowerCase();
  const notifiedAt = input.notifiedAt ?? Date.now();
  await db
    .prepare(
      `INSERT INTO issue_notifications (user_email, issue_id, project_id, comment_id, notified_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_email, issue_id) DO UPDATE SET
         comment_id = excluded.comment_id,
         notified_at = excluded.notified_at`,
    )
    .bind(
      normalized,
      input.issueId,
      input.projectId,
      input.commentId ?? null,
      notifiedAt,
    )
    .run();
  return notifiedAt;
};

export const acknowledgeIssueNotification = async (
  db: D1Database,
  input: {
    projectId: string;
    issueId: string;
    userEmail: string;
  },
): Promise<{ acknowledged: boolean; lastReadAt: number }> => {
  const normalized = input.userEmail.trim().toLowerCase();
  const [existing, issue] = await Promise.all([
    db
      .prepare(
        "SELECT 1 FROM issue_notifications WHERE user_email = ? AND issue_id = ? LIMIT 1",
      )
      .bind(normalized, input.issueId)
      .first(),
    db
      .prepare(
        "SELECT updated_at FROM issues WHERE id = ? AND project_id = ? LIMIT 1",
      )
      .bind(input.issueId, input.projectId)
      .first(),
  ]);
  if (!issue) throw new Error(`Issue ${input.issueId} not found`);

  const updatedAt = Number((issue as Row).updated_at ?? 0);
  const lastReadAt = Math.max(Date.now(), updatedAt);
  await db.batch([
    db
      .prepare(
        `INSERT INTO issue_reads (user_email, issue_id, project_id, last_read_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_email, issue_id) DO UPDATE SET last_read_at = excluded.last_read_at`,
      )
      .bind(normalized, input.issueId, input.projectId, lastReadAt),
    db
      .prepare(
        "DELETE FROM pending_issue_emails WHERE user_email = ? AND issue_id = ?",
      )
      .bind(normalized, input.issueId),
    db
      .prepare(
        "DELETE FROM issue_notifications WHERE user_email = ? AND issue_id = ?",
      )
      .bind(normalized, input.issueId),
  ]);
  return { acknowledged: Boolean(existing), lastReadAt };
};

export const clearIssueNotificationForUser = async (
  db: D1Database,
  input: {
    issueId: string;
    userEmail: string;
  },
): Promise<void> => {
  const normalized = input.userEmail.trim().toLowerCase();
  await db
    .prepare(
      "DELETE FROM issue_notifications WHERE user_email = ? AND issue_id = ?",
    )
    .bind(normalized, input.issueId)
    .run();
};

export const clearAllIssueNotifications = async (
  db: D1Database,
  issueId: string,
): Promise<void> => {
  await db
    .prepare("DELETE FROM issue_notifications WHERE issue_id = ?")
    .bind(issueId)
    .run();
};

export const snoozeIssueForUser = async (
  db: D1Database,
  input: {
    projectId: string;
    issueId: string;
    userEmail: string;
    snoozedUntil: number;
    now?: number;
  },
): Promise<{ snoozedUntil: number; lastReadAt: number }> => {
  const normalized = input.userEmail.trim().toLowerCase();
  const now = input.now ?? Date.now();
  const snoozedUntil = Math.round(input.snoozedUntil);
  if (!Number.isFinite(snoozedUntil) || snoozedUntil <= now) {
    throw new Error("Snooze time must be in the future.");
  }

  const issue = await db
    .prepare(
      "SELECT status, updated_at FROM issues WHERE id = ? AND project_id = ? LIMIT 1",
    )
    .bind(input.issueId, input.projectId)
    .first();
  if (!issue) throw new Error(`Issue ${input.issueId} not found`);
  if (String((issue as Row).status ?? "open") !== "open") {
    throw new Error("Only open issues can be snoozed.");
  }

  const updatedAt = Number((issue as Row).updated_at ?? 0);
  const lastReadAt = Math.max(now, updatedAt);
  await db.batch([
    db
      .prepare(
        `INSERT INTO issue_snoozes (user_email, issue_id, project_id, snoozed_until, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_email, issue_id) DO UPDATE SET
           snoozed_until = excluded.snoozed_until,
           created_at = excluded.created_at`,
      )
      .bind(normalized, input.issueId, input.projectId, snoozedUntil, now),
    db
      .prepare(
        `INSERT INTO issue_reads (user_email, issue_id, project_id, last_read_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_email, issue_id) DO UPDATE SET last_read_at = excluded.last_read_at`,
      )
      .bind(normalized, input.issueId, input.projectId, lastReadAt),
    db
      .prepare(
        "DELETE FROM pending_issue_emails WHERE user_email = ? AND issue_id = ?",
      )
      .bind(normalized, input.issueId),
  ]);
  return { snoozedUntil, lastReadAt };
};

export const unsnoozeIssueForUser = async (
  db: D1Database,
  input: {
    projectId: string;
    issueId: string;
    userEmail: string;
  },
): Promise<void> => {
  const normalized = input.userEmail.trim().toLowerCase();
  const issue = await db
    .prepare("SELECT id FROM issues WHERE id = ? AND project_id = ? LIMIT 1")
    .bind(input.issueId, input.projectId)
    .first();
  if (!issue) throw new Error(`Issue ${input.issueId} not found`);

  await db
    .prepare(
      "DELETE FROM issue_snoozes WHERE user_email = ? AND issue_id = ?",
    )
    .bind(normalized, input.issueId)
    .run();
};

export const clearIssueSnoozeForUser = async (
  db: D1Database,
  input: {
    issueId: string;
    userEmail: string;
  },
): Promise<void> => {
  const normalized = input.userEmail.trim().toLowerCase();
  await db
    .prepare("DELETE FROM issue_snoozes WHERE user_email = ? AND issue_id = ?")
    .bind(normalized, input.issueId)
    .run()
    .catch(() => {});
};

export const clearAllIssueSnoozes = async (
  db: D1Database,
  issueId: string,
): Promise<void> => {
  await db
    .prepare("DELETE FROM issue_snoozes WHERE issue_id = ?")
    .bind(issueId)
    .run()
    .catch(() => {});
};

export const resolveNotificationTargetEmail = async (
  db: D1Database,
  project: Project,
  issueId: string,
  explicitEmail?: string | null,
): Promise<string> => {
  if (explicitEmail?.trim()) {
    return resolveHumanAssigneeEmail(db, project, explicitEmail);
  }
  const latestHuman = await db
    .prepare(
      `SELECT author FROM issue_comments
       WHERE issue_id = ? AND author LIKE '%@%'
       ORDER BY created_at DESC LIMIT 1`,
    )
    .bind(issueId)
    .first();
  if (latestHuman && typeof (latestHuman as Row).author === "string") {
    return resolveHumanAssigneeEmail(db, project, String((latestHuman as Row).author));
  }
  return project.ownerEmail.trim().toLowerCase();
};

export const markIssueRead = async (
  db: D1Database,
  input: {
    userEmail: string;
    projectId: string;
    issueId: string;
    readAt?: number;
  },
): Promise<number> => {
  const normalized = input.userEmail.trim().toLowerCase();
  const issue = await db
    .prepare("SELECT updated_at FROM issues WHERE id = ? AND project_id = ? LIMIT 1")
    .bind(input.issueId, input.projectId)
    .first();
  if (!issue) throw new Error(`Issue ${input.issueId} not found`);

  const updatedAt = Number((issue as Row).updated_at ?? 0);
  const readAt = Math.max(input.readAt ?? Date.now(), updatedAt);
  await db.batch([
    db
      .prepare(
        `INSERT INTO issue_reads (user_email, issue_id, project_id, last_read_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_email, issue_id) DO UPDATE SET last_read_at = excluded.last_read_at`,
      )
      .bind(normalized, input.issueId, input.projectId, readAt),
    db
      .prepare(
        "DELETE FROM pending_issue_emails WHERE user_email = ? AND issue_id = ?",
      )
      .bind(normalized, input.issueId),
  ]);
  return readAt;
};

export const markIssueUnread = async (
  db: D1Database,
  input: {
    userEmail: string;
    projectId: string;
    issueId: string;
  },
): Promise<void> => {
  const normalized = input.userEmail.trim().toLowerCase();
  const issue = await db
    .prepare("SELECT id FROM issues WHERE id = ? AND project_id = ? LIMIT 1")
    .bind(input.issueId, input.projectId)
    .first();
  if (!issue) throw new Error(`Issue ${input.issueId} not found`);

  await db.batch([
    db
      .prepare(
        `INSERT INTO issue_reads (user_email, issue_id, project_id, last_read_at)
         VALUES (?, ?, ?, 0)
         ON CONFLICT(user_email, issue_id) DO UPDATE SET last_read_at = 0`,
      )
      .bind(normalized, input.issueId, input.projectId),
    db
      .prepare("DELETE FROM issue_snoozes WHERE user_email = ? AND issue_id = ?")
      .bind(normalized, input.issueId),
  ]);
};

export const markAllIssuesRead = async (
  db: D1Database,
  input: {
    userEmail: string;
    projectId: string;
    issueIds?: string[];
  },
): Promise<number> => {
  const normalized = input.userEmail.trim().toLowerCase();
  const { results } = await db
    .prepare("SELECT id, updated_at FROM issues WHERE project_id = ? AND status = 'open'")
    .bind(input.projectId)
    .all();

  const allowed =
    input.issueIds && input.issueIds.length > 0
      ? new Set(input.issueIds)
      : null;
  const now = Date.now();
  const rows = (results as Row[]).filter(
    (r) => !allowed || allowed.has(String(r.id)),
  );

  if (rows.length > 0) {
    await db.batch(
      rows.flatMap((r) => {
        const readAt = Math.max(now, Number(r.updated_at ?? 0));
        return [
          db
            .prepare(
              `INSERT INTO issue_reads (user_email, issue_id, project_id, last_read_at)
               VALUES (?, ?, ?, ?)
               ON CONFLICT(user_email, issue_id) DO UPDATE SET last_read_at = excluded.last_read_at`,
            )
            .bind(normalized, String(r.id), input.projectId, readAt),
          db
            .prepare(
              "DELETE FROM pending_issue_emails WHERE user_email = ? AND issue_id = ?",
            )
            .bind(normalized, String(r.id)),
        ];
      }),
    );
  }
  return now;
};

export const getIssueById = async (
  db: D1Database,
  projectId: string,
  issueId: string,
): Promise<Issue | null> => {
  const row = await db
    .prepare("SELECT * FROM issues WHERE project_id = ? AND id = ? LIMIT 1")
    .bind(projectId, issueId)
    .first();
  if (!row) return null;
  const issue = mapIssue(row as Row);
  const { results } = await db
    .prepare("SELECT * FROM issue_comments WHERE issue_id = ? ORDER BY created_at ASC")
    .bind(issue.id)
    .all();
  issue.comments = (results as Row[]).map(mapComment);
  return issue;
};

export const getIssueByNumber = async (
  db: D1Database,
  projectId: string,
  issueNumber: number,
): Promise<Issue | null> => {
  const row = await db
    .prepare("SELECT * FROM issues WHERE project_id = ? AND number = ? LIMIT 1")
    .bind(projectId, issueNumber)
    .first();
  if (!row) return null;
  const issue = mapIssue(row as Row);
  const { results } = await db
    .prepare("SELECT * FROM issue_comments WHERE issue_id = ? ORDER BY created_at ASC")
    .bind(issue.id)
    .all();
  issue.comments = (results as Row[]).map(mapComment);
  return issue;
};

export const resolveIssueByRef = async (
  db: D1Database,
  projectId: string,
  ref: string,
): Promise<Issue | null> => {
  const clean = ref.trim();
  if (!clean) return null;
  if (/^#?\d+$/.test(clean)) {
    const num = Number(clean.replace(/^#/, ""));
    if (!Number.isInteger(num) || num <= 0) return null;
    return getIssueByNumber(db, projectId, num);
  }
  return getIssueById(db, projectId, clean);
};

const resolveNextWakeAt = (
  assigneeType: AssigneeType,
  waitHours?: number | null,
  now = Date.now(),
): { nextWakeAt: number | null; clampedHours: number | null } => {
  if (
    assigneeType !== "bot" ||
    waitHours == null ||
    !Number.isFinite(waitHours) ||
    waitHours <= 0
  ) {
    return { nextWakeAt: null, clampedHours: null };
  }
  const clampedHours = Math.min(720, Math.max(0.25, waitHours));
  return {
    nextWakeAt: now + Math.round(clampedHours * 3600_000),
    clampedHours,
  };
};

const formatWaitShort = (hours: number): string => {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
  if (hours < 48) {
    const h = Math.max(1, Math.round(hours));
    return `${h} ${h === 1 ? "hour" : "hours"}`;
  }
  const d = Math.max(2, Math.round(hours / 24));
  return `${d} days`;
};

export const openIssue = async (
  db: D1Database,
  input: {
    project: Project;
    actor: string;
    title: string;
    body: string;
    kind: IssueKind;
    tagLabel?: string | null;
    tagColor?: string | null;
    assigneeType: AssigneeType;
    assigneeLabel?: string;
    waitHours?: number | null;
    docExcerpt?: string | null;
    parentIssueId?: string | null;
    proposedDocEdit?: string | null;
    actions?: unknown;
    vaultRequests?: unknown;
    causeEventId?: string | null;
    bypassWip?: boolean;
    model?: string | null;
    turnId?: string | null;
    experiment?: ExperimentSpec | null;
  },
): Promise<{ issue: Issue; event: LedgerEvent }> => {
  if (!input.bypassWip) {
    const counts = (await db
      .prepare(
        `SELECT
           SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open_total,
           SUM(CASE WHEN status = 'open' AND assignee_type = 'human' THEN 1 ELSE 0 END) AS open_human
         FROM issues WHERE project_id = ?`,
      )
      .bind(input.project.id)
      .first()) as Row | null;

    const openTotal = Number(counts?.open_total ?? 0);
    const openHuman = Number(counts?.open_human ?? 0);

    if (
      input.kind !== "kill_proposal" &&
      input.kind !== "rule_violation" &&
      openTotal >= input.project.maxOpenIssues
    ) {
      throw new Error(
        `WIP cap reached (${openTotal}/${input.project.maxOpenIssues} open issues). Resolve, close, or consolidate existing issues before opening more.`,
      );
    }
    if (
      input.assigneeType === "human" &&
      input.kind !== "kill_proposal" &&
      openHuman >= input.project.maxHumanIssues
    ) {
      throw new Error(
        `Human attention cap reached (${openHuman}/${input.project.maxHumanIssues} open human issues). Batch or wait for existing human issues instead of spamming.`,
      );
    }
  }

  const id = newId("iss");
  const now = Date.now();
  const label =
    input.assigneeType === "human"
      ? await resolveHumanAssigneeEmail(db, input.project, input.assigneeLabel)
      : input.assigneeLabel?.trim() || input.actor?.trim() || "claire";
  const experimentSpec =
    input.kind === "experiment"
      ? sanitizeExperimentSpec(input.experiment, now)
      : input.experiment
        ? sanitizeExperimentSpec(input.experiment, now)
        : null;
  const experimentJson = experimentSpec ? JSON.stringify(experimentSpec) : null;

  const { nextWakeAt: waitNextWakeAt, clampedHours } = resolveNextWakeAt(
    input.assigneeType,
    input.waitHours,
    now,
  );
  const nextWakeAt =
    experimentSpec && input.assigneeType === "bot" && experimentSpec.verdict === "running"
      ? experimentSpec.evalAt
      : waitNextWakeAt;

  const tagLabel = sanitizeTagLabel(
    input.tagLabel !== undefined
      ? input.tagLabel
      : experimentSpec
        ? `exp:${experimentSpec.lever}`
        : null,
  );
  const tagColor = tagLabel ? sanitizeTagColor(input.tagColor) : null;
  const actions = sanitizeIssueActions(input.actions);
  const actionsJson = actions ? JSON.stringify(actions) : null;
  const vaultRequests = sanitizeIssueVaultRequests(input.vaultRequests);
  const vaultRequestsJson = vaultRequests ? JSON.stringify(vaultRequests) : null;

  const author = input.actor?.trim() ? input.actor.trim().slice(0, 120) : null;
  const authorModel = input.model?.trim() ? input.model.trim().slice(0, 120) : null;
  const authorTurnId = input.turnId?.trim() ? input.turnId.trim().slice(0, 80) : null;

  let number = 1;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const inserted = experimentJson
        ? ((await db
            .prepare(
              `INSERT INTO issues
               (id, project_id, number, title, body, kind, tag_label, tag_color, status, assignee_type, assignee_label, parent_issue_id, doc_excerpt, proposed_doc_edit, actions_json, next_wake_at, created_at, updated_at, vault_requests_json, author, author_model, author_turn_id, experiment_json)
               VALUES (
                 ?, ?,
                 (SELECT COALESCE(MAX(number), 0) + 1 FROM issues WHERE project_id = ?),
                 ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
               )
               RETURNING number`,
            )
            .bind(
              id,
              input.project.id,
              input.project.id,
              input.title.trim(),
              input.body.trim(),
              input.kind,
              tagLabel,
              tagColor,
              input.assigneeType,
              label,
              input.parentIssueId ?? null,
              input.docExcerpt?.trim() || null,
              input.proposedDocEdit?.trim() || null,
              actionsJson,
              nextWakeAt,
              now,
              now,
              vaultRequestsJson,
              author,
              authorModel,
              authorTurnId,
              experimentJson,
            )
            .first()) as Row | null)
        : ((await db
            .prepare(
              `INSERT INTO issues
               (id, project_id, number, title, body, kind, tag_label, tag_color, status, assignee_type, assignee_label, parent_issue_id, doc_excerpt, proposed_doc_edit, actions_json, next_wake_at, created_at, updated_at, vault_requests_json, author, author_model, author_turn_id)
               VALUES (
                 ?, ?,
                 (SELECT COALESCE(MAX(number), 0) + 1 FROM issues WHERE project_id = ?),
                 ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
               )
               RETURNING number`,
            )
            .bind(
              id,
              input.project.id,
              input.project.id,
              input.title.trim(),
              input.body.trim(),
              input.kind,
              tagLabel,
              tagColor,
              input.assigneeType,
              label,
              input.parentIssueId ?? null,
              input.docExcerpt?.trim() || null,
              input.proposedDocEdit?.trim() || null,
              actionsJson,
              nextWakeAt,
              now,
              now,
              vaultRequestsJson,
              author,
              authorModel,
              authorTurnId,
            )
            .first()) as Row | null);
      number = Number(inserted?.number ?? 1);
      break;
    } catch (err) {
      if (attempt < 4 && isUniqueConstraintError(err)) continue;
      throw err;
    }
  }

  const kindTag = tagLabel
    ? ` [${tagLabel}]`
    : input.kind === "rule_violation" || input.kind === "kill_proposal"
      ? ` [${input.kind}]`
      : "";
  const wakeSuffix =
    clampedHours != null ? ` in ${formatWaitShort(clampedHours)}` : "";

  const event = await appendEvent(db, {
    projectId: input.project.id,
    actor: input.actor,
    action: input.parentIssueId ? "issue.expanded" : "issue.opened",
    summary: `Opened #${number}${kindTag} "${input.title.trim()}" → ${label}${wakeSuffix}`,
    targetType: "issue",
    targetId: id,
    causeEventId: input.causeEventId ?? null,
    metadata: {
      number,
      kind: input.kind,
      tagLabel,
      tagColor,
      assigneeType: input.assigneeType,
      parentIssueId: input.parentIssueId ?? null,
      nextWakeAt,
    },
  });

  const issue = (await getIssueById(db, input.project.id, id))!;
  return { issue, event };
};

export const addIssueComment = async (
  db: D1Database,
  input: {
    projectId: string;
    issueId: string;
    author: string;
    body: string;
    receipt?: string | null;
    reassignTo?: AssigneeType;
    reassignLabel?: string;
    waitHours?: number | null;
    proposedDocEdit?: string | null;
    actions?: unknown;
    vaultRequests?: unknown;
    tagLabel?: string | null;
    tagColor?: string | null;
    causeEventId?: string | null;
    model?: string | null;
    turnId?: string | null;
  },
): Promise<{ comment: IssueComment; issue: Issue; event: LedgerEvent }> => {
  const existing = await getIssueById(db, input.projectId, input.issueId);
  if (!existing) throw new Error(`Issue ${input.issueId} not found`);

  const id = newId("cmt");
  const now = Date.now();
  const commentProposedDocEdit = input.proposedDocEdit?.trim() || null;
  const commentActions = sanitizeIssueActions(input.actions);
  const commentActionsJson = commentActions
    ? JSON.stringify(commentActions)
    : null;
  const commentVaultRequests = sanitizeIssueVaultRequests(input.vaultRequests);
  const commentVaultRequestsJson = commentVaultRequests
    ? JSON.stringify(commentVaultRequests)
    : null;

  const commentModel = input.model?.trim() ? input.model.trim().slice(0, 120) : null;
  const commentTurnId = input.turnId?.trim() ? input.turnId.trim().slice(0, 80) : null;

  const hasValidWait =
    input.waitHours != null &&
    Number.isFinite(input.waitHours) &&
    input.waitHours > 0;
  const shouldAutoHandoffToHuman =
    input.reassignTo === undefined &&
    !hasValidWait &&
    isAgentAuthor(input.author) &&
    existing.assigneeType === "bot" &&
    ((commentActions != null && commentActions.length > 0) ||
      (commentVaultRequests != null && commentVaultRequests.length > 0));
  const effectiveReassign: AssigneeType | undefined =
    input.reassignTo ??
    (hasValidWait ? "bot" : shouldAutoHandoffToHuman ? "human" : undefined);

  const nextAssigneeType = effectiveReassign ?? existing.assigneeType;
  let nextAssigneeLabel = existing.assigneeLabel;
  if (effectiveReassign === "bot") {
    nextAssigneeLabel =
      input.reassignLabel?.trim() ||
      (input.author && !input.author.includes("@") ? input.author.trim() : null) ||
      (existing.assigneeType === "bot" && existing.assigneeLabel
        ? existing.assigneeLabel
        : "claire");
  } else if (effectiveReassign === "human") {
    const proj = await getProjectById(db, input.projectId);
    nextAssigneeLabel = proj
      ? await resolveHumanAssigneeEmail(db, proj, input.reassignLabel)
      : input.reassignLabel?.trim().toLowerCase() || DEFAULT_OWNER_EMAIL;
  } else if (input.reassignLabel && nextAssigneeType === "human") {
    const proj = await getProjectById(db, input.projectId);
    nextAssigneeLabel = proj
      ? await resolveHumanAssigneeEmail(db, proj, input.reassignLabel)
      : existing.assigneeLabel;
  }

  let nextWakeAt: number | null = existing.nextWakeAt;
  let clampedHours: number | null = null;
  if (nextAssigneeType !== "bot") {
    nextWakeAt = null;
  } else if (input.waitHours !== undefined) {
    const resolved = resolveNextWakeAt("bot", input.waitHours, now);
    nextWakeAt = resolved.nextWakeAt;
    clampedHours = resolved.clampedHours;
  } else if (effectiveReassign === "bot") {
    nextWakeAt = null;
  }

  let nextTagLabel = existing.tagLabel ?? null;
  let nextTagColor = existing.tagColor ?? null;
  if (input.tagLabel !== undefined) {
    nextTagLabel = sanitizeTagLabel(input.tagLabel);
    if (!nextTagLabel) {
      nextTagColor = null;
    } else if (input.tagColor !== undefined) {
      nextTagColor = sanitizeTagColor(input.tagColor);
    }
  } else if (input.tagColor !== undefined && nextTagLabel) {
    nextTagColor = sanitizeTagColor(input.tagColor);
  }

  const writeStmts: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO issue_comments (id, issue_id, project_id, author, body, receipt, proposed_doc_edit, actions_json, created_at, vault_requests_json, model, turn_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.issueId,
        input.projectId,
        input.author,
        input.body.trim(),
        input.receipt?.trim() || null,
        commentProposedDocEdit,
        commentActionsJson,
        now,
        commentVaultRequestsJson,
        commentModel,
        commentTurnId,
      ),
    db
      .prepare(
        `UPDATE issues
         SET assignee_type = ?, assignee_label = ?, next_wake_at = ?, tag_label = ?, tag_color = ?, updated_at = ?
         WHERE id = ?`,
      )
      .bind(
        nextAssigneeType,
        nextAssigneeLabel,
        nextWakeAt,
        nextTagLabel,
        nextTagColor,
        now,
        input.issueId,
      ),
  ];

  const clearedNotifEmails = new Set<string>();
  const addClearNotification = (email: string) => {
    const normalized = email.trim().toLowerCase();
    if (!normalized || clearedNotifEmails.has(normalized)) return;
    clearedNotifEmails.add(normalized);
    writeStmts.push(
      db
        .prepare(
          "DELETE FROM issue_notifications WHERE user_email = ? AND issue_id = ?",
        )
        .bind(normalized, input.issueId),
    );
  };

  if (nextAssigneeType === "human" && nextAssigneeLabel.includes("@")) {
    addClearNotification(nextAssigneeLabel);
  }
  if (input.author.includes("@")) {
    const normalizedAuthor = input.author.trim().toLowerCase();
    const readAt = Math.max(now, existing.updatedAt);
    addClearNotification(normalizedAuthor);
    writeStmts.push(
      db
        .prepare(
          "DELETE FROM issue_snoozes WHERE user_email = ? AND issue_id = ?",
        )
        .bind(normalizedAuthor, input.issueId),
      db
        .prepare(
          `INSERT INTO issue_reads (user_email, issue_id, project_id, last_read_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(user_email, issue_id) DO UPDATE SET last_read_at = MAX(issue_reads.last_read_at, excluded.last_read_at)`,
        )
        .bind(normalizedAuthor, input.issueId, input.projectId, readAt),
      db
        .prepare(
          "DELETE FROM pending_issue_emails WHERE user_email = ? AND issue_id = ?",
        )
        .bind(normalizedAuthor, input.issueId),
    );
  }

  if (typeof db.batch === "function") {
    await db.batch(writeStmts);
  } else {
    for (const stmt of writeStmts) {
      await stmt.run();
    }
  }

  const wakeSuffix =
    clampedHours != null ? ` in ${formatWaitShort(clampedHours)}` : "";

  const event = await appendEvent(db, {
    projectId: input.projectId,
    actor: input.author,
    action: effectiveReassign || clampedHours != null ? "issue.assigned" : "issue.commented",
    summary:
      effectiveReassign || clampedHours != null
        ? `Updated #${existing.number} and assigned to ${nextAssigneeLabel}${wakeSuffix}`
        : `Commented on #${existing.number}: ${input.body.trim().slice(0, 90)}`,
    targetType: "issue",
    targetId: existing.id,
    causeEventId: input.causeEventId ?? null,
    metadata: {
      issueNumber: existing.number,
      hasReceipt: Boolean(input.receipt?.trim()),
      reassignTo: effectiveReassign ?? null,
      nextWakeAt,
    },
  });

  const issue = (await getIssueById(db, input.projectId, existing.id))!;
  const comment: IssueComment = {
    id,
    issueId: existing.id,
    projectId: input.projectId,
    author: input.author,
    body: input.body.trim(),
    receipt: input.receipt?.trim() || null,
    proposedDocEdit: commentProposedDocEdit,
    actions: commentActions,
    vaultRequests: commentVaultRequests,
    createdAt: now,
  };
  return { comment, issue, event };
};

export const reassignIssue = async (
  db: D1Database,
  input: {
    projectId: string;
    issueId: string;
    actor: string;
    reassignTo: AssigneeType;
    reassignLabel?: string;
    waitHours?: number | null;
    causeEventId?: string | null;
  },
): Promise<{ issue: Issue; event: LedgerEvent }> => {
  const existing = await getIssueById(db, input.projectId, input.issueId);
  if (!existing) throw new Error(`Issue ${input.issueId} not found`);

  const now = Date.now();
  let nextAssigneeLabel: string;
  if (input.reassignTo === "bot") {
    nextAssigneeLabel =
      input.reassignLabel?.trim() ||
      (input.actor && !input.actor.includes("@") ? input.actor.trim() : null) ||
      (existing.assigneeType === "bot" && existing.assigneeLabel
        ? existing.assigneeLabel
        : "claire");
  } else {
    const proj = await getProjectById(db, input.projectId);
    nextAssigneeLabel = proj
      ? await resolveHumanAssigneeEmail(db, proj, input.reassignLabel)
      : input.reassignLabel?.trim().toLowerCase() || DEFAULT_OWNER_EMAIL;
  }

  let nextWakeAt: number | null = null;
  let clampedHours: number | null = null;
  if (input.reassignTo === "bot" && input.waitHours !== undefined) {
    const resolved = resolveNextWakeAt("bot", input.waitHours, now);
    nextWakeAt = resolved.nextWakeAt;
    clampedHours = resolved.clampedHours;
  }

  await db
    .prepare(
      `UPDATE issues
       SET assignee_type = ?, assignee_label = ?, next_wake_at = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(
      input.reassignTo,
      nextAssigneeLabel,
      nextWakeAt,
      now,
      existing.id,
    )
    .run();

  if (input.reassignTo === "human" && nextAssigneeLabel.includes("@")) {
    await clearIssueNotificationForUser(db, {
      issueId: existing.id,
      userEmail: nextAssigneeLabel,
    });
  }

  const wakeSuffix =
    clampedHours != null ? ` in ${formatWaitShort(clampedHours)}` : "";
  const event = await appendEvent(db, {
    projectId: input.projectId,
    actor: input.actor,
    action: "issue.assigned",
    summary: `Reassigned #${existing.number} to ${nextAssigneeLabel}${wakeSuffix}`,
    targetType: "issue",
    targetId: existing.id,
    causeEventId: input.causeEventId ?? null,
    metadata: {
      issueNumber: existing.number,
      reassignTo: input.reassignTo,
      nextWakeAt,
    },
  });

  const issue = (await getIssueById(db, input.projectId, existing.id))!;
  return { issue, event };
};

const recordIssueClosure = async (
  db: D1Database,
  input: {
    projectId: string;
    issue: Issue;
    actor: string;
    commentBody: string;
    closureReceipt: string;
    eventSummary: string;
    model?: string | null;
    turnId?: string | null;
  },
): Promise<{ issue: Issue; event: LedgerEvent }> => {
  const now = Date.now();
  await db
    .prepare(
      `UPDATE issues
       SET status = 'closed', closure_receipt = ?, next_wake_at = NULL, closed_at = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(input.closureReceipt, now, now, input.issue.id)
    .run();

  await clearAllIssueNotifications(db, input.issue.id);
  await clearAllIssueSnoozes(db, input.issue.id);

  const commentModel = input.model?.trim() ? input.model.trim().slice(0, 120) : null;
  const commentTurnId = input.turnId?.trim() ? input.turnId.trim().slice(0, 80) : null;

  await db
    .prepare(
      `INSERT INTO issue_comments (id, issue_id, project_id, author, body, receipt, created_at, model, turn_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      newId("cmt"),
      input.issue.id,
      input.projectId,
      input.actor,
      input.commentBody,
      input.closureReceipt,
      now,
      commentModel,
      commentTurnId,
    )
    .run();

  const event = await appendEvent(db, {
    projectId: input.projectId,
    actor: input.actor,
    action: "issue.closed",
    summary: input.eventSummary,
    targetType: "issue",
    targetId: input.issue.id,
    metadata: {
      issueNumber: input.issue.number,
      closureReceipt: input.closureReceipt,
    },
  });

  const issue = (await getIssueById(db, input.projectId, input.issue.id))!;
  return { issue, event };
};

export const recordExperimentVerdict = async (
  db: D1Database,
  input: {
    projectId: string;
    issueId: string;
    verdict: "scale" | "pivot" | "kill";
    learning: string;
    actor?: string;
    closeIssue?: boolean;
    closureReceipt?: string | null;
    model?: string | null;
    turnId?: string | null;
    now?: number;
  },
): Promise<{ issue: Issue; event: LedgerEvent }> => {
  const verdict = String(input.verdict ?? "").trim().toLowerCase();
  if (verdict !== "scale" && verdict !== "pivot" && verdict !== "kill") {
    throw new Error("verdict must be 'scale', 'pivot', or 'kill'");
  }
  const learning = input.learning.trim().slice(0, 800);
  if (!learning) {
    throw new Error("learning is required when recording an experiment verdict");
  }

  const existing = await getIssueById(db, input.projectId, input.issueId);
  if (!existing) throw new Error(`Issue ${input.issueId} not found`);
  if (existing.kind !== "experiment" || !existing.experiment) {
    throw new Error(`Issue #${existing.number} is not an experiment issue`);
  }

  const now = input.now ?? Date.now();
  const actor = input.actor?.trim() || "claire";
  const nextExperiment: ExperimentSpec = {
    ...existing.experiment,
    verdict,
    learning,
    verdictAt: now,
  };

  await db
    .prepare(
      `UPDATE issues
       SET experiment_json = ?, next_wake_at = NULL, updated_at = ?
       WHERE id = ? AND project_id = ?`,
    )
    .bind(JSON.stringify(nextExperiment), now, existing.id, input.projectId)
    .run();

  const shouldClose = input.closeIssue !== false && existing.status === "open";
  if (shouldClose) {
    const receipt =
      input.closureReceipt?.trim() ||
      `verdict:${verdict} — ${learning.slice(0, 140)}`;
    const closed = await recordIssueClosure(db, {
      projectId: input.projectId,
      issue: { ...existing, experiment: nextExperiment },
      actor,
      commentBody: `**Experiment verdict: ${verdict.toUpperCase()}**\n\n${learning}`,
      closureReceipt: receipt,
      eventSummary: `Experiment #${existing.number} verdict: ${verdict.toUpperCase()} — ${learning.slice(0, 100)}`,
      model: input.model,
      turnId: input.turnId,
    });
    return closed;
  }

  await addIssueComment(db, {
    projectId: input.projectId,
    issueId: existing.id,
    author: actor,
    body: `**Experiment verdict: ${verdict.toUpperCase()}**\n\n${learning}`,
    receipt: input.closureReceipt?.trim() || `verdict:${verdict}`,
    model: input.model,
    turnId: input.turnId,
  });

  const event = await appendEvent(db, {
    projectId: input.projectId,
    actor,
    action: "experiment.verdict",
    summary: `Experiment #${existing.number} verdict: ${verdict.toUpperCase()} — ${learning.slice(0, 100)}`,
    targetType: "issue",
    targetId: existing.id,
    metadata: {
      issueNumber: existing.number,
      verdict,
      lever: nextExperiment.lever,
      learning,
    },
  });

  const refreshed = (await getIssueById(db, input.projectId, existing.id))!;
  return { issue: refreshed, event };
};

export const closeIssueByClaire = async (
  db: D1Database,
  input: {
    projectId: string;
    issueId: string;
    summary: string;
    closureReceipt: string;
    actor?: string;
    model?: string | null;
    turnId?: string | null;
  },
): Promise<{ issue: Issue; event: LedgerEvent }> => {
  const receipt = input.closureReceipt.trim();
  if (receipt.length < 8) {
    throw new Error(
      "Anti-theater rule: closureReceipt must cite a concrete external receipt (URL, commit SHA, metric, transcript count, or doc@vN).",
    );
  }
  const existing = await getIssueById(db, input.projectId, input.issueId);
  if (!existing) throw new Error(`Issue ${input.issueId} not found`);
  if (existing.status !== "open") {
    throw new Error(`Issue #${existing.number} is already ${existing.status}`);
  }

  return recordIssueClosure(db, {
    projectId: input.projectId,
    issue: existing,
    actor: input.actor?.trim() || "claire",
    commentBody: `Closed: ${input.summary.trim()}`,
    closureReceipt: receipt,
    eventSummary: `Closed #${existing.number} "${existing.title}" (receipt: ${receipt.slice(0, 80)})`,
    model: input.model,
    turnId: input.turnId,
  });
};

export const closeIssueByHuman = async (
  db: D1Database,
  input: {
    projectId: string;
    issueId: string;
    actorEmail: string;
    summary?: string;
    closureReceipt?: string | null;
  },
): Promise<{ issue: Issue; event: LedgerEvent }> => {
  const existing = await getIssueById(db, input.projectId, input.issueId);
  if (!existing) throw new Error(`Issue ${input.issueId} not found`);
  if (existing.status !== "open") {
    throw new Error(`Issue #${existing.number} is already ${existing.status}`);
  }
  const summary = (input.summary ?? "").trim();
  const actor = input.actorEmail.trim().toLowerCase();
  const receipt =
    input.closureReceipt?.trim() ||
    (summary ? `Closed by ${actor}: ${summary}` : `Closed by ${actor}`);

  return recordIssueClosure(db, {
    projectId: input.projectId,
    issue: existing,
    actor,
    commentBody: summary ? `Closed: ${summary}` : "Closed issue",
    closureReceipt: receipt,
    eventSummary: summary
      ? `Closed #${existing.number} "${existing.title}": ${summary.slice(0, 120)}`
      : `Closed #${existing.number} "${existing.title}"`,
  });
};

export const reopenIssueByHuman = async (
  db: D1Database,
  input: {
    projectId: string;
    issueId: string;
    actorEmail: string;
  },
): Promise<{ issue: Issue; event: LedgerEvent }> => {
  const existing = await getIssueById(db, input.projectId, input.issueId);
  if (!existing) throw new Error(`Issue ${input.issueId} not found`);
  if (existing.status === "open") {
    throw new Error(`Issue #${existing.number} is already open`);
  }
  const actor = input.actorEmail.trim().toLowerCase();
  const now = Date.now();
  await db
    .prepare(
      `UPDATE issues
       SET status = 'open',
           assignee_type = 'human',
           assignee_label = ?,
           closure_receipt = NULL,
           next_wake_at = NULL,
           closed_at = NULL,
           updated_at = ?
       WHERE id = ?`,
    )
    .bind(actor, now, existing.id)
    .run();

  const event = await appendEvent(db, {
    projectId: input.projectId,
    actor,
    action: "issue.reopened",
    summary: `Reopened #${existing.number} "${existing.title}"`,
    targetType: "issue",
    targetId: existing.id,
    metadata: {
      issueNumber: existing.number,
    },
  });

  const issue = (await getIssueById(db, input.projectId, existing.id))!;
  return { issue, event };
};

export const closeIssueByAgent = closeIssueByClaire;

export const overrideIssueByHuman = async (
  db: D1Database,
  input: {
    projectId: string;
    issueId: string;
    actorEmail: string;
    reason: string;
  },
): Promise<{ issue: Issue; event: LedgerEvent }> => {
  const existing = await getIssueById(db, input.projectId, input.issueId);
  if (!existing) throw new Error(`Issue ${input.issueId} not found`);
  const reason = input.reason.trim();
  if (reason.length < 3) {
    throw new Error("Override requires a brief reason (logged to immutable ledger).");
  }

  const now = Date.now();
  await db
    .prepare(
      `UPDATE issues
       SET status = 'overridden', closure_receipt = ?, next_wake_at = NULL, closed_at = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(`Override by ${input.actorEmail}: ${reason}`, now, now, existing.id)
    .run();

  await clearAllIssueNotifications(db, existing.id);
  await clearAllIssueSnoozes(db, existing.id);

  await db
    .prepare(
      `INSERT INTO issue_comments (id, issue_id, project_id, author, body, receipt, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(newId("cmt"), existing.id, input.projectId, input.actorEmail, `Override: ${reason}`, "override", now)
    .run();

  const event = await appendEvent(db, {
    projectId: input.projectId,
    actor: input.actorEmail,
    action: "issue.overridden",
    summary: `Overrode #${existing.number} "${existing.title}": ${reason}`,
    targetType: "issue",
    targetId: existing.id,
    metadata: { issueNumber: existing.number, reason },
  });

  const issue = (await getIssueById(db, input.projectId, existing.id))!;
  return { issue, event };
};

export const listEvents = async (
  db: D1Database,
  projectId: string,
  limit = 120,
): Promise<LedgerEvent[]> => {
  const { results } = await db
    .prepare(
      `SELECT * FROM events
       WHERE project_id = ?
         AND action NOT IN ('vault.proxy', 'vault.proxy_blocked')
       ORDER BY timestamp DESC
       LIMIT ?`,
    )
    .bind(projectId, limit)
    .all();
  return (results as Row[]).map(mapEvent);
};

// --- Encrypted Secrets Vault ---

const parseOAuthMetaRow = (raw: unknown): VaultSecretOAuthInfo | null => {
  if (!raw || typeof raw !== "string") return null;
  try {
    const parsed = JSON.parse(raw) as Partial<VaultSecretOAuthInfo>;
    if (!parsed || typeof parsed !== "object") return null;
    const method = parsed.tokenAuthMethod;
    return {
      provider: typeof parsed.provider === "string" ? parsed.provider : null,
      authorizeUrl: String(parsed.authorizeUrl ?? ""),
      tokenUrl: String(parsed.tokenUrl ?? ""),
      clientId: String(parsed.clientId ?? ""),
      scopes: Array.isArray(parsed.scopes) ? parsed.scopes.map(String) : [],
      tokenAuthMethod:
        method === "basic" || method === "body" || method === "none" ? method : "auto",
      usePkce: parsed.usePkce !== false,
      hasRefreshToken: Boolean(parsed.hasRefreshToken),
      hasClientSecret: Boolean(parsed.hasClientSecret),
      expiresAt:
        typeof parsed.expiresAt === "number" && Number.isFinite(parsed.expiresAt)
          ? parsed.expiresAt
          : null,
      lastRefreshedAt:
        typeof parsed.lastRefreshedAt === "number" && Number.isFinite(parsed.lastRefreshedAt)
          ? parsed.lastRefreshedAt
          : null,
      lastRefreshError:
        typeof parsed.lastRefreshError === "string" && parsed.lastRefreshError.trim()
          ? parsed.lastRefreshError
          : null,
    };
  } catch {
    return null;
  }
};

export const normalizeSecretAllowedAgents = (
  raw: unknown,
): string[] | null => {
  if (raw == null) return null;
  if (!Array.isArray(raw)) {
    throw new Error("allowedAgents must be an array of agent handles or null");
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const cleaned = item
      .trim()
      .toLowerCase()
      .replace(/^@+/, "");
    if (!cleaned) continue;
    if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(cleaned)) {
      throw new Error(
        `Invalid agent handle "${item.trim()}" in allowedAgents (use lowercase letters, numbers, - or _).`,
      );
    }
    if (seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out;
};

const parseAllowedAgentsRow = (raw: unknown): string[] | null => {
  if (raw == null || typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed
      .filter((v): v is string => typeof v === "string")
      .map((v) => v.trim().toLowerCase())
      .filter(Boolean);
  } catch {
    return null;
  }
};

const mapVaultSecret = (r: Row): VaultSecret => {
  const kind = String(r.secret_kind ?? "static") === "oauth2" ? "oauth2" : "static";
  const oauth = kind === "oauth2" ? parseOAuthMetaRow(r.oauth_meta_json) : null;
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    name: String(r.name),
    hosts: JSON.parse(String(r.hosts_json || "[]")) as string[],
    allowedAgents: parseAllowedAgentsRow(r.allowed_agents_json),
    hint: String(r.hint),
    kind,
    oauth,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
};

export const normalizeSecretName = (raw: string): string =>
  raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);

const selectVaultSecretRowById = async (
  db: D1Database,
  secretId: string,
): Promise<Row | null> => {
  try {
    return (await db
      .prepare(
        "SELECT id, project_id, name, hosts_json, allowed_agents_json, hint, secret_kind, oauth_meta_json, created_at, updated_at FROM project_secrets WHERE id = ?",
      )
      .bind(secretId)
      .first()) as Row | null;
  } catch {
    return (await db
      .prepare(
        "SELECT id, project_id, name, hosts_json, hint, secret_kind, oauth_meta_json, created_at, updated_at FROM project_secrets WHERE id = ?",
      )
      .bind(secretId)
      .first()) as Row | null;
  }
};

export const listVaultSecrets = async (
  db: D1Database,
  projectId: string,
): Promise<VaultSecret[]> => {
  try {
    const { results } = await db
      .prepare(
        "SELECT id, project_id, name, hosts_json, allowed_agents_json, hint, secret_kind, oauth_meta_json, created_at, updated_at FROM project_secrets WHERE project_id = ? ORDER BY name ASC",
      )
      .bind(projectId)
      .all();
    return (results as Row[]).map(mapVaultSecret);
  } catch {
    const { results } = await db
      .prepare(
        "SELECT id, project_id, name, hosts_json, hint, secret_kind, oauth_meta_json, created_at, updated_at FROM project_secrets WHERE project_id = ? ORDER BY name ASC",
      )
      .bind(projectId)
      .all();
    return (results as Row[]).map(mapVaultSecret);
  }
};

export const listDecryptedVaultSecrets = async (
  db: D1Database,
  masterSecret: string,
  projectId: string,
  onlyNames?: string[],
): Promise<Array<{ name: string; value: string; hosts: string[] }>> => {
  const { results } = await db
    .prepare(
      "SELECT name, encrypted_value, hosts_json FROM project_secrets WHERE project_id = ? ORDER BY name ASC",
    )
    .bind(projectId)
    .all();

  const filterSet =
    onlyNames && onlyNames.length > 0
      ? new Set(onlyNames.map((n) => n.trim().toLowerCase()))
      : null;

  const out: Array<{ name: string; value: string; hosts: string[] }> = [];
  for (const r of results as Row[]) {
    const name = String(r.name);
    if (filterSet && !filterSet.has(name.toLowerCase())) continue;
    const value = await decryptSecretValue(masterSecret, String(r.encrypted_value));
    const hosts = JSON.parse(String(r.hosts_json || "[]")) as string[];
    out.push({ name, value, hosts });
  }
  return out;
};

export const normalizeSecretHosts = (rawHosts: string[]): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of rawHosts) {
    const cleaned = raw
      .trim()
      .replace(/^https?:\/\//i, "")
      .replace(/\/.*$/, "");
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
};

export const upsertVaultSecret = async (
  db: D1Database,
  masterSecret: string,
  input: {
    projectId: string;
    actorEmail: string;
    name: string;
    value: string;
    hosts: string[];
    allowedAgents?: string[] | null;
  },
): Promise<{ secret: VaultSecret; event: LedgerEvent }> => {
  const name = normalizeSecretName(input.name);
  if (!name) throw new Error("Secret name is required");
  const value = input.value.trim();
  if (!value) throw new Error("Secret value is required");

  const hosts = normalizeSecretHosts(input.hosts);
  const hasAllowedAgentsUpdate = input.allowedAgents !== undefined;
  const allowedAgents = hasAllowedAgentsUpdate
    ? normalizeSecretAllowedAgents(input.allowedAgents)
    : undefined;
  const allowedAgentsJson =
    allowedAgents === undefined
      ? undefined
      : allowedAgents === null
        ? null
        : JSON.stringify(allowedAgents);
  const encrypted = await encryptSecretValue(masterSecret, value);
  const hint = maskSecretValue(value);
  const now = Date.now();

  const existing = (await db
    .prepare(
      "SELECT id FROM project_secrets WHERE project_id = ? AND name = ? LIMIT 1",
    )
    .bind(input.projectId, name)
    .first()) as Row | null;

  let id: string;
  let action: string;
  if (existing) {
    id = String(existing.id);
    action = "secret.updated";
    if (hasAllowedAgentsUpdate) {
      try {
        await db
          .prepare(
            "UPDATE project_secrets SET encrypted_value = ?, hosts_json = ?, allowed_agents_json = ?, hint = ?, secret_kind = 'static', oauth_meta_json = NULL, encrypted_oauth_json = NULL, updated_at = ? WHERE id = ?",
          )
          .bind(
            encrypted,
            JSON.stringify(hosts),
            allowedAgentsJson ?? null,
            hint,
            now,
            id,
          )
          .run();
      } catch {
        await db
          .prepare(
            "UPDATE project_secrets SET encrypted_value = ?, hosts_json = ?, hint = ?, secret_kind = 'static', oauth_meta_json = NULL, encrypted_oauth_json = NULL, updated_at = ? WHERE id = ?",
          )
          .bind(encrypted, JSON.stringify(hosts), hint, now, id)
          .run();
      }
    } else {
      await db
        .prepare(
          "UPDATE project_secrets SET encrypted_value = ?, hosts_json = ?, hint = ?, secret_kind = 'static', oauth_meta_json = NULL, encrypted_oauth_json = NULL, updated_at = ? WHERE id = ?",
        )
        .bind(encrypted, JSON.stringify(hosts), hint, now, id)
        .run();
    }
  } else {
    id = newId("sec");
    action = "secret.added";
    if (hasAllowedAgentsUpdate && allowedAgentsJson !== null) {
      try {
        await db
          .prepare(
            `INSERT INTO project_secrets (id, project_id, name, encrypted_value, hosts_json, allowed_agents_json, hint, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            id,
            input.projectId,
            name,
            encrypted,
            JSON.stringify(hosts),
            allowedAgentsJson,
            hint,
            now,
            now,
          )
          .run();
      } catch {
        await db
          .prepare(
            `INSERT INTO project_secrets (id, project_id, name, encrypted_value, hosts_json, hint, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(id, input.projectId, name, encrypted, JSON.stringify(hosts), hint, now, now)
          .run();
      }
    } else {
      await db
        .prepare(
          `INSERT INTO project_secrets (id, project_id, name, encrypted_value, hosts_json, hint, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(id, input.projectId, name, encrypted, JSON.stringify(hosts), hint, now, now)
        .run();
    }
  }

  const agentsSummary =
    allowedAgents !== undefined && allowedAgents !== null
      ? `; agents: ${allowedAgents.length > 0 ? allowedAgents.map((a) => `@${a}`).join(", ") : "none"}`
      : "";
  const event = await appendEvent(db, {
    projectId: input.projectId,
    actor: input.actorEmail,
    action,
    summary: `${action === "secret.added" ? "Added" : "Updated"} vault secret "${name}"${
      hosts.length > 0 || agentsSummary
        ? ` (${[hosts.length > 0 ? `hosts: ${hosts.join(", ")}` : "", agentsSummary.replace(/^; /, "")].filter(Boolean).join("; ")})`
        : ""
    }`,
    targetType: "secret",
    targetId: id,
    metadata: {
      name,
      hosts,
      ...(allowedAgents !== undefined ? { allowedAgents } : {}),
    },
  });

  const row = (await selectVaultSecretRowById(db, id)) as Row;
  return { secret: mapVaultSecret(row), event };
};

const sameStringArrayOrNull = (
  a: string[] | null,
  b: string[] | null,
): boolean => {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  if (a.length !== b.length) return false;
  return a.every((v, i) => v === b[i]);
};

export const updateVaultSecretHosts = async (
  db: D1Database,
  masterSecret: string,
  input: {
    projectId: string;
    secretId: string;
    actorEmail: string;
    hosts?: string[];
    allowedAgents?: string[] | null;
  },
): Promise<{
  secret: VaultSecret;
  value: string;
  changed: boolean;
  event: LedgerEvent | null;
}> => {
  let existing: Row | null = null;
  try {
    existing = (await db
      .prepare(
        "SELECT id, project_id, name, encrypted_value, hosts_json, allowed_agents_json, hint, secret_kind, oauth_meta_json, created_at, updated_at FROM project_secrets WHERE id = ? AND project_id = ? LIMIT 1",
      )
      .bind(input.secretId, input.projectId)
      .first()) as Row | null;
  } catch {
    existing = (await db
      .prepare(
        "SELECT id, project_id, name, encrypted_value, hosts_json, hint, created_at, updated_at FROM project_secrets WHERE id = ? AND project_id = ? LIMIT 1",
      )
      .bind(input.secretId, input.projectId)
      .first()) as Row | null;
  }
  if (!existing) throw new Error("Secret not found");

  const previousHosts = JSON.parse(String(existing.hosts_json || "[]")) as string[];
  const nextHosts =
    input.hosts !== undefined ? normalizeSecretHosts(input.hosts) : previousHosts;
  const hostsChanged =
    input.hosts !== undefined &&
    (nextHosts.length !== previousHosts.length ||
      nextHosts.some((h, i) => h !== previousHosts[i]));

  const previousAllowedAgents = parseAllowedAgentsRow(
    existing.allowed_agents_json,
  );
  const nextAllowedAgents =
    input.allowedAgents !== undefined
      ? normalizeSecretAllowedAgents(input.allowedAgents)
      : previousAllowedAgents;
  const agentsChanged =
    input.allowedAgents !== undefined &&
    !sameStringArrayOrNull(nextAllowedAgents, previousAllowedAgents);

  const changed = hostsChanged || agentsChanged;
  const value = await decryptSecretValue(
    masterSecret,
    String(existing.encrypted_value),
  );

  if (!changed) {
    return {
      secret: mapVaultSecret(existing),
      value,
      changed: false,
      event: null,
    };
  }

  const now = Date.now();
  const name = String(existing.name);
  if (agentsChanged) {
    const allowedAgentsJson =
      nextAllowedAgents === null ? null : JSON.stringify(nextAllowedAgents);
    await db
      .prepare(
        "UPDATE project_secrets SET hosts_json = ?, allowed_agents_json = ?, updated_at = ? WHERE id = ?",
      )
      .bind(JSON.stringify(nextHosts), allowedAgentsJson, now, input.secretId)
      .run();
  } else {
    await db
      .prepare("UPDATE project_secrets SET hosts_json = ?, updated_at = ? WHERE id = ?")
      .bind(JSON.stringify(nextHosts), now, input.secretId)
      .run();
  }

  const summaryParts: string[] = [];
  if (hostsChanged) {
    summaryParts.push(
      `hosts ${nextHosts.length > 0 ? `(${nextHosts.join(", ")})` : "(none)"}`,
    );
  }
  if (agentsChanged) {
    summaryParts.push(
      `agent access (${
        nextAllowedAgents === null
          ? "all agents"
          : nextAllowedAgents.length > 0
            ? nextAllowedAgents.map((a) => `@${a}`).join(", ")
            : "no agents"
      })`,
    );
  }
  const event = await appendEvent(db, {
    projectId: input.projectId,
    actor: input.actorEmail,
    action: "secret.updated",
    summary: `Updated ${summaryParts.join(" and ")} for vault secret "${name}"`,
    targetType: "secret",
    targetId: input.secretId,
    metadata: {
      name,
      hosts: nextHosts,
      previousHosts,
      allowedAgents: nextAllowedAgents,
      previousAllowedAgents,
    },
  });

  const updatedRow = (await selectVaultSecretRowById(db, input.secretId)) as Row;
  return {
    secret: mapVaultSecret(updatedRow),
    value,
    changed: true,
    event,
  };
};

export const deleteVaultSecret = async (
  db: D1Database,
  projectId: string,
  secretId: string,
  actorEmail: string,
): Promise<{ name: string; event: LedgerEvent }> => {
  const row = (await db
    .prepare("SELECT id, name FROM project_secrets WHERE id = ? AND project_id = ? LIMIT 1")
    .bind(secretId, projectId)
    .first()) as Row | null;
  if (!row) throw new Error("Secret not found");

  const name = String(row.name);

  await db
    .prepare("DELETE FROM project_secrets WHERE id = ?")
    .bind(secretId)
    .run();

  const event = await appendEvent(db, {
    projectId,
    actor: actorEmail,
    action: "secret.deleted",
    summary: `Removed vault secret "${name}"`,
    targetType: "secret",
    targetId: secretId,
  });

  return { name, event };
};

const parseSecretsUsedJson = (raw: unknown): string[] => {
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s): s is string => typeof s === "string")
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
};

const parseMetadataJson = (raw: unknown): Record<string, unknown> | null => {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
};

const mapVaultAccessLog = (r: Row): VaultAccessLog => ({
  id: String(r.id),
  projectId: String(r.project_id),
  timestamp: Number(r.timestamp),
  actor: String(r.actor),
  action:
    String(r.action) === "vault.proxy_blocked"
      ? "vault.proxy_blocked"
      : "vault.proxy",
  method: r.method ? String(r.method) : null,
  host: r.host ? String(r.host) : null,
  path: r.path ? String(r.path) : null,
  status:
    r.status !== null && r.status !== undefined && Number.isFinite(Number(r.status))
      ? Number(r.status)
      : null,
  secretsUsed: parseSecretsUsedJson(r.secrets_used_json),
  errorCode: r.error_code ? String(r.error_code) : null,
  summary: String(r.summary),
  metadata: parseMetadataJson(r.metadata_json),
});

export const appendVaultAccessLog = async (
  db: D1Database,
  input: {
    projectId: string;
    actor: string;
    action: VaultAccessLogAction;
    method?: string | null;
    host?: string | null;
    path?: string | null;
    status?: number | null;
    secretsUsed?: string[];
    errorCode?: string | null;
    summary: string;
    metadata?: Record<string, unknown> | null;
  },
): Promise<VaultAccessLog> => {
  const id = newId("val");
  const timestamp = Date.now();
  const secretsUsed = (input.secretsUsed ?? [])
    .map((s) => s.trim())
    .filter(Boolean);
  const metadataJson = input.metadata ? JSON.stringify(input.metadata) : null;

  await db
    .prepare(
      `INSERT INTO vault_access_logs
       (id, project_id, timestamp, actor, action, method, host, path, status, secrets_used_json, error_code, summary, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      input.projectId,
      timestamp,
      input.actor,
      input.action,
      input.method ?? null,
      input.host ?? null,
      input.path ?? null,
      input.status ?? null,
      JSON.stringify(secretsUsed),
      input.errorCode ?? null,
      input.summary,
      metadataJson,
    )
    .run();

  return {
    id,
    projectId: input.projectId,
    timestamp,
    actor: input.actor,
    action: input.action,
    method: input.method ?? null,
    host: input.host ?? null,
    path: input.path ?? null,
    status: input.status ?? null,
    secretsUsed,
    errorCode: input.errorCode ?? null,
    summary: input.summary,
    metadata: input.metadata ?? null,
  };
};

export const listVaultAccessLogs = async (
  db: D1Database,
  projectId: string,
  opts?: { limit?: number; secretName?: string | null },
): Promise<VaultAccessLog[]> => {
  const rawLimit = opts?.limit ?? 150;
  const limit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(500, Math.floor(rawLimit)))
    : 150;
  const cleanSecret = opts?.secretName?.trim().toLowerCase() ?? "";

  try {
    const { results } = cleanSecret
      ? await db
          .prepare(
            `SELECT * FROM vault_access_logs
             WHERE project_id = ?
               AND json_valid(secrets_used_json)
               AND EXISTS (
                 SELECT 1 FROM json_each(secrets_used_json) WHERE lower(value) = ?
               )
             ORDER BY timestamp DESC
             LIMIT ?`,
          )
          .bind(projectId, cleanSecret, limit)
          .all()
      : await db
          .prepare(
            `SELECT * FROM vault_access_logs
             WHERE project_id = ?
             ORDER BY timestamp DESC
             LIMIT ?`,
          )
          .bind(projectId, limit)
          .all();
    return (results as Row[]).map(mapVaultAccessLog);
  } catch {
    // Gracefully handle pre-migration DBs/mocks
    return [];
  }
};

// --- Live Agent Activity Runs ---

const STALE_RUN_MS = 4 * 60_000;

const mapAgentRun = (r: Row): AgentRun => {
  const status = String(r.status) as "running" | "done" | "failed";
  const updatedAt = Number(r.updated_at);
  // Prevent orphaned runs from appearing stuck forever if an agent forgets finish_cycle
  const effectiveStatus =
    status === "running" && Date.now() - updatedAt > STALE_RUN_MS
      ? "done"
      : status;
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    agentName: String(r.agent_name),
    role: String(r.role) as "claire" | "worker",
    issueId: r.issue_id ? String(r.issue_id) : null,
    issueNumber:
      r.issue_number !== null && r.issue_number !== undefined
        ? Number(r.issue_number)
        : null,
    status: effectiveStatus,
    currentStep: String(r.current_step),
    conversationsLink: r.conversations_link
      ? String(r.conversations_link)
      : null,
    startedAt: Number(r.started_at),
    updatedAt,
    finishedAt: r.finished_at
      ? Number(r.finished_at)
      : effectiveStatus !== "running"
        ? updatedAt
        : null,
  };
};

export const listAgentRuns = async (
  db: D1Database,
  projectId: string,
  limit = 25,
): Promise<AgentRun[]> => {
  const { results } = await db
    .prepare(
      `SELECT * FROM agent_runs WHERE project_id = ?
       ORDER BY CASE status WHEN 'running' THEN 0 ELSE 1 END, updated_at DESC
       LIMIT ?`,
    )
    .bind(projectId, limit)
    .all();
  return (results as Row[]).map(mapAgentRun);
};

export const listRunningAgentRunsByProjectIds = async (
  db: D1Database,
  projectIds: string[],
): Promise<Map<string, AgentRun[]>> => {
  const result = new Map<string, AgentRun[]>();
  if (projectIds.length === 0) return result;
  const uniqueIds = Array.from(new Set(projectIds));
  const placeholders = uniqueIds.map(() => "?").join(", ");
  try {
    const { results } = await db
      .prepare(
        `SELECT * FROM agent_runs
         WHERE project_id IN (${placeholders}) AND status = 'running'
         ORDER BY updated_at DESC`,
      )
      .bind(...uniqueIds)
      .all();
    for (const row of (results ?? []) as Row[]) {
      const run = mapAgentRun(row);
      if (run.status !== "running") continue;
      const list = result.get(run.projectId) ?? [];
      list.push(run);
      result.set(run.projectId, list);
    }
  } catch {
    // Gracefully handle pre-migration DBs/mocks
  }
  return result;
};

export type LiveStatusIssueSummary = Pick<
  Issue,
  "id" | "projectId" | "number" | "title" | "status" | "assigneeType" | "nextWakeAt"
>;

export const listLiveStatusIssuesByProjectIds = async (
  db: D1Database,
  projectIds: string[],
  now = Date.now(),
): Promise<Map<string, LiveStatusIssueSummary[]>> => {
  const result = new Map<string, LiveStatusIssueSummary[]>();
  if (projectIds.length === 0) return result;
  const uniqueIds = Array.from(new Set(projectIds));
  const placeholders = uniqueIds.map(() => "?").join(", ");
  const recentCutoff = now - WORKER_RUN_STALE_MS;
  try {
    const { results } = await db
      .prepare(
        `SELECT id, project_id, number, title, status, assignee_type, next_wake_at
         FROM issues
         WHERE project_id IN (${placeholders})
           AND (status = 'open' OR updated_at >= ?)`,
      )
      .bind(...uniqueIds, recentCutoff)
      .all();
    for (const row of (results ?? []) as Row[]) {
      const projectId = String(row.project_id ?? "");
      if (!projectId) continue;
      const list = result.get(projectId) ?? [];
      list.push({
        id: String(row.id),
        projectId,
        number: Number(row.number),
        title: String(row.title ?? ""),
        status: String(row.status) as IssueStatus,
        assigneeType: String(row.assignee_type) as AssigneeType,
        nextWakeAt:
          row.next_wake_at === null || row.next_wake_at === undefined
            ? null
            : Number(row.next_wake_at),
      });
      result.set(projectId, list);
    }
  } catch {
    // Gracefully handle pre-migration DBs/mocks
  }
  return result;
};

export const startAgentRun = async (
  db: D1Database,
  input: {
    projectId: string;
    agentName: string;
    role: "claire" | "worker";
    currentStep: string;
    issueId?: string | null;
    issueNumber?: number | null;
    conversationsLink?: string | null;
  },
): Promise<AgentRun> => {
  const now = Date.now();
  // Close any previous running row for the same agent so only 1 live row per agent exists
  if (input.role === "claire") {
    await db
      .prepare(
        `UPDATE agent_runs
         SET status = 'done', finished_at = COALESCE(finished_at, ?), updated_at = ?
         WHERE project_id = ? AND role = 'claire' AND status = 'running'`,
      )
      .bind(now, now, input.projectId)
      .run();
  } else if (input.issueId) {
    await db
      .prepare(
        `UPDATE agent_runs
         SET status = 'done', finished_at = COALESCE(finished_at, ?), updated_at = ?
         WHERE project_id = ? AND issue_id = ? AND status = 'running'`,
      )
      .bind(now, now, input.projectId, input.issueId)
      .run();
  }

  const id = newId("run");
  await db
    .prepare(
      `INSERT INTO agent_runs
       (id, project_id, agent_name, role, issue_id, issue_number, status, current_step, conversations_link, started_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'running', ?, ?, ?, ?)`,
    )
    .bind(
      id,
      input.projectId,
      input.agentName,
      input.role,
      input.issueId ?? null,
      input.issueNumber ?? null,
      input.currentStep,
      input.conversationsLink ?? null,
      now,
      now,
    )
    .run();

  return {
    id,
    projectId: input.projectId,
    agentName: input.agentName,
    role: input.role,
    issueId: input.issueId ?? null,
    issueNumber: input.issueNumber ?? null,
    status: "running",
    currentStep: input.currentStep,
    conversationsLink: input.conversationsLink ?? null,
    startedAt: now,
    updatedAt: now,
    finishedAt: null,
  };
};

export const updateClaireRunStep = async (
  db: D1Database,
  projectId: string,
  currentStep: string,
  conversationsLink?: string | null,
  agentName = "claire",
  now = Date.now(),
): Promise<AgentRun> => {
  const active = (await db
    .prepare(
      "SELECT * FROM agent_runs WHERE project_id = ? AND role = 'claire' AND status = 'running' ORDER BY updated_at DESC LIMIT 1",
    )
    .bind(projectId)
    .first()) as Row | null;

  if (active) {
    const lastActivityAt = Math.max(
      Number(active.updated_at || 0),
      Number(active.started_at || 0),
    );
    if (lastActivityAt > 0 && now - lastActivityAt < CLAIRE_RUN_STALE_MS) {
      await db
        .prepare(
          `UPDATE agent_runs
           SET agent_name = ?, current_step = ?, conversations_link = COALESCE(?, conversations_link), updated_at = ?
           WHERE id = ?`,
        )
        .bind(agentName, currentStep, conversationsLink ?? null, now, String(active.id))
        .run();
      return mapAgentRun({
        ...active,
        agent_name: agentName,
        current_step: currentStep,
        conversations_link: conversationsLink ?? active.conversations_link ?? null,
        status: "running",
        updated_at: now,
      });
    }

    await db
      .prepare(
        `UPDATE agent_runs
         SET status = 'done', finished_at = COALESCE(finished_at, updated_at, ?)
         WHERE project_id = ? AND role = 'claire' AND status = 'running'`,
      )
      .bind(now, projectId)
      .run();
  }
  return await startAgentRun(db, {
    projectId,
    agentName,
    role: "claire",
    currentStep,
    conversationsLink: conversationsLink ?? null,
  });
};

export const finishAllRunningAgentRuns = async (
  db: D1Database,
  projectId: string,
  summary: string,
  status: "done" | "failed" = "done",
  now = Date.now(),
): Promise<void> => {
  await db
    .prepare(
      `UPDATE agent_runs
       SET status = ?, current_step = ?, finished_at = ?, updated_at = ?
       WHERE project_id = ? AND status = 'running'`,
    )
    .bind(status, summary, now, now, projectId)
    .run();
};

export const finishAgentRun = async (
  db: D1Database,
  input: {
    projectId: string;
    role: "claire" | "worker";
    issueId?: string | null;
    status: "done" | "failed";
    summary: string;
  },
): Promise<void> => {
  const now = Date.now();
  if (input.role === "claire") {
    await db
      .prepare(
        `UPDATE agent_runs
         SET status = ?, current_step = ?, finished_at = ?, updated_at = ?
         WHERE project_id = ? AND role = 'claire' AND status = 'running'`,
      )
      .bind(input.status, input.summary, now, now, input.projectId)
      .run();
  } else if (input.issueId) {
    await db
      .prepare(
        `UPDATE agent_runs
         SET status = ?, current_step = ?, finished_at = ?, updated_at = ?
         WHERE project_id = ? AND issue_id = ? AND status = 'running'`,
      )
      .bind(input.status, input.summary, now, now, input.projectId, input.issueId)
      .run();
  }
};

export const touchIssueWorkerRun = async (
  db: D1Database,
  input: {
    projectId: string;
    issueId: string;
    issueNumber: number;
    currentStep: string;
    conversationsLink?: string | null;
    agentName?: string;
  },
): Promise<void> => {
  const now = Date.now();
  const agentName = input.agentName?.trim() || "claire";
  const active = (await db
    .prepare(
      `SELECT id, started_at, updated_at FROM agent_runs
       WHERE project_id = ? AND role = 'worker' AND issue_id = ? AND status = 'running'
       ORDER BY updated_at DESC LIMIT 1`,
    )
    .bind(input.projectId, input.issueId)
    .first()) as Row | null;

  const activeLastActivity = active
    ? Math.max(Number(active.updated_at || 0), Number(active.started_at || 0))
    : 0;

  if (active && activeLastActivity > 0 && now - activeLastActivity < WORKER_RUN_STALE_MS) {
    await db
      .prepare(
        `UPDATE agent_runs
         SET agent_name = ?, current_step = ?, issue_number = ?, conversations_link = COALESCE(?, conversations_link), updated_at = ?
         WHERE id = ?`,
      )
      .bind(
        agentName,
        input.currentStep,
        input.issueNumber,
        input.conversationsLink ?? null,
        now,
        String(active.id),
      )
      .run();
  } else {
    if (active) {
      await db
        .prepare(
          `UPDATE agent_runs
           SET status = 'done', finished_at = COALESCE(finished_at, updated_at, ?)
           WHERE project_id = ? AND role = 'worker' AND issue_id = ? AND status = 'running'`,
        )
        .bind(now, input.projectId, input.issueId)
        .run();
    }
    await startAgentRun(db, {
      projectId: input.projectId,
      agentName,
      role: "worker",
      issueId: input.issueId,
      issueNumber: input.issueNumber,
      currentStep: input.currentStep,
      conversationsLink: input.conversationsLink ?? null,
    });
  }
};

export interface UntrackedClaireIssue {
  id: string;
  number: number;
  title: string;
}

export const reconcileWorkerRunsOnFinishCycle = async (
  db: D1Database,
  input: {
    projectId: string;
    activeIssueNumbers?: number[];
    activeIssueIds?: string[];
    conversationsLink?: string | null;
  },
): Promise<{
  activeIssueNumbers: number[];
  untrackedClaireIssues: UntrackedClaireIssue[];
}> => {
  const now = Date.now();
  const { results: openRows } = await db
    .prepare(
      `SELECT id, number, title, assignee_type, next_wake_at, parent_issue_id
       FROM issues
       WHERE project_id = ? AND status = 'open'
       ORDER BY number ASC`,
    )
    .bind(input.projectId)
    .all();

  const openIssues = (openRows as Row[]).map((r) => ({
    id: String(r.id),
    number: Number(r.number),
    title: String(r.title),
    assigneeType: String(r.assignee_type) as AssigneeType,
    nextWakeAt: r.next_wake_at == null ? null : Number(r.next_wake_at),
    parentIssueId: r.parent_issue_id ? String(r.parent_issue_id) : null,
  }));

  const requestedNums = new Set(
    (input.activeIssueNumbers ?? []).filter(
      (n) => Number.isInteger(n) && n > 0,
    ),
  );
  const requestedIds = new Set(
    (input.activeIssueIds ?? []).map((id) => id.trim()).filter(Boolean),
  );

  const activeIssues = openIssues.filter(
    (issue) =>
      issue.assigneeType === "bot" &&
      (issue.nextWakeAt == null || issue.nextWakeAt <= now) &&
      (requestedNums.has(issue.number) || requestedIds.has(issue.id)),
  );
  const activeIdSet = new Set(activeIssues.map((i) => i.id));

  const { results: runningWorkerRows } = await db
    .prepare(
      `SELECT id, issue_id FROM agent_runs
       WHERE project_id = ? AND role = 'worker' AND status = 'running'`,
    )
    .bind(input.projectId)
    .all();

  for (const row of runningWorkerRows as Row[]) {
    const issueId = row.issue_id ? String(row.issue_id) : null;
    if (!issueId || !activeIdSet.has(issueId)) {
      await db
        .prepare(
          `UPDATE agent_runs
           SET status = 'done', finished_at = ?, updated_at = ?
           WHERE id = ?`,
        )
        .bind(now, now, String(row.id))
        .run();
    }
  }

  for (const issue of activeIssues) {
    await touchIssueWorkerRun(db, {
      projectId: input.projectId,
      issueId: issue.id,
      issueNumber: issue.number,
      currentStep: "Background worker running",
      conversationsLink: input.conversationsLink ?? null,
    });
  }

  const parentIdsWithOpenChildren = new Set<string>();
  for (const issue of openIssues) {
    if (issue.parentIssueId) {
      parentIdsWithOpenChildren.add(issue.parentIssueId);
    }
  }

  const untrackedClaireIssues: UntrackedClaireIssue[] = openIssues
    .filter(
      (issue) =>
        issue.assigneeType === "bot" &&
        (issue.nextWakeAt == null || issue.nextWakeAt <= now) &&
        !activeIdSet.has(issue.id) &&
        !parentIdsWithOpenChildren.has(issue.id),
    )
    .map((issue) => ({
      id: issue.id,
      number: issue.number,
      title: issue.title,
    }));

  return {
    activeIssueNumbers: activeIssues.map((i) => i.number),
    untrackedClaireIssues,
  };
};

// --- Web Push Subscriptions (PWA notification dot & push alerts) ---

export interface PushSubscriptionRecord {
  endpoint: string;
  userEmail: string;
  p256dh: string;
  auth: string;
  userAgent: string | null;
  createdAt: number;
  updatedAt: number;
}

export const upsertPushSubscription = async (
  db: D1Database,
  input: {
    userEmail: string;
    endpoint: string;
    p256dh: string;
    auth: string;
    userAgent?: string | null;
  },
): Promise<void> => {
  const email = input.userEmail.trim().toLowerCase();
  const endpoint = input.endpoint.trim();
  const p256dh = input.p256dh.trim();
  const auth = input.auth.trim();
  const userAgent = input.userAgent?.trim().slice(0, 250) || null;
  const now = Date.now();
  await db
    .prepare(
      `INSERT INTO push_subscriptions
         (endpoint, user_email, p256dh, auth, user_agent, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET
         user_email = excluded.user_email,
         p256dh = excluded.p256dh,
         auth = excluded.auth,
         user_agent = excluded.user_agent,
         updated_at = excluded.updated_at`,
    )
    .bind(endpoint, email, p256dh, auth, userAgent, now, now)
    .run();
};

export const deletePushSubscription = async (
  db: D1Database,
  userEmail: string,
  endpoint: string,
): Promise<void> => {
  const email = userEmail.trim().toLowerCase();
  await db
    .prepare(
      "DELETE FROM push_subscriptions WHERE endpoint = ? AND lower(user_email) = ?",
    )
    .bind(endpoint.trim(), email)
    .run();
};

export const deletePushSubscriptionsByEndpoints = async (
  db: D1Database,
  endpoints: string[],
): Promise<void> => {
  const unique = Array.from(new Set(endpoints.map((e) => e.trim()).filter(Boolean)));
  if (unique.length === 0) return;
  await db.batch(
    unique.map((ep) =>
      db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(ep),
    ),
  );
};

export const listPushSubscriptionsForUser = async (
  db: D1Database,
  userEmail: string,
): Promise<PushSubscriptionRecord[]> => {
  const email = userEmail.trim().toLowerCase();
  const { results } = await db
    .prepare(
      `SELECT endpoint, user_email, p256dh, auth, user_agent, created_at, updated_at
       FROM push_subscriptions
       WHERE lower(user_email) = ?
       ORDER BY updated_at DESC
       LIMIT 25`,
    )
    .bind(email)
    .all();

  return (results as Row[]).map((r) => ({
    endpoint: String(r.endpoint),
    userEmail: String(r.user_email),
    p256dh: String(r.p256dh),
    auth: String(r.auth),
    userAgent: r.user_agent ? String(r.user_agent) : null,
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0),
  }));
};

// --- Per-User Billing & Claire Budget State ---

export interface UserBillingRecord {
  email: string;
  plan: string;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  subscriptionStatus: string | null;
  currentPeriodStart: number | null;
  currentPeriodEnd: number | null;
  customLlmRunLimit: number | null;
  budgetExhaustedAt: number | null;
  budgetExhaustedId: string | null;
}

const mapUserBilling = (r: Row): UserBillingRecord => ({
  email: String(r.email),
  plan: String(r.plan ?? "free"),
  stripeCustomerId: r.stripe_customer_id ? String(r.stripe_customer_id) : null,
  stripeSubscriptionId: r.stripe_subscription_id
    ? String(r.stripe_subscription_id)
    : null,
  subscriptionStatus: r.subscription_status
    ? String(r.subscription_status)
    : null,
  currentPeriodStart:
    r.current_period_start == null ? null : Number(r.current_period_start),
  currentPeriodEnd:
    r.current_period_end == null ? null : Number(r.current_period_end),
  customLlmRunLimit:
    r.custom_llm_run_limit == null ? null : Number(r.custom_llm_run_limit),
  budgetExhaustedAt:
    r.budget_exhausted_at == null ? null : Number(r.budget_exhausted_at),
  budgetExhaustedId: r.budget_exhausted_id
    ? String(r.budget_exhausted_id)
    : null,
});

const USER_BILLING_SELECT = `SELECT
  email, plan, stripe_customer_id, stripe_subscription_id, subscription_status,
  current_period_start, current_period_end, custom_llm_run_limit,
  budget_exhausted_at, budget_exhausted_id
 FROM users`;

export const getUserBilling = async (
  db: D1Database,
  email: string,
): Promise<UserBillingRecord> => {
  const clean = email.trim().toLowerCase();
  const row = (await db
    .prepare(`${USER_BILLING_SELECT} WHERE lower(email) = ? LIMIT 1`)
    .bind(clean)
    .first()) as Row | null;
  if (row) return mapUserBilling(row);
  return {
    email: clean,
    plan: "free",
    stripeCustomerId: null,
    stripeSubscriptionId: null,
    subscriptionStatus: null,
    currentPeriodStart: null,
    currentPeriodEnd: null,
    customLlmRunLimit: null,
    budgetExhaustedAt: null,
    budgetExhaustedId: null,
  };
};

export const getUserBillingByStripeCustomer = async (
  db: D1Database,
  stripeCustomerId: string,
): Promise<UserBillingRecord | null> => {
  const row = (await db
    .prepare(`${USER_BILLING_SELECT} WHERE stripe_customer_id = ? LIMIT 1`)
    .bind(stripeCustomerId)
    .first()) as Row | null;
  return row ? mapUserBilling(row) : null;
};

export const getUserBillingByStripeSubscription = async (
  db: D1Database,
  stripeSubscriptionId: string,
): Promise<UserBillingRecord | null> => {
  const row = (await db
    .prepare(`${USER_BILLING_SELECT} WHERE stripe_subscription_id = ? LIMIT 1`)
    .bind(stripeSubscriptionId)
    .first()) as Row | null;
  return row ? mapUserBilling(row) : null;
};

export interface StripeBillingUpsertResult {
  email: string;
  previousPlan: PlanId;
  plan: PlanId;
  upgradedToPro: boolean;
}

export const upsertUserBillingFromStripe = async (
  db: D1Database,
  input: {
    email: string;
    plan: string;
    stripeCustomerId?: string | null;
    stripeSubscriptionId?: string | null;
    subscriptionStatus?: string | null;
    currentPeriodStart?: number | null;
    currentPeriodEnd?: number | null;
    clearBudgetExhausted?: boolean;
  },
): Promise<StripeBillingUpsertResult> => {
  const clean = input.email.trim().toLowerCase();
  const existing = await getUserBilling(db, clean);
  const previousPlan = resolveEffectivePlanId(existing);
  const nextPlan = resolveEffectivePlanId({
    plan: input.plan,
    subscriptionStatus: input.subscriptionStatus ?? null,
  });
  const now = Date.now();
  await db
    .prepare(
      `INSERT INTO users (
         email, created_at, last_login_at, plan,
         stripe_customer_id, stripe_subscription_id, subscription_status,
         current_period_start, current_period_end,
         budget_exhausted_at, budget_exhausted_id
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)
       ON CONFLICT(email) DO UPDATE SET
         plan = excluded.plan,
         stripe_customer_id = COALESCE(excluded.stripe_customer_id, users.stripe_customer_id),
         stripe_subscription_id = COALESCE(excluded.stripe_subscription_id, users.stripe_subscription_id),
         subscription_status = excluded.subscription_status,
         current_period_start = COALESCE(excluded.current_period_start, users.current_period_start),
         current_period_end = COALESCE(excluded.current_period_end, users.current_period_end),
         budget_exhausted_at = CASE WHEN ? = 1 THEN NULL ELSE users.budget_exhausted_at END,
         budget_exhausted_id = CASE WHEN ? = 1 THEN NULL ELSE users.budget_exhausted_id END`,
    )
    .bind(
      clean,
      now,
      now,
      input.plan,
      input.stripeCustomerId ?? null,
      input.stripeSubscriptionId ?? null,
      input.subscriptionStatus ?? null,
      input.currentPeriodStart ?? null,
      input.currentPeriodEnd ?? null,
      input.clearBudgetExhausted ? 1 : 0,
      input.clearBudgetExhausted ? 1 : 0,
    )
    .run();
  return {
    email: clean,
    previousPlan,
    plan: nextPlan,
    upgradedToPro: !isPaidPlanId(previousPlan) && isPaidPlanId(nextPlan),
  };
};

export const markUserBudgetExhausted = async (
  db: D1Database,
  email: string,
  budgetId: string,
  exhaustedAt = Date.now(),
): Promise<void> => {
  const clean = email.trim().toLowerCase();
  await db
    .prepare(
      `INSERT INTO users (
         email, created_at, last_login_at, plan, budget_exhausted_at, budget_exhausted_id
       )
       VALUES (?, ?, ?, 'free', ?, ?)
       ON CONFLICT(email) DO UPDATE SET
         budget_exhausted_at = excluded.budget_exhausted_at,
         budget_exhausted_id = excluded.budget_exhausted_id`,
    )
    .bind(clean, exhaustedAt, exhaustedAt, exhaustedAt, budgetId)
    .run();
};

export const countActiveOwnedProjects = async (
  db: D1Database,
  ownerEmail: string,
): Promise<number> => {
  const clean = ownerEmail.trim().toLowerCase();
  const row = (await db
    .prepare(
      "SELECT COUNT(*) AS cnt FROM projects WHERE lower(owner_email) = ? AND status = 'active'",
    )
    .bind(clean)
    .first()) as Row | null;
  return Number(row?.cnt ?? 0);
};

// --- Retroactive Project Movie Highlights ---

const VALID_MOVIE_BEAT_KINDS = new Set<MovieHighlightBeatKind>([
  "directive",
  "swarm",
  "shipped",
  "metric",
  "pivot",
  "time_jump",
]);

const parseBeatTimestamp = (raw: unknown, fallbackMs: number): number => {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    // Handle unix seconds vs milliseconds
    return raw > 0 && raw < 10_000_000_000 ? Math.round(raw * 1000) : Math.round(raw);
  }
  if (typeof raw === "string" && raw.trim()) {
    const asNum = Number(raw.trim());
    if (Number.isFinite(asNum) && asNum > 0) {
      return asNum < 10_000_000_000 ? Math.round(asNum * 1000) : Math.round(asNum);
    }
    const parsed = Date.parse(raw.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallbackMs;
};

const clampStr = (raw: unknown, maxLen: number): string =>
  typeof raw === "string"
    ? raw.replace(/\s+/g, " ").trim().slice(0, maxLen)
    : "";

export const sanitizeMovieHighlightBeats = (
  rawBeats: unknown,
  fallbackTimestamp: number = Date.now(),
): MovieHighlightBeat[] => {
  if (!Array.isArray(rawBeats)) return [];
  const beats: MovieHighlightBeat[] = [];
  for (let i = 0; i < rawBeats.length && beats.length < 20; i++) {
    const item = rawBeats[i];
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const rawKind =
      typeof obj.kind === "string"
        ? (obj.kind.trim().toLowerCase() as MovieHighlightBeatKind)
        : "shipped";
    const kind: MovieHighlightBeatKind = VALID_MOVIE_BEAT_KINDS.has(rawKind)
      ? rawKind
      : "shipped";
    const headline = clampStr(obj.headline, 140);
    if (!headline) continue;
    const tldr = clampStr(obj.tldr ?? obj.summary ?? "", 280);
    const metric = sanitizeHighlightMetric(obj.metric);
    const rawTone =
      typeof obj.tone === "string" ? obj.tone.trim().toLowerCase() : "";
    const tone =
      rawTone === "neutral" || rawTone === "positive" || rawTone === "alert"
        ? rawTone
        : undefined;
    const threads = Array.isArray(obj.threads)
      ? obj.threads
          .map((t) => clampStr(t, 72))
          .filter(Boolean)
          .slice(0, 6)
      : null;
    const eventIds = Array.isArray(obj.eventIds)
      ? obj.eventIds
          .map((id) => clampStr(id, 64))
          .filter(Boolean)
          .slice(0, 10)
      : null;
    const issueNumbers = Array.isArray(obj.issueNumbers)
      ? obj.issueNumbers
          .map((n) =>
            typeof n === "number"
              ? n
              : Number(String(n).replace(/^#/, "").trim()),
          )
          .filter((n) => Number.isInteger(n) && n > 0)
          .slice(0, 10)
      : null;
    const docVersionRaw =
      obj.docVersion !== undefined && obj.docVersion !== null
        ? Number(obj.docVersion)
        : null;
    const docVersion =
      docVersionRaw != null &&
      Number.isInteger(docVersionRaw) &&
      docVersionRaw > 0
        ? docVersionRaw
        : null;

    beats.push({
      id: clampStr(obj.id, 48) || `hl_${i + 1}`,
      kind,
      timestamp: parseBeatTimestamp(obj.timestamp, fallbackTimestamp + i * 1000),
      dateLabel: clampStr(obj.dateLabel, 40) || null,
      actor: clampStr(obj.actor, 60) || null,
      badge: clampStr(obj.badge, 40) || null,
      headline,
      tldr,
      ...(tone ? { tone } : {}),
      metric,
      threads: threads && threads.length > 0 ? threads : null,
      eventIds: eventIds && eventIds.length > 0 ? eventIds : null,
      issueNumbers: issueNumbers && issueNumbers.length > 0 ? issueNumbers : null,
      docVersion,
    });
  }
  return beats;
};

const mapMovieHighlightRow = (row: Row): ProjectMovieHighlights | null => {
  if (!row?.beats_json) return null;
  try {
    const parsed = JSON.parse(String(row.beats_json));
    const beats = sanitizeMovieHighlightBeats(parsed, Number(row.generated_at));
    if (beats.length === 0) return null;
    return {
      id: row.id ? String(row.id) : undefined,
      projectId: String(row.project_id),
      subtitle: row.subtitle ? String(row.subtitle) : null,
      beats,
      generatedAt: Number(row.generated_at),
      sourceVersion: Number(row.source_version ?? 0),
      sourceEventCount: Number(row.source_event_count ?? 0),
      shareToken: row.share_token ? String(row.share_token) : null,
      sharedAt: row.shared_at != null ? Number(row.shared_at) : null,
    };
  } catch {
    return null;
  }
};

export const listProjectMovieHighlights = async (
  db: D1Database,
  projectId: string,
  limit = 25,
): Promise<ProjectMovieHighlights[]> => {
  const res = await db
    .prepare(
      `SELECT id, project_id, subtitle, beats_json, generated_at, source_version, source_event_count,
              share_token, shared_at
       FROM project_movie_cuts
       WHERE project_id = ?
       ORDER BY generated_at DESC
       LIMIT ?`,
    )
    .bind(projectId, limit)
    .all();
  const out: ProjectMovieHighlights[] = [];
  for (const row of (res.results ?? []) as Row[]) {
    const mapped = mapMovieHighlightRow(row);
    if (mapped) out.push(mapped);
  }
  return out;
};

export const saveProjectMovieHighlights = async (
  db: D1Database,
  input: {
    projectId: string;
    subtitle?: string | null;
    beats: unknown;
  },
): Promise<ProjectMovieHighlights> => {
  const now = Date.now();
  const beats = sanitizeMovieHighlightBeats(input.beats, now);
  if (beats.length === 0) {
    throw new Error(
      "save_movie_highlights requires at least 1 valid beat with a headline.",
    );
  }
  const subtitle = clampStr(input.subtitle, 140) || null;

  const [latestVerRow, eventCountRow] = await Promise.all([
    db
      .prepare(
        "SELECT COALESCE(MAX(version), 0) AS v FROM doc_versions WHERE project_id = ?",
      )
      .bind(input.projectId)
      .first(),
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM events
         WHERE project_id = ?
           AND action NOT IN ('vault.proxy', 'vault.proxy_blocked')`,
      )
      .bind(input.projectId)
      .first(),
  ]);
  const sourceVersion = Number((latestVerRow as Row | null)?.v ?? 0);
  const sourceEventCount = Number((eventCountRow as Row | null)?.cnt ?? 0);
  const id = newId("cut");

  await db
    .prepare(
      `INSERT INTO project_movie_cuts
         (id, project_id, subtitle, beats_json, generated_at, source_version, source_event_count)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      input.projectId,
      subtitle,
      JSON.stringify(beats),
      now,
      sourceVersion,
      sourceEventCount,
    )
    .run();

  return {
    id,
    projectId: input.projectId,
    subtitle,
    beats,
    generatedAt: now,
    sourceVersion,
    sourceEventCount,
    shareToken: null,
    sharedAt: null,
  };
};

const sanitizeMovieOgImage = (raw?: string | null): string | null => {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 260_000) return null;
  if (
    !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(trimmed)
  ) {
    return null;
  }
  return trimmed;
};

export const enableProjectMovieShare = async (
  db: D1Database,
  projectId: string,
  cutId?: string | null,
  ogImage?: string | null,
): Promise<{ cutId: string; shareToken: string; sharedAt: number }> => {
  const existing = (await (cutId
    ? db
        .prepare(
          `SELECT id, share_token, shared_at
           FROM project_movie_cuts
           WHERE id = ? AND project_id = ?
           LIMIT 1`,
        )
        .bind(cutId, projectId)
    : db
        .prepare(
          `SELECT id, share_token, shared_at
           FROM project_movie_cuts
           WHERE project_id = ?
           ORDER BY generated_at DESC
           LIMIT 1`,
        )
        .bind(projectId)
  ).first()) as Row | null;
  if (!existing) {
    throw new Error(
      "Generate a project movie first before creating a public share link.",
    );
  }
  const resolvedId = String(existing.id);
  const cleanOg = sanitizeMovieOgImage(ogImage);
  if (existing.share_token) {
    if (cleanOg) {
      await db
        .prepare(
          `UPDATE project_movie_cuts
           SET og_image = ?
           WHERE id = ? AND project_id = ?`,
        )
        .bind(cleanOg, resolvedId, projectId)
        .run();
    }
    return {
      cutId: resolvedId,
      shareToken: String(existing.share_token),
      sharedAt: Number(existing.shared_at ?? Date.now()),
    };
  }
  const shareToken = randomToken(18);
  const sharedAt = Date.now();
  await db
    .prepare(
      `UPDATE project_movie_cuts
       SET share_token = ?, shared_at = ?, og_image = COALESCE(?, og_image)
       WHERE id = ? AND project_id = ?`,
    )
    .bind(shareToken, sharedAt, cleanOg, resolvedId, projectId)
    .run();
  return { cutId: resolvedId, shareToken, sharedAt };
};

export const disableProjectMovieShare = async (
  db: D1Database,
  projectId: string,
  cutId?: string | null,
): Promise<void> => {
  if (cutId) {
    await db
      .prepare(
        `UPDATE project_movie_cuts
         SET share_token = NULL, shared_at = NULL, og_image = NULL
         WHERE id = ? AND project_id = ?`,
      )
      .bind(cutId, projectId)
      .run();
    return;
  }
  await db
    .prepare(
      `UPDATE project_movie_cuts
       SET share_token = NULL, shared_at = NULL, og_image = NULL
       WHERE project_id = ?`,
    )
    .bind(projectId)
    .run();
};

const buildCompactDiffEntry = (
  prevContent: string | null,
  nextContent: string,
): PublicMovieDiffEntry => {
  if (prevContent == null) {
    const rawLines = nextContent.split("\n").slice(0, 28);
    const lines: PublicMovieDiffEntry["lines"] = rawLines.map((text) => ({
      type: "add",
      text,
    }));
    const total = nextContent.split("\n").length;
    if (total > rawLines.length) {
      lines.push({
        type: "skip",
        text: "",
        count: total - rawLines.length,
      });
    }
    return { lines, stats: { added: total, removed: 0 } };
  }
  const compact = compactDiffLines(prevContent, nextContent, 2);
  let added = 0;
  let removed = 0;
  const lines: PublicMovieDiffEntry["lines"] = compact.map((item) => {
    if (item.type === "skip") {
      return { type: "skip", text: "", count: item.count };
    }
    if (item.type === "add") added += 1;
    if (item.type === "remove") removed += 1;
    return { type: item.type, text: item.text };
  });
  return { lines, stats: { added, removed } };
};

const sanitizePublicActor = (
  raw: string | null | undefined,
  ownerEmail: string,
): string | null => {
  const clean = (raw ?? "").trim();
  if (!clean) return null;
  const lower = clean.toLowerCase();
  if (lower === "claire" || lower.startsWith("bot:")) return "Claire";
  if (lower === "owner" || lower === "human") return formatUserHandle(ownerEmail);
  return formatUserHandle(clean);
};

export const getPublicMovieMetaByShareToken = async (
  db: D1Database,
  token: string,
): Promise<{
  projectName: string;
  subtitle: string | null;
  hasOgImage: boolean;
  ogImageMime: string | null;
  sharedAt: number;
} | null> => {
  const clean = token.trim();
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(clean)) return null;
  const row = (await db
    .prepare(
      `SELECT p.name AS project_name, h.subtitle, h.shared_at,
              substr(h.og_image, 1, 30) AS og_prefix
       FROM project_movie_cuts h
       INNER JOIN projects p ON p.id = h.project_id
       WHERE h.share_token = ?
       LIMIT 1`,
    )
    .bind(clean)
    .first()) as Row | null;
  if (!row) return null;
  const prefix = typeof row.og_prefix === "string" ? row.og_prefix : "";
  const hasOgImage = prefix.startsWith("data:image/");
  const ogImageMime = prefix.startsWith("data:image/jpeg;")
    ? "image/jpeg"
    : hasOgImage
      ? "image/png"
      : null;
  return {
    projectName: String(row.project_name),
    subtitle: row.subtitle ? String(row.subtitle) : null,
    hasOgImage,
    ogImageMime,
    sharedAt: Number(row.shared_at ?? 0),
  };
};

export const getPublicMovieOgImageByShareToken = async (
  db: D1Database,
  token: string,
): Promise<{ bytes: Uint8Array; mimeType: string } | null> => {
  const clean = token.trim();
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(clean)) return null;
  const row = (await db
    .prepare(
      `SELECT og_image
       FROM project_movie_cuts
       WHERE share_token = ?
       LIMIT 1`,
    )
    .bind(clean)
    .first()) as Row | null;
  const raw = typeof row?.og_image === "string" ? row.og_image : "";
  const match = raw.match(/^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return null;
  const mimeType = match[1];
  const b64 = match[2];
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return { bytes, mimeType };
};

export const getPublicMovieByShareToken = async (
  db: D1Database,
  token: string,
): Promise<PublicMoviePayload | null> => {
  const clean = token.trim();
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(clean)) return null;
  const row = (await db
    .prepare(
      `SELECT h.project_id, h.subtitle, h.beats_json, h.generated_at,
              h.source_version, h.source_event_count,
              p.name AS project_name, p.slug AS project_slug,
              p.owner_email, p.created_at AS project_created_at
       FROM project_movie_cuts h
       INNER JOIN projects p ON p.id = h.project_id
       WHERE h.share_token = ?
       LIMIT 1`,
    )
    .bind(clean)
    .first()) as Row | null;
  if (!row?.beats_json) return null;

  let rawBeats: MovieHighlightBeat[];
  try {
    const parsed = JSON.parse(String(row.beats_json));
    rawBeats = sanitizeMovieHighlightBeats(parsed, Number(row.generated_at));
    if (rawBeats.length === 0) return null;
  } catch {
    return null;
  }

  const projectId = String(row.project_id);
  const ownerEmail = String(row.owner_email ?? "");
  const ownerHandle = formatUserHandle(ownerEmail);
  const projectCreatedAt = Number(row.project_created_at ?? row.generated_at);

  // Strip any raw emails from beat actors before sending publicly
  const beats: MovieHighlightBeat[] = rawBeats.map((b) => ({
    ...b,
    actor: sanitizePublicActor(b.actor, ownerEmail),
  }));

  // Aggregate counts + minimal doc versions for pivot diffs only
  const neededVersions = new Set<number>();
  for (const b of beats) {
    if (b.docVersion != null) {
      neededVersions.add(b.docVersion);
      if (b.docVersion > 1) neededVersions.add(b.docVersion - 1);
    }
  }

  const [verStatsRow, issueStatsRow, commentStatsRow] = await Promise.all([
    db
      .prepare(
        `SELECT COUNT(*) AS cnt,
                COALESCE(MAX(version), 0) AS latest_v,
                MIN(created_at) AS first_ts
         FROM doc_versions
         WHERE project_id = ?`,
      )
      .bind(projectId)
      .first(),
    db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN status != 'open' THEN 1 ELSE 0 END) AS closed,
                SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open_cnt
         FROM issues
         WHERE project_id = ?`,
      )
      .bind(projectId)
      .first(),
    db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM issue_comments c
         INNER JOIN issues i ON i.id = c.issue_id
         WHERE i.project_id = ?`,
      )
      .bind(projectId)
      .first(),
  ]);

  const pivotDiffs: Record<number, PublicMovieDiffEntry> = {};
  if (neededVersions.size > 0) {
    const nums = Array.from(neededVersions);
    const placeholders = nums.map(() => "?").join(", ");
    const verRows = await db
      .prepare(
        `SELECT version, content
         FROM doc_versions
         WHERE project_id = ? AND version IN (${placeholders})`,
      )
      .bind(projectId, ...nums)
      .all();
    const contentByVer = new Map<number, string>();
    for (const vr of (verRows.results ?? []) as Row[]) {
      contentByVer.set(Number(vr.version), String(vr.content ?? ""));
    }
    for (const b of beats) {
      if (b.docVersion == null || pivotDiffs[b.docVersion]) continue;
      const targetContent = contentByVer.get(b.docVersion);
      if (targetContent == null) continue;
      const prevContent =
        b.docVersion > 1 ? (contentByVer.get(b.docVersion - 1) ?? null) : null;
      const built = buildCompactDiffEntry(prevContent, targetContent);
      if (built.lines.length > 0) {
        pivotDiffs[b.docVersion] = built;
      }
    }
  }

  const vStats = (verStatsRow ?? {}) as Row;
  const iStats = (issueStatsRow ?? {}) as Row;
  const cStats = (commentStatsRow ?? {}) as Row;

  const beatTimestamps = beats
    .map((b) => b.timestamp)
    .filter((t) => Number.isFinite(t) && t > 0);
  const firstBeatTs =
    beatTimestamps.length > 0 ? Math.min(...beatTimestamps) : null;
  const lastBeatTs =
    beatTimestamps.length > 0 ? Math.max(...beatTimestamps) : null;
  const firstCandidates = [
    vStats.first_ts != null ? Number(vStats.first_ts) : null,
    firstBeatTs,
    projectCreatedAt,
  ].filter((t): t is number => typeof t === "number" && Number.isFinite(t) && t > 0);
  const lastCandidates = [
    lastBeatTs,
    vStats.first_ts != null ? Number(vStats.first_ts) : null,
    projectCreatedAt,
  ].filter((t): t is number => typeof t === "number" && Number.isFinite(t) && t > 0);
  const firstTimestamp =
    firstCandidates.length > 0 ? Math.min(...firstCandidates) : projectCreatedAt;
  const lastTimestamp =
    lastCandidates.length > 0 ? Math.max(...lastCandidates) : firstTimestamp;

  return {
    projectName: String(row.project_name),
    projectSlug: String(row.project_slug),
    ownerHandle,
    createdAt: projectCreatedAt,
    highlights: {
      subtitle: row.subtitle ? String(row.subtitle) : null,
      beats,
      generatedAt: Number(row.generated_at),
      sourceVersion: Number(row.source_version ?? 0),
      sourceEventCount: Number(row.source_event_count ?? 0),
    },
    pivotDiffs,
    stats: {
      docEdits: Number(vStats.cnt ?? 0),
      issuesOpened: Number(iStats.total ?? 0),
      issuesClosed: Number(iStats.closed ?? 0),
      openIssuesEnd: Number(iStats.open_cnt ?? 0),
      comments: Number(cStats.cnt ?? 0),
      latestVersion: Number(vStats.latest_v ?? 0),
      firstTimestamp,
      lastTimestamp,
    },
  };
};

const formatDigestDate = (ms: number): string =>
  new Date(ms).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

const NOISY_MOVIE_EVENT_ACTIONS = new Set([
  "email.sent",
  "email.failed",
  "claire.woken",
  "claire.finished",
  "vault.proxy",
  "vault.proxy_blocked",
]);

export const buildMovieMaterialDigest = async (
  db: D1Database,
  project: Project,
) => {
  const [versions, issues, events, highlights, widgetRows] = await Promise.all([
    getDocVersions(db, project.id),
    getIssuesWithComments(db, project.id),
    listEvents(db, project.id, 250),
    listProjectHighlights(db, project.id, 100),
    db
      .prepare(
        "SELECT result_json, fetched_at FROM widget_cache WHERE project_id = ? ORDER BY fetched_at DESC LIMIT 48",
      )
      .bind(project.id)
      .all(),
  ]);

  const docEventIdByVersion = new Map<number, string>();
  for (const e of events) {
    if (e.action === "doc.committed") {
      const ver = Number(e.metadata?.version);
      if (Number.isInteger(ver) && ver > 0 && !docEventIdByVersion.has(ver)) {
        docEventIdByVersion.set(ver, e.id);
      }
    }
  }

  const sortedVersions = [...versions].sort((a, b) => a.version - b.version);
  const docTimeline = sortedVersions.map((v) => ({
    version: v.version,
    eventId: docEventIdByVersion.get(v.version) ?? null,
    timestamp: v.createdAt,
    date: formatDigestDate(v.createdAt),
    author: v.author,
    commitMessage: v.commitMessage,
    reason: v.reason,
    issueNumber: v.issueNumber,
  }));

  const issueNumberById = new Map(issues.map((i) => [i.id, i.number]));
  const sortedIssues = [...issues].sort((a, b) => a.createdAt - b.createdAt);
  const issueTimeline = sortedIssues.map((issue) => {
    const comments = issue.comments ?? [];
    const humanComments = comments
      .filter((c) => c.author !== "claire" && !c.author.startsWith("bot:"))
      .slice(-4)
      .map((c) => ({
        author: c.author,
        timestamp: c.createdAt,
        date: formatDigestDate(c.createdAt),
        body: c.body.slice(0, 260),
      }));
    const lastClaireComment = [...comments]
      .reverse()
      .find((c) => c.author === "claire" || c.author.startsWith("bot:"));
    return {
      number: issue.number,
      title: issue.title,
      status: issue.status,
      tagLabel: issue.tagLabel ?? null,
      parentIssueNumber: issue.parentIssueId
        ? (issueNumberById.get(issue.parentIssueId) ?? null)
        : null,
      assigneeType: issue.assigneeType,
      assigneeLabel: issue.assigneeLabel,
      createdAt: issue.createdAt,
      createdDate: formatDigestDate(issue.createdAt),
      closedAt: issue.closedAt,
      closedDate: issue.closedAt ? formatDigestDate(issue.closedAt) : null,
      bodySummary: issue.body.slice(0, 260),
      humanComments,
      latestClaireUpdate: lastClaireComment
        ? {
            timestamp: lastClaireComment.createdAt,
            date: formatDigestDate(lastClaireComment.createdAt),
            body: lastClaireComment.body.slice(0, 260),
          }
        : null,
      closureReceipt: issue.closureReceipt,
    };
  });

  const cachedMetrics: Array<{
    title: string | null;
    value: string;
    delta: string | null;
    goodDirection: "up" | "down";
    subtitle: string | null;
    unit: string | null;
    fetchedAt: number;
    series: Array<{ label: string; value: number; delta?: string | null }>;
  }> = [];

  const seenMetricTitles = new Set<string>();
  for (const row of (widgetRows.results ?? []) as Row[]) {
    try {
      const parsed = JSON.parse(String(row.result_json ?? "{}"));
      const norm = normalizeWidgetData(parsed);
      const dedupeKey = norm.title?.trim().toLowerCase();
      if (dedupeKey) {
        if (seenMetricTitles.has(dedupeKey)) continue;
        seenMetricTitles.add(dedupeKey);
      }
      cachedMetrics.push({
        title: norm.title ?? null,
        value: norm.value,
        delta: norm.delta ?? null,
        goodDirection: norm.goodDirection ?? "up",
        subtitle: norm.subtitle ?? null,
        unit: norm.unit ?? null,
        fetchedAt: Number(row.fetched_at ?? 0),
        series: (norm.series ?? []).slice(-12).map((pt) => ({
          label: pt.label,
          value: pt.value,
          ...(pt.delta ? { delta: pt.delta } : {}),
        })),
      });
    } catch {
      // skip malformed cached rows
    }
  }

  const keyEvents = [...events]
    .reverse()
    .filter((e) => !NOISY_MOVIE_EVENT_ACTIONS.has(e.action))
    .slice(-120)
    .map((e) => ({
      id: e.id,
      timestamp: e.timestamp,
      date: formatDigestDate(e.timestamp),
      actor: e.actor,
      action: e.action,
      summary: e.summary.slice(0, 200),
    }));

  const latestDoc = sortedVersions[sortedVersions.length - 1];

  return {
    project: {
      id: project.id,
      name: project.name,
      slug: project.slug,
      ownerEmail: project.ownerEmail,
      createdAt: project.createdAt,
      createdDate: formatDigestDate(project.createdAt),
      latestVersion: latestDoc?.version ?? 0,
    },
    latestDocumentExcerpt: (latestDoc?.content ?? "").slice(0, 3000),
    docVersions: docTimeline,
    issues: issueTimeline,
    highlights: highlights.map((h) => ({
      id: h.id,
      eventId: h.eventId ?? null,
      eventIds: h.eventIds ?? null,
      kind: h.kind,
      badge: h.badge ?? HIGHLIGHT_KIND_LABELS[h.kind],
      title: h.title,
      body: h.body ? h.body.slice(0, 320) : null,
      issueNumber: h.issueNumber,
      docVersion: h.docVersion,
      metric: h.metric ?? null,
      author: h.author,
      timestamp: h.createdAt,
      date: formatDigestDate(h.createdAt),
    })),
    cachedMetrics,
    keyEvents,
  };
};

// --- Project Highlights & Unified Cross-Project Feed ---

const parseStringArrayJson = (raw: unknown): string[] | null => {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const out = parsed
      .map((item) => (typeof item === "string" ? item.trim() : ""))
      .filter(Boolean);
    return out.length > 0 ? out : null;
  } catch {
    return null;
  }
};

const parseMetricJson = (raw: unknown): MovieHighlightMetric | null => {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    return sanitizeHighlightMetric(JSON.parse(raw));
  } catch {
    return null;
  }
};

const mapProjectHighlight = (r: Row): ProjectHighlight => {
  const title = String(r.title);
  const body = r.body ? String(r.body) : null;
  const tldr = clampTweetText(stripMarkdownToPlainTweet(body || title), 280);
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    kind: sanitizeHighlightKind(r.kind) ?? "update",
    badge: r.badge ? String(r.badge) : null,
    title,
    tldr,
    body,
    author: String(r.author),
    issueNumber: r.issue_number != null ? Number(r.issue_number) : null,
    docVersion: r.doc_version != null ? Number(r.doc_version) : null,
    linkUrl: r.link_url ? String(r.link_url) : null,
    linkLabel: r.link_label ? String(r.link_label) : null,
    mediaUrl: r.media_url ? String(r.media_url) : null,
    mediaMime: r.media_mime ? String(r.media_mime) : null,
    mediaAlt: r.media_alt ? String(r.media_alt) : null,
    eventId: r.event_id ? String(r.event_id) : null,
    eventIds: parseStringArrayJson(r.event_ids_json),
    metric: parseMetricJson(r.metric_json),
    createdAt: Number(r.created_at),
  };
};

export const createProjectHighlight = async (
  db: D1Database,
  input: {
    projectId: string;
    kind: HighlightKind;
    badge?: string | null;
    title: string;
    tldr?: string | null;
    body?: string | null;
    author: string;
    issueNumber?: number | null;
    docVersion?: number | null;
    linkUrl?: string | null;
    linkLabel?: string | null;
    mediaUrl?: string | null;
    mediaMime?: string | null;
    mediaAlt?: string | null;
    eventIds?: string[] | null;
    metric?: MovieHighlightMetric | null;
  },
): Promise<{ highlight: ProjectHighlight; event: LedgerEvent }> => {
  const id = newId("hl");
  const eventId = newId("evt");
  const createdAt = Date.now();
  const badge = input.badge?.trim() || null;
  const badgeLabel = badge || HIGHLIGHT_KIND_LABELS[input.kind];
  const tldr = clampTweetText(
    stripMarkdownToPlainTweet(input.tldr || input.body || input.title),
    280,
  );
  const body = tldr;
  const issueNumber = input.issueNumber ?? null;
  const docVersion = input.docVersion ?? null;
  const linkUrl = input.linkUrl?.trim() || null;
  const linkLabel = linkUrl ? input.linkLabel?.trim() || null : null;
  const mediaUrl = input.mediaUrl?.trim() || null;
  const mediaMime = mediaUrl ? input.mediaMime?.trim() || null : null;
  const mediaAlt = mediaUrl ? input.mediaAlt?.trim() || null : null;
  const eventIds =
    input.eventIds && input.eventIds.length > 0 ? input.eventIds : null;
  const eventIdsJson = eventIds ? JSON.stringify(eventIds) : null;
  const metric = input.metric ?? null;
  const metricJson = metric ? JSON.stringify(metric) : null;

  await db
    .prepare(
      `INSERT INTO project_highlights
         (id, project_id, kind, badge, title, body, author, issue_number, doc_version, link_url, link_label, event_id, event_ids_json, metric_json, created_at, media_url, media_mime, media_alt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      input.projectId,
      input.kind,
      badge,
      input.title,
      body,
      input.author,
      issueNumber,
      docVersion,
      linkUrl,
      linkLabel,
      eventId,
      eventIdsJson,
      metricJson,
      createdAt,
      mediaUrl,
      mediaMime,
      mediaAlt,
    )
    .run();

  const event = await appendEvent(db, {
    id: eventId,
    projectId: input.projectId,
    actor: input.author,
    action: "highlight.posted",
    summary: `[${badgeLabel}] ${tldr}`,
    targetType: "highlight",
    targetId: id,
    metadata: {
      highlightId: id,
      kind: input.kind,
      badge,
      issueNumber,
      docVersion,
      ...(mediaUrl ? { mediaUrl } : {}),
      ...(metric ? { metric } : {}),
    },
  });

  return {
    highlight: {
      id,
      projectId: input.projectId,
      kind: input.kind,
      badge,
      title: input.title,
      tldr,
      body,
      author: input.author,
      issueNumber,
      docVersion,
      linkUrl,
      linkLabel,
      mediaUrl,
      mediaMime,
      mediaAlt,
      eventId,
      eventIds,
      metric,
      createdAt,
    },
    event,
  };
};

export const listProjectHighlights = async (
  db: D1Database,
  projectId: string,
  limit = 100,
): Promise<ProjectHighlight[]> => {
  const safeLimit = Number.isFinite(limit)
    ? Math.max(1, Math.min(250, Math.floor(limit)))
    : 100;
  try {
    const { results } = await db
      .prepare(
        `SELECT * FROM project_highlights
         WHERE project_id = ?
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .bind(projectId, safeLimit)
      .all();
    return (results as Row[]).map(mapProjectHighlight);
  } catch {
    return [];
  }
};

export const deleteProjectHighlight = async (
  db: D1Database,
  input: {
    projectId: string;
    highlightId: string;
    actorEmail: string;
    isAdmin: boolean;
    isAgent: boolean;
  },
): Promise<
  { deleted: true } | { deleted: false; notFound?: true; forbidden?: true }
> => {
  const row = (await db
    .prepare(
      `SELECT * FROM project_highlights
       WHERE id = ? AND project_id = ?
       LIMIT 1`,
    )
    .bind(input.highlightId, input.projectId)
    .first()) as Row | null;

  if (!row) {
    return { deleted: false, notFound: true };
  }

  const existing = mapProjectHighlight(row);
  const canDelete =
    input.isAdmin ||
    input.isAgent ||
    existing.author.toLowerCase() === input.actorEmail.trim().toLowerCase();

  if (!canDelete) {
    return { deleted: false, forbidden: true };
  }

  await db
    .prepare("DELETE FROM project_highlights WHERE id = ? AND project_id = ?")
    .bind(input.highlightId, input.projectId)
    .run();

  return { deleted: true };
};

export const listHighlightReadMap = async (
  db: D1Database,
  viewerEmail: string,
): Promise<Map<string, number>> => {
  const map = new Map<string, number>();
  const normalizedViewer = viewerEmail.trim().toLowerCase();
  if (!normalizedViewer) return map;
  try {
    const { results } = await db
      .prepare(
        `SELECT highlight_key, seen_at
         FROM highlight_reads
         WHERE user_email = ?`,
      )
      .bind(normalizedViewer)
      .all();
    for (const row of (results ?? []) as Row[]) {
      const key = String(row.highlight_key ?? "").trim();
      const seenAt = Number(row.seen_at ?? 0);
      if (key && Number.isFinite(seenAt) && seenAt > 0) {
        map.set(key, seenAt);
      }
    }
  } catch {
    // Gracefully degrade on pre-migration DBs/mocks without highlight_reads
  }
  return map;
};

export const markHighlightsSeen = async (
  db: D1Database,
  viewerEmail: string,
  items: ReadonlyArray<{ id: string; projectId?: string | null }>,
  now = Date.now(),
): Promise<{ seenAt: number; count: number }> => {
  const normalizedViewer = viewerEmail.trim().toLowerCase();
  if (!normalizedViewer || items.length === 0) {
    return { seenAt: now, count: 0 };
  }
  const deduped = new Map<string, string>();
  for (const raw of items) {
    const key = typeof raw.id === "string" ? raw.id.trim().slice(0, 160) : "";
    if (!key) continue;
    const pid =
      typeof raw.projectId === "string" ? raw.projectId.trim().slice(0, 80) : "";
    deduped.set(key, pid);
    if (deduped.size >= 250) break;
  }
  if (deduped.size === 0) return { seenAt: now, count: 0 };

  try {
    const statements = Array.from(deduped.entries()).map(([key, projectId]) =>
      db
        .prepare(
          `INSERT INTO highlight_reads (user_email, highlight_key, project_id, seen_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(user_email, highlight_key)
           DO UPDATE SET seen_at = MAX(highlight_reads.seen_at, excluded.seen_at)`,
        )
        .bind(normalizedViewer, key, projectId, now),
    );
    if (typeof db.batch === "function") {
      await db.batch(statements);
    } else {
      for (const stmt of statements) {
        await stmt.run();
      }
    }
  } catch {
    // Gracefully handle pre-migration DBs/mocks without highlight_reads
  }
  return { seenAt: now, count: deduped.size };
};

export const markHighlightsUnseen = async (
  db: D1Database,
  viewerEmail: string,
  ids: readonly string[],
): Promise<{ count: number }> => {
  const normalizedViewer = viewerEmail.trim().toLowerCase();
  if (!normalizedViewer || ids.length === 0) return { count: 0 };
  const uniqueIds = Array.from(
    new Set(
      ids
        .map((id) => (typeof id === "string" ? id.trim().slice(0, 160) : ""))
        .filter(Boolean),
    ),
  ).slice(0, 250);
  if (uniqueIds.length === 0) return { count: 0 };

  try {
    const placeholders = uniqueIds.map(() => "?").join(", ");
    await db
      .prepare(
        `DELETE FROM highlight_reads
         WHERE user_email = ? AND highlight_key IN (${placeholders})`,
      )
      .bind(normalizedViewer, ...uniqueIds)
      .run();
  } catch {
    // Gracefully handle pre-migration DBs/mocks without highlight_reads
  }
  return { count: uniqueIds.length };
};

export const listUnifiedHighlightsFeed = async (
  db: D1Database,
  viewerEmail: string,
  opts?: {
    limit?: number;
    projectId?: string | null;
    isAgent?: boolean;
  },
): Promise<{ items: HighlightFeedItem[]; hasMore: boolean }> => {
  const normalizedViewer = viewerEmail.trim().toLowerCase();
  const rawLimit = opts?.limit ?? 60;
  const limit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(240, Math.floor(rawLimit)))
    : 60;
  const fetchLimit = limit + 1;
  const projectId = opts?.projectId?.trim() || null;
  const isAgent = Boolean(opts?.isAgent);

  const projectClause = projectId ? " AND p.id = ?" : "";
  const accessBind: unknown[] = [
    normalizedViewer,
    normalizedViewer,
    ...(projectId ? [projectId] : []),
  ];

  const [highlightRes, movieCutRes, readMap] = await Promise.all([
    db
      .prepare(
        `SELECT h.*,
                p.slug AS project_slug,
                p.name AS project_name,
                CASE
                  WHEN lower(p.owner_email) = ? OR EXISTS (
                    SELECT 1 FROM project_members pm2
                    WHERE pm2.project_id = p.id AND lower(pm2.email) = ? AND pm2.role = 'admin'
                  ) THEN 1
                  ELSE 0
                END AS is_admin
         FROM project_highlights h
         INNER JOIN projects p ON p.id = h.project_id
         WHERE (
           lower(p.owner_email) = ?
           OR EXISTS (
             SELECT 1 FROM project_members pm
             WHERE pm.project_id = p.id AND lower(pm.email) = ?
           )
         )
           AND p.status != 'killed'${projectClause}
         ORDER BY h.created_at DESC
         LIMIT ?`,
      )
      .bind(normalizedViewer, normalizedViewer, ...accessBind, fetchLimit)
      .all()
      .catch(() => ({ results: [] as Row[] })),

    db
      .prepare(
        `SELECT c.project_id,
                c.beats_json,
                c.generated_at,
                p.slug AS project_slug,
                p.name AS project_name
         FROM project_movie_cuts c
         INNER JOIN projects p ON p.id = c.project_id
         WHERE c.generated_at = (
           SELECT MAX(c2.generated_at) FROM project_movie_cuts c2 WHERE c2.project_id = c.project_id
         )
           AND (
             lower(p.owner_email) = ?
             OR EXISTS (
               SELECT 1 FROM project_members pm
               WHERE pm.project_id = p.id AND lower(pm.email) = ?
             )
           )
           AND p.status != 'killed'${projectClause}
         ORDER BY c.generated_at DESC
         LIMIT ?`,
      )
      .bind(...accessBind, fetchLimit)
      .all()
      .catch(() => ({ results: [] as Row[] })),

    listHighlightReadMap(db, normalizedViewer),
  ]);

  const rawItems: HighlightFeedItem[] = [];

  for (const row of (highlightRes.results ?? []) as Row[]) {
    const h = mapProjectHighlight(row);
    const proj = {
      id: h.projectId,
      slug: String(row.project_slug),
      name: String(row.project_name),
    };
    const canDelete = Boolean(
      isAgent ||
        Number(row.is_admin) === 1 ||
        h.author.toLowerCase() === normalizedViewer,
    );
    rawItems.push(mapExplicitHighlightToFeedItem(h, proj, canDelete));
  }

  const seenCutProjects = new Set<string>();
  for (const row of (movieCutRes.results ?? []) as Row[]) {
    const pid = String(row.project_id);
    if (seenCutProjects.has(pid)) continue;
    seenCutProjects.add(pid);
    try {
      const parsed = JSON.parse(String(row.beats_json ?? "[]"));
      const beats = sanitizeMovieHighlightBeats(
        parsed,
        Number(row.generated_at ?? 0),
      );
      const proj = {
        id: pid,
        slug: String(row.project_slug),
        name: String(row.project_name),
      };
      for (const beat of beats) {
        const mapped = mapMovieBeatToFeedItem(beat, proj);
        if (mapped) rawItems.push(mapped);
      }
    } catch {
      // skip malformed cut JSON
    }
  }

  const sorted = dedupeAndSortHighlightFeedItems(rawItems).map((item) => {
    const seenAt = readMap.get(item.id) ?? null;
    return {
      ...item,
      seenAt,
      isSeen: seenAt != null,
    };
  });
  return {
    items: sorted.slice(0, limit),
    hasMore: sorted.length > limit,
  };
};
