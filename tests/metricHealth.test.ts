import { describe, expect, it } from "vitest";
import { buildWakePrompt, isInterruptingWake } from "../cli/declare";
import type { Project, WidgetMetricSummary } from "../src/types";
import type { Env } from "../worker/types";
import {
  detectWidgetMetricAnomalies,
  summarizeWidgetLines,
  type WidgetMetricData,
} from "../src/lib/widgetSpec";
import { sha256Hex } from "../worker/lib/crypto";
import {
  listCachedProjectWidgetSummaries,
  maybeWakeOnMetricAnomaly,
  METRIC_ANOMALY_PROJECT_COOLDOWN_MS,
  METRIC_ANOMALY_WIDGET_COOLDOWN_MS,
} from "../worker/lib/metricHealth";
import {
  buildCompactProjectState,
  DEFAULT_STATE_MAX_PRETTY_CHARS,
} from "../worker/lib/projectState";

const makeProject = (status: Project["status"] = "active"): Project => ({
  id: "prj_metric_test",
  slug: "metric-test",
  name: "Metric Test",
  ownerEmail: "owner@example.test",
  status,
  repoSlug: null,
  githubWebhookSecret: "secret",
  claireBotId: null,
  claireChatLink: null,
  claireConversationsLink: null,
  claireViewChatGroupId: null,
  maxOpenIssues: 30,
  maxHumanIssues: 3,
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
});

const makeIsoDays = (count: number, startDay = 1): string[] =>
  Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(2026, 11, startDay + i));
    return d.toISOString().slice(0, 10);
  });

const makeBotSpikeWidget = (): WidgetMetricData => {
  const days = makeIsoDays(20, 8); // Dec 8 .. Dec 27 (Dec 27 is partial)
  const makeSeries = (vals: number[]) =>
    days.map((date, idx) => ({
      date,
      label: date,
      value: vals[idx],
      ...(idx === days.length - 1 ? { partial: true } : {}),
    }));

  // Stable baseline ~840 total, ~35 Other, then Dec 25-26 bot spike to 1220 total / 336 Other
  const totalVals = [
    820, 830, 845, 860, 840, 835, 850, 865, 830, 842, 855, 848, 838, 843,
    850, 845, 920, 1060, 1220, 700,
  ];
  const ilVals = [
    550, 555, 560, 570, 562, 558, 565, 572, 556, 560, 568, 564, 560, 562,
    565, 563, 568, 570, 574, 310,
  ];
  const deVals = [
    48, 50, 51, 53, 52, 49, 51, 54, 50, 52, 53, 52, 51, 52, 53, 54, 55, 55,
    56, 30,
  ];
  const otherVals = [
    30, 32, 35, 38, 34, 33, 36, 40, 35, 34, 37, 36, 35, 35, 36, 38, 95, 210,
    336, 180,
  ];

  return {
    title: "Web Active Users (7d rolling)",
    value: "1220",
    previousValue: 843,
    delta: "+45%",
    goodDirection: "up",
    chart: "line",
    lines: [
      { label: "Total", dashed: true, series: makeSeries(totalVals) },
      { label: "Israel", series: makeSeries(ilVals) },
      { label: "Germany", series: makeSeries(deVals) },
      { label: "Other", series: makeSeries(otherVals) },
    ],
  };
};

interface WakeRow {
  id: number;
  project_id: string;
  kind: string;
  actor: string;
  summary: string;
  payload_json: string | null;
  cause_event_id: string | null;
  created_at: number;
}

