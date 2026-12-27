import type { Env } from "../types";
import type {
  MetricAnomalySignal,
  Project,
  WidgetMetricSummary,
} from "../../src/types";
import { parseDocGraph } from "../../src/lib/docGraph";
import {
  detectWidgetMetricAnomalies,
  detectWidgetPayloadError,
  extractDocumentWidgetCodes,
  parseWidgetBlock,
  parseWidgetDirectives,
  summarizeWidgetLines,
  type WidgetMetricData,
  type WidgetRangeInput,
} from "../../src/lib/widgetSpec";
import { getProjectAgentState } from "./controlPlane";
import { sha256Hex } from "./crypto";
import { wakeProjectAgents } from "./orchestrator";
import { getLatestDocVersion } from "./store";

export const METRIC_ANOMALY_PROJECT_COOLDOWN_MS = 12 * 60 * 60_000;
export const METRIC_ANOMALY_WIDGET_COOLDOWN_MS = 72 * 60 * 60_000;

export const isWidgetDefaultRange = (
  code: string,
  range?: WidgetRangeInput | null,
): boolean => {
  if (!range) return true;
  if (range.from || range.to) return false;
  if (!range.preset) return true;
  const directives = parseWidgetDirectives(code.replace(/\r\n/g, "\n").trim());
  const defaultPreset = directives.defaultRange ?? "30d";
  return range.preset === defaultPreset;
};

export const isWidgetOnHomePage = (
  latestDocContent: string | null,
  rawCode: string,
): boolean => {
  if (!latestDocContent) return false;
  const normalized = rawCode.replace(/\r\n/g, "\n").trim();
  if (!normalized) return false;
  const graph = parseDocGraph(latestDocContent);
  const home = graph.homePage;
  if (!home) return false;
  return extractDocumentWidgetCodes(home.rawMarkdown).includes(normalized);
};

export const listCachedProjectWidgetSummaries = async (
  db: D1Database,
  projectId: string,
  latestDocContent: string | null,
): Promise<WidgetMetricSummary[]> => {
  if (!latestDocContent) return [];

  const graph = parseDocGraph(latestDocContent);
  const pageWidgets: Array<{
    pageTitle: string;
    isHome: boolean;
    normalizedCode: string;
  }> = [];

  for (const page of graph.pages) {
    const codes = extractDocumentWidgetCodes(page.rawMarkdown);
    for (const code of codes) {
      const normalized = code.replace(/\r\n/g, "\n").trim();
      if (!normalized) continue;
      pageWidgets.push({
        pageTitle: page.title || "Overview",
        isHome: page.isHome,
        normalizedCode: normalized,
      });
    }
  }
  if (pageWidgets.length === 0) return [];

  const cacheByHash = new Map<
    string,
    { data: WidgetMetricData; fetchedAt: number }
  >();
  try {
    const res = await db
      .prepare(
        "SELECT code_hash, result_json, fetched_at FROM widget_cache WHERE project_id = ?",
      )
      .bind(projectId)
      .all();
    for (const raw of res.results as Array<Record<string, unknown>>) {
      const hash = String(raw.code_hash ?? "");
      const jsonStr = raw.result_json;
      if (!hash || typeof jsonStr !== "string") continue;
      try {
        const parsed = JSON.parse(jsonStr) as WidgetMetricData;
        if (detectWidgetPayloadError(parsed, parsed)) continue;
        cacheByHash.set(hash, {
          data: parsed,
          fetchedAt: Number(raw.fetched_at ?? 0),
        });
      } catch {
        // ignore corrupt cache entry
      }
    }
  } catch {
    // widget_cache lookup is best-effort
  }

  const summaries: WidgetMetricSummary[] = [];
  const seenKey = new Set<string>();

  for (const item of pageWidgets) {
    const parsedBlock = parseWidgetBlock(item.normalizedCode);
    let data: WidgetMetricData | null = null;
    let title: string | null = null;
    let fetchedAt: number | undefined;

    if (parsedBlock.kind === "static") {
      data = parsedBlock.data;
      title = parsedBlock.data.title ?? null;
    } else {
      title = parsedBlock.directives.title;
      const hash = await sha256Hex(item.normalizedCode);
      const cached = cacheByHash.get(hash);
      if (cached) {
        data = cached.data;
        fetchedAt = cached.fetchedAt || undefined;
      }
    }

    if (!data) continue;
    const resolvedTitle = (title || data.title || "Metric").trim();
    const dedupKey = `${item.pageTitle}::${resolvedTitle}`;
    if (seenKey.has(dedupKey)) continue;
    seenKey.add(dedupKey);

    const anomalies = detectWidgetMetricAnomalies(data);
    const lines = summarizeWidgetLines(data);
    const subtitle =
      typeof data.subtitle === "string" && data.subtitle.trim()
        ? data.subtitle.trim().slice(0, 140)
        : undefined;

    summaries.push({
      title: resolvedTitle,
      page: item.pageTitle,
      ...(item.isHome ? { isHome: true } : {}),
      value: data.value,
      ...(data.delta ? { delta: data.delta } : {}),
      ...(subtitle ? { subtitle } : {}),
      ...(lines ? { lines } : {}),
      ...(fetchedAt ? { fetchedAt } : {}),
      ...(anomalies.length > 0 ? { anomalies } : {}),
    });
  }

  return summaries;
};

