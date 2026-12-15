import React from "react";
import { Audio, interpolate, Sequence, staticFile, useCurrentFrame } from "remotion";
import { SceneCanvas } from "../components/CanvasPrimitives";
import { DeclareWindow, StatusPill } from "../components/DeclareWindow";
import { CALM_SHARP, COLORS, FONTS } from "../theme";
import { cueFrame, getScene, TIMING } from "../timing";

interface IssueSpec {
  number: string;
  title: string;
  subtitle: string;
  tag: string;
  tagColor: string;
  tagBg: string;
  enterCue: number;
  startWorkCue: number;
  finalStatus: "In Progress" | "Queued";
}

export const Scene03IssuesAndMetrics: React.FC = () => {
  const frame = useCurrentFrame();
  const scene = getScene("03-issues-and-metrics");

  const driftCue = cueFrame(scene, /drift/i, 0.24);
  const createsCue = cueFrame(scene, /creates/i, 0.28);
  const fixingCue = cueFrame(scene, /fixing/i, 0.39);
  const addingCue = cueFrame(scene, /adding/i, 0.46);
  const verifyingCue = cueFrame(scene, /verifying/i, 0.54);
  const embedsCue = cueFrame(scene, /embeds/i, 0.62);
  const safescriptCue = cueFrame(scene, /SafeScript/i, 0.66);
  const triggersCue = cueFrame(scene, /triggers/i, 0.85);
  const pickingCue = cueFrame(scene, /picking/i, 0.88);

  const issues: IssueSpec[] = [
    {
      number: "#104",
      title: "Fix /api/checkout 500",
      subtitle: "Constraint #1 · unhandled null Stripe webhook payload",
      tag: "violation",
      tagColor: COLORS.coral,
      tagBg: "rgba(244, 63, 94, 0.16)",
      enterCue: fixingCue - 8,
      startWorkCue: Math.min(verifyingCue + 24, pickingCue - 40),
      finalStatus: "In Progress",
    },
    {
      number: "#105",
      title: "Add regression test",
      subtitle: "Cover checkout null-event replay in CI suite",
      tag: "constraint",
      tagColor: COLORS.amber,
      tagBg: "rgba(245, 158, 11, 0.16)",
      enterCue: addingCue - 6,
      startWorkCue: pickingCue - 12,
      finalStatus: "In Progress",
    },
    {
      number: "#106",
      title: "Verify staging deploy",
      subtitle: "Confirm 0% 500s & +5% conversion goal before closing",
      tag: "goal",
      tagColor: COLORS.emerald,
      tagBg: "rgba(52, 211, 153, 0.16)",
      enterCue: verifyingCue - 6,
      startWorkCue: pickingCue + 6,
      finalStatus: "Queued",
    },
  ];

  const visibleCount = issues.filter((i) => frame >= i.enterCue + 4).length;

  // Compact top banner contrasting chat logs vs live state (fades smoothly once Claire creates issues)
  const contrastBannerOp = interpolate(
    frame,
    [0, 12, driftCue - 18, driftCue + 4],
    [0.85, 1, 1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: CALM_SHARP },
  );

  // Live SafeScript chart draws across right column
  const widgetFocus = interpolate(
    frame,
    [embedsCue - 12, safescriptCue + 10],
    [0.45, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: CALM_SHARP },
  );
  const curveProgress = interpolate(
    frame,
    [driftCue, triggersCue + 10],
    [0.18, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: CALM_SHARP },
  );
  const driftDotOp = interpolate(frame, [driftCue + 6, driftCue + 22], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const triggerBadgeOp = interpolate(
    frame,
    [triggersCue - 14, triggersCue + 4],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: CALM_SHARP },
  );

  const curvePath =
    "M 18 96 C 68 88, 108 92, 150 82 C 186 74, 212 146, 248 162 C 284 176, 326 112, 376 72 C 402 52, 424 46, 444 42";
  const curveLen = 580;

  return (
    <SceneCanvas scene={scene} chapterIndex={3} chapterTotal={5}>
      <Sequence from={scene.leadInFrames}>
        <Audio src={staticFile(scene.audio)} volume={1} />
      </Sequence>
      <Sequence from={Math.max(0, driftCue)}>
        <Audio src={staticFile(TIMING.sfx.alert)} volume={0.26} />
      </Sequence>
      <Sequence from={Math.max(0, fixingCue - 6)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.3} />
      </Sequence>
      <Sequence from={Math.max(0, addingCue - 4)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.3} />
      </Sequence>
      <Sequence from={Math.max(0, verifyingCue - 4)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.3} />
      </Sequence>
      <Sequence from={Math.max(0, safescriptCue)}>
        <Audio src={staticFile(TIMING.sfx.whoosh)} volume={0.24} />
      </Sequence>
      <Sequence from={Math.max(0, pickingCue)}>
        <Audio src={staticFile(TIMING.sfx.confirm)} volume={0.3} />
      </Sequence>

      <DeclareWindow
        activeTab="Issues"
        issueCount={visibleCount}
        width={1268}
        height={684}
        rightSlot={
          <StatusPill
            label={
              frame >= pickingCue - 12
                ? "Claire: working on #104, #105"
                : frame >= createsCue
                  ? "Claire: creating issues from spec"
                  : "Live State · No Chat Logs"
            }
            color={frame >= driftCue ? COLORS.emerald : COLORS.amber}
            bg={
              frame >= driftCue
                ? "rgba(52, 211, 153, 0.14)"
                : "rgba(245, 158, 11, 0.14)"
            }
            pulse={frame >= createsCue}
          />
        }
      >
        {/* Left column: Issue Queue auto-populating from living spec */}
        <div
          style={{
            flex: 1,
            padding: "24px 28px",
            display: "flex",
            flexDirection: "column",
            gap: 16,
            borderRight: `1px solid ${COLORS.subtleLine}`,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <span style={{ fontSize: 22, fontWeight: 700, color: COLORS.ink }}>
                Open Issues
              </span>
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 13,
                  color: COLORS.muted,
                  padding: "3px 9px",
                  borderRadius: 6,
                  backgroundColor: "rgba(244, 241, 234, 0.06)",
                }}
              >
                auto-created from spec v14
              </span>
            </div>
            <span
              style={{
                fontFamily: FONTS.mono,
                fontSize: 13,
                color: visibleCount > 0 ? COLORS.emerald : COLORS.muted,
              }}
            >
              {visibleCount} / 3 ACTIVE
            </span>
          </div>

          {/* Brief opening callout before issues cascade in */}
          {contrastBannerOp > 0.02 && visibleCount === 0 && (
            <div
              style={{
                padding: "16px 20px",
                borderRadius: 14,
                backgroundColor: "rgba(245, 158, 11, 0.08)",
                border: "1px solid rgba(245, 158, 11, 0.28)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                opacity: contrastBannerOp,
              }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <span
                  style={{
                    fontFamily: FONTS.mono,
                    fontSize: 12,
                    color: COLORS.amber,
                    letterSpacing: "0.1em",
                  }}
                >
                  CURRENT STATE · NOT CHAT HISTORY
                </span>
                <span style={{ fontSize: 17, color: COLORS.inkSoft }}>
                  Claire diffs spec constraints against live production telemetry...
                </span>
              </div>
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 13,
                  color: COLORS.muted,
                }}
              >
                0 threads
              </span>
            </div>
          )}

          {/* Animated Issue Cards */}
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {issues.map((issue) => {
              const enter = interpolate(
                frame,
                [issue.enterCue, issue.enterCue + 12],
                [0, 1],
                {
                  extrapolateLeft: "clamp",
                  extrapolateRight: "clamp",
                  easing: CALM_SHARP,
                },
              );
              if (enter <= 0.005) return null;

              const isWorking = frame >= issue.startWorkCue;
              const statusLabel = isWorking ? issue.finalStatus : "Open";
              const statusColor =
                isWorking && issue.finalStatus === "In Progress"
                  ? COLORS.emerald
                  : isWorking
                    ? COLORS.amber
                    : COLORS.inkSoft;
              const statusBg =
                isWorking && issue.finalStatus === "In Progress"
                  ? "rgba(52, 211, 153, 0.15)"
                  : isWorking
                    ? "rgba(245, 158, 11, 0.14)"
                    : "rgba(244, 241, 234, 0.08)";

              return (
                <div
                  key={issue.number}
                  style={{
                    padding: "16px 20px",
                    borderRadius: 15,
                    backgroundColor:
                      isWorking && issue.finalStatus === "In Progress"
                        ? "rgba(52, 211, 153, 0.055)"
                        : "rgba(244, 241, 234, 0.035)",
                    border: `1.5px solid ${
                      isWorking && issue.finalStatus === "In Progress"
                        ? "rgba(52, 211, 153, 0.36)"
                        : "rgba(244, 241, 234, 0.12)"
                    }`,
                    display: "flex",
                    flexDirection: "column",
                    gap: 10,
                    opacity: enter,
                    transform: `translateY(${interpolate(enter, [0, 1], [16, 0])}px)`,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 12,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 11 }}>
                      <span
                        style={{
                          fontFamily: FONTS.mono,
                          fontSize: 16,
                          fontWeight: 700,
                          color: COLORS.muted,
                        }}
                      >
                        {issue.number}
                      </span>
                      <span
                        style={{
                          fontSize: 21,
                          fontWeight: 600,
                          color: COLORS.ink,
                          letterSpacing: "-0.01em",
                        }}
                      >
                        {issue.title}
                      </span>
                      <span
                        style={{
                          fontFamily: FONTS.mono,
                          fontSize: 12,
                          fontWeight: 600,
                          padding: "3px 9px",
                          borderRadius: 6,
                          backgroundColor: issue.tagBg,
                          color: issue.tagColor,
                          textTransform: "lowercase",
                        }}
                      >
                        {issue.tag}
                      </span>
                    </div>

                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 7,
                        padding: "4px 11px",
                        borderRadius: 999,
                        backgroundColor: statusBg,
                        border: `1px solid ${statusColor}55`,
                        fontFamily: FONTS.mono,
                        fontSize: 12,
                        fontWeight: 600,
                        color: statusColor,
                        whiteSpace: "nowrap",
                      }}
                    >
                      <span
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: "50%",
                          backgroundColor: statusColor,
                        }}
                      />
                      {statusLabel}
                    </span>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                    }}
                  >
                    <span style={{ fontSize: 15, color: COLORS.muted }}>
                      {issue.subtitle}
                    </span>
                    <span
                      style={{
                        fontFamily: FONTS.mono,
                        fontSize: 13,
                        color: isWorking ? COLORS.emerald : COLORS.muted,
                      }}
                    >
                      assignee: Claire
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right column: Embedded Live SafeScript Metric Widget */}
        <div
          style={{
            width: 500,
            padding: "24px 26px",
            backgroundColor: "rgba(11, 14, 18, 0.5)",
            display: "flex",
            flexDirection: "column",
            gap: 16,
            flexShrink: 0,
            opacity: widgetFocus,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <span
              style={{
                fontFamily: FONTS.mono,
                fontSize: 13,
                fontWeight: 600,
                letterSpacing: "0.1em",
                color: COLORS.emerald,
              }}
            >
              LIVE SAFESCRIPT WIDGET
            </span>
            <span
              style={{
                fontFamily: FONTS.mono,
                fontSize: 11,
                fontWeight: 600,
                padding: "3px 9px",
                borderRadius: 999,
                backgroundColor: "rgba(52, 211, 153, 0.14)",
                border: "1px solid rgba(52, 211, 153, 0.4)",
                color: COLORS.emerald,
                opacity: Math.max(0.35, triggerBadgeOp),
              }}
            >
              0-TOKEN TRIGGER
            </span>
          </div>

          {/* Metric card */}
          <div
            style={{
              padding: "18px 20px",
              borderRadius: 16,
              backgroundColor: "#141820",
              border: `1.5px solid ${
                frame >= embedsCue
                  ? "rgba(52, 211, 153, 0.35)"
                  : "rgba(244, 241, 234, 0.12)"
              }`,
              display: "flex",
              flexDirection: "column",
              gap: 14,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
              <div>
                <div style={{ fontSize: 18, fontWeight: 600, color: COLORS.ink }}>
                  Checkout Health &amp; Conversion
                </div>
                <div style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.muted, marginTop: 2 }}>
                  embedded beside ## Goals
                </div>
              </div>
              <div style={{ textAlign: "right" }}>
                <div
                  style={{
                    fontFamily: FONTS.mono,
                    fontSize: 24,
                    fontWeight: 700,
                    color: frame >= pickingCue ? COLORS.emerald : COLORS.coral,
                  }}
                >
                  {frame >= pickingCue ? "+5.2%" : "-3.1%"}
                </div>
                <div style={{ fontFamily: FONTS.mono, fontSize: 11, color: COLORS.muted }}>
                  WoW delta
                </div>
              </div>
            </div>

            {/* Compact SVG chart */}
            <svg width={448} height={210} viewBox="0 0 460 210" style={{ overflow: "visible" }}>
              <line
                x1={18}
                y1={188}
                x2={446}
                y2={188}
                stroke={COLORS.subtleLine}
                strokeWidth={1.5}
              />
              {/* Threshold line */}
              <line
                x1={18}
                y1={122}
                x2={446}
                y2={122}
                stroke={COLORS.amber}
                strokeWidth={2}
                strokeDasharray="7 7"
                opacity={0.75}
              />
              <text
                x={444}
                y={114}
                textAnchor="end"
                fill={COLORS.amber}
                fontFamily={FONTS.mono}
                fontSize={12}
              >
                THRESHOLD +5%
              </text>

              {/* Curve */}
              <path
                d={curvePath}
                fill="none"
                stroke={COLORS.emerald}
                strokeWidth={4}
                strokeLinecap="round"
                strokeDasharray={curveLen}
                strokeDashoffset={curveLen * (1 - curveProgress)}
              />

              {/* Drift dot triggering #104 */}
              <g opacity={driftDotOp} transform="translate(248, 162)">
                <circle cx={0} cy={0} r={7} fill={COLORS.coral} />
                <circle
                  cx={0}
                  cy={0}
                  r={16}
                  fill="none"
                  stroke={COLORS.coral}
                  strokeWidth={2}
                  opacity={0.6}
                />
                <text
                  x={0}
                  y={36}
                  textAnchor="middle"
                  fill={COLORS.coral}
                  fontFamily={FONTS.mono}
                  fontSize={12}
                  fontWeight={600}
                >
                  DRIFT → OPENED #104
                </text>
              </g>

              {/* Peak recovery dot */}
              {curveProgress > 0.92 && (
                <g transform="translate(444, 42)">
                  <circle cx={0} cy={0} r={7} fill={COLORS.emerald} />
                  <circle cx={0} cy={0} r={16} fill={COLORS.emeraldSoft} />
                </g>
              )}
            </svg>

            {/* SafeScript zero-token trigger code snippet */}
            <div
              style={{
                padding: "10px 13px",
                borderRadius: 10,
                backgroundColor: "rgba(11, 14, 18, 0.85)",
                border: `1px solid ${COLORS.subtleLine}`,
                fontFamily: FONTS.mono,
                fontSize: 13,
                color: COLORS.inkSoft,
                lineHeight: 1.45,
              }}
            >
              <span style={{ color: COLORS.muted }}>safescript · </span>
              <span style={{ color: COLORS.emerald }}>if</span> (errRate &gt; 0 || wow &lt; 5%){" "}
              <span style={{ color: COLORS.amber }}>wake(claire)</span>
            </div>
          </div>

          {/* Mini summary row */}
          <div
            style={{
              display: "flex",
              gap: 10,
            }}
          >
            {[
              { label: "ERROR RATE", val: frame >= pickingCue ? "patching..." : "12.0%", col: frame >= pickingCue ? COLORS.amber : COLORS.coral },
              { label: "LATENCY P95", val: "1.9s", col: COLORS.emerald },
            ].map((stat) => (
              <div
                key={stat.label}
                style={{
                  flex: 1,
                  padding: "12px 14px",
                  borderRadius: 12,
                  backgroundColor: "rgba(244, 241, 234, 0.035)",
                  border: `1px solid ${COLORS.subtleLine}`,
                }}
              >
                <div style={{ fontFamily: FONTS.mono, fontSize: 11, color: COLORS.muted }}>
                  {stat.label}
                </div>
                <div
                  style={{
                    fontFamily: FONTS.mono,
                    fontSize: 20,
                    fontWeight: 700,
                    color: stat.col,
                    marginTop: 4,
                  }}
                >
                  {stat.val}
                </div>
              </div>
            ))}
          </div>
        </div>
      </DeclareWindow>
    </SceneCanvas>
  );
};
