import React from "react";
import { Audio, interpolate, Sequence, staticFile, useCurrentFrame } from "remotion";
import { BeatStage, SceneCanvas } from "../components/CanvasPrimitives";
import { CALM_SHARP, FONTS, useExplainerTheme } from "../theme";
import { cueFrame, getScene, TIMING } from "../timing";

export const Scene02LivingDoc: React.FC = () => {
  const c = useExplainerTheme();
  const frame = useCurrentFrame();
  const scene = getScene("02-living-doc");

  // Paragraph 1 cues — strict reveal-with-audio (zero spoilers at frame 0!)
  const createCue = cueFrame(scene, /create/i, 0.12);
  const forkCue = cueFrame(scene, /fork/i, 0.15);
  const archiveCue = cueFrame(scene, /archive/i, 0.19);
  const declareRulesCue = cueFrame(scene, /rules/i, 0.25);
  const greenCue = cueFrame(scene, /main/i, 0.36);
  const conversionCue = cueFrame(scene, /conversion/i, 0.42);
  const errorsCue = cueFrame(scene, /zero/i, 0.49);

  // Paragraph 2 cues (after 0.75s paragraph pause)
  const orchestrationCue = cueFrame(scene, /orchestration/i, 0.64);
  const wakesCue = cueFrame(scene, /wakes/i, 0.72);
  const reconcilesCue = cueFrame(scene, /reconciles/i, 0.78);
  const threadsCue = cueFrame(scene, /threads/i, 0.90, 1);

  const beat2BSwitch = Math.max(orchestrationCue - 12, errorsCue + 42);

  // Beat 2A: Start ONLY with manual thread chores -> strike them out on create/fork/archive -> reveal zoomed Wiki Card on rules/goals/constraints
  const wikiRevealStart = declareRulesCue - 8;
  const choresDim = interpolate(frame, [wikiRevealStart - 6, wikiRevealStart + 10], [1, 0.32], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const wikiCardOp = interpolate(frame, [wikiRevealStart, wikiRevealStart + 12], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  const declaredItems = [
    {
      kind: "RULE",
      color: c.emerald,
      bg: c.tagEmeraldBg,
      fg: c.tagEmeraldFg,
      text: "GitHub main stays green across every pull request.",
      cue: greenCue - 6,
    },
    {
      kind: "GOAL",
      color: c.amber,
      bg: c.tagAmberBg,
      fg: c.tagAmberFg,
      text: "Weekly checkout conversion grows to 5.0%.",
      cue: conversionCue - 6,
    },
    {
      kind: "CONSTRAINT",
      color: c.coral,
      bg: c.tagCoralBg,
      fg: c.tagCoralFg,
      text: "Zero unhandled 500 errors in production.",
      cue: errorsCue - 6,
    },
  ];

  // Beat 2B: Focused, huge, zero-clutter real-app orchestration flow (no dense whole-app wall of text!)
  const wakeCardOp = interpolate(frame, [wakesCue - 6, wakesCue + 8], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const reconcileCardOp = interpolate(frame, [reconcilesCue - 6, reconcilesCue + 8], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const threadsCardOp = interpolate(frame, [threadsCue - 12, threadsCue + 4], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const archivedState = frame >= threadsCue + 24;

  return (
    <SceneCanvas scene={scene} chapterIndex={2} chapterTotal={5}>
      <Sequence from={scene.leadInFrames}>
        <Audio src={staticFile(scene.audio)} volume={1} />
      </Sequence>
      <Sequence from={Math.max(0, declareRulesCue)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.22} />
      </Sequence>
      <Sequence from={Math.max(0, beat2BSwitch - 2)}>
        <Audio src={staticFile(TIMING.sfx.whoosh)} volume={0.2} />
      </Sequence>
      <Sequence from={Math.max(0, wakesCue)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.24} />
      </Sequence>
      <Sequence from={Math.max(0, threadsCue)}>
        <Audio src={staticFile(TIMING.sfx.confirm)} volume={0.26} />
      </Sequence>

      {/* Beat 2A: Strict progressive reveal — chores crossed out -> living wiki card builds line by line */}
      <BeatStage fromFrame={0} toFrame={beat2BSwitch - 6}>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 28,
            width: 960,
          }}
        >
          {/* Step 1: Manual thread-lifecycle chores crossed out one by one as spoken */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 12,
              opacity: choresDim,
            }}
          >
            <span
              style={{
                fontFamily: FONTS.mono,
                fontSize: 13,
                letterSpacing: "0.14em",
                color: c.muted,
                textTransform: "uppercase",
              }}
            >
              NO LONGER YOUR JOB
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              {[
                { label: "+ Create thread", cue: createCue },
                { label: "⑂ Fork thread", cue: forkCue },
                { label: "⊟ Archive thread", cue: archiveCue },
              ].map((chore) => {
                const struck = frame >= chore.cue;
                return (
                  <span
                    key={chore.label}
                    style={{
                      fontFamily: FONTS.mono,
                      fontSize: 18,
                      fontWeight: 500,
                      padding: "10px 20px",
                      borderRadius: 999,
                      backgroundColor: struck ? c.coralSoft : c.surface,
                      border: `1.5px solid ${struck ? c.coralBorder : c.subtleLine}`,
                      color: struck ? c.muted : c.ink,
                      textDecoration: struck ? "line-through" : "none",
                      textDecorationThickness: 2.5,
                      textDecorationColor: c.coral,
                    }}
                  >
                    {chore.label}
                  </span>
                );
              })}
            </div>
          </div>

          {/* Step 2: Zoomed, ultra-legible real declare Wiki Card — reveals ONLY when spoken */}
          {wikiCardOp > 0.01 && (
            <div
              style={{
                width: 860,
                opacity: wikiCardOp,
                transform: `translateY(${interpolate(wikiCardOp, [0, 1], [24, 0])}px)`,
                borderRadius: 20,
                backgroundColor: c.bg,
                border: `1.5px solid ${c.subtleLine}`,
                boxShadow: c.windowShadow,
                overflow: "hidden",
              }}
            >
              {/* Real declare minimal header bar */}
              <div
                style={{
                  height: 50,
                  padding: "0 24px",
                  borderBottom: `1px solid ${c.hairline}`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{ fontSize: 16, fontWeight: 700, color: c.ink }}>declare</span>
                  <span style={{ color: c.subtleLine }}>/</span>
                  <span style={{ fontFamily: FONTS.mono, fontSize: 14, color: c.inkSoft }}>checkout-app</span>
                  <span
                    style={{
                      marginLeft: 8,
                      padding: "3px 11px",
                      borderRadius: 999,
                      backgroundColor: c.ink,
                      color: c.bg,
                      fontSize: 12,
                      fontWeight: 600,
                    }}
                  >
                    State
                  </span>
                </div>
                <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: c.muted }}>
                  LIVING PROJECT WIKI · v14
                </span>
              </div>

              {/* Three crisp declared lines arriving strictly on cue */}
              <div style={{ padding: "26px 32px", display: "flex", flexDirection: "column", gap: 16 }}>
                {declaredItems.map((item) => {
                  const op = interpolate(frame, [item.cue, item.cue + 10], [0, 1], {
                    extrapolateLeft: "clamp",
                    extrapolateRight: "clamp",
                    easing: CALM_SHARP,
                  });
                  return (
                    <div
                      key={item.kind}
                      style={{
                        opacity: op,
                        transform: `translateY(${interpolate(op, [0, 1], [14, 0])}px)`,
                        padding: "16px 20px",
                        borderRadius: 14,
                        backgroundColor: c.surface,
                        border: `1px solid ${c.subtleLine}`,
                        display: "flex",
                        alignItems: "center",
                        gap: 16,
                      }}
                    >
                      <span
                        style={{
                          fontFamily: FONTS.mono,
                          fontSize: 12,
                          fontWeight: 700,
                          letterSpacing: "0.08em",
                          padding: "4px 10px",
                          borderRadius: 7,
                          backgroundColor: item.bg,
                          color: item.fg,
                          width: 112,
                          textAlign: "center",
                          flexShrink: 0,
                        }}
                      >
                        {item.kind}
                      </span>
                      <span style={{ fontSize: 22, fontWeight: 500, color: c.ink, letterSpacing: "-0.01em" }}>
                        {item.text}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </BeatStage>

      {/* Beat 2B: Focused 3-stage real-app Claire orchestration (ZERO wall of text!) */}
      <BeatStage fromFrame={beat2BSwitch - 2}>
        <div
          style={{
            width: 1160,
            display: "flex",
            flexDirection: "column",
            gap: 24,
            alignItems: "center",
          }}
        >
          {/* Top row: Claire Orchestrator Identity Pill */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 14,
              padding: "12px 24px",
              borderRadius: 999,
              backgroundColor: c.bg,
              border: `1.5px solid ${c.subtleLine}`,
              boxShadow: c.windowShadow,
            }}
          >
            <span
              style={{
                padding: "4px 13px",
                borderRadius: 999,
                backgroundColor: c.ink,
                color: c.bg,
                fontFamily: FONTS.mono,
                fontSize: 15,
                fontWeight: 700,
              }}
            >
              claire
            </span>
            <span style={{ fontSize: 20, fontWeight: 600, color: c.ink }}>
              Orchestration Agent · checkout-app
            </span>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                fontFamily: FONTS.mono,
                fontSize: 13,
                color: c.emerald,
                paddingLeft: 8,
                borderLeft: `1px solid ${c.subtleLine}`,
              }}
            >
              <span style={{ width: 8, height: 8, borderRadius: "50%", backgroundColor: c.emerald }} />
              watching events
            </span>
          </div>

          {/* Three large, focused cards appearing strictly on wakes -> reconciles -> manages threads */}
          <div style={{ display: "flex", gap: 22, width: "100%", alignItems: "stretch" }}>
            {/* Card 1: Wakes on events */}
            <div
              style={{
                flex: 1,
                opacity: wakeCardOp,
                transform: `translateY(${interpolate(wakeCardOp, [0, 1], [18, 0])}px)`,
                borderRadius: 18,
                backgroundColor: c.bg,
                border: `1.5px solid ${c.subtleLine}`,
                boxShadow: c.windowShadow,
                padding: "22px 24px",
                display: "flex",
                flexDirection: "column",
                gap: 14,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontFamily: FONTS.mono, fontSize: 12 }}>
                <span style={{ color: c.coral, fontWeight: 700, letterSpacing: "0.08em" }}>01 · WAKES ON EVENT</span>
                <span style={{ color: c.muted }}>webhook</span>
              </div>
              <div style={{ fontSize: 21, fontWeight: 700, color: c.ink, lineHeight: 1.3 }}>
                GitHub Actions failed on /api/checkout
              </div>
              <div
                style={{
                  marginTop: "auto",
                  padding: "11px 14px",
                  borderRadius: 12,
                  backgroundColor: c.surface,
                  border: `1px solid ${c.hairline}`,
                  fontFamily: FONTS.mono,
                  fontSize: 13,
                  color: c.mutedLight,
                }}
              >
                ◷ Scheduled &amp; webhook triggers wake Claire directly
              </div>
            </div>

            {/* Card 2: Reconciles against wiki */}
            <div
              style={{
                flex: 1,
                opacity: reconcileCardOp,
                transform: `translateY(${interpolate(reconcileCardOp, [0, 1], [18, 0])}px)`,
                borderRadius: 18,
                backgroundColor: c.bg,
                border: `1.5px solid ${c.subtleLine}`,
                boxShadow: c.windowShadow,
                padding: "22px 24px",
                display: "flex",
                flexDirection: "column",
                gap: 14,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontFamily: FONTS.mono, fontSize: 12 }}>
                <span style={{ color: c.amber, fontWeight: 700, letterSpacing: "0.08em" }}>02 · RECONCILES WIKI</span>
                <span style={{ color: c.muted }}>v14</span>
              </div>
              <div style={{ fontSize: 21, fontWeight: 700, color: c.ink, lineHeight: 1.3 }}>
                Violates Constraint #1: Zero unhandled 500s
              </div>
              <div
                style={{
                  marginTop: "auto",
                  padding: "11px 14px",
                  borderRadius: 12,
                  backgroundColor: c.coralSoft,
                  border: `1px solid ${c.coralBorder}`,
                  fontFamily: FONTS.mono,
                  fontSize: 13,
                  fontWeight: 600,
                  color: c.coral,
                }}
              >
                Drift detected → Opened issue #104
              </div>
            </div>

            {/* Card 3: Manages her own threads automatically */}
            <div
              style={{
                flex: 1,
                opacity: threadsCardOp,
                transform: `translateY(${interpolate(threadsCardOp, [0, 1], [18, 0])}px)`,
                borderRadius: 18,
                backgroundColor: c.bg,
                border: `1.5px solid ${c.emeraldBorder}`,
                boxShadow: c.windowShadow,
                padding: "22px 24px",
                display: "flex",
                flexDirection: "column",
                gap: 12,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontFamily: FONTS.mono, fontSize: 12 }}>
                <span style={{ color: c.emerald, fontWeight: 700, letterSpacing: "0.08em" }}>03 · AUTO THREADS</span>
                <span style={{ color: c.muted }}>hands-free</span>
              </div>
              <div style={{ fontSize: 21, fontWeight: 700, color: c.ink, lineHeight: 1.3 }}>
                Spawns &amp; archives her own subagents
              </div>
              <div style={{ marginTop: "auto", display: "flex", flexDirection: "column", gap: 8 }}>
                {[
                  { label: "worker-1 · patch checkout.ts", done: archivedState },
                  { label: "worker-2 · add CI test", done: archivedState },
                ].map((w) => (
                  <div
                    key={w.label}
                    style={{
                      padding: "8px 12px",
                      borderRadius: 10,
                      backgroundColor: w.done ? c.emeraldSoft : c.surface,
                      border: `1px solid ${w.done ? c.emeraldBorder : c.hairline}`,
                      display: "flex",
                      justifyContent: "space-between",
                      fontFamily: FONTS.mono,
                      fontSize: 12,
                    }}
                  >
                    <span style={{ color: c.inkSoft }}>{w.label}</span>
                    <span style={{ color: c.emerald, fontWeight: 600 }}>
                      {w.done ? "✓ archived" : "● running"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </BeatStage>
    </SceneCanvas>
  );
};
