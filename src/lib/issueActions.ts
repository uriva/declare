import type { Issue, IssueAction } from "../types";
import { isAgentAuthor } from "./format";

export const MAX_ISSUE_ACTIONS = 4;
const MAX_LABEL_LEN = 120;

export const sanitizeIssueActions = (raw: unknown): IssueAction[] | null => {
  let items: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      items = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(items)) return null;

  const out: IssueAction[] = [];
  const seenLabels = new Set<string>();
  let usedPrimary = false;

  for (const entry of items) {
    if (out.length >= MAX_ISSUE_ACTIONS) break;
    if (typeof entry === "string") {
      const label = entry.replace(/\s+/g, " ").trim().slice(0, MAX_LABEL_LEN);
      if (!label) continue;
      const key = label.toLowerCase();
      if (seenLabels.has(key)) continue;
      seenLabels.add(key);
      out.push({
        label,
        reply: label,
        style: "default",
        reassignToClaire: true,
      });
      continue;
    }
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;

    const rawText =
      typeof obj.label === "string" && obj.label.trim()
        ? obj.label
        : typeof obj.reply === "string"
          ? obj.reply
          : "";
    const cleaned = rawText.replace(/\s+/g, " ").trim();
    if (!cleaned) continue;
    const label = cleaned.slice(0, MAX_LABEL_LEN);
    const key = label.toLowerCase();
    if (seenLabels.has(key)) continue;
    seenLabels.add(key);

    let style: "primary" | "default" = "default";
    if (obj.style === "primary" && !usedPrimary) {
      style = "primary";
      usedPrimary = true;
    }

    const reassignToClaire =
      typeof obj.reassignToClaire === "boolean"
        ? obj.reassignToClaire
        : true;

    // Button text IS the exact comment posted when clicked — never diverge.
    out.push({
      label,
      reply: label,
      style,
      reassignToClaire,
    });
  }

  return out.length > 0 ? out : null;
};

export const parseStoredIssueActions = (
  raw: unknown,
): IssueAction[] | null => {
  if (!raw) return null;
  return sanitizeIssueActions(raw);
};

export interface ActiveIssueActions {
  target: "issue" | string; // "issue" or comment ID
  actions: IssueAction[];
}

/**
 * Show Claire's quick-reply buttons ONLY when the issue is open and the
 * latest turn in the thread is from Claire with actions attached.
 * Once a human replies (by clicking a button or typing), buttons vanish cleanly.
 */
export const findActiveIssueActions = (
  issue: Issue,
): ActiveIssueActions | null => {
  if (issue.status !== "open") return null;
  const comments = issue.comments ?? [];

  if (comments.length === 0) {
    if (issue.actions && issue.actions.length > 0) {
      return { target: "issue", actions: issue.actions };
    }
    return null;
  }

  const last = comments[comments.length - 1];
  if (
    last &&
    isAgentAuthor(last.author) &&
    last.actions &&
    last.actions.length > 0
  ) {
    return { target: last.id, actions: last.actions };
  }

  return null;
};
