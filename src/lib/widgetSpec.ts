// Shared parser and result schema for Markdown-embedded metric widgets (```widget).
// Supports both static declarative JSON metric blocks and live Safescript widgets
// that run on the server with project-isolated Vault secrets.

export type WidgetChartType = "line" | "bar" | "funnel" | "progress" | "none";
export type WidgetGoodDirection = "up" | "down";

export interface WidgetSeriesPoint {
  label: string;
  value: number;
  previousValue?: number | null;
  delta?: string | null;
}

export interface WidgetMetricData {
  title?: string;
  value: string;
  delta?: string | null;
  previousValue?: number | null;
  goodDirection?: WidgetGoodDirection;
  subtitle?: string | null;
  link?: string | null;
  linkLabel?: string | null;
  chart?: WidgetChartType;
  series?: WidgetSeriesPoint[];
  current?: number | null;
  target?: number | null;
  targetLabel?: string | null;
  unit?: string | null;
  fetchedAt?: number;
  cached?: boolean;
}

export interface ParsedWidgetDirectives {
  title: string | null;
  link: string | null;
  linkLabel: string | null;
  secrets: Record<string, string>; // paramName -> vaultSecretName
  refreshMinutes: number;
}

export type ParsedWidgetBlock =
  | { kind: "static"; data: WidgetMetricData }
  | { kind: "safescript"; directives: ParsedWidgetDirectives; code: string };

const SAFE_LINK_RE = /^https?:\/\//i;

export const sanitizeExternalLink = (raw: unknown): string | null => {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!SAFE_LINK_RE.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
};

export const inferLinkLabel = (url: string): string => {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "").toLowerCase();
    if (host.includes("posthog")) return "PostHog";
    if (host.includes("stripe")) return "Stripe";
    if (host.includes("github")) return "GitHub";
    if (host.includes("google") && host.includes("ads")) return "Google Ads";
    if (host.includes("analytics.google")) return "GA4";
    if (host.includes("sentry")) return "Sentry";
    if (host.includes("x.com") || host.includes("twitter")) return "X";
    return host.split(".")[0] || "Source";
  } catch {
    return "Source";
  }
};

const CURRENT_LABEL_RE = /^(current|now|actual|today|active|achieved|so far)\b/i;
const TARGET_LABEL_RE = /^(target|goal|milestone|quota)\b/i;
const FUNNEL_HINT_RE =
  /\b(funnel|conversion|paywall\s+to|signup\s+to|visit\s+to|drop[- ]?off|checkout|quota\s+hit|activated|trial\s+to|free\s+to)\b/i;
const LOWER_IS_BETTER_RE =
  /\b(bad|error|errors|fail|failed|failure|failures|bounce|bounces|churn|drop[- ]?off|missing|latency|reply\s+time|response\s+time|load\s+time|wait\s+time|delay|cost|costs|spend|cac|cpa|cpc|bug|bugs|crash|crashes|complaint|complaints|refund|refunds|unsub|unsubscribe)\b/i;
const TIME_LABEL_RE =
  /^(?:\d{4}[-/]\d{1,2}(?:[-/]\d{1,2})?|\d{1,2}[-/]\d{1,2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)\b|(?:mon|tue|wed|thu|fri|sat|sun)\b|w(?:k|eek)?\s*\d+|q[1-4]\b|day\s*\d+)/i;

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

const ISO_FULL_DATE_RE =
  /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?:[T\s].*)?$/;
const ISO_YEAR_MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const ISO_MONTH_DAY_RE = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

const isValidMonthDay = (month: number, day: number): boolean =>
  month >= 1 && month <= 12 && day >= 1 && day <= DAYS_IN_MONTH[month - 1];

