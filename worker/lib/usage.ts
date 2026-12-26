import type {
  IssueUsageSummary,
  ModelUsageBreakdown,
  ProjectUsageCompact,
  ProjectUsageQueryResult,
  ProjectUsageSummary,
  ProjectUsageWindowSummary,
  TokenUsageBucket,
  TokenUsageTotals,
  TurnUsageBrief,
  UsageBurnWindow,
  UsageTurnEntry,
} from "../../src/types";

type Row = Record<string, unknown>;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;

const newUsageId = () =>
  `usg_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;

export const sanitizeTurnId = (raw: unknown): string | null => {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().slice(0, 80);
  if (!trimmed || !/^[A-Za-z0-9._:-]+$/.test(trimmed)) return null;
  return trimmed;
};

export const sanitizeModelName = (raw: unknown): string | null => {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().slice(0, 120);
  return trimmed || null;
};

const clampInt = (raw: unknown): number => {
  const n = Number(raw ?? 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(n);
};

const clampNullableFloat = (raw: unknown): number | null => {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
};

export const emptyUsageTotals = (): TokenUsageTotals => ({
  turns: 0,
  inputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  costUsd: null,
});

export interface UsageRecordRow {
  harness: string;
  model: string | null;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  costUsd: number | null;
  createdAt: number;
}

export interface UsageDetailRow extends UsageRecordRow {
  id: string;
  threadId: string | null;
  turnId?: string | null;
  durationMs: number | null;
  subagentCount: number;
}

export interface ProjectUsageQueryOptions {
  hours?: number;
  days?: number;
  since?: number | string | null;
  until?: number | string | null;
  model?: string | null;
  harness?: string | null;
  turns?: number;
  includeBuckets?: boolean;
}

export const parseUsageTimestamp = (raw: unknown): number | null => {
  if (raw === null || raw === undefined || raw === "" || typeof raw === "boolean") {
    return null;
  }
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const n = Number(trimmed);
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : null;
  }
  return null;
};

const addIntoTotals = (target: TokenUsageTotals, row: UsageRecordRow): void => {
  target.turns += 1;
  target.inputTokens += row.inputTokens;
  target.cacheReadTokens += row.cacheReadTokens;
  target.cacheWriteTokens += row.cacheWriteTokens;
  target.outputTokens += row.outputTokens;
  target.totalTokens +=
    row.inputTokens +
    row.cacheReadTokens +
    row.cacheWriteTokens +
    row.outputTokens;
  if (row.costUsd !== null) {
    target.costUsd = (target.costUsd ?? 0) + row.costUsd;
  }
};

const aggregateByModel = (rows: UsageRecordRow[]): ModelUsageBreakdown[] => {
  const byModelMap = new Map<string, ModelUsageBreakdown>();
  for (const row of rows) {
    const modelName = row.model?.trim() || "unknown";
    const harnessName = row.harness.trim() || "unknown";
    const key = `${harnessName}::${modelName}`;
    let entry = byModelMap.get(key);
    if (!entry) {
      entry = {
        ...emptyUsageTotals(),
        model: modelName,
        harness: harnessName,
      };
      byModelMap.set(key, entry);
    }
    addIntoTotals(entry, row);
  }
  return Array.from(byModelMap.values()).sort((a, b) => {
    const uncachedDiff =
      b.inputTokens + b.outputTokens - (a.inputTokens + a.outputTokens);
    return uncachedDiff !== 0 ? uncachedDiff : b.totalTokens - a.totalTokens;
  });
};

const toBurnWindow = (
  totals: TokenUsageTotals,
  extra?: { uncachedTokensPerHour?: number; uncachedTokensPerDay?: number },
): UsageBurnWindow => {
  const uncachedTokens = totals.inputTokens + totals.outputTokens;
  const cachedTokens = totals.cacheReadTokens + totals.cacheWriteTokens;
  return {
    turns: totals.turns,
    uncachedTokens,
    cachedTokens,
    totalTokens: totals.totalTokens,
    costUsd: totals.costUsd,
    avgUncachedTokensPerTurn:
      totals.turns > 0 ? Math.round(uncachedTokens / totals.turns) : 0,
    ...(extra?.uncachedTokensPerHour !== undefined
      ? { uncachedTokensPerHour: extra.uncachedTokensPerHour }
      : {}),
    ...(extra?.uncachedTokensPerDay !== undefined
      ? { uncachedTokensPerDay: extra.uncachedTokensPerDay }
      : {}),
  };
};

export const summarizeCompactUsage = (
  rows: UsageRecordRow[],
  now = Date.now(),
): ProjectUsageCompact => {
  const last1h = emptyUsageTotals();
  const last24h = emptyUsageTotals();
  const last7d = emptyUsageTotals();
  const allTime = emptyUsageTotals();
  let lastTurnAt: number | null = null;

  const cutoff1h = now - HOUR_MS;
  const cutoff24h = now - DAY_MS;
  const cutoff7d = now - WEEK_MS;

  for (const row of rows) {
    if (lastTurnAt === null || row.createdAt > lastTurnAt) {
      lastTurnAt = row.createdAt;
    }
    addIntoTotals(allTime, row);
    if (row.createdAt >= cutoff7d) addIntoTotals(last7d, row);
    if (row.createdAt >= cutoff24h) addIntoTotals(last24h, row);
    if (row.createdAt >= cutoff1h) addIntoTotals(last1h, row);
  }

  return {
    last1h: toBurnWindow(last1h),
    last24h: toBurnWindow(last24h, {
      uncachedTokensPerHour: Math.round(
        (last24h.inputTokens + last24h.outputTokens) / 24,
      ),
    }),
    last7d: toBurnWindow(last7d, {
      uncachedTokensPerDay: Math.round(
        (last7d.inputTokens + last7d.outputTokens) / 7,
      ),
    }),
    allTime: toBurnWindow(allTime),
    lastTurnAt,
  };
};

export const summarizeUsageRows = (
  rows: UsageRecordRow[],
  now = Date.now(),
): ProjectUsageSummary => {
  const last24h = emptyUsageTotals();
  const last7d = emptyUsageTotals();
  const allTime = emptyUsageTotals();
  const byModelMap = new Map<string, ModelUsageBreakdown>();
  let lastTurnAt: number | null = null;

  const cutoff24h = now - DAY_MS;
  const cutoff7d = now - WEEK_MS;

  const currentHourStart = Math.floor(now / HOUR_MS) * HOUR_MS;
  const firstHourStart = currentHourStart - 23 * HOUR_MS;
  const hourly24h: TokenUsageBucket[] = Array.from({ length: 24 }, (_, i) => ({
    startAt: firstHourStart + i * HOUR_MS,
    turns: 0,
    uncachedTokens: 0,
    cachedTokens: 0,
    totalTokens: 0,
  }));

  const currentDayStart = Math.floor(now / DAY_MS) * DAY_MS;
  const firstDayStart = currentDayStart - 13 * DAY_MS;
  const daily14d: TokenUsageBucket[] = Array.from({ length: 14 }, (_, i) => ({
    startAt: firstDayStart + i * DAY_MS,
    turns: 0,
    uncachedTokens: 0,
    cachedTokens: 0,
    totalTokens: 0,
  }));

  for (const row of rows) {
    if (lastTurnAt === null || row.createdAt > lastTurnAt) {
      lastTurnAt = row.createdAt;
    }
    addIntoTotals(allTime, row);
    if (row.createdAt >= cutoff7d) {
      addIntoTotals(last7d, row);
    }
    if (row.createdAt >= cutoff24h) {
      addIntoTotals(last24h, row);
    }

    const uncached = row.inputTokens + row.outputTokens;
    const cached = row.cacheReadTokens + row.cacheWriteTokens;
    const total = uncached + cached;

    if (row.createdAt >= firstHourStart && row.createdAt < currentHourStart + HOUR_MS) {
      const hIdx = Math.floor((row.createdAt - firstHourStart) / HOUR_MS);
      if (hIdx >= 0 && hIdx < hourly24h.length) {
        hourly24h[hIdx].turns += 1;
        hourly24h[hIdx].uncachedTokens += uncached;
        hourly24h[hIdx].cachedTokens += cached;
        hourly24h[hIdx].totalTokens += total;
      }
    }

    if (row.createdAt >= firstDayStart && row.createdAt < currentDayStart + DAY_MS) {
      const dIdx = Math.floor((row.createdAt - firstDayStart) / DAY_MS);
      if (dIdx >= 0 && dIdx < daily14d.length) {
        daily14d[dIdx].turns += 1;
        daily14d[dIdx].uncachedTokens += uncached;
        daily14d[dIdx].cachedTokens += cached;
        daily14d[dIdx].totalTokens += total;
      }
    }
  }

  return {
    last24h,
    last7d,
    allTime,
    byModel: aggregateByModel(rows),
    lastTurnAt,
    hourly24h,
    daily14d,
  };
};

const toUsageTurnEntry = (row: UsageDetailRow): UsageTurnEntry => {
  const uncachedTokens = row.inputTokens + row.outputTokens;
  const cachedTokens = row.cacheReadTokens + row.cacheWriteTokens;
  return {
    id: row.id,
    harness: row.harness,
    model: row.model,
    threadId: row.threadId,
    ...(row.turnId ? { turnId: row.turnId } : {}),
    inputTokens: row.inputTokens,
    cacheReadTokens: row.cacheReadTokens,
    cacheWriteTokens: row.cacheWriteTokens,
    outputTokens: row.outputTokens,
    uncachedTokens,
    cachedTokens,
    totalTokens: uncachedTokens + cachedTokens,
    costUsd: row.costUsd,
    durationMs: row.durationMs,
    subagentCount: row.subagentCount,
    createdAt: row.createdAt,
  };
};

export const buildProjectUsageQueryResult = (
  rows: UsageDetailRow[],
  options?: ProjectUsageQueryOptions,
  now = Date.now(),
): ProjectUsageQueryResult => {
  const fullSummary = summarizeUsageRows(rows, now);
  const usage: ProjectUsageSummary =
    options?.includeBuckets === false
      ? {
          last24h: fullSummary.last24h,
          last7d: fullSummary.last7d,
          allTime: fullSummary.allTime,
          byModel: fullSummary.byModel,
          lastTurnAt: fullSummary.lastTurnAt,
        }
      : fullSummary;
  const burn = summarizeCompactUsage(rows, now);

  const parsedUntil = parseUsageTimestamp(options?.until);
  const untilMs = parsedUntil ?? now;
  const hours =
    options?.hours != null && Number.isFinite(options.hours) && options.hours > 0
      ? Math.max(0.25, Math.min(24 * 365, options.hours))
      : null;
  const days =
    options?.days != null && Number.isFinite(options.days) && options.days > 0
      ? Math.max(0.25, Math.min(365, options.days))
      : null;
  const parsedSince = parseUsageTimestamp(options?.since);
  const sinceMs =
    parsedSince ??
    (hours != null
      ? untilMs - Math.round(hours * HOUR_MS)
      : days != null
        ? untilMs - Math.round(days * DAY_MS)
        : null);

  const modelFilter = options?.model?.trim().toLowerCase() || null;
  const harnessFilter = options?.harness?.trim().toLowerCase() || null;

  const sortedRows = [...rows].sort((a, b) => b.createdAt - a.createdAt);
  const matchingRows = sortedRows.filter((row) => {
    if (sinceMs !== null && row.createdAt < sinceMs) return false;
    if (parsedUntil !== null && row.createdAt > parsedUntil) return false;
    if (modelFilter && !(row.model ?? "").toLowerCase().includes(modelFilter)) {
      return false;
    }
    if (harnessFilter && row.harness.toLowerCase() !== harnessFilter) {
      return false;
    }
    return true;
  });

  const turnsLimit =
    options?.turns != null && Number.isFinite(options.turns)
      ? Math.max(0, Math.min(100, Math.floor(options.turns)))
      : 15;
  const recentTurns = matchingRows.slice(0, turnsLimit).map(toUsageTurnEntry);

  const hasFilter =
    sinceMs !== null ||
    parsedUntil !== null ||
    modelFilter !== null ||
    harnessFilter !== null;

  let window: ProjectUsageWindowSummary | undefined;
  if (hasFilter) {
    const totals = emptyUsageTotals();
    let totalSubagents = 0;
    let durationSum = 0;
    let durationCount = 0;
    for (const row of matchingRows) {
      addIntoTotals(totals, row);
      totalSubagents += row.subagentCount;
      if (row.durationMs != null && row.durationMs > 0) {
        durationSum += row.durationMs;
        durationCount += 1;
      }
    }
    const uncachedTokens = totals.inputTokens + totals.outputTokens;
    const cachedTokens = totals.cacheReadTokens + totals.cacheWriteTokens;
    const spanHours =
      sinceMs !== null && untilMs > sinceMs
        ? Math.round(((untilMs - sinceMs) / HOUR_MS) * 100) / 100
        : null;
    window = {
      since: sinceMs,
      until: untilMs,
      hours: spanHours,
      model: options?.model?.trim() || null,
      harness: options?.harness?.trim() || null,
      totals: {
        ...totals,
        uncachedTokens,
        cachedTokens,
        avgUncachedTokensPerTurn:
          totals.turns > 0 ? Math.round(uncachedTokens / totals.turns) : 0,
        totalSubagents,
        avgDurationMs:
          durationCount > 0 ? Math.round(durationSum / durationCount) : null,
        uncachedTokensPerHour:
          spanHours !== null && spanHours > 0
            ? Math.round(uncachedTokens / spanHours)
            : null,
      },
      byModel: aggregateByModel(matchingRows),
    };
  }

  return {
    usage,
    burn,
    ...(window ? { window } : {}),
    recentTurns,
    totalMatchingTurns: matchingRows.length,
  };
};

export const recordTurnIssueTouch = async (
  db: D1Database,
  projectId: string,
  turnId: string | null | undefined,
  issueId: string | null | undefined,
  now = Date.now(),
): Promise<void> => {
  const cleanTurnId = sanitizeTurnId(turnId);
  const cleanIssueId = typeof issueId === "string" ? issueId.trim() : "";
  if (!cleanTurnId || !cleanIssueId) return;
  try {
    await db
      .prepare(
        `INSERT OR IGNORE INTO project_turn_issues (project_id, turn_id, issue_id, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .bind(projectId, cleanTurnId, cleanIssueId, now)
      .run();
  } catch {
    // Gracefully handle pre-migration test DBs
  }
};

