import type { AssigneeType } from "../types";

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

export const formatModelShort = (model: string): string => {
  const raw = model.trim();
  if (!raw) return "";
  const sepIdx = raw.indexOf(" · ");
  const prefix = sepIdx > 0 ? raw.slice(0, sepIdx).trim() : "";
  let clean = sepIdx > 0 ? raw.slice(sepIdx + 3).trim() : raw;
  if (clean.includes("/")) {
    clean = clean.split("/").pop()?.trim() || clean;
  }
  clean = clean.replace(/-(?:20\d{2}-?\d{2}-?\d{2}|\d{8})$/, "");
  const combined = prefix ? `${prefix} · ${clean}` : clean;
  const maxLen = prefix ? 48 : 32;
  if (combined.length > maxLen) {
    return `${combined.slice(0, maxLen - 1)}…`;
  }
  return combined;
};
