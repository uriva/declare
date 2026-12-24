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
  maxWidth?: number;
  fontSize?: number;
  highlight?: boolean;
  children: React.ReactNode;
}

const ChatBubble: React.FC<ChatBubbleProps> = ({
  role,
  sender,
  time,
  enterFrame,
  frame,
  maxWidth = 370,
  fontSize = 18,
  highlight = false,
  children,
}) => {
  const c = useExplainerTheme();
  const progress =
    enterFrame <= 0
      ? 1
      : interpolate(frame, [enterFrame, enterFrame + 10], [0, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
          easing: CALM_SHARP,
        });

  if (progress <= 0.005) return null;

  const isUser = role === "user";
  const translateY = enterFrame <= 0 ? 0 : interpolate(progress, [0, 1], [14, 0]);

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
          fontSize: 11,
          letterSpacing: "0.08em",
          textTransform: "uppercase",
          color: isUser || highlight ? c.amber : c.muted,
          marginBottom: 4,
          paddingLeft: isUser ? 0 : 4,
          paddingRight: isUser ? 4 : 0,
        }}
      >
        {sender} · {time}
      </div>
      <div
        style={{
          maxWidth,
          backgroundColor: isUser
            ? c.chatUserBubbleBg
            : highlight
              ? c.amberSoft
              : c.chatAgentBubbleBg,
          border: `1px solid ${
            isUser
              ? c.chatUserBubbleBorder
              : highlight
                ? c.amberBorder
                : c.subtleLine
          }`,
          borderRadius: isUser ? "16px 16px 4px 16px" : "16px 16px 16px 4px",
          padding: "10px 14px",
          fontSize,
          lineHeight: 1.38,
          fontWeight: isUser ? 600 : 500,
          color: c.ink,
        }}
      >
        {children}
      </div>
    </div>
  );
};

const AGENT_MONOLOGUE = [
  { t: "00:42", msg: "Automation triggered: CI failed on commit 91c4e2. Inspecting build logs..." },
  { t: "02:14", msg: "Opened PR #421 to fix null check. Lint passed, 2 snapshot tests failed." },
  { t: "04:40", msg: "Updated snapshots and rebased branch. Waiting on staging deploy webhook." },
  { t: "06:18", msg: "Rate limit hit on Stripe sandbox. Retrying with backoff in 15m..." },
  { t: "08:52", msg: "Question: should I revert the schema migration or update the staging fixture?", highlight: true },
  { t: "10:15", msg: "No reply yet, trying an alternative workaround on checkout.ts..." },
  { t: "11:44", msg: "Pushed commit 4d9e10. Re-running CI suite (attempt 6 of 8)..." },
] as const;