const createMetricTestEnv = (opts?: {
  latestDocContent?: string;
  cachedWidgets?: Array<{ codeHash: string; data: WidgetMetricData; fetchedAt: number }>;
}) => {
  const wakes: WakeRow[] = [];
  const cacheRows = opts?.cachedWidgets ?? [];
  let ackedEventId = 0;
  let nextWakeId = 1;
  let nowOverride: number | null = null;

  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            async first() {
              if (sql.includes("FROM doc_versions")) {
                if (!opts?.latestDocContent) return null;
                return {
                  id: "doc_v1",
                  project_id: String(args[0]),
                  version: 1,
                  content: opts.latestDocContent,
                  commit_message: "v1",
                  author: "claire",
                  reason: null,
                  issue_number: null,
                  created_at: 1000,
                };
              }
              if (sql.includes("FROM project_agent_state")) {
                return {
                  project_id: String(args[0]),
                  active_watcher_id: null,
                  active_watcher_label: null,
                  connected_at: null,
                  last_seen_at: null,
                  acked_event_id: ackedEventId,
                };
              }
              if (
                sql.includes("FROM wake_events") &&
                sql.includes("COUNT(*)") &&
                sql.includes("metric.anomaly")
              ) {
                const projectId = String(args[0]);
                const afterId = Number(args[1]);
                const cnt = wakes.filter(
                  (w) =>
                    w.project_id === projectId &&
                    w.kind === "metric.anomaly" &&
                    w.id > afterId,
                ).length;
                return { cnt };
              }
              if (sql.includes("INSERT INTO wake_events")) {
                const row: WakeRow = {
                  id: nextWakeId++,
                  project_id: String(args[0]),
                  kind: String(args[1]),
                  actor: String(args[2]),
                  summary: String(args[3]),
                  payload_json: args[4] != null ? String(args[4]) : null,
                  cause_event_id: args[5] != null ? String(args[5]) : null,
                  created_at: nowOverride ?? Number(args[6]),
                };
                wakes.push(row);
                return row;
              }
              return null;
            },
            async all() {
              if (sql.includes("FROM widget_cache")) {
                return {
                  results: cacheRows.map((c) => ({
                    code_hash: c.codeHash,
                    result_json: JSON.stringify(c.data),
                    fetched_at: c.fetchedAt,
                  })),
                };
              }
              if (
                sql.includes("FROM wake_events") &&
                sql.includes("metric.anomaly")
              ) {
                const projectId = String(args[0]);
                const since = Number(args[1]);
                return {
                  results: wakes
                    .filter(
                      (w) =>
                        w.project_id === projectId &&
                        w.kind === "metric.anomaly" &&
                        w.created_at >= since,
                    )
                    .sort((a, b) => b.id - a.id),
                };
              }
              if (sql.includes("FROM agent_watchers")) {
                return { results: [] };
              }
              return { results: [] };
            },
            async run() {
              return { success: true };
            },
          };
        },
      };
    },
  };

  return {
    env: { DB: db } as unknown as Env,
    wakes,
    setAckedEventId: (id: number) => {
      ackedEventId = id;
    },
    setNowForWakeInsert: (ts: number | null) => {
      nowOverride = ts;
    },
  };
};

describe("detectWidgetMetricAnomalies & summarizeWidgetLines", () => {
  it("flags multi-line bot spike on both Total and Other while ignoring stable lines and partial today", () => {
    const widget = makeBotSpikeWidget();
    const anomalies = detectWidgetMetricAnomalies(widget);
    expect(anomalies.length).toBe(2);
    expect(anomalies.map((a) => a.series).sort()).toEqual(["Other", "Total"]);
    const other = anomalies.find((a) => a.series === "Other")!;
    expect(other.direction).toBe("spike");
    expect(other.latest).toBe(336);
    expect(other.pctChange).toBeGreaterThan(700);

    const lines = summarizeWidgetLines(widget);
    expect(lines?.find((l) => l.label === "Other")).toEqual({
      label: "Other",
      value: 336,
      prev: 36,
      delta: "+833%",
    });
    expect(lines?.find((l) => l.label === "Total")?.value).toBe(1220);
  });

  it("does not false-alarm on normal weekly nightlife seasonality or small-N fluctuations", () => {
    const days = makeIsoDays(21, 1);
    // Repeating weekly cycle: Mon..Sun = 40, 45, 55, 110, 130, 120, 50
    const cycle = [40, 45, 55, 110, 130, 120, 50];
    const seasonalVals = days.map((_, i) => cycle[i % 7]);
    const smallNVals = days.map((_, i) => (i === days.length - 1 ? 6 : 2));

    const widget: WidgetMetricData = {
      title: "Daily Active Users",
      value: "130",
      chart: "line",
      lines: [
        {
          label: "Total",
          series: days.map((date, i) => ({
            date,
            label: date,
            value: seasonalVals[i],
          })),
        },
        {
          label: "Germany",
          series: days.map((date, i) => ({
            date,
            label: date,
            value: smallNVals[i],
          })),
        },
      ],
    };

    expect(detectWidgetMetricAnomalies(widget)).toEqual([]);
  });

  it("flags severe tracking drop / outage on single-series daily chart", () => {
    const days = makeIsoDays(16, 1);
    const vals = [
      240, 250, 230, 260, 245, 255, 235, 240, 250, 245, 260, 230, 245, 240,
      190, 20,
    ];
    const widget: WidgetMetricData = {
      title: "Daily Signups",
      value: "20",
      chart: "line",
      series: days.map((date, i) => ({ date, label: date, value: vals[i] })),
    };

    const anomalies = detectWidgetMetricAnomalies(widget);
    expect(anomalies.length).toBe(1);
    expect(anomalies[0].direction).toBe("drop");
    expect(anomalies[0].latest).toBe(20);
  });

  it("does not mistake categorical bar charts for time series", () => {
    const widget: WidgetMetricData = {
      title: "Users by Country",
      value: "574",
      chart: "bar",
      series: [
        { label: "Israel", value: 574 },
        { label: "US", value: 257 },
        { label: "Germany", value: 56 },
        { label: "UK", value: 12 },
        { label: "France", value: 8 },
        { label: "Other", value: 336 },
      ],
    };
    expect(detectWidgetMetricAnomalies(widget)).toEqual([]);
  });
});

