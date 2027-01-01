import React from "react";
import { Audio, interpolate, Sequence, staticFile, useCurrentFrame } from "remotion";
import { BeatStage, SceneCanvas } from "../../components/CanvasPrimitives";
import { CALM_SHARP, FONTS, useExplainerTheme } from "../../theme";
import { cueFrame } from "../../timing";
import { getOutlivingScene, OUTLIVING_TIMING } from "../../timingOutliving";

const HARNESSES = [
  { id: "claude", label: "Claude Code", model: "claude-opus-4-6" },
  { id: "codex", label: "Codex", model: "gpt-5-codex" },
  { id: "agy", label: "Antigravity", model: "gemini-4-neon" },
];

export const Outliving01Churn: React.FC = () => {
  const c = useExplainerTheme();
  const frame = useCurrentFrame();
  const scene = getOutlivingScene("oh-01-churn");

  const claudeCue = cueFrame(scene, /claude/i, 0.14);
  const codexCue = cueFrame(scene, /codex/i, 0.21);
  const agyCue = cueFrame(scene, /antigravity/i, 0.27);
  const leftBehindCue = cueFrame(scene, /left/i, 0.36);

  const keysCue = cueFrame(scene, /keys/i, 0.55);
  const decisionsCue = cueFrame(scene, /decisions/i, 0.67);
  const coldCue = cueFrame(scene, /cold/i, 0.84);

  const beat1BSwitch = Math.max(keysCue - 14, leftBehindCue + 40);

  const activeIdx = frame >= agyCue ? 2 : frame >= codexCue ? 1 : frame >= claudeCue ? 0 : -1;

  const leftBehindOp = interpolate(frame, [leftBehindCue - 4, leftBehindCue + 12], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  const scatteredCards = [
    {
      label: ".env.local",
      detail: "STRIPE_KEY=sk_live_…  META_TOKEN=…",
      sub: "copied across 3 laptops",
      color: c.amber,
      cue: keysCue - 4,
    },
    {
      label: "old-chat-thread-42",
      detail: "\"Remember: never pause EU ads without approval\"",
      sub: "buried in previous harness",
      color: c.coral,
      cue: decisionsCue - 4,
    },
  ];

  const coldTerminalOp = interpolate(frame, [coldCue - 14, coldCue + 2], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  return (
    <SceneCanvas scene={scene} chapterIndex={1} chapterTotal={5}>
      <Sequence from={scene.leadInFrames}>
        <Audio src={staticFile(scene.audio)} volume={1} />
      </Sequence>
      <Sequence from={Math.max(0, claudeCue)}>
        <Audio src={staticFile(OUTLIVING_TIMING.sfx.tick)} volume={0.2} />
      </Sequence>
      <Sequence from={Math.max(0, codexCue)}>
        <Audio src={staticFile(OUTLIVING_TIMING.sfx.tick)} volume={0.2} />
      </Sequence>
      <Sequence from={Math.max(0, agyCue)}>
        <Audio src={staticFile(OUTLIVING_TIMING.sfx.tick)} volume={0.22} />
      </Sequence>
      <Sequence from={Math.max(0, beat1BSwitch - 2)}>
        <Audio src={staticFile(OUTLIVING_TIMING.sfx.whoosh)} volume={0.2} />
      </Sequence>
      <Sequence from={Math.max(0, coldCue - 4)}>
        <Audio src={staticFile(OUTLIVING_TIMING.sfx.alert)} volume={0.22} />
      </Sequence>

      {/* Beat 1A: Harness churn — jumping from Claude Code -> Codex -> Antigravity, setup left behind */}
      <BeatStage fromFrame={0} toFrame={beat1BSwitch - 6}>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 34,
            width: 1120,
          }}
        >
          <div
            style={{
              fontFamily: FONTS.mono,
              fontSize: 15,
              letterSpacing: "0.14em",
              textTransform: "uppercase",
              color: c.muted,
            }}
          >
            Every few months, a new runtime wins
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 24,
              width: "100%",
            }}
          >
            {HARNESSES.map((h, idx) => {
              const isCurrent = activeIdx === idx;
              const isOld = activeIdx > idx;
              const revealed = idx === 0 ? frame >= 4 : frame >= (idx === 1 ? codexCue - 6 : agyCue - 6);
              const cardOp = revealed ? (isOld ? 0.45 : 1) : 0.16;

              return (
                <React.Fragment key={h.id}>
                  {idx > 0 && (
                    <span
                      style={{
                        fontFamily: FONTS.mono,
                        fontSize: 24,
                        color: frame >= (idx === 1 ? codexCue - 4 : agyCue - 4) ? c.inkSoft : c.subtleLine,
                      }}
                    >
                      →
                    </span>
                  )}
                  <div
                    style={{
                      width: 310,
                      padding: "24px 26px",
                      borderRadius: 18,
                      backgroundColor: c.surface,
                      border: `1.5px solid ${isCurrent ? c.emerald : c.subtleLine}`,
                      boxShadow: isCurrent ? c.windowShadow : "none",
                      opacity: cardOp,
                      transform: `scale(${isCurrent ? 1.03 : 0.98})`,
                      display: "flex",
                      flexDirection: "column",
                      gap: 10,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                      <span
                        style={{
                          fontSize: 24,
                          fontWeight: 600,
                          letterSpacing: "-0.02em",
                          color: c.ink,
                        }}
                      >
                        {h.label}
                      </span>
                      <span
                        style={{
                          fontFamily: FONTS.mono,
                          fontSize: 11,
                          padding: "3px 9px",
                          borderRadius: 999,
                          backgroundColor: isCurrent ? c.emeraldSoft : c.chipBg,
                          color: isCurrent ? c.emerald : c.muted,
                        }}
                      >
                        {isCurrent ? "active" : isOld ? "replaced" : "next"}
                      </span>
                    </div>
                    <span style={{ fontFamily: FONTS.mono, fontSize: 13, color: c.muted }}>
                      {h.model}
                    </span>
                  </div>
                </React.Fragment>
              );
            })}
          </div>

          <div
            style={{
              opacity: leftBehindOp,
              transform: `translateY(${interpolate(leftBehindOp, [0, 1], [12, 0])}px)`,
              display: "flex",
              alignItems: "center",
              gap: 14,
              padding: "14px 24px",
              borderRadius: 14,
              backgroundColor: c.coralSoft,
              border: `1px solid ${c.coralBorder}`,
            }}
          >
            <span style={{ fontFamily: FONTS.mono, fontSize: 14, color: c.coral, fontWeight: 600 }}>
              LEFT BEHIND
            </span>
            <span style={{ fontSize: 18, color: c.inkSoft }}>
              .env files · system prompts · chat history · open tasks
            </span>
          </div>
        </div>
      </BeatStage>

      {/* Beat 1B: Scattered state + new harness booting cold */}
      <BeatStage fromFrame={beat1BSwitch}>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 28,
            width: 1120,
          }}
        >
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 22, width: "100%" }}>
            {scatteredCards.map((card) => {
              const op = interpolate(frame, [card.cue, card.cue + 10], [0, 1], {
                extrapolateLeft: "clamp",
                extrapolateRight: "clamp",
                easing: CALM_SHARP,
              });
              return (
                <div
                  key={card.label}
                  style={{
                    opacity: op,
                    transform: `translateY(${interpolate(op, [0, 1], [14, 0])}px)`,
                    padding: "22px 26px",
                    borderRadius: 16,
                    backgroundColor: c.surface,
                    border: `1px solid ${c.subtleLine}`,
                    display: "flex",
                    flexDirection: "column",
                    gap: 10,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <span style={{ fontFamily: FONTS.mono, fontSize: 16, fontWeight: 600, color: card.color }}>
                      {card.label}
                    </span>
                    <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: c.muted }}>
                      {card.sub}
                    </span>
                  </div>
                  <div style={{ fontFamily: FONTS.mono, fontSize: 15, color: c.inkSoft }}>
                    {card.detail}
                  </div>
                </div>
              );
            })}
          </div>

          <div
            style={{
              opacity: coldTerminalOp,
              transform: `translateY(${interpolate(coldTerminalOp, [0, 1], [16, 0])}px)`,
              width: "100%",
              padding: "26px 32px",
              borderRadius: 18,
              backgroundColor: c.surfaceRaised,
              border: `1.5px solid ${c.coralBorder}`,
              boxShadow: c.windowShadow,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <span style={{ fontFamily: FONTS.mono, fontSize: 13, color: c.coral, letterSpacing: "0.1em" }}>
                NEW HARNESS SESSION
              </span>
              <span style={{ fontSize: 26, fontWeight: 600, color: c.ink }}>
                &ldquo;How can I help with this repository?&rdquo;
              </span>
            </div>
            <div style={{ display: "flex", gap: 10, fontFamily: FONTS.mono, fontSize: 13 }}>
              <span style={{ padding: "6px 12px", borderRadius: 999, backgroundColor: c.chipBg, color: c.mutedLight }}>
                0 context
              </span>
              <span style={{ padding: "6px 12px", borderRadius: 999, backgroundColor: c.coralSoft, color: c.coral }}>
                missing keys
              </span>
              <span style={{ padding: "6px 12px", borderRadius: 999, backgroundColor: c.chipBg, color: c.mutedLight }}>
                0 open issues
              </span>
            </div>
          </div>
        </div>
      </BeatStage>
    </SceneCanvas>
  );
};
