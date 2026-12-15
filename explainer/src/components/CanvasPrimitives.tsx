import React from "react";
import {
  AbsoluteFill,
  Img,
  interpolate,
  staticFile,
  useCurrentFrame,
} from "remotion";
import { CALM_SHARP, COLORS, FONTS } from "../theme";
import { buildCaptionChunks, SceneTiming } from "../timing";

export const SceneCanvas: React.FC<{
  scene: SceneTiming;
  chapterIndex: number;
  chapterTotal: number;
  children: React.ReactNode;
}> = ({ scene, chapterIndex, chapterTotal, children }) => {
  return (
    <AbsoluteFill
      style={{
        backgroundColor: COLORS.bg,
        fontFamily: FONTS.sans,
        color: COLORS.ink,
        overflow: "hidden",
      }}
    >
      {/* Ultra-subtle radial ambient depth */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background:
            "radial-gradient(ellipse 68% 58% at 50% 45%, rgba(52, 211, 153, 0.045) 0%, rgba(17, 20, 25, 0) 72%)",
          pointerEvents: "none",
        }}
      />

      {/* Minimal top-left chapter marker */}
      <div
        style={{
          position: "absolute",
          top: 38,
          left: 56,
          display: "flex",
          alignItems: "center",
          gap: 12,
          fontFamily: FONTS.mono,
          fontSize: 16,
          letterSpacing: "0.14em",
          color: COLORS.muted,
          textTransform: "uppercase",
          opacity: 0.72,
        }}
      >
        <span style={{ color: COLORS.emerald }}>
          {String(chapterIndex).padStart(2, "0")}
        </span>
        <span style={{ opacity: 0.4 }}>/</span>
        <span>{String(chapterTotal).padStart(2, "0")}</span>
        <span style={{ opacity: 0.25 }}>·</span>
        <span>{scene.title}</span>
      </div>

      {/* Dedicated upper-middle visual stage (never overlaps caption safe zone) */}
      <div
        style={{
          position: "absolute",
          top: 86,
          left: 80,
          right: 80,
          bottom: 168,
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

export const FeatheredIllustration: React.FC<{
  src: string;
  startFrame: number;
  durationFrames: number;
  maxWidth?: number;
  maxHeight?: number;
}> = ({ src, startFrame, durationFrames, maxWidth = 1120, maxHeight = 640 }) => {
  const frame = useCurrentFrame();
  const scale = interpolate(
    frame,
    [startFrame, startFrame + Math.max(durationFrames, 60)],
    [1.0, 1.042],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );

  return (
    <div
      style={{
        width: maxWidth,
        height: maxHeight,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
        borderRadius: 28,
        mixBlendMode: "lighten",
        maskImage:
          "radial-gradient(ellipse 68% 66% at 50% 50%, black 44%, transparent 92%)",
        WebkitMaskImage:
          "radial-gradient(ellipse 68% 66% at 50% 50%, black 44%, transparent 92%)",
      }}
    >
      <Img
        src={staticFile(src)}
        style={{
          width: "100%",
          height: "100%",
          objectFit: "contain",
          transform: `scale(${scale})`,
        }}
      />
    </div>
  );
};

export const WhisperLabel: React.FC<{
  text: string;
  accent?: string;
  marginTop?: number;
}> = ({ text, accent = COLORS.muted, marginTop = 18 }) => (
  <div
    style={{
      marginTop,
      fontFamily: FONTS.mono,
      fontSize: 18,
      fontWeight: 500,
      letterSpacing: "0.14em",
      textTransform: "uppercase",
      color: accent,
    }}
  >
    {text}
  </div>
);

export const CaptionBar: React.FC<{ scene: SceneTiming }> = ({ scene }) => {
  const frame = useCurrentFrame();
  const chunks = React.useMemo(() => buildCaptionChunks(scene.words), [scene.words]);
  const activeChunk = chunks.find(
    (c) => frame >= c.startFrame - 2 && frame <= c.endFrame,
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
          backgroundColor: "rgba(11, 14, 18, 0.84)",
          border: `1px solid ${COLORS.subtleLine}`,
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
                color: active
                  ? COLORS.ink
                  : spoken
                    ? COLORS.inkSoft
                    : COLORS.muted,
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
