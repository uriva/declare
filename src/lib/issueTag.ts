import type { CSSProperties } from "react";
import type { Issue } from "../types";

export const ISSUE_TAG_COLORS = [
  "red",
  "orange",
  "amber",
  "yellow",
  "emerald",
  "teal",
  "cyan",
  "blue",
  "indigo",
  "violet",
  "pink",
  "neutral",
] as const;

export type IssueTagColorName = (typeof ISSUE_TAG_COLORS)[number];

const COLOR_ALIASES: Record<string, IssueTagColorName> = {
  red: "red",
  crimson: "red",
  danger: "red",
  error: "red",
  orange: "orange",
  amber: "amber",
  warning: "amber",
  gold: "amber",
  yellow: "yellow",
  emerald: "emerald",
  green: "emerald",
  success: "emerald",
  teal: "teal",
  cyan: "cyan",
  sky: "cyan",
  blue: "blue",
  info: "blue",
  indigo: "indigo",
  violet: "violet",
  purple: "violet",
  pink: "pink",
  rose: "pink",
  magenta: "pink",
  neutral: "neutral",
  gray: "neutral",
  grey: "neutral",
  slate: "neutral",
  zinc: "neutral",
  stone: "neutral",
  black: "neutral",
  white: "neutral",
};

const HEX_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

const expandHex = (hex: string): string => {
  const clean = hex.toLowerCase();
  if (clean.length === 4) {
    return `#${clean[1]}${clean[1]}${clean[2]}${clean[2]}${clean[3]}${clean[3]}`;
  }
  return clean;
};

export const sanitizeTagLabel = (raw: unknown): string | null => {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/^#+/, "").replace(/\s+/g, " ").trim().slice(0, 32).trim();
  return cleaned.length > 0 ? cleaned : null;
};

export const sanitizeTagColor = (raw: unknown): string | null => {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed in COLOR_ALIASES) {
    return COLOR_ALIASES[trimmed];
  }
  if (HEX_COLOR_RE.test(trimmed)) {
    return expandHex(trimmed);
  }
  return null;
};

export interface ResolvedIssueTag {
  label: string;
  color: string;
}

export const resolveIssueTag = (
  issue: Pick<Issue, "kind" | "tagLabel" | "tagColor">,
): ResolvedIssueTag | null => {
  const customLabel = sanitizeTagLabel(issue.tagLabel);
  const customColor = sanitizeTagColor(issue.tagColor);

  if (customLabel) {
    const fallbackColor: IssueTagColorName =
      issue.kind === "rule_violation" || issue.kind === "kill_proposal"
        ? "red"
        : "neutral";
    return {
      label: customLabel,
      color: customColor ?? fallbackColor,
    };
  }

  if (issue.kind === "kill_proposal") {
    return { label: "kill proposal", color: customColor ?? "red" };
  }
  if (issue.kind === "rule_violation") {
    return { label: "constraint violation", color: customColor ?? "red" };
  }
  return null;
};

const BADGE_CLASSES: Record<IssueTagColorName, string> = {
  red: "bg-red-500/12 text-red-600 dark:bg-red-500/15 dark:text-red-400",
  orange:
    "bg-orange-500/12 text-orange-700 dark:bg-orange-500/15 dark:text-orange-400",
  amber:
    "bg-amber-500/15 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  yellow:
    "bg-yellow-500/15 text-yellow-800 dark:bg-yellow-500/15 dark:text-yellow-300",
  emerald:
    "bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400",
  teal: "bg-teal-500/12 text-teal-700 dark:bg-teal-500/15 dark:text-teal-400",
  cyan: "bg-cyan-500/12 text-cyan-700 dark:bg-cyan-500/15 dark:text-cyan-400",
  blue: "bg-blue-500/12 text-blue-700 dark:bg-blue-500/15 dark:text-blue-400",
  indigo:
    "bg-indigo-500/12 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-400",
  violet:
    "bg-violet-500/12 text-violet-700 dark:bg-violet-500/15 dark:text-violet-400",
  pink: "bg-pink-500/12 text-pink-700 dark:bg-pink-500/15 dark:text-pink-400",
  neutral:
    "bg-neutral-200/75 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300",
};

const DOC_PILL_CLASSES: Record<IssueTagColorName, string> = {
  red: "bg-red-500 text-white",
  orange: "bg-orange-500 text-white",
  amber: "bg-amber-500 text-white",
  yellow: "bg-yellow-400 text-neutral-950",
  emerald: "bg-emerald-600 text-white",
  teal: "bg-teal-600 text-white",
  cyan: "bg-cyan-600 text-white",
  blue: "bg-blue-600 text-white",
  indigo: "bg-indigo-600 text-white",
  violet: "bg-violet-600 text-white",
  pink: "bg-pink-600 text-white",
  neutral: "",
};

const isNamedColor = (value: string): value is IssueTagColorName =>
  value in BADGE_CLASSES;

const hexLuminance = (hex: string): number => {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export const getTagBadgePresentation = (
  color: string,
): { className: string; style?: CSSProperties } => {
  const normalized = sanitizeTagColor(color) ?? "neutral";
  if (isNamedColor(normalized)) {
    return { className: BADGE_CLASSES[normalized] };
  }
  return {
    className: "",
    style: {
      backgroundColor: `${normalized}24`,
      color: normalized,
      border: `1px solid ${normalized}40`,
    },
  };
};

export const getDocPillPresentation = (
  tag: ResolvedIssueTag | null,
  assignedToMe: boolean,
): { className: string; style?: CSSProperties } => {
  if (tag) {
    const normalized = sanitizeTagColor(tag.color);
    if (normalized && isNamedColor(normalized) && normalized !== "neutral") {
      return { className: DOC_PILL_CLASSES[normalized] };
    }
    if (normalized && normalized.startsWith("#")) {
      return {
        className: "",
        style: {
          backgroundColor: normalized,
          color: hexLuminance(normalized) > 0.6 ? "#0a0a0a" : "#ffffff",
        },
      };
    }
  }
  return {
    className: assignedToMe
      ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
      : "border border-neutral-300 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300",
  };
};
