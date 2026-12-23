import React from "react";
import { Audio, interpolate, Sequence, staticFile, useCurrentFrame } from "remotion";
import { BeatStage, SceneCanvas } from "../components/CanvasPrimitives";
import { DeclareWindow, StatusPill } from "../components/DeclareWindow";
import { CALM_SHARP, COLORS, FONTS } from "../theme";
import { cueFrame, getScene, TIMING } from "../timing";

const NEW_GOAL = "Checkout conversion grows 5% week over week";

export const Scene02LivingDoc: React.FC = () => {
  const frame = useCurrentFrame();
  const scene = getScene("02-living-doc");

  const declareSpecCue = cueFrame(scene, /^declare$/i, 0.32);
  const controlCue = cueFrame(scene, /control/i, 0.41);
  const reconcilesCue = cueFrame(scene, /reconciles/i, 0.45);
  const declareBrandCue = cueFrame(scene, /^Declare$/, 0.52);
  const writeCue = cueFrame(scene, /maintain|wiki/i, 0.7);
  const constraintsCue = cueFrame(scene, /Constraints/i, 0.78);
  const goalsCue = cueFrame(scene, /Goals/i, 0.81);
  const claireCue = cueFrame(scene, /Claire/i, 0.85);
  const reconcilingCue = cueFrame(scene, /reconciling/i, 0.88);

  // Beat 2A: K8s control plane morphing into Declare
  const drawLoop = interpolate(frame, [10, 56], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const morph = interpolate(frame, [controlCue, reconcilesCue + 14], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const pulseAngle = interpolate(frame, [0, declareBrandCue], [0, Math.PI * 3.8]);
  const pulseX = 640 + Math.cos(pulseAngle) * 290;
  const pulseY = 230 + Math.sin(pulseAngle) * 135;

  const isMorphed = morph > 0.5;
  const labelOpacity = isMorphed
    ? interpolate(morph, [0.5, 0.85], [0, 1], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      })
    : interpolate(morph, [0.15, 0.5], [1, 0], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      });

  // Beat 2B: Live Markdown Doc typing a Goal line with green diff highlight
  const typeStart = Math.max(declareBrandCue + 24, writeCue - 12);
  const typeEnd = Math.max(typeStart + 55, claireCue - 4);
  const typedCount = Math.floor(
    interpolate(frame, [typeStart, typeEnd], [0, NEW_GOAL.length], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    }),
  );
  const isTyping = frame >= typeStart && typedCount < NEW_GOAL.length;
  const isGoalCommitted = frame >= typeEnd - 4;
  const isReconciling = frame >= claireCue - 2;
  const cursorVisible = isTyping || Math.floor(frame / 12) % 2 === 0;

  const constraintsFocus = interpolate(
    frame,
    [constraintsCue - 8, constraintsCue + 8],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: CALM_SHARP },
  );
  const goalsFocus = interpolate(
    frame,
    [typeStart - 8, typeStart + 10],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: CALM_SHARP },
  );
  const diffBarOpacity = interpolate(
    frame,
    [typeStart, typeStart + 12],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: CALM_SHARP },
  );
  const sideLog1Op = interpolate(frame, [typeEnd - 4, typeEnd + 10], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const sideLog2Op = interpolate(frame, [claireCue, claireCue + 12], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const sideLog3Op = interpolate(
    frame,
    [reconcilingCue + 12, reconcilingCue + 26],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: CALM_SHARP },
  );

  return (
    <SceneCanvas scene={scene} chapterIndex={2} chapterTotal={5}>
      <Sequence from={scene.leadInFrames}>
        <Audio src={staticFile(scene.audio)} volume={1} />
      </Sequence>
      <Sequence from={Math.max(0, declareSpecCue)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.28} />
      </Sequence>
      <Sequence from={Math.max(0, reconcilesCue)}>
        <Audio src={staticFile(TIMING.sfx.confirm)} volume={0.28} />
      </Sequence>
      <Sequence from={Math.max(0, declareBrandCue - 2)}>
        <Audio src={staticFile(TIMING.sfx.whoosh)} volume={0.26} />
      </Sequence>
      <Sequence from={Math.max(0, typeStart)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.25} />
      </Sequence>
      <Sequence from={Math.max(0, claireCue)}>
        <Audio src={staticFile(TIMING.sfx.confirm)} volume={0.32} />
      </Sequence>

      {/* Beat 2A: K8s control plane -> Declare reconciliation loop */}
      <BeatStage fromFrame={0} toFrame={declareBrandCue - 4}>
        <svg
          width={1280}
          height={480}
          viewBox="0 0 1280 480"
          style={{ overflow: "visible" }}
        >
          <ellipse
            cx={640}
            cy={230}
            rx={290}
            ry={135}
            fill="none"
            stroke={COLORS.emerald}
            strokeWidth={4.5}
            strokeDasharray={1400}
            strokeDashoffset={1400 * (1 - drawLoop)}
            opacity={0.82}
          />

          {drawLoop > 0.85 && (
            <g>
              <circle cx={pulseX} cy={pulseY} r={10} fill={COLORS.emerald} />
              <circle cx={pulseX} cy={pulseY} r={22} fill={COLORS.emeraldSoft} />
            </g>
          )}

          {/* Left node */}
          <g transform="translate(260, 230)">
            <circle
              cx={0}
              cy={0}
              r={92}
              fill={COLORS.bg}
              stroke={COLORS.ink}
              strokeWidth={4}
            />
            <text
              x={0}
              y={-6}
              textAnchor="middle"
              fill={COLORS.ink}
              fontFamily={FONTS.sans}
              fontSize={24}
              fontWeight={700}
              opacity={labelOpacity}
            >
              {isMorphed ? "Living Wiki" : "Desired"}
            </text>
            <text
              x={0}
              y={24}
              textAnchor="middle"
              fill={isMorphed ? COLORS.emerald : COLORS.muted}
              fontFamily={FONTS.mono}
              fontSize={18}
              opacity={labelOpacity}
            >
              {isMorphed ? "WIKI + ISSUES" : "YAML"}
            </text>
          </g>

          {/* Top center node */}
          <g transform="translate(640, 95)">
            <rect
              x={-136}
              y={-38}
              width={272}
              height={76}
              rx={38}
              fill={COLORS.bg}
              stroke={COLORS.emerald}
              strokeWidth={4}
            />
            <text
              x={0}
              y={8}
              textAnchor="middle"
              fill={COLORS.emerald}
              fontFamily={FONTS.sans}
              fontSize={27}
              fontWeight={700}
              opacity={labelOpacity}
            >
              {isMorphed ? "Claire" : "Control Plane"}
            </text>
          </g>

          {/* Right node */}
          <g transform="translate(1020, 230)">
            <circle
              cx={0}
              cy={0}
              r={92}
              fill={COLORS.bg}
              stroke={COLORS.ink}
              strokeWidth={4}
            />
            <text
              x={0}
              y={-6}
              textAnchor="middle"
              fill={COLORS.ink}
              fontFamily={FONTS.sans}
              fontSize={24}
              fontWeight={700}
              opacity={labelOpacity}
            >
              {isMorphed ? "Reality" : "Cluster"}
            </text>
            <text
              x={0}
              y={24}
              textAnchor="middle"
              fill={COLORS.amber}
              fontFamily={FONTS.mono}
              fontSize={17}
              opacity={labelOpacity}
            >
              {isMorphed ? "CODE · APIS" : "PODS"}
            </text>
          </g>

          <text
            x={640}
            y={428}
            textAnchor="middle"
            fill={isMorphed ? COLORS.emerald : COLORS.muted}
            fontFamily={FONTS.mono}
            fontSize={22}
            fontWeight={600}
            letterSpacing="0.16em"
            opacity={drawLoop}
          >
            {isMorphed
              ? "KUBERNETES FOR COMPANIES"
              : "CONTINUOUSLY RECONCILE REALITY"}
          </text>
        </svg>
      </BeatStage>

      {/* Beat 2B: Real Declare Living Markdown Doc UI with live goal typing + green diff */}
      <BeatStage fromFrame={declareBrandCue - 2}>
        <DeclareWindow
          activeTab="Document"
          issueCount={isReconciling ? 3 : 0}
          width={1256}
          height={680}
          rightSlot={
            <>
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 13,
                  color: COLORS.muted,
                  padding: "5px 10px",
                  borderRadius: 8,
                  border: `1px solid ${COLORS.subtleLine}`,
                }}
              >
                {isGoalCommitted ? "v14 · saved" : "v13 · editing"}
              </span>
              <StatusPill
                label={
                  isReconciling
                    ? "Claire: reconciling wiki..."
                    : "Claire: watching wiki"
                }
                color={isReconciling ? COLORS.emerald : COLORS.muted}
                bg={
                  isReconciling
                    ? "rgba(52, 211, 153, 0.14)"
                    : "rgba(244, 241, 234, 0.06)"
                }
                pulse={isReconciling}
              />
            </>
          }
        >
          {/* Left: Living Markdown Document Pane */}
          <div
            style={{
              flex: 1,
              padding: "30px 42px",
              display: "flex",
              flexDirection: "column",
              gap: 22,
              borderRight: `1px solid ${COLORS.subtleLine}`,
            }}
          >
            {/* Doc heading */}
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
              <div
                style={{
                  fontSize: 34,
                  fontWeight: 700,
                  letterSpacing: "-0.025em",
                  color: COLORS.ink,
                }}
              >
                <span style={{ color: COLORS.muted, fontFamily: FONTS.mono, fontWeight: 500, marginRight: 10 }}>
                  #
                </span>
                Project Wiki
              </div>
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 13,
                  color: COLORS.emerald,
                  letterSpacing: "0.08em",
                }}
              >
                LIVING PROJECT WIKI
              </span>
            </div>

            {/* ## Constraints section */}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 11,
                padding: "14px 18px",
                borderRadius: 14,
                backgroundColor:
                  constraintsFocus > 0.1
                    ? `rgba(52, 211, 153, ${0.06 * constraintsFocus})`
                    : "rgba(244, 241, 234, 0.025)",
                border: `1px solid ${
                  constraintsFocus > 0.1
                    ? "rgba(52, 211, 153, 0.28)"
                    : "rgba(244, 241, 234, 0.08)"
                }`,
              }}
            >
              <div
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 15,
                  fontWeight: 600,
                  letterSpacing: "0.08em",
                  color: COLORS.emerald,
                }}
              >
                ## Constraints
              </div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  fontSize: 21,
                  color: COLORS.ink,
                }}
              >
                <span style={{ color: COLORS.emerald, fontFamily: FONTS.mono }}>-</span>
                <span>There are no unhandled exceptions in production.</span>
              </div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  fontSize: 21,
                  color: COLORS.inkSoft,
                }}
              >
                <span style={{ color: COLORS.emerald, fontFamily: FONTS.mono }}>-</span>
                <span>p95 API latency stays under 5 seconds.</span>
              </div>
            </div>

            {/* ## Goals section with live typing cursor & green diff highlight */}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 12,
                padding: "16px 18px",
                borderRadius: 14,
                backgroundColor:
                  goalsFocus > 0.1
                    ? `rgba(245, 158, 11, ${0.05 * goalsFocus})`
                    : "rgba(244, 241, 234, 0.025)",
                border: `1px solid ${
                  goalsFocus > 0.1
                    ? "rgba(245, 158, 11, 0.32)"
                    : "rgba(244, 241, 234, 0.08)"
                }`,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <span
                  style={{
                    fontFamily: FONTS.mono,
                    fontSize: 15,
                    fontWeight: 600,
                    letterSpacing: "0.08em",
                    color: COLORS.amber,
                  }}
                >
                  ## Goals
                </span>
                {frame >= goalsCue - 15 && (
                  <span
                    style={{
                      fontFamily: FONTS.mono,
                      fontSize: 12,
                      color: COLORS.emerald,
                      padding: "2px 8px",
                      borderRadius: 6,
                      backgroundColor: "rgba(52, 211, 153, 0.14)",
                    }}
                  >
                    +1 line added
                  </span>
                )}
              </div>

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  fontSize: 21,
                  color: COLORS.inkSoft,
                  paddingLeft: 10,
                }}
              >
                <span style={{ color: COLORS.amber, fontFamily: FONTS.mono }}>-</span>
                <span>Zero failed checkouts on Stripe webhook events.</span>
              </div>

              {/* Live typed Goal line with green diff gutter + tint */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  padding: "11px 14px",
                  borderRadius: 10,
                  backgroundColor: "rgba(52, 211, 153, 0.13)",
                  borderLeft: `4px solid ${COLORS.emerald}`,
                  fontSize: 22,
                  fontWeight: 600,
                  color: COLORS.ink,
                  opacity: diffBarOpacity,
                  minHeight: 50,
                }}
              >
                <span
                  style={{
                    fontFamily: FONTS.mono,
                    fontSize: 18,
                    fontWeight: 700,
                    color: COLORS.emerald,
                  }}
                >
                  +
                </span>
                <span style={{ color: COLORS.emerald, fontFamily: FONTS.mono }}>-</span>
                <span>
                  {NEW_GOAL.slice(0, typedCount)}
                  {cursorVisible && (
                    <span
                      style={{
                        display: "inline-block",
                        width: 3,
                        height: 24,
                        backgroundColor: COLORS.emerald,
                        marginLeft: 3,
                        verticalAlign: "-4px",
                      }}
                    />
                  )}
                </span>
              </div>
            </div>
          </div>

          {/* Right: Quiet Document Side Log */}
          <div
            style={{
              width: 348,
              backgroundColor: "rgba(11, 14, 18, 0.48)",
              padding: "24px 22px",
              display: "flex",
              flexDirection: "column",
              gap: 16,
              flexShrink: 0,
            }}
          >
            <div
              style={{
                fontFamily: FONTS.mono,
                fontSize: 13,
                fontWeight: 600,
                letterSpacing: "0.12em",
                color: COLORS.muted,
                textTransform: "uppercase",
              }}
            >
              RECONCILIATION LOG
            </div>

            <div
              style={{
                padding: "12px 14px",
                borderRadius: 12,
                backgroundColor: "rgba(244, 241, 234, 0.04)",
                border: `1px solid ${COLORS.subtleLine}`,
                display: "flex",
                flexDirection: "column",
                gap: 5,
              }}
            >
              <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.muted }}>
                14:04 · WIKI
              </span>
              <span style={{ fontSize: 15, color: COLORS.inkSoft, lineHeight: 1.38 }}>
                Wiki v13 synced with GitHub &amp; prod monitors.
              </span>
            </div>

            {sideLog1Op > 0.01 && (
              <div
                style={{
                  padding: "12px 14px",
                  borderRadius: 12,
                  backgroundColor: "rgba(52, 211, 153, 0.08)",
                  border: "1px solid rgba(52, 211, 153, 0.28)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 5,
                  opacity: sideLog1Op,
                }}
              >
                <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.emerald }}>
                  14:05 · DIFF COMMITTED
                </span>
                <span style={{ fontSize: 15, color: COLORS.ink, fontWeight: 500, lineHeight: 1.38 }}>
                  v14 saved by uri (+1 Goal line)
                </span>
              </div>
            )}

            {sideLog2Op > 0.01 && (
              <div
                style={{
                  padding: "12px 14px",
                  borderRadius: 12,
                  backgroundColor: "rgba(52, 211, 153, 0.12)",
                  border: "1px solid rgba(52, 211, 153, 0.38)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 5,
                  opacity: sideLog2Op,
                }}
              >
                <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.emerald }}>
                  14:05 · CLAIRE WOKE UP
                </span>
                <span style={{ fontSize: 15, color: COLORS.ink, fontWeight: 500, lineHeight: 1.38 }}>
                  Comparing wiki against live prod logs &amp; conversion funnel...
                </span>
              </div>
            )}

            {sideLog3Op > 0.01 && (
              <div
                style={{
                  padding: "12px 14px",
                  borderRadius: 12,
                  backgroundColor: "rgba(244, 63, 94, 0.1)",
                  border: "1px solid rgba(244, 63, 94, 0.35)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 5,
                  opacity: sideLog3Op,
                }}
              >
                <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.coral }}>
                  DRIFT DETECTED
                </span>
                <span style={{ fontSize: 15, color: COLORS.ink, fontWeight: 500, lineHeight: 1.38 }}>
                  /api/checkout 500s violate Constraint #1 → opening issues
                </span>
              </div>
            )}
          </div>
        </DeclareWindow>
      </BeatStage>
    </SceneCanvas>
  );
};
