import { Easing } from "remotion";

export const COLORS = {
  bg: "#111419",
  bgDeep: "#0B0E12",
  ink: "#F4F1EA",
  inkSoft: "#D5D9E0",
  muted: "#8C97A8",
  subtleLine: "rgba(244, 241, 234, 0.14)",
  emerald: "#34D399",
  emeraldSoft: "rgba(52, 211, 153, 0.18)",
  amber: "#F59E0B",
  amberSoft: "rgba(245, 158, 11, 0.18)",
  coral: "#F43F5E",
  coralSoft: "rgba(244, 63, 94, 0.18)",
} as const;

export const FONTS = {
  sans: "'DM Sans', -apple-system, BlinkMacSystemFont, sans-serif",
  mono: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
} as const;

export const CALM_SHARP = Easing.bezier(0.22, 1, 0.36, 1);
