import type { AssigneeType, IssueUsageSummary, TurnUsageBrief } from "../types";

export const formatUserHandle = (value: string): string => {
  const trimmed = value.trim();
  const atIndex = trimmed.indexOf("@");
  if (atIndex > 0) {
    return trimmed.slice(0, atIndex);
  }
  if (trimmed.toLowerCase() === "coordinator") {
    return "claire";
  }
  return trimmed;
};

export const isAgentAuthor = (author: string | null | undefined): boolean => {
  const clean = (author ?? "").trim().toLowerCase();
  if (!clean) return false;
  if (clean.includes("@")) return false;
  if (clean === "owner" || clean === "human" || clean === "system" || clean === "cron") {
    return false;
  }
  return true;
};

export const formatDurationHours = (hours: number): string => {
  if (hours < 1) {
    const mins = Math.max(1, Math.round(hours * 60));
    return `${mins}m`;
  }
  if (hours < 48) {
    const rounded = Math.max(1, Math.round(hours));
    return `${rounded} ${rounded === 1 ? "hour" : "hours"}`;
  }
  const days = Math.max(2, Math.round(hours / 24));
  return `${days} days`;
};

export const formatAssigneeLabel = (
  assigneeType: AssigneeType,
  assigneeLabel: string,
  nextWakeAt?: number | null,
  now = Date.now(),
): string => {
  const base = formatUserHandle(assigneeLabel);
  if (assigneeType === "bot" && nextWakeAt != null && nextWakeAt > now) {
    const remainingHours = (nextWakeAt - now) / 3600_000;
    return `${base} in ${formatDurationHours(remainingHours)}`;
  }
  return base;
};

export const formatTimestamp = (
  ms: number,
  now = Date.now(),
  options?: { seconds?: boolean },
): string => {
  const date = new Date(ms);
  const current = new Date(now);
  const sameYear = date.getFullYear() === current.getFullYear();
  const sameDay =
    sameYear &&
    date.getMonth() === current.getMonth() &&
    date.getDate() === current.getDate();

  const timeOpts: Intl.DateTimeFormatOptions = {
    hour: "2-digit",
    minute: "2-digit",
    ...(options?.seconds ? { second: "2-digit" } : {}),
  };

  if (sameDay) {
    return date.toLocaleTimeString(undefined, timeOpts);
  }

  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
    ...timeOpts,
  });
};

export const formatFullTimestamp = (ms: number): string =>
  new Date(ms).toLocaleString(undefined, {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

export const formatAssigneeTitle = (
  assigneeType: AssigneeType,
  assigneeLabel: string,
  nextWakeAt?: number | null,
  now = Date.now(),
): string => {
  if (assigneeType === "bot" && nextWakeAt != null && nextWakeAt > now) {
    const formatted = new Date(nextWakeAt).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
    return `${assigneeLabel} scheduled to follow up on ${formatted}`;
  }
  return `Assigned to ${assigneeLabel}`;
};

export const formatTokenCount = (tokens: number): string => {
  const n = Math.max(0, Math.round(tokens));
  if (n < 1_000) return String(n);
  if (n < 1_000_000) {
    const val = n / 1_000;
    return `${val >= 100 ? Math.round(val) : Number(val.toFixed(1))}K`;
  }
  if (n < 1_000_000_000) {
    const val = n / 1_000_000;
    return `${val >= 100 ? Math.round(val) : Number(val.toFixed(1))}M`;
  }
  const val = n / 1_000_000_000;
  return `${Number(val.toFixed(2))}B`;
};

export const formatUsdCost = (costUsd: number | null | undefined): string | null => {
  if (costUsd == null || !Number.isFinite(costUsd) || costUsd <= 0) return null;
  if (costUsd < 0.01) return `<$0.01`;
  if (costUsd < 10) return `$${costUsd.toFixed(2)}`;
  return `$${costUsd.toFixed(1)}`;
};

export const formatModelShort = (model: string): string => {
  let clean = model.trim();
  if (!clean) return "";
  if (clean.includes("/")) {
    clean = clean.split("/").pop()?.trim() || clean;
  }
  clean = clean.replace(/-(?:20\d{2}-?\d{2}-?\d{2}|\d{8})$/, "");
  if (clean.length > 32) {
    return `${clean.slice(0, 31)}…`;
  }
  return clean;
};

export const formatIssueUsageLabel = (
  usage: IssueUsageSummary | null | undefined,
): string | null => {
  if (!usage || usage.totalTokens <= 0) return null;
  const primary =
    usage.uncachedTokens > 0 ? usage.uncachedTokens : usage.totalTokens;
  const prefix = usage.estimated ? "~" : "";
  return `${prefix}${formatTokenCount(primary)} tokens`;
};

export const formatIssueUsageTitle = (usage: IssueUsageSummary): string => {
  const parts: string[] = [];
  if (usage.uncachedTokens > 0) {
    parts.push(`${formatTokenCount(usage.uncachedTokens)} uncached`);
  }
  if (usage.cachedTokens > 0) {
    parts.push(`${formatTokenCount(usage.cachedTokens)} cached`);
  }
  if (parts.length === 0 && usage.totalTokens > 0) {
    parts.push(`${formatTokenCount(usage.totalTokens)} tokens`);
  }
  const cost = formatUsdCost(usage.costUsd);
  if (cost) parts.push(cost);
  if (usage.turns > 0) {
    parts.push(`${usage.turns} ${usage.turns === 1 ? "turn" : "turns"}`);
  }
  if (usage.models.length > 0) {
    parts.push(usage.models.slice(0, 3).join(", "));
  }
  if (usage.estimated) {
    parts.push("estimated across shared turns");
  }
  return parts.join(" · ");
};

export const formatCommentModelTitle = (
  model: string,
  turnUsage?: TurnUsageBrief | null,
): string => {
  const parts: string[] = [model.trim()];
  if (turnUsage) {
    if (turnUsage.harness && turnUsage.harness !== "unknown") {
      parts.push(turnUsage.harness);
    }
    if (turnUsage.uncachedTokens > 0) {
      const cachedNote =
        turnUsage.cachedTokens > 0
          ? ` (${formatTokenCount(turnUsage.cachedTokens)} cached)`
          : "";
      parts.push(`${formatTokenCount(turnUsage.uncachedTokens)} uncached${cachedNote}`);
    } else if (turnUsage.totalTokens > 0) {
      parts.push(`${formatTokenCount(turnUsage.totalTokens)} tokens`);
    }
    const cost = formatUsdCost(turnUsage.costUsd);
    if (cost) parts.push(cost);
  }
  return parts.filter(Boolean).join(" · ");
};
