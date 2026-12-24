import React from "react";
import { Audio, interpolate, Sequence, staticFile, useCurrentFrame } from "remotion";
import { BeatStage, SceneCanvas } from "../components/CanvasPrimitives";
import { CALM_SHARP, FONTS, useExplainerTheme } from "../theme";
import { cueFrame, getScene, TIMING } from "../timing";

interface ChatBubbleProps {
  role: "user" | "agent";
  sender: string;
  time: string;
  enterFrame: number;
  frame: number;
  children: React.ReactNode;
}

const ChatBubble: React.FC<ChatBubbleProps> = ({
  role,
  sender,
  time,
  enterFrame,
  frame,
  children,
}) => {
  const c = useExplainerTheme();
  const progress = interpolate(frame, [enterFrame, enterFrame + 10], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  if (progress <= 0.005) return null;

  const isUser = role === "user";
  const translateY = interpolate(progress, [0, 1], [14, 0]);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: isUser ? "flex-end" : "flex-start",
        opacity: progress,
        transform: `translateY(${translateY}px)`,
      }}
    >
      <div
        style={{
          fontFamily: FONTS.mono,
          fontSize: 12,
          letterSpacing: "0.1em",
          textTransform: "uppercase",
          color: isUser ? c.amber : c.muted,
          marginBottom: 5,
          paddingLeft: isUser ? 0 : 4,
          paddingRight: isUser ? 4 : 0,
        }}
      >
        {sender} · {time}
      </div>
      <div
        style={{
          maxWidth: 740,
          backgroundColor: isUser ? c.chatUserBubbleBg : c.chatAgentBubbleBg,
          border: `1px solid ${isUser ? c.chatUserBubbleBorder : c.subtleLine}`,
          borderRadius: isUser ? "16px 16px 4px 16px" : "16px 16px 16px 4px",
          padding: "11px 16px",
          fontSize: 20,
          lineHeight: 1.36,
          fontWeight: 500,
          color: c.ink,
        }}
      >
        {children}
      </div>
    </div>
  );
};

