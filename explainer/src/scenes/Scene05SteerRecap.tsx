import React from "react";
import { Audio, interpolate, Sequence, staticFile, useCurrentFrame } from "remotion";
import { BeatStage, SceneCanvas } from "../components/CanvasPrimitives";
import { DeclareWindow } from "../components/DeclareWindow";
import { CALM_SHARP, FONTS, useExplainerTheme } from "../theme";
import { cueFrame, getScene, TIMING } from "../timing";

const DIRECTIVE = "Add EU pricing tier and track checkout drop-off";

const LOG_ENTRIES = [
  {
    time: "08:14 AM",
    actor: "claire",
    action: "agent.finished",
    text: "Merged PR #419 fixing checkout 500s, verified 0% errors in prod, and added EU pricing research to issue #107.",
  },
  {
    time: "07:50 AM",
    actor: "claire",
    action: "doc.updated",
    text: "Updated # Goals and # Strategy (v15) with EU pricing target and embedded live checkout drop-off funnel.",
  },
  {
    time: "06:12 AM",
    actor: "claire",
    action: "issue.closed",
    text: "Closed #104 with verified receipt (PR #419 merged, CI 14/14 green, p95 latency 1.8s under 5s constraint).",
  },
] as const;

const USAGE_BARS = [
  { label: "21:00", cached: 12, uncached: 4 },
  { label: "00:00", cached: 4, uncached: 2 },
  { label: "03:00", cached: 86, uncached: 20 },
  { label: "06:00", cached: 24, uncached: 8 },
  { label: "09:00", cached: 42, uncached: 12 },
  { label: "12:00", cached: 16, uncached: 6 },
  { label: "Now", cached: 8, uncached: 3 },
] as const;

