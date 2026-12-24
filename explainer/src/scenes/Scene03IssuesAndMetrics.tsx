import React from "react";
import { Audio, interpolate, Sequence, staticFile, useCurrentFrame } from "remotion";
import { BeatStage, SceneCanvas } from "../components/CanvasPrimitives";
import { DeclareWindow } from "../components/DeclareWindow";
import { CALM_SHARP, FONTS, useExplainerTheme } from "../theme";
import { cueFrame, getScene, TIMING } from "../timing";

const QUICK_SWITCH_PROJECTS = [
  {
    project: "checkout-app",
    number: "#104",
    tag: "needs decision",
    title: "Keep 7-day free trial or switch to usage-based starter tier?",
    body: "Compared 14 days of live conversion data across 420 signups. The 7-day trial converts 2.1× faster with zero support tickets. Ready to lock this into the wiki?",
    actions: ["Keep 7-day trial", "Switch to usage tier"],
  },
  {
    project: "billing-api",
    number: "#42",
    tag: "vault secret",
    title: "Add Stripe webhook signing secret for staging replay",
    body: "Patched the null payload crash and local tests are green. Grant STRIPE_WEBHOOK_SECRET scoped to api.stripe.com and I will verify staging and merge.",
    actions: ["Save to Vault", "Snooze"],
  },
  {
    project: "docs-site",
    number: "#19",
    tag: "pull request",
    title: "Review quickstart rewrite and live curl verification",
    body: "Tested all 6 curl examples against production and removed 3 deprecated auth steps. Everything passes CI; approve to publish.",
    actions: ["Approve & merge", "Request tweak"],
  },
] as const;

