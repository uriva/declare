import { useMemo, useState } from "react";
import type { ProjectUsageSummary, TokenUsageBucket } from "../types";
import {
  formatFullTimestamp,
  formatTimestamp,
  formatTokenCount,
  formatUsdCost,
} from "../lib/format";
import { computeYAxisScale } from "../lib/widgetSpec";

const HOUR_MS = 60 * 60 * 1000;

const formatHourLabel = (ms: number): string => {
  try {
    return new Date(ms).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    return "";
  }
};

const formatDayLabel = (ms: number): string => {
  try {
    return new Date(ms).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    });
  } catch {
    return "";
  }
};

export const TokenUsageSparkline = ({
  buckets,
  className = "",
}: {
  buckets: TokenUsageBucket[];
  className?: string;
}) => {
  const slice = buckets.slice(-12);
  if (slice.length === 0 || slice.every((b) => b.totalTokens <= 0)) {
    return null;
  }
  const maxVal = Math.max(...slice.map((b) => b.totalTokens), 1);
  const w = 24;
  const h = 12;
  const slot = w / slice.length;
  const barW = Math.max(1.2, slot - 0.6);

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className={`w-6 h-3 shrink-0 ${className}`}
      aria-hidden="true"
    >
      {slice.map((b, i) => {
        const barH = b.totalTokens > 0 ? Math.max(2, (b.totalTokens / maxVal) * h) : 1;
        const opacity = b.totalTokens > 0 ? 0.85 : 0.22;
        return (
          <rect
            key={b.startAt}
            x={i * slot + (slot - barW) / 2}
            y={h - barH}
            width={barW}
            height={barH}
            rx={0.5}
            fill="currentColor"
            fillOpacity={opacity}
          />
        );
      })}
    </svg>
  );
};

