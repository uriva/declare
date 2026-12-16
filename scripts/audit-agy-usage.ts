#!/usr/bin/env bun
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

interface ModelPricing {
  inputPer1M: number;
  cachedPer1M: number;
  outputPer1M: number;
}

const MODEL_PRICING: Array<{ prefix: string; rates: ModelPricing }> = [
  {
    prefix: "gemini-4-neon",
    rates: { inputPer1M: 3.0, cachedPer1M: 0.15, outputPer1M: 15.0 },
  },
  {
    prefix: "gemini-4-hydrogen",
    rates: { inputPer1M: 1.5, cachedPer1M: 0.075, outputPer1M: 7.5 },
  },
  {
    prefix: "gemini-4-carbon",
    rates: { inputPer1M: 3.0, cachedPer1M: 0.15, outputPer1M: 15.0 },
  },
];

const SUBAGENT_CONVERSATION_RE =
  /"conversationId"\s*:\s*"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/gi;

const GIT_PUSH_CMD_RE = /\bgit\b[^\n;&|]*\bpush\b/;

interface TranscriptToolCall {
  name?: unknown;
  args?: Record<string, unknown>;
}

interface TranscriptEntry {
  step_index?: unknown;
  type?: unknown;
  created_at?: unknown;
  content?: unknown;
  model?: unknown;
  input_tokens?: unknown;
  cache_read_tokens?: unknown;
  cached_tokens?: unknown;
  cache_write_tokens?: unknown;
  output_tokens?: unknown;
  tool_calls?: unknown;
}

interface ModelStats {
  steps: number;
  uncachedInputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  estimatedUsd: number | null;
}

interface ThreadAudit {
  rootId: string;
  startAt: string;
  endAt: string;
  localRange: string;
  wakesInThread: number;
  triggerSummary: string;
  isGithubIssueWake: boolean;
  issueNumbers: number[];
  rootSteps: number;
  rootPeakContext: number;
  subagentCount: number;
  maxSubagentContext: number;
  totalSteps: number;
  uncachedInputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  totalUncachedTokens: number;
  cacheHitPct: number;
  missStepsOver50k: number;
  postPushSteps: number;
  postPushSchedules: number;
  estimatedUsd: number;
  unpricedModels: string[];
  byModel: Record<string, ModelStats>;
}

const numOrZero = (raw: unknown): number => {
  const n = Number(raw ?? 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

const getModelPricing = (model: string): ModelPricing | null => {
  const lower = model.trim().toLowerCase();
  for (const entry of MODEL_PRICING) {
    if (lower.startsWith(entry.prefix)) {
      return entry.rates;
    }
  }
  return null;
};

const parseArgs = (
  argv: string[],
): {
  project: string;
  hours: number;
  json: boolean;
  brainDir: string;
} => {
  let project = "prj_188819dd74384d74";
  let hours = 48;
  let json = false;
  let brainDir = join(homedir(), ".gemini", "antigravity-cli", "brain");

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") {
      json = true;
    } else if (arg === "--project" && argv[i + 1]) {
      project = argv[++i];
    } else if (arg.startsWith("--project=")) {
      project = arg.slice("--project=".length);
    } else if (arg === "--hours" && argv[i + 1]) {
      hours = Number(argv[++i]);
    } else if (arg.startsWith("--hours=")) {
      hours = Number(arg.slice("--hours=".length));
    } else if (arg === "--brain-dir" && argv[i + 1]) {
      brainDir = argv[++i];
    } else if (arg.startsWith("--brain-dir=")) {
      brainDir = arg.slice("--brain-dir=".length);
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: bun scripts/audit-agy-usage.ts [--project <slug-or-id>] [--hours <N>] [--json]",
      );
      process.exit(0);
    }
  }

  if (!Number.isFinite(hours) || hours <= 0) {
    throw new Error(`Invalid --hours value: ${hours}`);
  }

  return { project, hours, json, brainDir };
};

