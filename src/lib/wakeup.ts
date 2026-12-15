import type { Issue, ScheduledWakeup } from "../types";
import { formatDurationHours, formatTimestamp } from "./format";

export const WAKEUP_GRACE_PAST_MS = 15 * 60 * 1000;

const WEEKDAY_NAMES: Record<string, string> = {
  MO: "Mon",
  TU: "Tue",
  WE: "Wed",
  TH: "Thu",
  FR: "Fri",
  SA: "Sat",
  SU: "Sun",
};

export const formatRecurrenceLabel = (
  rule: string | null | undefined,
): string | null => {
  if (!rule) return null;
  const trimmed = rule.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower === "daily") return "Daily";
  if (lower === "weekly") return "Weekly";
  if (lower === "hourly") return "Hourly";
  if (lower === "monthly") return "Monthly";
  if (trimmed.toUpperCase().startsWith("RRULE:")) {
    const byDayMatch = trimmed.match(/BYDAY=([A-Z,]+)/i);
    if (byDayMatch) {
      const days = byDayMatch[1]
        .toUpperCase()
        .split(",")
        .map((d) => WEEKDAY_NAMES[d] ?? d)
        .filter(Boolean);
      if (days.length > 0 && days.length <= 3) {
        return days.join(" & ");
      }
    }
    const freqMatch = trimmed.match(/FREQ=([A-Z]+)/i);
    if (freqMatch) {
      const freq = freqMatch[1].toLowerCase();
      return freq.charAt(0).toUpperCase() + freq.slice(1);
    }
    return "Recurring";
  }
  return trimmed.length <= 24 ? trimmed : "Recurring";
};

export const summarizeScheduledTaskLabel = (
  description: string | null | undefined,
  recurrenceRule?: string | null,
): string => {
  const fallbackRecurrence = formatRecurrenceLabel(recurrenceRule);
  const fallback =
    fallbackRecurrence === "Daily"
      ? "Daily scheduled check"
      : fallbackRecurrence === "Weekly"
        ? "Weekly scheduled check"
        : "Scheduled check";

  if (!description || !description.trim()) return fallback;

  let text = description.trim();
  // Strip leading internal tags like "[agent prj_0b96ac49008f4610] "
  text = text.replace(/^\[[^\]]{1,80}\]\s*/, "");
  // Keep only the opening summary before boilerplate agent instructions
  const cutPatterns = [
    /\s*[:.]\s*Call\s+read_project_state\b/i,
    /\s+Call\s+read_project_state\b/i,
    /\s*\(1\)\s*/,
    /\r?\n/,
  ];
  for (const re of cutPatterns) {
    const idx = text.search(re);
    if (idx > 0) {
      text = text.slice(0, idx);
    }
  }

  // Strip parentheticals containing internal IDs, routes, or metadata
  text = text.replace(
    /\s*\([^)]*(?:prj_[a-z0-9]+|iss_[a-z0-9]+|projectId\b|sc-domain:|Campaign\s+\d+|Ad Set|per\s+#)[^)]*\)/gi,
    "",
  );
  // Strip trailing "for project <name>" or trailing punctuation
  text = text
    .replace(/\s+/g, " ")
    .replace(/[\s:–—-]+$/, "")
    .trim();

  if (!text) return fallback;
  if (text.length <= 76) return text;
  const sliced = text.slice(0, 75);
  const lastSpace = sliced.lastIndexOf(" ");
  return `${(lastSpace > 40 ? sliced.slice(0, lastSpace) : sliced).replace(/[\s,.:;–—-]+$/, "")}…`;
};

export const collectUpcomingWakeups = (
  issues: ReadonlyArray<
    Pick<Issue, "id" | "number" | "title" | "status" | "assigneeType" | "nextWakeAt">
  >,
  scheduledTasks: ReadonlyArray<ScheduledWakeup> = [],
  now: number = Date.now(),
): ScheduledWakeup[] => {
  const minAt = now - WAKEUP_GRACE_PAST_MS;
  const items: ScheduledWakeup[] = [];

  for (const issue of issues) {
    if (issue.status !== "open") continue;
    if (issue.assigneeType !== "bot") continue;
    if (issue.nextWakeAt == null || !Number.isFinite(issue.nextWakeAt)) continue;
    if (issue.nextWakeAt < minAt) continue;
    items.push({
      id: `issue:${issue.id}`,
      at: issue.nextWakeAt,
      source: "issue",
      label: issue.title,
      issueNumber: issue.number,
      recurrence: null,
    });
  }

  for (const task of scheduledTasks) {
    if (!Number.isFinite(task.at) || task.at < minAt) continue;
    items.push(task);
  }

  items.sort((a, b) => a.at - b.at);
  return items;
};

export const getNextProjectWakeup = (
  issues: ReadonlyArray<
    Pick<Issue, "id" | "number" | "title" | "status" | "assigneeType" | "nextWakeAt">
  >,
  scheduledTasks: ReadonlyArray<ScheduledWakeup> = [],
  now: number = Date.now(),
): ScheduledWakeup | null => collectUpcomingWakeups(issues, scheduledTasks, now)[0] ?? null;

export const formatNextWakeupRelative = (
  at: number,
  now: number = Date.now(),
): string => {
  const diffMs = at - now;
  if (diffMs <= 60_000) return "soon";
  const hours = diffMs / 3600_000;
  return `in ${formatDurationHours(hours)}`;
};

export const formatNextWakeupChipText = (
  wakeup: Pick<ScheduledWakeup, "at">,
  now: number = Date.now(),
): string => `Next wakeup ${formatNextWakeupRelative(wakeup.at, now)}`;

export const formatNextWakeupTooltip = (
  wakeup: ScheduledWakeup,
  now: number = Date.now(),
): string => {
  const when = formatTimestamp(wakeup.at, now);
  const subject =
    wakeup.source === "issue" && wakeup.issueNumber != null
      ? `#${wakeup.issueNumber} ${wakeup.label}`
      : wakeup.label;
  return `Next wakeup: ${when} · ${subject}`;
};
