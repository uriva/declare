import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, Calendar, Code2, RefreshCw } from "lucide-react";
import { api } from "../api";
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
  wrapChartLabel,
  type WidgetGoodDirection,
  type WidgetMetricData,
  type WidgetRangeInput,
  type WidgetRangePreset,
  type WidgetSeriesPoint,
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
        : getAvailableClientRanges(baseData?.series, baseData?.ranges),
    [isServerRange, baseData?.series, baseData?.ranges],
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
    const dated = (baseData?.series ?? [])
      .map((pt) => pt.date)
      .filter((d): d is string => Boolean(d && parseIsoDayUtcMs(d) != null));
    if (dated.length === 0) return null;
    const sorted = [...dated].sort();
    return { min: sorted[0], max: sorted[sorted.length - 1] };
  }, [baseData?.series]);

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
          <div className="flex items-baseline gap-2.5 flex-wrap">
            <span className="text-3xl font-semibold tracking-tight tabular-nums text-neutral-950 dark:text-white leading-none">
              {data.value}
            </span>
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

          {data.chart === "progress" ? (
            <MonochromeProgressChart data={data} />
          ) : data.chart === "funnel" && data.series && data.series.length > 0 ? (
            <MonochromeFunnelChart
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
        <pre className="p-3 rounded-xl bg-neutral-100 dark:bg-[#0a0a0a] border border-neutral-200/80 dark:border-neutral-800 font-mono text-[11.5px] leading-5 overflow-x-auto text-neutral-700 dark:text-neutral-300">
          {rawCode.trim()}
        </pre>
      )}
    </div>
  );
});
