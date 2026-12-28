import type { Env } from "../types";
import type {
  BoardMessage,
  ExperimentSpec,
  ModelResult,
  Project,
  ProjectAgent,
} from "../../src/types";
import { parseDocGraph } from "../../src/lib/docGraph";
import {
  extractDocumentWidgetCodes,
  parseWidgetBlock,
  type WidgetMetricData,
} from "../../src/lib/widgetSpec";
import { extractDocumentModelCodes, summarizeModelResult } from "../../src/lib/modelSpec";
import { CLAIRE_RUN_STALE_MS } from "../../src/lib/runs";
import { enqueueWakeEvent, getProjectAgentState } from "./controlPlane";
import { sha256Hex } from "./crypto";
import { wakeProjectAgents } from "./orchestrator";
import { listBoardMessages, listProjectAgents, matchesAgentMention } from "./swarm";
import { getLatestDocVersion, getProjectById } from "./store";

type Row = Record<string, unknown>;

export const PROACTIVE_WATCHER_ONLINE_WINDOW_MS = 120_000;
export const PROACTIVE_BUDGET_HEADROOM_RATIO = 0.8;
export const GOAL_STAGNANT_COOLDOWN_MS = 7 * 24 * 60 * 60_000;
export const EMPTY_PIPELINE_COOLDOWN_MS = 72 * 60 * 60_000;
export const EMPTY_PIPELINE_IDLE_THRESHOLD_MS = 12 * 60 * 60_000;
export const MODEL_STALE_BET_COOLDOWN_MS = 7 * 24 * 60 * 60_000;
export const MODEL_STALE_AGE_MS = 7 * 24 * 60 * 60_000;
export const SWARM_STALL_MENTION_GRACE_MS = 4 * 60_000;
export const SWARM_STALL_BACKOFF_MS = 10 * 60_000;
export const SWARM_STALL_MAX_ALERTS = 3;

const PROACTIVE_WAKE_KINDS = [
  "goal.stagnant",
  "explore.empty_pipeline",
  "model.stale_bet",
  "swarm.stall",
] as const;

const parseIsoOrMs = (raw: unknown): number => {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return 0;
    if (/^\d+$/.test(trimmed)) return Number(trimmed);
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
};

/**
 * Parses an optional numeric daily uncached token budget from a project's living doc.
 * Respects explicit "no daily token cap" / "unlimited" statements as null (no cap).
 */
export const parseDocDailyTokenBudget = (docContent: string | null | undefined): number | null => {
  if (!docContent) return null;
  if (/\bno\s+daily\s+token\s+cap\b|\bunlimited\s+(?:daily\s+)?tokens?\b/i.test(docContent)) {
    return null;
  }
  const patterns = [
    /daily\s+(?:uncached\s+)?token\s+(?:budget|cap|limit)\s*[:=≈~-]\s*([0-9][0-9,.]*)\s*([kKmMbB])?\b/i,
    /(?:uncached\s+)?token\s+(?:budget|cap|limit)\s*[:=≈~-]\s*([0-9][0-9,.]*)\s*([kKmMbB])?\s*(?:\/\s*day|per\s+day|daily)\b/i,
    /\b([0-9][0-9,.]*)\s*([kKmMbB])?\s+uncached\s+tokens?\s*(?:\/\s*day|per\s+day|daily)\b/i,
  ];
  for (const re of patterns) {
    const m = docContent.match(re);
    if (!m) continue;
    const base = Number(m[1].replace(/,/g, ""));
    if (!Number.isFinite(base) || base <= 0) continue;
    const suffix = (m[2] ?? "").toLowerCase();
    const mult =
      suffix === "b" ? 1_000_000_000 : suffix === "m" ? 1_000_000 : suffix === "k" ? 1_000 : 1;
    return Math.round(base * mult);
  }
  return null;
};

const stripFencedCodeBlocks = (docContent: string): string =>
  docContent
    .replace(/```[\s\S]*?```/g, "")
    .replace(/~~~[\s\S]*?~~~/g, "");

const PROACTIVE_OPT_OUT_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(?:pause|stop|disable|halt|turn\s+off|opt[- ]?out(?:\s+of)?)\s+(?:all\s+)?proactive(?:\s+(?:wakes?|checks?|experiments?|mode|autonomy))?\b/i,
  /\bno\s+(?:autonomous|proactive)\s+(?:experiments?|wakes?|checks?|runs?|launches?)\b/i,
  /\b(?:do\s+not|don't)\s+(?:run|launch|start|wake\s+for)\s+(?:autonomous|proactive)\s+(?:experiments?|wakes?|tests?)\b/i,
  /\bproactive(?:\s+(?:wakes?|checks?|experiments?|mode|autonomy))?\s*[:=]\s*(?:off|false|disabled|paused|none|no)\b/i,
];

