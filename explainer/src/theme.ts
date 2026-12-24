import React, { createContext, useContext } from "react";
import { Easing } from "remotion";

export type ExplainerMode = "dark" | "light";

export interface ExplainerPalette {
  mode: ExplainerMode;
  canvasBg: string;
  bg: string;
  bgDeep: string;
  surface: string;
  surfaceRaised: string;
  chipBg: string;
  popoverBg: string;
  modalFooterBg: string;
  modalBackdrop: string;
  captionBg: string;
  captionShadow: string;
  windowShadow: string;
  popoverShadow: string;
  radialGlow: string;
  ink: string;
  inkSoft: string;
  mutedLight: string;
  muted: string;
  subtleLine: string;
  hairline: string;
  activeLine: string;
  chartGrid: string;
  chartAxis: string;
  barCached: string;
  progressTrack: string;
  blue: string;
  emerald: string;
  emeraldSoft: string;
  emeraldBorder: string;
  amber: string;
  amberSoft: string;
  amberBorder: string;
  coral: string;
  coralSoft: string;
  coralBorder: string;
  tagAmberBg: string;
  tagAmberFg: string;
  tagVioletBg: string;
  tagVioletFg: string;
  tagBlueBg: string;
  tagBlueFg: string;
  tagEmeraldBg: string;
  tagEmeraldFg: string;
  tagCoralBg: string;
  tagCoralFg: string;
  chatWindowBg: string;
  chatHeaderBg: string;
  chatAgentBubbleBg: string;
  chatUserBubbleBg: string;
  chatUserBubbleBorder: string;
  thesisShadow: string;
}

export const DARK_PALETTE: ExplainerPalette = {
  mode: "dark",
  canvasBg: "#0A0A0A",
  bg: "#0A0A0A",
  bgDeep: "#050505",
  surface: "#111111",
  surfaceRaised: "#161616",
  chipBg: "#1D1D1D",
  popoverBg: "#141414",
  modalFooterBg: "#0D0D0D",
  modalBackdrop: "rgba(0, 0, 0, 0.55)",
  captionBg: "rgba(10, 10, 10, 0.88)",
  captionShadow: "0 10px 30px rgba(0, 0, 0, 0.45)",
  windowShadow: "0 36px 100px rgba(0, 0, 0, 0.72), 0 0 0 1px rgba(255,255,255,0.03)",
  popoverShadow: "0 24px 64px rgba(0, 0, 0, 0.8)",
  radialGlow: "radial-gradient(ellipse 68% 58% at 50% 45%, rgba(255, 255, 255, 0.035) 0%, rgba(10, 10, 10, 0) 72%)",
  ink: "#FAFAFA",
  inkSoft: "#D4D4D4",
  mutedLight: "#A3A3A3",
  muted: "#737373",
  subtleLine: "#262626",
  hairline: "#1F1F1F",
  activeLine: "#404040",
  chartGrid: "#1C1C1C",
  chartAxis: "#262626",
  barCached: "#525252",
  progressTrack: "#1E1E1E",
  blue: "#3B82F6",
  emerald: "#34D399",
  emeraldSoft: "rgba(52, 211, 153, 0.14)",
  emeraldBorder: "rgba(52, 211, 153, 0.38)",
  amber: "#F59E0B",
  amberSoft: "rgba(245, 158, 11, 0.14)",
  amberBorder: "rgba(245, 158, 11, 0.4)",
  coral: "#F43F5E",
  coralSoft: "rgba(244, 63, 94, 0.14)",
  coralBorder: "rgba(244, 63, 94, 0.38)",
  tagAmberBg: "rgba(245, 158, 11, 0.16)",
  tagAmberFg: "#FCD34D",
  tagVioletBg: "rgba(167, 139, 250, 0.18)",
  tagVioletFg: "#C4B5FD",
  tagBlueBg: "rgba(59, 130, 246, 0.18)",
  tagBlueFg: "#93C5FD",
  tagEmeraldBg: "rgba(52, 211, 153, 0.16)",
  tagEmeraldFg: "#6EE7B7",
  tagCoralBg: "rgba(244, 63, 94, 0.16)",
  tagCoralFg: "#FDA4AF",
  chatWindowBg: "#111111",
  chatHeaderBg: "rgba(10, 10, 10, 0.72)",
  chatAgentBubbleBg: "rgba(255, 255, 255, 0.05)",
  chatUserBubbleBg: "rgba(245, 158, 11, 0.13)",
  chatUserBubbleBorder: "rgba(245, 158, 11, 0.34)",
  thesisShadow: "0 12px 42px rgba(10, 10, 10, 0.95)",
};

