import React from "react";
import { Audio, interpolate, Sequence, staticFile, useCurrentFrame } from "remotion";
import { BeatStage, SceneCanvas } from "../../components/CanvasPrimitives";
import { CALM_SHARP, FONTS, useExplainerTheme } from "../../theme";
import { cueFrame } from "../../timing";
import { getOutlivingScene, OUTLIVING_TIMING } from "../../timingOutliving";

export const Outliving04SwapAndMix: React.FC = () => {
  const c = useExplainerTheme();
  const frame = useCurrentFrame();
  const scene = getOutlivingScene("oh-04-swap-and-mix");

  const unplugCue = cueFrame(scene, /unplug/i, 0.14);
  const claudeCue = cueFrame(scene, /claude/i, 0.24);
  const inheritsCue = cueFrame(scene, /inherits/i, 0.36);

  const specialistCue = cueFrame(scene, /specialist|bring/i, 0.56);
  const adsCue = cueFrame(scene, /ads/i, 0.72);
  const whatsappCue = cueFrame(scene, /whatsapp/i, 0.78);
  const scopedCue = cueFrame(scene, /scoped|secret/i, 0.86);

  const beat4BSwitch = Math.max(specialistCue - 12, inheritsCue + 46);

  const isSwapped = frame >= claudeCue - 4;
  const swapProgress = interpolate(frame, [unplugCue - 4, claudeCue + 10], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  const externalServices = [
    {
      handle: "@claire",
      role: "Claire",
      runtime: "Claude Code · local CLI",
      scope: "all secrets",
      tagBg: c.tagEmeraldBg,
      tagFg: c.tagEmeraldFg,
      border: c.emeraldBorder,
      cue: beat4BSwitch + 4,
    },
    {
      handle: "@muse",
      role: "Muse (Ads)",
      runtime: "External service · /mcp",
      scope: "Only META_ADS_TOKEN",
      tagBg: c.tagAmberBg,
      tagFg: c.tagAmberFg,
      border: c.amberBorder,
      cue: adsCue - 6,
    },
    {
      handle: "@instinct",
      role: "Instinct (WhatsApp)",
      runtime: "External service · /mcp",
      scope: "Only WHATSAPP_KEY",
      tagBg: c.tagBlueBg,
      tagFg: c.tagBlueFg,
      border: c.subtleLine,
      cue: whatsappCue - 6,
    },
  ];

  const vaultHighlight = frame >= scopedCue - 4;

  return (
    <SceneCanvas scene={scene} chapterIndex={4} chapterTotal={5}>
      <Sequence from={scene.leadInFrames}>
        <Audio src={staticFile(scene.audio)} volume={1} />
      </Sequence>
      <Sequence from={Math.max(0, claudeCue)}>
        <Audio src={staticFile(OUTLIVING_TIMING.sfx.confirm)} volume={0.24} />
      </Sequence>
      <Sequence from={Math.max(0, beat4BSwitch - 2)}>
        <Audio src={staticFile(OUTLIVING_TIMING.sfx.whoosh)} volume={0.2} />
      </Sequence>
      <Sequence from={Math.max(0, adsCue)}>
        <Audio src={staticFile(OUTLIVING_TIMING.sfx.tick)} volume={0.2} />
      </Sequence>
      <Sequence from={Math.max(0, whatsappCue)}>
        <Audio src={staticFile(OUTLIVING_TIMING.sfx.tick)} volume={0.2} />
      </Sequence>
      <Sequence from={Math.max(0, scopedCue)}>
        <Audio src={staticFile(OUTLIVING_TIMING.sfx.confirm)} volume={0.24} />
      </Sequence>

      {/* Beat 4A: Swapping Antigravity -> Claude Code inside the same @claire role without losing state */}
      <BeatStage fromFrame={0} toFrame={beat4BSwitch - 6}>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 24,
            width: 1040,
          }}
        >
          {/* Stable @claire role state on top — never flickers */}
          <div
            style={{
              width: "100%",
              padding: "26px 32px",
              borderRadius: 20,
              backgroundColor: c.surface,
              border: `1.5px solid ${c.emeraldBorder}`,
              boxShadow: c.windowShadow,
              display: "flex",
              flexDirection: "column",
              gap: 16,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <span style={{ fontSize: 24, fontWeight: 600, color: c.ink }}>@claire</span>
                <span style={{ fontSize: 16, color: c.muted }}>same role · zero state lost</span>
              </div>
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 13,
                  padding: "4px 12px",
                  borderRadius: 999,
                  backgroundColor: c.emeraldSoft,
                  color: c.emerald,
                  fontWeight: 600,
                }}
              >
                {isSwapped ? "inherited cleanly" : "active"}
              </span>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 14 }}>
              {[
                { k: "WIKI", v: "v14 · 6 rules" },
                { k: "VAULT", v: "3 host-scoped keys" },
                { k: "ISSUES", v: "3 open · 12 receipts" },
              ].map((s) => (
                <div
                  key={s.k}
                  style={{
                    padding: "14px 18px",
                    borderRadius: 12,
                    backgroundColor: c.surfaceRaised,
                    border: `1px solid ${c.hairline}`,
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                  }}
                >
                  <span style={{ fontFamily: FONTS.mono, fontSize: 11, color: c.emerald, letterSpacing: "0.1em" }}>
                    {s.k}
                  </span>
                  <span style={{ fontSize: 17, fontWeight: 500, color: c.ink }}>{s.v}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Hot-swapping runtime underneath */}
          <div style={{ display: "flex", alignItems: "center", gap: 22, width: "100%" }}>
            <div
              style={{
                flex: 1,
                padding: "20px 26px",
                borderRadius: 16,
                backgroundColor: c.surfaceRaised,
                border: `1px solid ${isSwapped ? c.hairline : c.activeLine}`,
                opacity: interpolate(swapProgress, [0, 0.5, 1], [1, 0.45, 0.35]),
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <div>
                <div style={{ fontSize: 20, fontWeight: 600, color: c.ink }}>Antigravity</div>
                <div style={{ fontFamily: FONTS.mono, fontSize: 13, color: c.muted }}>
                  gemini-4-neon-medium
                </div>
              </div>
              <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: c.muted }}>
                {isSwapped ? "unplugged" : "wearing @claire"}
              </span>
            </div>

            <span style={{ fontFamily: FONTS.mono, fontSize: 24, color: isSwapped ? c.emerald : c.muted }}>
              ⇄
            </span>

            <div
              style={{
                flex: 1,
                padding: "20px 26px",
                borderRadius: 16,
                backgroundColor: c.surface,
                border: `1.5px solid ${isSwapped ? c.emerald : c.subtleLine}`,
                boxShadow: isSwapped ? c.windowShadow : "none",
                opacity: interpolate(swapProgress, [0, 0.4, 1], [0.4, 0.7, 1]),
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <div>
                <div style={{ fontSize: 20, fontWeight: 600, color: c.ink }}>Claude Code / Codex</div>
                <div style={{ fontFamily: FONTS.mono, fontSize: 13, color: isSwapped ? c.emerald : c.muted }}>
                  dcl watch --agent claire
                </div>
              </div>
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 12,
                  padding: "4px 10px",
                  borderRadius: 999,
                  backgroundColor: isSwapped ? c.emeraldSoft : c.chipBg,
                  color: isSwapped ? c.emerald : c.muted,
                }}
              >
                {isSwapped ? "wearing @claire" : "standby"}
              </span>
            </div>
          </div>
        </div>
      </BeatStage>

      {/* Beat 4B: Multiple services over MCP collaborating on one project with scoped secrets */}
      <BeatStage fromFrame={beat4BSwitch}>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 24,
            width: 1140,
          }}
        >
          <div
            style={{
              fontFamily: FONTS.mono,
              fontSize: 14,
              letterSpacing: "0.14em",
              color: c.muted,
              textTransform: "uppercase",
            }}
          >
            One project · mixed harnesses &amp; external MCP services
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 20, width: "100%" }}>
            {externalServices.map((svc) => {
              const op = interpolate(frame, [svc.cue, svc.cue + 10], [0, 1], {
                extrapolateLeft: "clamp",
                extrapolateRight: "clamp",
                easing: CALM_SHARP,
              });
              return (
                <div
                  key={svc.handle}
                  style={{
                    opacity: op,
                    transform: `translateY(${interpolate(op, [0, 1], [16, 0])}px)`,
                    padding: "24px 24px",
                    borderRadius: 18,
                    backgroundColor: c.surface,
                    border: `1.5px solid ${vaultHighlight && svc.handle !== "@claire" ? c.amberBorder : svc.border}`,
                    boxShadow: c.windowShadow,
                    display: "flex",
                    flexDirection: "column",
                    gap: 14,
                  }}
                >
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <span style={{ fontSize: 22, fontWeight: 600, color: c.ink }}>{svc.role}</span>
                    <span style={{ fontFamily: FONTS.mono, fontSize: 14, color: c.muted }}>{svc.handle}</span>
                  </div>

                  <div
                    style={{
                      fontFamily: FONTS.mono,
                      fontSize: 13,
                      color: c.inkSoft,
                      padding: "8px 12px",
                      borderRadius: 10,
                      backgroundColor: c.surfaceRaised,
                    }}
                  >
                    {svc.runtime}
                  </div>

                  <div
                    style={{
                      marginTop: "auto",
                      paddingTop: 12,
                      borderTop: `1px solid ${c.hairline}`,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                    }}
                  >
                    <span style={{ fontFamily: FONTS.mono, fontSize: 11, color: c.muted }}>VAULT</span>
                    <span
                      style={{
                        fontFamily: FONTS.mono,
                        fontSize: 12,
                        fontWeight: 600,
                        padding: "3px 10px",
                        borderRadius: 999,
                        backgroundColor: svc.tagBg,
                        color: svc.tagFg,
                      }}
                    >
                      {svc.scope}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </BeatStage>
    </SceneCanvas>
  );
};
