import React from "react";
import { Audio, interpolate, Sequence, staticFile, useCurrentFrame } from "remotion";
import { BeatStage, SceneCanvas } from "../components/CanvasPrimitives";
import { DeclareWindow } from "../components/DeclareWindow";
import { CALM_SHARP, FONTS, useExplainerTheme } from "../theme";
import { cueFrame, getScene, TIMING } from "../timing";

const VAULT_SECRETS = [
  { name: "GITHUB_WEBHOOK_SECRET", hint: "f381...dc55", hosts: "api.github.com, github.com" },
  { name: "POSTHOG_API_KEY", hint: "phx_...DqiL", hosts: "us.posthog.com" },
  { name: "STRIPE_API_KEY", hint: "rk_l...aEHp", hosts: "api.stripe.com" },
] as const;

export const Scene04HumanResource: React.FC = () => {
  const c = useExplainerTheme();
  const frame = useCurrentFrame();
  const scene = getScene("04-human-resource");

  const resourceCue = cueFrame(scene, /resource/i, 0.14);
  const claireCue = cueFrame(scene, /Claire/i, 0.28);
  const vaultCue = cueFrame(scene, /vault/i, 0.35);
  const queueCue = cueFrame(scene, /queue/i, 0.45);
  const decisionCue = cueFrame(scene, /decision/i, 0.53);
  const grantCue = cueFrame(scene, /Grant/i, 0.68);
  const stripeCue = cueFrame(scene, /Stripe/i, 0.72);
  const closesCue = cueFrame(scene, /closes/i, 0.86);
  const verifiedCue = cueFrame(scene, /verified/i, 0.91);

  const beat4BSwitch = Math.max(claireCue - 8, resourceCue + 22);

  // Beat 4A: Clean initiative-flip card (no premature Vault spoiler during Paragraph 1)
  const flipProgress = interpolate(frame, [resourceCue - 12, resourceCue + 6], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  // Beat 4B: Issue + inline Vault setup + Vault secrets
  const grantActionFrame = Math.max(grantCue, stripeCue);
  const isBlocked = frame >= queueCue && frame < grantActionFrame + 8;
  const isAssignedHuman = frame >= decisionCue - 4 && frame < grantActionFrame + 8;
  const isGranted = frame >= grantActionFrame + 6;
  const isClosed = frame >= closesCue;

  const grantClickDip = interpolate(
    frame,
    [grantActionFrame - 2, grantActionFrame + 4, grantActionFrame + 10],
    [1, 0.96, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );

  const blockerProg = interpolate(frame, [queueCue - 4, queueCue + 10], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  const receiptProg = interpolate(frame, [closesCue - 2, verifiedCue + 8], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: CALM_SHARP,
  });

  const keyCues = [vaultCue, vaultCue + 7, vaultCue + 14];

  return (
    <SceneCanvas scene={scene} chapterIndex={4} chapterTotal={5}>
      <Sequence from={scene.leadInFrames}>
        <Audio src={staticFile(scene.audio)} volume={1} />
      </Sequence>
      <Sequence from={Math.max(0, beat4BSwitch - 2)}>
        <Audio src={staticFile(TIMING.sfx.whoosh)} volume={0.22} />
      </Sequence>
      <Sequence from={Math.max(0, queueCue)}>
        <Audio src={staticFile(TIMING.sfx.alert)} volume={0.26} />
      </Sequence>
      <Sequence from={Math.max(0, grantActionFrame)}>
        <Audio src={staticFile(TIMING.sfx.tick)} volume={0.28} />
      </Sequence>
      <Sequence from={Math.max(0, closesCue)}>
        <Audio src={staticFile(TIMING.sfx.confirm)} volume={0.3} />
      </Sequence>

      {/* Beat 4A: Initiative flips from you to the agent -> You become the resource */}
      <BeatStage fromFrame={0} toFrame={beat4BSwitch - 6}>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 28,
            width: 960,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
            <div
              style={{
                width: 340,
                padding: "28px 26px",
                borderRadius: 20,
                backgroundColor: c.bg,
                border: `1.5px solid ${c.emeraldBorder}`,
                boxShadow: c.windowShadow,
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              <span style={{ fontFamily: FONTS.mono, fontSize: 12, fontWeight: 700, letterSpacing: "0.12em", color: c.emerald }}>
                PROACTIVE SIDE
              </span>
              <span style={{ fontSize: 34, fontWeight: 700, color: c.ink, letterSpacing: "-0.02em" }}>
                Claire
              </span>
              <span style={{ fontSize: 16, color: c.mutedLight }}>
                Watches events, ships fixes, opens issues
              </span>
            </div>

            <span style={{ fontSize: 36, color: c.muted, fontFamily: FONTS.mono }}>→</span>

            <div
              style={{
                width: 340,
                opacity: interpolate(flipProgress, [0, 1], [0.25, 1]),
                transform: `translateY(${interpolate(flipProgress, [0, 1], [14, 0])}px)`,
                padding: "28px 26px",
                borderRadius: 20,
                backgroundColor: c.bg,
                border: `1.5px solid ${c.amberBorder}`,
                boxShadow: c.windowShadow,
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              <span style={{ fontFamily: FONTS.mono, fontSize: 12, fontWeight: 700, letterSpacing: "0.12em", color: c.amber }}>
                THE RESOURCE
              </span>
              <span style={{ fontSize: 34, fontWeight: 700, color: c.ink, letterSpacing: "-0.02em" }}>
                You
              </span>
              <span style={{ fontSize: 16, color: c.mutedLight }}>
                Decisions, secrets, acknowledgments only
              </span>
            </div>
          </div>
        </div>
      </BeatStage>

      {/* Beat 4B: Real Declare Issue Detail + inline Vault setup + Vault secrets */}
      <BeatStage fromFrame={beat4BSwitch - 2}>
        <DeclareWindow
          projectName="checkout-app"
          activeTab="Issues"
          issueCount={isClosed ? 2 : 3}
          vaultCount={isGranted ? 4 : 3}
          logCount={44}
          myIssuesCount={isGranted ? 3 : 4}
        >
          <div
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              borderRight: `1px solid ${c.hairline}`,
              overflow: "hidden",
            }}
          >
            <div
              style={{
                height: 46,
                padding: "0 28px",
                borderBottom: `1px solid ${c.hairline}`,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexShrink: 0,
              }}
            >
              <span style={{ fontSize: 13, color: c.mutedLight }}>← Issues</span>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span
                  style={{
                    padding: "4px 12px",
                    borderRadius: 999,
                    border: `1px solid ${c.subtleLine}`,
                    fontSize: 12,
                    color: c.mutedLight,
                  }}
                >
                  ◷ Snooze
                </span>
                <span
                  style={{
                    padding: "4px 12px",
                    borderRadius: 999,
                    border: `1px solid ${c.subtleLine}`,
                    fontSize: 12,
                    color: c.mutedLight,
                  }}
                >
                  Copy link
                </span>
              </div>
            </div>

            <div
              style={{
                flex: 1,
                padding: "22px 32px",
                display: "flex",
                flexDirection: "column",
                gap: 16,
              }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, fontFamily: FONTS.mono, fontSize: 12, color: c.muted }}>
                    <span>#104</span>
                    <span
                      style={{
                        padding: "2px 8px",
                        borderRadius: 5,
                        backgroundColor: isClosed ? c.tagEmeraldBg : c.tagAmberBg,
                        color: isClosed ? c.tagEmeraldFg : c.tagAmberFg,
                      }}
                    >
                      {isClosed ? "closed" : "vault secret"}
                    </span>
                    <span>opened 14m ago</span>
                  </div>

                  <span
                    style={{
                      fontFamily: FONTS.mono,
                      fontSize: 12,
                      padding: "3px 11px",
                      borderRadius: 999,
                      backgroundColor: isAssignedHuman ? c.ink : c.chipBg,
                      color: isAssignedHuman ? c.bg : c.mutedLight,
                      border: `1px solid ${isAssignedHuman ? c.ink : c.subtleLine}`,
                      fontWeight: isAssignedHuman ? 600 : 500,
                    }}
                  >
                    {isAssignedHuman
                      ? "assignee: you"
                      : isClosed
                        ? "closed · verified"
                        : "assignee: claire"}
                  </span>
                </div>

                <div style={{ fontSize: 24, fontWeight: 600, letterSpacing: "-0.02em", color: c.ink }}>
                  Fix /api/checkout 500 on null Stripe payload
                </div>
              </div>

              {blockerProg > 0.01 && (
                <div
                  style={{
                    opacity: blockerProg,
                    transform: `translateY(${interpolate(blockerProg, [0, 1], [12, 0])}px)`,
                    display: "flex",
                    flexDirection: "column",
                    gap: 12,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8, fontFamily: FONTS.mono, fontSize: 12 }}>
                    <span
                      style={{
                        padding: "2px 8px",
                        borderRadius: 999,
                        backgroundColor: c.ink,
                        color: c.bg,
                        fontWeight: 600,
                      }}
                    >
                      claire
                    </span>
                    <span style={{ color: c.muted }}>14:06 PM · 1-message handoff</span>
                  </div>

                  <div style={{ fontSize: 15, color: c.inkSoft, lineHeight: 1.5 }}>
                    Patched the null check and local tests pass. I need the staging Stripe webhook signing secret to verify live replay before merging.
                  </div>

                  <div
                    style={{
                      borderRadius: 14,
                      border: `1px solid ${isGranted ? c.emeraldBorder : c.subtleLine}`,
                      backgroundColor: c.surface,
                      overflow: "hidden",
                    }}
                  >
                    <div
                      style={{
                        padding: "10px 16px",
                        borderBottom: `1px solid ${c.hairline}`,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        fontFamily: FONTS.mono,
                        fontSize: 12,
                      }}
                    >
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 7, color: c.inkSoft }}>
                        <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                          <circle cx="7.5" cy="15.5" r="5.5" />
                          <path d="m21 2-9.6 9.6" />
                          <path d="m15.5 7.5 3 3L22 7l-3-3" />
                        </svg>
                        <span>Vault setup</span>
                      </span>
                      {isGranted ? (
                        <span style={{ color: c.emerald }}>✓ Ready</span>
                      ) : (
                        <span style={{ color: c.muted }}>AES-256-GCM · host-scoped</span>
                      )}
                    </div>

                    <div style={{ padding: "14px 16px", display: "flex", flexDirection: "column", gap: 11 }}>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                        <span style={{ fontFamily: FONTS.mono, fontSize: 13, fontWeight: 600, color: c.ink }}>
                          STRIPE_WEBHOOK_SECRET
                        </span>
                        <span style={{ fontFamily: FONTS.mono, fontSize: 11, color: isGranted ? c.emerald : c.muted }}>
                          {isGranted ? "✓ In Vault · api.stripe.com" : "host: api.stripe.com"}
                        </span>
                      </div>

                      {!isGranted ? (
                        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                          <div
                            style={{
                              flex: 1,
                              padding: "8px 12px",
                              borderRadius: 9,
                              border: `1px solid ${c.subtleLine}`,
                              backgroundColor: c.bg,
                              fontFamily: FONTS.mono,
                              fontSize: 12,
                              color: c.mutedLight,
                            }}
                          >
                            ••••••••••••••••••••••••
                          </div>
                          <div
                            style={{
                              transform: `scale(${grantClickDip})`,
                              padding: "8px 16px",
                              borderRadius: 999,
                              backgroundColor: c.ink,
                              color: c.bg,
                              fontSize: 12,
                              fontWeight: 600,
                              whiteSpace: "nowrap",
                            }}
                          >
                            Save to Vault
                          </div>
                        </div>
                      ) : (
                        <div style={{ fontSize: 13, color: c.emerald, fontFamily: FONTS.mono }}>
                          Saved &amp; encrypted · Claire resumed automatically
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {receiptProg > 0.01 && (
                <div
                  style={{
                    opacity: receiptProg,
                    transform: `translateY(${interpolate(receiptProg, [0, 1], [12, 0])}px)`,
                    borderRadius: 14,
                    border: `1px solid ${c.emeraldBorder}`,
                    backgroundColor: c.emeraldSoft,
                    padding: "14px 18px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 14,
                  }}
                >
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <span style={{ fontFamily: FONTS.mono, fontSize: 11, fontWeight: 600, letterSpacing: "0.08em", color: c.emerald }}>
                      ✓ ISSUE #104 CLOSED · VERIFIED RECEIPT
                    </span>
                    <span style={{ fontSize: 15, fontWeight: 500, color: c.ink }}>
                      PR #419 merged · CI green (14/14) · 0 checkout 500s in prod
                    </span>
                  </div>
                  <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: c.emerald, fontWeight: 600 }}>
                    0% 500s
                  </span>
                </div>
              )}
            </div>
          </div>

          <div
            style={{
              width: 440,
              backgroundColor: c.bg,
              padding: "20px 22px",
              display: "flex",
              flexDirection: "column",
              gap: 14,
              flexShrink: 0,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span
                  style={{
                    padding: "4px 12px",
                    borderRadius: 999,
                    backgroundColor: c.ink,
                    color: c.bg,
                    fontSize: 12,
                    fontWeight: 600,
                  }}
                >
                  Secrets
                </span>
                <span style={{ fontSize: 12, color: c.muted }}>Access log</span>
              </div>
              <span style={{ fontFamily: FONTS.mono, fontSize: 11, color: c.muted }}>
                HKDF + AES-256-GCM
              </span>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {VAULT_SECRETS.map((sec, idx) => {
                const op = interpolate(frame, [keyCues[idx] - 4, keyCues[idx] + 8], [0.35, 1], {
                  extrapolateLeft: "clamp",
                  extrapolateRight: "clamp",
                  easing: CALM_SHARP,
                });
                return (
                  <div
                    key={sec.name}
                    style={{
                      opacity: op,
                      borderRadius: 14,
                      border: `1px solid ${c.subtleLine}`,
                      backgroundColor: c.surface,
                      padding: "13px 16px",
                      display: "flex",
                      flexDirection: "column",
                      gap: 4,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                      <span style={{ fontFamily: FONTS.mono, fontSize: 13, fontWeight: 600, color: c.ink }}>
                        {sec.name}
                      </span>
                      <span style={{ fontFamily: FONTS.mono, fontSize: 11, color: c.muted }}>
                        {sec.hint}
                      </span>
                    </div>
                    <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: c.muted }}>
                      {sec.hosts}
                    </span>
                  </div>
                );
              })}

              {(isBlocked || isGranted) && (
                <div
                  style={{
                    borderRadius: 14,
                    border: `1px solid ${isGranted ? c.emeraldBorder : c.amberBorder}`,
                    backgroundColor: isGranted ? c.emeraldSoft : c.amberSoft,
                    padding: "13px 16px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <span style={{ fontFamily: FONTS.mono, fontSize: 13, fontWeight: 600, color: c.ink }}>
                      STRIPE_WEBHOOK_SECRET
                    </span>
                    <span
                      style={{
                        fontFamily: FONTS.mono,
                        fontSize: 11,
                        fontWeight: 600,
                        color: isGranted ? c.emerald : c.amber,
                      }}
                    >
                      {isGranted ? "✓ saved" : "requested"}
                    </span>
                  </div>
                  <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: isGranted ? c.emerald : c.amber }}>
                    {isGranted ? "api.stripe.com · whsec_...9f2a" : "api.stripe.com · waiting on you"}
                  </span>
                </div>
              )}
            </div>
          </div>
        </DeclareWindow>
      </BeatStage>
    </SceneCanvas>
  );
};
