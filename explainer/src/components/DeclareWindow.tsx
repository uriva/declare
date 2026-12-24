import React from "react";
import { FONTS, useExplainerTheme } from "../theme";

export type DeclareTab = "State" | "Issues" | "Vault" | "Log";

interface DeclareWindowProps {
  projectName?: string;
  activeTab?: DeclareTab;
  issueCount?: number;
  vaultCount?: number;
  logCount?: number;
  myIssuesCount?: number;
  myIssuesActive?: boolean;
  nextWakeupLabel?: string;
  tokenBadge?: string;
  crossProjectBar?: React.ReactNode;
  ctrlKActive?: boolean;
  width?: number;
  height?: number;
  opacity?: number;
  scale?: number;
  children: React.ReactNode;
}

export const DeclareWindow: React.FC<DeclareWindowProps> = ({
  projectName = "checkout-app",
  activeTab = "State",
  issueCount = 3,
  vaultCount = 3,
  logCount = 42,
  myIssuesCount = 4,
  myIssuesActive = false,
  nextWakeupLabel = "in 2 days",
  tokenBadge = "1.8M / 24h",
  crossProjectBar,
  ctrlKActive = false,
  width = 1360,
  height = 736,
  opacity = 1,
  scale = 1,
  children,
}) => {
  const c = useExplainerTheme();

  const tabs: Array<{ id: DeclareTab; label: string; count?: number }> = [
    { id: "State", label: "State" },
    { id: "Issues", label: "Issues", count: issueCount },
    { id: "Vault", label: "Vault", count: vaultCount },
    { id: "Log", label: "Log", count: logCount },
  ];

  return (
    <div
      style={{
        position: "relative",
        width,
        height,
        borderRadius: 18,
        backgroundColor: c.bg,
        border: `1px solid ${c.subtleLine}`,
        boxShadow: c.windowShadow,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        opacity,
        transform: `scale(${scale})`,
      }}
    >
      {/* Row 1: Authentic declare app top bar */}
      <div
        style={{
          height: 50,
          padding: "0 20px",
          borderBottom: `1px solid ${c.hairline}`,
          backgroundColor: c.bg,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span
            style={{
              fontSize: 16,
              fontWeight: 600,
              letterSpacing: "-0.025em",
              color: c.ink,
            }}
          >
            declare
          </span>
          <span style={{ color: c.subtleLine, fontSize: 15 }}>/</span>
          <span
            style={{
              fontSize: 14,
              fontWeight: 500,
              color: c.inkSoft,
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
            }}
          >
            <span>{projectName}</span>
            <span style={{ fontSize: 10, color: c.muted }}>▾</span>
          </span>
          <span style={{ color: c.muted, fontSize: 15, marginLeft: 2 }}>+</span>

          {!crossProjectBar && (
            <>
              <span
                style={{
                  marginLeft: 6,
                  fontFamily: FONTS.mono,
                  fontSize: 11,
                  color: c.mutedLight,
                  padding: "3px 9px",
                  borderRadius: 999,
                  border: `1px solid ${c.subtleLine}`,
                }}
              >
                {tokenBadge}
              </span>
              <span
                style={{
                  fontSize: 11,
                  color: c.mutedLight,
                  padding: "3px 10px",
                  borderRadius: 999,
                  border: `1px solid ${c.subtleLine}`,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                }}
              >
                <span style={{ fontSize: 9 }}>❚❚</span>
                <span>Pause</span>
              </span>
            </>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          {!crossProjectBar && (
            <div style={{ display: "flex", alignItems: "center", gap: 12, color: c.muted, fontSize: 13 }}>
              <span style={{ position: "relative", fontFamily: FONTS.mono, color: c.inkSoft }}>
                &gt;_
                <span
                  style={{
                    position: "absolute",
                    top: -2,
                    right: -5,
                    width: 6,
                    height: 6,
                    borderRadius: "50%",
                    backgroundColor: c.emerald,
                  }}
                />
              </span>
              <span style={{ width: 1, height: 14, backgroundColor: c.subtleLine }} />
            </div>
          )}

          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "4px 11px",
              borderRadius: 999,
              backgroundColor: myIssuesActive ? c.ink : "transparent",
              border: `1px solid ${myIssuesActive ? c.ink : c.subtleLine}`,
              color: myIssuesActive ? c.bg : c.inkSoft,
              fontSize: 12,
              fontWeight: 500,
            }}
          >
            <span
              style={{
                width: 6,
                height: 6,
                borderRadius: "50%",
                backgroundColor: c.blue,
              }}
            />
            <span>My issues</span>
            <span
              style={{
                fontFamily: FONTS.mono,
                fontSize: 11,
                fontWeight: 600,
                opacity: myIssuesActive ? 0.85 : 1,
              }}
            >
              {myIssuesCount}
            </span>
          </div>
        </div>
      </div>

      {/* Row 2: Project tab bar OR Cross-project tab bar */}
      <div
        style={{
          height: 46,
          padding: "0 20px",
          borderBottom: `1px solid ${c.hairline}`,
          backgroundColor: c.bg,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          position: "relative",
          flexShrink: 0,
        }}
      >
        {crossProjectBar ? (
          crossProjectBar
        ) : (
          <div
            style={{
              width: "100%",
              maxWidth: 940,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              {tabs.map((tab) => {
                const isActive = tab.id === activeTab;
                return (
                  <div
                    key={tab.id}
                    style={{
                      padding: "5px 13px",
                      borderRadius: 999,
                      backgroundColor: isActive ? c.ink : "transparent",
                      color: isActive ? c.bg : c.mutedLight,
                      fontSize: 13,
                      fontWeight: isActive ? 600 : 500,
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                    }}
                  >
                    <span>{tab.label}</span>
                    {tab.count !== undefined && tab.count > 0 && (
                      <span
                        style={{
                          fontFamily: FONTS.mono,
                          fontSize: 11,
                          opacity: isActive ? 0.72 : 0.65,
                        }}
                      >
                        {tab.count}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <div
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  fontFamily: FONTS.mono,
                  fontSize: 12,
                  color: c.mutedLight,
                }}
              >
                <span style={{ opacity: 0.7 }}>◷</span>
                <span>{nextWakeupLabel}</span>
              </div>

              <div
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "4px 12px",
                  borderRadius: 999,
                  border: `1px solid ${ctrlKActive ? c.ink : c.subtleLine}`,
                  backgroundColor: ctrlKActive ? c.chipBg : "transparent",
                  fontSize: 12,
                  color: ctrlKActive ? c.ink : c.mutedLight,
                }}
              >
                <span>Ask agent</span>
                <span style={{ fontFamily: FONTS.mono, fontSize: 11, color: c.muted }}>
                  Ctrl K
                </span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Main body */}
      <div style={{ flex: 1, display: "flex", overflow: "hidden", position: "relative" }}>
        {children}
      </div>
    </div>
  );
};