/**
 * Returns true when the project document (typically `# Constraints`) contains an
 * explicit user opt-out directive for proactive wakes / autonomous experiments.
 */
export const isProactiveOptedOut = (docMarkdown: string | null | undefined): boolean => {
  if (!docMarkdown || !docMarkdown.trim()) return false;
  const cleaned = stripFencedCodeBlocks(docMarkdown);
  return PROACTIVE_OPT_OUT_PATTERNS.some((re) => re.test(cleaned));
};

/**
 * Returns true when the project document defines a non-empty `# Goals` or `## Focus`
 * section (outside fenced code blocks), allowing `explore.empty_pipeline` to work on
 * existing projects even before any `goal_blocker` issue is opened.
 */
export const hasDocGoalOrFocus = (docMarkdown: string | null | undefined): boolean => {
  if (!docMarkdown || !docMarkdown.trim()) return false;
  const lines = docMarkdown.replace(/\r\n/g, "\n").split("\n");
  let activeFence: { char: string; len: number } | null = null;
  let sectionLevel: number | null = null;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      const char = fenceMatch[1][0];
      const len = fenceMatch[1].length;
      if (!activeFence) {
        activeFence = { char, len };
      } else if (activeFence.char === char && len >= activeFence.len) {
        activeFence = null;
      }
      continue;
    }
    if (activeFence) continue;

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      sectionLevel = null;
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const title = headingMatch[2].trim();
      if (level <= 3 && /^(?:goals?|focus)\b/i.test(title)) {
        sectionLevel = level;
      } else if (sectionLevel !== null && level <= sectionLevel) {
        sectionLevel = null;
      }
      continue;
    }

    if (sectionLevel !== null && trimmed.length > 0) {
      return true;
    }
  }

  return false;
};

export interface ProactiveCooldownRecord {
  lastFiredAt: number;
  cooldownUntil: number;
  fireCount: number;
  metadata: Record<string, unknown> | null;
}

const getProactiveState = async (
  db: D1Database,
  projectId: string,
  kind: string,
  targetKey: string,
): Promise<ProactiveCooldownRecord | null> => {
  try {
    const row = (await db
      .prepare(
        `SELECT last_fired_at, cooldown_until, fire_count, metadata_json
         FROM proactive_state
         WHERE project_id = ? AND kind = ? AND target_key = ?
         LIMIT 1`,
      )
      .bind(projectId, kind, targetKey)
      .first()) as Row | null;
    if (!row) return null;
    let metadata: Record<string, unknown> | null = null;
    if (typeof row.metadata_json === "string" && row.metadata_json.trim()) {
      try {
        metadata = JSON.parse(row.metadata_json) as Record<string, unknown>;
      } catch {
        metadata = null;
      }
    }
    return {
      lastFiredAt: parseIsoOrMs(row.last_fired_at),
      cooldownUntil: parseIsoOrMs(row.cooldown_until),
      fireCount: Number(row.fire_count ?? 1),
      metadata,
    };
  } catch {
    return null;
  }
};

const recordProactiveFire = async (
  db: D1Database,
  input: {
    projectId: string;
    kind: string;
    targetKey: string;
    cooldownMs: number;
    metadata?: Record<string, unknown> | null;
    now: number;
  },
): Promise<number> => {
  const existing = await getProactiveState(db, input.projectId, input.kind, input.targetKey);
  const nextCount = (existing?.fireCount ?? 0) + 1;
  const firedIso = new Date(input.now).toISOString();
  const cooldownIso = new Date(input.now + input.cooldownMs).toISOString();
  await db
    .prepare(
      `INSERT INTO proactive_state
       (project_id, kind, target_key, last_fired_at, cooldown_until, fire_count, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(project_id, kind, target_key) DO UPDATE SET
         last_fired_at = excluded.last_fired_at,
         cooldown_until = excluded.cooldown_until,
         fire_count = excluded.fire_count,
         metadata_json = excluded.metadata_json`,
    )
    .bind(
      input.projectId,
      input.kind,
      input.targetKey,
      firedIso,
      cooldownIso,
      nextCount,
      input.metadata ? JSON.stringify(input.metadata) : null,
    )
    .run()
    .catch(() => {});
  return nextCount;
};