const resolveProjectId = async (projectOrSlug: string): Promise<string> => {
  const trimmed = projectOrSlug.trim();
  if (!trimmed || trimmed.startsWith("prj_")) {
    return trimmed;
  }

  const cfgPath = join(homedir(), ".config", "declare", "config.json");
  if (!existsSync(cfgPath)) {
    throw new Error(
      `Cannot resolve project slug "${trimmed}": ${cfgPath} not found (pass a prj_... ID instead).`,
    );
  }
  const cfg = JSON.parse(readFileSync(cfgPath, "utf8")) as {
    url?: string;
    token?: string;
  };
  if (!cfg.url || !cfg.token) {
    throw new Error(`Invalid declare config at ${cfgPath}`);
  }
  const baseUrl = cfg.url.replace(/\/+$/, "");
  const res = await fetch(
    `${baseUrl}/api/projects/${encodeURIComponent(trimmed)}/state`,
    {
      headers: { Authorization: `Bearer ${cfg.token}` },
    },
  );
  if (!res.ok) {
    throw new Error(
      `Failed resolving project "${trimmed}" via ${baseUrl}: HTTP ${res.status}`,
    );
  }
  const data = (await res.json()) as { project?: { id?: string } };
  if (!data.project?.id) {
    throw new Error(`Project "${trimmed}" response did not include project.id`);
  }
  return data.project.id;
};

const readTranscript = (
  brainDir: string,
  convId: string,
): TranscriptEntry[] | null => {
  const logPath = join(
    brainDir,
    convId,
    ".system_generated",
    "logs",
    "transcript.jsonl",
  );
  if (!existsSync(logPath)) return null;
  let raw = "";
  try {
    raw = readFileSync(logPath, "utf8");
  } catch {
    return null;
  }
  const entries: TranscriptEntry[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      entries.push(JSON.parse(trimmed) as TranscriptEntry);
    } catch {
      // ignore malformed line
    }
  }
  return entries;
};

const formatLocalShort = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-GB", {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
};

const formatLocalTime = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
};

const formatCompact = (n: number): string => {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
};

