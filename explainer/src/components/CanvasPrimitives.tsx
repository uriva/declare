import React from "react";
import {
  AbsoluteFill,
  interpolate,
  useCurrentFrame,
} from "remotion";
import { CALM_SHARP, FONTS, useExplainerTheme } from "../theme";
import { buildCaptionChunks, SceneTiming } from "../timing";

export const SceneCanvas: React.FC<{
  scene: SceneTiming;
  chapterIndex: number;
  chapterTotal: number;
  children: React.ReactNode;
}> = ({ scene, chapterIndex, chapterTotal, children }) => {
  const c = useExplainerTheme();
  return (
    <AbsoluteFill
      style={{
        backgroundColor: c.canvasBg,
        fontFamily: FONTS.sans,
        color: c.ink,
        overflow: "hidden",
      }}
    >
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: c.radialGlow,
          pointerEvents: "none",
        }}
      />

      {/* Minimal top-left chapter marker */}
      <div
        style={{
          position: "absolute",
          top: 34,
          left: 56,
          display: "flex",
          alignItems: "center",
          gap: 12,
          fontFamily: FONTS.mono,
          fontSize: 16,
          letterSpacing: "0.14em",
          color: c.muted,
          textTransform: "uppercase",
          opacity: 0.78,
        }}
      >
        <span style={{ color: c.emerald }}>
          {String(chapterIndex).padStart(2, "0")}
        </span>
        <span style={{ opacity: 0.4 }}>/</span>
        <span>{String(chapterTotal).padStart(2, "0")}</span>
        <span style={{ opacity: 0.25 }}>·</span>
        <span>{scene.title}</span>
      </div>

      {/* Dedicated upper-middle visual stage */}
      <div
        style={{
          position: "absolute",
          top: 78,
          left: 64,
          right: 64,
          bottom: 152,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {children}
      </div>

      {/* Dedicated bottom caption safe zone */}
      <CaptionBar scene={scene} />
    </AbsoluteFill>
  );
};

export const BeatStage: React.FC<{
  fromFrame: number;
  toFrame?: number;
  fadeFrames?: number;
  children: React.ReactNode;
}> = ({ fromFrame, toFrame, fadeFrames = 8, children }) => {
  const frame = useCurrentFrame();

  const enter =
    fromFrame <= 0
      ? 1
      : interpolate(frame, [fromFrame, fromFrame + fadeFrames], [0, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
          easing: CALM_SHARP,
        });

  const exit =
    toFrame === undefined
      ? 1
      : interpolate(frame, [toFrame, toFrame + fadeFrames], [1, 0], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
          easing: CALM_SHARP,
        });

  const opacity = enter * exit;
  if (opacity <= 0.005) return null;

  const translateY =
    fromFrame <= 0
      ? 0
      : interpolate(frame, [fromFrame, fromFrame + fadeFrames], [14, 0], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
          easing: CALM_SHARP,
        });

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        opacity,
        transform: `translateY(${translateY}px)`,
      }}
    >
      {children}
    </div>
  );
};

export const CaptionBar: React.FC<{ scene: SceneTiming }> = ({ scene }) => {
  const c = useExplainerTheme();
  const frame = useCurrentFrame();
  const chunks = React.useMemo(() => buildCaptionChunks(scene.words), [scene.words]);
  const activeChunk = chunks.find(
    (ch) => frame >= ch.startFrame - 2 && frame <= ch.endFrame,
  );
  if (!activeChunk) return null;

  const chunkFadeIn = interpolate(
    frame,
    [activeChunk.startFrame - 2, activeChunk.startFrame + 4],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );

  return (
    <div
      style={{
        position: "absolute",
        left: 120,
        right: 120,
        bottom: 42,
        display: "flex",
        justifyContent: "center",
        pointerEvents: "none",
        opacity: chunkFadeIn,
      }}
    >
      <div
        style={{
          backgroundColor: c.captionBg,
          border: `1px solid ${c.subtleLine}`,
          boxShadow: c.captionShadow,
          borderRadius: 16,
          padding: "13px 28px",
          fontSize: 30,
          lineHeight: 1.32,
          fontWeight: 500,
          letterSpacing: "-0.01em",
          textAlign: "center",
          maxWidth: 1240,
        }}
      >
        {activeChunk.words.map((w, idx) => {
          const spoken = frame >= w.startFrame;
          const active = frame >= w.startFrame && frame <= w.endFrame + 3;
          return (
            <span
              key={`${w.startFrame}-${idx}`}
              style={{
                color: active ? c.ink : spoken ? c.inkSoft : c.muted,
                transition: "color 80ms linear",
              }}
            >
              {idx > 0 ? " " : ""}
              {w.word}
            </span>
          );
        })}
      </div>
    </div>
  );
};
