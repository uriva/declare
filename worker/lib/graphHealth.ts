import type { Env } from "../types";
import type {
  BrokenGraphKind,
  BrokenGraphSummary,
  Project,
} from "../../src/types";
import { extractDocumentDiagramCodes } from "../../src/lib/diagramSpec";
import { extractDocumentModelCodes } from "../../src/lib/modelSpec";
import { extractDocumentWidgetCodes } from "../../src/lib/widgetSpec";
import { getProjectAgentState } from "./controlPlane";
import { sha256Hex } from "./crypto";
import { wakeProjectAgents } from "./orchestrator";

export const GRAPH_WAKE_GATE_HASH = "__project_wake_gate__";
export const GRAPH_TRANSIENT_MIN_FAILURES = 2;
export const GRAPH_TRANSIENT_MIN_SPAN_MS = 2 * 60_000;
export const GRAPH_TRANSIENT_STREAK_TTL_MS = 60 * 60_000;
export const GRAPH_SAME_HASH_COOLDOWN_MS = 24 * 60 * 60_000;
export const GRAPH_PROJECT_WAKE_COOLDOWN_MS = 15 * 60_000;

const DETERMINISTIC_WIDGET_ERROR_RE =
  /missing vault secret|not in the vault secret's allowed hosts|not allowed in widgets|disallowed host|blocked host|blocked protocol|invalid widget url|oauth token refresh failed|must define a "main"|cannot use import|exceeded maximum of|expected '/i;

const DETERMINISTIC_CLIENT_HTTP_RE =
  /\b(?:http\s*|status\s*|posthog\s*|stripe\s*|instantdb\s*|error\s+)4(?:0[0-79]|1\d|2[0-8])\b/i;

const TRANSIENT_HTTP_CODE_RE = /\b(?:408|429|50[0234]|52[0-6])\b/;

const TRANSIENT_MESSAGE_RE =
  /\b(?:abort(?:ed|error)?|timed?\s*out|timeout|rate\s*limit(?:ed)?|too\s+many\s+requests|temporar(?:ily|y)\s+unavailable|service\s+unavailable|bad\s+gateway|gateway\s+timeout|econnreset|econnrefused|etimedout|network\s+error|fetch\s+failed|socket\s+hang\s+up|api\s+request\s+failed|upstream\s+failed)\b/i;

export const computeGraphHash = (
  kind: BrokenGraphKind,
  rawCode: string,
): Promise<string> =>
  sha256Hex(`${kind}\n${rawCode.replace(/\r\n/g, "\n").trim()}`);

export const isTransientGraphError = (
  kind: BrokenGraphKind,
  errorMessage: string,
): boolean => {
  if (kind === "mermaid") return false;
  if (
    DETERMINISTIC_WIDGET_ERROR_RE.test(errorMessage) ||
    DETERMINISTIC_CLIENT_HTTP_RE.test(errorMessage)
  ) {
    return false;
  }
  return (
    TRANSIENT_HTTP_CODE_RE.test(errorMessage) ||
    TRANSIENT_MESSAGE_RE.test(errorMessage)
  );
};

export const recordGraphSuccess = async (
  db: D1Database,
  projectId: string,
  kind: BrokenGraphKind,
  rawCode: string,
): Promise<void> => {
  const graphHash = await computeGraphHash(kind, rawCode);
  await db
    .prepare(
      "DELETE FROM graph_failures WHERE project_id = ? AND graph_hash = ?",
    )
    .bind(projectId, graphHash)
    .run()
    .catch(() => undefined);
};