export const formatUnambiguousDateLabel = (
  label: string,
  options?: { includeYear?: boolean; allowMonthDay?: boolean },
): string => {
  const trimmed = label.trim();

  const fullMatch = trimmed.match(ISO_FULL_DATE_RE);
  if (fullMatch) {
    const year = Number(fullMatch[1]);
    const month = Number(fullMatch[2]);
    const day = Number(fullMatch[3]);
    if (isValidMonthDay(month, day)) {
      const base = `${SHORT_MONTHS[month - 1]} ${day}`;
      return options?.includeYear ? `${base}, ${year}` : base;
    }
  }

  const ymMatch = trimmed.match(ISO_YEAR_MONTH_RE);
  if (ymMatch) {
    const year = Number(ymMatch[1]);
    const month = Number(ymMatch[2]);
    return `${SHORT_MONTHS[month - 1]} ${year}`;
  }

  if (options?.allowMonthDay !== false) {
    const mdMatch = trimmed.match(ISO_MONTH_DAY_RE);
    if (mdMatch) {
      const month = Number(mdMatch[1]);
      const day = Number(mdMatch[2]);
      if (isValidMonthDay(month, day)) {
        return `${SHORT_MONTHS[month - 1]} ${day}`;
      }
    }
  }

  return trimmed;
};

const normalizeSeriesDateLabels = (
  series: WidgetSeriesPoint[],
): WidgetSeriesPoint[] => {
  const years = new Set<string>();
  let dateLikeCount = 0;

  for (const pt of series) {
    const trimmed = pt.label.trim();
    const full = trimmed.match(ISO_FULL_DATE_RE);
    if (full) {
      years.add(full[1]);
      dateLikeCount += 1;
      continue;
    }
    if (ISO_YEAR_MONTH_RE.test(trimmed)) {
      dateLikeCount += 1;
      continue;
    }
    const md = trimmed.match(ISO_MONTH_DAY_RE);
    if (md && isValidMonthDay(Number(md[1]), Number(md[2]))) {
      dateLikeCount += 1;
    }
  }

  const includeYear = years.size > 1;
  const allowMonthDay =
    series.length >= 2 && dateLikeCount >= Math.ceil(series.length / 2);

  return series.map((pt) => {
    const formatted = formatUnambiguousDateLabel(pt.label, {
      includeYear,
      allowMonthDay,
    });
    return formatted === pt.label ? pt : { ...pt, label: formatted };
  });
};

export const inferGoodDirection = (
  title?: string,
  subtitle?: string | null,
): WidgetGoodDirection => {
  const combined = `${title ?? ""} ${subtitle ?? ""}`;
  return LOWER_IS_BETTER_RE.test(combined) ? "down" : "up";
};

export const looksLikeTimeSeries = (
  chart: WidgetChartType,
  series?: WidgetSeriesPoint[],
): boolean => {
  if (!series || series.length < 2) return false;
  if (chart === "line") return true;
  if (chart !== "bar") return false;
  const timeMatches = series.filter((pt) => TIME_LABEL_RE.test(pt.label.trim())).length;
  return timeMatches >= Math.ceil(series.length / 2);
};

export const parseNumericFromMetricText = (text: string): number | null => {
  const trimmed = text.trim();
  // Avoid matching ratios like "0 / 10" or "5 of 18"
  if (/\d\s*\/\s*\d/.test(trimmed)) return null;
  const match = trimmed.match(/[-−]?\d[\d,]*(?:\.\d+)?/);
  if (!match) return null;
  const cleaned = match[0].replace(/,/g, "").replace("−", "-");
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
};

export const findHeadlineSeriesIndex = (
  value: string,
  series: WidgetSeriesPoint[],
): number => {
  if (series.length === 0) return -1;
  const lastIdx = series.length - 1;
  const parsed = parseNumericFromMetricText(value);
  if (parsed == null) return lastIdx;
  if (Math.abs(series[lastIdx].value - parsed) < 1e-6) return lastIdx;
  if (series.length >= 3 && Math.abs(series[lastIdx - 1].value - parsed) < 1e-6) {
    return lastIdx - 1;
  }
  return lastIdx;
};

export const computePercentDelta = (
  current: number,
  previous: number,
): string | null => {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous === 0) {
    return null;
  }
  const pct = ((current - previous) / Math.abs(previous)) * 100;
  if (!Number.isFinite(pct)) return null;
  if (Math.abs(pct) < 0.05) return "0%";
  const sign = pct > 0 ? "+" : "-";
  const abs = Math.abs(pct);
  const formatted =
    abs < 10 ? abs.toFixed(1).replace(/\.0$/, "") : String(Math.round(abs));
  return `${sign}${formatted}%`;
};

const cleanFloat = (n: number): number =>
  Math.abs(n) < 1e-12 ? 0 : Number(n.toPrecision(10));

