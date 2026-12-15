import type {
  ModelUsageBreakdown,
  ProjectUsageSummary,
  TokenUsageBucket,
  TokenUsageTotals,
} from "../../src/types";

type Row = Record<string, unknown>;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;

const newUsageId = () =>
  `usg_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;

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

  const byModel = Array.from(byModelMap.values()).sort(
    (a, b) => b.totalTokens - a.totalTokens,
  );

  return {
    last24h,
    last7d,
    allTime,
    byModel,
    lastTurnAt,
    hourly24h,
    daily14d,
  };
};

export const recordProjectUsage = async (
  db: D1Database,
  input: {
    projectId: string;
    harness: string;
    model?: string | null;
    threadId?: string | null;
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
  const model = input.model?.trim() ? input.model.trim().slice(0, 120) : null;
  const threadId = input.threadId?.trim()
    ? input.threadId.trim().slice(0, 160)
    : null;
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

  return {
    id,
    totalTokens:
      inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens,
  };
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
