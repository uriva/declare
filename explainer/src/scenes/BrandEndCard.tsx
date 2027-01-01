import React from "react";
import {
  AbsoluteFill,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { CALM_SHARP, FONTS, useExplainerTheme } from "../theme";

export const BrandEndCard: React.FC<{ tagline?: string }> = ({
  tagline = "WIKI  ·  ISSUES  ·  PROACTIVE AGENTS",
}) => {
  const c = useExplainerTheme();
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const logoScale = spring({
    frame: frame - 6,
    fps,
    config: { damping: 24, stiffness: 190 },
  });

  const ring1 = interpolate(frame, [0, 62], [0.55, 1.38], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const ring2 = interpolate(frame, [8, 72], [0.45, 1.68], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const wordmarkOp = interpolate(frame, [10, 26], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const wordmarkY = interpolate(frame, [10, 26], [18, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const sweepWidth = interpolate(frame, [18, 42], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const taglineOp = interpolate(frame, [28, 44], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  const isLight = c.mode === "light";

  return (
    <AbsoluteFill
      style={{
        backgroundColor: c.bgDeep,
        alignItems: "center",
        justifyContent: "center",
        fontFamily: FONTS.sans,
        overflow: "hidden",
      }}
    >
      {/* Expanding concentric halo rings */}
      <div
        style={{
          position: "absolute",
          width: 640,
          height: 640,
          borderRadius: "50%",
          border: `1.5px solid ${isLight ? "rgba(5, 150, 105, 0.24)" : "rgba(52, 211, 153, 0.22)"}`,
          transform: `scale(${ring1})`,
          opacity: interpolate(frame, [0, 78], [0.7, 0.14], {
            extrapolateRight: "clamp",
          }),
        }}
      />
      <div
        style={{
          position: "absolute",
          width: 640,
          height: 640,
          borderRadius: "50%",
          border: `1.5px solid ${isLight ? "rgba(180, 83, 9, 0.16)" : "rgba(245, 158, 11, 0.16)"}`,
          transform: `scale(${ring2})`,
          opacity: interpolate(frame, [8, 78], [0.55, 0.08], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          }),
        }}
      />

      {/* Soft radial center glow */}
      <div
        style={{
          position: "absolute",
          width: 960,
          height: 540,
          borderRadius: "50%",
          background: isLight
            ? "radial-gradient(ellipse at center, rgba(5, 150, 105, 0.08) 0%, rgba(246, 245, 241, 0) 70%)"
            : "radial-gradient(ellipse at center, rgba(52, 211, 153, 0.12) 0%, rgba(5, 5, 5, 0) 70%)",
        }}
      />

      <div
        style={{
          position: "relative",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 30,
        }}
      >
        <div
          style={{
            transform: `scale(${logoScale})`,
            filter: isLight
              ? "drop-shadow(0 12px 28px rgba(15, 23, 42, 0.12))"
              : "drop-shadow(0 12px 36px rgba(52, 211, 153, 0.22))",
          }}
        >
          <svg width={108} height={108} viewBox="0 0 64 64" fill="none">
            <circle
              cx="32"
              cy="32"
              r="30.5"
              fill={isLight ? "#0A0A0A" : "#0A0A0A"}
              stroke={isLight ? "rgba(10, 10, 10, 0.18)" : "rgba(255, 255, 255, 0.22)"}
              strokeWidth="2"
            />
            <circle cx="28" cy="37" r="10.5" stroke="#FAFAFA" strokeWidth="4.2" />
            <line
              x1="38.5"
              y1="16"
              x2="38.5"
              y2="47.5"
              stroke="#FAFAFA"
              strokeWidth="4.2"
              strokeLinecap="round"
            />
            <circle cx="46.5" cy="46" r="2.8" fill="#34D399" />
          </svg>
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            opacity: wordmarkOp,
            transform: `translateY(${wordmarkY}px)`,
          }}
        >
          <div
            style={{
              fontSize: 108,
              fontWeight: 700,
              letterSpacing: "-0.04em",
              lineHeight: 1.04,
            }}
          >
            <span style={{ color: c.ink }}>declare</span>
            <span style={{ color: c.emerald }}>.uriv.me</span>
          </div>

          <div
            style={{
              marginTop: 22,
              width: 520,
              height: 4,
              borderRadius: 2,
              background: `linear-gradient(90deg, transparent 0%, ${c.emerald} 25%, ${c.amber} 75%, transparent 100%)`,
              transform: `scaleX(${sweepWidth})`,
              transformOrigin: "center",
            }}
          />
        </div>

        <div
          style={{
            marginTop: 6,
            fontFamily: FONTS.mono,
            fontSize: 22,
            fontWeight: 500,
            letterSpacing: "0.24em",
            color: c.muted,
            opacity: taglineOp,
          }}
        >
          {tagline}
        </div>
      </div>
    </AbsoluteFill>
  );
};
