import React from "react";
import { Audio, interpolate, Sequence, staticFile, useCurrentFrame } from "remotion";
import { BeatStage, SceneCanvas } from "../../components/CanvasPrimitives";
import { CALM_SHARP, FONTS, useExplainerTheme } from "../../theme";
import { cueFrame } from "../../timing";
import { getOutlivingScene, OUTLIVING_TIMING } from "../../timingOutliving";

export const Outliving02DurableLayer: React.FC = () => {
  const c = useExplainerTheme();
  const frame = useCurrentFrame();
  const scene = getOutlivingScene("oh-02-durable-layer");

  const robotCue = cueFrame(scene, /robot/i, 0.1);
  const pullsOutCue = cueFrame(scene, /declare/i, 0.22);
  const onePlaceCue = cueFrame(scene, /place/i, 0.38);

  const knowledgeCue = cueFrame(scene, /knowledge/i, 0.52);
  const issuesCue = cueFrame(scene, /issues/i, 0.62);
  const secretsCue = cueFrame(scene, /secrets/i, 0.72);
  const rolesCue = cueFrame(scene, /roles/i, 0.82);

  const beat2BSwitch = Math.max(knowledgeCue - 14, onePlaceCue + 36);

  const splitOp = interpolate(frame, [pullsOutCue - 6, pullsOutCue + 10], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  const pillars = [
    {
      badge: "KNOWLEDGE",
      title: "Living wiki & rules",
      body: "Goals, constraints, architecture, and business decisions in versioned Markdown.",
      tagBg: c.tagEmeraldBg,
      tagFg: c.tagEmeraldFg,
      cue: knowledgeCue - 4,
    },
    {
      badge: "ISSUES",
      title: "Durable work queue",
      body: "Open bugs, decisions waiting on you, scheduled wakeups, and verified receipts.",
      tagBg: c.tagBlueBg,
      tagFg: c.tagBlueFg,
      cue: issuesCue - 4,
    },
    {
      badge: "VAULT",
      title: "Host-scoped secrets",
      body: "Keys stored once with host allowlists and per-agent access boundaries.",
      tagBg: c.tagAmberBg,
      tagFg: c.tagAmberFg,
      cue: secretsCue - 4,
    },
    {
      badge: "ROLES",
      title: "Agent identities",
      body: "Project-owned handles like @claire and @bob with their own threads and keys.",
      tagBg: c.tagVioletBg,
      tagFg: c.tagVioletFg,
      cue: rolesCue - 4,
    },
  ];

  return (
    <SceneCanvas scene={scene} chapterIndex={2} chapterTotal={5}>
      <Sequence from={scene.leadInFrames}>
        <Audio src={staticFile(scene.audio)} volume={1} />
      </Sequence>
      <Sequence from={Math.max(0, pullsOutCue)}>
        <Audio src={staticFile(OUTLIVING_TIMING.sfx.tick)} volume={0.22} />
      </Sequence>
      <Sequence from={Math.max(0, beat2BSwitch - 2)}>
        <Audio src={staticFile(OUTLIVING_TIMING.sfx.whoosh)} volume={0.2} />
      </Sequence>
      <Sequence from={Math.max(0, knowledgeCue)}>
        <Audio src={staticFile(OUTLIVING_TIMING.sfx.tick)} volume={0.18} />
      </Sequence>
      <Sequence from={Math.max(0, issuesCue)}>
        <Audio src={staticFile(OUTLIVING_TIMING.sfx.tick)} volume={0.18} />
      </Sequence>
      <Sequence from={Math.max(0, secretsCue)}>
        <Audio src={staticFile(OUTLIVING_TIMING.sfx.tick)} volume={0.18} />
      </Sequence>
      <Sequence from={Math.max(0, rolesCue)}>
        <Audio src={staticFile(OUTLIVING_TIMING.sfx.confirm)} volume={0.24} />
      </Sequence>

      {/* Beat 2A: Clean separation of durable project layer vs swappable robot layer */}
      <BeatStage fromFrame={0} toFrame={beat2BSwitch - 6}>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 24,
            width: 1020,
          }}
        >
          {/* Durable top layer */}
          <div
            style={{
              opacity: splitOp,
              transform: `translateY(${interpolate(splitOp, [0, 1], [-18, 0])}px)`,
              width: "100%",
              padding: "32px 38px",
              borderRadius: 22,
              backgroundColor: c.surface,
              border: `1.5px solid ${c.emeraldBorder}`,
              boxShadow: c.windowShadow,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 13,
                  letterSpacing: "0.14em",
                  color: c.emerald,
                  fontWeight: 600,
                }}
              >
                DURABLE PROJECT STATE · DECLARE
              </span>
              <span style={{ fontSize: 32, fontWeight: 600, letterSpacing: "-0.025em", color: c.ink }}>
                Everything that should outlive a harness
              </span>
            </div>
            <div
              style={{
                padding: "10px 18px",
                borderRadius: 999,
                backgroundColor: c.emeraldSoft,
                border: `1px solid ${c.emeraldBorder}`,
                fontFamily: FONTS.mono,
                fontSize: 14,
                color: c.emerald,
                fontWeight: 600,
              }}
            >
              stays put
            </div>
          </div>

          {/* Clean boundary line */}
          <div
            style={{
              width: "100%",
              display: "flex",
              alignItems: "center",
              gap: 16,
              opacity: splitOp,
            }}
          >
            <div style={{ flex: 1, height: 1, borderTop: `1.5px dashed ${c.activeLine}` }} />
            <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: c.muted, letterSpacing: "0.12em" }}>
              MCP · HTTP API · CLI
            </span>
            <div style={{ flex: 1, height: 1, borderTop: `1.5px dashed ${c.activeLine}` }} />
          </div>

          {/* Swappable bottom runtime layer */}
          <div
            style={{
              opacity: frame >= robotCue - 6 ? 1 : 0.4,
              width: "100%",
              padding: "24px 36px",
              borderRadius: 20,
              backgroundColor: c.surfaceRaised,
              border: `1px solid ${c.subtleLine}`,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <span style={{ fontFamily: FONTS.mono, fontSize: 13, letterSpacing: "0.12em", color: c.muted }}>
                SWAPPABLE ROBOTS
              </span>
              <span style={{ fontSize: 22, fontWeight: 500, color: c.inkSoft }}>
                Antigravity · Claude Code · Codex · OpenCode · MCP Services
              </span>
            </div>
            <span
              style={{
                fontFamily: FONTS.mono,
                fontSize: 13,
                padding: "6px 14px",
                borderRadius: 999,
                backgroundColor: c.chipBg,
                color: c.mutedLight,
              }}
            >
              replaceable
            </span>
          </div>
        </div>
      </BeatStage>

      {/* Beat 2B: Four durable cards revealing one by one on exact word cues */}
      <BeatStage fromFrame={beat2BSwitch}>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 24,
            width: 1120,
          }}
        >
          {pillars.map((item) => {
            const op = interpolate(frame, [item.cue, item.cue + 10], [0, 1], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
              easing: CALM_SHARP,
            });
            return (
              <div
                key={item.badge}
                style={{
                  opacity: op,
                  transform: `translateY(${interpolate(op, [0, 1], [16, 0])}px)`,
                  padding: "28px 30px",
                  borderRadius: 20,
                  backgroundColor: c.surface,
                  border: `1px solid ${c.subtleLine}`,
                  boxShadow: c.windowShadow,
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                }}
              >
                <span
                  style={{
                    alignSelf: "flex-start",
                    fontFamily: FONTS.mono,
                    fontSize: 12,
                    fontWeight: 600,
                    letterSpacing: "0.12em",
                    padding: "4px 11px",
                    borderRadius: 999,
                    backgroundColor: item.tagBg,
                    color: item.tagFg,
                  }}
                >
                  {item.badge}
                </span>
                <span style={{ fontSize: 26, fontWeight: 600, letterSpacing: "-0.02em", color: c.ink }}>
                  {item.title}
                </span>
                <span style={{ fontSize: 17, lineHeight: 1.48, color: c.mutedLight }}>
                  {item.body}
                </span>
              </div>
            );
          })}
        </div>
      </BeatStage>
    </SceneCanvas>
  );
};
