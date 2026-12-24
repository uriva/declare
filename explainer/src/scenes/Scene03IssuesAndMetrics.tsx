import React from "react";
import { Audio, interpolate, Sequence, staticFile, useCurrentFrame } from "remotion";
import { BeatStage, SceneCanvas } from "../components/CanvasPrimitives";
import { DeclareWindow } from "../components/DeclareWindow";
import { CALM_SHARP, FONTS, useExplainerTheme } from "../theme";
import { cueFrame, getScene, TIMING } from "../timing";

export const Scene03IssuesAndMetrics: React.FC = () => {
  const c = useExplainerTheme();
  const frame = useCurrentFrame();
  const scene = getScene("03-issues-and-metrics");

  const condenseCue = cueFrame(scene, /condense/i, 0.28);
  const switchingCue = cueFrame(scene, /switching/i, 0.44);
  const opensCue = cueFrame(scene, /opens/i, 0.56);
  const brokenCue = cueFrame(scene, /broken/i, 0.62);
  const embedsCue = cueFrame(scene, /embeds/i, 0.72);
  const metricCue = cueFrame(scene, /metric/i, 0.76);
  const parallelCue = cueFrame(scene, /parallel/i, 0.92);

  const beat3BSwitch = Math.max(opensCue - 8, switchingCue + 24);

  const assignedCards = [
    {
      project: "checkout-app",
      number: "#104",
      tag: "needs decision",
      tagBg: c.tagAmberBg,
      tagColor: c.tagAmberFg,
      time: "07:50 PM",
      title: "Keep 7-day free trial or switch to usage-based starter tier?",
      snippet: "Compared 14 days of conversion data: 7-day trial converts 2.1x faster with 0 support tickets...",
    },
    {
      project: "billing-api",
      number: "#42",
      tag: "vault secret",
      tagBg: c.tagVioletBg,
      tagColor: c.tagVioletFg,
      time: "07:25 PM",
      title: "Add Stripe webhook signing secret for staging replay",
      snippet: "Fix passes locally; grant STRIPE_WEBHOOK_SECRET scoped to api.stripe.com so I can ship...",
    },
    {
      project: "docs-site",
      number: "#19",
      tag: "pull request",
      tagBg: c.tagBlueBg,
      tagColor: c.tagBlueFg,
      time: "05:11 PM",
      title: "Review quickstart rewrite and live curl verification",
      snippet: "All 6 curl snippets verified against prod; diff removes 3 stale auth steps...",
    },
    {
      project: "status-page",
      number: "#7",
      tag: "milestone",
      tagBg: c.tagEmeraldBg,
      tagColor: c.tagEmeraldFg,
      time: "04:21 PM",
      title: "Zero 500 errors for 7 consecutive days across all EU endpoints",
      snippet: "FYI milestone: p95 latency dropped from 4.8s to 1.4s after connection pool fix. Acknowledge to dismiss.",
    },
  ];

  const curveProgress = interpolate(
    frame,
    [beat3BSwitch + 4, parallelCue + 8],
    [0.12, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: CALM_SHARP },
  );
  const curvePath =
    "M 24 128 L 70 84 L 112 84 L 146 98 L 194 148 L 246 148 L 296 106 L 348 112 L 392 80 L 434 102 L 478 68 L 520 68";
  const curveLen = 680;

  return (
    <SceneCanvas scene={scene} chapterIndex={3} chapterTotal={5}>
      <Sequence from={scene.leadInFrames}>
        <Audio src={staticFile(scene.audio)} volume={1} />
      </Sequence>
      <Sequence from={Math.max(0, condenseCue)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.28} />
      </Sequence>
      <Sequence from={Math.max(0, beat3BSwitch - 2)}>
        <Audio src={staticFile(TIMING.sfx.whoosh)} volume={0.26} />
      </Sequence>
      <Sequence from={Math.max(0, brokenCue)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.28} />
      </Sequence>
      <Sequence from={Math.max(0, metricCue)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.24} />
      </Sequence>
      <Sequence from={Math.max(0, parallelCue)}>
        <Audio src={staticFile(TIMING.sfx.confirm)} volume={0.32} />
      </Sequence>

      {/* Beat 3A: Authentic cross-project "Assigned to you" queue */}
      <BeatStage fromFrame={0} toFrame={beat3BSwitch - 4}>
        <DeclareWindow
          projectName="all projects"
          myIssuesCount={4}
          myIssuesActive
          crossProjectBar={
            <div
              style={{
                width: "100%",
                maxWidth: 880,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 12, color: c.mutedLight, padding: "5px 10px" }}>
                  Highlights
                </span>
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "5px 13px",
                    borderRadius: 999,
                    backgroundColor: c.ink,
                    color: c.bg,
                    fontSize: 12,
                    fontWeight: 600,
                  }}
                >
                  <span style={{ width: 6, height: 6, borderRadius: "50%", backgroundColor: c.blue }} />
                  <span>Assigned to you</span>
                  <span style={{ fontFamily: FONTS.mono, fontSize: 11, opacity: 0.75 }}>4</span>
                </span>
                <span style={{ fontSize: 12, color: c.mutedLight, padding: "5px 10px" }}>
                  Projects &amp; usage <span style={{ fontFamily: FONTS.mono, opacity: 0.65 }}>12</span>
                </span>
                <span style={{ fontSize: 12, color: c.mutedLight, padding: "5px 10px" }}>
                  Shared <span style={{ fontFamily: FONTS.mono, opacity: 0.65 }}>2</span>
                </span>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                <span style={{ fontSize: 12, color: c.muted }}>Mark all read</span>
                <span
                  style={{
                    fontSize: 12,
                    color: c.mutedLight,
                    padding: "4px 12px",
                    borderRadius: 999,
                    border: `1px solid ${c.subtleLine}`,
                  }}
                >
                  Message all <span style={{ fontFamily: FONTS.mono, fontSize: 10, color: c.muted, marginLeft: 4 }}>Ctrl K</span>
                </span>
              </div>
            </div>
          }
        >
          <div
            style={{
              flex: 1,
              padding: "24px 0",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 13,
            }}
          >
            {assignedCards.map((card, idx) => {
              const enterFrame = 8 + idx * 14;
              const op = interpolate(frame, [enterFrame, enterFrame + 12], [0, 1], {
                extrapolateLeft: "clamp",
                extrapolateRight: "clamp",
                easing: CALM_SHARP,
              });
              const ty = interpolate(frame, [enterFrame, enterFrame + 12], [14, 0], {
                extrapolateLeft: "clamp",
                extrapolateRight: "clamp",
                easing: CALM_SHARP,
              });
              const highlightFirst = idx === 0 && frame >= condenseCue - 6;

              return (
                <div
                  key={card.project + card.number}
                  style={{
                    width: 820,
                    opacity: op,
                    transform: `translateY(${ty}px)`,
                    borderRadius: 16,
                    backgroundColor: c.surface,
                    border: `1px solid ${highlightFirst ? c.activeLine : c.subtleLine}`,
                    borderLeft: `3px solid ${c.ink}`,
                    padding: "14px 20px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 7,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
                      <span style={{ width: 7, height: 7, borderRadius: "50%", backgroundColor: c.blue }} />
                      <span
                        style={{
                          fontFamily: FONTS.mono,
                          fontSize: 11,
                          padding: "2px 8px",
                          borderRadius: 6,
                          backgroundColor: c.chipBg,
                          color: c.inkSoft,
                        }}
                      >
                        {card.project}
                      </span>
                      <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: c.muted }}>
                        {card.number}
                      </span>
                      <span
                        style={{
                          fontFamily: FONTS.mono,
                          fontSize: 11,
                          padding: "2px 8px",
                          borderRadius: 6,
                          backgroundColor: card.tagBg,
                          color: card.tagColor,
                        }}
                      >
                        {card.tag}
                      </span>
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                      <span
                        style={{
                          fontSize: 11,
                          color: c.mutedLight,
                          padding: "3px 9px",
                          borderRadius: 999,
                          border: `1px solid ${c.subtleLine}`,
                        }}
                      >
                        ◷ Snooze
                      </span>
                      <span style={{ fontFamily: FONTS.mono, fontSize: 11, color: c.muted }}>
                        {card.time}
                      </span>
                    </div>
                  </div>

                  <div style={{ fontSize: 17, fontWeight: 600, color: c.ink, letterSpacing: "-0.01em" }}>
                    {card.title}
                  </div>
                  <div style={{ fontSize: 13, color: c.mutedLight, lineHeight: 1.4 }}>
                    {card.snippet}
                  </div>
                </div>
              );
            })}
          </div>
        </DeclareWindow>
      </BeatStage>

      {/* Beat 3B: Auto-opened issues + Authentic monochrome live metric widget */}
      <BeatStage fromFrame={beat3BSwitch - 2}>
        <DeclareWindow
          projectName="checkout-app"
          activeTab="Issues"
          issueCount={3}
          vaultCount={3}
          logCount={42}
          myIssuesCount={4}
        >
          {/* Left: Auto-created issues list */}
          <div
            style={{
              flex: 1,
              padding: "24px 32px",
              borderRight: `1px solid ${c.hairline}`,
              display: "flex",
              flexDirection: "column",
              gap: 14,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingBottom: 4 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ padding: "4px 12px", borderRadius: 999, backgroundColor: c.ink, color: c.bg, fontSize: 12, fontWeight: 600 }}>
                  Open 3
                </span>
                <span style={{ padding: "4px 10px", fontSize: 12, color: c.muted }}>
                  Assigned to me 1
                </span>
                <span style={{ padding: "4px 10px", fontSize: 12, color: c.muted }}>
                  Closed 19
                </span>
              </div>
              <span style={{ fontFamily: FONTS.mono, fontSize: 11, color: c.emerald }}>
                {frame >= parallelCue - 12 ? "● 2 subagents running" : "auto-opened from wiki"}
              </span>
            </div>

            {[
              {
                num: "#104",
                tag: "rule violation",
                tagBg: c.tagCoralBg,
                tagCol: c.tagCoralFg,
                title: "Fix /api/checkout 500 on null Stripe payload",
                meta: "Constraint #1 · assignee: Claire · running",
                delay: 0,
                active: true,
              },
              {
                num: "#105",
                tag: "constraint",
                tagBg: c.tagAmberBg,
                tagCol: c.tagAmberFg,
                title: "Add regression test for null webhook replay",
                meta: "CI suite · assignee: Claire · running",
                delay: 10,
                active: frame >= parallelCue - 16,
              },
              {
                num: "#106",
                tag: "goal",
                tagBg: c.tagEmeraldBg,
                tagCol: c.tagEmeraldFg,
                title: "Verify staging deploy holds 5% conversion lift",
                meta: "Goal #2 · assignee: Claire in 4 hours",
                delay: 20,
                active: false,
              },
            ].map((item) => {
              const op = interpolate(
                frame,
                [beat3BSwitch + item.delay, beat3BSwitch + item.delay + 12],
                [0, 1],
                { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: CALM_SHARP },
              );
              return (
                <div
                  key={item.num}
                  style={{
                    opacity: op,
                    borderRadius: 14,
                    backgroundColor: c.surface,
                    border: `1px solid ${item.active ? c.activeLine : c.subtleLine}`,
                    padding: "16px 18px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
                      <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: c.muted }}>{item.num}</span>
                      <span
                        style={{
                          fontFamily: FONTS.mono,
                          fontSize: 11,
                          padding: "2px 8px",
                          borderRadius: 5,
                          backgroundColor: item.tagBg,
                          color: item.tagCol,
                        }}
                      >
                        {item.tag}
                      </span>
                    </div>
                    <span
                      style={{
                        fontFamily: FONTS.mono,
                        fontSize: 11,
                        color: item.active ? c.emerald : c.muted,
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                      }}
                    >
                      {item.active && (
                        <span style={{ width: 6, height: 6, borderRadius: "50%", backgroundColor: c.emerald }} />
                      )}
                      {item.active ? "in progress" : "queued"}
                    </span>
                  </div>
                  <div style={{ fontSize: 17, fontWeight: 600, color: c.ink }}>
                    {item.title}
                  </div>
                  <div style={{ fontFamily: FONTS.mono, fontSize: 12, color: c.muted }}>
                    {item.meta}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Right: Authentic monochrome KEY METRICS widget */}
          <div
            style={{
              width: 590,
              padding: "24px 28px",
              display: "flex",
              flexDirection: "column",
              gap: 16,
              flexShrink: 0,
            }}
          >
            <div style={{ fontFamily: FONTS.mono, fontSize: 11, letterSpacing: "0.12em", color: c.muted }}>
              EMBEDDED IN WIKI · LIVE SAFESCRIPT WIDGET
            </div>

            <div
              style={{
                borderRadius: 16,
                border: `1px solid ${frame >= embedsCue ? c.activeLine : c.subtleLine}`,
                backgroundColor: c.surface,
                padding: "20px 22px",
                display: "flex",
                flexDirection: "column",
                gap: 16,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ fontFamily: FONTS.mono, fontSize: 11, letterSpacing: "0.08em", color: c.mutedLight }}>
                    CHECKOUT CONVERSION (7D ROLLING)
                  </span>
                  <span
                    style={{
                      fontFamily: FONTS.mono,
                      fontSize: 10,
                      padding: "2px 8px",
                      borderRadius: 999,
                      backgroundColor: c.chipBg,
                      color: c.mutedLight,
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                    }}
                  >
                    <span style={{ width: 6, height: 6, borderRadius: "50%", backgroundColor: c.emerald }} />
                    live
                  </span>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ fontFamily: FONTS.mono, fontSize: 11, color: c.muted }}>7d</span>
                  <span
                    style={{
                      fontFamily: FONTS.mono,
                      fontSize: 11,
                      fontWeight: 600,
                      padding: "2px 8px",
                      borderRadius: 999,
                      backgroundColor: c.ink,
                      color: c.bg,
                    }}
                  >
                    30d
                  </span>
                  <span style={{ fontFamily: FONTS.mono, fontSize: 11, color: c.muted }}>90d</span>
                  <span
                    style={{
                      marginLeft: 6,
                      fontFamily: FONTS.mono,
                      fontSize: 11,
                      padding: "2px 8px",
                      borderRadius: 999,
                      border: `1px solid ${c.subtleLine}`,
                      color: c.mutedLight,
                    }}
                  >
                    PostHog ↗
                  </span>
                </div>
              </div>

              <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
                <span style={{ fontSize: 32, fontWeight: 600, color: c.ink, letterSpacing: "-0.03em", fontFamily: FONTS.mono }}>
                  {frame >= parallelCue ? "5.2%" : "4.2%"}
                </span>
                <span
                  style={{
                    fontFamily: FONTS.mono,
                    fontSize: 11,
                    fontWeight: 600,
                    padding: "2px 7px",
                    borderRadius: 5,
                    backgroundColor: c.tagEmeraldBg,
                    color: c.tagEmeraldFg,
                  }}
                >
                  {frame >= parallelCue ? "+24%" : "+8%"}
                </span>
                <span style={{ fontSize: 12, color: c.muted }}>
                  Rolling 7-day conversion (target: 5.0%)
                </span>
              </div>

              <svg width={536} height={180} viewBox="0 0 540 180" style={{ overflow: "visible" }}>
                {[38, 92, 148].map((y, idx) => (
                  <g key={y}>
                    <line
                      x1={24}
                      y1={y}
                      x2={526}
                      y2={y}
                      stroke={idx === 2 ? c.chartAxis : c.chartGrid}
                      strokeDasharray={idx === 2 ? undefined : "3 3"}
                      strokeWidth={1}
                    />
                    <text x={14} y={y + 4} textAnchor="end" fill={c.muted} fontFamily={FONTS.mono} fontSize={10}>
                      {idx === 0 ? "6%" : idx === 1 ? "4%" : "2%"}
                    </text>
                  </g>
                ))}

                <path
                  d={curvePath}
                  fill="none"
                  stroke={c.ink}
                  strokeWidth={2.4}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray={curveLen}
                  strokeDashoffset={curveLen * (1 - curveProgress)}
                />

                {curveProgress > 0.9 && (
                  <circle cx={520} cy={68} r={4.5} fill={c.bg} stroke={c.ink} strokeWidth={2.2} />
                )}
              </svg>

              <div
                style={{
                  padding: "10px 14px",
                  borderRadius: 10,
                  backgroundColor: c.bg,
                  border: `1px solid ${c.hairline}`,
                  display: "flex",
                  justifyContent: "space-between",
                  fontFamily: FONTS.mono,
                  fontSize: 12,
                  color: c.mutedLight,
                }}
              >
                <span>0-token Safescript watch</span>
                <span style={{ color: c.emerald }}>● parallel subagents active</span>
              </div>
            </div>
          </div>
        </DeclareWindow>
      </BeatStage>
    </SceneCanvas>
  );
};