describe("metricHealth cache listing & cooldown-gated metric.anomaly wakes", () => {
  const widgetCode = `// title: Web Active Users (7d rolling)
// defaultRange: 30d
main = (range: any) => ({ value: "1220" })`;

  const subPageWidgetCode = `// title: Funnel Breakdown
main = () => ({ value: "500" })`;

  const docContent = `# Demo App

Overview.

## Key Metrics

\`\`\`widget
${widgetCode}
\`\`\`

---

# Strategy

\`\`\`widget
${subPageWidgetCode}
\`\`\``;

  it("lists cached widget summaries and flags anomalies across pages", async () => {
    const homeHash = await sha256Hex(widgetCode.trim());
    const { env } = createMetricTestEnv({
      latestDocContent: docContent,
      cachedWidgets: [
        { codeHash: homeHash, data: makeBotSpikeWidget(), fetchedAt: 1_798_000_000_000 },
      ],
    });

    const summaries = await listCachedProjectWidgetSummaries(
      env.DB,
      "prj_metric_test",
      docContent,
    );
    expect(summaries).toHaveLength(1);
    expect(summaries[0].isHome).toBe(true);
    expect(summaries[0].title).toBe("Web Active Users (7d rolling)");
    expect(summaries[0].anomalies?.length).toBe(2);
    expect(summaries[0].lines?.find((l) => l.label === "Other")?.value).toBe(336);
  });

  it("wakes once on fresh default-range Home widget anomaly, then enforces pending/project/widget cooldowns", async () => {
    const { env, wakes, setAckedEventId, setNowForWakeInsert } =
      createMetricTestEnv({ latestDocContent: docContent });
    const project = makeProject();
    const t0 = 1_800_000_000_000;
    setNowForWakeInsert(t0);

    // Agent caller gets anomalies inline without self-waking
    const agentRes = await maybeWakeOnMetricAnomaly(env, {
      project,
      code: widgetCode,
      data: { ...makeBotSpikeWidget(), cached: false },
      suppressWake: true,
      now: t0,
    });
    expect(agentRes.woke).toBe(false);
    expect(agentRes.reason).toBe("agent_caller");
    expect(agentRes.anomalies.length).toBe(2);

    // Cached hit never wakes
    const cachedRes = await maybeWakeOnMetricAnomaly(env, {
      project,
      code: widgetCode,
      data: { ...makeBotSpikeWidget(), cached: true },
      now: t0,
    });
    expect(cachedRes.woke).toBe(false);
    expect(cachedRes.reason).toBe("cached_result");

    // Non-default range never wakes
    const rangeRes = await maybeWakeOnMetricAnomaly(env, {
      project,
      code: widgetCode,
      data: { ...makeBotSpikeWidget(), cached: false },
      range: { preset: "90d" },
      now: t0,
    });
    expect(rangeRes.woke).toBe(false);
    expect(rangeRes.reason).toBe("non_default_range");

    // Sub-page widget does not wake proactively
    const subRes = await maybeWakeOnMetricAnomaly(env, {
      project,
      code: subPageWidgetCode,
      data: { ...makeBotSpikeWidget(), cached: false },
      now: t0,
    });
    expect(subRes.woke).toBe(false);
    expect(subRes.reason).toBe("not_home_widget");

    // Fresh default-range Home widget anomaly wakes once
    const first = await maybeWakeOnMetricAnomaly(env, {
      project,
      code: widgetCode,
      data: { ...makeBotSpikeWidget(), cached: false },
      now: t0,
    });
    expect(first.woke).toBe(true);
    expect(first.reason).toBe("notified");
    expect(wakes).toHaveLength(1);
    expect(wakes[0].kind).toBe("metric.anomaly");

    // Second hit before ack folds into pending wake
    const pending = await maybeWakeOnMetricAnomaly(env, {
      project,
      code: widgetCode,
      data: { ...makeBotSpikeWidget(), cached: false },
      now: t0 + 60_000,
    });
    expect(pending.woke).toBe(false);
    expect(pending.reason).toBe("pending_wake_exists");

    // After ack, still gated by project cooldown (12h) and then widget cooldown (72h)
    setAckedEventId(wakes[0].id);
    const projCd = await maybeWakeOnMetricAnomaly(env, {
      project,
      code: widgetCode,
      data: { ...makeBotSpikeWidget(), cached: false },
      now: t0 + METRIC_ANOMALY_PROJECT_COOLDOWN_MS - 60_000,
    });
    expect(projCd.woke).toBe(false);
    expect(projCd.reason).toBe("project_cooldown");

    const widgetCd = await maybeWakeOnMetricAnomaly(env, {
      project,
      code: widgetCode,
      data: { ...makeBotSpikeWidget(), cached: false },
      now: t0 + METRIC_ANOMALY_PROJECT_COOLDOWN_MS + 60_000,
    });
    expect(widgetCd.woke).toBe(false);
    expect(widgetCd.reason).toBe("widget_cooldown");

    // After 72h, can wake again if anomaly still persists
    const tAfter = t0 + METRIC_ANOMALY_WIDGET_COOLDOWN_MS + 60_000;
    setNowForWakeInsert(tAfter);
    const second = await maybeWakeOnMetricAnomaly(env, {
      project,
      code: widgetCode,
      data: { ...makeBotSpikeWidget(), cached: false },
      now: tAfter,
    });
    expect(second.woke).toBe(true);
    expect(wakes).toHaveLength(2);
  });
});