export const recordGraphFailureAndMaybeWake = async (
  env: Env,
  input: {
    project: Project;
    kind: BrokenGraphKind;
    code: string;
    title: string | null;
    errorMessage: string;
    actorEmail?: string | null;
    suppressWake?: boolean;
    now?: number;
  },
): Promise<{
  recorded: boolean;
  woke: boolean;
  reason: string;
  graphHash?: string;
}> => {
  if (input.project.status !== "active") {
    return { recorded: false, woke: false, reason: "project_not_active" };
  }

  const now = input.now ?? Date.now();
  const cleanError =
    input.errorMessage.replace(/\s+/g, " ").trim().slice(0, 320) ||
    "Unknown graph error";
  const graphHash = await computeGraphHash(input.kind, input.code);
  const transient = isTransientGraphError(input.kind, cleanError);

  const existing = (await env.DB.prepare(
    `SELECT first_failed_at, last_failed_at, consecutive_failures, notified_at
     FROM graph_failures
     WHERE project_id = ? AND graph_hash = ?
     LIMIT 1`,
  )
    .bind(input.project.id, graphHash)
    .first()) as Record<string, unknown> | null;

  const continuingStreak =
    existing != null &&
    now - Number(existing.last_failed_at ?? 0) <= GRAPH_TRANSIENT_STREAK_TTL_MS;
  const firstFailedAt = continuingStreak
    ? Number(existing.first_failed_at ?? now)
    : now;
  const consecutiveFailures = continuingStreak
    ? Number(existing.consecutive_failures ?? 0) + 1
    : 1;
  const prevNotifiedAt =
    existing?.notified_at != null ? Number(existing.notified_at) : null;

  await env.DB.prepare(
    `INSERT INTO graph_failures
       (project_id, graph_hash, kind, title, error_message, is_transient, consecutive_failures, first_failed_at, last_failed_at, notified_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(project_id, graph_hash) DO UPDATE SET
       kind = excluded.kind,
       title = excluded.title,
       error_message = excluded.error_message,
       is_transient = excluded.is_transient,
       consecutive_failures = excluded.consecutive_failures,
       first_failed_at = excluded.first_failed_at,
       last_failed_at = excluded.last_failed_at`,
  )
    .bind(
      input.project.id,
      graphHash,
      input.kind,
      input.title,
      cleanError,
      transient ? 1 : 0,
      consecutiveFailures,
      firstFailedAt,
      now,
      prevNotifiedAt,
    )
    .run();

  if (input.suppressWake) {
    return { recorded: true, woke: false, reason: "agent_caller", graphHash };
  }

  // Gate 1: transient upstream/network failures must persist across retries before waking
  if (
    transient &&
    (consecutiveFailures < GRAPH_TRANSIENT_MIN_FAILURES ||
      now - firstFailedAt < GRAPH_TRANSIENT_MIN_SPAN_MS)
  ) {
    return {
      recorded: true,
      woke: false,
      reason: "transient_waiting_confirmation",
      graphHash,
    };
  }

  // Gate 2: per-graph 24h cooldown while code is unchanged
  if (
    prevNotifiedAt != null &&
    now - prevNotifiedAt < GRAPH_SAME_HASH_COOLDOWN_MS
  ) {
    return { recorded: true, woke: false, reason: "graph_cooldown", graphHash };
  }

  // Gate 3: fold into an unacked graph.broken wake if Claire has not processed it yet
  const agentState = await getProjectAgentState(env.DB, input.project.id);
  const pendingWakeRow = (await env.DB.prepare(
    `SELECT COUNT(*) AS cnt
     FROM wake_events
     WHERE project_id = ? AND kind = 'graph.broken' AND id > ?`,
  )
    .bind(input.project.id, agentState.ackedEventId)
    .first()) as { cnt?: number } | null;

  if (Number(pendingWakeRow?.cnt ?? 0) > 0) {
    await env.DB.prepare(
      "UPDATE graph_failures SET notified_at = ? WHERE project_id = ? AND graph_hash = ?",
    )
      .bind(now, input.project.id, graphHash)
      .run();
    return {
      recorded: true,
      woke: false,
      reason: "pending_wake_exists",
      graphHash,
    };
  }

  // Gate 4: atomic 15m project-level wake gate so parallel broken graphs produce one wake
  const gateRow = await env.DB.prepare(
    `INSERT INTO graph_failures
       (project_id, graph_hash, kind, title, error_message, is_transient, consecutive_failures, first_failed_at, last_failed_at, notified_at)
     VALUES (?, ?, 'gate', NULL, '', 0, 1, ?, ?, ?)
     ON CONFLICT(project_id, graph_hash) DO UPDATE SET
       last_failed_at = excluded.last_failed_at,
       notified_at = excluded.notified_at
     WHERE graph_failures.notified_at IS NULL
        OR excluded.notified_at - graph_failures.notified_at >= ?
     RETURNING notified_at`,
  )
    .bind(
      input.project.id,
      GRAPH_WAKE_GATE_HASH,
      now,
      now,
      now,
      GRAPH_PROJECT_WAKE_COOLDOWN_MS,
    )
    .first();

  if (!gateRow) {
    return {
      recorded: true,
      woke: false,
      reason: "project_cooldown",
      graphHash,
    };
  }

  await env.DB.prepare(
    "UPDATE graph_failures SET notified_at = ? WHERE project_id = ? AND graph_hash = ?",
  )
    .bind(now, input.project.id, graphHash)
    .run();

  const label = input.title
    ? `${input.kind} "${input.title}"`
    : `a ${input.kind} block`;
  const reason = `Broken ${label}: ${cleanError.slice(0, 140)}`;
  const taskDescription = [
    `A document graph failed to render/run on the project State page (${label}).`,
    `Error: ${cleanError}`,
    `Consecutive failures: ${consecutiveFailures}.`,
    "",
    "Run `dcl state` (inspect `brokenGraphs`) and `dcl doc read` to examine every failing widget, model, or Mermaid block.",
    "Fix broken Safescript/model/Mermaid blocks with `dcl doc update` and verify via `POST /api/projects/:id/widgets/run` or `dcl model check` (or open a short human-assigned issue if a Vault secret is missing or needs re-auth).",
  ].join("\n");

  const wakeRes = await wakeProjectAgents(env, input.project, {
    kind: "graph.broken",
    reason,
    actorEmail: null,
    eventMetadata: {
      graphKind: input.kind,
      graphHash,
      title: input.title,
      error: cleanError,
      consecutiveFailures,
      reportedBy: input.actorEmail ?? null,
    },
    taskDescription,
  });

  return {
    recorded: true,
    woke: wakeRes.woken,
    reason: wakeRes.woken ? "notified" : "wake_skipped",
    graphHash,
  };
};