export const LIGHT_PALETTE: ExplainerPalette = {
  mode: "light",
  canvasBg: "#F6F5F1",
  bg: "#FFFFFF",
  bgDeep: "#F6F5F1",
  surface: "#FAFAFA",
  surfaceRaised: "#F4F4F5",
  chipBg: "#F1F1F2",
  popoverBg: "#FFFFFF",
  modalFooterBg: "#FAFAFA",
  modalBackdrop: "rgba(15, 23, 42, 0.24)",
  captionBg: "rgba(255, 255, 255, 0.94)",
  captionShadow: "0 10px 28px rgba(15, 23, 42, 0.10)",
  windowShadow: "0 28px 80px rgba(15, 23, 42, 0.12), 0 4px 16px rgba(15, 23, 42, 0.05)",
  popoverShadow: "0 20px 56px rgba(15, 23, 42, 0.16)",
  radialGlow: "radial-gradient(ellipse 68% 58% at 50% 45%, rgba(15, 23, 42, 0.03) 0%, rgba(246, 245, 241, 0) 72%)",
  ink: "#0A0A0A",
  inkSoft: "#3F3F46",
  mutedLight: "#52525B",
  muted: "#71717A",
  subtleLine: "#E4E4E7",
  hairline: "#EFEFF1",
  activeLine: "#A1A1AA",
  chartGrid: "#ECECEE",
  chartAxis: "#D4D4D8",
  barCached: "#D4D4D8",
  progressTrack: "#E4E4E7",
  blue: "#2563EB",
  emerald: "#059669",
  emeraldSoft: "rgba(5, 150, 105, 0.10)",
  emeraldBorder: "rgba(5, 150, 105, 0.34)",
  amber: "#B45309",
  amberSoft: "rgba(217, 119, 6, 0.11)",
  amberBorder: "rgba(217, 119, 6, 0.36)",
  coral: "#E11D48",
  coralSoft: "rgba(225, 29, 72, 0.09)",
  coralBorder: "rgba(225, 29, 72, 0.34)",
  tagAmberBg: "rgba(245, 158, 11, 0.15)",
  tagAmberFg: "#B45309",
  tagVioletBg: "rgba(139, 92, 246, 0.13)",
  tagVioletFg: "#6D28D9",
  tagBlueBg: "rgba(59, 130, 246, 0.13)",
  tagBlueFg: "#1D4ED8",
  tagEmeraldBg: "rgba(16, 185, 129, 0.14)",
  tagEmeraldFg: "#047857",
  tagCoralBg: "rgba(244, 63, 94, 0.13)",
  tagCoralFg: "#BE123C",
  chatWindowBg: "#FFFFFF",
  chatHeaderBg: "#FAFAFA",
  chatAgentBubbleBg: "#F4F4F5",
  chatUserBubbleBg: "rgba(245, 158, 11, 0.11)",
  chatUserBubbleBorder: "rgba(217, 119, 6, 0.32)",
  thesisShadow: "0 10px 32px rgba(246, 245, 241, 0.95)",
};

export const COLORS = DARK_PALETTE;

export const FONTS = {
  sans: "'DM Sans', -apple-system, BlinkMacSystemFont, sans-serif",
  mono: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
} as const;

export const CALM_SHARP = Easing.bezier(0.22, 1, 0.36, 1);

const ThemeContext = createContext<ExplainerPalette>(DARK_PALETTE);

export const ExplainerThemeProvider: React.FC<{
  mode: ExplainerMode;
  children: React.ReactNode;
}> = ({ mode, children }) =>
  React.createElement(
    ThemeContext.Provider,
    { value: mode === "light" ? LIGHT_PALETTE : DARK_PALETTE },
    children,
  );

export const useExplainerTheme = (): ExplainerPalette => useContext(ThemeContext);