export const TokenUsageGraph = ({ usage }: { usage: ProjectUsageSummary }) => {
  const [window, setWindow] = useState<"24h" | "14d">(() =>
    usage.last24h.totalTokens > 0 ? "24h" : "14d",
  );
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const buckets = useMemo(() => {
    if (window === "24h" && usage.hourly24h && usage.hourly24h.length > 0) {
      return usage.hourly24h;
    }
    if (window === "14d" && usage.daily14d && usage.daily14d.length > 0) {
      return usage.daily14d;
    }
    return usage.hourly24h ?? usage.daily14d ?? [];
  }, [window, usage.hourly24h, usage.daily14d]);

  const activeTotals = useMemo(() => {
    if (window === "24h") {
      return {
        totalTokens: usage.last24h.totalTokens,
        uncachedTokens: usage.last24h.inputTokens + usage.last24h.outputTokens,
        cachedTokens:
          usage.last24h.cacheReadTokens + usage.last24h.cacheWriteTokens,
        turns: usage.last24h.turns,
        costUsd: usage.last24h.costUsd,
      };
    }
    if (buckets.length > 0) {
      const summed = buckets.reduce(
        (acc, b) => ({
          totalTokens: acc.totalTokens + b.totalTokens,
          uncachedTokens: acc.uncachedTokens + b.uncachedTokens,
          cachedTokens: acc.cachedTokens + b.cachedTokens,
          turns: acc.turns + b.turns,
        }),
        { totalTokens: 0, uncachedTokens: 0, cachedTokens: 0, turns: 0 },
      );
      if (summed.totalTokens > 0) {
        return { ...summed, costUsd: null };
      }
    }
    return {
      totalTokens: usage.allTime.totalTokens,
      uncachedTokens: usage.allTime.inputTokens + usage.allTime.outputTokens,
      cachedTokens:
        usage.allTime.cacheReadTokens + usage.allTime.cacheWriteTokens,
      turns: usage.allTime.turns,
      costUsd: usage.allTime.costUsd,
    };
  }, [window, usage, buckets]);

  const scale = useMemo(
    () => computeYAxisScale(buckets.map((b) => b.totalTokens)),
    [buckets],
  );
  const formattedTicks = useMemo(
    () => scale.ticks.map((t) => formatTokenCount(t)),
    [scale.ticks],
  );
  const maxTickChars = Math.max(...formattedTicks.map((s) => s.length), 1);

  const width = 560;
  const height = 128;
  const padLeft = Math.max(30, Math.min(64, maxTickChars * 6.5 + 12));
  const padRight = 14;
  const padTop = 14;
  const padBottom = 22;
  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;
  const span = Math.max(scale.max - scale.min, 1);

  const yFor = (v: number) => padTop + innerH - ((v - scale.min) / span) * innerH;
  const baselineY = yFor(0);

  const count = Math.max(buckets.length, 1);
  const slotW = innerW / count;
  const barW = Math.min(26, Math.max(5, slotW * 0.62));
  const centerX = (i: number) => padLeft + (i + 0.5) * slotW;

  const visibleXIndices =
    window === "24h" ? new Set([0, 6, 12, 18, count - 1]) : new Set([0, 4, 9, count - 1]);

  const hovered =
    hoverIdx != null && hoverIdx >= 0 && hoverIdx < buckets.length
      ? buckets[hoverIdx]
      : null;

  const formatBucketHoverLabel = (b: TokenUsageBucket) =>
    window === "24h"
      ? `${formatHourLabel(b.startAt)}–${formatHourLabel(b.startAt + HOUR_MS)}`
      : formatDayLabel(b.startAt);

  const costLabel = formatUsdCost(activeTotals.costUsd);

  return (
    <div className="space-y-3 min-w-0">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="space-y-0.5 min-w-0">
          <div className="text-xs font-mono text-neutral-400 dark:text-neutral-500">
            Token usage
          </div>
          <div className="flex items-baseline gap-2 flex-wrap">
            <span className="text-xl font-medium font-mono tabular-nums text-neutral-950 dark:text-white leading-none">
              {formatTokenCount(activeTotals.totalTokens)}
            </span>
            {costLabel && (
              <span className="text-xs font-mono text-neutral-500 dark:text-neutral-400">
                {costLabel}
              </span>
            )}
            <span className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
              {activeTotals.turns > 0
                ? `${formatTokenCount(activeTotals.uncachedTokens)} uncached${
                    activeTotals.cachedTokens > 0
                      ? ` · ${formatTokenCount(activeTotals.cachedTokens)} cached`
                      : ""
                  } · ${activeTotals.turns} ${activeTotals.turns === 1 ? "turn" : "turns"}`
                : `0 turns in ${window}`}
            </span>
          </div>
        </div>

        <div className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-neutral-100 dark:bg-[#161616] shrink-0">
          {(["24h", "14d"] as const).map((win) => (
            <button
              key={win}
              type="button"
              onClick={() => {
                setWindow(win);
                setHoverIdx(null);
              }}
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-mono transition-colors cursor-pointer ${
                window === win
                  ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                  : "text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white"
              }`}
            >
              {win}
            </button>
          ))}
        </div>
      </div>

      {buckets.length > 0 && (
        <div className="relative pt-1">
          {hovered && hoverIdx != null && (
            <div
              className="pointer-events-none absolute -top-2 z-10 -translate-x-1/2 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border border-neutral-200 dark:border-neutral-700 bg-white/95 dark:bg-[#171717]/95 shadow-sm whitespace-nowrap"
              style={{
                left: `${Math.max(18, Math.min(82, (centerX(hoverIdx) / width) * 100))}%`,
              }}
            >
              <span className="text-[10.5px] font-mono text-neutral-500 dark:text-neutral-400">
                {formatBucketHoverLabel(hovered)}
              </span>
              <span className="text-[11px] font-mono font-semibold text-neutral-950 dark:text-white tabular-nums">
                {formatTokenCount(hovered.totalTokens)}
              </span>
              {hovered.totalTokens > 0 && (
                <span className="text-[10px] font-mono text-neutral-500 dark:text-neutral-400 tabular-nums">
                  ({formatTokenCount(hovered.uncachedTokens)} uncached
                  {hovered.cachedTokens > 0
                    ? ` · ${formatTokenCount(hovered.cachedTokens)} cached`
                    : ""}{" "}
                  · {hovered.turns} {hovered.turns === 1 ? "turn" : "turns"})
                </span>
              )}
            </div>
          )}

          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-32 overflow-visible select-none"
            role="img"
            aria-label={`Token usage over ${window}`}
          >
            {scale.ticks.map((tick, idx) => {
              const y = yFor(tick);
              const isBaseline = tick === 0;
              return (
                <g key={`token-y-${tick}-${idx}`}>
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

            {buckets.map((b, i) => {
              const cx = centerX(i);
              const bx = cx - barW / 2;
              const isHovered = hoverIdx === i;
              const totalH =
                b.totalTokens > 0 ? Math.max(3, baselineY - yFor(b.totalTokens)) : 0;
              const uncachedH =
                totalH > 0 && b.uncachedTokens > 0
                  ? Math.min(totalH, Math.max(3, (b.uncachedTokens / b.totalTokens) * totalH))
                  : 0;
              const cachedH = Math.max(0, totalH - uncachedH);
              const cachedBarH =
                cachedH > 0 && uncachedH > 0 ? Math.max(1.5, cachedH - 1) : cachedH;
              const showXLabel = visibleXIndices.has(i);
              const xLabel =
                window === "24h"
                  ? i === count - 1
                    ? "Now"
                    : formatHourLabel(b.startAt)
                  : i === count - 1
                    ? "Today"
                    : formatDayLabel(b.startAt);

              return (
                <g
                  key={b.startAt}
                  className="cursor-pointer"
                  onMouseEnter={() => setHoverIdx(i)}
                  onMouseLeave={() => setHoverIdx((cur) => (cur === i ? null : cur))}
                  onClick={() => setHoverIdx((cur) => (cur === i ? null : i))}
                >
                  <rect
                    x={padLeft + i * slotW}
                    y={padTop}
                    width={slotW}
                    height={innerH + padBottom}
                    fill="transparent"
                  />

                  {totalH > 0 ? (
                    <>
                      {cachedH > 0 && (
                        <rect
                          x={bx}
                          y={baselineY - totalH}
                          width={barW}
                          height={cachedBarH}
                          rx={1.5}
                          className={
                            isHovered
                              ? "fill-neutral-400 dark:fill-neutral-500 transition-colors"
                              : "fill-neutral-300 dark:fill-neutral-700 transition-colors"
                          }
                        />
                      )}
                      {uncachedH > 0 && (
                        <rect
                          x={bx}
                          y={baselineY - uncachedH}
                          width={barW}
                          height={uncachedH}
                          rx={1.5}
                          className={
                            isHovered
                              ? "fill-black dark:fill-white"
                              : "fill-neutral-950 dark:fill-white transition-colors"
                          }
                        />
                      )}
                    </>
                  ) : (
                    <rect
                      x={bx}
                      y={baselineY - 1.5}
                      width={barW}
                      height={1.5}
                      rx={0.75}
                      className={
                        isHovered
                          ? "fill-neutral-400 dark:fill-neutral-500"
                          : "fill-neutral-200 dark:fill-neutral-800"
                      }
                    />
                  )}

                  {showXLabel && (
                    <text
                      x={cx}
                      y={height - 6}
                      textAnchor={
                        i === 0 ? "start" : i === count - 1 ? "end" : "middle"
                      }
                      className="fill-neutral-400 dark:fill-neutral-500 text-[10px] font-mono tabular-nums"
                    >
                      {xLabel}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      )}

      <div className="flex items-center justify-between gap-x-4 gap-y-1.5 flex-wrap text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
        <div className="flex items-center gap-3 flex-wrap">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-[2px] bg-neutral-950 dark:bg-white shrink-0" />
            uncached
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-[2px] bg-neutral-300 dark:bg-neutral-700 shrink-0" />
            cached
          </span>
          <span className="text-neutral-400 dark:text-neutral-500">
            7d: {formatTokenCount(usage.last7d.totalTokens)} · All:{" "}
            {formatTokenCount(usage.allTime.totalTokens)}
          </span>
        </div>

        <div className="flex items-center gap-x-3 gap-y-1 flex-wrap">
          {usage.lastTurnAt && (
            <span
              title={formatFullTimestamp(usage.lastTurnAt)}
              className="text-neutral-400 dark:text-neutral-500"
            >
              last turn {formatTimestamp(usage.lastTurnAt)}
            </span>
          )}
          {usage.byModel.slice(0, 4).map((m) => (
            <span key={`${m.harness}:${m.model}`}>
              <span className="text-neutral-700 dark:text-neutral-300">
                {m.model}
              </span>{" "}
              {formatTokenCount(m.totalTokens)} ({m.turns}{" "}
              {m.turns === 1 ? "turn" : "turns"})
            </span>
          ))}
        </div>
      </div>
    </div>
  );
};