export const Scene01Hook: React.FC = () => {
  const c = useExplainerTheme();
  const frame = useCurrentFrame();
  const scene = getScene("01-hook");

  const failsCue = cueFrame(scene, /fails/i, 0.04);
  const openCue = cueFrame(scene, /open/i, 0.12);
  const fixCue = cueFrame(scene, /fix/i, 0.16);
  const brokenCue = cueFrame(scene, /broken/i, 0.25);
  const redCue = cueFrame(scene, /Red/i, 0.30);
  const automationsCue = cueFrame(scene, /automations/i, 0.36);
  const twelveHoursCue = cueFrame(scene, /twelve/i, 0.42, 0);
  const unclearCue = cueFrame(scene, /unclear/i, 0.55);
  const blockedCue = cueFrame(scene, /blocked/i, 0.65);
  const multiplyCue = cueFrame(scene, /Multiply/i, 0.73);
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

  // Beat 1B: scroll through the agent talking to itself, then settle cleanly as the user sends the tldr ask
  const tldrSendFrame = unclearCue - 6;
  const scrollWallY = interpolate(
    frame,
    [automationsCue + 6, twelveHoursCue + 30, tldrSendFrame - 6, tldrSendFrame + 16],
    [0, 155, 250, 365],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: CALM_SHARP,
    },
  );

  // Recede cleanly on "Multiply that flat thread list by twelve projects..."
  const recede = interpolate(frame, [multiplyCue + 14, unbearableCue - 4], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const wallOpacity = interpolate(recede, [0, 1], [1, 0.14]);
  const wallScale = interpolate(recede, [0, 1], [1, 0.95]);

  const thesisOpacity = interpolate(frame, [multiplyCue + 18, unbearableCue], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const thesisY = interpolate(frame, [multiplyCue + 18, unbearableCue], [22, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  const isRedAgain = frame >= brokenCue - 4;
  const isTldrSent = frame >= tldrSendFrame;

  return (
    <SceneCanvas scene={scene} chapterIndex={1} chapterTotal={5}>
      <Sequence from={scene.leadInFrames}>
        <Audio src={staticFile(scene.audio)} volume={1} />
      </Sequence>
      <Sequence from={Math.max(0, failsCue)}>
        <Audio src={staticFile(TIMING.sfx.alert)} volume={0.28} />
      </Sequence>
      <Sequence from={Math.max(0, openCue + 6)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.25} />
      </Sequence>
      <Sequence from={Math.max(0, redCue - 4)}>
        <Audio src={staticFile(TIMING.sfx.alert)} volume={0.28} />
      </Sequence>
      <Sequence from={Math.max(0, automationsCue - 4)}>
        <Audio src={staticFile(TIMING.sfx.whoosh)} volume={0.26} />
      </Sequence>
      <Sequence from={Math.max(0, tldrSendFrame)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.3} />
      </Sequence>
      <Sequence from={Math.max(0, blockedCue - 2)}>
        <Audio src={staticFile(TIMING.sfx.alert)} volume={0.26} />
      </Sequence>
      <Sequence from={Math.max(0, multiplyCue + 14)}>
        <Audio src={staticFile(TIMING.sfx.whoosh)} volume={0.24} />
      </Sequence>

      {/* Beat 1A: Crisp mobile-width chat frame (easy to read at a glance) */}
      <BeatStage fromFrame={0} toFrame={automationsCue - 6}>
        <div
          style={{
            width: 500,
            height: 704,
            borderRadius: 30,
            backgroundColor: c.chatWindowBg,
            border: `1.5px solid ${c.subtleLine}`,
            boxShadow: c.windowShadow,
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
          }}
        >
          {/* Mobile chat header */}
          <div
            style={{
              height: 62,
              padding: "0 20px",
              borderBottom: `1px solid ${c.hairline}`,
              backgroundColor: c.chatHeaderBg,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexShrink: 0,
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <span style={{ fontSize: 16, fontWeight: 700, color: c.ink, letterSpacing: "-0.01em" }}>
                Agent Chat
              </span>
              <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: c.muted }}>
                #ci-checkout-fix
              </span>
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 7,
                padding: "5px 11px",
                borderRadius: 999,
                backgroundColor: isRedAgain ? c.coralSoft : c.amberSoft,
                border: `1px solid ${isRedAgain ? c.coralBorder : c.amberBorder}`,
                fontFamily: FONTS.mono,
                fontSize: 11,
                fontWeight: 600,
                color: isRedAgain ? c.coral : c.amber,
              }}
            >
              <span
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: "50%",
                  backgroundColor: isRedAgain ? c.coral : c.amber,
                }}
              />
              {isRedAgain ? "RED AGAIN" : "CI FAILED"}
            </div>
          </div>

          {/* Compact GitHub alert pill */}
          <div
            style={{
              margin: "14px 18px 0 18px",
              padding: "10px 14px",
              borderRadius: 12,
              backgroundColor: c.coralSoft,
              border: `1px solid ${c.coralBorder}`,
              borderLeft: `3.5px solid ${c.coral}`,
              display: "flex",
              flexDirection: "column",
              gap: 3,
              opacity: alertProgress,
              transform: `translateY(${interpolate(alertProgress, [0, 1], [-8, 0])}px)`,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", fontFamily: FONTS.mono, fontSize: 11, fontWeight: 600, color: c.coral }}>
              <span>GITHUB ACTIONS · FAILED</span>
              <span style={{ color: c.muted }}>14:02</span>
            </div>
            <span style={{ fontSize: 15, fontWeight: 600, color: c.ink }}>
              Checkout suite failed on PR #418
            </span>
          </div>

          {/* Mobile chat messages */}
          <div
            style={{
              flex: 1,
              padding: "16px 18px",
              display: "flex",
              flexDirection: "column",
              gap: 14,
              overflow: "hidden",
            }}
          >
            <ChatBubble role="user" sender="YOU" time="14:03" enterFrame={openCue} frame={frame} maxWidth={380} fontSize={18}>
              GitHub pipeline is failing on checkout. Fix it.
            </ChatBubble>

            <ChatBubble role="agent" sender="AGENT" time="14:06" enterFrame={fixCue - 4} frame={frame} maxWidth={380} fontSize={18}>
              Pushed a patch to main. Tests should pass now.
            </ChatBubble>

            <ChatBubble role="user" sender="YOU" time="14:19" enterFrame={brokenCue - 4} frame={frame} maxWidth={380} fontSize={18}>
              Still broken. Red again, check the logs.
            </ChatBubble>

            <ChatBubble role="agent" sender="AGENT" time="14:20" enterFrame={redCue + 4} frame={frame} maxWidth={380} fontSize={18}>
              Good catch, looking at the second failure now...
            </ChatBubble>
          </div>

          {/* Mobile composer */}
          <div
            style={{
              height: 54,
              padding: "0 16px",
              borderTop: `1px solid ${c.hairline}`,
              backgroundColor: c.chatHeaderBg,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <span style={{ fontSize: 15, color: c.muted }}>Message agent...</span>
            <span
              style={{
                fontFamily: FONTS.mono,
                fontSize: 12,
                color: c.muted,
                padding: "4px 10px",
                borderRadius: 999,
                backgroundColor: c.chipBg,
              }}
            >
              ↵
            </span>
          </div>
        </div>
      </BeatStage>

      {/* Beat 1B: Flat 12-project sidebar + narrow readable automation chat wall where agent talks to itself & user asks tldr */}
      <BeatStage fromFrame={automationsCue - 4}>
        <div
          style={{
            position: "relative",
            width: 960,
            height: 704,
            borderRadius: 24,
            backgroundColor: c.chatWindowBg,
            border: `1.5px solid ${c.subtleLine}`,
            boxShadow: c.windowShadow,
            display: "flex",
            overflow: "hidden",
            opacity: wallOpacity,
            transform: `scale(${wallScale})`,
          }}
        >
          {/* Left flat list of threads across 12 projects */}
          <div
            style={{
              width: 330,
              borderRight: `1px solid ${c.hairline}`,
              backgroundColor: c.chatHeaderBg,
              padding: "18px 14px",
              display: "flex",
              flexDirection: "column",
              gap: 9,
              flexShrink: 0,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 6px 6px 6px" }}>
              <span style={{ fontFamily: FONTS.mono, fontSize: 12, fontWeight: 600, letterSpacing: "0.1em", color: c.inkSoft }}>
                ALL THREADS
              </span>
              <span style={{ fontFamily: FONTS.mono, fontSize: 11, color: c.coral, fontWeight: 600 }}>
                12 PROJECTS
              </span>
            </div>

            {sidebarThreads.map((t, idx) => {
              const rowOp = interpolate(
                frame,
                [automationsCue + idx * 3, automationsCue + idx * 3 + 10],
                [0, 1],
                { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: CALM_SHARP },
              );
              const isSelected = idx === 0;
              return (
                <div
                  key={t.name}
                  style={{
                    opacity: rowOp,
                    padding: "9px 11px",
                    borderRadius: 11,
                    backgroundColor: isSelected ? c.bg : c.surface,
                    border: `1px solid ${isSelected ? c.coralBorder : c.subtleLine}`,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 6,
                  }}
                >
                  <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                    <span style={{ fontFamily: FONTS.mono, fontSize: 13, fontWeight: 600, color: c.ink }}>
                      {t.name}
                    </span>
                    <span style={{ fontFamily: FONTS.mono, fontSize: 11, color: c.muted }}>
                      {t.meta}
                    </span>
                  </div>
                  <span
                    style={{
                      fontFamily: FONTS.mono,
                      fontSize: 10,
                      fontWeight: 600,
                      padding: "2px 7px",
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
                padding: "8px 10px",
                fontFamily: FONTS.mono,
                fontSize: 11,
                color: c.muted,
                textAlign: "center",
                borderTop: `1px dashed ${c.subtleLine}`,
              }}
            >
              + 34 more automation threads...
            </div>
          </div>

          {/* Right pane: focused chat column — agent talking to itself for 12h, then user sends "tldr..." */}
          <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
            <div
              style={{
                height: 58,
                padding: "0 20px",
                borderBottom: `1px solid ${c.hairline}`,
                backgroundColor: c.chatHeaderBg,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexShrink: 0,
              }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
                <span style={{ fontFamily: FONTS.mono, fontSize: 14, fontWeight: 600, color: c.ink }}>
                  gh-green-loop
                </span>
                <span style={{ fontFamily: FONTS.mono, fontSize: 11, color: c.muted }}>
                  48 agent messages · 12h ago
                </span>
              </div>
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 11,
                  fontWeight: 600,
                  padding: "4px 10px",
                  borderRadius: 999,
                  backgroundColor: isTldrSent ? c.coralSoft : c.amberSoft,
                  border: `1px solid ${isTldrSent ? c.coralBorder : c.amberBorder}`,
                  color: isTldrSent ? c.coral : c.amber,
                }}
              >
                {isTldrSent ? "WORKING OR BLOCKED?" : "AUTOMATION · 12H"}
              </span>
            </div>

            {/* Scrolling wall of agent-only messages -> user tldr bubble */}
            <div style={{ flex: 1, overflow: "hidden", padding: "16px 20px", position: "relative" }}>
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                  transform: `translateY(-${scrollWallY}px)`,
                }}
              >
                {AGENT_MONOLOGUE.map((item) => (
                  <ChatBubble
                    key={item.t}
                    role="agent"
                    sender="AGENT"
                    time={item.t}
                    enterFrame={0}
                    frame={frame}
                    maxWidth={470}
                    fontSize={16}
                    highlight={"highlight" in item && item.highlight}
                  >
                    {item.msg}
                  </ChatBubble>
                ))}

                {/* User finally arrives after 12h and asks for a tldr */}
                <ChatBubble
                  role="user"
                  sender="YOU"
                  time="12:04"
                  enterFrame={tldrSendFrame}
                  frame={frame}
                  maxWidth={440}
                  fontSize={18}
                >
                  tldr can you summarize the status and what&apos;s waiting on me?
                </ChatBubble>

                {/* Agent keeps going */}
                <ChatBubble
                  role="agent"
                  sender="AGENT"
                  time="12:04"
                  enterFrame={tldrSendFrame + 28}
                  frame={frame}
                  maxWidth={460}
                  fontSize={16}
                >
                  Sure! Summarizing the last 48 messages across 6 runs...
                </ChatBubble>
              </div>
            </div>

            {/* Bottom input composer */}
            <div
              style={{
                height: 54,
                padding: "0 18px",
                borderTop: `1px solid ${c.hairline}`,
                backgroundColor: c.chatHeaderBg,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexShrink: 0,
              }}
            >
              <span style={{ fontSize: 15, color: isTldrSent ? c.muted : c.inkSoft }}>
                {isTldrSent
                  ? "Message gh-green-loop..."
                  : "tldr can you summarize the status and what's waiting on me?"}
              </span>
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 12,
                  color: c.muted,
                  padding: "4px 10px",
                  borderRadius: 999,
                  backgroundColor: c.chipBg,
                }}
              >
                ↵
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