export const Scene05SteerRecap: React.FC = () => {
  const c = useExplainerTheme();
  const frame = useCurrentFrame();
  const scene = getScene("05-steer-and-recap");

  const throwCue = cueFrame(scene, /Throw/i, 0.14);
  const updatesCue = cueFrame(scene, /updates/i, 0.25);
  const deepCue = cueFrame(scene, /Deep/i, 0.42);
  const stopCue = cueFrame(scene, /Stop/i, 0.76);
  const initiativeCue = cueFrame(scene, /initiative/i, 0.90);

  const ctrlCue = Math.max(8, throwCue - 10);
  const typeCue = throwCue;
  const fireCue = updatesCue;
  const comeCue = deepCue;
  const declareCue = Math.max(stopCue + 24, initiativeCue - 24);

  const paletteOpen = interpolate(frame, [ctrlCue + 2, ctrlCue + 12], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const typedCount = Math.floor(
    interpolate(frame, [typeCue - 2, fireCue + 4], [0, DIRECTIVE.length], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    }),
  );
  const isFired = frame >= fireCue + 10;
  const paletteDismiss = interpolate(frame, [fireCue + 10, fireCue + 20], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const toastProg = interpolate(frame, [fireCue + 12, fireCue + 24], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  const line1Op = interpolate(frame, [stopCue - 2, stopCue + 12], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const line1Dim = interpolate(frame, [declareCue - 2, declareCue + 12], [1, 0.42], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const line2Op = interpolate(frame, [declareCue - 2, declareCue + 14], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const line2Y = interpolate(frame, [declareCue - 2, declareCue + 14], [18, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  return (
    <SceneCanvas scene={scene} chapterIndex={5} chapterTotal={5}>
      <Sequence from={scene.leadInFrames}>
        <Audio src={staticFile(scene.audio)} volume={1} />
      </Sequence>
      <Sequence from={Math.max(0, ctrlCue)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.32} />
      </Sequence>
      <Sequence from={Math.max(0, fireCue + 10)}>
        <Audio src={staticFile(TIMING.sfx.confirm)} volume={0.28} />
      </Sequence>
      <Sequence from={Math.max(0, comeCue)}>
        <Audio src={staticFile(TIMING.sfx.whoosh)} volume={0.24} />
      </Sequence>
      <Sequence from={Math.max(0, declareCue)}>
        <Audio src={staticFile(TIMING.sfx.confirm)} volume={0.34} />
      </Sequence>

      {/* Beat 5A: Authentic Declare Ctrl+K Command Palette over State wiki */}
      <BeatStage fromFrame={0} toFrame={comeCue - 4}>
        <DeclareWindow
          projectName="checkout-app"
          activeTab="State"
          issueCount={isFired ? 5 : 3}
          vaultCount={4}
          logCount={46}
          ctrlKActive={frame >= ctrlCue && !isFired}
        >
          <div
            style={{
              flex: 1,
              padding: "36px 96px",
              opacity: interpolate(paletteOpen * paletteDismiss, [0, 1], [0.92, 0.22]),
              display: "flex",
              flexDirection: "column",
              gap: 16,
            }}
          >
            <div style={{ fontSize: 32, fontWeight: 700, color: c.ink }}>
              checkout-app
            </div>
            <div style={{ fontFamily: FONTS.mono, fontSize: 11, letterSpacing: "0.12em", color: c.muted }}>
              FOCUS
            </div>
            <div style={{ fontSize: 16, color: c.inkSoft }}>
              • Keep GitHub main green with zero unhandled checkout 500s (Constraints)
            </div>
            <div style={{ fontSize: 16, color: c.inkSoft }}>
              • Hold p95 API latency under 5 seconds across all payment regions (Constraints)
            </div>
            <div style={{ fontSize: 16, color: c.inkSoft }}>
              • Grow weekly checkout conversion to 5.0% once stability holds (Goals)
            </div>
            {toastProg > 0.02 && (
              <div
                style={{
                  opacity: toastProg,
                  padding: "10px 14px",
                  borderRadius: 10,
                  backgroundColor: c.emeraldSoft,
                  borderLeft: `3px solid ${c.emerald}`,
                  fontSize: 16,
                  fontWeight: 500,
                  color: c.ink,
                }}
              >
                + Launch EU pricing tier and track checkout drop-off (Goals · #107, #108)
              </div>
            )}
          </div>

          {paletteOpen > 0.02 && paletteDismiss > 0.02 && (
            <div
              style={{
                position: "absolute",
                inset: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: c.modalBackdrop,
              }}
            >
              <div
                style={{
                  width: 780,
                  borderRadius: 18,
                  backgroundColor: c.popoverBg,
                  border: `1px solid ${c.subtleLine}`,
                  boxShadow: c.popoverShadow,
                  overflow: "hidden",
                  opacity: paletteOpen * paletteDismiss,
                  transform: `translateY(${interpolate(paletteOpen, [0, 1], [16, 0])}px) scale(${interpolate(paletteDismiss, [0, 1], [0.97, 1])})`,
                }}
              >
                <div
                  style={{
                    padding: "18px 22px",
                    borderBottom: `1px solid ${c.hairline}`,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 14,
                  }}
                >
                  <div style={{ fontSize: 22, fontWeight: 500, color: typedCount > 0 ? c.ink : c.muted }}>
                    {typedCount > 0 ? DIRECTIVE.slice(0, typedCount) : "Tell Claire an idea or switch projects..."}
                    {typedCount > 0 && !isFired && (
                      <span
                        style={{
                          display: "inline-block",
                          width: 2.5,
                          height: 22,
                          marginLeft: 3,
                          verticalAlign: "-3px",
                          backgroundColor: c.ink,
                          opacity: frame % 16 < 10 ? 1 : 0,
                        }}
                      />
                    )}
                  </div>
                  <span
                    style={{
                      fontFamily: FONTS.mono,
                      fontSize: 12,
                      color: c.muted,
                      padding: "3px 8px",
                      borderRadius: 6,
                      border: `1px solid ${c.subtleLine}`,
                    }}
                  >
                    Esc
                  </span>
                </div>

                <div
                  style={{
                    padding: "12px 22px",
                    backgroundColor: c.modalFooterBg,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    fontSize: 13,
                  }}
                >
                  <span style={{ color: c.inkSoft }}>
                    Send to <strong style={{ color: c.ink }}>checkout-app</strong> · updates wiki, opens issues, starts threads
                  </span>
                  <span
                    style={{
                      padding: "4px 12px",
                      borderRadius: 999,
                      backgroundColor: c.ink,
                      color: c.bg,
                      fontSize: 12,
                      fontWeight: 600,
                    }}
                  >
                    Send ↵
                  </span>
                </div>
              </div>
            </div>
          )}

          {toastProg > 0.02 && (
            <div
              style={{
                position: "absolute",
                bottom: 28,
                left: "50%",
                transform: `translate(-50%, ${interpolate(toastProg, [0, 1], [14, 0])}px)`,
                opacity: toastProg,
                padding: "11px 20px",
                borderRadius: 999,
                backgroundColor: c.ink,
                color: c.bg,
                fontFamily: FONTS.mono,
                fontSize: 14,
                fontWeight: 600,
                whiteSpace: "nowrap",
                boxShadow: c.popoverShadow,
              }}
            >
              ✓ Wiki updated (v15) · 2 issues opened · Agent threads started
            </div>
          )}
        </DeclareWindow>
      </BeatStage>

      {/* Beat 5B: Authentic Declare Log screen */}
      <BeatStage fromFrame={comeCue - 2} toFrame={stopCue - 4}>
        <DeclareWindow
          projectName="checkout-app"
          activeTab="Log"
          issueCount={3}
          vaultCount={4}
          logCount={46}
          myIssuesCount={3}
        >
          <div
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: "100%",
                height: 46,
                borderBottom: `1px solid ${c.hairline}`,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <div
                style={{
                  width: 860,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <div
                    style={{
                      width: 190,
                      padding: "4px 12px",
                      borderRadius: 999,
                      border: `1px solid ${c.subtleLine}`,
                      fontSize: 12,
                      color: c.muted,
                    }}
                  >
                    Search log... (/)
                  </div>
                  <span
                    style={{
                      padding: "4px 12px",
                      borderRadius: 999,
                      backgroundColor: c.ink,
                      color: c.bg,
                      fontSize: 12,
                      fontWeight: 600,
                    }}
                  >
                    All
                  </span>
                  <span style={{ fontSize: 12, color: c.mutedLight }}>
                    ✦ Highlights 5
                  </span>
                </div>
                <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: c.muted }}>
                  46 events · 0 chat threads managed
                </span>
              </div>
            </div>

            <div style={{ width: 860, padding: "20px 0", display: "flex", flexDirection: "column", gap: 18 }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between" }}>
                  <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                    <span style={{ fontSize: 12, color: c.muted }}>Token usage</span>
                    <div style={{ display: "flex", alignItems: "baseline", gap: 12 }}>
                      <span style={{ fontFamily: FONTS.mono, fontSize: 24, fontWeight: 700, color: c.ink }}>
                        1.8M
                      </span>
                      <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: c.muted }}>
                        284K uncached · 1.5M cached · 4 turns
                      </span>
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span
                      style={{
                        fontFamily: FONTS.mono,
                        fontSize: 11,
                        fontWeight: 600,
                        padding: "3px 10px",
                        borderRadius: 999,
                        backgroundColor: c.ink,
                        color: c.bg,
                      }}
                    >
                      24h
                    </span>
                    <span style={{ fontFamily: FONTS.mono, fontSize: 11, color: c.muted, padding: "3px 8px" }}>
                      14d
                    </span>
                  </div>
                </div>

                <svg width={860} height={116} viewBox="0 0 860 116">
                  {[16, 54, 92].map((y, idx) => (
                    <g key={y}>
                      <line
                        x1={38}
                        y1={y}
                        x2={850}
                        y2={y}
                        stroke={idx === 2 ? c.chartAxis : c.chartGrid}
                        strokeDasharray={idx === 2 ? undefined : "3 3"}
                      />
                      <text x={30} y={y + 3} textAnchor="end" fill={c.muted} fontFamily={FONTS.mono} fontSize={10}>
                        {idx === 0 ? "1M" : idx === 1 ? "500K" : "0"}
                      </text>
                    </g>
                  ))}

                  {USAGE_BARS.map((bar, idx) => {
                    const barGrow = interpolate(
                      frame,
                      [comeCue + idx * 4, comeCue + idx * 4 + 14],
                      [0, 1],
                      { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: CALM_SHARP },
                    );
                    const x = 96 + idx * 116;
                    const cachedH = Math.round(bar.cached * 0.72 * barGrow);
                    const uncachedH = Math.round(bar.uncached * 0.72 * barGrow);
                    return (
                      <g key={bar.label}>
                        <rect
                          x={x - 7}
                          y={92 - cachedH - uncachedH}
                          width={14}
                          height={cachedH}
                          rx={2}
                          fill={c.barCached}
                        />
                        <rect
                          x={x - 7}
                          y={92 - uncachedH}
                          width={14}
                          height={uncachedH}
                          rx={2}
                          fill={c.ink}
                        />
                        <text x={x} y={110} textAnchor="middle" fill={c.muted} fontFamily={FONTS.mono} fontSize={10}>
                          {bar.label}
                        </text>
                      </g>
                    );
                  })}
                </svg>

                <div style={{ display: "flex", alignItems: "center", gap: 14, fontFamily: FONTS.mono, fontSize: 11, color: c.muted }}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                    <span style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: c.ink }} />
                    uncached
                  </span>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                    <span style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: c.barCached }} />
                    cached
                  </span>
                  <span>7d: 8.4M · maintenance handled automatically</span>
                </div>
              </div>

              <div style={{ display: "flex", flexDirection: "column" }}>
                {LOG_ENTRIES.map((entry, idx) => {
                  const op = interpolate(
                    frame,
                    [comeCue + 8 + idx * 10, comeCue + 20 + idx * 10],
                    [0, 1],
                    { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: CALM_SHARP },
                  );
                  return (
                    <div
                      key={entry.time}
                      style={{
                        opacity: op,
                        padding: "13px 0",
                        borderTop: `1px solid ${c.hairline}`,
                        display: "flex",
                        flexDirection: "column",
                        gap: 6,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 10, fontFamily: FONTS.mono, fontSize: 12 }}>
                        <span style={{ color: c.muted }}>{entry.time}</span>
                        <span
                          style={{
                            padding: "1px 9px",
                            borderRadius: 999,
                            backgroundColor: c.ink,
                            color: c.bg,
                            fontWeight: 600,
                            fontSize: 11,
                          }}
                        >
                          {entry.actor}
                        </span>
                        <span style={{ color: c.muted }}>{entry.action}</span>
                      </div>
                      <div style={{ fontSize: 14, color: c.inkSoft, lineHeight: 1.48 }}>
                        {entry.text}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </DeclareWindow>
      </BeatStage>

      {/* Beat 5C: Maximum-restraint closing thesis hold */}
      <BeatStage fromFrame={stopCue - 2}>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 24,
            textAlign: "center",
          }}
        >
          <div
            style={{
              fontSize: 48,
              fontWeight: 500,
              letterSpacing: "-0.02em",
              color: c.inkSoft,
              opacity: line1Op * line1Dim,
            }}
          >
            Stop managing thread lifecycles.
          </div>
          <div
            style={{
              fontSize: 72,
              fontWeight: 700,
              letterSpacing: "-0.03em",
              color: c.ink,
              opacity: line2Op,
              transform: `translateY(${line2Y}px)`,
            }}
          >
            Let the agent take{" "}
            <span style={{ color: c.emerald }}>the initiative</span>.
          </div>
        </div>
      </BeatStage>
    </SceneCanvas>
  );
};