const niceCeil = (value: number): number => {
  if (!Number.isFinite(value) || value <= 0) return 1;
  const exp = Math.floor(Math.log10(value));
  const mag = 10 ** exp;
  const norm = value / mag;
  // Prefer even-halvable steps on small integer scales so midpoint ticks stay clean
  const steps = mag === 1 ? [1, 2, 4, 6, 8, 10] : [1, 2, 3, 4, 5, 6, 8, 10];
  for (const s of steps) {
    if (norm <= s + 1e-9) {
      return cleanFloat(s * mag);
    }
  }
  return cleanFloat(10 * mag);
};

export interface YAxisScale {
  min: number;
  max: number;
  ticks: number[];
}

export const computeYAxisScale = (values: number[]): YAxisScale => {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) {
    return { min: 0, max: 1, ticks: [0, 1] };
  }
  const rawMin = Math.min(...finite);
  const rawMax = Math.max(...finite);

  if (rawMin < 0) {
    const min = -niceCeil(Math.abs(rawMin));
    const max = rawMax > 0 ? niceCeil(rawMax) : 0;
    const ticks =
      max > 0 ? [min, 0, max] : [min, cleanFloat(min / 2), 0];
    return { min, max, ticks };
  }

  const max = rawMax > 0 ? niceCeil(rawMax) : 1;
  const mid = cleanFloat(max / 2);
  const allIntegers = finite.every((v) => Number.isInteger(v));
  const includeMid = max > 1 && (!allIntegers || Number.isInteger(mid));
  return {
    min: 0,
    max,
    ticks: includeMid ? [0, mid, max] : [0, max],
  };
};

