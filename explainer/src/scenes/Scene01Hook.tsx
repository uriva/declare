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

const MSG_1 = "GitHub pipeline is failing on checkout. Fix it.";
const MSG_2 = "Still broken. Red again, check the logs.";
const TLDR_MSG = "tldr can you summarize the status and what's waiting on me?";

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

  const emailCue = cueFrame(scene, /email/i, 0.08);
  const openCue = cueFrame(scene, /open/i, 0.17);
  const fixCue = cueFrame(scene, /fix/i, 0.23);
  const brokenCue = cueFrame(scene, /broken/i, 0.29);
  const redCue = cueFrame(scene, /Red/i, 0.34);
  const automationsCue = cueFrame(scene, /automations/i, 0.44);
  const twelveHoursCue = cueFrame(scene, /twelve/i, 0.50, 0);
  const wallCue = cueFrame(scene, /wall/i, 0.55);
  const unclearCue = cueFrame(scene, /unclear/i, 0.60);
  const blockedCue = cueFrame(scene, /blocked/i, 0.68);
  const multiplyCue = cueFrame(scene, /Multiply/i, 0.78);
  const stuckCue = cueFrame(scene, /stuck/i, 0.89);
  const orchestratorCue = cueFrame(scene, /orchestrator/i, 0.94);

  const sidebarThreads = [
    { name: "gh-green-loop", meta: "12h · 48 msgs", status: "blocked?", color: c.coral },
    { name: "marketing-loop", meta: "9h · 31 msgs", status: "running?", color: c.amber },
    { name: "checkout-500", meta: "6h · 19 msgs", status: "waiting?", color: c.coral },
    { name: "stripe-sync", meta: "11h · 27 msgs", status: "resolved?", color: c.muted },
    { name: "billing-webhooks", meta: "8h · 14 msgs", status: "blocked?", color: c.amber },
    { name: "seo-audit-loop", meta: "12h · 52 msgs", status: "running?", color: c.muted },
    { name: "onboarding-fix", meta: "5h · 11 msgs", status: "waiting?", color: c.coral },
  ];

  // Beat 1A-0: Laptop says "IN FLOW" while phone scrolls TikTok cat videos -> sudden CI email alert
  const emailToastProg = interpolate(frame, [emailCue - 4, emailCue + 10], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const chatEnterFrame = Math.max(openCue - 6, emailCue + 34);
  const tiktokScrollPct = interpolate(frame, [34, 52], [0, 100], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const cat1Liked = frame >= 20;
  const heartPopScale = interpolate(frame, [19, 24, 30], [1, 1.38, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const swipeHintOp = interpolate(frame, [31, 35, 48, 53], [0, 0.85, 0.85, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const swipeHintY = interpolate(frame, [33, 51], [110, -90], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const tailSwing = Math.sin(frame * 0.22) * 14;
  const catBlink = frame % 44 >= 40 && frame % 44 <= 42;
  const laserX = 165 + Math.sin(frame * 0.28) * 68;
  const laserY = 352 + Math.cos(frame * 0.36) * 14;
  const cat2Jump = Math.abs(Math.sin(frame * 0.24)) * -10;

  // Beat 1A-1: Mobile chat with visible typing inside composer before sending
  const msg1TypeStart = chatEnterFrame + 6;
  const msg1SendFrame = Math.max(msg1TypeStart + 24, fixCue - 8);
  const msg1Typed = Math.floor(
    interpolate(frame, [msg1TypeStart, msg1SendFrame - 4], [0, MSG_1.length], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    }),
  );

  const agent1Frame = msg1SendFrame + 16;
  const msg2TypeStart = Math.max(agent1Frame + 14, brokenCue - 18);
  const msg2SendFrame = Math.max(msg2TypeStart + 22, redCue - 4);
  const msg2Typed = Math.floor(
    interpolate(frame, [msg2TypeStart, msg2SendFrame - 4], [0, MSG_2.length], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    }),
  );

  const activeMobileDraft =
    frame >= msg1TypeStart && frame < msg1SendFrame
      ? MSG_1.slice(0, msg1Typed)
      : frame >= msg2TypeStart && frame < msg2SendFrame
        ? MSG_2.slice(0, msg2Typed)
        : "";
  const isMobileTyping = activeMobileDraft.length > 0;
  const mobileSendPulse =
    (frame >= msg1SendFrame - 4 && frame <= msg1SendFrame + 3) ||
    (frame >= msg2SendFrame - 4 && frame <= msg2SendFrame + 3);

  // Beat 1B: Agent monologue scrolls for 12h -> user visibly types TLDR in composer -> clicks Send -> bubble appears!
  const tldrTypeStart = Math.max(twelveHoursCue + 16, wallCue - 4);
  const tldrSendFrame = Math.max(tldrTypeStart + 44, blockedCue - 12);
  const tldrTyped = Math.floor(
    interpolate(frame, [tldrTypeStart, tldrSendFrame - 5], [0, TLDR_MSG.length], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    }),
  );
  const isTldrTyping = frame >= tldrTypeStart && frame < tldrSendFrame;
  const isTldrSent = frame >= tldrSendFrame;
  const tldrSendPulse = frame >= tldrSendFrame - 4 && frame <= tldrSendFrame + 4;

  const scrollWallY = interpolate(
    frame,
    [automationsCue + 4, tldrTypeStart, tldrSendFrame - 4, tldrSendFrame + 16],
    [0, 210, 250, 365],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: CALM_SHARP,
    },
  );

  // Recede cleanly on "Multiply that flat thread list by twelve projects, and you're stuck playing the orchestrator."
  const recedeStart = Math.min(stuckCue - 14, multiplyCue + 28);
  const recede = interpolate(frame, [recedeStart, orchestratorCue - 2], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const wallOpacity = interpolate(recede, [0, 1], [1, 0.14]);
  const wallScale = interpolate(recede, [0, 1], [1, 0.95]);

  const thesisOpacity = interpolate(frame, [recedeStart + 4, orchestratorCue + 2], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });
  const thesisY = interpolate(frame, [recedeStart + 4, orchestratorCue + 2], [22, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  const isRedAgain = frame >= msg2TypeStart;
  const cursorBlink = Math.floor(frame / 10) % 2 === 0;

  return (
    <SceneCanvas scene={scene} chapterIndex={1} chapterTotal={5}>
      <Sequence from={scene.leadInFrames}>
        <Audio src={staticFile(scene.audio)} volume={1} />
      </Sequence>
      <Sequence from={Math.max(0, emailCue)}>
        <Audio src={staticFile(TIMING.sfx.alert)} volume={0.28} />
      </Sequence>
      <Sequence from={Math.max(0, msg1SendFrame)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.24} />
      </Sequence>
      <Sequence from={Math.max(0, msg2SendFrame)}>
        <Audio src={staticFile(TIMING.sfx.alert)} volume={0.26} />
      </Sequence>
      <Sequence from={Math.max(0, automationsCue - 6)}>
        <Audio src={staticFile(TIMING.sfx.whoosh)} volume={0.22} />
      </Sequence>
      <Sequence from={Math.max(0, tldrSendFrame)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.28} />
      </Sequence>
      <Sequence from={Math.max(0, recedeStart)}>
        <Audio src={staticFile(TIMING.sfx.whoosh)} volume={0.22} />
      </Sequence>

      {/* Beat 1A-0: Laptop says "IN FLOW" while phone scrolls TikTok cat videos -> sudden email alert */}
      <BeatStage fromFrame={0} toFrame={chatEnterFrame - 2}>
        <div
          style={{
            position: "relative",
            width: 1080,
            height: 620,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 28,
          }}
        >
          {/* Left: Laptop editor faithfully claiming "IN FLOW" */}
          <div
            style={{
              width: 650,
              height: 450,
              borderRadius: 20,
              backgroundColor: c.chatWindowBg,
              border: `1.5px solid ${c.subtleLine}`,
              boxShadow: c.windowShadow,
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              opacity: interpolate(emailToastProg, [0, 1], [0.78, 0.42]),
            }}
          >
            <div
              style={{
                height: 48,
                padding: "0 18px",
                borderBottom: `1px solid ${c.hairline}`,
                backgroundColor: c.chatHeaderBg,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
                <span style={{ width: 8, height: 8, borderRadius: "50%", backgroundColor: c.emerald }} />
                <span style={{ fontFamily: FONTS.mono, fontSize: 13, fontWeight: 600, color: c.ink }}>
                  billing-v2 / pricingEngine.ts
                </span>
              </div>
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 11,
                  padding: "3px 10px",
                  borderRadius: 999,
                  backgroundColor: c.emeraldSoft,
                  color: c.emerald,
                  fontWeight: 600,
                }}
              >
                IN FLOW
              </span>
            </div>

            <div
              style={{
                flex: 1,
                padding: "26px 28px",
                fontFamily: FONTS.mono,
                fontSize: 15,
                lineHeight: 1.9,
                color: c.mutedLight,
              }}
            >
              <div><span style={{ color: c.muted }}>42</span>  export function calculateTier(usage: number) &#123;</div>
              <div><span style={{ color: c.muted }}>43</span>    const base = usage &gt; 10_000 ? 49 : 19;</div>
              <div><span style={{ color: c.muted }}>44</span>    const discount = resolveAnnualRate(usage);</div>
              <div style={{ color: c.ink, fontWeight: 600 }}>
                <span style={{ color: c.muted, fontWeight: 400 }}>45</span>    return Math.round(base * (1 - discount));
                <span
                  style={{
                    display: "inline-block",
                    width: 2.5,
                    height: 17,
                    backgroundColor: c.emerald,
                    marginLeft: 4,
                    verticalAlign: "-3px",
                    opacity: cursorBlink ? 1 : 0,
                  }}
                />
              </div>
              <div><span style={{ color: c.muted }}>46</span>  &#125;</div>
            </div>
          </div>

          {/* Right: Phone scrolling TikTok cat videos */}
          <div
            style={{
              position: "relative",
              width: 326,
              height: 600,
              borderRadius: 42,
              backgroundColor: "#0B0B0F",
              border: `6px solid ${c.mode === "dark" ? "#26262C" : "#1D1D22"}`,
              boxShadow: c.windowShadow,
              overflow: "hidden",
              display: "flex",
              flexDirection: "column",
              flexShrink: 0,
            }}
          >
            {/* Dynamic Island */}
            <div
              style={{
                position: "absolute",
                top: 10,
                left: "50%",
                transform: "translateX(-50%)",
                width: 88,
                height: 22,
                borderRadius: 999,
                backgroundColor: "#000000",
                zIndex: 10,
              }}
            />

            {/* Top TikTok tab overlay */}
            <div
              style={{
                position: "absolute",
                top: 40,
                left: 0,
                right: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 18,
                zIndex: 8,
                fontSize: 13,
                fontWeight: 700,
                textShadow: "0 1px 6px rgba(0,0,0,0.65)",
              }}
            >
              <span style={{ color: "rgba(255,255,255,0.58)" }}>Following</span>
              <span
                style={{
                  color: "#FFFFFF",
                  paddingBottom: 3,
                  borderBottom: "2.5px solid #FFFFFF",
                }}
              >
                For You
              </span>
            </div>

            {/* Vertically scrolling TikTok feed viewport */}
            <div style={{ position: "relative", flex: 1, overflow: "hidden" }}>
              <div
                style={{
                  width: "100%",
                  height: "100%",
                  transform: `translateY(-${tiktokScrollPct}%)`,
                }}
              >
                {/* Video 1: Orange tabby loaf in cardboard box */}
                <div
                  style={{
                    position: "relative",
                    width: "100%",
                    height: "100%",
                    background: "linear-gradient(180deg, #3A271E 0%, #241914 55%, #120E0D 100%)",
                    overflow: "hidden",
                  }}
                >
                  <svg width={314} height={540} viewBox="0 0 314 540" style={{ display: "block" }}>
                    {/* Cozy rug floor */}
                    <ellipse cx={157} cy={386} rx={118} ry={26} fill="rgba(0,0,0,0.34)" />
                    {/* Wagging tail behind box */}
                    <path
                      d={`M 218 292 Q ${256 + tailSwing} 254 ${242 + tailSwing * 0.7} 218`}
                      fill="none"
                      stroke="#E58B43"
                      strokeWidth={14}
                      strokeLinecap="round"
                    />
                    {/* Orange cat ears */}
                    <polygon points="104,218 118,176 144,205" fill="#E58B43" />
                    <polygon points="111,210 120,186 135,204" fill="#F4B2A6" />
                    <polygon points="210,218 196,176 170,205" fill="#E58B43" />
                    <polygon points="203,210 194,186 179,204" fill="#F4B2A6" />
                    {/* Cat head & round body peeking out */}
                    <ellipse cx={157} cy={246} rx={58} ry={48} fill="#F29E52" />
                    {/* Tabby forehead stripes */}
                    <path d="M 146 202 L 149 216 M 157 199 L 157 216 M 168 202 L 165 216" stroke="#C56D28" strokeWidth={4} strokeLinecap="round" />
                    {/* Eyes (blink periodically) */}
                    {catBlink ? (
                      <>
                        <path d="M 127 242 Q 136 248 145 242" fill="none" stroke="#1E1714" strokeWidth={3.5} strokeLinecap="round" />
                        <path d="M 169 242 Q 178 248 187 242" fill="none" stroke="#1E1714" strokeWidth={3.5} strokeLinecap="round" />
                      </>
                    ) : (
                      <>
                        <circle cx={136} cy={241} r={8.5} fill="#1E1714" />
                        <circle cx={139} cy={238} r={2.8} fill="#FFFFFF" />
                        <circle cx={178} cy={241} r={8.5} fill="#1E1714" />
                        <circle cx={181} cy={238} r={2.8} fill="#FFFFFF" />
                      </>
                    )}
                    {/* Pink nose + :3 mouth + whiskers */}
                    <polygon points="152,253 162,253 157,259" fill="#F28482" />
                    <path d="M 148 263 Q 153 268 157 262 Q 161 268 166 263" fill="none" stroke="#3B2316" strokeWidth={2.5} strokeLinecap="round" />
                    <path d="M 96 248 L 118 252 M 94 259 L 117 259 M 196 252 L 218 248 M 197 259 L 220 259" stroke="#C56D28" strokeWidth={2} strokeLinecap="round" />
                    {/* Cute paws resting on box rim */}
                    <ellipse cx={124} cy={285} rx={16} ry={10} fill="#FCE0C3" />
                    <ellipse cx={190} cy={285} rx={16} ry={10} fill="#FCE0C3" />
                    {/* Cardboard box */}
                    <rect x={82} y={284} width={150} height={100} rx={8} fill="#B88450" stroke="#8C6036" strokeWidth={2.5} />
                    <polygon points="82,284 62,306 82,314" fill="#9E6E3F" />
                    <polygon points="232,284 252,306 232,314" fill="#9E6E3F" />
                    <rect x={120} y={316} width={74} height={26} rx={4} fill="#E7CFAF" opacity={0.9} />
                    <text x={157} y={333} textAnchor="middle" fill="#5A391E" fontFamily={FONTS.mono} fontSize={11} fontWeight={700}>
                      IF I FITS
                    </text>
                  </svg>

                  {/* Right TikTok action rail */}
                  <div
                    style={{
                      position: "absolute",
                      right: 12,
                      bottom: 84,
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      gap: 14,
                      color: "#FFFFFF",
                      fontFamily: FONTS.mono,
                      fontSize: 10,
                    }}
                  >
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
                      <span
                        style={{
                          fontSize: 24,
                          color: cat1Liked ? "#FF4D6D" : "#FFFFFF",
                          transform: `scale(${heartPopScale})`,
                          lineHeight: 1,
                        }}
                      >
                        ♥
                      </span>
                      <span>{cat1Liked ? "482.2K" : "482.1K"}</span>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
                      <span style={{ fontSize: 20, lineHeight: 1 }}>●</span>
                      <span>3,412</span>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
                      <span style={{ fontSize: 20, lineHeight: 1 }}>↗</span>
                      <span>12.9K</span>
                    </div>
                  </div>

                  {/* Bottom-left TikTok caption */}
                  <div
                    style={{
                      position: "absolute",
                      left: 14,
                      right: 68,
                      bottom: 18,
                      display: "flex",
                      flexDirection: "column",
                      gap: 4,
                      color: "#FFFFFF",
                    }}
                  >
                    <span style={{ fontSize: 13, fontWeight: 700 }}>@loaf_daily</span>
                    <span style={{ fontSize: 12, color: "rgba(255,255,255,0.88)", lineHeight: 1.35 }}>
                      he fits he sits #catsoftiktok #cats
                    </span>
                    <span style={{ fontFamily: FONTS.mono, fontSize: 10, color: "rgba(255,255,255,0.68)" }}>
                      ♪ meow lofi beats - original sound
                    </span>
                  </div>
                </div>

                {/* Video 2: Tuxedo cat chasing glowing red laser dot */}
                <div
                  style={{
                    position: "relative",
                    width: "100%",
                    height: "100%",
                    background: "linear-gradient(180deg, #1E243B 0%, #151829 55%, #0D0F18 100%)",
                    overflow: "hidden",
                  }}
                >
                  <svg width={314} height={540} viewBox="0 0 314 540" style={{ display: "block" }}>
                    {/* Floor shadow */}
                    <ellipse cx={148} cy={340} rx={96} ry={22} fill="rgba(0,0,0,0.38)" />
                    {/* Bouncing red laser dot */}
                    <circle cx={laserX} cy={laserY} r={14} fill="rgba(255,77,109,0.28)" />
                    <circle cx={laserX} cy={laserY} r={5.5} fill="#FF4D6D" />
                    {/* Playful tuxedo cat */}
                    <g transform={`translate(0, ${cat2Jump})`}>
                      {/* Curved tail */}
                      <path
                        d={`M 86 270 Q ${58 + tailSwing * 0.6} 214 ${84 + tailSwing * 0.4} 188`}
                        fill="none"
                        stroke="#1E2028"
                        strokeWidth={12}
                        strokeLinecap="round"
                      />
                      {/* Body */}
                      <ellipse cx={136} cy={272} rx={52} ry={34} fill="#252834" />
                      {/* White tuxedo chest */}
                      <ellipse cx={166} cy={276} rx={22} ry={18} fill="#F5F5F7" />
                      {/* Paws */}
                      <ellipse cx={176} cy={302} rx={13} ry={8} fill="#F5F5F7" />
                      <ellipse cx={108} cy={302} rx={12} ry={8} fill="#F5F5F7" />
                      {/* Head + ears */}
                      <polygon points="150,206 158,172 180,196" fill="#252834" />
                      <polygon points="204,206 200,172 178,196" fill="#252834" />
                      <circle cx={178} cy={224} r={34} fill="#252834" />
                      {/* White muzzle */}
                      <ellipse cx={182} cy={238} rx={18} ry={12} fill="#F5F5F7" />
                      {/* Big focused eyes tracking laser */}
                      <circle cx={168} cy={218} r={7.5} fill="#FACC15" />
                      <circle cx={169} cy={220} r={4} fill="#111111" />
                      <circle cx={192} cy={218} r={7.5} fill="#FACC15" />
                      <circle cx={193} cy={220} r={4} fill="#111111" />
                      {/* Pink nose */}
                      <polygon points="177,232 186,232 181.5,237" fill="#F28482" />
                    </g>
                  </svg>

                  {/* Right TikTok action rail */}
                  <div
                    style={{
                      position: "absolute",
                      right: 12,
                      bottom: 84,
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      gap: 14,
                      color: "#FFFFFF",
                      fontFamily: FONTS.mono,
                      fontSize: 10,
                    }}
                  >
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
                      <span style={{ fontSize: 24, color: "#FFFFFF", lineHeight: 1 }}>♥</span>
                      <span>1.2M</span>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
                      <span style={{ fontSize: 20, lineHeight: 1 }}>●</span>
                      <span>14.8K</span>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
                      <span style={{ fontSize: 20, lineHeight: 1 }}>↗</span>
                      <span>31.4K</span>
                    </div>
                  </div>

                  {/* Bottom-left TikTok caption */}
                  <div
                    style={{
                      position: "absolute",
                      left: 14,
                      right: 68,
                      bottom: 18,
                      display: "flex",
                      flexDirection: "column",
                      gap: 4,
                      color: "#FFFFFF",
                    }}
                  >
                    <span style={{ fontSize: 13, fontWeight: 700 }}>@tiny_paws</span>
                    <span style={{ fontSize: 12, color: "rgba(255,255,255,0.88)", lineHeight: 1.35 }}>
                      3am zoomies unlocked #catsoftiktok
                    </span>
                    <span style={{ fontFamily: FONTS.mono, fontSize: 10, color: "rgba(255,255,255,0.68)" }}>
                      ♪ purr synthwave - trending
                    </span>
                  </div>
                </div>
              </div>

              {/* Subtle thumb swipe-up gesture indicator during scroll */}
              {swipeHintOp > 0.02 && (
                <div
                  style={{
                    position: "absolute",
                    left: "52%",
                    top: "52%",
                    width: 44,
                    height: 44,
                    borderRadius: "50%",
                    backgroundColor: "rgba(255,255,255,0.22)",
                    border: "2px solid rgba(255,255,255,0.65)",
                    opacity: swipeHintOp,
                    transform: `translate(-50%, ${swipeHintY}px)`,
                    pointerEvents: "none",
                  }}
                />
              )}

              {/* Inner dim scrim when email banner interrupts (keeps phone bezel crisp in light mode) */}
              {emailToastProg > 0.01 && (
                <div
                  style={{
                    position: "absolute",
                    inset: 0,
                    backgroundColor: `rgba(0,0,0,${(emailToastProg * 0.38).toFixed(3)})`,
                    pointerEvents: "none",
                  }}
                />
              )}
            </div>

            {/* TikTok bottom nav bar */}
            <div
              style={{
                height: 46,
                backgroundColor: "#000000",
                borderTop: "1px solid rgba(255,255,255,0.12)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-around",
                fontSize: 10,
                fontWeight: 600,
                color: "rgba(255,255,255,0.58)",
                flexShrink: 0,
              }}
            >
              <span style={{ color: "#FFFFFF" }}>Home</span>
              <span>Friends</span>
              <span
                style={{
                  padding: "2px 11px",
                  borderRadius: 7,
                  backgroundColor: "#FFFFFF",
                  color: "#000000",
                  fontSize: 14,
                  fontWeight: 800,
                  boxShadow: "-3px 0 0 #25F4EE, 3px 0 0 #FE2C55",
                }}
              >
                +
              </span>
              <span>Inbox</span>
              <span>Profile</span>
            </div>
          </div>

          {/* Sudden email notification dropping in on cue */}
          {emailToastProg > 0.01 && (
            <div
              style={{
                position: "absolute",
                top: 26,
                right: 12,
                width: 500,
                borderRadius: 18,
                backgroundColor: c.popoverBg,
                border: `1.5px solid ${c.coralBorder}`,
                borderLeft: `4px solid ${c.coral}`,
                boxShadow: c.popoverShadow,
                padding: "16px 20px",
                display: "flex",
                flexDirection: "column",
                gap: 6,
                opacity: emailToastProg,
                transform: `translateY(${interpolate(emailToastProg, [0, 1], [-22, 0])}px)`,
                zIndex: 20,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontFamily: FONTS.mono, fontSize: 11 }}>
                <span style={{ color: c.coral, fontWeight: 700, letterSpacing: "0.08em" }}>
                  NEW EMAIL · GITHUB ACTIONS
                </span>
                <span style={{ color: c.muted }}>now</span>
              </div>
              <div style={{ fontSize: 18, fontWeight: 700, color: c.ink }}>
                [checkout-app] Run failed: main CI pipeline
              </div>
              <div style={{ fontSize: 14, color: c.mutedLight }}>
                Checkout integration suite failed on PR #418 (another project)
              </div>
            </div>
          )}
        </div>
      </BeatStage>

      {/* Beat 1A-1: Mobile-width chat with live typing inside composer */}
      <BeatStage fromFrame={chatEnterFrame} toFrame={automationsCue - 8}>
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
                checkout-app · #ci-fix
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
            <ChatBubble role="user" sender="YOU" time="14:03" enterFrame={msg1SendFrame} frame={frame} maxWidth={380} fontSize={18}>
              {MSG_1}
            </ChatBubble>

            <ChatBubble role="agent" sender="AGENT" time="14:06" enterFrame={agent1Frame} frame={frame} maxWidth={380} fontSize={18}>
              Pushed a patch to main. Tests should pass now.
            </ChatBubble>

            <ChatBubble role="user" sender="YOU" time="14:19" enterFrame={msg2SendFrame} frame={frame} maxWidth={380} fontSize={18}>
              {MSG_2}
            </ChatBubble>

            <ChatBubble role="agent" sender="AGENT" time="14:20" enterFrame={msg2SendFrame + 16} frame={frame} maxWidth={380} fontSize={18}>
              Good catch, looking at the second failure now...
            </ChatBubble>
          </div>

          {/* Live-typing mobile composer */}
          <div
            style={{
              minHeight: 58,
              padding: "10px 16px",
              borderTop: `1px solid ${isMobileTyping ? c.activeLine : c.hairline}`,
              backgroundColor: c.chatHeaderBg,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
            }}
          >
            <span style={{ fontSize: 15, color: isMobileTyping ? c.ink : c.muted, fontWeight: isMobileTyping ? 500 : 400, lineHeight: 1.35 }}>
              {isMobileTyping ? (
                <>
                  {activeMobileDraft}
                  {cursorBlink && (
                    <span style={{ display: "inline-block", width: 2, height: 16, backgroundColor: c.ink, marginLeft: 2, verticalAlign: "-3px" }} />
                  )}
                </>
              ) : (
                "Message agent..."
              )}
            </span>
            <span
              style={{
                fontFamily: FONTS.mono,
                fontSize: 12,
                fontWeight: 600,
                color: isMobileTyping ? c.bg : c.muted,
                padding: "5px 11px",
                borderRadius: 999,
                backgroundColor: isMobileTyping ? c.ink : c.chipBg,
                transform: mobileSendPulse ? "scale(0.9)" : "scale(1)",
                flexShrink: 0,
              }}
            >
              ↵
            </span>
          </div>
        </div>
      </BeatStage>

      {/* Beat 1B: 12h agent monologue -> user visibly types "tldr..." in the input -> sends */}
      <BeatStage fromFrame={automationsCue - 6}>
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
                  backgroundColor: frame >= unclearCue ? c.coralSoft : c.amberSoft,
                  border: `1px solid ${frame >= unclearCue ? c.coralBorder : c.amberBorder}`,
                  color: frame >= unclearCue ? c.coral : c.amber,
                }}
              >
                {frame >= unclearCue ? "WORKING OR BLOCKED?" : "AUTOMATION · 12H"}
              </span>
            </div>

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

                <ChatBubble
                  role="user"
                  sender="YOU"
                  time="12:04"
                  enterFrame={tldrSendFrame}
                  frame={frame}
                  maxWidth={450}
                  fontSize={17}
                >
                  {TLDR_MSG}
                </ChatBubble>

                <ChatBubble
                  role="agent"
                  sender="AGENT"
                  time="12:04"
                  enterFrame={tldrSendFrame + 20}
                  frame={frame}
                  maxWidth={460}
                  fontSize={16}
                >
                  Sure! Summarizing the last 48 messages across 6 runs...
                </ChatBubble>
              </div>
            </div>

            {/* Live-typing bottom input composer — watch the user type "tldr..." character by character */}
            <div
              style={{
                minHeight: 62,
                padding: "12px 18px",
                borderTop: `1.5px solid ${isTldrTyping ? c.amberBorder : c.hairline}`,
                backgroundColor: isTldrTyping ? c.bg : c.chatHeaderBg,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                flexShrink: 0,
              }}
            >
              <span
                style={{
                  fontSize: 16,
                  fontWeight: isTldrTyping ? 500 : 400,
                  color: isTldrTyping ? c.ink : c.muted,
                  lineHeight: 1.35,
                }}
              >
                {isTldrTyping ? (
                  <>
                    {TLDR_MSG.slice(0, tldrTyped)}
                    <span
                      style={{
                        display: "inline-block",
                        width: 2.5,
                        height: 18,
                        backgroundColor: c.amber,
                        marginLeft: 2,
                        verticalAlign: "-3px",
                        opacity: cursorBlink || tldrTyped < TLDR_MSG.length ? 1 : 0,
                      }}
                    />
                  </>
                ) : (
                  "Message gh-green-loop..."
                )}
              </span>
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 12,
                  fontWeight: 700,
                  color: isTldrTyping ? c.bg : c.muted,
                  padding: "6px 13px",
                  borderRadius: 999,
                  backgroundColor: isTldrTyping ? c.ink : c.chipBg,
                  transform: tldrSendPulse ? "scale(0.9)" : "scale(1)",
                  flexShrink: 0,
                }}
              >
                Send ↵
              </span>
            </div>
          </div>
        </div>
      </BeatStage>

      {/* Punchline overlay: "You're stuck playing the orchestrator." */}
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
              fontSize: 66,
              fontWeight: 700,
              lineHeight: 1.14,
              letterSpacing: "-0.03em",
              color: c.ink,
              textShadow: c.thesisShadow,
              maxWidth: 1000,
            }}
          >
            You&apos;re stuck playing
            <br />
            the <span style={{ color: c.coral }}>orchestrator</span>.
          </div>
        </div>
      )}
    </SceneCanvas>
  );
};