export interface WidgetStagnationSignal {
  title: string;
  widgetHash: string;
  trailingAvg: number;
  priorAvg: number;
  pctChange: number;
  points: number;
}

export const detectWidgetStagnation = (
  title: string,
  widgetHash: string,
  data: WidgetMetricData,
): WidgetStagnationSignal | null => {
  let series: Array<{ value: number; partial?: boolean }> = [];
  if (data.series && data.series.length > 0) {
    series = data.series;
  } else if (data.lines && data.lines.length > 0) {
    const totalLine =
      data.lines.find((l) => /^(?:total|all|overall|net)$/i.test(l.label.trim())) ??
      data.lines[0];
    series = totalLine?.series ?? [];
  }

  const complete = series.filter(
    (p) => !p.partial && typeof p.value === "number" && Number.isFinite(p.value),
  );
  if (complete.length < 10) return null;

  const trailing = complete.slice(-7);
  const prior = complete.slice(Math.max(0, complete.length - 14), complete.length - 7);
  if (prior.length < 3) return null;

  const trailingAvg = trailing.reduce((sum, p) => sum + p.value, 0) / trailing.length;
  const priorAvg = prior.reduce((sum, p) => sum + p.value, 0) / prior.length;

  let pctChange: number;
  if (priorAvg <= 0) {
    pctChange = trailingAvg <= 0 ? 0 : 100;
  } else {
    pctChange = ((trailingAvg - priorAvg) / Math.abs(priorAvg)) * 100;
  }

  // Flat or declining (< 5% improvement)
  if (pctChange >= 5) return null;

  return {
    title,
    widgetHash,
    trailingAvg: Math.round(trailingAvg * 100) / 100,
    priorAvg: Math.round(priorAvg * 100) / 100,
    pctChange: Math.round(pctChange * 10) / 10,
    points: complete.length,
  };
};

export interface ProactiveCheckSummary {
  projectId: string;
  skippedReason?: string;
  fired: string[];
}

