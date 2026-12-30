import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, Calendar, Code2, RefreshCw } from "lucide-react";
import { api } from "../api";
import { CodeBlock } from "./CodeBlock";
import {
  applyClientDateRange,
  computePercentDelta,
  computeYAxisScale,
  findHeadlineSeriesIndex,
  formatMetricValue,
  formatUnambiguousDateLabel,
  getAvailableClientRanges,
  inferLinkLabel,
  looksLikeTimeSeries,
  normalizeWidgetData,
  parseIsoDayUtcMs,
  parseWidgetBlock,
  shouldUseHorizontalBars,
  wrapChartLabel,
  type WidgetGoodDirection,
  type WidgetLineSeries,
  type WidgetMetricData,
  type WidgetRangeInput,
  type WidgetRangePreset,
  type WidgetSeriesPoint,
  type WidgetTableColumn,
  type WidgetTableRow,
} from "../lib/widgetSpec";

interface MetricWidgetProps {
  rawCode: string;
  projectId?: string;
}

interface CachedWidgetEntry {
  data: WidgetMetricData;
  storedAt: number;
}

// Client-side memory cache & in-flight deduplication so switching tabs or
// re-rendering never flashes loading skeletons or fires duplicate widget runs.
const widgetMemoryCache = new Map<string, CachedWidgetEntry>();
const inFlightWidgetRequests = new Map<string, Promise<WidgetMetricData>>();

const serializeRangeKey = (range?: WidgetRangeInput | null): string => {
  if (!range) return "";
  if (range.from || range.to) {
    return `custom:${range.from ?? ""}..${range.to ?? ""}`;
  }
  return range.preset ?? "";
};

const widgetCacheKey = (
  projectId: string | undefined,
  code: string,
  range?: WidgetRangeInput | null,
): string => `${projectId ?? ""}::${code}::${serializeRangeKey(range)}`;

const formatRelativeFetch = (ms: number): string => {
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  return `${Math.floor(mins / 60)}h ago`;
};

const deltaToneClass = (
  delta: string,
  goodDirection: WidgetGoodDirection = "up",
): string => {
  const trimmed = delta.trim();
  if (/^[+\-−]?0(?:\.0+)?%?$/.test(trimmed)) {
    return "bg-neutral-200/75 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400";
  }
  const isPositive = trimmed.startsWith("+") || /^up\b/i.test(trimmed);
  const isNegative =
    trimmed.startsWith("-") ||
    trimmed.startsWith("−") ||
    /^down\b/i.test(trimmed);
  if (!isPositive && !isNegative) {
    return "bg-neutral-200/75 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300";
  }
  const isGood = goodDirection === "down" ? isNegative : isPositive;
  return isGood
    ? "bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400"
    : "bg-red-500/12 text-red-600 dark:bg-red-500/15 dark:text-red-400";
};

const formatWithUnit = formatMetricValue;

const formatPct = (ratio: number): string => {
  const pct = ratio * 100;
  if (pct >= 99.95) return "100%";
  if (pct <= 0) return "0%";
  if (pct < 10) return `${pct.toFixed(1).replace(/\.0$/, "")}%`;
  return `${Math.round(pct)}%`;
};

const COMPACT_TABLE_LIMIT = 10;

const MonochromeHorizontalBars = ({
  series,
  unit,
  goodDirection = "up",
}: {
  series: WidgetSeriesPoint[];
  unit?: string | null;
  goodDirection?: WidgetGoodDirection;
}) => {
  const [expanded, setExpanded] = useState(false);
  const maxVal = Math.max(...series.map((s) => Math.max(0, s.value)), 1);
  const totalVal = series.reduce((sum, s) => sum + Math.max(0, s.value), 0);
  const visible = expanded ? series : series.slice(0, COMPACT_TABLE_LIMIT);
  const hiddenCount = Math.max(0, series.length - visible.length);

  return (
    <div className="space-y-1.5 pt-1" role="list" aria-label="Breakdown">
      {visible.map((pt, idx) => {
        const pctOfMax = Math.max(0, Math.min(100, (Math.max(0, pt.value) / maxVal) * 100));
        const share = totalVal > 0 ? pt.value / totalVal : null;
        return (
          <div
            key={`${pt.label}-${idx}`}
            role="listitem"
            className="grid grid-cols-[minmax(90px,150px)_1fr_auto] items-center gap-3 py-1"
          >
            <span
              className="text-xs font-medium text-neutral-800 dark:text-neutral-200 truncate"
              title={pt.label}
            >
              {pt.label}
            </span>
            <div className="h-2 w-full rounded-full bg-neutral-200/75 dark:bg-neutral-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-neutral-900 dark:bg-neutral-100 transition-all"
                style={{ width: `${Math.max(pctOfMax, pt.value > 0 ? 2 : 0)}%` }}
              />
            </div>
            <div className="flex items-center justify-end gap-1.5 font-mono tabular-nums whitespace-nowrap text-xs">
              <span className="font-medium text-neutral-950 dark:text-white">
                {formatWithUnit(pt.value, unit)}
              </span>
              {share != null && totalVal > 0 && (
                <span className="text-[11px] text-neutral-400 dark:text-neutral-500 w-9 text-right">
                  {formatPct(share)}
                </span>
              )}
              {pt.delta && (
                <span
                  className={`px-1 py-0.5 rounded text-[10px] leading-none ${deltaToneClass(pt.delta, goodDirection)}`}
                >
                  {pt.delta}
                </span>
              )}
            </div>
          </div>
        );
      })}
      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="pt-1 text-[11px] font-mono text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white transition-colors cursor-pointer"
        >
          Show all {series.length} (+{hiddenCount} more)
        </button>
      )}
      {expanded && series.length > COMPACT_TABLE_LIMIT && (
        <button
          type="button"
          onClick={() => setExpanded(false)}
          className="pt-1 text-[11px] font-mono text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white transition-colors cursor-pointer"
        >
          Show top {COMPACT_TABLE_LIMIT}
        </button>
      )}
    </div>
  );
};