export const Scene01Hook: React.FC = () => {
  const c = useExplainerTheme();
  const frame = useCurrentFrame();
  const scene = getScene("01-hook");

  const failsCue = cueFrame(scene, /fails/i, 0.04);
  const openCue = cueFrame(scene, /open/i, 0.12);
  const brokenCue = cueFrame(scene, /broken/i, 0.25);
  const redCue = cueFrame(scene, /Red/i, 0.30);
  const automationsCue = cueFrame(scene, /automations/i, 0.38);
  const twelveHoursCue = cueFrame(scene, /twelve/i, 0.48, 0);
  const blockedCue = cueFrame(scene, /blocked/i, 0.67);
  const multiplyCue = cueFrame(scene, /Multiply/i, 0.77);
  const unbearableCue = cueFrame(scene, /unbearable/i, 0.90);

  const sidebarThreads = [
    { name: "gh-green-loop", meta: "12h · 48 msgs", status: "blocked?", color: c.coral },
    { name: "marketing-loop", meta: "9h · 31 msgs", status: "running?", color: c.amber },
    { name: "checkout-500", meta: "6h · 19 msgs", status: "waiting?", color: c.coral },
    { name: "stripe-sync", meta: "11h · 27 msgs", status: "resolved?", color: c.muted },
    { name: "billing-webhooks", meta: "8h · 14 msgs", status: "blocked?", color: c.amber },
    { name: "seo-audit-loop", meta: "12h · 52 msgs", status: "running?", color: c.muted },
    { name: "onboarding-fix", meta: "5h · 11 msgs", status: "waiting?", color: c.coral },
  ];

  const alertProgress = interpolate(frame, [failsCue - 2, failsCue + 10], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  const scrollWallY = interpolate(
    frame,
    [twelveHoursCue - 6, blockedCue + 16],
    [0, 128],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: CALM_SHARP,
    },
  );

  const recede = interpolate(frame, [multiplyCue + 4, unbearableCue - 4], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const wallOpacity = interpolate(recede, [0, 1], [1, 0.14]);
  const wallScale = interpolate(recede, [0, 1], [1, 0.95]);

  const thesisOpacity = interpolate(frame, [multiplyCue + 10, unbearableCue], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const thesisY = interpolate(frame, [multiplyCue + 10, unbearableCue], [22, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  const isRedAgain = frame >= brokenCue - 4;

  return (
    <SceneCanvas scene={scene} chapterIndex={1} chapterTotal={5}>
      <Sequence from={scene.leadInFrames}>
        <Audio src={staticFile(scene.audio)} volume={1} />
      </Sequence>
      <Sequence from={Math.max(0, failsCue)}>
        <Audio src={staticFile(TIMING.sfx.alert)} volume={0.28} />
      </Sequence>
      <Sequence from={Math.max(0, openCue + 8)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.25} />
      </Sequence>
      <Sequence from={Math.max(0, redCue - 4)}>
        <Audio src={staticFile(TIMING.sfx.alert)} volume={0.28} />
      </Sequence>
      <Sequence from={Math.max(0, automationsCue - 2)}>
        <Audio src={staticFile(TIMING.sfx.whoosh)} volume={0.26} />
      </Sequence>
      <Sequence from={Math.max(0, blockedCue - 2)}>
        <Audio src={staticFile(TIMING.sfx.alert)} volume={0.28} />
      </Sequence>
      <Sequence from={Math.max(0, multiplyCue + 4)}>
        <Audio src={staticFile(TIMING.sfx.whoosh)} volume={0.24} />
      </Sequence>

      {/* Beat 1A: Manual chat thread nursing a failing GitHub pipeline */}
      <BeatStage fromFrame={0} toFrame={automationsCue - 4}>
        <div
          style={{
            width: 1120,
            height: 670,
            borderRadius: 20,
            backgroundColor: c.chatWindowBg,
            border: `1px solid ${c.subtleLine}`,
            boxShadow: c.windowShadow,
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
          }}
        >
          <div
            style={{
              height: 58,
              padding: "0 24px",
              borderBottom: `1px solid ${c.hairline}`,
              backgroundColor: c.chatHeaderBg,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexShrink: 0,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <div style={{ display: "flex", gap: 8 }}>
                <span style={{ width: 11, height: 11, borderRadius: "50%", backgroundColor: "rgba(244, 63, 94, 0.65)" }} />
                <span style={{ width: 11, height: 11, borderRadius: "50%", backgroundColor: "rgba(245, 158, 11, 0.65)" }} />
                <span style={{ width: 11, height: 11, borderRadius: "50%", backgroundColor: "rgba(52, 211, 153, 0.65)" }} />
              </div>
              <span style={{ fontSize: 18, fontWeight: 600, color: c.ink }}>
                Chat Thread
              </span>
              <span style={{ fontFamily: FONTS.mono, fontSize: 14, color: c.muted }}>
                #ci-checkout-fix
              </span>
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "5px 13px",
                borderRadius: 999,
                backgroundColor: isRedAgain ? c.coralSoft : c.amberSoft,
                border: `1px solid ${isRedAgain ? c.coralBorder : c.amberBorder}`,
                fontFamily: FONTS.mono,
                fontSize: 13,
                fontWeight: 600,
                color: isRedAgain ? c.coral : c.amber,
              }}
            >
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: "50%",
                  backgroundColor: isRedAgain ? c.coral : c.amber,
                }}
              />
              {isRedAgain ? "STILL BROKEN · RED AGAIN" : "PIPELINE FAILED"}
            </div>
          </div>

          <div
            style={{
              margin: "16px 24px 0 24px",
              padding: "12px 18px",
              borderRadius: 14,
              backgroundColor: c.coralSoft,
              border: `1px solid ${c.coralBorder}`,
              borderLeft: `4px solid ${c.coral}`,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              opacity: alertProgress,
              transform: `translateY(${interpolate(alertProgress, [0, 1], [-10, 0])}px)`,
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
              <span style={{ fontFamily: FONTS.mono, fontSize: 12, fontWeight: 600, letterSpacing: "0.12em", color: c.coral }}>
                GITHUB ACTIONS · MAIN FAILED
              </span>
              <span style={{ fontSize: 18, fontWeight: 600, color: c.ink }}>
                Checkout integration suite failed on PR #418
              </span>
            </div>
            <span style={{ fontFamily: FONTS.mono, fontSize: 13, color: c.muted }}>
              14:02
            </span>
          </div>

          <div
            style={{
              flex: 1,
              padding: "18px 26px",
              display: "flex",
              flexDirection: "column",
              gap: 14,
            }}
          >
            <ChatBubble role="user" sender="YOU" time="14:03" enterFrame={openCue} frame={frame}>
              GitHub pipeline is failing on checkout. Fix it.
            </ChatBubble>

            <ChatBubble role="agent" sender="AGENT" time="14:06" enterFrame={openCue + 24} frame={frame}>
              Pushed a patch to main. Tests should pass now.
            </ChatBubble>

            <ChatBubble role="user" sender="YOU" time="14:19" enterFrame={brokenCue - 4} frame={frame}>
              Still broken. Pipeline is red again, look at the logs.
            </ChatBubble>

            <ChatBubble role="agent" sender="AGENT" time="14:20" enterFrame={redCue + 6} frame={frame}>
              Good catch, checking the second failure now...
            </ChatBubble>
          </div>
        </div>
      </BeatStage>

      {/* Beat 1B: Flat sidebar across 12 projects + 12h scroll wall */}
      <BeatStage fromFrame={automationsCue - 2}>
        <div
          style={{
            position: "relative",
            width: 1260,
            height: 690,
            borderRadius: 20,
            backgroundColor: c.chatWindowBg,
            border: `1px solid ${c.subtleLine}`,
            boxShadow: c.windowShadow,
            display: "flex",
            overflow: "hidden",
            opacity: wallOpacity,
            transform: `scale(${wallScale})`,
          }}
        >
          {/* Left flat thread sidebar */}
          <div
            style={{
              width: 390,
              borderRight: `1px solid ${c.hairline}`,
              backgroundColor: c.chatHeaderBg,
              padding: "20px 18px",
              display: "flex",
              flexDirection: "column",
              gap: 10,
              flexShrink: 0,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 6px 8px 6px" }}>
              <span style={{ fontFamily: FONTS.mono, fontSize: 13, fontWeight: 600, letterSpacing: "0.1em", color: c.inkSoft }}>
                ALL THREADS
              </span>
              <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: c.coral, fontWeight: 600 }}>
                12 PROJECTS
              </span>
            </div>

            {sidebarThreads.map((t, idx) => {
              const rowOp = interpolate(
                frame,
                [automationsCue + idx * 4, automationsCue + idx * 4 + 10],
                [0, 1],
                { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: CALM_SHARP },
              );
              const isSelected = idx === 0;
              return (
                <div
                  key={t.name}
                  style={{
                    opacity: rowOp,
                    padding: "10px 12px",
                    borderRadius: 11,
                    backgroundColor: isSelected ? c.bg : c.surface,
                    border: `1px solid ${isSelected ? c.coralBorder : c.subtleLine}`,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                    <span style={{ fontFamily: FONTS.mono, fontSize: 14, fontWeight: 600, color: c.ink }}>
                      {t.name}
                    </span>
                    <span style={{ fontFamily: FONTS.mono, fontSize: 11, color: c.muted }}>
                      {t.meta}
                    </span>
                  </div>
                  <span
                    style={{
                      fontFamily: FONTS.mono,
                      fontSize: 11,
                      fontWeight: 600,
                      padding: "3px 8px",
                      borderRadius: 999,
                      backgroundColor: c.chipBg,
                      color: t.color,
                    }}
                  >
                    {t.status}
                  </span>
                </div>
              );
            })}

            <div
              style={{
                marginTop: 2,
                padding: "8px 12px",
                fontFamily: FONTS.mono,
                fontSize: 12,
                color: c.muted,
                textAlign: "center",
                borderTop: `1px dashed ${c.subtleLine}`,
              }}
            >
              + 34 more automation threads...
            </div>
          </div>

          {/* Right pane: 12-hour scroll wall */}
          <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
            <div
              style={{
                height: 58,
                padding: "0 24px",
                borderBottom: `1px solid ${c.hairline}`,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <span style={{ fontFamily: FONTS.mono, fontSize: 15, fontWeight: 600, color: c.ink }}>
                gh-green-loop · 48 unread messages (12h)
              </span>
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 12,
                  fontWeight: 600,
                  padding: "4px 11px",
                  borderRadius: 999,
                  backgroundColor: frame >= blockedCue - 4 ? c.coralSoft : c.amberSoft,
                  color: frame >= blockedCue - 4 ? c.coral : c.amber,
                }}
              >
                {frame >= blockedCue - 4 ? "WORKING OR BLOCKED?" : "AUTOMATION LOOP"}
              </span>
            </div>

            <div style={{ flex: 1, overflow: "hidden", padding: "18px 24px", position: "relative" }}>
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                  transform: `translateY(-${scrollWallY}px)`,
                }}
              >
                {[
                  { t: "02:14", msg: "Automation triggered: CI failed on commit 91c4e2. Retrying build..." },
                  { t: "04:40", msg: "Opened PR #421. Lint passed, 2 snapshot tests failed." },
                  { t: "06:18", msg: "Rebased branch. Waiting on staging deploy webhook." },
                  { t: "08:52", msg: "Rate limit hit on Stripe test sandbox. Switched fixture." },
                  { t: "10:15", msg: "Question: should I revert the schema tweak or update the test?" },
                  { t: "11:44", msg: "Checking build queue again... (still running or waiting on you?)" },
                ].map((item) => (
                  <div
                    key={item.t}
                    style={{
                      padding: "12px 16px",
                      borderRadius: 12,
                      backgroundColor: item.t === "10:15" ? c.amberSoft : c.surface,
                      border: `1px solid ${item.t === "10:15" ? c.amberBorder : c.subtleLine}`,
                      display: "flex",
                      flexDirection: "column",
                      gap: 4,
                    }}
                  >
                    <span style={{ fontFamily: FONTS.mono, fontSize: 11, color: item.t === "10:15" ? c.amber : c.muted }}>
                      AGENT · {item.t}
                    </span>
                    <span style={{ fontSize: 18, color: c.ink, lineHeight: 1.35 }}>
                      {item.msg}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div
              style={{
                height: 58,
                padding: "0 24px",
                borderTop: `1px solid ${c.hairline}`,
                backgroundColor: c.chatHeaderBg,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <span style={{ fontSize: 17, color: c.inkSoft }}>
                Summarize what happened in the last 12 hours...
              </span>
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 13,
                  color: c.muted,
                  padding: "5px 12px",
                  borderRadius: 8,
                  backgroundColor: c.chipBg,
                }}
              >
                SEND ↵
              </span>
            </div>
          </div>
        </div>
      </BeatStage>

      {/* Punchline overlay */}
      {thesisOpacity > 0.01 && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            textAlign: "center",
            gap: 18,
            opacity: thesisOpacity,
            transform: `translateY(${thesisY}px)`,
            pointerEvents: "none",
          }}
        >
          <span
            style={{
              fontFamily: FONTS.mono,
              fontSize: 19,
              fontWeight: 600,
              letterSpacing: "0.18em",
              textTransform: "uppercase",
              color: c.amber,
            }}
          >
            12 PROJECTS · FLAT THREAD LIST
          </span>
          <div
            style={{
              fontSize: 64,
              fontWeight: 700,
              lineHeight: 1.14,
              letterSpacing: "-0.03em",
              color: c.ink,
              textShadow: c.thesisShadow,
              maxWidth: 1000,
            }}
          >
            Thread lifecycles shouldn&apos;t be
            <br />
            <span style={{ color: c.coral }}>your job</span>.
          </div>
        </div>
      )}
    </SceneCanvas>
  );
};
