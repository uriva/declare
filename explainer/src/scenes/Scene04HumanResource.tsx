import React from "react";
import { Audio, interpolate, Sequence, staticFile, useCurrentFrame } from "remotion";
import { SceneCanvas } from "../components/CanvasPrimitives";
import { DeclareWindow, StatusPill } from "../components/DeclareWindow";
import { CALM_SHARP, COLORS, FONTS } from "../theme";
import { cueFrame, getScene, TIMING } from "../timing";

const VAULT_KEYS = [
  { id: "github", label: "GITHUB_TOKEN", host: "api.github.com" },
  { id: "apis", label: "POSTHOG_KEY", host: "app.posthog.com" },
  { id: "browser", label: "HEADLESS_BROWSER", host: "staging.checkout.app" },
] as const;

export const Scene04HumanResource: React.FC = () => {
  const frame = useCurrentFrame();
  const scene = getScene("04-human-resource");

  const githubCue = cueFrame(scene, /GitHub/i, 0.09);
  const apisCue = cueFrame(scene, /APIs/i, 0.13);
  const browserCue = cueFrame(scene, /browser/i, 0.18);
  const humanCue = cueFrame(scene, /human/i, 0.35);
  const stumblesCue = cueFrame(scene, /stumbles/i, 0.45);
  const stripeCue = cueFrame(scene, /Stripe/i, 0.54);
  const assignsCue = cueFrame(scene, /assigns/i, 0.62);
  const grantCue = cueFrame(scene, /Grant/i, 0.72);
  const resumesCue = cueFrame(scene, /resumes/i, 0.77);
  const closesCue = cueFrame(scene, /closes/i, 0.81);
  const verifiedCue = cueFrame(scene, /verified/i, 0.84);

  const isBlocked = frame >= stumblesCue && frame < grantCue + 10;
  const isAssignedHuman = frame >= assignsCue - 4 && frame < grantCue + 10;
  const isGranted = frame >= grantCue + 6;
  const isResumed = frame >= resumesCue - 2 && frame < closesCue;
  const isClosed = frame >= closesCue;

  const grantClickDip = interpolate(
    frame,
    [grantCue - 2, grantCue + 4, grantCue + 10],
    [1, 0.96, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );

  const blockerProg = interpolate(frame, [stumblesCue - 4, stumblesCue + 10], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  const receiptProg = interpolate(frame, [closesCue - 2, verifiedCue + 10], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  const statusLabel = isClosed
    ? "Closed · Verified"
    : isResumed
      ? "Resumed · Claire"
      : isAssignedHuman
        ? "Assigned to: Uri · Human Resource"
        : isBlocked
          ? "Blocked · Needs Vault Secret"
          : "In Progress · Claire";

  const statusColor = isClosed || isResumed
    ? COLORS.emerald
    : isBlocked || isAssignedHuman
      ? COLORS.amber
      : COLORS.emerald;

  const statusBg = isClosed || isResumed
    ? "rgba(52, 211, 153, 0.16)"
    : isBlocked || isAssignedHuman
      ? "rgba(245, 158, 11, 0.16)"
      : "rgba(52, 211, 153, 0.14)";

  const keyCues = [githubCue, apisCue, browserCue];

  return (
    <SceneCanvas scene={scene} chapterIndex={4} chapterTotal={5}>
      <Sequence from={scene.leadInFrames}>
        <Audio src={staticFile(scene.audio)} volume={1} />
      </Sequence>
      <Sequence from={Math.max(0, githubCue)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.26} />
      </Sequence>
      <Sequence from={Math.max(0, apisCue)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.26} />
      </Sequence>
      <Sequence from={Math.max(0, browserCue)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.26} />
      </Sequence>
      <Sequence from={Math.max(0, stumblesCue)}>
        <Audio src={staticFile(TIMING.sfx.alert)} volume={0.3} />
      </Sequence>
      <Sequence from={Math.max(0, grantCue)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.32} />
      </Sequence>
      <Sequence from={Math.max(0, closesCue)}>
        <Audio src={staticFile(TIMING.sfx.confirm)} volume={0.34} />
      </Sequence>

      <DeclareWindow
        activeTab="Issues"
        issueCount={isClosed ? 2 : 3}
        width={1260}
        height={694}
        rightSlot={
          <StatusPill
            label={statusLabel}
            color={statusColor}
            bg={statusBg}
            pulse={!isClosed}
          />
        }
      >
        {/* Main Issue #104 Detail Column */}
        <div
          style={{
            flex: 1,
            padding: "22px 30px",
            display: "flex",
            flexDirection: "column",
            gap: 15,
            overflow: "hidden",
          }}
        >
          {/* Issue Title & Assignee Row */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              paddingBottom: 12,
              borderBottom: `1px solid ${COLORS.subtleLine}`,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 16,
                  fontWeight: 600,
                  color: COLORS.muted,
                }}
              >
                #104
              </span>
              <span
                style={{
                  fontSize: 25,
                  fontWeight: 700,
                  letterSpacing: "-0.02em",
                  color: COLORS.ink,
                }}
              >
                Fix /api/checkout 500
              </span>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              {frame >= humanCue && (
                <span
                  style={{
                    fontFamily: FONTS.mono,
                    fontSize: 12,
                    fontWeight: 600,
                    letterSpacing: "0.08em",
                    padding: "4px 10px",
                    borderRadius: 8,
                    backgroundColor: isAssignedHuman
                      ? "rgba(245, 158, 11, 0.18)"
                      : "rgba(244, 241, 234, 0.06)",
                    border: `1px solid ${
                      isAssignedHuman ? "rgba(245, 158, 11, 0.5)" : COLORS.subtleLine
                    }`,
                    color: isAssignedHuman ? COLORS.amber : COLORS.muted,
                  }}
                >
                  {isAssignedHuman
                    ? "ASSIGNED: URI · HUMAN RESOURCE"
                    : isClosed
                      ? "VERIFIED BY CLAIRE"
                      : "ASSIGNED: CLAIRE"}
                </span>
              )}
            </div>
          </div>

          {/* Autonomous Progress Strip */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 14,
              flexWrap: "wrap",
              padding: "10px 14px",
              borderRadius: 12,
              backgroundColor: "rgba(52, 211, 153, 0.06)",
              border: "1px solid rgba(52, 211, 153, 0.2)",
              fontFamily: FONTS.mono,
              fontSize: 14,
              color: COLORS.inkSoft,
            }}
          >
            <span style={{ color: COLORS.emerald, fontWeight: 600 }}>✓</span>
            <span>Reproduced 500</span>
            <span style={{ color: COLORS.muted, opacity: 0.4 }}>→</span>
            <span style={{ color: COLORS.emerald, fontWeight: 600 }}>✓</span>
            <span>PR #419 patched checkout.ts</span>
            <span style={{ color: COLORS.muted, opacity: 0.4 }}>→</span>
            <span style={{ color: COLORS.emerald, fontWeight: 600 }}>✓</span>
            <span>Local tests green</span>
          </div>

          {/* Claire Stumbles -> Assigns Blocker Card to You */}
          {blockerProg > 0.01 && (
            <div
              style={{
                opacity: blockerProg,
                transform: `translateY(${interpolate(blockerProg, [0, 1], [14, 0])}px)`,
                padding: "16px 20px",
                borderRadius: 14,
                backgroundColor: isGranted
                  ? "rgba(244, 241, 234, 0.035)"
                  : "rgba(245, 158, 11, 0.08)",
                border: `1.5px solid ${
                  isGranted ? "rgba(52, 211, 153, 0.35)" : "rgba(245, 158, 11, 0.45)"
                }`,
                display: "flex",
                flexDirection: "column",
                gap: 12,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: "50%",
                      backgroundColor: isGranted ? COLORS.emerald : COLORS.amber,
                    }}
                  />
                  <span
                    style={{
                      fontFamily: FONTS.mono,
                      fontSize: 13,
                      fontWeight: 600,
                      letterSpacing: "0.08em",
                      color: isGranted ? COLORS.emerald : COLORS.amber,
                    }}
                  >
                    {isGranted
                      ? "CLAIRE · BLOCKER RESOLVED"
                      : "CLAIRE · BLOCKED → ASSIGNED TO YOU"}
                  </span>
                </div>
                <span style={{ fontFamily: FONTS.mono, fontSize: 13, color: COLORS.muted }}>
                  scoped host: api.stripe.com
                </span>
              </div>

              <div
                style={{
                  fontSize: 19,
                  lineHeight: 1.44,
                  color: COLORS.ink,
                }}
              >
                The fix passes locally, but staging webhook replay needs{" "}
                <span
                  style={{
                    fontFamily: FONTS.mono,
                    fontSize: 16,
                    padding: "2px 8px",
                    borderRadius: 6,
                    backgroundColor: "rgba(245, 158, 11, 0.16)",
                    color: COLORS.amber,
                  }}
                >
                  STRIPE_WEBHOOK_SECRET
                </span>
                . Grant it once in Vault and I&apos;ll verify &amp; ship.
              </div>

              {/* Quick-action one-click Vault Grant button */}
              <div style={{ display: "flex", alignItems: "center", gap: 12, paddingTop: 2 }}>
                <div
                  style={{
                    transform: `scale(${grantClickDip})`,
                    padding: "9px 18px",
                    borderRadius: 11,
                    backgroundColor: isGranted ? COLORS.emerald : COLORS.ink,
                    color: "#0B0E12",
                    fontSize: 16,
                    fontWeight: 700,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 9,
                    boxShadow: isGranted
                      ? "0 0 24px rgba(52, 211, 153, 0.35)"
                      : "0 6px 20px rgba(0, 0, 0, 0.35)",
                  }}
                >
                  <span>{isGranted ? "✓" : "⚡"}</span>
                  <span>
                    {isGranted
                      ? "Granted STRIPE_WEBHOOK_SECRET (scoped)"
                      : "Grant STRIPE_WEBHOOK_SECRET in Vault"}
                  </span>
                </div>

                {!isGranted && (
                  <span
                    style={{
                      fontFamily: FONTS.mono,
                      fontSize: 13,
                      color: COLORS.muted,
                      padding: "6px 10px",
                      borderRadius: 8,
                      border: `1px solid ${COLORS.subtleLine}`,
                    }}
                  >
                    Ctrl+K
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Verified External Receipt Card */}
          {receiptProg > 0.01 && (
            <div
              style={{
                opacity: receiptProg,
                transform: `translateY(${interpolate(receiptProg, [0, 1], [14, 0])}px)`,
                padding: "16px 20px",
                borderRadius: 14,
                backgroundColor: "rgba(52, 211, 153, 0.1)",
                border: "1.5px solid rgba(52, 211, 153, 0.5)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 16,
              }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                <span
                  style={{
                    fontFamily: FONTS.mono,
                    fontSize: 13,
                    fontWeight: 700,
                    letterSpacing: "0.12em",
                    color: COLORS.emerald,
                  }}
                >
                  ✓ VERIFIED EXTERNAL RECEIPT · ISSUE #104 CLOSED
                </span>
                <span style={{ fontSize: 19, fontWeight: 600, color: COLORS.ink }}>
                  PR #419 merged · CI green (14/14) · 0 errors in prod (15m)
                </span>
              </div>
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 14,
                  fontWeight: 700,
                  padding: "6px 12px",
                  borderRadius: 9,
                  backgroundColor: "rgba(52, 211, 153, 0.2)",
                  color: COLORS.emerald,
                  whiteSpace: "nowrap",
                }}
              >
                0% 500s
              </span>
            </div>
          )}
        </div>

        {/* Right Scoped Vault Panel */}
        <div
          style={{
            width: 340,
            borderLeft: `1px solid ${COLORS.subtleLine}`,
            backgroundColor: "rgba(11, 14, 18, 0.45)",
            padding: "22px 20px",
            display: "flex",
            flexDirection: "column",
            gap: 14,
            flexShrink: 0,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <span
              style={{
                fontFamily: FONTS.mono,
                fontSize: 13,
                fontWeight: 600,
                letterSpacing: "0.12em",
                color: COLORS.muted,
              }}
            >
              PROJECT VAULT
            </span>
            <span
              style={{
                fontFamily: FONTS.mono,
                fontSize: 12,
                color: COLORS.emerald,
              }}
            >
              HOST-SCOPED
            </span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {VAULT_KEYS.map((item, idx) => {
              const op = interpolate(frame, [keyCues[idx] - 4, keyCues[idx] + 8], [0.25, 1], {
                extrapolateLeft: "clamp",
                extrapolateRight: "clamp",
                easing: CALM_SHARP,
              });
              const active = frame >= keyCues[idx] - 2;
              return (
                <div
                  key={item.id}
                  style={{
                    opacity: op,
                    padding: "11px 13px",
                    borderRadius: 11,
                    backgroundColor: active
                      ? "rgba(52, 211, 153, 0.07)"
                      : "rgba(244, 241, 234, 0.03)",
                    border: `1px solid ${
                      active ? "rgba(52, 211, 153, 0.3)" : COLORS.subtleLine
                    }`,
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      fontFamily: FONTS.mono,
                      fontSize: 13,
                      fontWeight: 600,
                    }}
                  >
                    <span style={{ color: COLORS.ink }}>{item.label}</span>
                    <span style={{ color: COLORS.emerald }}>✓</span>
                  </div>
                  <span
                    style={{
                      fontFamily: FONTS.mono,
                      fontSize: 12,
                      color: COLORS.muted,
                    }}
                  >
                    {item.host}
                  </span>
                </div>
              );
            })}

            {/* Stripe webhook secret row: missing -> granted */}
            {frame >= stripeCue - 12 && (
              <div
                style={{
                  padding: "11px 13px",
                  borderRadius: 11,
                  backgroundColor: isGranted
                    ? "rgba(52, 211, 153, 0.12)"
                    : "rgba(245, 158, 11, 0.14)",
                  border: `1.5px solid ${
                    isGranted ? "rgba(52, 211, 153, 0.55)" : "rgba(245, 158, 11, 0.55)"
                  }`,
                  display: "flex",
                  flexDirection: "column",
                  gap: 4,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    fontFamily: FONTS.mono,
                    fontSize: 13,
                    fontWeight: 700,
                  }}
                >
                  <span style={{ color: COLORS.ink }}>STRIPE_WEBHOOK_SECRET</span>
                  <span style={{ color: isGranted ? COLORS.emerald : COLORS.amber }}>
                    {isGranted ? "✓" : "MISSING"}
                  </span>
                </div>
                <span
                  style={{
                    fontFamily: FONTS.mono,
                    fontSize: 12,
                    color: isGranted ? COLORS.emerald : COLORS.amber,
                  }}
                >
                  {isGranted ? "api.stripe.com · granted" : "waiting on Uri"}
                </span>
              </div>
            )}
          </div>
        </div>
      </DeclareWindow>
    </SceneCanvas>
  );
};
