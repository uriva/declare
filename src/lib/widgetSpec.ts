import type {
  MetricAnomalySignal,
  WidgetLineSnapshot,
} from "../types";

// Shared parser and result schema for Markdown-embedded metric widgets (```widget).
// Supports both static declarative JSON metric blocks and live Safescript widgets
// that run on the server with project-isolated Vault secrets.

export type WidgetChartType =
  | "line"
  | "bar"
  | "funnel"
  | "progress"
  | "table"
  | "none";
export type WidgetGoodDirection = "up" | "down";
export type WidgetRangePreset = "7d" | "14d" | "30d" | "90d" | "1y" | "all";
export type WidgetAggregation = "last" | "sum" | "avg";

export interface WidgetTableColumn {
  key: string;
  label: string;
  align?: "left" | "right";
  unit?: string | null;
  bar?: boolean;
}

export type WidgetTableCell = string | number | boolean | null;
export type WidgetTableRow = Record<string, WidgetTableCell>;

export interface WidgetRangeInput {
  preset?: WidgetRangePreset;
  from?: string;
  to?: string;
}

export interface WidgetResolvedRange {
  preset: string;
  days: number;
  from: string;
  to: string;
  fromTs: number;
  toTs: number;
  prevFrom: string;
  prevTo: string;
  prevFromTs: number;
  prevToTs: number;
}

export interface WidgetAppliedRange {
  preset?: string;
  from: string;
  to: string;
  days: number;
}

export interface WidgetSeriesPoint {
  label: string;
  value: number;
  date?: string | null;
  partial?: boolean;
  previousValue?: number | null;
  delta?: string | null;
}

export type WidgetLineColor =
  | "neutral"
  | "blue"
  | "emerald"
  | "amber"
  | "violet"
  | "rose"
  | "cyan"
  | "orange";

export interface WidgetLineSeries {
  label: string;
  color?: string | null;
  dashed?: boolean;
  series: WidgetSeriesPoint[];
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
  lines?: WidgetLineSeries[];
  columns?: WidgetTableColumn[];
  rows?: WidgetTableRow[];
  current?: number | null;
  target?: number | null;
  targetLabel?: string | null;
  unit?: string | null;
  aggregation?: WidgetAggregation;
  defaultRange?: WidgetRangePreset;
  ranges?: WidgetRangePreset[];
  fillMissingDays?: boolean;
  supportsServerRange?: boolean;
  appliedRange?: WidgetAppliedRange | null;
  facts?: Record<string, number>;
  fetchedAt?: number;
  cached?: boolean;
}