export const listActiveGraphFailures = async (
  db: D1Database,
  projectId: string,
  latestDocContent: string | null,
): Promise<BrokenGraphSummary[]> => {
  if (!latestDocContent) return [];

  const committedHashes = new Set<string>();
  for (const code of extractDocumentWidgetCodes(latestDocContent)) {
    committedHashes.add(await computeGraphHash("widget", code));
  }
  for (const code of extractDocumentDiagramCodes(latestDocContent)) {
    committedHashes.add(await computeGraphHash("mermaid", code));
  }
  for (const code of extractDocumentModelCodes(latestDocContent)) {
    committedHashes.add(await computeGraphHash("model", code));
  }
  if (committedHashes.size === 0) return [];

  const queryRes = await db
    .prepare(
      `SELECT * FROM graph_failures
       WHERE project_id = ? AND graph_hash != ?
       ORDER BY last_failed_at DESC
       LIMIT 30`,
    )
    .bind(projectId, GRAPH_WAKE_GATE_HASH)
    .all()
    .catch(() => ({ results: [] as unknown[] }));

  const out: BrokenGraphSummary[] = [];
  for (const raw of queryRes.results as Array<Record<string, unknown>>) {
    const hash = String(raw.graph_hash ?? "");
    if (!hash || hash === GRAPH_WAKE_GATE_HASH || !committedHashes.has(hash)) {
      continue;
    }
    const rawKind = String(raw.kind ?? "widget");
    const kind: BrokenGraphKind =
      rawKind === "mermaid" ? "mermaid" : rawKind === "model" ? "model" : "widget";
    out.push({
      kind,
      title: raw.title != null ? String(raw.title) : null,
      error: String(raw.error_message ?? ""),
      transient: Boolean(Number(raw.is_transient ?? 0)),
      consecutiveFailures: Number(raw.consecutive_failures ?? 1),
      firstFailedAt: Number(raw.first_failed_at ?? 0),
      lastFailedAt: Number(raw.last_failed_at ?? 0),
    });
  }
  return out;
};