const summarizeTriggers = (
  userInputs: TranscriptEntry[],
): {
  summary: string;
  isGithubIssueWake: boolean;
  issueNumbers: number[];
} => {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const u of userInputs) {
    const text = typeof u.content === "string" ? u.content : "";
    for (const line of text.split(/\r?\n/)) {
      const t = line.trim();
      if (t.startsWith("- [#") && !seen.has(t)) {
        seen.add(t);
        lines.push(t.replace(/^- \[#\d+\s+/, "[").trim());
      }
    }
  }

  const joined = lines.join(" | ");
  const issueMatches = [...joined.matchAll(/GitHub issue #(\d+) opened/gi)].map(
    (m) => Number(m[1]),
  );
  const issueNumbers = [...new Set(issueMatches)];
  const isGithubIssueWake =
    issueNumbers.length > 0 || /\[Failed Search\]/i.test(joined);

  let summary = lines[0] ?? "(no trigger line)";
  if (lines.length > 1) {
    summary = `${summary} (+${lines.length - 1} more)`;
  }
  if (summary.length > 72) {
    summary = `${summary.slice(0, 69)}...`;
  }

  return { summary, isGithubIssueWake, issueNumbers };
};

const auditCoordinatorTree = (
  brainDir: string,
  rootId: string,
  rootEntries: TranscriptEntry[],
  fallbackMtimeIso: string,
): ThreadAudit => {
  const userInputs = rootEntries.filter((e) => e.type === "USER_INPUT");
  const { summary, isGithubIssueWake, issueNumbers } =
    summarizeTriggers(userInputs);

  const visited = new Set<string>();
  const queue: Array<{ id: string; depth: number; entries?: TranscriptEntry[] }> =
    [{ id: rootId, depth: 0, entries: rootEntries }];

  let rootSteps = 0;
  let rootPeakContext = 0;
  let subagentCount = 0;
  let maxSubagentContext = 0;
  let totalSteps = 0;
  let uncachedInputTokens = 0;
  let cachedTokens = 0;
  let outputTokens = 0;
  let missStepsOver50k = 0;
  let postPushSteps = 0;
  let postPushSchedules = 0;
  let estimatedUsd = 0;
  const unpricedSet = new Set<string>();
  const byModel: Record<string, ModelStats> = {};

  let minTs = "";
  let maxTs = "";

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (!current.id || visited.has(current.id)) continue;
    visited.add(current.id);

    const entries = current.entries ?? readTranscript(brainDir, current.id);
    if (!entries) continue;

    let convPeakCtx = 0;
    let convSteps = 0;
    let hasPushed = false;

    for (const entry of entries) {
      if (typeof entry.created_at === "string" && entry.created_at) {
        if (!minTs || entry.created_at < minTs) minTs = entry.created_at;
        if (!maxTs || entry.created_at > maxTs) maxTs = entry.created_at;
      }

      const rawSearch =
        typeof entry.content === "string"
          ? entry.content
          : JSON.stringify(entry);
      if (rawSearch.includes("conversationId")) {
        SUBAGENT_CONVERSATION_RE.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = SUBAGENT_CONVERSATION_RE.exec(rawSearch)) !== null) {
          const childId = m[1];
          if (childId && !visited.has(childId)) {
            const childEntries = readTranscript(brainDir, childId);
            if (childEntries) {
              queue.push({
                id: childId,
                depth: current.depth + 1,
                entries: childEntries,
              });
            }
          }
        }
      }

      if (entry.type !== "PLANNER_RESPONSE") continue;

      const stepIn = numOrZero(entry.input_tokens);
      const stepCacheRead = numOrZero(
        entry.cache_read_tokens ?? entry.cached_tokens,
      );
      const stepCacheWrite = numOrZero(entry.cache_write_tokens);
      const stepOut = numOrZero(entry.output_tokens);
      const stepCached = stepCacheRead + stepCacheWrite;
      const stepCtx = stepIn + stepCacheRead;
      const modelName =
        typeof entry.model === "string" && entry.model.trim()
          ? entry.model.trim()
          : "unknown";

      convSteps += 1;
      totalSteps += 1;
      if (stepCtx > convPeakCtx) convPeakCtx = stepCtx;

      uncachedInputTokens += stepIn;
      cachedTokens += stepCached;
      outputTokens += stepOut;
      if (stepIn > 50_000) missStepsOver50k += 1;

      const toolCalls = Array.isArray(entry.tool_calls)
        ? (entry.tool_calls as TranscriptToolCall[])
        : [];
      if (hasPushed) {
        postPushSteps += 1;
        for (const tc of toolCalls) {
          if (tc.name === "schedule") {
            postPushSchedules += 1;
          }
        }
      }
      for (const tc of toolCalls) {
        if (tc.name === "run_command") {
          const cmd = String(tc.args?.CommandLine ?? "");
          if (GIT_PUSH_CMD_RE.test(cmd)) {
            hasPushed = true;
          }
        }
      }

      const rates = getModelPricing(modelName);
      if (!rates) {
        unpricedSet.add(modelName);
      }
      const stepUsd = rates
        ? ((stepIn + stepCacheWrite) / 1_000_000) * rates.inputPer1M +
          (stepCacheRead / 1_000_000) * rates.cachedPer1M +
          (stepOut / 1_000_000) * rates.outputPer1M
        : null;
      if (stepUsd !== null) estimatedUsd += stepUsd;

      const prevStats = byModel[modelName] ?? {
        steps: 0,
        uncachedInputTokens: 0,
        cachedTokens: 0,
        outputTokens: 0,
        estimatedUsd: rates ? 0 : null,
      };
      prevStats.steps += 1;
      prevStats.uncachedInputTokens += stepIn;
      prevStats.cachedTokens += stepCached;
      prevStats.outputTokens += stepOut;
      if (stepUsd !== null && prevStats.estimatedUsd !== null) {
        prevStats.estimatedUsd += stepUsd;
      }
      byModel[modelName] = prevStats;
    }

    if (current.depth === 0) {
      rootSteps = convSteps;
      rootPeakContext = convPeakCtx;
    } else if (convSteps > 0) {
      subagentCount += 1;
      if (convPeakCtx > maxSubagentContext) maxSubagentContext = convPeakCtx;
    }
  }

  const startAt = minTs || fallbackMtimeIso;
  const endAt = maxTs || fallbackMtimeIso;
  const totalInput = uncachedInputTokens + cachedTokens;
  const cacheHitPct = totalInput > 0 ? (cachedTokens / totalInput) * 100 : 0;

  return {
    rootId,
    startAt,
    endAt,
    localRange: `${formatLocalShort(startAt)}–${formatLocalTime(endAt)}`,
    wakesInThread: userInputs.length,
    triggerSummary: summary,
    isGithubIssueWake,
    issueNumbers,
    rootSteps,
    rootPeakContext,
    subagentCount,
    maxSubagentContext,
    totalSteps,
    uncachedInputTokens,
    cachedTokens,
    outputTokens,
    totalUncachedTokens: uncachedInputTokens + outputTokens,
    cacheHitPct,
    missStepsOver50k,
    postPushSteps,
    postPushSchedules,
    estimatedUsd,
    unpricedModels: [...unpricedSet],
    byModel,
  };
};