export const evaluateProjectProactiveChecks = async (
  env: Env,
  project: Project,
  now = Date.now(),
): Promise<ProactiveCheckSummary> => {
  const fired: string[] = [];

  // Gate 1: project must be active AND have an online watcher within 120s
  if (project.status !== "active") {
    return { projectId: project.id, skippedReason: "project_not_active", fired };
  }
  const agentState = await getProjectAgentState(env.DB, project.id);
  const watcherOnline =
    Boolean(agentState.activeWatcherId) &&
    agentState.lastSeenAt != null &&
    agentState.lastSeenAt >= now - PROACTIVE_WATCHER_ONLINE_WINDOW_MS;
  if (!watcherOnline) {
    return { projectId: project.id, skippedReason: "watcher_offline", fired };
  }

  // Gate 2: no running turn and no unacked coordinator-targeted proactive wake pending
  const queryPendingProactive = async (): Promise<Row | null> => {
    try {
      return (await env.DB
        .prepare(
          `SELECT COUNT(*) AS cnt FROM wake_events
           WHERE project_id = ?
             AND kind IN (${PROACTIVE_WAKE_KINDS.map(() => "?").join(", ")})
             AND (target_agent IS NULL OR target_agent IN ('coordinator', 'claire'))
             AND id > ?`,
        )
        .bind(project.id, ...PROACTIVE_WAKE_KINDS, agentState.ackedEventId)
        .first()) as Row | null;
    } catch {
      return (await env.DB
        .prepare(
          `SELECT COUNT(*) AS cnt FROM wake_events
           WHERE project_id = ?
             AND kind IN (${PROACTIVE_WAKE_KINDS.map(() => "?").join(", ")})
             AND id > ?`,
        )
        .bind(project.id, ...PROACTIVE_WAKE_KINDS, agentState.ackedEventId)
        .first()
        .catch(() => null)) as Row | null;
    }
  };

  const [runningRunRow, agents, pendingProactiveRow] = await Promise.all([
    env.DB
      .prepare(
        `SELECT updated_at, started_at FROM agent_runs
         WHERE project_id = ? AND status = 'running'
         ORDER BY updated_at DESC LIMIT 1`,
      )
      .bind(project.id)
      .first()
      .catch(() => null) as Promise<Row | null>,
    listProjectAgents(env.DB, project.id),
    queryPendingProactive(),
  ]);

  const hasFreshRunningRun =
    runningRunRow != null &&
    now - Math.max(Number(runningRunRow.updated_at ?? 0), Number(runningRunRow.started_at ?? 0)) <
      CLAIRE_RUN_STALE_MS;
  const hasWorkingAgent = agents.some(
    (a) => a.state === "working" && now - a.updatedAt < CLAIRE_RUN_STALE_MS,
  );
  if (hasFreshRunningRun || hasWorkingAgent) {
    return { projectId: project.id, skippedReason: "turn_running", fired };
  }
  if (Number(pendingProactiveRow?.cnt ?? 0) > 0) {
    return { projectId: project.id, skippedReason: "pending_proactive_wake", fired };
  }

  // Gate 3: budget headroom check (if numeric daily cap exists in doc and 24h burn >= 80%, suppress)
  const latestDoc = await getLatestDocVersion(env.DB, project.id);
  const dailyBudget = parseDocDailyTokenBudget(latestDoc?.content);
  if (dailyBudget != null && dailyBudget > 0) {
    const usageRow = (await env.DB
      .prepare(
        `SELECT COALESCE(SUM(input_tokens + output_tokens), 0) AS uncached
         FROM project_usage
         WHERE project_id = ? AND created_at >= ?`,
      )
      .bind(project.id, now - 24 * 60 * 60_000)
      .first()
      .catch(() => null)) as Row | null;
    const uncached24h = Number(usageRow?.uncached ?? 0);
    if (uncached24h >= dailyBudget * PROACTIVE_BUDGET_HEADROOM_RATIO) {
      return { projectId: project.id, skippedReason: "budget_headroom_exhausted", fired };
    }
  }

  // Load open issues & recent closed experiments once for checks 1–3
  const [openIssueRows, closedExpRows] = await Promise.all([
    env.DB
      .prepare(
        `SELECT id, number, title, kind, experiment_json
         FROM issues
         WHERE project_id = ? AND status = 'open'`,
      )
      .bind(project.id)
      .all()
      .catch(() => ({ results: [] as Row[] })),
    env.DB
      .prepare(
        `SELECT id, number, title, experiment_json, closed_at
         FROM issues
         WHERE project_id = ? AND status != 'open' AND kind = 'experiment'
         ORDER BY COALESCE(closed_at, updated_at) DESC
         LIMIT 4`,
      )
      .bind(project.id)
      .all()
      .catch(() => ({ results: [] as Row[] })),
  ]);

  const openIssues = (openIssueRows.results as Row[]).map((r) => ({
    id: String(r.id),
    number: Number(r.number),
    title: String(r.title),
    kind: String(r.kind),
    experiment: parseExperimentJsonSafe(r.experiment_json),
  }));
  const openExperiments = openIssues.filter((i) => i.kind === "experiment");
  const openGoalIssues = openIssues.filter(
    (i) => i.kind !== "experiment" && i.kind !== "kill_proposal",
  );
  const recentClosedExps = (closedExpRows.results as Row[])
    .map((r) => parseExperimentJsonSafe(r.experiment_json))
    .filter((e): e is ExperimentSpec => e !== null);

  // Check 4 first: swarm.stall (unanswered @mention >4m or quota-parked worker)
  // Always allowed even when proactive exploration is opted out.
  const stallFired = await checkSwarmStall(env, project, agents, now);
  if (stallFired) {
    fired.push("swarm.stall");
    // Fire at most 1 proactive wake per cron cycle per project to prevent wake bursts
    return { projectId: project.id, fired };
  }

  // Opt-out gate: explicit user directive in # Constraints / doc suppresses proactive
  // exploration wakes (goal.stagnant, explore.empty_pipeline, model.stale_bet).
  if (isProactiveOptedOut(latestDoc?.content)) {
    return { projectId: project.id, skippedReason: "proactive_opted_out", fired };
  }

  // Check 1: goal.stagnant (7d cooldown per widget)
  if (latestDoc?.content && openGoalIssues.length > 0) {
    const stagnantFired = await checkGoalStagnation(
      env,
      project,
      latestDoc.content,
      recentClosedExps,
      now,
    );
    if (stagnantFired) {
      fired.push("goal.stagnant");
      return { projectId: project.id, fired };
    }
  }

  // Check 2: explore.empty_pipeline (72h cooldown; open goal issue OR # Goals / ## Focus in doc, 0 open experiments, idle >=12h)
  const hasDocGoals = hasDocGoalOrFocus(latestDoc?.content);
  if (openExperiments.length === 0 && (openGoalIssues.length > 0 || hasDocGoals)) {
    const emptyFired = await checkEmptyPipeline(env, project, openGoalIssues, hasDocGoals, now);
    if (emptyFired) {
      fired.push("explore.empty_pipeline");
      return { projectId: project.id, fired };
    }
  }

  // Check 3: model.stale_bet (7d cooldown per model)
  if (latestDoc?.content) {
    const staleModelFired = await checkModelStaleBet(
      env,
      project,
      latestDoc.content,
      openExperiments,
      now,
    );
    if (staleModelFired) {
      fired.push("model.stale_bet");
      return { projectId: project.id, fired };
    }
  }

  return { projectId: project.id, fired };
};

