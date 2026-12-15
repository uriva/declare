import React from "react";
import { COLORS, FONTS } from "../theme";

export type DeclareTab = "Document" | "Issues" | "Vault" | "Log";

interface DeclareWindowProps {
  projectName?: string;
  activeTab: DeclareTab;
  issueCount?: number;
  rightSlot?: React.ReactNode;
  width?: number;
  height?: number;
  opacity?: number;
  scale?: number;
  children: React.ReactNode;
}

const TABS: DeclareTab[] = ["Document", "Issues", "Vault", "Log"];

export const DeclareWindow: React.FC<DeclareWindowProps> = ({
  projectName = "checkout-app",
  activeTab,
  issueCount,
  rightSlot,
  width = 1240,
  height = 684,
  opacity = 1,
  scale = 1,
  children,
}) => {
  return (
    <div
      style={{
        position: "relative",
        width,
        height,
        borderRadius: 22,
        backgroundColor: "#141820",
        border: "1.5px solid rgba(244, 241, 234, 0.14)",
        boxShadow: "0 32px 96px rgba(0, 0, 0, 0.56)",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        opacity,
        transform: `scale(${scale})`,
      }}
    >
      {/* Top application bar */}
      <div
        style={{
          height: 60,
          padding: "0 24px",
          borderBottom: `1px solid ${COLORS.subtleLine}`,
          backgroundColor: "rgba(11, 14, 18, 0.78)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexShrink: 0,
        }}
      >
        {/* Left: declare mark + project breadcrumb + tabs */}
        <div style={{ display: "flex", alignItems: "center", gap: 22 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <svg width={24} height={24} viewBox="0 0 64 64" fill="none">
              <circle
                cx="32"
                cy="32"
                r="30"
                fill="#111419"
                stroke="rgba(244, 241, 234, 0.25)"
                strokeWidth="2.5"
              />
              <circle cx="28" cy="37" r="10.5" stroke={COLORS.ink} strokeWidth="4.6" />
              <line
                x1="38.5"
                y1="16"
                x2="38.5"
                y2="47.5"
                stroke={COLORS.ink}
                strokeWidth="4.6"
                strokeLinecap="round"
              />
              <circle cx="46.5" cy="46" r="3" fill={COLORS.emerald} />
            </svg>
            <span
              style={{
                fontSize: 18,
                fontWeight: 700,
                letterSpacing: "-0.02em",
                color: COLORS.ink,
              }}
            >
              declare
            </span>
            <span style={{ color: COLORS.muted, opacity: 0.45, fontSize: 16 }}>/</span>
            <span
              style={{
                fontFamily: FONTS.mono,
                fontSize: 15,
                fontWeight: 500,
                color: COLORS.inkSoft,
              }}
            >
              {projectName}
            </span>
          </div>

          <div
            style={{
              width: 1,
              height: 20,
              backgroundColor: COLORS.subtleLine,
            }}
          />

          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            {TABS.map((tab) => {
              const isActive = tab === activeTab;
              return (
                <div
                  key={tab}
                  style={{
                    padding: "6px 13px",
                    borderRadius: 9,
                    backgroundColor: isActive
                      ? "rgba(244, 241, 234, 0.1)"
                      : "transparent",
                    color: isActive ? COLORS.ink : COLORS.muted,
                    fontSize: 15,
                    fontWeight: isActive ? 600 : 500,
                    display: "flex",
                    alignItems: "center",
                    gap: 7,
                  }}
                >
                  <span>{tab}</span>
                  {tab === "Issues" && issueCount !== undefined && issueCount > 0 && (
                    <span
                      style={{
                        fontFamily: FONTS.mono,
                        fontSize: 12,
                        fontWeight: 600,
                        padding: "1px 7px",
                        borderRadius: 999,
                        backgroundColor: isActive
                          ? "rgba(52, 211, 153, 0.2)"
                          : "rgba(244, 241, 234, 0.1)",
                        color: isActive ? COLORS.emerald : COLORS.inkSoft,
                      }}
                    >
                      {issueCount}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Right slot: live agent badge / shortcut hint */}
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          {rightSlot}
        </div>
      </div>

      {/* Main body */}
      <div style={{ flex: 1, display: "flex", overflow: "hidden", position: "relative" }}>
        {children}
      </div>
    </div>
  );
};

export const StatusPill: React.FC<{
  label: string;
  color: string;
  bg: string;
  pulse?: boolean;
}> = ({ label, color, bg, pulse = false }) => (
  <div
    style={{
      display: "inline-flex",
      alignItems: "center",
      gap: 8,
      padding: "5px 13px",
      borderRadius: 999,
      backgroundColor: bg,
      border: `1px solid ${color}55`,
      fontFamily: FONTS.mono,
      fontSize: 13,
      fontWeight: 600,
      letterSpacing: "0.06em",
      color,
      whiteSpace: "nowrap",
    }}
  >
    <span
      style={{
        width: 8,
        height: 8,
        borderRadius: "50%",
        backgroundColor: color,
        boxShadow: pulse ? `0 0 10px ${color}` : undefined,
      }}
    />
    {label}
  </div>
);
