import React from "react";
import { Audio, interpolate, Sequence, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { BeatStage, SceneCanvas } from "../../components/CanvasPrimitives";
import { CALM_SHARP, FONTS, useExplainerTheme } from "../../theme";
import { cueFrame } from "../../timing";
import { getOutlivingScene, OUTLIVING_TIMING } from "../../timingOutliving";

const RobotIcon: React.FC<{ color: string; size?: number }> = ({ color, size = 44 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 8V4H8" />
    <rect width="16" height="12" x="4" y="8" rx="2" />
    <path d="M2 14h2" />
    <path d="M20 14h2" />
    <path d="M15 13v2" />
    <path d="M9 13v2" />
  </svg>
);

const CoatIcon: React.FC<{ color: string; size?: number }> = ({ color, size = 34 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z" />
  </svg>
);

export const Outliving03ClothesForRobot: React.FC = () => {
  const c = useExplainerTheme();
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const scene = getOutlivingScene("oh-03-identities");

  const clothesCue = cueFrame(scene, /clothes/i, 0.14);
  const claireCue = cueFrame(scene, /claire/i, 0.24);
  const bobCue = cueFrame(scene, /bob/i, 0.3);
  const permissionsCue = cueFrame(scene, /vault|permissions/i, 0.44);

  const stepsInCue = cueFrame(scene, /steps|whichever/i, 0.6);
  const stampsCue = cueFrame(scene, /stamps|model/i, 0.78);

  const beat3BSwitch = Math.max(stepsInCue - 12, permissionsCue + 36);

  const claireOp = interpolate(frame, [claireCue - 6, claireCue + 8], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const bobOp = interpolate(frame, [bobCue - 6, bobCue + 8], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  // Beat 3B: Robot slides smoothly into the @claire clothes, then issue comment stamps harness + model
  const dockProgress = spring({
    frame: Math.max(0, frame - (beat3BSwitch + 12)),
    fps,
    config: { damping: 22, stiffness: 150 },
  });
  const stampOp = interpolate(frame, [stampsCue - 6, stampsCue + 8], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  return (
    <SceneCanvas scene={scene} chapterIndex={3} chapterTotal={5}>
      <Sequence from={scene.leadInFrames}>
        <Audio src={staticFile(scene.audio)} volume={1} />
      </Sequence>
      <Sequence from={Math.max(0, clothesCue)}>
        <Audio src={staticFile(OUTLIVING_TIMING.sfx.tick)} volume={0.22} />
      </Sequence>
      <Sequence from={Math.max(0, bobCue)}>
        <Audio src={staticFile(OUTLIVING_TIMING.sfx.tick)} volume={0.2} />
      </Sequence>
      <Sequence from={Math.max(0, beat3BSwitch - 2)}>
        <Audio src={staticFile(OUTLIVING_TIMING.sfx.whoosh)} volume={0.2} />
      </Sequence>
      <Sequence from={Math.max(0, stampsCue)}>
        <Audio src={staticFile(OUTLIVING_TIMING.sfx.confirm)} volume={0.26} />
      </Sequence>

      {/* Beat 3A: Project-owned roles ("clothes") — Claire & Bob from marketing */}
      <BeatStage fromFrame={0} toFrame={beat3BSwitch - 6}>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 28,
            width: 1120,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <CoatIcon color={c.emerald} size={30} />
            <span
              style={{
                fontFamily: FONTS.mono,
                fontSize: 15,
                letterSpacing: "0.14em",
                color: c.emerald,
                textTransform: "uppercase",
                fontWeight: 600,
              }}
            >
              Project-owned roles · clothes for any robot
            </span>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 26, width: "100%" }}>
            {[
              {
                handle: "@claire",
                name: "Claire",
                vault: "all secrets",
                threads: "Private chat · 4 open issues",
                accent: c.emerald,
                accentBg: c.emeraldSoft,
                accentBorder: c.emeraldBorder,
                op: claireOp,
              },
              {
                handle: "@bob",
                name: "Bob from marketing",
                vault: "Only META_ADS_TOKEN",
                threads: "Private chat · 2 open issues",
                accent: c.amber,
                accentBg: c.amberSoft,
                accentBorder: c.amberBorder,
                op: bobOp,
              },
            ].map((role) => (
              <div
                key={role.handle}
                style={{
                  opacity: role.op,
                  transform: `translateY(${interpolate(role.op, [0, 1], [16, 0])}px)`,
                  padding: "30px 32px",
                  borderRadius: 22,
                  backgroundColor: c.surface,
                  border: `1.5px solid ${role.accentBorder}`,
                  boxShadow: c.windowShadow,
                  display: "flex",
                  flexDirection: "column",
                  gap: 18,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <div
                      style={{
                        width: 48,
                        height: 48,
                        borderRadius: 14,
                        backgroundColor: role.accentBg,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <CoatIcon color={role.accent} size={26} />
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                      <span style={{ fontSize: 24, fontWeight: 600, color: c.ink }}>{role.name}</span>
                      <span style={{ fontFamily: FONTS.mono, fontSize: 15, color: role.accent }}>
                        {role.handle}
                      </span>
                    </div>
                  </div>
                </div>

                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 10,
                    paddingTop: 14,
                    borderTop: `1px solid ${c.hairline}`,
                    fontFamily: FONTS.mono,
                    fontSize: 14,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span style={{ color: c.muted }}>context</span>
                    <span style={{ color: c.inkSoft }}>{role.threads}</span>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span style={{ color: c.muted }}>vault</span>
                    <span style={{ color: role.accent }}>{role.vault}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </BeatStage>

      {/* Beat 3B: Robot steps into @claire clothes -> action stamps harness · model */}
      <BeatStage fromFrame={beat3BSwitch}>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 28,
            width: 1080,
          }}
        >
          {/* Robot + Role lockup */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 26,
              width: "100%",
            }}
          >
            <div
              style={{
                transform: `translateX(${interpolate(dockProgress, [0, 1], [-48, 0])}px)`,
                padding: "20px 26px",
                borderRadius: 18,
                backgroundColor: c.surfaceRaised,
                border: `1px solid ${c.subtleLine}`,
                display: "flex",
                alignItems: "center",
                gap: 14,
              }}
            >
              <RobotIcon color={c.inkSoft} size={36} />
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <span style={{ fontSize: 20, fontWeight: 600, color: c.ink }}>Antigravity</span>
                <span style={{ fontFamily: FONTS.mono, fontSize: 13, color: c.muted }}>
                  gemini-4-neon-medium
                </span>
              </div>
            </div>

            <span style={{ fontFamily: FONTS.mono, fontSize: 16, color: c.emerald }}>
              dcl watch --agent claire →
            </span>

            <div
              style={{
                padding: "20px 28px",
                borderRadius: 18,
                backgroundColor: c.surface,
                border: `1.5px solid ${c.emerald}`,
                boxShadow: c.windowShadow,
                display: "flex",
                alignItems: "center",
                gap: 14,
              }}
            >
              <CoatIcon color={c.emerald} size={32} />
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <span style={{ fontSize: 22, fontWeight: 600, color: c.ink }}>Claire</span>
                <span style={{ fontFamily: FONTS.mono, fontSize: 14, color: c.emerald }}>
                  @claire · connected
                </span>
              </div>
            </div>
          </div>

          {/* Issue comment receipt stamped with role + harness + model */}
          <div
            style={{
              opacity: stampOp,
              transform: `translateY(${interpolate(stampOp, [0, 1], [16, 0])}px)`,
              width: "100%",
              padding: "26px 32px",
              borderRadius: 20,
              backgroundColor: c.surface,
              border: `1px solid ${c.subtleLine}`,
              boxShadow: c.windowShadow,
              display: "flex",
              flexDirection: "column",
              gap: 12,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10, fontFamily: FONTS.mono, fontSize: 15 }}>
              <span style={{ fontWeight: 700, color: c.ink }}>Claire</span>
              <span style={{ color: c.muted }}>·</span>
              <span
                style={{
                  padding: "3px 10px",
                  borderRadius: 999,
                  backgroundColor: c.emeraldSoft,
                  border: `1px solid ${c.emeraldBorder}`,
                  color: c.emerald,
                  fontSize: 13,
                  fontWeight: 600,
                }}
              >
                antigravity · gemini-4-neon-medium
              </span>
              <span style={{ marginLeft: "auto", fontSize: 13, color: c.muted }}>Issue #142</span>
            </div>
            <div style={{ fontSize: 21, color: c.inkSoft, lineHeight: 1.45 }}>
              Checked Stripe and PostHog: 2 paying signups today, checkout error rate at 0.0%.
            </div>
          </div>
        </div>
      </BeatStage>
    </SceneCanvas>
  );
};