const parseExperimentJsonSafe = (raw: unknown): ExperimentSpec | null => {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as ExperimentSpec;
    return parsed && typeof parsed === "object" && typeof parsed.hypothesis === "string"
      ? parsed
      : null;
  } catch {
    return null;
  }
};

const checkSwarmStall = async (
  env: Env,
  project: Project,
  agents: ProjectAgent[],
  now: number,
): Promise<boolean> => {
  const liveWorkers = agents.filter(
    (a) => a.state !== "killed" && a.name !== "coordinator" && a.name !== "claire",
  );
  if (liveWorkers.length === 0) return false;

  const { messages } = await listBoardMessages(env.DB, project.id, { limit: 40 });

  // Auto-silence stall detector if coordinator's latest post declares [done]
  const latestCoordMsg = [...messages]
    .reverse()
    .find((m) => m.agent.toLowerCase() === "coordinator" || m.agent.toLowerCase() === "claire");
  if (latestCoordMsg && /\[done\]/i.test(latestCoordMsg.text)) {
    return false;
  }

  // (a) Quota-parked worker alert
  for (const worker of liveWorkers) {
    if (worker.lastErrorKind !== "quota") continue;
    const targetKey = `quota:${worker.name}`;
    const prev = await getProactiveState(env.DB, project.id, "swarm.stall", targetKey);
    if (prev && (prev.cooldownUntil > now || prev.fireCount >= SWARM_STALL_MAX_ALERTS)) {
      continue;
    }
    await recordProactiveFire(env.DB, {
      projectId: project.id,
      kind: "swarm.stall",
      targetKey,
      cooldownMs: SWARM_STALL_BACKOFF_MS,
      metadata: { worker: worker.name, model: worker.model },
      now,
    });
    await wakeProjectAgents(env, project, {
      kind: "swarm.stall",
      reason: `[stall] Worker "${worker.name}" paused on quota (${worker.model ?? "unknown model"})`,
      eventMetadata: {
        stallType: "quota",
        worker: worker.name,
        model: worker.model,
      },
      taskDescription: `Worker "${worker.name}" hit a quota error on model ${worker.model ?? "unknown"}. Switch its model with \`dcl worker model ${worker.name} <fallback-model>\` or reassign its slice.`,
    });
    return true;
  }

  // (b) Unanswered @mention > 4m to a waiting/stopped worker
  for (const worker of liveWorkers) {
    if (worker.state !== "waiting" && worker.state !== "stopped") continue;
    const latestMentionMsg: BoardMessage | undefined = [...messages]
      .reverse()
      .find(
        (m) =>
          m.agent.toLowerCase() !== worker.name.toLowerCase() &&
          m.seq > worker.lastPostSeq &&
          matchesAgentMention(worker.name, worker.channels, m.mentions),
      );
    if (!latestMentionMsg) continue;
    if (now - latestMentionMsg.createdAt < SWARM_STALL_MENTION_GRACE_MS) continue;

    const targetKey = `mention:${worker.name}:${latestMentionMsg.seq}`;
    const prev = await getProactiveState(env.DB, project.id, "swarm.stall", targetKey);
    if (prev && (prev.cooldownUntil > now || prev.fireCount >= SWARM_STALL_MAX_ALERTS)) {
      continue;
    }

    const fireCount = await recordProactiveFire(env.DB, {
      projectId: project.id,
      kind: "swarm.stall",
      targetKey,
      cooldownMs: SWARM_STALL_BACKOFF_MS,
      metadata: { worker: worker.name, seq: latestMentionMsg.seq },
      now,
    });

    if (fireCount === 1) {
      // First stall tick: re-ping the worker directly
      await enqueueWakeEvent(env.DB, {
        projectId: project.id,
        kind: "swarm.stall",
        actor: "system",
        summary: `[stall] Unanswered board #${latestMentionMsg.seq} for @${worker.name}`,
        targetAgent: worker.name,
        payload: {
          stallType: "unanswered_mention",
          worker: worker.name,
          seq: latestMentionMsg.seq,
          attempt: 1,
        },
        now,
      });
    } else {
      // Repeat stall tick: escalate to coordinator
      await wakeProjectAgents(env, project, {
        kind: "swarm.stall",
        reason: `[stall] @${worker.name} has not answered #${latestMentionMsg.seq} (attempt ${fireCount})`,
        eventMetadata: {
          stallType: "unanswered_mention_escalated",
          worker: worker.name,
          seq: latestMentionMsg.seq,
          attempt: fireCount,
        },
        taskDescription: `Worker "${worker.name}" did not respond to board message #${latestMentionMsg.seq} after a re-ping (likely quota/crash). Inspect \`dcl worker status\` and \`dcl board read --seqs ${latestMentionMsg.seq}\`, then switch model, kill, or reassign.`,
      });
    }
    return true;
  }

  return false;
};