export const maybeWakeOnMetricAnomaly = async (
  env: Env,
  input: {
    project: Project;
    code: string;
    data: WidgetMetricData;
    range?: WidgetRangeInput | null;
    suppressWake?: boolean;
    latestDocContent?: string | null;
    now?: number;
  },
): Promise<{
  woke: boolean;
  reason: string;
  anomalies: MetricAnomalySignal[];
}> => {
  const anomalies = detectWidgetMetricAnomalies(input.data);
  if (anomalies.length === 0) {
    return { woke: false, reason: "no_anomaly", anomalies };
  }
  if (input.project.status !== "active") {
    return { woke: false, reason: "project_not_active", anomalies };
  }
  if (input.suppressWake) {
    return { woke: false, reason: "agent_caller", anomalies };
  }
  if (input.data.cached) {
    return { woke: false, reason: "cached_result", anomalies };
  }
  if (!isWidgetDefaultRange(input.code, input.range)) {
    return { woke: false, reason: "non_default_range", anomalies };
  }

  const normalizedCode = input.code.replace(/\r\n/g, "\n").trim();
  const latestDocContent =
    input.latestDocContent !== undefined
      ? input.latestDocContent
      : (await getLatestDocVersion(env.DB, input.project.id))?.content ?? null;

  if (!isWidgetOnHomePage(latestDocContent, normalizedCode)) {
    return { woke: false, reason: "not_home_widget", anomalies };
  }

  const now = input.now ?? Date.now();
  const widgetHash = await sha256Hex(normalizedCode);

  // Gate 1: fold into an unacked metric.anomaly wake if Claire has not processed it yet
  const agentState = await getProjectAgentState(env.DB, input.project.id);
  const pendingRow = (await env.DB.prepare(
    `SELECT COUNT(*) AS cnt
     FROM wake_events
     WHERE project_id = ? AND kind = 'metric.anomaly' AND id > ?`,
  )
    .bind(input.project.id, agentState.ackedEventId)
    .first()) as { cnt?: number } | null;

  if (Number(pendingRow?.cnt ?? 0) > 0) {
    return { woke: false, reason: "pending_wake_exists", anomalies };
  }

  // Gate 2: enforce 12h project cooldown and 72h per-widget cooldown
  const since = now - METRIC_ANOMALY_WIDGET_COOLDOWN_MS;
  const recentRes = await env.DB.prepare(
    `SELECT payload_json, created_at
     FROM wake_events
     WHERE project_id = ? AND kind = 'metric.anomaly' AND created_at >= ?
     ORDER BY id DESC
     LIMIT 20`,
  )
    .bind(input.project.id, since)
    .all();

  for (const row of recentRes.results as Array<Record<string, unknown>>) {
    const createdAt = Number(row.created_at ?? 0);
    if (now - createdAt < METRIC_ANOMALY_PROJECT_COOLDOWN_MS) {
      return { woke: false, reason: "project_cooldown", anomalies };
    }
    if (typeof row.payload_json === "string") {
      try {
        const parsed = JSON.parse(row.payload_json) as { widgetHash?: string };
        if (parsed.widgetHash === widgetHash) {
          return { woke: false, reason: "widget_cooldown", anomalies };
        }
      } catch {
        // ignore unparseable payload
      }
    }
  }

  const directives = parseWidgetDirectives(normalizedCode);
  const title = (directives.title || input.data.title || "Home metric").trim();
  const lead = anomalies[0].summary;
  const reason = `Metric anomaly on "${title}": ${lead.slice(0, 140)}`;
  const bulletLines = anomalies.map((a) => `- ${a.summary}`).join("\n");
  const taskDescription = [
    `An unusual metric move was detected on the Home page widget "${title}" (current: ${input.data.value}${input.data.delta ? `, ${input.data.delta}` : ""}):`,
    bulletLines,
    "",
    "Run `dcl state` (inspect `metricAnomalies` and `metrics`) and verify immediately whether this is real user behavior or data pollution (headless bots/crawlers, test traffic, broken attribution, or an outage).",
    "- Never assume a sudden jump is real growth without verifying engagement and traffic source.",
    "- If investigation confirms obvious bot/crawler traffic or tracking/widget bugs, fix the pollution autonomously right away instead of asking a human whether to remove bots.",
    "- Only ask the human if there is a genuine product/definition choice beyond fixing the bug, or open a crisp FYI if it is a real outage or verified milestone.",
  ].join("\n");

  const wakeRes = await wakeProjectAgents(env, input.project, {
    kind: "metric.anomaly",
    reason,
    actorEmail: null,
    eventMetadata: {
      widgetHash,
      title,
      value: input.data.value,
      delta: input.data.delta ?? null,
      anomalies,
    },
    taskDescription,
  });

  return {
    woke: wakeRes.woken,
    reason: wakeRes.woken ? "notified" : "wake_skipped",
    anomalies,
  };
};