interface Rollup {
  threads: number;
  githubIssuesOpened: number;
  steps: number;
  subagents: number;
  uncachedTokens: number;
  cachedTokens: number;
  cacheHitPct: number;
  missStepsOver50k: number;
  postPushSteps: number;
  postPushSchedules: number;
  estimatedUsd: number;
  avgUsdPerThread: number;
  avgUsdPerIssue: number | null;
}

const buildRollup = (rows: ThreadAudit[]): Rollup => {
  const uniqueIssues = new Set<number>();
  let steps = 0;
  let subagents = 0;
  let uncachedInput = 0;
  let cachedTokens = 0;
  let outputTokens = 0;
  let missStepsOver50k = 0;
  let postPushSteps = 0;
  let postPushSchedules = 0;
  let estimatedUsd = 0;

  for (const r of rows) {
    for (const n of r.issueNumbers) uniqueIssues.add(n);
    steps += r.totalSteps;
    subagents += r.subagentCount;
    uncachedInput += r.uncachedInputTokens;
    cachedTokens += r.cachedTokens;
    outputTokens += r.outputTokens;
    missStepsOver50k += r.missStepsOver50k;
    postPushSteps += r.postPushSteps;
    postPushSchedules += r.postPushSchedules;
    estimatedUsd += r.estimatedUsd;
  }

  const totalInput = uncachedInput + cachedTokens;
  const issueCount = uniqueIssues.size;
  return {
    threads: rows.length,
    githubIssuesOpened: issueCount,
    steps,
    subagents,
    uncachedTokens: uncachedInput + outputTokens,
    cachedTokens,
    cacheHitPct: totalInput > 0 ? (cachedTokens / totalInput) * 100 : 0,
    missStepsOver50k,
    postPushSteps,
    postPushSchedules,
    estimatedUsd,
    avgUsdPerThread: rows.length > 0 ? estimatedUsd / rows.length : 0,
    avgUsdPerIssue: issueCount > 0 ? estimatedUsd / issueCount : null,
  };
};

const pad = (s: string, w: number, right = false): string =>
  right ? s.padStart(w, " ") : s.padEnd(w, " ");