const checkGoalStagnation = async (
  env: Env,
  project: Project,
  latestDocContent: string,
  recentClosedExps: ExperimentSpec[],
  now: number,
): Promise<boolean> => {
  const graph = parseDocGraph(latestDocContent);
  const homeMarkdown = graph.homePage?.rawMarkdown ?? latestDocContent;
  const widgetCodes = extractDocumentWidgetCodes(homeMarkdown);
  if (widgetCodes.length === 0) return false;

  const { results: cacheRows } = await env.DB
    .prepare("SELECT code_hash, result_json FROM widget_cache WHERE project_id = ?")
    .bind(project.id)
    .all()
    .catch(() => ({ results: [] as Row[] }));
  const cacheByHash = new Map<string, WidgetMetricData>();
  for (const row of cacheRows as Row[]) {
    if (typeof row.code_hash !== "string" || typeof row.result_json !== "string") continue;
    try {
      cacheByHash.set(row.code_hash, JSON.parse(row.result_json) as WidgetMetricData);
    } catch {
      // ignore corrupt cache
    }
  }

  // Check if last 2 closed experiments failed in the exact same lever
  let forceRedTeamer = false;
  let blockedLever: string | null = null;
  if (recentClosedExps.length >= 2) {
    const [e1, e2] = recentClosedExps;
    if (
      e1.verdict !== "scale" &&
      e2.verdict !== "scale" &&
      e1.lever.trim().toLowerCase() === e2.lever.trim().toLowerCase()
    ) {
      forceRedTeamer = true;
      blockedLever = e1.lever;
    }
  }

  for (const rawCode of widgetCodes) {
    const normalized = rawCode.replace(/\r\n/g, "\n").trim();
    if (!normalized) continue;
    const parsed = parseWidgetBlock(normalized);
    const widgetHash = await sha256Hex(normalized);
    const data = parsed.kind === "static" ? parsed.data : cacheByHash.get(widgetHash) ?? null;
    if (!data) continue;
    const title =
      (parsed.kind === "static" ? parsed.data.title : parsed.directives.title) ||
      data.title ||
      "Home metric";

    const signal = detectWidgetStagnation(title, widgetHash, data);
    if (!signal) continue;

    const prev = await getProactiveState(env.DB, project.id, "goal.stagnant", widgetHash);
    if (prev && prev.cooldownUntil > now) continue;

    await recordProactiveFire(env.DB, {
      projectId: project.id,
      kind: "goal.stagnant",
      targetKey: widgetHash,
      cooldownMs: GOAL_STAGNANT_COOLDOWN_MS,
      metadata: {
        title: signal.title,
        trailingAvg: signal.trailingAvg,
        priorAvg: signal.priorAvg,
        pctChange: signal.pctChange,
        forceRedTeamer,
        blockedLever,
      },
      now,
    });

    const rotationNote = forceRedTeamer && blockedLever
      ? `\n- FORCED ROTATION: The last 2 experiments in lever "${blockedLever}" failed/did not scale. Do NOT repeat "${blockedLever}" — spawn a fresh-context \`red-teamer\` worker and pick an orthogonal lever (distribution, activation, pricing, product loop, or ICP).`
      : "\n- Spawn a fresh-context `red-teamer` worker if current `# Strategy` assumptions look stuck in a local minimum.";

    await wakeProjectAgents(env, project, {
      kind: "goal.stagnant",
      reason: `Stagnant metric "${signal.title}": trailing 7d avg ${signal.trailingAvg} vs prior ${signal.priorAvg} (${signal.pctChange}%)`,
      eventMetadata: {
        widgetHash: signal.widgetHash,
        title: signal.title,
        trailingAvg: signal.trailingAvg,
        priorAvg: signal.priorAvg,
        pctChange: signal.pctChange,
        forceRedTeamer,
        blockedLever,
      },
      taskDescription: [
        `Metric "${signal.title}" has flatlined/declined (trailing 7d avg ${signal.trailingAvg} vs prior ${signal.priorAvg}, ${signal.pctChange}%).`,
        "- Cite >= 2 raw external/reality sources outside `# Strategy` (e.g. user transcripts, PostHog/Stripe funnel breakdown, competitor teardown).",
        rotationNote.trim(),
        "- Ship either a falsifiable `kind='experiment'` issue (with baseline, win/kill criteria, and `evalAt`) or a data-backed strategic pivot. No generic brainstorming memos.",
      ].join("\n"),
    });
    return true;
  }

  return false;
};