export const recordTurnIssueTouchByNumber = async (
  db: D1Database,
  projectId: string,
  turnId: string | null | undefined,
  issueNumber: number | null | undefined,
  now = Date.now(),
): Promise<void> => {
  const cleanTurnId = sanitizeTurnId(turnId);
  if (!cleanTurnId || issueNumber == null || !Number.isFinite(issueNumber) || issueNumber <= 0) {
    return;
  }
  try {
    const row = (await db
      .prepare("SELECT id FROM issues WHERE project_id = ? AND number = ? LIMIT 1")
      .bind(projectId, Math.floor(issueNumber))
      .first()) as Row | null;
    if (row?.id) {
      await recordTurnIssueTouch(db, projectId, cleanTurnId, String(row.id), now);
    }
  } catch {
    // Ignore on pre-migration test DBs
  }
};

export const recordProjectUsage = async (
  db: D1Database,
  input: {
    projectId: string;
    harness: string;
    model?: string | null;
    threadId?: string | null;
    turnId?: string | null;
    wakeIssueNumbers?: number[] | null;
    inputTokens: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
    outputTokens: number;
    costUsd?: number | null;
    durationMs?: number | null;
    subagentCount?: number;
    createdAt?: number;
  },
): Promise<{
  id: string;
  totalTokens: number;
}> => {
  const id = newUsageId();
  const harness = (input.harness || "unknown").trim().slice(0, 40) || "unknown";
  const model = sanitizeModelName(input.model);
  const threadId = input.threadId?.trim()
    ? input.threadId.trim().slice(0, 160)
    : null;
  const turnId = sanitizeTurnId(input.turnId);
  const inputTokens = clampInt(input.inputTokens);
  const cacheReadTokens = clampInt(input.cacheReadTokens);
  const cacheWriteTokens = clampInt(input.cacheWriteTokens);
  const outputTokens = clampInt(input.outputTokens);
  const costUsd = clampNullableFloat(input.costUsd);
  const durationMs =
    input.durationMs != null ? clampInt(input.durationMs) : null;
  const subagentCount = clampInt(input.subagentCount);
  const createdAt =
    input.createdAt != null && Number.isFinite(input.createdAt) && input.createdAt > 0
      ? Math.floor(input.createdAt)
      : Date.now();

  try {
    await db
      .prepare(
        `INSERT INTO project_usage
         (id, project_id, harness, model, thread_id, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, duration_ms, subagent_count, created_at, turn_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.projectId,
        harness,
        model,
        threadId,
        inputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        outputTokens,
        costUsd,
        durationMs,
        subagentCount,
        createdAt,
        turnId,
      )
      .run();
  } catch {
    // Fallback for pre-migration DBs without turn_id column
    await db
      .prepare(
        `INSERT INTO project_usage
         (id, project_id, harness, model, thread_id, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, duration_ms, subagent_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.projectId,
        harness,
        model,
        threadId,
        inputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        outputTokens,
        costUsd,
        durationMs,
        subagentCount,
        createdAt,
      )
      .run();
  }

  if (turnId) {
    if (model) {
      await Promise.all([
        db
          .prepare(
            `UPDATE issue_comments
             SET model = ?
             WHERE project_id = ? AND turn_id = ?`,
          )
          .bind(model, input.projectId, turnId)
          .run()
          .catch(() => {}),
        db
          .prepare(
            `UPDATE issues
             SET author_model = ?
             WHERE project_id = ? AND author_turn_id = ?`,
          )
          .bind(model, input.projectId, turnId)
          .run()
          .catch(() => {}),
      ]);
    }

    const wakeNums = Array.isArray(input.wakeIssueNumbers)
      ? Array.from(
          new Set(
            input.wakeIssueNumbers
              .map((n) => Math.floor(Number(n)))
              .filter((n) => Number.isFinite(n) && n > 0),
          ),
        ).slice(0, 20)
      : [];

    if (wakeNums.length > 0) {
      try {
        const existing = (await db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM project_turn_issues
             WHERE project_id = ? AND turn_id = ?`,
          )
          .bind(input.projectId, turnId)
          .first()) as Row | null;
        if (Number(existing?.cnt ?? 0) === 0) {
          for (const num of wakeNums) {
            await recordTurnIssueTouchByNumber(
              db,
              input.projectId,
              turnId,
              num,
              createdAt,
            );
          }
        }
      } catch {
        // Ignore on pre-migration DBs
      }
    }
  }

  return {
    id,
    totalTokens:
      inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens,
  };
};

export interface TurnUsageLinkRow {
  turnId: string;
  issueId: string;
}

export interface TurnUsageRow {
  turnId: string;
  harness: string;
  model: string | null;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  costUsd: number | null;
}

export const summarizeIssueUsage = (
  usageRows: TurnUsageRow[],
  turnIssueLinks: TurnUsageLinkRow[],
): {
  byIssueId: Map<string, IssueUsageSummary>;
  byTurnId: Map<string, TurnUsageBrief>;
} => {
  const byTurnId = new Map<string, TurnUsageBrief>();
  const turnModelTokens = new Map<string, Map<string, number>>();

  for (const row of usageRows) {
    const turnId = sanitizeTurnId(row.turnId);
    if (!turnId) continue;
    const uncached = clampInt(row.inputTokens) + clampInt(row.outputTokens);
    const cached = clampInt(row.cacheReadTokens) + clampInt(row.cacheWriteTokens);
    const total = uncached + cached;
    if (total <= 0) continue;

    let brief = byTurnId.get(turnId);
    if (!brief) {
      brief = {
        model: sanitizeModelName(row.model),
        harness: row.harness.trim() || "unknown",
        uncachedTokens: 0,
        cachedTokens: 0,
        totalTokens: 0,
        costUsd: null,
      };
      byTurnId.set(turnId, brief);
    }
    brief.uncachedTokens += uncached;
    brief.cachedTokens += cached;
    brief.totalTokens += total;
    if (row.costUsd !== null) {
      brief.costUsd = (brief.costUsd ?? 0) + row.costUsd;
    }
    const cleanModel = sanitizeModelName(row.model);
    if (cleanModel) {
      let modelMap = turnModelTokens.get(turnId);
      if (!modelMap) {
        modelMap = new Map();
        turnModelTokens.set(turnId, modelMap);
      }
      modelMap.set(cleanModel, (modelMap.get(cleanModel) ?? 0) + Math.max(uncached, 1));
    }
  }

  for (const [turnId, modelMap] of turnModelTokens) {
    const brief = byTurnId.get(turnId);
    if (!brief) continue;
    let bestModel = brief.model;
    let bestScore = -1;
    for (const [m, score] of modelMap) {
      if (score > bestScore) {
        bestScore = score;
        bestModel = m;
      }
    }
    brief.model = bestModel;
  }

  const issuesByTurn = new Map<string, Set<string>>();
  for (const link of turnIssueLinks) {
    const turnId = sanitizeTurnId(link.turnId);
    const issueId = link.issueId.trim();
    if (!turnId || !issueId) continue;
    let set = issuesByTurn.get(turnId);
    if (!set) {
      set = new Set();
      issuesByTurn.set(turnId, set);
    }
    set.add(issueId);
  }

  interface IssueAccum {
    turns: number;
    uncachedTokens: number;
    cachedTokens: number;
    totalTokens: number;
    costUsd: number | null;
    estimated: boolean;
    modelScores: Map<string, number>;
  }

  const accumByIssue = new Map<string, IssueAccum>();
  for (const [turnId, brief] of byTurnId) {
    const linked = issuesByTurn.get(turnId);
    if (!linked || linked.size === 0) continue;
    const share = 1 / linked.size;
    const isShared = linked.size > 1;
    for (const issueId of linked) {
      let acc = accumByIssue.get(issueId);
      if (!acc) {
        acc = {
          turns: 0,
          uncachedTokens: 0,
          cachedTokens: 0,
          totalTokens: 0,
          costUsd: null,
          estimated: false,
          modelScores: new Map(),
        };
        accumByIssue.set(issueId, acc);
      }
      acc.turns += 1;
      acc.uncachedTokens += brief.uncachedTokens * share;
      acc.cachedTokens += brief.cachedTokens * share;
      acc.totalTokens += brief.totalTokens * share;
      if (brief.costUsd !== null) {
        acc.costUsd = (acc.costUsd ?? 0) + brief.costUsd * share;
      }
      if (isShared) acc.estimated = true;
      if (brief.model) {
        acc.modelScores.set(
          brief.model,
          (acc.modelScores.get(brief.model) ?? 0) + Math.max(brief.uncachedTokens * share, 1),
        );
      }
    }
  }

  const byIssueId = new Map<string, IssueUsageSummary>();
  for (const [issueId, acc] of accumByIssue) {
    const models = Array.from(acc.modelScores.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([m]) => m);
    byIssueId.set(issueId, {
      turns: acc.turns,
      uncachedTokens: Math.round(acc.uncachedTokens),
      cachedTokens: Math.round(acc.cachedTokens),
      totalTokens: Math.round(acc.totalTokens),
      costUsd: acc.costUsd,
      estimated: acc.estimated,
      models,
    });
  }

  return { byIssueId, byTurnId };
};

export const getProjectIssueUsage = async (
  db: D1Database,
  projectId: string,
): Promise<{
  byIssueId: Map<string, IssueUsageSummary>;
  byTurnId: Map<string, TurnUsageBrief>;
}> => {
  try {
    const [usageRes, linksRes] = await Promise.all([
      db
        .prepare(
          `SELECT turn_id, harness, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd
           FROM project_usage
           WHERE project_id = ? AND turn_id IS NOT NULL`,
        )
        .bind(projectId)
        .all(),
      db
        .prepare(
          `SELECT turn_id, issue_id
           FROM project_turn_issues
           WHERE project_id = ?`,
        )
        .bind(projectId)
        .all(),
    ]);

    const usageRows: TurnUsageRow[] = (usageRes.results as Row[]).map((r) => ({
      turnId: String(r.turn_id ?? ""),
      harness: String(r.harness ?? "unknown"),
      model: r.model ? String(r.model) : null,
      inputTokens: clampInt(r.input_tokens),
      cacheReadTokens: clampInt(r.cache_read_tokens),
      cacheWriteTokens: clampInt(r.cache_write_tokens),
      outputTokens: clampInt(r.output_tokens),
      costUsd: clampNullableFloat(r.cost_usd),
    }));

    const links: TurnUsageLinkRow[] = (linksRes.results as Row[]).map((r) => ({
      turnId: String(r.turn_id ?? ""),
      issueId: String(r.issue_id ?? ""),
    }));

    return summarizeIssueUsage(usageRows, links);
  } catch {
    return { byIssueId: new Map(), byTurnId: new Map() };
  }
};

export const getProjectUsageSummary = async (
  db: D1Database,
  projectId: string,
  now = Date.now(),
): Promise<ProjectUsageSummary> => {
  try {
    const { results } = await db
      .prepare(
        `SELECT harness, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, created_at
         FROM project_usage
         WHERE project_id = ?
         ORDER BY created_at DESC`,
      )
      .bind(projectId)
      .all();

    const rows: UsageRecordRow[] = (results as Row[]).map((r) => ({
      harness: String(r.harness ?? "unknown"),
      model: r.model ? String(r.model) : null,
      inputTokens: clampInt(r.input_tokens),
      cacheReadTokens: clampInt(r.cache_read_tokens),
      cacheWriteTokens: clampInt(r.cache_write_tokens),
      outputTokens: clampInt(r.output_tokens),
      costUsd: clampNullableFloat(r.cost_usd),
      createdAt: Number(r.created_at ?? 0),
    }));

    return summarizeUsageRows(rows, now);
  } catch {
    // Gracefully handle pre-migration test DBs
    return summarizeUsageRows([], now);
  }
};

export const queryProjectUsage = async (
  db: D1Database,
  projectId: string,
  options?: ProjectUsageQueryOptions,
  now = Date.now(),
): Promise<ProjectUsageQueryResult> => {
  try {
    let results: Row[] = [];
    try {
      const q = await db
        .prepare(
          `SELECT id, harness, model, thread_id, turn_id, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, duration_ms, subagent_count, created_at
           FROM project_usage
           WHERE project_id = ?
           ORDER BY created_at DESC`,
        )
        .bind(projectId)
        .all();
      results = q.results as Row[];
    } catch {
      const q = await db
        .prepare(
          `SELECT id, harness, model, thread_id, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, duration_ms, subagent_count, created_at
           FROM project_usage
           WHERE project_id = ?
           ORDER BY created_at DESC`,
        )
        .bind(projectId)
        .all();
      results = q.results as Row[];
    }

    const rows: UsageDetailRow[] = results.map((r) => ({
      id: String(r.id ?? ""),
      harness: String(r.harness ?? "unknown"),
      model: r.model ? String(r.model) : null,
      threadId: r.thread_id ? String(r.thread_id) : null,
      turnId: r.turn_id ? String(r.turn_id) : null,
      inputTokens: clampInt(r.input_tokens),
      cacheReadTokens: clampInt(r.cache_read_tokens),
      cacheWriteTokens: clampInt(r.cache_write_tokens),
      outputTokens: clampInt(r.output_tokens),
      costUsd: clampNullableFloat(r.cost_usd),
      durationMs: r.duration_ms != null ? clampInt(r.duration_ms) : null,
      subagentCount: clampInt(r.subagent_count),
      createdAt: Number(r.created_at ?? 0),
    }));

    return buildProjectUsageQueryResult(rows, options, now);
  } catch {
    // Gracefully handle pre-migration test DBs
    return buildProjectUsageQueryResult([], options, now);
  }
};

export const getProjectUsageCompact = async (
  db: D1Database,
  projectId: string,
  now = Date.now(),
): Promise<ProjectUsageCompact> => {
  try {
    const { results } = await db
      .prepare(
        `SELECT harness, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, created_at
         FROM project_usage
         WHERE project_id = ?
         ORDER BY created_at DESC`,
      )
      .bind(projectId)
      .all();

    const rows: UsageRecordRow[] = (results as Row[]).map((r) => ({
      harness: String(r.harness ?? "unknown"),
      model: r.model ? String(r.model) : null,
      inputTokens: clampInt(r.input_tokens),
      cacheReadTokens: clampInt(r.cache_read_tokens),
      cacheWriteTokens: clampInt(r.cache_write_tokens),
      outputTokens: clampInt(r.output_tokens),
      costUsd: clampNullableFloat(r.cost_usd),
      createdAt: Number(r.created_at ?? 0),
    }));

    return summarizeCompactUsage(rows, now);
  } catch {
    // Gracefully handle pre-migration test DBs
    return summarizeCompactUsage([], now);
  }
};

export interface ProjectUsageSnapshot {
  usage24hTokens: number;
  usage7dTokens: number;
  usageTotalTokens: number;
  usage24hUncachedTokens: number;
  usage7dUncachedTokens: number;
  usageTotalUncachedTokens: number;
}

export const getUsageByProjectIds = async (
  db: D1Database,
  projectIds: string[],
  now = Date.now(),
): Promise<Map<string, ProjectUsageSnapshot>> => {
  const out = new Map<string, ProjectUsageSnapshot>();
  if (projectIds.length === 0) return out;

  const cutoff24h = now - DAY_MS;
  const cutoff7d = now - WEEK_MS;
  const placeholders = projectIds.map(() => "?").join(", ");

  try {
    const { results } = await db
      .prepare(
        `SELECT
           project_id,
           SUM(CASE WHEN created_at >= ? THEN input_tokens + cache_read_tokens + cache_write_tokens + output_tokens ELSE 0 END) AS t24,
           SUM(CASE WHEN created_at >= ? THEN input_tokens + cache_read_tokens + cache_write_tokens + output_tokens ELSE 0 END) AS t7,
           SUM(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens) AS tall,
           SUM(CASE WHEN created_at >= ? THEN input_tokens + output_tokens ELSE 0 END) AS u24,
           SUM(CASE WHEN created_at >= ? THEN input_tokens + output_tokens ELSE 0 END) AS u7,
           SUM(input_tokens + output_tokens) AS uall
         FROM project_usage
         WHERE project_id IN (${placeholders})
         GROUP BY project_id`,
      )
      .bind(cutoff24h, cutoff7d, cutoff24h, cutoff7d, ...projectIds)
      .all();

    for (const r of results as Row[]) {
      out.set(String(r.project_id), {
        usage24hTokens: clampInt(r.t24),
        usage7dTokens: clampInt(r.t7),
        usageTotalTokens: clampInt(r.tall),
        usage24hUncachedTokens: clampInt(r.u24),
        usage7dUncachedTokens: clampInt(r.u7),
        usageTotalUncachedTokens: clampInt(r.uall),
      });
    }
  } catch {
    // Gracefully handle pre-migration DBs
  }

  return out;
};