export const formatCompactNumber = (n: number): string => {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (abs >= 10_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
  if (Number.isInteger(n)) return n.toLocaleString("en-US");
  return n.toFixed(2).replace(/\.?0+$/, "");
};

const TIGHT_SUFFIX_UNITS = new Set(["%", "s", "ms", "m", "h", "d", "x"]);

export const formatMetricValue = (n: number, unit?: string | null): string => {
  const formatted = formatCompactNumber(n);
  if (!unit) return formatted;
  if (unit === "$" || unit === "€" || unit === "£") return `${unit}${formatted}`;
  if (TIGHT_SUFFIX_UNITS.has(unit)) return `${formatted}${unit}`;
  return `${formatted} ${unit}`;
};

export const wrapChartLabel = (
  label: string,
  maxCharsPerLine: number,
): string[] => {
  const clean = label.trim();
  const limit = Math.max(4, Math.floor(maxCharsPerLine));
  if (clean.length <= limit) return [clean];

  const truncate = (s: string) =>
    s.length <= limit ? s : `${s.slice(0, Math.max(1, limit - 1)).trimEnd()}…`;

  const words = clean.split(/\s+/);
  if (words.length === 1) return [truncate(clean)];

  let line1 = "";
  let idx = 0;
  while (idx < words.length) {
    const candidate = line1 ? `${line1} ${words[idx]}` : words[idx];
    if (candidate.length <= limit) {
      line1 = candidate;
      idx += 1;
    } else {
      break;
    }
  }

  if (!line1) {
    return [truncate(words[0]), truncate(words.slice(1).join(" "))];
  }
  const rest = words.slice(idx).join(" ");
  if (!rest) return [line1];
  return [line1, truncate(rest)];
};

const isCurrentTargetPair = (series?: WidgetSeriesPoint[]): boolean => {
  if (!series || series.length !== 2) return false;
  return (
    CURRENT_LABEL_RE.test(series[0].label) &&
    TARGET_LABEL_RE.test(series[1].label) &&
    series[1].value > 0
  );
};

const looksLikeFunnel = (
  series: WidgetSeriesPoint[] | undefined,
  title?: string,
  subtitle?: string | null,
): boolean => {
  if (!series || series.length < 2 || series.length > 6) return false;
  if (series[0].value <= 0) return false;
  // Funnel stages are non-increasing and end strictly below the top of funnel
  for (let i = 1; i < series.length; i++) {
    if (series[i].value < 0 || series[i].value > series[i - 1].value) {
      return false;
    }
  }
  if (series[series.length - 1].value >= series[0].value) return false;

  const combinedText = [
    title ?? "",
    subtitle ?? "",
    ...series.map((s) => s.label),
  ].join(" ");
  return FUNNEL_HINT_RE.test(combinedText);
};

export const normalizeWidgetData = (
  raw: unknown,
  fallback?: Partial<ParsedWidgetDirectives>,
): WidgetMetricData => {
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : { value: raw };

  const rawValue = obj.value ?? obj.metric ?? obj.total ?? obj.count;
  const value =
    typeof rawValue === "number"
      ? Number.isFinite(rawValue)
        ? rawValue.toLocaleString("en-US")
        : "—"
      : typeof rawValue === "string" && rawValue.trim()
        ? rawValue.trim().slice(0, 48)
        : "—";

  const title =
    typeof obj.title === "string" && obj.title.trim()
      ? obj.title.trim().slice(0, 80)
      : fallback?.title ?? undefined;

  const delta =
    typeof obj.delta === "string" && obj.delta.trim()
      ? obj.delta.trim().slice(0, 32)
      : null;

  const subtitle =
    typeof obj.subtitle === "string" && obj.subtitle.trim()
      ? obj.subtitle.trim().slice(0, 120)
      : null;

  const unit =
    typeof obj.unit === "string" && obj.unit.trim()
      ? obj.unit.trim().slice(0, 16)
      : null;

  const rawCurrent =
    obj.current !== undefined && obj.current !== null ? Number(obj.current) : NaN;
  const current = Number.isFinite(rawCurrent) ? rawCurrent : null;

  const rawTarget =
    obj.target !== undefined && obj.target !== null
      ? Number(obj.target)
      : obj.goal !== undefined && obj.goal !== null
        ? Number(obj.goal)
        : NaN;
  const target = Number.isFinite(rawTarget) ? rawTarget : null;

  const targetLabel =
    typeof obj.targetLabel === "string" && obj.targetLabel.trim()
      ? obj.targetLabel.trim().slice(0, 32)
      : null;

  const link =
    sanitizeExternalLink(obj.link) ??
    sanitizeExternalLink(fallback?.link) ??
    null;

  const linkLabel =
    (typeof obj.linkLabel === "string" && obj.linkLabel.trim()
      ? obj.linkLabel.trim().slice(0, 32)
      : fallback?.linkLabel) ??
    (link ? inferLinkLabel(link) : null);

  const rawPrev =
    obj.previousValue !== undefined && obj.previousValue !== null
      ? Number(obj.previousValue)
      : obj.prevValue !== undefined && obj.prevValue !== null
        ? Number(obj.prevValue)
        : obj.previous !== undefined && obj.previous !== null
          ? Number(obj.previous)
          : NaN;
  const previousValue = Number.isFinite(rawPrev) ? rawPrev : null;

  let series: WidgetSeriesPoint[] | undefined;
  const rawSeries = Array.isArray(obj.series)
    ? obj.series
    : Array.isArray(obj.points)
      ? obj.points
      : Array.isArray(obj.stages)
        ? obj.stages
        : null;

  if (rawSeries && rawSeries.length > 0) {
    const parsedPoints: WidgetSeriesPoint[] = [];
    for (let i = 0; i < Math.min(rawSeries.length, 90); i++) {
      const pt = rawSeries[i];
      if (typeof pt === "number" && Number.isFinite(pt)) {
        parsedPoints.push({ label: String(i + 1), value: pt });
      } else if (pt && typeof pt === "object") {
        const rec = pt as Record<string, unknown>;
        const num = Number(rec.value ?? rec.y ?? rec.count);
        if (Number.isFinite(num)) {
          const label = String(rec.label ?? rec.x ?? rec.date ?? rec.stage ?? i + 1)
            .trim()
            .slice(0, 28);
          const rawPtPrev =
            rec.previousValue !== undefined && rec.previousValue !== null
              ? Number(rec.previousValue)
              : rec.prev !== undefined && rec.prev !== null
                ? Number(rec.prev)
                : rec.previous !== undefined && rec.previous !== null
                  ? Number(rec.previous)
                  : NaN;
          const ptPrev = Number.isFinite(rawPtPrev) ? rawPtPrev : null;
          const explicitPtDelta =
            typeof rec.delta === "string" && rec.delta.trim()
              ? rec.delta.trim().slice(0, 24)
              : null;
          const ptDelta =
            explicitPtDelta ??
            (ptPrev != null ? computePercentDelta(num, ptPrev) : null);
          const entry: WidgetSeriesPoint = {
            label: label || String(i + 1),
            value: num,
          };
          if (ptPrev != null) entry.previousValue = ptPrev;
          if (ptDelta) entry.delta = ptDelta;
          parsedPoints.push(entry);
        }
      }
    }
    if (parsedPoints.length > 0) {
      series = normalizeSeriesDateLabels(parsedPoints);
    }
  }

  const rawChart = typeof obj.chart === "string" ? obj.chart.trim().toLowerCase() : "";
  let chart: WidgetChartType;
  if (rawChart === "funnel") {
    chart = "funnel";
  } else if (rawChart === "progress" || rawChart === "goal" || rawChart === "gauge") {
    chart = "progress";
  } else if (rawChart === "none" || rawChart === "kpi") {
    chart = "none";
  } else if (rawChart === "line" || rawChart === "sparkline" || rawChart === "area") {
    chart = "line";
  } else if (rawChart === "bar") {
    // Upgrade legacy/naive 2-bar current-vs-target or funnel payloads to the right motif
    if (isCurrentTargetPair(series)) {
      chart = "progress";
    } else if (looksLikeFunnel(series, title, subtitle)) {
      chart = "funnel";
    } else {
      chart = "bar";
    }
  } else if (target != null && target > 0) {
    chart = "progress";
  } else if (isCurrentTargetPair(series)) {
    chart = "progress";
  } else if (looksLikeFunnel(series, title, subtitle)) {
    chart = "funnel";
  } else if (series && series.length > 0) {
    chart = series.length <= 6 ? "bar" : "line";
  } else {
    chart = "none";
  }

  const rawGoodDir =
    typeof obj.goodDirection === "string"
      ? obj.goodDirection.trim().toLowerCase()
      : "";
  const goodDirection: WidgetGoodDirection =
    rawGoodDir === "down" || rawGoodDir === "lower"
      ? "down"
      : rawGoodDir === "up" || rawGoodDir === "higher"
        ? "up"
        : typeof obj.lowerIsBetter === "boolean"
          ? obj.lowerIsBetter
            ? "down"
            : "up"
          : inferGoodDirection(title, subtitle);

  let resolvedDelta = delta;
  if (!resolvedDelta && previousValue != null) {
    const currNum = current ?? parseNumericFromMetricText(value);
    if (currNum != null) {
      resolvedDelta = computePercentDelta(currNum, previousValue);
    }
  }
  if (!resolvedDelta && series && looksLikeTimeSeries(chart, series)) {
    const idx = findHeadlineSeriesIndex(value, series);
    if (idx > 0) {
      resolvedDelta = computePercentDelta(
        series[idx].value,
        series[idx - 1].value,
      );
    }
  }

  return {
    title,
    value,
    delta: resolvedDelta,
    previousValue,
    goodDirection,
    subtitle,
    link,
    linkLabel,
    chart,
    series,
    current,
    target,
    targetLabel,
    unit,
  };
};

export const parseWidgetDirectives = (code: string): ParsedWidgetDirectives => {
  const directives: ParsedWidgetDirectives = {
    title: null,
    link: null,
    linkLabel: null,
    secrets: {},
    refreshMinutes: 10,
  };

  for (const line of code.replace(/\r\n/g, "\n").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (!trimmed.startsWith("//")) break;

    const match = trimmed.match(/^\/\/\s*([a-zA-Z_-]+)\s*:\s*(.+)$/);
    if (!match) continue;
    const key = match[1].toLowerCase();
    const val = match[2].trim();

    if (key === "title") {
      directives.title = val.slice(0, 80);
    } else if (key === "link" || key === "url") {
      directives.link = sanitizeExternalLink(val);
    } else if (key === "linklabel" || key === "link-label" || key === "source") {
      directives.linkLabel = val.slice(0, 32);
    } else if (key === "secrets" || key === "secret") {
      for (const part of val.split(/[,\s]+/).filter(Boolean)) {
        const eq = part.indexOf("=");
        if (eq > 0) {
          const param = part.slice(0, eq).trim();
          const secretName = part.slice(eq + 1).trim();
          if (param && secretName) directives.secrets[param] = secretName;
        } else {
          directives.secrets[part.trim()] = part.trim();
        }
      }
    } else if (key === "refresh" || key === "ttl") {
      const m = val.match(/^(\d+)\s*m?$/i);
      if (m) {
        directives.refreshMinutes = Math.max(1, Math.min(60, Number(m[1])));
      }
    }
  }

  return directives;
};

export const parseWidgetBlock = (rawCode: string): ParsedWidgetBlock => {
  const code = rawCode.replace(/\r\n/g, "\n").trim();
  if (code.startsWith("{")) {
    try {
      const parsed = JSON.parse(code) as unknown;
      return {
        kind: "static",
        data: normalizeWidgetData(parsed),
      };
    } catch {
      // Fall through to safescript parser so user gets clear error if malformed
    }
  }
  return {
    kind: "safescript",
    directives: parseWidgetDirectives(code),
    code,
  };
};

const createWidgetBlockRegex = () =>
  /```(?:widget|safescript-widget|metric)\s*\n([\s\S]*?)```/g;

// Extract all normalized ```widget / ```safescript-widget / ```metric code blocks from a Markdown document
// so the Worker only executes widget code actually committed to the project's latest document.
export const extractDocumentWidgetCodes = (markdown: string): string[] => {
  const normalized = markdown.replace(/\r\n/g, "\n");
  const blocks: string[] = [];
  const re = createWidgetBlockRegex();
  let match: RegExpExecArray | null;
  while ((match = re.exec(normalized)) !== null) {
    const body = match[1].trim();
    if (body) blocks.push(body);
  }
  return blocks;
};

// Collapse verbose ```widget code blocks into compact 1-line placeholders so
// bounded read_project_state snapshots keep all declarative prose, goals, and
// rules visible without spending budget on Safescript/SQL widget source.
export const collapseDocumentWidgets = (
  markdown: string,
): { content: string; widgetCount: number } => {
  const normalized = markdown.replace(/\r\n/g, "\n");
  let widgetCount = 0;
  const content = normalized.replace(
    createWidgetBlockRegex(),
    (_full, body: string) => {
      widgetCount += 1;
      const parsed = parseWidgetBlock(body.trim());
      const title =
        parsed.kind === "static"
          ? parsed.data.title
          : parsed.directives.title;
      return title ? `[widget: ${title}]` : "[widget]";
    },
  );
  return { content, widgetCount };
};

const SOFT_ERROR_VALUE_RE =
  /^(?:(?:api|http|query|fetch|request)\s+)?(?:err|error|failed)$/i;

// Detect soft or explicit error payloads returned by Safescript widgets
// (e.g. `{ value: "Error", subtitle: "PostHog HTTP 500" }` or `{ error: 500, body: ... }`)
// so they are treated as failures instead of poisoning widget_cache.
export const detectWidgetPayloadError = (
  raw: unknown,
  normalized?: WidgetMetricData,
): string | null => {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const rec = raw as Record<string, unknown>;
    if (
      rec.error !== undefined &&
      rec.error !== null &&
      rec.error !== false &&
      String(rec.error).trim() !== "" &&
      rec.value === undefined &&
      rec.metric === undefined &&
      rec.total === undefined &&
      rec.count === undefined
    ) {
      const errStr = String(rec.error).trim().slice(0, 80);
      const rawDetail = rec.message ?? rec.subtitle ?? rec.body;
      const detail =
        typeof rawDetail === "string" ? rawDetail.trim().slice(0, 160) : "";
      const combined = detail
        ? `Widget error ${errStr}: ${detail}`
        : `Widget error: ${errStr}`;
      return combined.slice(0, 240);
    }
  }

  const data = normalized ?? normalizeWidgetData(raw);
  const trimmedVal = data.value.trim();
  if (
    SOFT_ERROR_VALUE_RE.test(trimmedVal) &&
    (!data.series || data.series.length === 0) &&
    data.current == null &&
    data.target == null
  ) {
    return (data.subtitle ? `${trimmedVal}: ${data.subtitle}` : trimmedVal).slice(
      0,
      240,
    );
  }

  return null;
};