const checkEmptyPipeline = async (
  env: Env,
  project: Project,
  openGoalIssues: Array<{ number: number; title: string }>,
  hasDocGoals: boolean,
  now: number,
): Promise<boolean> => {
  const prev = await getProactiveState(env.DB, project.id, "explore.empty_pipeline", "project");
  if (prev && prev.cooldownUntil > now) return false;

  const [lastEventRow, lastUsageRow] = await Promise.all([
    env.DB
      .prepare("SELECT MAX(timestamp) AS ts FROM events WHERE project_id = ?")
      .bind(project.id)
      .first()
      .catch(() => null) as Promise<Row | null>,
    env.DB
      .prepare("SELECT MAX(created_at) AS ts FROM project_usage WHERE project_id = ?")
      .bind(project.id)
      .first()
      .catch(() => null) as Promise<Row | null>,
  ]);

  const lastActivityAt = Math.max(
    Number(lastEventRow?.ts ?? 0),
    Number(lastUsageRow?.ts ?? 0),
  );
  if (lastActivityAt > 0 && now - lastActivityAt < EMPTY_PIPELINE_IDLE_THRESHOLD_MS) {
    return false;
  }

  const goalSource = openGoalIssues.length > 0 ? "issues" : hasDocGoals ? "doc" : "none";

  await recordProactiveFire(env.DB, {
    projectId: project.id,
    kind: "explore.empty_pipeline",
    targetKey: "project",
    cooldownMs: EMPTY_PIPELINE_COOLDOWN_MS,
    metadata: { openGoalCount: openGoalIssues.length, goalSource, lastActivityAt },
    now,
  });

  const sampleGoals = openGoalIssues
    .slice(0, 3)
    .map((g) => `#${g.number} "${g.title}"`)
    .join(", ");

  const reason =
    openGoalIssues.length > 0
      ? `No active experiments for ${openGoalIssues.length} open Goal issue(s) (idle >=12h)`
      : `No active experiments for project Goals / Focus (idle >=12h)`;

  const contextLine =
    openGoalIssues.length > 0
      ? `This project has ${openGoalIssues.length} open Goal issue(s) (${sampleGoals}), 0 active \`kind='experiment'\` issues, and has been idle for >=12h.`
      : `This project defines Goals / Focus in its living document, has 0 active \`kind='experiment'\` issues, and has been idle for >=12h.`;

  await wakeProjectAgents(env, project, {
    kind: "explore.empty_pipeline",
    reason,
    eventMetadata: {
      openGoalCount: openGoalIssues.length,
      goalSource,
      lastActivityAt,
    },
    taskDescription: [
      contextLine,
      'Identify the single highest-leverage bottleneck blocking the Goal and launch 1 concrete, falsifiable `experiment` issue (`dcl issue open --kind experiment ...`). Default-proactive, opt-out autonomy applies with zero user setup: auto-launch low-blast-radius, reversible, $0-spend tests (`--blast-radius auto`), or propose 1 crisp higher-risk/brand-facing/pricing/paid-spend test (`--blast-radius gated`) with 1-click quick-reply buttons ("Approve & run", "Run similar tests on your own", "Slow down / do less").',
    ].join("\n"),
  });
  return true;
};