const MonochromeTableWidget = ({
  columns,
  rows,
  goodDirection = "up",
}: {
  columns: WidgetTableColumn[];
  rows: WidgetTableRow[];
  goodDirection?: WidgetGoodDirection;
}) => {
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<"desc" | "asc">("desc");
  const [expanded, setExpanded] = useState(false);

  const maxByCol = useMemo(() => {
    const map = new Map<string, number>();
    for (const col of columns) {
      if (!col.bar) continue;
      let max = 0;
      for (const row of rows) {
        const val = row[col.key];
        if (typeof val === "number" && Number.isFinite(val) && val > max) {
          max = val;
        }
      }
      map.set(col.key, max);
    }
    return map;
  }, [columns, rows]);

  const sortedRows = useMemo(() => {
    if (!sortKey) return rows;
    const copy = [...rows];
    copy.sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      if (typeof av === "number" && typeof bv === "number") {
        return sortDir === "asc" ? av - bv : bv - av;
      }
      const cmp = String(av).localeCompare(String(bv), undefined, {
        numeric: true,
        sensitivity: "base",
      });
      return sortDir === "asc" ? cmp : -cmp;
    });
    return copy;
  }, [rows, sortKey, sortDir]);

  const visibleRows = expanded
    ? sortedRows
    : sortedRows.slice(0, COMPACT_TABLE_LIMIT);
  const hiddenCount = Math.max(0, sortedRows.length - visibleRows.length);

  const toggleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === "desc" ? "asc" : "desc"));
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
  };

  return (
    <div className="space-y-2 pt-0.5">
      <div className="overflow-x-auto -mx-1 px-1">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="border-b border-neutral-200 dark:border-neutral-800">
              {columns.map((col) => {
                const isSorted = sortKey === col.key;
                const alignRight = col.align === "right";
                return (
                  <th
                    key={col.key}
                    className={`py-1.5 font-mono text-[10px] uppercase tracking-wider font-medium text-neutral-400 dark:text-neutral-500 whitespace-nowrap ${
                      alignRight ? "text-right pl-3" : "text-left pr-3"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort(col.key)}
                      className={`inline-flex items-center gap-1 hover:text-neutral-900 dark:hover:text-neutral-200 transition-colors cursor-pointer ${
                        isSorted
                          ? "text-neutral-900 dark:text-neutral-100"
                          : ""
                      }`}
                    >
                      <span>{col.label}</span>
                      {isSorted && (
                        <span aria-hidden="true">
                          {sortDir === "desc" ? "↓" : "↑"}
                        </span>
                      )}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row, rowIdx) => (
              <tr
                key={rowIdx}
                className="border-b border-neutral-100 dark:border-neutral-800/70 last:border-b-0"
              >
                {columns.map((col, colIdx) => {
                  const val = row[col.key];
                  const alignRight = col.align === "right";
                  const isDeltaCol =
                    col.key.toLowerCase() === "delta" ||
                    col.key.toLowerCase() === "change";
                  const barMax = col.bar ? (maxByCol.get(col.key) ?? 0) : 0;
                  const barPct =
                    col.bar &&
                    typeof val === "number" &&
                    Number.isFinite(val) &&
                    barMax > 0
                      ? Math.max(0, Math.min(100, (val / barMax) * 100))
                      : 0;

                  const formatted =
                    val == null
                      ? "—"
                      : typeof val === "number"
                        ? formatWithUnit(val, col.unit)
                        : typeof val === "boolean"
                          ? val
                            ? "Yes"
                            : "No"
                          : val;

                  return (
                    <td
                      key={col.key}
                      className={`py-2 whitespace-nowrap ${
                        alignRight
                          ? "text-right pl-3 font-mono tabular-nums text-neutral-900 dark:text-neutral-100"
                          : colIdx === 0
                            ? "text-left pr-3 font-medium text-neutral-900 dark:text-neutral-100 max-w-[200px] truncate"
                            : "text-left pr-3 text-neutral-600 dark:text-neutral-300"
                      }`}
                    >
                      {isDeltaCol && typeof val === "string" && val.trim() ? (
                        <span
                          className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono leading-none tabular-nums ${deltaToneClass(val, goodDirection)}`}
                        >
                          {val}
                        </span>
                      ) : col.bar && barMax > 0 && typeof val === "number" ? (
                        <div className="inline-flex items-center justify-end gap-2 min-w-[96px]">
                          <div className="w-14 h-1.5 rounded-full bg-neutral-200/80 dark:bg-neutral-800 overflow-hidden shrink-0">
                            <div
                              className="h-full rounded-full bg-neutral-900 dark:bg-neutral-100"
                              style={{
                                width: `${Math.max(barPct, val > 0 ? 4 : 0)}%`,
                              }}
                            />
                          </div>
                          <span>{formatted}</span>
                        </div>
                      ) : (
                        formatted
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="text-[11px] font-mono text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white transition-colors cursor-pointer"
        >
          Show all {sortedRows.length} rows (+{hiddenCount} more)
        </button>
      )}
      {expanded && sortedRows.length > COMPACT_TABLE_LIMIT && (
        <button
          type="button"
          onClick={() => setExpanded(false)}
          className="text-[11px] font-mono text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white transition-colors cursor-pointer"
        >
          Show top {COMPACT_TABLE_LIMIT}
        </button>
      )}
    </div>
  );
};

const MonochromeProgressChart = ({ data }: { data: WidgetMetricData }) => {
  const fromSeries =
    data.current == null && data.target == null && data.series && data.series.length >= 2;
  const currentVal = fromSeries ? data.series![0].value : (data.current ?? 0);
  const targetVal = fromSeries ? data.series![1].value : (data.target ?? 0);
  const currentLabel = fromSeries ? data.series![0].label : "Current";
  const targetLabel =
    data.targetLabel ?? (fromSeries ? data.series![1].label : "Target");

  if (!Number.isFinite(targetVal) || targetVal <= 0) return null;

  const rawRatio = Math.max(0, currentVal / targetVal);
  const clampedPct = Math.min(100, rawRatio * 100);
  const remaining = Math.max(0, targetVal - currentVal);
  const reached = currentVal >= targetVal;

  return (
    <div className="space-y-2 pt-1">
      <div
        className="relative h-2.5 w-full rounded-full bg-neutral-200/80 dark:bg-neutral-800 overflow-hidden"
        role="progressbar"
        aria-valuenow={Math.round(clampedPct)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${currentLabel} vs ${targetLabel}`}
      >
        <div
          className="h-full rounded-full bg-neutral-950 dark:bg-white transition-all duration-300"
          style={{ width: `${Math.max(clampedPct, currentVal > 0 ? 2 : 0)}%` }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-1/4 w-px bg-white/35 dark:bg-black/35"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-white/35 dark:bg-black/35"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-3/4 w-px bg-white/35 dark:bg-black/35"
        />
      </div>

      <div className="flex items-center justify-between gap-3 text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
        <span>
          <span className="text-neutral-900 dark:text-neutral-100 font-medium">
            {Math.round(rawRatio * 100)}%
          </span>{" "}
          of {targetLabel.toLowerCase()}
        </span>
        <span>
          {reached
            ? `${targetLabel} reached`
            : `${formatWithUnit(remaining, data.unit)} left`}
        </span>
      </div>
    </div>
  );
};

const FUNNEL_STAGE_FILLS = [
  "bg-neutral-950 dark:bg-white",
  "bg-neutral-800 dark:bg-neutral-200",
  "bg-neutral-600 dark:bg-neutral-400",
  "bg-neutral-500 dark:bg-neutral-500",
  "bg-neutral-400 dark:bg-neutral-600",
];

const MonochromeFunnelChart = ({
  series,
  unit,
  goodDirection = "up",
}: {
  series: WidgetSeriesPoint[];
  unit?: string | null;
  goodDirection?: WidgetGoodDirection;
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const topVal = Math.max(series[0]?.value ?? 0, 1);
  const hasStageDeltas = series.some((s) => Boolean(s.delta));
  const rowGridClass = hasStageDeltas
    ? "grid-cols-[minmax(84px,120px)_1fr_minmax(118px,158px)]"
    : "grid-cols-[minmax(88px,120px)_1fr_minmax(88px,104px)]";

  // Proportional funnel widths in [6%, 100%] so steep conversion necks (e.g. 3.7%)
  // remain crisp, readable funnel spouts rather than vanishing to a hairline.
  const widths = series.map((pt, idx) => {
    if (idx === 0) return 100;
    if (pt.value <= 0) return 4;
    const linearPct = (pt.value / topVal) * 100;
    return Math.min(100, Math.max(6, linearPct));
  });

  return (
    <div className="space-y-0 pt-1" role="img" aria-label="Conversion funnel">
      {series.map((stage, i) => {
        const w = widths[i];
        const topRatio = stage.value / topVal;
        const prev = i > 0 ? series[i - 1] : null;
        const stepRatio = prev && prev.value > 0 ? stage.value / prev.value : null;
        const prevW = i > 0 ? widths[i - 1] : 100;
        const isHovered = hoverIdx === i;
        const fillClass =
          FUNNEL_STAGE_FILLS[Math.min(i, FUNNEL_STAGE_FILLS.length - 1)];

        const leftA = (100 - prevW) / 2;
        const rightA = (100 + prevW) / 2;
        const leftB = (100 - w) / 2;
        const rightB = (100 + w) / 2;

        return (
          <div key={`${stage.label}-${i}`}>
            {i > 0 && (
              <div className={`grid ${rowGridClass} items-center gap-3`}>
                <div />
                <svg
                  viewBox="0 0 100 18"
                  preserveAspectRatio="none"
                  className="w-full h-[18px] block"
                  aria-hidden="true"
                >
                  <polygon
                    points={`${leftA},0 ${rightA},0 ${rightB},18 ${leftB},18`}
                    className="fill-neutral-950/[0.08] dark:fill-white/[0.09]"
                  />
                </svg>
                <div className="text-right text-[10px] font-mono text-neutral-400 dark:text-neutral-500 tabular-nums">
                  {stepRatio != null ? `↓ ${formatPct(stepRatio)}` : ""}
                </div>
              </div>
            )}

            <div
              onMouseEnter={() => setHoverIdx(i)}
              onMouseLeave={() => setHoverIdx(null)}
              className={`grid ${rowGridClass} items-center gap-3 rounded-lg py-0.5 transition-colors ${
                isHovered ? "bg-neutral-200/40 dark:bg-neutral-800/40" : ""
              }`}
            >
              <span className="text-xs text-neutral-700 dark:text-neutral-300 truncate font-medium">
                {stage.label}
              </span>

              <div className="w-full flex items-center justify-center">
                <div
                  className={`h-7 rounded-md transition-all ${fillClass} ${
                    isHovered ? "opacity-100 scale-[1.01]" : "opacity-90"
                  }`}
                  style={{ width: `${w}%` }}
                />
              </div>

              <div className="flex items-center justify-end gap-1.5 font-mono tabular-nums leading-tight whitespace-nowrap">
                <span className="text-xs font-medium text-neutral-950 dark:text-white">
                  {formatWithUnit(stage.value, unit)}
                </span>
                <span className="text-[11px] text-neutral-400 dark:text-neutral-500">
                  {formatPct(topRatio)}
                </span>
                {stage.delta && (
                  <span
                    className={`px-1 py-0.5 rounded text-[10px] leading-none ${deltaToneClass(stage.delta, goodDirection)}`}
                  >
                    {stage.delta}
                  </span>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};

const MonochromeSvgChart = ({
  series,
  chart,
  unit,
  headlineValue,
  goodDirection = "up",
}: {
  series: WidgetSeriesPoint[];
  chart: "line" | "bar";
  unit?: string | null;
  headlineValue: string;
  goodDirection?: WidgetGoodDirection;
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const values = series.map((s) => s.value);
  const scale = computeYAxisScale(values);
  const minVal = scale.min;
  const maxVal = scale.max;
  const span = Math.max(maxVal - minVal, 1e-9);

  const formattedTicks = scale.ticks.map((t) => formatWithUnit(t, unit));
  const maxTickChars = Math.max(...formattedTicks.map((s) => s.length), 1);

  const width = 560;
  const height = 132;
  const padLeft = Math.max(30, Math.min(64, maxTickChars * 6.5 + 12));
  const padRight = 18;
  const padTop = chart === "bar" ? 20 : 12;
  const padBottom = 22;
  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;

  const yFor = (v: number) => padTop + innerH - ((v - minVal) / span) * innerH;
  const baselineY = yFor(Math.max(0, minVal));

  const isTimeSeries = looksLikeTimeSeries(chart, series);
  const headlineIdx = isTimeSeries
    ? findHeadlineSeriesIndex(headlineValue, series)
    : -1;

  const hovered = hoverIdx != null ? series[hoverIdx] : null;
  const hoverDelta =
    hovered?.delta ??
    (isTimeSeries && hoverIdx != null && hoverIdx > 0 && hovered
      ? computePercentDelta(hovered.value, series[hoverIdx - 1].value)
      : null);

  const renderYAxis = () => (
    <>
      {scale.ticks.map((tick, idx) => {
        const y = yFor(tick);
        const isBaseline = tick === 0 || (minVal < 0 && tick === minVal);
        return (
          <g key={`y-tick-${tick}-${idx}`}>
            <line
              x1={padLeft}
              y1={y}
              x2={width - padRight}
              y2={y}
              className={
                isBaseline
                  ? "stroke-neutral-200 dark:stroke-neutral-800"
                  : "stroke-neutral-200/70 dark:stroke-neutral-800/80"
              }
              strokeDasharray={isBaseline ? undefined : "3 3"}
              strokeWidth="1"
            />
            <text
              x={padLeft - 8}
              y={y}
              textAnchor="end"
              dominantBaseline="middle"
              className="fill-neutral-400 dark:fill-neutral-500 text-[10px] font-mono tabular-nums"
            >
              {formattedTicks[idx]}
            </text>
          </g>
        );
      })}
    </>
  );

  const renderHoverPill = (anchorX: number) => {
    if (!hovered) return null;
    const rawPct = (anchorX / width) * 100;
    const clampedPct = Math.max(16, Math.min(84, rawPct));
    return (
      <div
        className="pointer-events-none absolute -top-2 z-10 -translate-x-1/2 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border border-neutral-200 dark:border-neutral-700 bg-white/95 dark:bg-[#171717]/95 shadow-sm whitespace-nowrap"
        style={{ left: `${clampedPct}%` }}
      >
        <span className="text-[10.5px] font-mono text-neutral-500 dark:text-neutral-400">
          {hovered.label}
        </span>
        <span className="text-[11px] font-mono font-semibold text-neutral-950 dark:text-white tabular-nums">
          {formatWithUnit(hovered.value, unit)}
        </span>
        {hovered.partial && (
          <span className="text-[10px] font-mono text-neutral-400 dark:text-neutral-500">
            so far
          </span>
        )}
        {hoverDelta && (
          <span
            className={`px-1 py-0.5 rounded text-[10px] font-mono leading-none tabular-nums ${deltaToneClass(hoverDelta, goodDirection)}`}
          >
            {hoverDelta}
          </span>
        )}
      </div>
    );
  };

  if (chart === "bar") {
    // Distribute bars evenly across the full plot width so category labels never collide
    const slotW = innerW / Math.max(series.length, 1);
    const barW = Math.min(44, Math.max(2, Math.min(slotW * 0.68, slotW - 1.5)));
    const barCenterX = (i: number) => padLeft + (i + 0.5) * slotW;

    const maxCharsPerLine = Math.max(6, Math.floor((slotW - 10) / 6.3));
    const wrappedLabels =
      series.length <= 8
        ? series.map((pt) => wrapChartLabel(pt.label, maxCharsPerLine))
        : series.map((pt) => [pt.label]);
    const hasTwoLineLabels =
      series.length <= 8 && wrappedLabels.some((lines) => lines.length > 1);
    const barPadBottom = hasTwoLineLabels ? 34 : padBottom;
    const barHeight = height + (barPadBottom - padBottom);
    const barInnerH = barHeight - padTop - barPadBottom;
    const barYFor = (v: number) =>
      padTop + barInnerH - ((v - minVal) / span) * barInnerH;
    const barBaselineY = barYFor(Math.max(0, minVal));

    const maxLabelChars = Math.max(...series.map((s) => s.label.length), 1);
    const minLabelSpacing = Math.max(44, maxLabelChars * 6.3 + 12);
    const maxVisibleLabels = Math.max(2, Math.floor(innerW / minLabelSpacing) + 1);
    const labelStep =
      series.length <= maxVisibleLabels
        ? 1
        : Math.ceil((series.length - 1) / (maxVisibleLabels - 1));

    return (
      <div className="relative pt-1">
        {hoverIdx != null && renderHoverPill(barCenterX(hoverIdx))}
        <svg
          viewBox={`0 0 ${width} ${barHeight}`}
          className={`w-full ${hasTwoLineLabels ? "h-36" : "h-32"} overflow-visible select-none`}
          role="img"
          aria-label="Metric bar chart"
        >
          {scale.ticks.map((tick, idx) => {
            const y = barYFor(tick);
            const isBaseline = tick === 0 || (minVal < 0 && tick === minVal);
            return (
              <g key={`bar-y-tick-${tick}-${idx}`}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  className={
                    isBaseline
                      ? "stroke-neutral-200 dark:stroke-neutral-800"
                      : "stroke-neutral-200/70 dark:stroke-neutral-800/80"
                  }
                  strokeDasharray={isBaseline ? undefined : "3 3"}
                  strokeWidth="1"
                />
                <text
                  x={padLeft - 8}
                  y={y}
                  textAnchor="end"
                  dominantBaseline="middle"
                  className="fill-neutral-400 dark:fill-neutral-500 text-[10px] font-mono tabular-nums"
                >
                  {formattedTicks[idx]}
                </text>
              </g>
            );
          })}
          {series.map((pt, i) => {
            const cx = barCenterX(i);
            const bx = cx - barW / 2;
            const valY = barYFor(pt.value);
            const isNegative = pt.value < 0;
            const by = isNegative ? barBaselineY : valY;
            const bh = Math.max(pt.value === 0 ? 1.5 : 3, Math.abs(barBaselineY - valY));
            const isHover = hoverIdx === i;
            const showXLabel =
              series.length <= 8 ||
              i === 0 ||
              i === series.length - 1 ||
              (i % labelStep === 0 &&
                cx - barCenterX(0) >= minLabelSpacing * 0.7 &&
                barCenterX(series.length - 1) - cx >= minLabelSpacing * 0.7);
            const lines = wrappedLabels[i];

            return (
              <g
                key={`${pt.label}-${i}`}
                onMouseEnter={() => setHoverIdx(i)}
                onMouseLeave={() => setHoverIdx(null)}
                className="cursor-pointer"
              >
                <rect
                  x={padLeft + i * slotW}
                  y={padTop}
                  width={slotW}
                  height={barInnerH + barPadBottom}
                  fill="transparent"
                />
                <rect
                  x={bx}
                  y={by}
                  width={barW}
                  height={bh}
                  rx={Math.min(3.5, barW / 2)}
                  className={
                    pt.partial
                      ? isHover
                        ? "fill-neutral-500 dark:fill-neutral-400 transition-colors"
                        : "fill-neutral-400/75 dark:fill-neutral-500/75 transition-colors"
                      : isHover
                        ? "fill-neutral-950 dark:fill-white transition-colors"
                        : "fill-neutral-800/80 dark:fill-neutral-200/80 transition-colors"
                  }
                />
                {series.length <= 6 && (
                  <text
                    x={cx}
                    y={isNegative ? by + bh + 11 : by - 5}
                    textAnchor="middle"
                    className="fill-neutral-500 dark:fill-neutral-400 text-[10px] font-mono tabular-nums"
                  >
                    {formatWithUnit(pt.value, unit)}
                  </text>
                )}
                {showXLabel && (
                  <text
                    x={cx}
                    y={barHeight - (hasTwoLineLabels ? 16 : 4)}
                    textAnchor="middle"
                    className={
                      isHover
                        ? "fill-neutral-900 dark:fill-neutral-100 text-[10px] font-mono"
                        : "fill-neutral-400 dark:fill-neutral-500 text-[10px] font-mono"
                    }
                  >
                    {lines.map((line, lIdx) => (
                      <tspan
                        key={lIdx}
                        x={cx}
                        dy={lIdx === 0 ? 0 : 12}
                      >
                        {line}
                      </tspan>
                    ))}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    );
  }

  // Line chart (zero-based Y-axis, clean ticks, subtle points, non-noisy labels)
  const xFor = (i: number) =>
    series.length === 1
      ? padLeft + innerW / 2
      : padLeft + (i / (series.length - 1)) * innerW;

  const hasPartialTail =
    series.length >= 2 && series[series.length - 1].partial === true;
  const solidSeries = hasPartialTail ? series.slice(0, -1) : series;
  const pointsAttr = solidSeries
    .map((pt, i) => `${xFor(i)},${yFor(pt.value)}`)
    .join(" ");
  const areaPath = `M ${xFor(0)},${baselineY} L ${solidSeries
    .map((pt, i) => `${xFor(i)},${yFor(pt.value)}`)
    .join(" L ")} L ${xFor(solidSeries.length - 1)},${baselineY} Z`;

  const maxLabelChars = Math.max(...series.map((s) => s.label.length), 1);
  const minLabelSpacing = Math.max(44, maxLabelChars * 6.5 + 14);
  const maxVisibleLabels = Math.max(2, Math.floor(innerW / minLabelSpacing) + 1);
  const labelStep =
    series.length <= maxVisibleLabels
      ? 1
      : Math.ceil((series.length - 1) / (maxVisibleLabels - 1));
  const shouldShowXLabel = (i: number): boolean => {
    if (series.length <= 1) return true;
    if (i === 0 || i === series.length - 1) return true;
    if (i % labelStep !== 0) return false;
    // Edge labels are start/end-anchored so they extend their full width inward
    return (
      xFor(i) - xFor(0) >= minLabelSpacing * 1.15 &&
      xFor(series.length - 1) - xFor(i) >= minLabelSpacing * 1.15
    );
  };

  const showDots = series.length <= 16;

  return (
    <div className="relative pt-1">
      {hoverIdx != null && renderHoverPill(xFor(hoverIdx))}
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-32 overflow-visible select-none"
        role="img"
        aria-label="Metric line chart"
      >
        {renderYAxis()}
        <path
          d={areaPath}
          className="fill-neutral-950/[0.05] dark:fill-white/[0.06]"
        />
        <polyline
          fill="none"
          points={pointsAttr}
          className="stroke-neutral-950 dark:stroke-white"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {hasPartialTail && (
          <line
            x1={xFor(series.length - 2)}
            y1={yFor(series[series.length - 2].value)}
            x2={xFor(series.length - 1)}
            y2={yFor(series[series.length - 1].value)}
            className="stroke-neutral-400 dark:stroke-neutral-500"
            strokeWidth="2"
            strokeDasharray="3 3"
            strokeLinecap="round"
          />
        )}
        {hoverIdx != null && series[hoverIdx] && (
          <line
            x1={xFor(hoverIdx)}
            y1={padTop}
            x2={xFor(hoverIdx)}
            y2={padTop + innerH}
            className="stroke-neutral-400 dark:stroke-neutral-600"
            strokeWidth="1"
            strokeDasharray="2 2"
          />
        )}
        {series.map((pt, i) => {
          const cx = xFor(i);
          const cy = yFor(pt.value);
          const isHover = hoverIdx === i;
          const isHeadline = hoverIdx == null && i === headlineIdx;
          const showDot = showDots || isHover || isHeadline;
          const leftEdge =
            series.length <= 1
              ? padLeft
              : i === 0
                ? padLeft
                : (xFor(i - 1) + cx) / 2;
          const rightEdge =
            series.length <= 1
              ? width - padRight
              : i === series.length - 1
                ? width - padRight
                : (cx + xFor(i + 1)) / 2;

          return (
            <g key={`${pt.label}-${i}`}>
              {showDot && (
                <circle
                  cx={cx}
                  cy={cy}
                  r={isHover ? 4.5 : pt.partial ? 3 : isHeadline ? 3.5 : 2.5}
                  className={
                    pt.partial
                      ? "fill-white dark:fill-[#111111] stroke-neutral-950 dark:stroke-white"
                      : isHover || isHeadline
                        ? "fill-neutral-950 dark:fill-white stroke-white dark:stroke-[#111111]"
                        : "fill-neutral-950 dark:fill-white"
                  }
                  strokeWidth={pt.partial ? 1.5 : isHover ? 2 : isHeadline ? 1.5 : 0}
                />
              )}
              {shouldShowXLabel(i) && (
                <text
                  x={cx}
                  y={height - 4}
                  textAnchor={
                    series.length > 1 && i === 0
                      ? "start"
                      : series.length > 1 && i === series.length - 1
                        ? "end"
                        : "middle"
                  }
                  className={
                    isHover
                      ? "fill-neutral-900 dark:fill-neutral-100 text-[10px] font-mono"
                      : "fill-neutral-400 dark:fill-neutral-500 text-[10px] font-mono"
                  }
                >
                  {pt.label}
                </text>
              )}
              <rect
                x={leftEdge}
                y={0}
                width={Math.max(1, rightEdge - leftEdge)}
                height={height}
                fill="transparent"
                className="cursor-pointer"
                onMouseEnter={() => setHoverIdx(i)}
                onMouseLeave={() => setHoverIdx(null)}
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
};

interface LinePaletteEntry {
  strokeClass: string;
  dotClass: string;
  swatchClass: string;
  borderClass: string;
  hex?: string;
}

const NAMED_LINE_PALETTE: Record<string, LinePaletteEntry> = {
  neutral: {
    strokeClass: "stroke-neutral-950 dark:stroke-white",
    dotClass: "fill-neutral-950 dark:fill-white",
    swatchClass: "bg-neutral-950 dark:bg-white",
    borderClass: "border-neutral-950 dark:border-white",
  },
  blue: {
    strokeClass: "stroke-blue-600 dark:stroke-blue-400",
    dotClass: "fill-blue-600 dark:fill-blue-400",
    swatchClass: "bg-blue-600 dark:bg-blue-400",
    borderClass: "border-blue-600 dark:border-blue-400",
  },
  emerald: {
    strokeClass: "stroke-emerald-600 dark:stroke-emerald-400",
    dotClass: "fill-emerald-600 dark:fill-emerald-400",
    swatchClass: "bg-emerald-600 dark:bg-emerald-400",
    borderClass: "border-emerald-600 dark:border-emerald-400",
  },
  amber: {
    strokeClass: "stroke-amber-600 dark:stroke-amber-400",
    dotClass: "fill-amber-600 dark:fill-amber-400",
    swatchClass: "bg-amber-600 dark:bg-amber-400",
    borderClass: "border-amber-600 dark:border-amber-400",
  },
  violet: {
    strokeClass: "stroke-violet-600 dark:stroke-violet-400",
    dotClass: "fill-violet-600 dark:fill-violet-400",
    swatchClass: "bg-violet-600 dark:bg-violet-400",
    borderClass: "border-violet-600 dark:border-violet-400",
  },
  rose: {
    strokeClass: "stroke-rose-600 dark:stroke-rose-400",
    dotClass: "fill-rose-600 dark:fill-rose-400",
    swatchClass: "bg-rose-600 dark:bg-rose-400",
    borderClass: "border-rose-600 dark:border-rose-400",
  },
  cyan: {
    strokeClass: "stroke-cyan-600 dark:stroke-cyan-400",
    dotClass: "fill-cyan-600 dark:fill-cyan-400",
    swatchClass: "bg-cyan-600 dark:bg-cyan-400",
    borderClass: "border-cyan-600 dark:border-cyan-400",
  },
  orange: {
    strokeClass: "stroke-orange-600 dark:stroke-orange-400",
    dotClass: "fill-orange-600 dark:fill-orange-400",
    swatchClass: "bg-orange-600 dark:bg-orange-400",
    borderClass: "border-orange-600 dark:border-orange-400",
  },
};

const DEFAULT_LINE_COLOR_ORDER = [
  "neutral",
  "blue",
  "emerald",
  "amber",
  "violet",
  "rose",
  "cyan",
  "orange",
] as const;

const resolveLinePalette = (
  color: string | null | undefined,
  idx: number,
): LinePaletteEntry => {
  if (color) {
    if (color.startsWith("#")) {
      return {
        strokeClass: "",
        dotClass: "",
        swatchClass: "",
        borderClass: "",
        hex: color,
      };
    }
    const named = NAMED_LINE_PALETTE[color.toLowerCase()];
    if (named) return named;
  }
  const fallbackKey =
    DEFAULT_LINE_COLOR_ORDER[idx % DEFAULT_LINE_COLOR_ORDER.length];
  return NAMED_LINE_PALETTE[fallbackKey];
};

const MultiLineSvgChart = ({
  lines,
  unit,
  goodDirection = "up",
}: {
  lines: WidgetLineSeries[];
  unit?: string | null;
  goodDirection?: WidgetGoodDirection;
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [hoverLineIdx, setHoverLineIdx] = useState<number | null>(null);
  const [hiddenLines, setHiddenLines] = useState<Set<number>>(() => new Set());

  const linesKey = useMemo(
    () => lines.map((l) => `${l.label}:${l.series.length}`).join("|"),
    [lines],
  );
  useEffect(() => {
    setHiddenLines(new Set());
    setHoverIdx(null);
    setHoverLineIdx(null);
  }, [linesKey]);

  const toggleLine = (idx: number) => {
    setHiddenLines((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) {
        next.delete(idx);
      } else {
        if (next.size >= lines.length - 1) {
          // Never hide every line; reset all visible instead
          return new Set();
        }
        next.add(idx);
      }
      return next;
    });
  };

  const { xSlots, linePointMaps } = useMemo(() => {
    const hasAnyDate = lines.some((l) => l.series.some((pt) => Boolean(pt.date)));
    const slotMap = new Map<
      string,
      { key: string; label: string; date?: string | null; partial: boolean }
    >();
    const order: string[] = [];
    const maps: Array<Map<string, WidgetSeriesPoint>> = [];

    for (const line of lines) {
      const ptMap = new Map<string, WidgetSeriesPoint>();
      for (const pt of line.series) {
        const key = hasAnyDate && pt.date ? pt.date : pt.label;
        ptMap.set(key, pt);
        const existing = slotMap.get(key);
        if (existing) {
          if (pt.partial) existing.partial = true;
        } else {
          order.push(key);
          slotMap.set(key, {
            key,
            label: pt.label,
            date: pt.date ?? null,
            partial: pt.partial === true,
          });
        }
      }
      maps.push(ptMap);
    }

    if (hasAnyDate) {
      order.sort();
    }

    return {
      xSlots: order.map((k) => slotMap.get(k)!),
      linePointMaps: maps,
    };
  }, [lines]);

  const visibleIndices = useMemo(
    () => lines.map((_, i) => i).filter((i) => !hiddenLines.has(i)),
    [lines, hiddenLines],
  );

  const visibleValues = useMemo(() => {
    const vals: number[] = [];
    for (const idx of visibleIndices) {
      for (const pt of lines[idx].series) {
        vals.push(pt.value);
      }
    }
    return vals;
  }, [lines, visibleIndices]);

  if (xSlots.length === 0) return null;

  const scale = computeYAxisScale(visibleValues);
  const minVal = scale.min;
  const maxVal = scale.max;
  const span = Math.max(maxVal - minVal, 1e-9);

  const formattedTicks = scale.ticks.map((t) => formatWithUnit(t, unit));
  const maxTickChars = Math.max(...formattedTicks.map((s) => s.length), 1);

  const width = 560;
  const height = 140;
  const padLeft = Math.max(30, Math.min(64, maxTickChars * 6.5 + 12));
  const padRight = 18;
  const padTop = 12;
  const padBottom = 22;
  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;

  const yFor = (v: number) => padTop + innerH - ((v - minVal) / span) * innerH;
  const xFor = (i: number) =>
    xSlots.length === 1
      ? padLeft + innerW / 2
      : padLeft + (i / (xSlots.length - 1)) * innerW;

  const maxLabelChars = Math.max(...xSlots.map((s) => s.label.length), 1);
  const minLabelSpacing = Math.max(44, maxLabelChars * 6.5 + 14);
  const maxVisibleLabels = Math.max(2, Math.floor(innerW / minLabelSpacing) + 1);
  const labelStep =
    xSlots.length <= maxVisibleLabels
      ? 1
      : Math.ceil((xSlots.length - 1) / (maxVisibleLabels - 1));
  const shouldShowXLabel = (i: number): boolean => {
    if (xSlots.length <= 1) return true;
    if (i === 0 || i === xSlots.length - 1) return true;
    if (i % labelStep !== 0) return false;
    return (
      xFor(i) - xFor(0) >= minLabelSpacing * 1.15 &&
      xFor(xSlots.length - 1) - xFor(i) >= minLabelSpacing * 1.15
    );
  };

  const showDots = xSlots.length <= 16;
  const hoveredSlot = hoverIdx != null ? xSlots[hoverIdx] : null;
  const tooltipLeftPct =
    hoverIdx != null
      ? Math.max(18, Math.min(82, (xFor(hoverIdx) / width) * 100))
      : 50;

  return (
    <div className="space-y-2">
      <div className="relative pt-1">
        {hoveredSlot && hoverIdx != null && (
          <div
            className="pointer-events-none absolute -top-2 z-20 -translate-x-1/2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white/95 dark:bg-[#171717]/95 shadow-sm px-2.5 py-1.5 min-w-[136px] max-w-[250px] space-y-1"
            style={{ left: `${tooltipLeftPct}%` }}
          >
            <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-neutral-500 dark:text-neutral-400">
              <span>{hoveredSlot.label}</span>
              {hoveredSlot.partial && <span>so far</span>}
            </div>
            <div className="space-y-0.5">
              {visibleIndices.map((lIdx) => {
                const line = lines[lIdx];
                const pt = linePointMaps[lIdx].get(hoveredSlot.key);
                if (!pt) return null;
                const palette = resolveLinePalette(line.color, lIdx);
                return (
                  <div
                    key={`${line.label}-${lIdx}`}
                    className="flex items-center justify-between gap-3 text-[11px] font-mono leading-tight"
                  >
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${palette.swatchClass}`}
                        style={
                          palette.hex
                            ? { backgroundColor: palette.hex }
                            : undefined
                        }
                      />
                      <span className="truncate text-neutral-700 dark:text-neutral-300">
                        {line.label}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-1 shrink-0 tabular-nums font-semibold text-neutral-950 dark:text-white">
                      {formatWithUnit(pt.value, unit)}
                      {pt.delta && (
                        <span
                          className={`px-1 py-0.5 rounded text-[9.5px] font-normal leading-none ${deltaToneClass(pt.delta, goodDirection)}`}
                        >
                          {pt.delta}
                        </span>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-36 overflow-visible select-none"
          role="img"
          aria-label="Multi-series metric line chart"
        >
          {scale.ticks.map((tick, idx) => {
            const y = yFor(tick);
            const isBaseline = tick === 0 || (minVal < 0 && tick === minVal);
            return (
              <g key={`ml-y-tick-${tick}-${idx}`}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  className={
                    isBaseline
                      ? "stroke-neutral-200 dark:stroke-neutral-800"
                      : "stroke-neutral-200/70 dark:stroke-neutral-800/80"
                  }
                  strokeDasharray={isBaseline ? undefined : "3 3"}
                  strokeWidth="1"
                />
                <text
                  x={padLeft - 8}
                  y={y}
                  textAnchor="end"
                  dominantBaseline="middle"
                  className="fill-neutral-400 dark:fill-neutral-500 text-[10px] font-mono tabular-nums"
                >
                  {formattedTicks[idx]}
                </text>
              </g>
            );
          })}

          {hoverIdx != null && (
            <line
              x1={xFor(hoverIdx)}
              y1={padTop}
              x2={xFor(hoverIdx)}
              y2={padTop + innerH}
              className="stroke-neutral-400 dark:stroke-neutral-600"
              strokeWidth="1"
              strokeDasharray="2 2"
            />
          )}

          {visibleIndices.map((lIdx) => {
            const line = lines[lIdx];
            const palette = resolveLinePalette(line.color, lIdx);
            const ptMap = linePointMaps[lIdx];
            const isEmphasized = hoverLineIdx === lIdx;
            const isDimmed = hoverLineIdx != null && hoverLineIdx !== lIdx;
            const strokeOpacity = isDimmed ? 0.2 : 1;
            const strokeWidth = isEmphasized ? 2.5 : 1.9;

            // Collect present slots for this line in xSlots order
            const present: Array<{ slotIdx: number; pt: WidgetSeriesPoint }> = [];
            for (let sIdx = 0; sIdx < xSlots.length; sIdx++) {
              const pt = ptMap.get(xSlots[sIdx].key);
              if (pt) present.push({ slotIdx: sIdx, pt });
            }
            if (present.length === 0) return null;

            const hasPartialTail =
              present.length >= 2 && present[present.length - 1].pt.partial === true;
            const solidPresent = hasPartialTail ? present.slice(0, -1) : present;

            // Split into contiguous runs (gap in xSlots breaks the polyline)
            const runs: Array<Array<{ slotIdx: number; pt: WidgetSeriesPoint }>> = [];
            for (const item of solidPresent) {
              const prevRun = runs[runs.length - 1];
              if (
                prevRun &&
                prevRun[prevRun.length - 1].slotIdx === item.slotIdx - 1
              ) {
                prevRun.push(item);
              } else {
                runs.push([item]);
              }
            }

            const dashAttr = line.dashed ? "5 3" : undefined;
            const strokeStyle = palette.hex
              ? { stroke: palette.hex, opacity: strokeOpacity }
              : { opacity: strokeOpacity };

            return (
              <g key={`ml-series-${line.label}-${lIdx}`}>
                {runs.map((run, rIdx) =>
                  run.length >= 2 ? (
                    <polyline
                      key={`run-${rIdx}`}
                      fill="none"
                      points={run
                        .map((item) => `${xFor(item.slotIdx)},${yFor(item.pt.value)}`)
                        .join(" ")}
                      className={`${palette.strokeClass} transition-opacity`}
                      style={strokeStyle}
                      strokeWidth={strokeWidth}
                      strokeDasharray={dashAttr}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  ) : null,
                )}
                {hasPartialTail && (
                  <line
                    x1={xFor(present[present.length - 2].slotIdx)}
                    y1={yFor(present[present.length - 2].pt.value)}
                    x2={xFor(present[present.length - 1].slotIdx)}
                    y2={yFor(present[present.length - 1].pt.value)}
                    className={`${palette.strokeClass} transition-opacity`}
                    style={
                      palette.hex
                        ? { stroke: palette.hex, opacity: strokeOpacity * 0.6 }
                        : { opacity: strokeOpacity * 0.6 }
                    }
                    strokeWidth={strokeWidth}
                    strokeDasharray="3 3"
                    strokeLinecap="round"
                  />
                )}
                {present.map(({ slotIdx, pt }) => {
                  const isHover = hoverIdx === slotIdx;
                  const isSinglePoint = present.length === 1;
                  if (!showDots && !isHover && !isSinglePoint) return null;
                  const cx = xFor(slotIdx);
                  const cy = yFor(pt.value);
                  return (
                    <circle
                      key={`dot-${slotIdx}`}
                      cx={cx}
                      cy={cy}
                      r={isHover ? 4 : pt.partial ? 2.75 : 2.25}
                      className={
                        pt.partial
                          ? `fill-white dark:fill-[#111111] ${palette.strokeClass}`
                          : isHover
                            ? `${palette.dotClass} stroke-white dark:stroke-[#111111]`
                            : palette.dotClass
                      }
                      style={
                        palette.hex
                          ? pt.partial
                            ? { stroke: palette.hex, opacity: strokeOpacity }
                            : { fill: palette.hex, opacity: strokeOpacity }
                          : { opacity: strokeOpacity }
                      }
                      strokeWidth={pt.partial ? 1.5 : isHover ? 1.75 : 0}
                    />
                  );
                })}
              </g>
            );
          })}

          {xSlots.map((slot, i) => {
            const cx = xFor(i);
            const isHover = hoverIdx === i;
            const leftEdge =
              xSlots.length <= 1
                ? padLeft
                : i === 0
                  ? padLeft
                  : (xFor(i - 1) + cx) / 2;
            const rightEdge =
              xSlots.length <= 1
                ? width - padRight
                : i === xSlots.length - 1
                  ? width - padRight
                  : (cx + xFor(i + 1)) / 2;

            return (
              <g key={`ml-slot-${slot.key}-${i}`}>
                {shouldShowXLabel(i) && (
                  <text
                    x={cx}
                    y={height - 4}
                    textAnchor={
                      xSlots.length > 1 && i === 0
                        ? "start"
                        : xSlots.length > 1 && i === xSlots.length - 1
                          ? "end"
                          : "middle"
                    }
                    className={
                      isHover
                        ? "fill-neutral-900 dark:fill-neutral-100 text-[10px] font-mono"
                        : "fill-neutral-400 dark:fill-neutral-500 text-[10px] font-mono"
                    }
                  >
                    {slot.label}
                  </text>
                )}
                <rect
                  x={leftEdge}
                  y={0}
                  width={Math.max(1, rightEdge - leftEdge)}
                  height={height}
                  fill="transparent"
                  className="cursor-pointer"
                  onMouseEnter={() => setHoverIdx(i)}
                  onMouseLeave={() => setHoverIdx(null)}
                />
              </g>
            );
          })}
        </svg>
      </div>

      {/* Interactive legend */}
      <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
        {lines.map((line, idx) => {
          const palette = resolveLinePalette(line.color, idx);
          const isHidden = hiddenLines.has(idx);
          const latestComplete =
            line.series.length >= 2 && line.series[line.series.length - 1].partial
              ? line.series[line.series.length - 2]
              : line.series[line.series.length - 1];
          const displayPt =
            hoveredSlot != null
              ? linePointMaps[idx].get(hoveredSlot.key) ?? null
              : latestComplete ?? null;

          return (
            <button
              key={`legend-${line.label}-${idx}`}
              type="button"
              onClick={() => toggleLine(idx)}
              onMouseEnter={() => !isHidden && setHoverLineIdx(idx)}
              onMouseLeave={() => setHoverLineIdx(null)}
              title={isHidden ? `Show ${line.label}` : `Hide ${line.label}`}
              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] font-mono transition-all cursor-pointer ${
                isHidden
                  ? "border-neutral-200/70 dark:border-neutral-800/70 text-neutral-400 dark:text-neutral-600 line-through opacity-60"
                  : hoverLineIdx === idx
                    ? "border-neutral-400 dark:border-neutral-600 bg-neutral-200/60 dark:bg-neutral-800/80 text-neutral-950 dark:text-white"
                    : "border-neutral-200 dark:border-neutral-800 bg-white/60 dark:bg-neutral-900/50 text-neutral-700 dark:text-neutral-300 hover:border-neutral-300 dark:hover:border-neutral-700"
              }`}
            >
              {line.dashed ? (
                <span
                  className={`w-3 h-0 border-t-2 border-dashed ${palette.borderClass}`}
                  style={palette.hex ? { borderColor: palette.hex } : undefined}
                />
              ) : (
                <span
                  className={`w-2.5 h-0.5 rounded-full ${palette.swatchClass}`}
                  style={
                    palette.hex ? { backgroundColor: palette.hex } : undefined
                  }
                />
              )}
              <span>{line.label}</span>
              {displayPt && (
                <span className="text-neutral-500 dark:text-neutral-400 tabular-nums">
                  {formatWithUnit(displayPt.value, unit)}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
};

export const MetricWidget = memo(({ rawCode, projectId }: MetricWidgetProps) => {
  const parsed = useMemo(() => parseWidgetBlock(rawCode), [rawCode]);
  const [selectedRange, setSelectedRange] = useState<WidgetRangeInput | null>(
    null,
  );
  const [showCustomRange, setShowCustomRange] = useState(false);
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const customPopoverRef = useRef<HTMLDivElement | null>(null);

  const hasDirectiveServerRange =
    parsed.kind === "safescript" && parsed.directives.hasRangeParam;
  const activeServerRange = hasDirectiveServerRange ? selectedRange : null;

  const cacheKey =
    parsed.kind === "safescript"
      ? widgetCacheKey(projectId, parsed.code, activeServerRange)
      : "";
  const initialCached =
    parsed.kind === "safescript"
      ? widgetMemoryCache.get(cacheKey) ?? null
      : null;

  const [liveData, setLiveData] = useState<WidgetMetricData | null>(
    () => initialCached?.data ?? null,
  );
  const [loading, setLoading] = useState(
    () => parsed.kind === "safescript" && !initialCached,
  );
  const [error, setError] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);

  // Reset per-widget date selection when widget code itself changes
  useEffect(() => {
    setSelectedRange(null);
    setShowCustomRange(false);
  }, [rawCode, projectId]);

  useEffect(() => {
    if (!showCustomRange) return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        customPopoverRef.current &&
        !customPopoverRef.current.contains(e.target as Node)
      ) {
        setShowCustomRange(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowCustomRange(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [showCustomRange]);

  const runLive = useCallback(
    async (forceRefresh = false, rangeOverride?: WidgetRangeInput | null) => {
      if (parsed.kind !== "safescript") return;
      if (!projectId) {
        setLoading(false);
        setError("Live widgets execute inside committed project documents.");
        return;
      }

      const effectiveRange =
        rangeOverride !== undefined ? rangeOverride : activeServerRange;
      const key = widgetCacheKey(projectId, parsed.code, effectiveRange);
      const ttlMs = parsed.directives.refreshMinutes * 60 * 1000;
      const existing = widgetMemoryCache.get(key);
      if (!forceRefresh && existing) {
        setLiveData(existing.data);
        if (Date.now() - existing.storedAt < ttlMs) {
          setLoading(false);
          setError(null);
          return;
        }
      }

      setLoading(true);
      setError(null);
      try {
        let pending = !forceRefresh ? inFlightWidgetRequests.get(key) : undefined;
        if (!pending) {
          pending = api
            .runWidget(projectId, {
              code: parsed.code,
              ...(effectiveRange ? { range: effectiveRange } : {}),
              forceRefresh,
            })
            .then((res) => {
              widgetMemoryCache.set(key, {
                data: res.widget,
                storedAt: Date.now(),
              });
              return res.widget;
            })
            .finally(() => {
              inFlightWidgetRequests.delete(key);
            });
          inFlightWidgetRequests.set(key, pending);
        }
        const widget = await pending;
        setLiveData(widget);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [parsed, projectId, activeServerRange],
  );

  useEffect(() => {
    if (parsed.kind === "safescript") {
      const existing = widgetMemoryCache.get(
        widgetCacheKey(projectId, parsed.code, activeServerRange),
      );
      if (existing) {
        setLiveData(existing.data);
      }
      void runLive(false, activeServerRange);
    }
  }, [parsed, projectId, activeServerRange, runLive]);

  const rawData: WidgetMetricData | null =
    parsed.kind === "static" ? parsed.data : liveData;
  // Re-normalize live/cached payloads so smart chart motifs apply even to cached server entries
  const baseData: WidgetMetricData | null = useMemo(() => {
    if (!rawData) return null;
    if (parsed.kind === "static") return rawData;
    return {
      ...normalizeWidgetData(rawData, parsed.directives),
      fetchedAt: rawData.fetchedAt,
      cached: rawData.cached,
    };
  }, [rawData, parsed]);

  const isServerRange = Boolean(
    hasDirectiveServerRange || baseData?.supportsServerRange,
  );
  const clientPresets = useMemo(
    () =>
      isServerRange
        ? []
        : getAvailableClientRanges(
            baseData?.series,
            baseData?.ranges,
            baseData?.lines,
          ),
    [isServerRange, baseData?.series, baseData?.ranges, baseData?.lines],
  );
  const serverPresets = useMemo<WidgetRangePreset[]>(() => {
    if (!isServerRange) return [];
    const list =
      baseData?.ranges ??
      (parsed.kind === "safescript" ? parsed.directives.ranges : null) ??
      (["7d", "30d", "90d"] as WidgetRangePreset[]);
    return list;
  }, [isServerRange, baseData?.ranges, parsed]);

  const rangePresets = isServerRange ? serverPresets : clientPresets;
  const showRangeControls =
    isServerRange ||
    (clientPresets.length > 1 &&
      (baseData?.chart === "line" || baseData?.chart === "bar"));

  const clientDateBounds = useMemo(() => {
    const dated: string[] = [];
    for (const pt of baseData?.series ?? []) {
      if (pt.date && parseIsoDayUtcMs(pt.date) != null) dated.push(pt.date);
    }
    for (const line of baseData?.lines ?? []) {
      for (const pt of line.series) {
        if (pt.date && parseIsoDayUtcMs(pt.date) != null) dated.push(pt.date);
      }
    }
    if (dated.length === 0) return null;
    const sorted = [...dated].sort();
    return { min: sorted[0], max: sorted[sorted.length - 1] };
  }, [baseData?.series, baseData?.lines]);

  const defaultClientSelection = useMemo<WidgetRangeInput | null>(() => {
    if (isServerRange || clientPresets.length === 0) return null;
    const preferred =
      baseData?.defaultRange ??
      (parsed.kind === "safescript" ? parsed.directives.defaultRange : null);
    if (preferred && clientPresets.includes(preferred)) {
      return { preset: preferred };
    }
    if (clientDateBounds) {
      const minMs = parseIsoDayUtcMs(clientDateBounds.min);
      const maxMs = parseIsoDayUtcMs(clientDateBounds.max);
      if (minMs != null && maxMs != null) {
        const span = Math.round((maxMs - minMs) / 86_400_000) + 1;
        if (span >= 35 && clientPresets.includes("30d")) {
          return { preset: "30d" };
        }
      }
    }
    return { preset: clientPresets[clientPresets.length - 1] };
  }, [isServerRange, clientPresets, baseData?.defaultRange, parsed, clientDateBounds]);

  const data: WidgetMetricData | null = useMemo(() => {
    if (!baseData) return null;
    if (isServerRange) return baseData;
    const eff = selectedRange ?? defaultClientSelection;
    if (!eff || clientPresets.length === 0) return baseData;
    return applyClientDateRange(baseData, eff);
  }, [baseData, isServerRange, selectedRange, defaultClientSelection, clientPresets.length]);

  const activeRangePreset = useMemo(() => {
    if (selectedRange?.from || selectedRange?.to) return "custom";
    if (isServerRange) {
      return (
        selectedRange?.preset ??
        data?.appliedRange?.preset ??
        data?.defaultRange ??
        (parsed.kind === "safescript" ? parsed.directives.defaultRange : null) ??
        "30d"
      );
    }
    return selectedRange?.preset ?? defaultClientSelection?.preset ?? "all";
  }, [selectedRange, isServerRange, data?.appliedRange?.preset, data?.defaultRange, parsed, defaultClientSelection]);

  const customRangeLabel = useMemo(() => {
    if (activeRangePreset !== "custom") return null;
    const f = selectedRange?.from || data?.appliedRange?.from;
    const t = selectedRange?.to || data?.appliedRange?.to;
    if (f && t) {
      return `${formatUnambiguousDateLabel(f)} – ${formatUnambiguousDateLabel(t)}`;
    }
    return "Custom";
  }, [activeRangePreset, selectedRange, data?.appliedRange]);

  const openCustomPopover = () => {
    setCustomFrom(
      selectedRange?.from ??
        data?.appliedRange?.from ??
        clientDateBounds?.min ??
        "",
    );
    setCustomTo(
      selectedRange?.to ??
        data?.appliedRange?.to ??
        clientDateBounds?.max ??
        "",
    );
    setShowCustomRange((v) => !v);
  };

  const title =
    data?.title ??
    (parsed.kind === "safescript" ? parsed.directives.title : null) ??
    "Metric";
  const link =
    data?.link ??
    (parsed.kind === "safescript" ? parsed.directives.link : null);
  const linkLabel =
    data?.linkLabel ??
    (parsed.kind === "safescript" ? parsed.directives.linkLabel : null) ??
    (link ? inferLinkLabel(link) : null);

  return (
    <div className="my-1 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-[#111111] p-4 sm:p-5 space-y-3.5">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[11px] font-mono uppercase tracking-wider text-neutral-500 dark:text-neutral-400 truncate">
            {title}
          </span>
          {parsed.kind === "safescript" && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-neutral-200/70 dark:bg-neutral-800 text-[10px] font-mono text-neutral-600 dark:text-neutral-300 shrink-0">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  error
                    ? "bg-red-500"
                    : loading
                      ? "bg-amber-500 animate-pulse"
                      : "bg-emerald-500"
                }`}
              />
              live
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
          {showRangeControls && rangePresets.length > 0 && (
            <div ref={customPopoverRef} className="relative flex items-center gap-1">
              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-neutral-200/70 dark:bg-[#181818]">
                {rangePresets.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    disabled={isServerRange && loading}
                    onClick={() => {
                      setShowCustomRange(false);
                      setSelectedRange({ preset });
                    }}
                    className={`px-2 py-0.5 rounded-full text-[10px] font-mono transition-colors cursor-pointer disabled:opacity-60 ${
                      activeRangePreset === preset
                        ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                        : "text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white"
                    }`}
                  >
                    {preset}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={isServerRange && loading}
                  onClick={openCustomPopover}
                  title="Custom date range"
                  aria-label="Custom date range"
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-mono transition-colors cursor-pointer disabled:opacity-60 ${
                    activeRangePreset === "custom" || showCustomRange
                      ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                      : "text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white"
                  }`}
                >
                  <Calendar className="w-2.5 h-2.5" />
                  {customRangeLabel && <span>{customRangeLabel}</span>}
                </button>
              </div>

              {showCustomRange && (
                <div className="absolute right-0 top-full mt-1.5 w-64 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#141414] shadow-xl p-3 space-y-2.5 z-30">
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="block text-[10px] font-mono uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
                        From
                      </span>
                      <input
                        type="date"
                        value={customFrom}
                        min={!isServerRange ? clientDateBounds?.min : undefined}
                        max={customTo || (!isServerRange ? clientDateBounds?.max : undefined)}
                        onChange={(e) => setCustomFrom(e.target.value)}
                        className="w-full px-2 py-1 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0d0d0d] text-[11px] font-mono text-neutral-900 dark:text-neutral-100 focus:outline-none focus:border-neutral-400 dark:focus:border-neutral-600"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[10px] font-mono uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
                        To
                      </span>
                      <input
                        type="date"
                        value={customTo}
                        min={customFrom || (!isServerRange ? clientDateBounds?.min : undefined)}
                        max={!isServerRange ? clientDateBounds?.max : undefined}
                        onChange={(e) => setCustomTo(e.target.value)}
                        className="w-full px-2 py-1 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0d0d0d] text-[11px] font-mono text-neutral-900 dark:text-neutral-100 focus:outline-none focus:border-neutral-400 dark:focus:border-neutral-600"
                      />
                    </label>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    {activeRangePreset === "custom" ? (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedRange(null);
                          setShowCustomRange(false);
                        }}
                        className="text-[11px] font-mono text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white cursor-pointer"
                      >
                        Reset
                      </button>
                    ) : (
                      <span />
                    )}
                    <button
                      type="button"
                      disabled={!customFrom && !customTo}
                      onClick={() => {
                        if (!customFrom && !customTo) return;
                        setSelectedRange({
                          ...(customFrom ? { from: customFrom } : {}),
                          ...(customTo ? { to: customTo } : {}),
                        });
                        setShowCustomRange(false);
                      }}
                      className="px-3 py-1 rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] text-[11px] font-medium hover:opacity-90 disabled:opacity-35 cursor-pointer"
                    >
                      Apply
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
          {link && (
            <a
              href={link}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full border border-neutral-200 dark:border-neutral-800 text-[11px] font-mono text-neutral-600 hover:text-black hover:border-neutral-400 dark:text-neutral-400 dark:hover:text-white dark:hover:border-neutral-600 no-underline transition-colors"
            >
              {linkLabel}
              <ArrowUpRight className="w-3 h-3" />
            </a>
          )}
          {parsed.kind === "safescript" && (
            <>
              <button
                type="button"
                onClick={() => void runLive(true, activeServerRange)}
                disabled={loading}
                title={
                  data?.fetchedAt
                    ? `Refresh (updated ${formatRelativeFetch(data.fetchedAt)})`
                    : "Refresh live metric"
                }
                aria-label="Refresh live metric"
                className="p-1 rounded-full text-neutral-400 hover:text-black hover:bg-neutral-200/70 dark:hover:text-white dark:hover:bg-neutral-800 disabled:opacity-40 transition-colors cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
                />
              </button>
              <button
                type="button"
                onClick={() => setShowCode((s) => !s)}
                title={showCode ? "Hide Safescript" : "Inspect Safescript"}
                aria-label="Inspect Safescript"
                className={`p-1 rounded-full transition-colors cursor-pointer ${
                  showCode
                    ? "text-black bg-neutral-200/80 dark:text-white dark:bg-neutral-800"
                    : "text-neutral-400 hover:text-black hover:bg-neutral-200/70 dark:hover:text-white dark:hover:bg-neutral-800"
                }`}
              >
                <Code2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Body */}
      {loading && !data ? (
        <div className="space-y-3 py-2 animate-pulse">
          <div className="h-8 w-28 rounded-lg bg-neutral-200/80 dark:bg-neutral-800" />
          <div className="h-20 w-full rounded-xl bg-neutral-200/60 dark:bg-neutral-800/70" />
        </div>
      ) : error && !data ? (
        <div className="flex items-center justify-between gap-3 py-1 text-xs">
          <span className="text-red-600 dark:text-red-400 font-mono break-words">
            {error}
          </span>
          {projectId && (
            <button
              type="button"
              onClick={() => void runLive(true, activeServerRange)}
              className="px-2.5 py-1 rounded-full border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 hover:text-black dark:hover:text-white shrink-0 cursor-pointer"
            >
              Retry
            </button>
          )}
        </div>
      ) : data ? (
        <>
          {(data.value !== "—" || data.delta || data.subtitle) && (
            <div className="flex items-baseline gap-2.5 flex-wrap">
              {data.value !== "—" && (
                <span className="text-3xl font-semibold tracking-tight tabular-nums text-neutral-950 dark:text-white leading-none">
                  {data.value}
                </span>
              )}
              {data.delta && (
                <span
                  className={`inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-mono leading-none tabular-nums ${deltaToneClass(data.delta, data.goodDirection)}`}
                >
                  {data.delta}
                </span>
              )}
              {data.subtitle && (
                <span className="text-xs text-neutral-500 dark:text-neutral-400">
                  {data.subtitle}
                </span>
              )}
            </div>
          )}

          {data.chart === "table" &&
          data.columns &&
          data.columns.length > 0 &&
          data.rows &&
          data.rows.length > 0 ? (
            <MonochromeTableWidget
              columns={data.columns}
              rows={data.rows}
              goodDirection={data.goodDirection}
            />
          ) : data.chart === "table" && data.series && data.series.length > 0 ? (
            <MonochromeHorizontalBars
              series={data.series}
              unit={data.unit}
              goodDirection={data.goodDirection}
            />
          ) : data.chart === "progress" ? (
            <MonochromeProgressChart data={data} />
          ) : data.chart === "funnel" && data.series && data.series.length > 0 ? (
            <MonochromeFunnelChart
              series={data.series}
              unit={data.unit}
              goodDirection={data.goodDirection}
            />
          ) : data.chart === "line" && data.lines && data.lines.length > 0 ? (
            <MultiLineSvgChart
              lines={data.lines}
              unit={data.unit}
              goodDirection={data.goodDirection}
            />
          ) : data.series &&
            data.series.length > 0 &&
            shouldUseHorizontalBars(data.chart ?? "none", data.series) ? (
            <MonochromeHorizontalBars
              series={data.series}
              unit={data.unit}
              goodDirection={data.goodDirection}
            />
          ) : data.series &&
            data.series.length > 0 &&
            (data.chart === "line" || data.chart === "bar") ? (
            <MonochromeSvgChart
              series={data.series}
              chart={data.chart}
              unit={data.unit}
              headlineValue={data.value}
              goodDirection={data.goodDirection}
            />
          ) : null}

          {error && (
            <p className="text-[11px] font-mono text-red-600 dark:text-red-400">
              Last refresh failed: {error}
            </p>
          )}
        </>
      ) : null}

      {showCode && (
        <CodeBlock
          code={rawCode.trim()}
          language={rawCode.trim().startsWith("{") ? "json" : "ts"}
          compact
        />
      )}
    </div>
  );
});
