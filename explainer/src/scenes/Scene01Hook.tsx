import React from "react";
import { Audio, interpolate, Sequence, staticFile, useCurrentFrame } from "remotion";
import { SceneCanvas } from "../components/CanvasPrimitives";
import { CALM_SHARP, COLORS, FONTS } from "../theme";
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
  const progress = interpolate(frame, [enterFrame, enterFrame + 10], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  if (progress <= 0.005) return null;

  const isUser = role === "user";
  const translateY = interpolate(progress, [0, 1], [16, 0]);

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
          fontSize: 13,
          letterSpacing: "0.1em",
          textTransform: "uppercase",
          color: isUser ? COLORS.amber : COLORS.muted,
          marginBottom: 6,
          paddingLeft: isUser ? 0 : 4,
          paddingRight: isUser ? 4 : 0,
        }}
      >
        {sender} · {time}
      </div>
      <div
        style={{
          maxWidth: 780,
          backgroundColor: isUser
            ? "rgba(245, 158, 11, 0.13)"
            : "rgba(244, 241, 234, 0.055)",
          border: `1px solid ${
            isUser ? "rgba(245, 158, 11, 0.34)" : "rgba(244, 241, 234, 0.13)"
          }`,
          borderRadius: isUser ? "18px 18px 4px 18px" : "18px 18px 18px 4px",
          padding: "12px 18px",
          fontSize: 22,
          lineHeight: 1.36,
          fontWeight: 500,
          color: COLORS.ink,
        }}
      >
        {children}
      </div>
    </div>
  );
};