const checkModelStaleBet = async (
  env: Env,
  project: Project,
  latestDocContent: string,
  openExperiments: Array<{ number: number; experiment: ExperimentSpec | null }>,
  now: number,
): Promise<boolean> => {
  const modelCodes = extractDocumentModelCodes(latestDocContent);
  if (modelCodes.length === 0) return false;

  for (const rawCode of modelCodes) {
    const codeHash = await sha256Hex(rawCode.replace(/\r\n/g, "\n").trim());
    const row = (await env.DB
      .prepare(
        `SELECT verify_status, result_json, verified_at
         FROM model_cache
         WHERE project_id = ? AND code_hash = ?
         LIMIT 1`,
      )
      .bind(project.id, codeHash)
      .first()
      .catch(() => null)) as Row | null;
    if (!row || typeof row.result_json !== "string") continue;

    const verifiedAt = Number(row.verified_at ?? 0);
    if (verifiedAt > 0 && now - verifiedAt < MODEL_STALE_AGE_MS) continue;

    let parsed: ModelResult;
    try {
      parsed = JSON.parse(row.result_json) as ModelResult;
    } catch {
      continue;
    }

    const summary = summarizeModelResult(
      parsed,
      String(row.verify_status ?? "verified") === "error" ? "error" : "verified",
    );
    const highRiskBets = summary.untestedAssumptions.filter((b) => b.risk === "high");
    if (summary.openGaps.length === 0 && highRiskBets.length === 0) continue;

    // Skip if an open experiment already references this model or one of its gaps/bets
    const targetTitles = [
      summary.title ?? "",
      ...summary.openGaps.map((g) => g.title),
      ...highRiskBets.map((b) => b.title),
    ]
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
    const hasLinkedExperiment = openExperiments.some((e) => {
      const ref = (e.experiment?.bottleneckRef ?? "").toLowerCase();
      return (
        ref.includes(codeHash.slice(0, 8)) ||
        targetTitles.some((t) => ref.includes(t))
      );
    });
    if (hasLinkedExperiment) continue;

    const prev = await getProactiveState(env.DB, project.id, "model.stale_bet", codeHash);
    if (prev && prev.cooldownUntil > now) continue;

    await recordProactiveFire(env.DB, {
      projectId: project.id,
      kind: "model.stale_bet",
      targetKey: codeHash,
      cooldownMs: MODEL_STALE_BET_COOLDOWN_MS,
      metadata: {
        title: summary.title,
        openGaps: summary.openGaps.length,
        highRiskBets: highRiskBets.length,
      },
      now,
    });

    const gapList = [
      ...summary.openGaps.slice(0, 3).map((g) => `gap: ${g.title}`),
      ...highRiskBets.slice(0, 3).map((b) => `high-risk bet: ${b.title}`),
    ].join("; ");

    await wakeProjectAgents(env, project, {
      kind: "model.stale_bet",
      reason: `Stale model "${summary.title || "Project model"}" has untested gaps/bets (>7d): ${gapList.slice(0, 120)}`,
      eventMetadata: {
        modelHash: codeHash,
        title: summary.title,
        openGaps: summary.openGaps,
        highRiskBets,
      },
      taskDescription: [
        `Formal model "${summary.title || "Project model"}" has unresolved gaps or high-risk untested assumptions untouched for >7 days (${gapList}) with no active experiment linked.`,
        "Design the cheapest falsifiable test or data audit to prove or disprove the riskiest assumption, and open a `kind='experiment'` issue referencing `bottleneckRef`.",
      ].join("\n"),
    });
    return true;
  }

  return false;
};

/**
 * Cross-project anti-waste proactive tick invoked by Worker Cron (`runCronTick`).
 * Queries ONLY active projects with a currently online watcher so offline/paused
 * projects incur zero per-project queries and zero queued wakes.
 */
export const runProactiveChecks = async (
  env: Env,
  now = Date.now(),
): Promise<ProactiveCheckSummary[]> => {
  const cutoff = now - PROACTIVE_WATCHER_ONLINE_WINDOW_MS;
  let candidateIds: string[] = [];
  try {
    const { results } = await env.DB
      .prepare(
        `SELECT p.id
         FROM projects p
         INNER JOIN project_agent_state s ON s.project_id = p.id
         WHERE p.status = 'active'
           AND s.active_watcher_id IS NOT NULL
           AND s.last_seen_at >= ?`,
      )
      .bind(cutoff)
      .all();
    candidateIds = (results as Row[]).map((r) => String(r.id)).filter(Boolean);
  } catch {
    return [];
  }

  const summaries: ProactiveCheckSummary[] = [];
  for (const projectId of candidateIds) {
    try {
      const project = await getProjectById(env.DB, projectId);
      if (!project) continue;
      const res = await evaluateProjectProactiveChecks(env, project, now);
      summaries.push(res);
    } catch {
      // Never let a proactive check failure disrupt cron tick
    }
  }
  return summaries;
};