const printReport = (
  projectId: string,
  hours: number,
  rows: ThreadAudit[],
): void => {
  if (rows.length === 0) {
    console.log(
      `No coordinator transcripts found for ${projectId} in the last ${hours}h.`,
    );
    return;
  }

  console.log(
    `\nAntigravity full-tree audit for ${projectId} (last ${hours}h, ${rows.length} coordinator threads)\n`,
  );

  const header = [
    pad("Thread", 8),
    pad("Local Time", 18),
    pad("GH", 2),
    pad("Steps", 5, true),
    pad("Subs", 4, true),
    pad("RootCtx", 7, true),
    pad("SubCtx", 7, true),
    pad("Uncached", 8, true),
    pad("Cached", 8, true),
    pad("Hit%", 5, true),
    pad(">50K", 4, true),
    pad("PostPush", 8, true),
    pad("EstUSD", 7, true),
    "Trigger",
  ].join("  ");
  console.log(header);
  console.log("-".repeat(header.length + 24));

  for (const r of rows) {
    const line = [
      pad(r.rootId.slice(0, 8), 8),
      pad(r.localRange, 18),
      pad(r.isGithubIssueWake ? "Y" : "-", 2),
      pad(String(r.totalSteps), 5, true),
      pad(String(r.subagentCount), 4, true),
      pad(formatCompact(r.rootPeakContext), 7, true),
      pad(r.maxSubagentContext > 0 ? formatCompact(r.maxSubagentContext) : "-", 7, true),
      pad(formatCompact(r.totalUncachedTokens), 8, true),
      pad(formatCompact(r.cachedTokens), 8, true),
      pad(`${r.cacheHitPct.toFixed(0)}%`, 5, true),
      pad(String(r.missStepsOver50k), 4, true),
      pad(
        r.postPushSteps > 0
          ? `${r.postPushSteps}(${r.postPushSchedules}s)`
          : "0",
        8,
        true,
      ),
      pad(`$${r.estimatedUsd.toFixed(2)}`, 7, true),
      r.triggerSummary,
    ].join("  ");
    console.log(line);
  }

  const allRollup = buildRollup(rows);
  const ghRows = rows.filter((r) => r.isGithubIssueWake);
  const ghRollup = buildRollup(ghRows);

  console.log("\nSummary Rollups:");
  const fmtRollup = (label: string, ru: Rollup) => {
    const perIssue =
      ru.avgUsdPerIssue !== null ? ` · $${ru.avgUsdPerIssue.toFixed(2)}/issue (${ru.githubIssuesOpened} issues)` : "";
    console.log(
      `  ${pad(label, 18)} threads=${ru.threads} · steps=${ru.steps} · subs=${ru.subagents} · uncached=${formatCompact(ru.uncachedTokens)} · cached=${formatCompact(ru.cachedTokens)} (${ru.cacheHitPct.toFixed(1)}% hit) · >50K=${ru.missStepsOver50k} · postPush=${ru.postPushSteps} (${ru.postPushSchedules} sched) · est=$${ru.estimatedUsd.toFixed(2)} ($${ru.avgUsdPerThread.toFixed(2)}/thread${perIssue})`,
    );
  };
  fmtRollup("All threads:", allRollup);
  fmtRollup("GitHub-issue:", ghRollup);

  const unpriced = new Set(rows.flatMap((r) => r.unpricedModels));
  if (unpriced.size > 0) {
    console.log(
      `\nWARNING: Unpriced model(s) encountered (excluded from EstUSD): ${[...unpriced].join(", ")}`,
    );
  }
  console.log("");
};

const main = async (): Promise<void> => {
  const opts = parseArgs(process.argv.slice(2));
  const projectId = await resolveProjectId(opts.project);
  const cutoffMs = Date.now() - opts.hours * 60 * 60 * 1000;

  if (!existsSync(opts.brainDir)) {
    throw new Error(`Brain directory not found: ${opts.brainDir}`);
  }

  const audits: ThreadAudit[] = [];
  for (const id of readdirSync(opts.brainDir)) {
    const logPath = join(
      opts.brainDir,
      id,
      ".system_generated",
      "logs",
      "transcript.jsonl",
    );
    if (!existsSync(logPath)) continue;
    const st = statSync(logPath);
    if (st.mtimeMs < cutoffMs) continue;

    const entries = readTranscript(opts.brainDir, id);
    if (!entries) continue;

    const isCoordinator = entries.some(
      (e) =>
        e.type === "USER_INPUT" &&
        typeof e.content === "string" &&
        e.content.includes("You are the coordinator agent") &&
        e.content.includes(projectId),
    );
    if (!isCoordinator) continue;

    audits.push(
      auditCoordinatorTree(opts.brainDir, id, entries, st.mtime.toISOString()),
    );
  }

  audits.sort((a, b) => a.startAt.localeCompare(b.startAt));

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          projectId,
          hours: opts.hours,
          threads: audits,
          rollups: {
            all: buildRollup(audits),
            githubIssue: buildRollup(audits.filter((r) => r.isGithubIssueWake)),
          },
        },
        null,
        2,
      ),
    );
    return;
  }

  printReport(projectId, opts.hours, audits);
};

await main();
