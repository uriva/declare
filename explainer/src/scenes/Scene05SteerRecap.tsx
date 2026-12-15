import React from "react";
import { Audio, interpolate, Sequence, staticFile, useCurrentFrame } from "remotion";
import { BeatStage, SceneCanvas } from "../components/CanvasPrimitives";
import { DeclareWindow, StatusPill } from "../components/DeclareWindow";
import { CALM_SHARP, COLORS, FONTS } from "../theme";
import { cueFrame, getScene, TIMING } from "../timing";

const DIRECTIVE = "Focus on checkout drop-off this week";

const RECAP_CARDS = [
  {
    label: "PROD 500 ERRORS",
    before: "12%",
    after: "0%",
    delta: "RESOLVED · PR #419",
    color: COLORS.emerald,
  },
  {
    label: "P95 API LATENCY",
    before: "6.2s",
    after: "1.8s",
    delta: "UNDER 5S CONSTRAINT",
    color: COLORS.emerald,
  },
  {
    label: "CHECKOUT CONVERSION",
    before: "4.5%",
    after: "4.75%",
    delta: "+5.5% WEEK OVER WEEK",
    color: COLORS.amber,
  },
] as const;

export const Scene05SteerRecap: React.FC = () => {
  const frame = useCurrentFrame();
  const scene = getScene("05-steer-and-recap");

  const ctrlCue = cueFrame(scene, /Control/i, 0.19);
  const typeCue = cueFrame(scene, /type/i, 0.23);
  const fireCue = cueFrame(scene, /fire/i, 0.29);
  const comeCue = cueFrame(scene, /Come/i, 0.39);
  const pickCue = cueFrame(scene, /pick/i, 0.47);
  const watchCue = cueFrame(scene, /watch/i, 0.54);
  const stopCue = cueFrame(scene, /Stop/i, 0.73);
  const declareCue = cueFrame(scene, /^Declare$/i, 0.83);

  // Beat 5A: Ctrl+K Command Palette over Declare workspace
  const keyDip = interpolate(
    frame,
    [ctrlCue - 3, ctrlCue + 3, ctrlCue + 9],
    [0, 5, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );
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
  const paletteDismiss = interpolate(frame, [fireCue + 10, fireCue + 22], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const toastProg = interpolate(frame, [fireCue + 12, fireCue + 24], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  // Beat 5B: Weekly Recap Movie Player playback progress
  const recapProgress = interpolate(frame, [pickCue, stopCue - 12], [0.08, 0.96], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Beat 5C: Closing thesis hold
  const line1Op = interpolate(frame, [stopCue - 2, stopCue + 12], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const line1Dim = interpolate(frame, [declareCue - 2, declareCue + 12], [1, 0.4], {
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

      {/* Beat 5A: Real Declare Ctrl+K Command Palette UI */}
      <BeatStage fromFrame={0} toFrame={comeCue - 4}>
        <div style={{ position: "relative" }}>
          <DeclareWindow
            activeTab="Document"
            issueCount={0}
            width={1220}
            height={668}
            rightSlot={
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  transform: `translateY(${keyDip}px)`,
                }}
              >
                {["Ctrl", "K"].map((k) => (
                  <span
                    key={k}
                    style={{
                      fontFamily: FONTS.mono,
                      fontSize: 14,
                      fontWeight: 600,
                      padding: "4px 10px",
                      borderRadius: 7,
                      border: `1.5px solid ${
                        frame >= ctrlCue ? COLORS.emerald : "rgba(244, 241, 234, 0.25)"
                      }`,
                      backgroundColor:
                        frame >= ctrlCue
                          ? "rgba(52, 211, 153, 0.14)"
                          : "rgba(244, 241, 234, 0.05)",
                      color: frame >= ctrlCue ? COLORS.emerald : COLORS.ink,
                    }}
                  >
                    {k}
                  </span>
                ))}
              </div>
            }
          >
            {/* Subtle dimmed living spec behind palette */}
            <div
              style={{
                flex: 1,
                padding: "32px 44px",
                opacity: interpolate(paletteOpen * paletteDismiss, [0, 1], [0.72, 0.22]),
                display: "flex",
                flexDirection: "column",
                gap: 16,
              }}
            >
              <div style={{ fontSize: 28, fontWeight: 700, color: COLORS.ink }}>
                # Project Spec — checkout-app
              </div>
              <div style={{ fontSize: 19, color: COLORS.inkSoft }}>
                • No unhandled exceptions in production —{" "}
                <span style={{ color: COLORS.emerald, fontFamily: FONTS.mono, fontSize: 15 }}>
                  0% 500s ✓
                </span>
              </div>
              <div style={{ fontSize: 19, color: COLORS.inkSoft }}>
                • p95 latency stays under 5 seconds —{" "}
                <span style={{ color: COLORS.emerald, fontFamily: FONTS.mono, fontSize: 15 }}>
                  1.8s ✓
                </span>
              </div>
              <div style={{ fontSize: 19, color: COLORS.inkSoft }}>
                • Checkout conversion grows 5% week over week —{" "}
                <span style={{ color: COLORS.amber, fontFamily: FONTS.mono, fontSize: 15 }}>
                  watching live SafeScript
                </span>
              </div>
            </div>

            {/* Command Palette Modal */}
            {paletteOpen > 0.02 && paletteDismiss > 0.02 && (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: `rgba(11, 14, 18, ${0.42 * paletteOpen * paletteDismiss})`,
                }}
              >
                <div
                  style={{
                    width: 820,
                    borderRadius: 18,
                    backgroundColor: "#11151C",
                    border: `1.5px solid rgba(52, 211, 153, 0.45)`,
                    boxShadow: "0 28px 80px rgba(0, 0, 0, 0.65)",
                    overflow: "hidden",
                    opacity: paletteOpen * paletteDismiss,
                    transform: `translateY(${interpolate(paletteOpen, [0, 1], [18, 0])}px) scale(${interpolate(paletteDismiss, [0, 1], [0.96, 1])})`,
                  }}
                >
                  <div
                    style={{
                      padding: "20px 24px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      borderBottom: `1px solid ${COLORS.subtleLine}`,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                      <span
                        style={{
                          fontFamily: FONTS.mono,
                          fontSize: 22,
                          color: COLORS.emerald,
                          fontWeight: 700,
                        }}
                      >
                        ›
                      </span>
                      <span
                        style={{
                          fontSize: 26,
                          fontWeight: 500,
                          color: typedCount > 0 ? COLORS.ink : COLORS.muted,
                        }}
                      >
                        {typedCount > 0
                          ? DIRECTIVE.slice(0, typedCount)
                          : "Ask Claire about checkout-app..."}
                        {typedCount > 0 && !isFired && (
                          <span
                            style={{
                              display: "inline-block",
                              width: 2.5,
                              height: 26,
                              marginLeft: 3,
                              verticalAlign: "-4px",
                              backgroundColor: COLORS.emerald,
                              opacity: frame % 16 < 10 ? 1 : 0,
                            }}
                          />
                        )}
                      </span>
                    </div>

                    <span
                      style={{
                        fontFamily: FONTS.mono,
                        fontSize: 13,
                        color: COLORS.muted,
                        padding: "4px 9px",
                        borderRadius: 7,
                        border: `1px solid ${COLORS.subtleLine}`,
                      }}
                    >
                      Esc
                    </span>
                  </div>

                  <div
                    style={{
                      padding: "13px 24px",
                      backgroundColor: "rgba(52, 211, 153, 0.06)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      fontFamily: FONTS.mono,
                      fontSize: 14,
                    }}
                  >
                    <span style={{ color: COLORS.emerald }}>
                      Send directive to Claire · No chat thread opened
                    </span>
                    <span style={{ color: COLORS.inkSoft }}>↵ Enter</span>
                  </div>
                </div>
              </div>
            )}

            {/* Fire-and-forget confirmation toast */}
            {toastProg > 0.02 && (
              <div
                style={{
                  position: "absolute",
                  bottom: 28,
                  left: "50%",
                  transform: `translate(-50%, ${interpolate(toastProg, [0, 1], [16, 0])}px)`,
                  opacity: toastProg,
                  padding: "13px 22px",
                  borderRadius: 14,
                  backgroundColor: "rgba(52, 211, 153, 0.16)",
                  border: "1.5px solid rgba(52, 211, 153, 0.5)",
                  fontFamily: FONTS.mono,
                  fontSize: 16,
                  fontWeight: 600,
                  color: COLORS.emerald,
                  whiteSpace: "nowrap",
                  boxShadow: "0 16px 40px rgba(0, 0, 0, 0.45)",
                }}
              >
                ✓ Directive queued · Claire inspecting checkout funnel · Fire &amp; forget
              </div>
            )}
          </DeclareWindow>
        </div>
      </BeatStage>

      {/* Beat 5B: Declare Weekly Recap Player UI */}
      <BeatStage fromFrame={comeCue - 2} toFrame={stopCue - 4}>
        <DeclareWindow
          activeTab="Log"
          issueCount={0}
          width={1240}
          height={672}
          rightSlot={
            <StatusPill
              label="DEC 7 – DEC 14 · WEEKLY RECAP"
              color={COLORS.amber}
              bg="rgba(245, 158, 11, 0.14)"
              pulse
            />
          }
        >
          <div
            style={{
              flex: 1,
              padding: "26px 34px",
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
            }}
          >
            {/* Player Header */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <span
                  style={{
                    fontFamily: FONTS.mono,
                    fontSize: 13,
                    fontWeight: 600,
                    letterSpacing: "0.14em",
                    color: COLORS.emerald,
                  }}
                >
                  3 DAYS AWAY · ANIMATED PROJECT MOVIE
                </span>
                <span
                  style={{
                    fontSize: 30,
                    fontWeight: 700,
                    letterSpacing: "-0.02em",
                    color: COLORS.ink,
                  }}
                >
                  Week in Review: checkout-app
                </span>
              </div>

              <div
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 14,
                  color: COLORS.inkSoft,
                  padding: "8px 14px",
                  borderRadius: 10,
                  backgroundColor: "rgba(244, 241, 234, 0.06)",
                  border: `1px solid ${COLORS.subtleLine}`,
                }}
              >
                ▶ 0:{String(Math.floor(recapProgress * 58)).padStart(2, "0")} / 1:00
              </div>
            </div>

            {/* 3 Animated Metric Delta Highlight Cards */}
            <div style={{ display: "flex", gap: 20 }}>
              {RECAP_CARDS.map((card, idx) => {
                const start = watchCue - 12 + idx * 12;
                const op = interpolate(frame, [start, start + 14], [0, 1], {
                  extrapolateLeft: "clamp",
                  extrapolateRight: "clamp",
                  easing: CALM_SHARP,
                });
                const ty = interpolate(frame, [start, start + 14], [18, 0], {
                  extrapolateLeft: "clamp",
                  extrapolateRight: "clamp",
                  easing: CALM_SHARP,
                });
                return (
                  <div
                    key={card.label}
                    style={{
                      flex: 1,
                      opacity: op,
                      transform: `translateY(${ty}px)`,
                      padding: "24px 22px",
                      borderRadius: 16,
                      backgroundColor: "rgba(11, 14, 18, 0.65)",
                      border: `1.5px solid ${card.color}44`,
                      display: "flex",
                      flexDirection: "column",
                      gap: 14,
                    }}
                  >
                    <span
                      style={{
                        fontFamily: FONTS.mono,
                        fontSize: 13,
                        fontWeight: 600,
                        letterSpacing: "0.1em",
                        color: COLORS.muted,
                      }}
                    >
                      {card.label}
                    </span>
                    <div style={{ display: "flex", alignItems: "baseline", gap: 14 }}>
                      <span
                        style={{
                          fontFamily: FONTS.mono,
                          fontSize: 24,
                          color: COLORS.muted,
                          textDecoration: "line-through",
                          opacity: 0.65,
                        }}
                      >
                        {card.before}
                      </span>
                      <span style={{ fontSize: 22, color: COLORS.muted }}>→</span>
                      <span
                        style={{
                          fontFamily: FONTS.mono,
                          fontSize: 44,
                          fontWeight: 700,
                          color: card.color,
                          letterSpacing: "-0.03em",
                        }}
                      >
                        {card.after}
                      </span>
                    </div>
                    <span
                      style={{
                        fontFamily: FONTS.mono,
                        fontSize: 13,
                        fontWeight: 600,
                        color: card.color,
                      }}
                    >
                      ✓ {card.delta}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Shipped Summary + Scrubber Bar */}
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  fontFamily: FONTS.mono,
                  fontSize: 15,
                  color: COLORS.inkSoft,
                  padding: "12px 18px",
                  borderRadius: 12,
                  backgroundColor: "rgba(52, 211, 153, 0.06)",
                  border: "1px solid rgba(52, 211, 153, 0.22)",
                }}
              >
                <span>PR #419 merged · 3 issues closed · 1 Vault grant</span>
                <span style={{ color: COLORS.emerald, fontWeight: 600 }}>
                  0 chat threads managed
                </span>
              </div>

              <div
                style={{
                  height: 7,
                  borderRadius: 999,
                  backgroundColor: "rgba(244, 241, 234, 0.1)",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    width: `${Math.round(recapProgress * 100)}%`,
                    height: "100%",
                    borderRadius: 999,
                    background: `linear-gradient(90deg, ${COLORS.emerald}, ${COLORS.amber})`,
                  }}
                />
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
              color: COLORS.inkSoft,
              opacity: line1Op * line1Dim,
            }}
          >
            Stop managing chat threads.
          </div>
          <div
            style={{
              fontSize: 76,
              fontWeight: 700,
              letterSpacing: "-0.03em",
              color: COLORS.ink,
              opacity: line2Op,
              transform: `translateY(${line2Y}px)`,
            }}
          >
            Declare the{" "}
            <span style={{ color: COLORS.emerald }}>state of your project</span>.
          </div>
        </div>
      </BeatStage>
    </SceneCanvas>
  );
};
