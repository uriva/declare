import React from "react";
import { Audio, interpolate, Sequence, staticFile, useCurrentFrame } from "remotion";
import { BeatStage, SceneCanvas } from "../../components/CanvasPrimitives";
import { CALM_SHARP, FONTS, useExplainerTheme } from "../../theme";
import { cueFrame } from "../../timing";
import { getOutlivingScene, OUTLIVING_TIMING } from "../../timingOutliving";

const PLUGINS = [
  "Antigravity",
  "Claude Code",
  "Codex",
  "OpenCode",
  "MCP Agent",
];

export const Outliving05OwnState: React.FC = () => {
  const c = useExplainerTheme();
  const frame = useCurrentFrame();
  const scene = getOutlivingScene("oh-05-own-the-state");

  const keepCue = cueFrame(scene, /keep/i, 0.36);
  const robotCue = cueFrame(scene, /robot|clothes/i, 0.72);

  const activeChip = Math.floor(frame / 36) % PLUGINS.length;
  const planeGlowOp = interpolate(frame, [keepCue - 6, keepCue + 12], [0.4, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  return (
    <SceneCanvas scene={scene} chapterIndex={5} chapterTotal={5}>
      <Sequence from={scene.leadInFrames}>
        <Audio src={staticFile(scene.audio)} volume={1} />
      </Sequence>
      <Sequence from={Math.max(0, keepCue)}>
        <Audio src={staticFile(OUTLIVING_TIMING.sfx.tick)} volume={0.2} />
      </Sequence>
      <Sequence from={Math.max(0, robotCue)}>
        <Audio src={staticFile(OUTLIVING_TIMING.sfx.confirm)} volume={0.28} />
      </Sequence>

      <BeatStage fromFrame={0}>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 32,
            width: 1060,
          }}
        >
          {/* Steady durable project state */}
          <div
            style={{
              width: "100%",
              padding: "36px 40px",
              borderRadius: 24,
              backgroundColor: c.surface,
              border: `1.5px solid ${c.emeraldBorder}`,
              boxShadow: c.windowShadow,
              opacity: planeGlowOp,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 20,
            }}
          >
            <span
              style={{
                fontFamily: FONTS.mono,
                fontSize: 14,
                letterSpacing: "0.16em",
                color: c.emerald,
                fontWeight: 600,
              }}
            >
              ONE OPEN PROJECT LAYER · DECLARE
            </span>
            <div style={{ display: "flex", gap: 14, flexWrap: "wrap", justifyContent: "center" }}>
              {["Knowledge", "Secrets", "Issues", "Agent Roles"].map((pill) => (
                <span
                  key={pill}
                  style={{
                    padding: "10px 22px",
                    borderRadius: 999,
                    backgroundColor: c.surfaceRaised,
                    border: `1px solid ${c.subtleLine}`,
                    fontSize: 22,
                    fontWeight: 600,
                    color: c.ink,
                  }}
                >
                  {pill}
                </span>
              ))}
            </div>
          </div>

          {/* Smoothly cycling replaceable harnesses underneath */}
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            {PLUGINS.map((name, idx) => {
              const isActive = idx === activeChip;
              return (
                <span
                  key={name}
                  style={{
                    fontFamily: FONTS.mono,
                    fontSize: 15,
                    padding: "9px 18px",
                    borderRadius: 999,
                    backgroundColor: isActive ? c.emeraldSoft : c.surfaceRaised,
                    border: `1px solid ${isActive ? c.emeraldBorder : c.subtleLine}`,
                    color: isActive ? c.emerald : c.muted,
                    fontWeight: isActive ? 600 : 400,
                    transform: `scale(${isActive ? 1.05 : 0.97})`,
                  }}
                >
                  {name}
                </span>
              );
            })}
          </div>
        </div>
      </BeatStage>
    </SceneCanvas>
  );
};