export const Scene03IssuesAndMetrics: React.FC = () => {
  const c = useExplainerTheme();
  const frame = useCurrentFrame();
  const scene = getScene("03-issues-and-metrics");

  // Paragraph 1 cues: Contrast Chat ("assumes you hold full history") vs Declare ("one self-contained message" -> "context switching across projects")
  const historyCue = cueFrame(scene, /history/i, 0.14);
  const declareCue = cueFrame(scene, /Declare/i, 0.24);
  const condenseCue = cueFrame(scene, /condense/i, 0.30);
  const switchingCue = cueFrame(scene, /switching/i, 0.45);

  // Paragraph 2 cues (after 0.75s paragraph pause)
  const claireCue = cueFrame(scene, /Claire/i, 0.58);
  const brokenCue = cueFrame(scene, /broken/i, 0.65);
  const embedsCue = cueFrame(scene, /embeds/i, 0.74);
  const parallelCue = cueFrame(scene, /parallel/i, 0.91);

  const beat3BSwitch = Math.max(claireCue - 8, switchingCue + 36);

  // Beat 3A: Left chat card appears first -> Right real Declare 1-message issue springs in on "In Declare..." -> cycles projects on "context switching"
  const declareCardOp = interpolate(frame, [declareCue - 4, condenseCue + 4], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const chatDim = interpolate(frame, [declareCue, condenseCue + 8], [1, 0.45], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  const activeProjectIdx =
    frame >= switchingCue + 24
      ? 2
      : frame >= switchingCue + 4
        ? 1
        : 0;
  const activeIssue = QUICK_SWITCH_PROJECTS[activeProjectIdx];

  // Beat 3B: Live monochrome metric widget curve
  const curveProgress = interpolate(
    frame,
    [embedsCue - 6, parallelCue + 8],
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
      <Sequence from={Math.max(0, declareCue)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.24} />
      </Sequence>
      <Sequence from={Math.max(0, switchingCue + 4)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.2} />
      </Sequence>
      <Sequence from={Math.max(0, beat3BSwitch - 2)}>
        <Audio src={staticFile(TIMING.sfx.whoosh)} volume={0.22} />
      </Sequence>
      <Sequence from={Math.max(0, parallelCue)}>
        <Audio src={staticFile(TIMING.sfx.confirm)} volume={0.26} />
      </Sequence>

      {/* Beat 3A: Direct side-by-side visual contrast — Chat (assumes full history) vs Declare (1 self-contained message) */}
      <BeatStage fromFrame={0} toFrame={beat3BSwitch - 6}>
        <div
          style={{
            width: 1280,
            display: "flex",
            gap: 28,
            alignItems: "stretch",
          }}
        >
          {/* LEFT: Cluttered chat assuming you hold 12h of history in your head */}
          <div
            style={{
              width: 470,
              opacity: chatDim,
              borderRadius: 20,
              backgroundColor: c.chatWindowBg,
              border: `1.5px solid ${frame >= historyCue ? c.coralBorder : c.subtleLine}`,
              boxShadow: c.windowShadow,
              padding: "20px 22px",
              display: "flex",
              flexDirection: "column",
              gap: 14,
              flexShrink: 0,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span style={{ fontFamily: FONTS.mono, fontSize: 13, fontWeight: 700, color: c.mutedLight }}>
                CHAT THREAD · 48 MSGS
              </span>
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 11,
                  fontWeight: 600,
                  padding: "3px 9px",
                  borderRadius: 999,
                  backgroundColor: c.coralSoft,
                  color: c.coral,
                }}
              >
                ASSUMES FULL HISTORY
              </span>
            </div>

            {[
              { who: "AGENT · 04:12", text: "Reverted the change from earlier, trying option B..." },
              { who: "AGENT · 06:40", text: "Wait, that broke the fixture from yesterday's run." },
              { who: "AGENT · 09:15", text: "Should I keep going with the original plan or stop?" },
              { who: "YOU · 12:04", text: "Wait, which branch? What changed since last night?" },
            ].map((m, idx) => (
              <div
                key={m.who}
                style={{
                  padding: "11px 14px",
                  borderRadius: 12,
                  backgroundColor: idx === 3 ? c.chatUserBubbleBg : c.surface,
                  border: `1px solid ${idx === 3 ? c.chatUserBubbleBorder : c.hairline}`,
                  display: "flex",
                  flexDirection: "column",
                  gap: 4,
                }}
              >
                <span style={{ fontFamily: FONTS.mono, fontSize: 10, color: idx === 3 ? c.amber : c.muted }}>
                  {m.who}
                </span>
                <span style={{ fontSize: 15, color: c.inkSoft, lineHeight: 1.38 }}>
                  {m.text}
                </span>
              </div>
            ))}
          </div>

          {/* RIGHT: Crisp Declare 1-Message Issue (reveals on "In Declare..." & switches projects on "context switching") */}
          <div
            style={{
              flex: 1,
              opacity: declareCardOp,
              transform: `translateX(${interpolate(declareCardOp, [0, 1], [24, 0])}px)`,
              borderRadius: 20,
              backgroundColor: c.bg,
              border: `1.5px solid ${c.emeraldBorder}`,
              boxShadow: c.windowShadow,
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            }}
          >
            {/* Top project switcher bar showing instant context switching */}
            <div
              style={{
                padding: "14px 22px",
                borderBottom: `1px solid ${c.hairline}`,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {QUICK_SWITCH_PROJECTS.map((proj, idx) => {
                  const isActive = idx === activeProjectIdx;
                  return (
                    <span
                      key={proj.project}
                      style={{
                        fontFamily: FONTS.mono,
                        fontSize: 12,
                        fontWeight: isActive ? 700 : 500,
                        padding: "4px 11px",
                        borderRadius: 999,
                        backgroundColor: isActive ? c.ink : c.chipBg,
                        color: isActive ? c.bg : c.mutedLight,
                      }}
                    >
                      {proj.project} {proj.number}
                    </span>
                  );
                })}
              </div>

              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 11,
                  fontWeight: 700,
                  padding: "4px 10px",
                  borderRadius: 999,
                  backgroundColor: c.emeraldSoft,
                  color: c.emerald,
                  whiteSpace: "nowrap",
                }}
              >
                1 MESSAGE · FULL CONTEXT
              </span>
            </div>

            {/* Single self-contained issue body */}
            <div
              style={{
                flex: 1,
                padding: "24px 28px",
                display: "flex",
                flexDirection: "column",
                gap: 16,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, fontFamily: FONTS.mono, fontSize: 12 }}>
                  <span style={{ padding: "2px 9px", borderRadius: 999, backgroundColor: c.ink, color: c.bg, fontWeight: 700 }}>
                    claire
                  </span>
                  <span style={{ color: c.muted }}>{activeIssue.number}</span>
                  <span style={{ padding: "2px 8px", borderRadius: 6, backgroundColor: c.tagAmberBg, color: c.tagAmberFg }}>
                    {activeIssue.tag}
                  </span>
                </div>
                <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: c.muted }}>
                  assignee: you
                </span>
              </div>

              <div style={{ fontSize: 24, fontWeight: 700, color: c.ink, letterSpacing: "-0.02em", lineHeight: 1.25 }}>
                {activeIssue.title}
              </div>

              <div style={{ fontSize: 18, color: c.inkSoft, lineHeight: 1.55 }}>
                {activeIssue.body}
              </div>

              {/* Authentic quick-reply action pills */}
              <div style={{ marginTop: "auto", display: "flex", alignItems: "center", gap: 12, paddingTop: 8 }}>
                <span
                  style={{
                    padding: "10px 20px",
                    borderRadius: 999,
                    backgroundColor: c.ink,
                    color: c.bg,
                    fontSize: 14,
                    fontWeight: 600,
                  }}
                >
                  {activeIssue.actions[0]}
                </span>
                <span
                  style={{
                    padding: "10px 20px",
                    borderRadius: 999,
                    border: `1px solid ${c.subtleLine}`,
                    backgroundColor: c.surface,
                    color: c.inkSoft,
                    fontSize: 14,
                    fontWeight: 500,
                  }}
                >
                  {activeIssue.actions[1]}
                </span>
              </div>
            </div>
          </div>
        </div>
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
                active: frame >= brokenCue - 4,
              },
              {
                num: "#105",
                tag: "constraint",
                tagBg: c.tagAmberBg,
                tagCol: c.tagAmberFg,
                title: "Add regression test for null webhook replay",
                meta: "CI suite · assignee: Claire · running",
                delay: 12,
                active: frame >= parallelCue - 16,
              },
              {
                num: "#106",
                tag: "goal",
                tagBg: c.tagEmeraldBg,
                tagCol: c.tagEmeraldFg,
                title: "Verify staging deploy holds 5% conversion lift",
                meta: "Goal #2 · assignee: Claire in 4 hours",
                delay: 24,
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