describe("dcl state metrics & CLI wake prompt integration", () => {
  it("surfaces metrics and metricAnomalies in compact project state under 18KB budget", () => {
    const widgetMetrics: WidgetMetricSummary[] = [
      {
        title: "Web Active Users (7d rolling)",
        page: "Demo App",
        isHome: true,
        value: "1220",
        delta: "+45%",
        lines: [
          { label: "Total", value: 1220, prev: 843, delta: "+45%" },
          { label: "Other", value: 336, prev: 35, delta: "+860%" },
        ],
        anomalies: detectWidgetMetricAnomalies(makeBotSpikeWidget()),
      },
    ];

    const state = buildCompactProjectState({
      project: makeProject(),
      members: [],
      vaultSecrets: [],
      latest: {
        id: "doc_1",
        projectId: "prj_metric_test",
        version: 1,
        content: "# Demo App\n\nOverview.",
        commitMessage: "init",
        author: "claire",
        reason: null,
        issueNumber: null,
        createdAt: 1000,
      },
      previous: null,
      issues: [],
      events: [],
      widgetMetrics,
    });

    expect(JSON.stringify(state, null, 2).length).toBeLessThanOrEqual(
      DEFAULT_STATE_MAX_PRETTY_CHARS,
    );
    expect(Array.isArray(state.metrics)).toBe(true);
    expect(Array.isArray(state.metricAnomalies)).toBe(true);
    const anomalies = state.metricAnomalies as Array<Record<string, unknown>>;
    expect(anomalies[0].title).toBe("Web Active Users (7d rolling)");
    expect(String((anomalies[0].anomalies as string[]).join(" "))).toContain("Other jumped");
  });

  it("treats metric.anomaly as non-interrupting and adds METRIC ANOMALY guidance to wake prompt", () => {
    expect(isInterruptingWake({ kind: "metric.anomaly" })).toBe(false);
    const prompt = buildWakePrompt(
      "prj_metric_test",
      [
        {
          id: 99,
          projectId: "prj_metric_test",
          kind: "metric.anomaly",
          actor: "system",
          summary: 'Metric anomaly on "Web Active Users (7d rolling)": Other jumped 35 -> 336 (+860%)',
          payload: null,
          createdAt: Date.now(),
        },
      ],
      { isNewThread: false },
    );
    expect(prompt).toContain("METRIC ANOMALY:");
    expect(prompt).toContain("metricAnomalies");
    expect(prompt).toContain("bot/crawler");
  });
});