export const Scene01Hook: React.FC = () => {
  const frame = useCurrentFrame();
  const scene = getScene("01-hook");

  const alertCue = cueFrame(scene, /alert/i, 0.03);
  const openCue = cueFrame(scene, /open/i, 0.14);
  const fixCue = cueFrame(scene, /fix/i, 0.34);
  const opensCue = cueFrame(scene, /opens/i, 0.4);
  const mergeCue = cueFrame(scene, /merge/i, 0.49);
  const redCue = cueFrame(scene, /red/i, 0.6);
  const nudgeCue = cueFrame(scene, /nudge/i, 0.67);
  const imperativeCue = cueFrame(scene, /imperative/i, 0.73);
  const stuckCue = cueFrame(scene, /stuck/i, 0.84);
  const orchCue = cueFrame(scene, /orchestrator/i, 0.89);

  const alertProgress = interpolate(frame, [alertCue - 2, alertCue + 10], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  const windowOpacity = interpolate(frame, [0, 12], [0.88, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  const isMerged = frame >= mergeCue;
  const ciRedProgress = interpolate(frame, [redCue - 8, redCue + 6], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const isCiRed = ciRedProgress > 0.35;

  const agentReply2Frame = nudgeCue + 18;

  const scrollY = interpolate(
    frame,
    [nudgeCue - 6, nudgeCue + 12, agentReply2Frame, agentReply2Frame + 14],
    [0, 56, 56, 118],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: CALM_SHARP,
    },
  );

  // Recede chat smoothly on "That's imperative AI. You're stuck playing the orchestrator."
  const recede = interpolate(frame, [imperativeCue + 12, stuckCue + 6], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const chatOpacity = windowOpacity * interpolate(recede, [0, 1], [1, 0.14]);
  const chatScale = interpolate(recede, [0, 1], [1, 0.95]);

  const thesisOpacity = interpolate(frame, [imperativeCue + 16, stuckCue + 10], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const thesisY = interpolate(frame, [imperativeCue + 16, stuckCue + 10], [22, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  const typingHint =
    frame >= openCue && frame < fixCue - 2
      ? "There's an exception in production, fix it..."
      : frame >= nudgeCue - 12 && frame < nudgeCue - 2
        ? "CI is still red..."
        : "Message AI agent...";

  const showNudgeBadge = frame >= nudgeCue;
  const badgeText = showNudgeBadge
    ? "3 NUDGES · WAITING ON YOU"
    : isCiRed
      ? "CI STILL RED · SILENT"
      : isMerged
        ? "PR #418 MERGED"
        : frame >= opensCue
          ? "PR #418 OPENED"
          : "1 PROD ALERT";

  const badgeColor =
    showNudgeBadge || isCiRed
      ? COLORS.coral
      : frame >= opensCue
        ? COLORS.emerald
        : COLORS.amber;

  const badgeBg =
    showNudgeBadge || isCiRed
      ? "rgba(244, 63, 94, 0.14)"
      : frame >= opensCue
        ? "rgba(52, 211, 153, 0.14)"
        : "rgba(245, 158, 11, 0.14)";

  return (
    <SceneCanvas scene={scene} chapterIndex={1} chapterTotal={5}>
      <Sequence from={scene.leadInFrames}>
        <Audio src={staticFile(scene.audio)} volume={1} />
      </Sequence>
      <Sequence from={Math.max(0, alertCue)}>
        <Audio src={staticFile(TIMING.sfx.alert)} volume={0.28} />
      </Sequence>
      <Sequence from={Math.max(0, openCue + 12)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.26} />
      </Sequence>
      <Sequence from={Math.max(0, opensCue)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.26} />
      </Sequence>
      <Sequence from={Math.max(0, mergeCue)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.24} />
      </Sequence>
      <Sequence from={Math.max(0, redCue - 4)}>
        <Audio src={staticFile(TIMING.sfx.alert)} volume={0.3} />
      </Sequence>
      <Sequence from={Math.max(0, nudgeCue - 4)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.28} />
      </Sequence>
      <Sequence from={Math.max(0, imperativeCue + 12)}>
        <Audio src={staticFile(TIMING.sfx.whoosh)} volume={0.24} />
      </Sequence>

      {/* Main animated AI Chat window */}
      <div
        style={{
          position: "relative",
          width: 1120,
          height: 676,
          borderRadius: 24,
          backgroundColor: "#151921",
          border: "1.5px solid rgba(244, 241, 234, 0.14)",
          boxShadow: "0 30px 90px rgba(0, 0, 0, 0.5)",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          opacity: chatOpacity,
          transform: `scale(${chatScale})`,
        }}
      >
        {/* Top chat window header */}
        <div
          style={{
            height: 60,
            padding: "0 26px",
            borderBottom: `1px solid ${COLORS.subtleLine}`,
            backgroundColor: "rgba(11, 14, 18, 0.65)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexShrink: 0,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <div style={{ display: "flex", gap: 8 }}>
              <span
                style={{
                  width: 11,
                  height: 11,
                  borderRadius: "50%",
                  backgroundColor: "rgba(244, 63, 94, 0.55)",
                }}
              />
              <span
                style={{
                  width: 11,
                  height: 11,
                  borderRadius: "50%",
                  backgroundColor: "rgba(245, 158, 11, 0.55)",
                }}
              />
              <span
                style={{
                  width: 11,
                  height: 11,
                  borderRadius: "50%",
                  backgroundColor: "rgba(52, 211, 153, 0.55)",
                }}
              />
            </div>
            <span
              style={{
                fontSize: 19,
                fontWeight: 600,
                color: COLORS.ink,
                letterSpacing: "-0.01em",
              }}
            >
              AI Coding Chat
            </span>
            <span
              style={{
                fontFamily: FONTS.mono,
                fontSize: 14,
                color: COLORS.muted,
              }}
            >
              #prod-checkout-500
            </span>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "6px 14px",
              borderRadius: 999,
              backgroundColor: badgeBg,
              border: `1px solid ${badgeColor}55`,
              fontFamily: FONTS.mono,
              fontSize: 13,
              fontWeight: 600,
              letterSpacing: "0.08em",
              color: badgeColor,
            }}
          >
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: "50%",
                backgroundColor: badgeColor,
              }}
            />
            {badgeText}
          </div>
        </div>

        {/* Pinned Inbox Alert Banner */}
        <div
          style={{
            margin: "16px 26px 0 26px",
            padding: "12px 18px",
            borderRadius: 14,
            backgroundColor: "rgba(244, 63, 94, 0.1)",
            border: "1px solid rgba(244, 63, 94, 0.34)",
            borderLeft: `4px solid ${COLORS.coral}`,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexShrink: 0,
            opacity: alertProgress,
            transform: `translateY(${interpolate(alertProgress, [0, 1], [-12, 0])}px)`,
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
            <span
              style={{
                fontFamily: FONTS.mono,
                fontSize: 12,
                fontWeight: 600,
                letterSpacing: "0.12em",
                color: COLORS.coral,
              }}
            >
              INBOX ALERT · PROD-API
            </span>
            <span
              style={{
                fontSize: 19,
                fontWeight: 600,
                color: COLORS.ink,
              }}
            >
              500 Internal Server Error on /api/checkout — error rate spiked to 12%
            </span>
          </div>
          <span
            style={{
              fontFamily: FONTS.mono,
              fontSize: 14,
              color: COLORS.muted,
            }}
          >
            14:02
          </span>
        </div>

        {/* Scrolling Chat Message Viewport */}
        <div
          style={{
            flex: 1,
            overflow: "hidden",
            padding: "16px 28px 12px 28px",
            position: "relative",
          }}
        >
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 13,
              transform: `translateY(-${scrollY}px)`,
            }}
          >
            {/* Message 1: User asks agent to fix bug */}
            <ChatBubble
              role="user"
              sender="YOU"
              time="14:02"
              enterFrame={openCue + 10}
              frame={frame}
            >
              There&apos;s an exception in production on /api/checkout. Fix it.
            </ChatBubble>

            {/* Message 2: Agent opens PR -> User merges -> CI stays red */}
            <ChatBubble
              role="agent"
              sender="AI AGENT"
              time="14:04"
              enterFrame={opensCue - 2}
              frame={frame}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 11 }}>
                <span>Opened PR #418 to patch the null check in checkout.ts.</span>
                <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                  <span
                    style={{
                      fontFamily: FONTS.mono,
                      fontSize: 15,
                      fontWeight: 600,
                      padding: "5px 12px",
                      borderRadius: 8,
                      backgroundColor: isMerged
                        ? "rgba(167, 139, 250, 0.16)"
                        : "rgba(52, 211, 153, 0.14)",
                      border: `1px solid ${
                        isMerged ? "rgba(167, 139, 250, 0.45)" : "rgba(52, 211, 153, 0.35)"
                      }`,
                      color: isMerged ? "#C4B5FD" : COLORS.emerald,
                    }}
                  >
                    {isMerged ? "✓ PR #418 · Merged by you" : "PR #418 · Open"}
                  </span>
                  <span
                    style={{
                      fontFamily: FONTS.mono,
                      fontSize: 15,
                      fontWeight: 600,
                      padding: "5px 12px",
                      borderRadius: 8,
                      backgroundColor: isCiRed
                        ? "rgba(244, 63, 94, 0.18)"
                        : "rgba(244, 241, 234, 0.08)",
                      border: `1px solid ${
                        isCiRed ? "rgba(244, 63, 94, 0.55)" : "rgba(244, 241, 234, 0.16)"
                      }`,
                      color: isCiRed ? COLORS.coral : COLORS.muted,
                    }}
                  >
                    {isCiRed ? "✕ CI Still Red · 2 tests failing" : "○ CI Checks running..."}
                  </span>
                  {isCiRed && (
                    <span
                      style={{
                        fontFamily: FONTS.mono,
                        fontSize: 14,
                        color: COLORS.muted,
                        opacity: ciRedProgress,
                      }}
                    >
                      20m elapsed · silent
                    </span>
                  )}
                </div>
              </div>
            </ChatBubble>

            {/* Message 3: User nudges again */}
            <ChatBubble
              role="user"
              sender="YOU"
              time="14:24"
              enterFrame={nudgeCue - 6}
              frame={frame}
            >
              CI is still red. Can you fix the failing tests and re-run?
            </ChatBubble>

            {/* Message 4: Agent stalls */}
            <ChatBubble
              role="agent"
              sender="AI AGENT"
              time="14:25"
              enterFrame={agentReply2Frame}
              frame={frame}
            >
              Good catch! Looking at the test logs now...
            </ChatBubble>
          </div>
        </div>

        {/* Bottom Chat Input Composer */}
        <div
          style={{
            height: 58,
            padding: "0 24px",
            borderTop: `1px solid ${COLORS.subtleLine}`,
            backgroundColor: "rgba(11, 14, 18, 0.72)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexShrink: 0,
          }}
        >
          <span
            style={{
              fontSize: 18,
              color:
                typingHint === "Message AI agent..." ? COLORS.muted : COLORS.inkSoft,
            }}
          >
            {typingHint}
          </span>
          <div
            style={{
              padding: "6px 14px",
              borderRadius: 10,
              backgroundColor: "rgba(244, 241, 234, 0.08)",
              fontFamily: FONTS.mono,
              fontSize: 14,
              color: COLORS.muted,
            }}
          >
            SEND ↵
          </div>
        </div>
      </div>

      {/* Punchline overlay as chat recedes on "You're stuck playing the orchestrator." */}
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
              color: COLORS.amber,
            }}
          >
            IMPERATIVE AI
          </span>
          <div
            style={{
              fontSize: 66,
              fontWeight: 700,
              lineHeight: 1.14,
              letterSpacing: "-0.03em",
              color: COLORS.ink,
              textShadow: "0 12px 42px rgba(11, 14, 18, 0.95)",
              maxWidth: 980,
            }}
          >
            You&apos;re stuck playing
            <br />
            the <span style={{ color: COLORS.coral }}>orchestrator</span>.
          </div>
        </div>
      )}
    </SceneCanvas>
  );
};