export interface ParsedWidgetDirectives {
  title: string | null;
  link: string | null;
  linkLabel: string | null;
  secrets: Record<string, string>; // paramName -> vaultSecretName
  refreshMinutes: number;
  ranges: WidgetRangePreset[] | null;
  defaultRange: WidgetRangePreset | null;
  hasRangeParam: boolean;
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
const STRICT_ISO_DAY_RE = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const ISO_YEAR_MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const ISO_MONTH_DAY_RE = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

const DAY_MS = 86_400_000;
const MAX_SERIES_POINTS = 400;
const MAX_MULTI_LINES = 8;
const MAX_TABLE_COLUMNS = 8;
const MAX_TABLE_ROWS = 40;
const VALID_LINE_COLORS = new Set<string>([
  "neutral",
  "blue",
  "emerald",
  "amber",
  "violet",
  "rose",
  "cyan",
  "orange",
]);
const SAFE_HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

const sanitizeLineColor = (raw: unknown): string | null => {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (VALID_LINE_COLORS.has(lower)) return lower;
  if (SAFE_HEX_COLOR_RE.test(trimmed)) return trimmed;
  return null;
};
const VALID_RANGE_PRESETS = new Set<WidgetRangePreset>([
  "7d",
  "14d",
  "30d",
  "90d",
  "1y",
  "all",
]);
const PRESET_DAYS: Record<WidgetRangePreset, number> = {
  "7d": 7,
  "14d": 14,
  "30d": 30,
  "90d": 90,
  "1y": 365,
  all: 365,
};

export const parseIsoDayUtcMs = (raw: string): number | null => {
  const m = raw.trim().match(STRICT_ISO_DAY_RE);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const ms = Date.UTC(y, mo - 1, d);
  const dt = new Date(ms);
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== mo - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return ms;
};

export const formatIsoDayUtc = (ms: number): string =>
  new Date(ms).toISOString().slice(0, 10);

const extractCanonicalIsoDate = (raw: unknown): string | null => {
  if (typeof raw !== "string") return null;
  const m = raw.trim().match(ISO_FULL_DATE_RE);
  if (!m) return null;
  const iso = `${m[1]}-${m[2]}-${m[3]}`;
  return parseIsoDayUtcMs(iso) != null ? iso : null;
};

export const parseRangePreset = (raw: unknown): WidgetRangePreset | null => {
  if (typeof raw !== "string") return null;
  const clean = raw.trim().toLowerCase() as WidgetRangePreset;
  return VALID_RANGE_PRESETS.has(clean) ? clean : null;
};

export const resolveWidgetRange = (
  input?: WidgetRangeInput | null,
  nowMs = Date.now(),
): WidgetResolvedRange => {
  const nowDate = new Date(Number.isFinite(nowMs) ? nowMs : Date.now());
  const todayMs = Date.UTC(
    nowDate.getUTCFullYear(),
    nowDate.getUTCMonth(),
    nowDate.getUTCDate(),
  );

  const hasCustom = Boolean(input?.from?.trim() || input?.to?.trim());
  let fromMs: number;
  let toMs: number;
  let preset: string;

  if (hasCustom) {
    const parsedFrom = input?.from ? parseIsoDayUtcMs(input.from) : null;
    const parsedTo = input?.to ? parseIsoDayUtcMs(input.to) : null;
    toMs = parsedTo ?? todayMs;
    fromMs = parsedFrom ?? toMs - 29 * DAY_MS;
    if (fromMs > toMs) {
      [fromMs, toMs] = [toMs, fromMs];
    }
    const spanDays = Math.round((toMs - fromMs) / DAY_MS) + 1;
    if (spanDays > 366) {
      fromMs = toMs - 365 * DAY_MS;
    }
    preset = "custom";
  } else {
    const chosen = parseRangePreset(input?.preset) ?? "30d";
    const spanDays = PRESET_DAYS[chosen] ?? 30;
    toMs = todayMs;
    fromMs = todayMs - (spanDays - 1) * DAY_MS;
    preset = chosen;
  }

  const days = Math.round((toMs - fromMs) / DAY_MS) + 1;
  const prevToMs = fromMs - DAY_MS;
  const prevFromMs = prevToMs - (days - 1) * DAY_MS;

  const from = formatIsoDayUtc(fromMs);
  const to = formatIsoDayUtc(toMs);
  const fromTs = Math.floor(fromMs / 1000);
  const toTs = Math.floor((toMs + DAY_MS) / 1000) - 1;
  const prevFrom = formatIsoDayUtc(prevFromMs);
  const prevTo = formatIsoDayUtc(prevToMs);
  const prevFromTs = Math.floor(prevFromMs / 1000);
  const prevToTs = fromTs - 1;

  return {
    preset,
    days,
    from,
    to,
    fromTs,
    toTs,
    prevFrom,
    prevTo,
    prevFromTs,
    prevToTs,
  };
};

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

const computeDateLabelContext = (
  seriesList: WidgetSeriesPoint[][],
): { includeYear: boolean; allowMonthDay: boolean } => {
  const years = new Set<string>();
  let dateLikeCount = 0;
  let totalPoints = 0;

  for (const series of seriesList) {
    for (const pt of series) {
      totalPoints += 1;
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
  }

  return {
    includeYear: years.size > 1,
    allowMonthDay:
      totalPoints >= 2 && dateLikeCount >= Math.ceil(totalPoints / 2),
  };
};

const normalizeSeriesDateLabels = (
  series: WidgetSeriesPoint[],
  ctx?: { includeYear: boolean; allowMonthDay: boolean },
): WidgetSeriesPoint[] => {
  const { includeYear, allowMonthDay } =
    ctx ?? computeDateLabelContext([series]);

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

export const shouldUseHorizontalBars = (
  chart: WidgetChartType,
  series?: WidgetSeriesPoint[],
): boolean => {
  if (chart !== "bar" || !series || series.length <= 6) return false;
  return !looksLikeTimeSeries(chart, series);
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
  if (parsed == null) {
    return series[lastIdx].partial && series.length >= 2 ? lastIdx - 1 : lastIdx;
  }
  if (Math.abs(series[lastIdx].value - parsed) < 1e-6) return lastIdx;
  if (series.length >= 3 && Math.abs(series[lastIdx - 1].value - parsed) < 1e-6) {
    return lastIdx - 1;
  }
  return series[lastIdx].partial && series.length >= 2 ? lastIdx - 1 : lastIdx;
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

const parseRawSeriesPoints = (rawSeries: unknown[]): WidgetSeriesPoint[] => {
  const parsedPoints: WidgetSeriesPoint[] = [];
  for (let i = 0; i < Math.min(rawSeries.length, MAX_SERIES_POINTS); i++) {
    const pt = rawSeries[i];
    if (typeof pt === "number" && Number.isFinite(pt)) {
      parsedPoints.push({ label: String(i + 1), value: pt });
    } else if (pt && typeof pt === "object") {
      const rec = pt as Record<string, unknown>;
      const num = Number(rec.value ?? rec.y ?? rec.count);
      if (Number.isFinite(num)) {
        const canonicalDate =
          extractCanonicalIsoDate(rec.date) ??
          extractCanonicalIsoDate(rec.label) ??
          extractCanonicalIsoDate(rec.x);
        const rawLbl = String(
          rec.label ?? rec.x ?? rec.date ?? rec.stage ?? i + 1,
        )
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
          label: rawLbl || canonicalDate || String(i + 1),
          value: num,
        };
        if (canonicalDate) entry.date = canonicalDate;
        if (rec.partial === true) entry.partial = true;
        if (ptPrev != null) entry.previousValue = ptPrev;
        if (ptDelta) entry.delta = ptDelta;
        parsedPoints.push(entry);
      }
    }
  }
  return parsedPoints;
};

const humanizeColumnKey = (key: string): string => {
  const spaced = key
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim();
  if (!spaced) return key;
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

const parseTableData = (
  rawColumns: unknown,
  rawRows: unknown,
): { columns?: WidgetTableColumn[]; rows?: WidgetTableRow[] } => {
  if (!Array.isArray(rawRows) || rawRows.length === 0) return {};

  const parsedRows: WidgetTableRow[] = [];
  const discoveredKeys: string[] = [];
  const discoveredKeySet = new Set<string>();

  for (let i = 0; i < Math.min(rawRows.length, MAX_TABLE_ROWS); i++) {
    const entry = rawRows[i];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const rec = entry as Record<string, unknown>;
    const cleanRow: WidgetTableRow = {};
    let hasValue = false;

    for (const [rawKey, rawVal] of Object.entries(rec)) {
      const key = rawKey.trim().slice(0, 40);
      if (!key) continue;
      if (typeof rawVal === "number" && Number.isFinite(rawVal)) {
        cleanRow[key] = rawVal;
        hasValue = true;
      } else if (typeof rawVal === "string") {
        cleanRow[key] = rawVal.trim().slice(0, 80);
        hasValue = true;
      } else if (typeof rawVal === "boolean") {
        cleanRow[key] = rawVal;
        hasValue = true;
      } else if (rawVal === null) {
        cleanRow[key] = null;
      } else {
        continue;
      }
      if (!discoveredKeySet.has(key) && discoveredKeys.length < MAX_TABLE_COLUMNS) {
        discoveredKeySet.add(key);
        discoveredKeys.push(key);
      }
    }

    if (hasValue) parsedRows.push(cleanRow);
  }

  if (parsedRows.length === 0) return {};

  const isMostlyNumeric = (key: string): boolean => {
    let nonNull = 0;
    let numeric = 0;
    for (const r of parsedRows) {
      const v = r[key];
      if (v === undefined || v === null || v === "") continue;
      nonNull += 1;
      if (typeof v === "number") numeric += 1;
    }
    return nonNull > 0 && numeric >= Math.ceil(nonNull * 0.6);
  };

  let columns: WidgetTableColumn[] = [];
  if (Array.isArray(rawColumns) && rawColumns.length > 0) {
    const seen = new Set<string>();
    for (const col of rawColumns) {
      if (columns.length >= MAX_TABLE_COLUMNS) break;
      if (typeof col === "string") {
        const trimmed = col.trim().slice(0, 40);
        if (!trimmed) continue;
        const matchedKey =
          discoveredKeys.find((k) => k === trimmed) ??
          discoveredKeys.find((k) => k.toLowerCase() === trimmed.toLowerCase()) ??
          trimmed;
        if (seen.has(matchedKey)) continue;
        seen.add(matchedKey);
        columns.push({
          key: matchedKey,
          label: humanizeColumnKey(trimmed),
          align: isMostlyNumeric(matchedKey) ? "right" : "left",
        });
      } else if (col && typeof col === "object" && !Array.isArray(col)) {
        const rec = col as Record<string, unknown>;
        const key = String(rec.key ?? rec.field ?? rec.name ?? "")
          .trim()
          .slice(0, 40);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        const label =
          typeof rec.label === "string" && rec.label.trim()
            ? rec.label.trim().slice(0, 40)
            : humanizeColumnKey(key);
        const rawAlign =
          typeof rec.align === "string" ? rec.align.trim().toLowerCase() : "";
        const align: "left" | "right" =
          rawAlign === "left" || rawAlign === "right"
            ? rawAlign
            : isMostlyNumeric(key)
              ? "right"
              : "left";
        const unit =
          typeof rec.unit === "string" && rec.unit.trim()
            ? rec.unit.trim().slice(0, 16)
            : null;
        columns.push({
          key,
          label,
          align,
          ...(unit ? { unit } : {}),
          ...(rec.bar === true ? { bar: true } : {}),
        });
      }
    }
  }

  if (columns.length === 0) {
    columns = discoveredKeys.map((key) => ({
      key,
      label: humanizeColumnKey(key),
      align: isMostlyNumeric(key) ? "right" : "left",
    }));
  }

  // If no column explicitly opted into bar visualization, subtly highlight the first numeric column
  if (!columns.some((c) => c.bar)) {
    const firstNumericIdx = columns.findIndex(
      (c, idx) => idx > 0 && isMostlyNumeric(c.key),
    );
    if (firstNumericIdx >= 0) {
      columns[firstNumericIdx] = { ...columns[firstNumericIdx], bar: true };
    }
  }

  return { columns, rows: parsedRows };
};

const fillMissingSeriesDays = (
  points: WidgetSeriesPoint[],
  appliedRange?: WidgetAppliedRange | null,
  explicitBounds?: { startMs?: number | null; endMs?: number | null },
): WidgetSeriesPoint[] => {
  const byDate = new Map<string, WidgetSeriesPoint>();
  const datedMs: number[] = [];

  for (const pt of points) {
    const ms = pt.date ? parseIsoDayUtcMs(pt.date) : null;
    if (ms == null || !pt.date) continue;
    byDate.set(pt.date, pt);
    datedMs.push(ms);
  }
  if (
    byDate.size === 0 &&
    !appliedRange &&
    explicitBounds?.startMs == null &&
    explicitBounds?.endMs == null
  ) {
    return points;
  }

  const rangeStartMs =
    explicitBounds?.startMs ??
    (appliedRange ? parseIsoDayUtcMs(appliedRange.from) : null);
  const rangeEndMs =
    explicitBounds?.endMs ??
    (appliedRange ? parseIsoDayUtcMs(appliedRange.to) : null);
  const startMs =
    rangeStartMs ?? (datedMs.length > 0 ? Math.min(...datedMs) : null);
  const endMs =
    rangeEndMs ?? (datedMs.length > 0 ? Math.max(...datedMs) : null);
  if (startMs == null || endMs == null || endMs < startMs) return points;

  const spanDays = Math.round((endMs - startMs) / DAY_MS) + 1;
  if (spanDays > MAX_SERIES_POINTS) return points;

  const out: WidgetSeriesPoint[] = [];
  for (let ms = startMs; ms <= endMs; ms += DAY_MS) {
    const iso = formatIsoDayUtc(ms);
    const existing = byDate.get(iso);
    if (existing) {
      out.push(existing);
    } else {
      out.push({ label: iso, date: iso, value: 0 });
    }
  }
  return out;
};

const buildCombinedLinesSeries = (
  lines: WidgetLineSeries[],
): WidgetSeriesPoint[] => {
  const hasAnyDate = lines.some((l) => l.series.some((pt) => Boolean(pt.date)));
  const slotMap = new Map<
    string,
    { label: string; date?: string | null; value: number; partial: boolean }
  >();
  const order: string[] = [];

  for (const line of lines) {
    for (const pt of line.series) {
      const key = hasAnyDate && pt.date ? pt.date : pt.label;
      const existing = slotMap.get(key);
      if (existing) {
        existing.value += pt.value;
        if (pt.partial) existing.partial = true;
      } else {
        order.push(key);
        slotMap.set(key, {
          label: pt.label,
          date: pt.date ?? null,
          value: pt.value,
          partial: pt.partial === true,
        });
      }
    }
  }

  if (hasAnyDate) {
    order.sort();
  }

  return order.map((key) => {
    const entry = slotMap.get(key)!;
    const pt: WidgetSeriesPoint = {
      label: entry.label,
      value: cleanFloat(entry.value),
    };
    if (entry.date) pt.date = entry.date;
    if (entry.partial) pt.partial = true;
    return pt;
  });
};

export const normalizeWidgetData = (
  raw: unknown,
  fallback?: Partial<ParsedWidgetDirectives> & {
    appliedRange?: WidgetAppliedRange | null;
    supportsServerRange?: boolean;
  },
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

  const rawAgg =
    typeof obj.aggregation === "string"
      ? obj.aggregation.trim().toLowerCase()
      : "";
  const aggregation: WidgetAggregation | undefined =
    rawAgg === "last" || rawAgg === "sum" || rawAgg === "avg"
      ? rawAgg
      : undefined;

  const defaultRange =
    parseRangePreset(obj.defaultRange) ?? fallback?.defaultRange ?? undefined;

  const rawRanges = Array.isArray(obj.ranges)
    ? (obj.ranges
        .map((r) => parseRangePreset(r))
        .filter((r): r is WidgetRangePreset => r != null) as WidgetRangePreset[])
    : fallback?.ranges ?? undefined;
  const ranges =
    rawRanges && rawRanges.length > 0 ? Array.from(new Set(rawRanges)) : undefined;

  const fillMissingDays = obj.fillMissingDays === true;
  const appliedRange =
    fallback?.appliedRange ??
    (obj.appliedRange && typeof obj.appliedRange === "object"
      ? (obj.appliedRange as WidgetAppliedRange)
      : null);
  const supportsServerRange =
    fallback?.supportsServerRange ?? (obj.supportsServerRange === true || undefined);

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

  const parsedRawSeries =
    rawSeries && rawSeries.length > 0 ? parseRawSeriesPoints(rawSeries) : [];

  const rawLines = Array.isArray(obj.lines)
    ? obj.lines
    : Array.isArray(obj.datasets)
      ? obj.datasets
      : null;

  const parsedRawLines: Array<{
    label: string;
    color: string | null;
    dashed: boolean;
    points: WidgetSeriesPoint[];
  }> = [];

  if (rawLines && rawLines.length > 0) {
    for (let i = 0; i < Math.min(rawLines.length, MAX_MULTI_LINES); i++) {
      const entry = rawLines[i];
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const rec = entry as Record<string, unknown>;
      const rawLineSeries = Array.isArray(rec.series)
        ? rec.series
        : Array.isArray(rec.points)
          ? rec.points
          : Array.isArray(rec.data)
            ? rec.data
            : null;
      if (!rawLineSeries) continue;
      const points = parseRawSeriesPoints(rawLineSeries);
      if (points.length === 0 && !(fillMissingDays && appliedRange)) continue;
      const label =
        String(rec.label ?? rec.name ?? rec.title ?? `Series ${i + 1}`)
          .trim()
          .slice(0, 32) || `Series ${i + 1}`;
      parsedRawLines.push({
        label,
        color: sanitizeLineColor(rec.color),
        dashed: rec.dashed === true,
        points,
      });
    }
  }

  let sharedFillBounds: { startMs: number | null; endMs: number | null } | undefined;
  if (fillMissingDays && parsedRawLines.length > 0) {
    const rangeStartMs = appliedRange ? parseIsoDayUtcMs(appliedRange.from) : null;
    const rangeEndMs = appliedRange ? parseIsoDayUtcMs(appliedRange.to) : null;
    if (rangeStartMs != null && rangeEndMs != null) {
      sharedFillBounds = { startMs: rangeStartMs, endMs: rangeEndMs };
    } else {
      const allMs: number[] = [];
      for (const pt of parsedRawSeries) {
        const ms = pt.date ? parseIsoDayUtcMs(pt.date) : null;
        if (ms != null) allMs.push(ms);
      }
      for (const line of parsedRawLines) {
        for (const pt of line.points) {
          const ms = pt.date ? parseIsoDayUtcMs(pt.date) : null;
          if (ms != null) allMs.push(ms);
        }
      }
      if (allMs.length > 0) {
        sharedFillBounds = {
          startMs: rangeStartMs ?? Math.min(...allMs),
          endMs: rangeEndMs ?? Math.max(...allMs),
        };
      }
    }
  }

  let filledMainSeries: WidgetSeriesPoint[] | undefined;
  if (parsedRawSeries.length > 0 || (fillMissingDays && appliedRange && parsedRawLines.length === 0)) {
    const filled = fillMissingDays
      ? fillMissingSeriesDays(parsedRawSeries, appliedRange, sharedFillBounds)
      : parsedRawSeries;
    if (filled.length > 0) {
      filledMainSeries = filled;
    }
  }

  const filledLines: Array<{
    label: string;
    color: string | null;
    dashed: boolean;
    points: WidgetSeriesPoint[];
  }> = [];
  for (const line of parsedRawLines) {
    const filled = fillMissingDays
      ? fillMissingSeriesDays(line.points, appliedRange, sharedFillBounds)
      : line.points;
    if (filled.length > 0) {
      filledLines.push({ ...line, points: filled });
    }
  }

  const allSeriesForLabels: WidgetSeriesPoint[][] = [];
  if (filledMainSeries) allSeriesForLabels.push(filledMainSeries);
  for (const line of filledLines) allSeriesForLabels.push(line.points);
  const labelCtx =
    allSeriesForLabels.length > 0
      ? computeDateLabelContext(allSeriesForLabels)
      : undefined;

  if (filledMainSeries) {
    series = normalizeSeriesDateLabels(filledMainSeries, labelCtx);
  }

  let lines: WidgetLineSeries[] | undefined;
  if (filledLines.length > 0) {
    lines = filledLines.map((line) => {
      const out: WidgetLineSeries = {
        label: line.label,
        series: normalizeSeriesDateLabels(line.points, labelCtx),
      };
      if (line.color) out.color = line.color;
      if (line.dashed) out.dashed = true;
      return out;
    });
  }

  const tableData = parseTableData(
    obj.columns,
    Array.isArray(obj.rows)
      ? obj.rows
      : Array.isArray(obj.items)
        ? obj.items
        : null,
  );
  const columns = tableData.columns;
  const rows = tableData.rows;

  const rawChart = typeof obj.chart === "string" ? obj.chart.trim().toLowerCase() : "";
  let chart: WidgetChartType;
  if (
    rawChart === "table" ||
    rawChart === "ranking" ||
    rawChart === "leaderboard" ||
    rawChart === "breakdown"
  ) {
    chart = "table";
  } else if (rows && rows.length > 0 && rawChart !== "none" && rawChart !== "kpi") {
    chart = "table";
  } else if (lines && lines.length > 0) {
    chart = rawChart === "none" || rawChart === "kpi" ? "none" : "line";
  } else if (rawChart === "funnel") {
    chart = "funnel";
  } else if (rawChart === "progress" || rawChart === "goal" || rawChart === "gauge") {
    chart = "progress";
  } else if (rawChart === "none" || rawChart === "kpi") {
    chart = "none";
  } else if (
    rawChart === "line" ||
    rawChart === "multi-line" ||
    rawChart === "multiline" ||
    rawChart === "sparkline" ||
    rawChart === "area"
  ) {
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
  if (!resolvedDelta && !series && lines && lines.length > 0 && chart === "line") {
    const combined = buildCombinedLinesSeries(lines);
    if (combined.length >= 2) {
      const parsedVal = parseNumericFromMetricText(value);
      const idx = findHeadlineSeriesIndex(value, combined);
      if (
        idx > 0 &&
        parsedVal != null &&
        Math.abs(combined[idx].value - parsedVal) <=
          Math.max(0.01, Math.abs(combined[idx].value) * 0.005)
      ) {
        resolvedDelta = computePercentDelta(
          combined[idx].value,
          combined[idx - 1].value,
        );
      }
    }
  }

  let facts: Record<string, number> | undefined;
  if (obj.facts && typeof obj.facts === "object" && !Array.isArray(obj.facts)) {
    const clean: Record<string, number> = {};
    for (const [k, v] of Object.entries(obj.facts as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v)) {
        clean[k] = v;
      }
    }
    if (Object.keys(clean).length > 0) facts = clean;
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
    ...(lines ? { lines } : {}),
    ...(columns ? { columns } : {}),
    ...(rows ? { rows } : {}),
    current,
    target,
    targetLabel,
    unit,
    ...(aggregation ? { aggregation } : {}),
    ...(defaultRange ? { defaultRange } : {}),
    ...(ranges ? { ranges } : {}),
    ...(fillMissingDays ? { fillMissingDays } : {}),
    ...(supportsServerRange ? { supportsServerRange } : {}),
    ...(appliedRange ? { appliedRange } : {}),
    ...(facts ? { facts } : {}),
  };
};

const inferAggregationForSeries = (
  value: string,
  series: WidgetSeriesPoint[],
  explicit?: WidgetAggregation,
): { aggregation: WidgetAggregation; matched: boolean } => {
  if (explicit) return { aggregation: explicit, matched: true };
  if (series.length === 0) return { aggregation: "last", matched: false };
  const headlineNum = parseNumericFromMetricText(value);
  if (headlineNum == null) return { aggregation: "last", matched: false };

  const lastComplete =
    series.length >= 2 && series[series.length - 1].partial
      ? series[series.length - 2].value
      : series[series.length - 1].value;
  if (
    Math.abs(headlineNum - lastComplete) <=
    Math.max(0.01, Math.abs(lastComplete) * 0.005)
  ) {
    return { aggregation: "last", matched: true };
  }

  const totalSum = series.reduce((acc, p) => acc + p.value, 0);
  if (
    Math.abs(headlineNum - totalSum) <=
    Math.max(0.01, Math.abs(totalSum) * 0.005)
  ) {
    return { aggregation: "sum", matched: true };
  }

  const mean = totalSum / series.length;
  if (Math.abs(headlineNum - mean) <= Math.max(0.01, Math.abs(mean) * 0.005)) {
    return { aggregation: "avg", matched: true };
  }
  return { aggregation: "last", matched: false };
};

const inferDisplayUnit = (data: WidgetMetricData): string | null => {
  if (data.unit) return data.unit;
  const trimmed = data.value.trim();
  if (trimmed.startsWith("$") || trimmed.startsWith("€") || trimmed.startsWith("£")) {
    return trimmed[0];
  }
  if (trimmed.endsWith("%")) return "%";
  return null;
};

export const getAvailableClientRanges = (
  series?: WidgetSeriesPoint[],
  explicitRanges?: WidgetRangePreset[],
  lines?: WidgetLineSeries[],
): WidgetRangePreset[] => {
  const uniqueDated = new Set<number>();
  for (const pt of series ?? []) {
    const ms = pt.date ? parseIsoDayUtcMs(pt.date) : null;
    if (ms != null) uniqueDated.add(ms);
  }
  for (const line of lines ?? []) {
    for (const pt of line.series) {
      const ms = pt.date ? parseIsoDayUtcMs(pt.date) : null;
      if (ms != null) uniqueDated.add(ms);
    }
  }
  if (uniqueDated.size < 8) return [];
  const allMs = Array.from(uniqueDated);
  const spanDays = Math.round((Math.max(...allMs) - Math.min(...allMs)) / DAY_MS) + 1;
  if (spanDays <= 7) return [];

  if (explicitRanges && explicitRanges.length >= 2) {
    return Array.from(new Set(explicitRanges));
  }

  const out: WidgetRangePreset[] = ["7d"];
  const include30 = spanDays >= 20;
  const include90 = spanDays >= 60;
  if (include30) out.push("30d");
  if (include90) out.push("90d");
  const maxPresetCovered = include90 ? 95 : include30 ? 35 : 7;
  if (spanDays > maxPresetCovered) {
    out.push("all");
  }
  return out;
};

export const applyClientDateRange = (
  data: WidgetMetricData,
  selection: WidgetRangeInput,
): WidgetMetricData => {
  const fullSeries = data.series ?? [];
  const fullLines = data.lines ?? [];
  if (fullSeries.length === 0 && fullLines.length === 0) return data;

  const allMs: number[] = [];
  for (const pt of fullSeries) {
    const ms = pt.date ? parseIsoDayUtcMs(pt.date) : null;
    if (ms != null) allMs.push(ms);
  }
  for (const line of fullLines) {
    for (const pt of line.series) {
      const ms = pt.date ? parseIsoDayUtcMs(pt.date) : null;
      if (ms != null) allMs.push(ms);
    }
  }
  if (allMs.length === 0) return data;

  const minMs = Math.min(...allMs);
  const maxMs = Math.max(...allMs);
  const isCustom = Boolean(selection.from?.trim() || selection.to?.trim());

  let startMs: number;
  let endMs: number;
  let presetLabel: string;
  if (isCustom) {
    startMs = (selection.from ? parseIsoDayUtcMs(selection.from) : null) ?? minMs;
    endMs = (selection.to ? parseIsoDayUtcMs(selection.to) : null) ?? maxMs;
    if (startMs > endMs) [startMs, endMs] = [endMs, startMs];
    presetLabel = "custom";
  } else if (!selection.preset || selection.preset === "all") {
    startMs = minMs;
    endMs = maxMs;
    presetLabel = "all";
  } else {
    const days = PRESET_DAYS[selection.preset] ?? 30;
    endMs = maxMs;
    startMs = maxMs - (days - 1) * DAY_MS;
    presetLabel = selection.preset;
  }

  const filterPoints = (pts: WidgetSeriesPoint[]): WidgetSeriesPoint[] =>
    pts.filter((pt) => {
      const ms = pt.date ? parseIsoDayUtcMs(pt.date) : null;
      return ms != null && ms >= startMs && ms <= endMs;
    });

  const filteredSeries =
    fullSeries.length > 0 ? filterPoints(fullSeries) : undefined;
  const filteredLines =
    fullLines.length > 0
      ? fullLines.map((line) => ({
          ...line,
          series: filterPoints(line.series),
        }))
      : undefined;

  const appliedRange: WidgetAppliedRange = {
    preset: presetLabel,
    from: formatIsoDayUtc(startMs),
    to: formatIsoDayUtc(endMs),
    days: Math.round((endMs - startMs) / DAY_MS) + 1,
  };

  const seriesUnchanged =
    !filteredSeries || filteredSeries.length === fullSeries.length;
  const linesUnchanged =
    !filteredLines ||
    filteredLines.every((line, i) => line.series.length === fullLines[i].series.length);

  if (!isCustom && seriesUnchanged && linesUnchanged) {
    return { ...data, appliedRange };
  }

  const aggSourceFull =
    fullSeries.length > 0 ? fullSeries : buildCombinedLinesSeries(fullLines);
  const aggSourceDated = aggSourceFull
    .map((pt) => ({
      pt,
      ms: pt.date ? parseIsoDayUtcMs(pt.date) : null,
    }))
    .filter(
      (x): x is { pt: WidgetSeriesPoint; ms: number } => x.ms != null,
    );
  const filteredAggItems = aggSourceDated.filter(
    (d) => d.ms >= startMs && d.ms <= endMs,
  );
  const filteredAggSeries = filteredAggItems.map((d) => d.pt);

  if (filteredAggSeries.length === 0) {
    return {
      ...data,
      value: "0",
      delta: null,
      ...(filteredSeries ? { series: [] } : {}),
      ...(filteredLines ? { lines: filteredLines } : {}),
      appliedRange,
    };
  }

  const { aggregation: agg, matched } = inferAggregationForSeries(
    data.value,
    aggSourceFull,
    data.aggregation,
  );
  const shouldRecalcHeadline = fullSeries.length > 0 || matched;
  if (!shouldRecalcHeadline) {
    return {
      ...data,
      ...(filteredSeries ? { series: filteredSeries } : {}),
      ...(filteredLines ? { lines: filteredLines } : {}),
      appliedRange,
    };
  }

  const displayUnit = inferDisplayUnit(data);
  const spanDays = Math.round((endMs - startMs) / DAY_MS) + 1;
  const prevEndMs = startMs - DAY_MS;
  const prevStartMs = prevEndMs - (spanDays - 1) * DAY_MS;
  const prevItems = aggSourceDated.filter(
    (d) => d.ms >= prevStartMs && d.ms <= prevEndMs,
  );

  let nextValueNum: number;
  let nextDelta: string | null = null;

  if (agg === "sum") {
    nextValueNum = filteredAggSeries.reduce((acc, p) => acc + p.value, 0);
    if (prevItems.length > 0 && prevStartMs >= minMs) {
      const prevSum = prevItems.reduce((acc, d) => acc + d.pt.value, 0);
      nextDelta = computePercentDelta(nextValueNum, prevSum);
    }
  } else if (agg === "avg") {
    const nonPartial = filteredAggSeries.filter((p) => !p.partial);
    const targetPts = nonPartial.length > 0 ? nonPartial : filteredAggSeries;
    nextValueNum =
      targetPts.reduce((acc, p) => acc + p.value, 0) / targetPts.length;
    if (prevItems.length > 0 && prevStartMs >= minMs) {
      const prevNonPartial = prevItems
        .map((d) => d.pt)
        .filter((p) => !p.partial);
      const prevTarget =
        prevNonPartial.length > 0
          ? prevNonPartial
          : prevItems.map((d) => d.pt);
      const prevAvg =
        prevTarget.reduce((acc, p) => acc + p.value, 0) / prevTarget.length;
      nextDelta = computePercentDelta(nextValueNum, prevAvg);
    }
  } else {
    const latestComplete =
      filteredAggSeries.length >= 2 &&
      filteredAggSeries[filteredAggSeries.length - 1].partial
        ? filteredAggSeries[filteredAggSeries.length - 2]
        : filteredAggSeries[filteredAggSeries.length - 1];
    nextValueNum = latestComplete.value;
    const beforeRange = aggSourceDated.filter((d) => d.ms < startMs);
    const baseline =
      beforeRange.length > 0
        ? beforeRange[beforeRange.length - 1].pt
        : filteredAggSeries.length > 1
          ? filteredAggSeries[0]
          : null;
    if (baseline && baseline !== latestComplete) {
      nextDelta = computePercentDelta(nextValueNum, baseline.value);
    }
  }

  return {
    ...data,
    value: formatMetricValue(nextValueNum, displayUnit),
    delta: nextDelta,
    ...(filteredSeries ? { series: filteredSeries } : {}),
    ...(filteredLines ? { lines: filteredLines } : {}),
    appliedRange,
  };
};

const detectHasRangeParam = (
  code: string,
  secrets: Record<string, string>,
): boolean => {
  if (secrets.range) return false;
  const match = code.match(/\bmain\s*=\s*\(([^)]*)\)/);
  if (!match) return false;
  const paramsRaw = match[1];
  let braceDepth = 0;
  let bracketDepth = 0;
  let current = "";
  const parts: string[] = [];
  for (const ch of paramsRaw) {
    if (ch === "{") braceDepth += 1;
    else if (ch === "}" && braceDepth > 0) braceDepth -= 1;
    else if (ch === "[") bracketDepth += 1;
    else if (ch === "]" && bracketDepth > 0) bracketDepth -= 1;
    else if (ch === "," && braceDepth === 0 && bracketDepth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) parts.push(current);
  return parts.some((part) => {
    const nameMatch = part.trim().match(/^([a-zA-Z_][a-zA-Z0-9_]*)/);
    return nameMatch?.[1] === "range";
  });
};

export const parseWidgetDirectives = (code: string): ParsedWidgetDirectives => {
  const directives: ParsedWidgetDirectives = {
    title: null,
    link: null,
    linkLabel: null,
    secrets: {},
    refreshMinutes: 10,
    ranges: null,
    defaultRange: null,
    hasRangeParam: false,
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
    } else if (key === "ranges") {
      const parsedRanges = Array.from(
        new Set(
          val
            .split(/[,\s]+/)
            .map((part) => parseRangePreset(part))
            .filter((r): r is WidgetRangePreset => r != null),
        ),
      ).slice(0, 6);
      if (parsedRanges.length > 0) {
        directives.ranges = parsedRanges;
      }
    } else if (key === "defaultrange" || key === "default-range") {
      const preset = parseRangePreset(val);
      if (preset) directives.defaultRange = preset;
    }
  }

  directives.hasRangeParam = detectHasRangeParam(code, directives.secrets);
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
  const hasLines = Boolean(data.lines && data.lines.some((l) => l.series.length > 0));
  if (
    SOFT_ERROR_VALUE_RE.test(trimmedVal) &&
    (!data.series || data.series.length === 0) &&
    !hasLines &&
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

const toSafeFactKey = (raw: string): string => {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
  if (!cleaned) return "";
  const safe = /^[a-z]/.test(cleaned) ? cleaned : `f_${cleaned}`;
  return safe.startsWith("live_") ? safe : `live_${safe}`;
};

// Extract rounded non-negative integer facts from a widget result so Safescript
// widgets can feed live numbers directly into Lean ```model blocks as `Nat` defs.
export const extractWidgetNumericFacts = (
  widgetTitle: string | null,
  data: WidgetMetricData,
): Record<string, number> => {
  const out: Record<string, number> = {};
  if (data.facts && typeof data.facts === "object") {
    for (const [k, v] of Object.entries(data.facts)) {
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0) continue;
      const key = toSafeFactKey(k);
      if (key) out[key] = Math.round(v);
    }
  }
  if (
    widgetTitle &&
    typeof data.current === "number" &&
    Number.isFinite(data.current) &&
    data.current >= 0
  ) {
    const widgetKey = toSafeFactKey(`widget_${widgetTitle}`);
    if (widgetKey && out[widgetKey] === undefined) {
      out[widgetKey] = Math.round(data.current);
    }
  }
  return out;
};

const METRIC_ANOMALY_MIN_ABS_DELTA = 25;
const METRIC_ANOMALY_MIN_COMPLETE_POINTS = 6;
const TOTAL_LINE_LABEL_RE = /^(?:total|all|overall)$/i;

const roundMetricVal = (n: number): number =>
  Math.abs(n) >= 100 || Number.isInteger(n)
    ? Math.round(n)
    : Math.round(n * 10) / 10;

const formatMetricVal = (n: number): string => String(roundMetricVal(n));

const computeMedian = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
};

const formatCompactPctDelta = (curr: number, prev: number): string | undefined => {
  if (!Number.isFinite(curr) || !Number.isFinite(prev) || prev <= 0) {
    return undefined;
  }
  const pct = ((curr - prev) / prev) * 100;
  if (!Number.isFinite(pct)) return undefined;
  const rounded =
    Math.abs(pct) >= 10 ? Math.round(pct) : Math.round(pct * 10) / 10;
  const sign = rounded > 0 ? "+" : "";
  return `${sign}${rounded}%`;
};

const parseHeadlineNumeric = (raw: string | undefined): number | null => {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/^[$€£₪]\s*/, "").replace(/,/g, "");
  const m = cleaned.match(/^(-?\d+(?:\.\d+)?)/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
};

const detectSeriesAnomaly = (
  label: string,
  points: WidgetSeriesPoint[],
  opts: { isBreakdownLine: boolean },
): MetricAnomalySignal | null => {
  const complete = points.filter(
    (p) =>
      !p.partial &&
      typeof p.value === "number" &&
      Number.isFinite(p.value) &&
      p.value >= 0,
  );
  if (complete.length < METRIC_ANOMALY_MIN_COMPLETE_POINTS) return null;

  const latest = complete[complete.length - 1].value;
  // Exclude the last 3 complete points on longer series so a multi-day ramp
  // in rolling windows (e.g. 7d rolling) is compared cleanly against the prior baseline.
  const baselinePoints =
    complete.length >= 10
      ? complete.slice(Math.max(0, complete.length - 17), complete.length - 3)
      : complete.slice(0, complete.length - 2);
  if (baselinePoints.length < 4) return null;

  const baseVals = baselinePoints.map((p) => p.value);
  const baseMedian = computeMedian(baseVals);
  const baseMax = Math.max(...baseVals);
  const baseMin = Math.min(...baseVals);

  const delta = latest - baseMedian;
  const absDelta = Math.abs(delta);
  if (absDelta < METRIC_ANOMALY_MIN_ABS_DELTA) return null;

  const pct =
    baseMedian > 0
      ? Math.round(((latest - baseMedian) / baseMedian) * 100)
      : 999;

  if (delta > 0) {
    // Seasonality guard: must clear the prior baseline peak meaningfully.
    if (latest < Math.max(baseMax * 1.25, baseMax + 15)) return null;
    const minPct = opts.isBreakdownLine ? 75 : 40;
    const smallBaseSpike =
      baseMedian < 5 && latest >= 30 && latest >= Math.max(baseMax * 2, 30);
    if (!smallBaseSpike && pct < minPct) return null;
    const pctLabel = baseMedian > 0 ? `+${pct}%` : "new surge";
    return {
      series: label,
      direction: "spike",
      latest: roundMetricVal(latest),
      baseline: roundMetricVal(baseMedian),
      pctChange: pct,
      summary: `${label} jumped ${formatMetricVal(baseMedian)} -> ${formatMetricVal(latest)} (${pctLabel}, prior range ${formatMetricVal(baseMin)}-${formatMetricVal(baseMax)})`,
    };
  }

  // Downward plunge: must fall meaningfully below the prior baseline floor.
  if (latest > Math.min(baseMin * 0.75, baseMin - 15)) return null;
  const maxPct = opts.isBreakdownLine ? -55 : -40;
  if (pct > maxPct) return null;
  return {
    series: label,
    direction: "drop",
    latest: roundMetricVal(latest),
    baseline: roundMetricVal(baseMedian),
    pctChange: pct,
    summary: `${label} dropped ${formatMetricVal(baseMedian)} -> ${formatMetricVal(latest)} (${pct}%, prior range ${formatMetricVal(baseMin)}-${formatMetricVal(baseMax)})`,
  };
};

/**
 * Deterministically flags large, non-seasonal spikes or drops in a metric widget
 * (including individual breakdown lines such as "Other" in multi-line charts)
 * so agents catch bot inflation, broken attribution, or sudden outages automatically.
 */
export const detectWidgetMetricAnomalies = (
  data: WidgetMetricData,
): MetricAnomalySignal[] => {
  const anomalies: MetricAnomalySignal[] = [];
  let analyzedTimeSeries = false;

  if (data.lines && data.lines.length > 0) {
    for (const line of data.lines) {
      const complete = line.series.filter((p) => !p.partial);
      const hasDates = complete.filter((p) => Boolean(p.date)).length >= METRIC_ANOMALY_MIN_COMPLETE_POINTS;
      if (!hasDates && data.chart !== "line") continue;
      if (complete.length < METRIC_ANOMALY_MIN_COMPLETE_POINTS) continue;
      analyzedTimeSeries = true;
      const isTotal = TOTAL_LINE_LABEL_RE.test(line.label.trim());
      const sig = detectSeriesAnomaly(line.label, line.series, {
        isBreakdownLine: !isTotal,
      });
      if (sig) anomalies.push(sig);
    }
  } else if (data.series && data.series.length > 0) {
    const complete = data.series.filter((p) => !p.partial);
    const hasDates =
      complete.filter((p) => Boolean(p.date)).length >=
      METRIC_ANOMALY_MIN_COMPLETE_POINTS;
    if (hasDates) {
      analyzedTimeSeries = true;
      const sig = detectSeriesAnomaly(data.title || "Total", data.series, {
        isBreakdownLine: false,
      });
      if (sig) anomalies.push(sig);
    }
  }

  // Fallback for scalar / non-time-series widgets that report previousValue.
  if (!analyzedTimeSeries && typeof data.previousValue === "number" && Number.isFinite(data.previousValue)) {
    const prev = data.previousValue;
    const curr =
      typeof data.current === "number" && Number.isFinite(data.current)
        ? data.current
        : parseHeadlineNumeric(data.value);
    if (curr != null && prev >= 0 && curr >= 0) {
      const delta = curr - prev;
      const absDelta = Math.abs(delta);
      if (absDelta >= METRIC_ANOMALY_MIN_ABS_DELTA) {
        const pct =
          prev > 0 ? Math.round(((curr - prev) / prev) * 100) : 999;
        const label = data.title || "Value";
        if (
          delta > 0 &&
          ((prev >= 10 && pct >= 50) || (prev < 10 && curr >= 40))
        ) {
          const pctLabel = prev > 0 ? `+${pct}%` : "new surge";
          anomalies.push({
            series: label,
            direction: "spike",
            latest: roundMetricVal(curr),
            baseline: roundMetricVal(prev),
            pctChange: pct,
            summary: `${label} jumped ${formatMetricVal(prev)} -> ${formatMetricVal(curr)} (${pctLabel})`,
          });
        } else if (delta < 0 && prev >= 10 && pct <= -45) {
          anomalies.push({
            series: label,
            direction: "drop",
            latest: roundMetricVal(curr),
            baseline: roundMetricVal(prev),
            pctChange: pct,
            summary: `${label} dropped ${formatMetricVal(prev)} -> ${formatMetricVal(curr)} (${pct}%)`,
          });
        }
      }
    }
  }

  return anomalies
    .sort((a, b) => Math.abs(b.latest - b.baseline) - Math.abs(a.latest - a.baseline))
    .slice(0, 4);
};

/** Extract compact latest-vs-prior line snapshots for multi-line widgets. */
export const summarizeWidgetLines = (
  data: WidgetMetricData,
): WidgetLineSnapshot[] | undefined => {
  if (!data.lines || data.lines.length === 0) return undefined;
  const out: WidgetLineSnapshot[] = [];
  for (const line of data.lines.slice(0, 8)) {
    const complete = line.series.filter(
      (p) => !p.partial && typeof p.value === "number" && Number.isFinite(p.value),
    );
    const pts = complete.length > 0 ? complete : line.series;
    if (pts.length === 0) continue;
    const latest = pts[pts.length - 1].value;
    const prevIdx = pts.length >= 8 ? pts.length - 8 : pts.length >= 2 ? 0 : -1;
    const prev = prevIdx >= 0 ? pts[prevIdx].value : undefined;
    const delta = prev !== undefined ? formatCompactPctDelta(latest, prev) : undefined;
    out.push({
      label: line.label,
      value: roundMetricVal(latest),
      ...(prev !== undefined ? { prev: roundMetricVal(prev) } : {}),
      ...(delta ? { delta } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
};
