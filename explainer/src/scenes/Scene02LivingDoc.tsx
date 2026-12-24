import React from "react";
import { Audio, interpolate, Sequence, staticFile, useCurrentFrame } from "remotion";
import { BeatStage, SceneCanvas } from "../components/CanvasPrimitives";
import { DeclareWindow } from "../components/DeclareWindow";
import { CALM_SHARP, FONTS, useExplainerTheme } from "../theme";
import { cueFrame, getScene, TIMING } from "../timing";

export const Scene02LivingDoc: React.FC = () => {
  const c = useExplainerTheme();
  const frame = useCurrentFrame();
  const scene = getScene("02-living-doc");

  const createCue = cueFrame(scene, /create/i, 0.16);
  const rulesCue = cueFrame(scene, /rules/i, 0.34);
  const wikiCue = cueFrame(scene, /wiki/i, 0.50, 0);
  const claireCue = cueFrame(scene, /Claire/i, 0.62);
  const wakesCue = cueFrame(scene, /wakes/i, 0.68);
  const reconcilesCue = cueFrame(scene, /reconciles/i, 0.74);
  const threadsCue = cueFrame(scene, /threads/i, 0.88, 1);

  const beat2Switch = Math.max(wikiCue + 4, claireCue - 12);

  // Beat 2A: Desired-state reconciliation loop
  const drawLoop = interpolate(frame, [10, rulesCue + 10], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const strikeProgress = interpolate(frame, [createCue, rulesCue], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const pulseAngle = interpolate(frame, [0, beat2Switch], [0, Math.PI * 3.4]);
  const pulseX = 640 + Math.cos(pulseAngle) * 290;
  const pulseY = 215 + Math.sin(pulseAngle) * 125;

  // Beat 2B: Real Declare State screen + Upcoming wakeups popover + Highlights rail
  const wakeupPopoverOp = interpolate(
    frame,
    [wakesCue - 4, wakesCue + 10, threadsCue - 12, threadsCue],
    [0, 1, 1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: CALM_SHARP },
  );
  const highlightNewOp = interpolate(frame, [reconcilesCue - 4, reconcilesCue + 10], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const highlightThreadsOp = interpolate(frame, [threadsCue - 6, threadsCue + 10], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  return (
    <SceneCanvas scene={scene} chapterIndex={2} chapterTotal={5}>
      <Sequence from={scene.leadInFrames}>
        <Audio src={staticFile(scene.audio)} volume={1} />
      </Sequence>
      <Sequence from={Math.max(0, rulesCue)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.28} />
      </Sequence>
      <Sequence from={Math.max(0, beat2Switch - 2)}>
        <Audio src={staticFile(TIMING.sfx.whoosh)} volume={0.26} />
      </Sequence>
      <Sequence from={Math.max(0, wakesCue)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.28} />
      </Sequence>
      <Sequence from={Math.max(0, threadsCue)}>
        <Audio src={staticFile(TIMING.sfx.confirm)} volume={0.32} />
      </Sequence>

      {/* Beat 2A: Desired-state reconciliation diagram */}
      <BeatStage fromFrame={0} toFrame={beat2Switch - 4}>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 20 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 14,
              fontFamily: FONTS.mono,
              fontSize: 15,
              color: c.mutedLight,
              opacity: interpolate(strikeProgress, [0, 1], [0.95, 0.4]),
            }}
          >
            {["create thread", "fork thread", "archive thread", "delete thread"].map((chore) => (
              <span
                key={chore}
                style={{
                  padding: "6px 14px",
                  borderRadius: 999,
                  border: `1px solid ${c.subtleLine}`,
                  backgroundColor: c.surface,
                  textDecoration: strikeProgress > 0.35 ? "line-through" : "none",
                  textDecorationColor: c.coral,
                }}
              >
                {chore}
              </span>
            ))}
          </div>

          <svg width={1280} height={440} viewBox="0 0 1280 440" style={{ overflow: "visible" }}>
            <ellipse
              cx={640}
              cy={215}
              rx={290}
              ry={125}
              fill="none"
              stroke={c.ink}
              strokeWidth={3.5}
              strokeDasharray={1400}
              strokeDashoffset={1400 * (1 - drawLoop)}
              opacity={0.78}
            />

            {drawLoop > 0.75 && (
              <g>
                <circle cx={pulseX} cy={pulseY} r={9} fill={c.emerald} />
                <circle cx={pulseX} cy={pulseY} r={20} fill={c.emeraldSoft} />
              </g>
            )}

            <g transform="translate(260, 215)">
              <circle cx={0} cy={0} r={96} fill={c.bg} stroke={c.subtleLine} strokeWidth={3} />
              <text x={0} y={-8} textAnchor="middle" fill={c.ink} fontFamily={FONTS.sans} fontSize={24} fontWeight={700}>
                Living Wiki
              </text>
              <text x={0} y={22} textAnchor="middle" fill={c.mutedLight} fontFamily={FONTS.mono} fontSize={14}>
                RULES · GOALS
              </text>
            </g>

            <g transform="translate(640, 90)">
              <rect x={-148} y={-36} width={296} height={72} rx={36} fill={c.ink} />
              <text x={0} y={8} textAnchor="middle" fill={c.bg} fontFamily={FONTS.sans} fontSize={25} fontWeight={700}>
                Claire · Orchestrator
              </text>
            </g>

            <g transform="translate(1020, 215)">
              <circle cx={0} cy={0} r={96} fill={c.bg} stroke={c.subtleLine} strokeWidth={3} />
              <text x={0} y={-8} textAnchor="middle" fill={c.ink} fontFamily={FONTS.sans} fontSize={24} fontWeight={700}>
                Reality
              </text>
              <text x={0} y={22} textAnchor="middle" fill={c.emerald} fontFamily={FONTS.mono} fontSize={13.5}>
                CODE · CI · METRICS
              </text>
            </g>

            <text
              x={640}
              y={404}
              textAnchor="middle"
              fill={c.mutedLight}
              fontFamily={FONTS.mono}
              fontSize={20}
              fontWeight={500}
              letterSpacing="0.16em"
              opacity={drawLoop}
            >
              DECLARE DESIRED STATE · AGENT MANAGES THREADS
            </text>
          </svg>
        </div>
      </BeatStage>

      {/* Beat 2B: Authentic Declare State Screen */}
      <BeatStage fromFrame={beat2Switch - 2}>
        <DeclareWindow
          projectName="checkout-app"
          activeTab="State"
          issueCount={frame >= reconcilesCue ? 3 : 2}
          vaultCount={3}
          logCount={42}
          myIssuesCount={4}
          nextWakeupLabel="in 2 days"
        >
          {/* Main State column */}
          <div
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              borderRight: `1px solid ${c.hairline}`,
              overflow: "hidden",
            }}
          >
            {/* Sub-toolbar */}
            <div
              style={{
                height: 46,
                padding: "0 54px",
                borderBottom: `1px solid ${c.hairline}`,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexShrink: 0,
              }}
            >
              <div
                style={{
                  width: 210,
                  padding: "5px 12px",
                  borderRadius: 999,
                  border: `1px solid ${c.subtleLine}`,
                  fontSize: 12,
                  color: c.muted,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <span>Search... (/)</span>
                <span style={{ opacity: 0.6 }}>⌕</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 18, fontSize: 12, color: c.mutedLight }}>
                <span>Pages ▾</span>
                <span style={{ fontFamily: FONTS.mono }}>↺ 14</span>
              </div>
            </div>

            {/* Wiki canvas */}
            <div
              style={{
                flex: 1,
                padding: "26px 56px",
                display: "flex",
                flexDirection: "column",
                gap: 18,
                overflow: "hidden",
              }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                <div style={{ fontSize: 32, fontWeight: 700, letterSpacing: "-0.03em", color: c.ink }}>
                  checkout-app
                </div>
                <div style={{ fontSize: 15, color: c.inkSoft, lineHeight: 1.5 }}>
                  Self-serve subscription checkout and webhook billing pipeline at{" "}
                  <span style={{ textDecoration: "underline", color: c.ink }}>checkout.acme.dev</span>.
                </div>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
                <div style={{ fontFamily: FONTS.mono, fontSize: 11, letterSpacing: "0.12em", color: c.muted }}>
                  FOCUS
                </div>
                {[
                  { text: "Keep GitHub main green with zero unhandled checkout 500s", link: "Constraints" },
                  { text: "Hold p95 API latency under 5 seconds across all payment regions", link: "Constraints" },
                  { text: "Grow weekly checkout conversion to 5.0% once stability holds", link: "Goals" },
                ].map((item) => (
                  <div key={item.text} style={{ display: "flex", alignItems: "baseline", gap: 10, fontSize: 15, color: c.inkSoft, lineHeight: 1.45 }}>
                    <span style={{ color: c.muted }}>•</span>
                    <span>
                      {item.text} (<span style={{ textDecoration: "underline", color: c.ink }}>{item.link}</span>)
                    </span>
                  </div>
                ))}
              </div>

              {/* KEY METRICS card */}
              <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 4 }}>
                <div style={{ fontFamily: FONTS.mono, fontSize: 11, letterSpacing: "0.12em", color: c.muted }}>
                  KEY METRICS
                </div>

                <div
                  style={{
                    borderRadius: 16,
                    border: `1px solid ${c.subtleLine}`,
                    backgroundColor: c.surface,
                    padding: "16px 20px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 12,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ fontFamily: FONTS.mono, fontSize: 11, letterSpacing: "0.08em", color: c.mutedLight }}>
                        WEEKLY CHECKOUT CONVERSION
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
                    <span
                      style={{
                        fontFamily: FONTS.mono,
                        fontSize: 11,
                        padding: "3px 9px",
                        borderRadius: 999,
                        border: `1px solid ${c.subtleLine}`,
                        color: c.mutedLight,
                      }}
                    >
                      Stripe ↗
                    </span>
                  </div>

                  <div style={{ display: "flex", alignItems: "baseline", gap: 12 }}>
                    <span style={{ fontSize: 28, fontWeight: 600, letterSpacing: "-0.03em", color: c.ink, fontFamily: FONTS.mono }}>
                      4.2% / 5.0%
                    </span>
                    <span style={{ fontSize: 13, color: c.muted }}>
                      Trailing 7-day paid checkout conversion
                    </span>
                  </div>

                  <div style={{ display: "flex", gap: 4, height: 8 }}>
                    {[1, 1, 1, 1, 0.2].map((fill, idx) => (
                      <div
                        key={idx}
                        style={{
                          flex: 1,
                          borderRadius: 4,
                          backgroundColor: c.progressTrack,
                          overflow: "hidden",
                        }}
                      >
                        <div style={{ width: `${fill * 100}%`, height: "100%", backgroundColor: c.ink }} />
                      </div>
                    ))}
                  </div>

                  <div style={{ display: "flex", justifyContent: "space-between", fontFamily: FONTS.mono, fontSize: 11, color: c.muted }}>
                    <span>84% of target (5.0% conversion)</span>
                    <span>0.8% left</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Right Rail: Highlights */}
          <div
            style={{
              width: 344,
              backgroundColor: c.bg,
              display: "flex",
              flexDirection: "column",
              flexShrink: 0,
            }}
          >
            <div
              style={{
                height: 46,
                padding: "0 18px",
                borderBottom: `1px solid ${c.hairline}`,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                fontSize: 12,
                color: c.mutedLight,
              }}
            >
              <span>Highlights</span>
              <span style={{ fontFamily: FONTS.mono, color: c.muted }}>4</span>
            </div>

            <div style={{ padding: "14px 18px", display: "flex", flexDirection: "column", gap: 16 }}>
              <div style={{ paddingBottom: 14, borderBottom: `1px solid ${c.hairline}`, display: "flex", flexDirection: "column", gap: 4 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                  <span style={{ color: c.inkSoft, fontWeight: 500 }}>◷ Next wakeup</span>
                  <span style={{ fontFamily: FONTS.mono, color: c.mutedLight }}>in 2 days</span>
                </div>
                <div style={{ fontFamily: FONTS.mono, fontSize: 11, color: c.muted }}>
                  Dec 27, 01:00 AM · every 3d
                </div>
                <div style={{ fontSize: 12, color: c.mutedLight }}>
                  Funnel and health check (every 3 days)
                </div>
              </div>

              <div style={{ fontFamily: FONTS.mono, fontSize: 10, letterSpacing: "0.1em", color: c.muted }}>
                TODAY
              </div>

              {highlightThreadsOp > 0.01 && (
                <div style={{ opacity: highlightThreadsOp, display: "flex", flexDirection: "column", gap: 4, paddingBottom: 12, borderBottom: `1px solid ${c.hairline}` }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontFamily: FONTS.mono, fontSize: 11 }}>
                    <span style={{ color: c.emerald }}>Auto threads · 14:05</span>
                    <span style={{ color: c.muted }}>v14</span>
                  </div>
                  <div style={{ fontSize: 13, color: c.inkSoft, lineHeight: 1.45 }}>
                    Claire spawned 2 fresh subagent threads to fix #104 and add CI tests. Threads archive automatically once green.
                  </div>
                </div>
              )}

              {highlightNewOp > 0.01 && (
                <div style={{ opacity: highlightNewOp, display: "flex", flexDirection: "column", gap: 4, paddingBottom: 12, borderBottom: `1px solid ${c.hairline}` }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontFamily: FONTS.mono, fontSize: 11 }}>
                    <span style={{ color: c.coral }}>Drift detected · 14:04</span>
                    <span style={{ color: c.muted }}>#104</span>
                  </div>
                  <div style={{ fontSize: 13, color: c.inkSoft, lineHeight: 1.45 }}>
                    GitHub Actions webhook reported failing checkout tests. Opened issue #104 against Constraint #1.
                  </div>
                </div>
              )}

              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontFamily: FONTS.mono, fontSize: 11 }}>
                  <span style={{ color: c.mutedLight }}>Shipped · Yesterday</span>
                  <span style={{ color: c.muted }}>#101</span>
                </div>
                <div style={{ fontSize: 13, color: c.mutedLight, lineHeight: 1.45 }}>
                  Wired hosted GitHub and Stripe webhooks with Safescript filters for zero-noise wakes.
                </div>
              </div>
            </div>
          </div>

          {/* Upcoming wakeups popover docked cleanly over the right side (never overlapping wiki copy) */}
          {wakeupPopoverOp > 0.02 && (
            <div
              style={{
                position: "absolute",
                top: 8,
                right: 18,
                width: 368,
                borderRadius: 16,
                backgroundColor: c.popoverBg,
                border: `1px solid ${c.subtleLine}`,
                boxShadow: c.popoverShadow,
                overflow: "hidden",
                opacity: wakeupPopoverOp,
                transform: `translateY(${interpolate(wakeupPopoverOp, [0, 1], [-10, 0])}px)`,
              }}
            >
              <div
                style={{
                  padding: "12px 16px",
                  borderBottom: `1px solid ${c.hairline}`,
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <span style={{ fontFamily: FONTS.mono, fontSize: 13, color: c.mutedLight }}>
                  Upcoming wakeups (2)
                </span>
                <span style={{ fontSize: 13, fontWeight: 600, color: c.ink }}>
                  Wake now
                </span>
              </div>
              <div style={{ padding: "12px 16px", borderBottom: `1px solid ${c.hairline}`, display: "flex", flexDirection: "column", gap: 5 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontFamily: FONTS.mono, fontSize: 12 }}>
                  <span style={{ color: c.ink, fontWeight: 600 }}>in 2 days</span>
                  <span style={{ color: c.muted }}>Dec 27, 01:00 AM · every 3d</span>
                </div>
                <div style={{ fontSize: 13, color: c.inkSoft }}>
                  Funnel and health check (every 3 days)
                </div>
              </div>
              <div style={{ padding: "12px 16px", display: "flex", flexDirection: "column", gap: 5 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontFamily: FONTS.mono, fontSize: 12 }}>
                  <span style={{ color: c.ink, fontWeight: 600 }}>in 4 hours</span>
                  <span style={{ color: c.muted }}>Dec 24, 06:00 PM</span>
                </div>
                <div style={{ fontSize: 13, color: c.inkSoft }}>
                  <span style={{ fontFamily: FONTS.mono, color: c.muted }}>#104</span> Verify staging checkout 500 fix after deploy
                </div>
              </div>
            </div>
          )}
        </DeclareWindow>
      </BeatStage>
    </SceneCanvas>
  );
};
