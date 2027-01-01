import type {
  HighlightFeedItem,
  HighlightKind,
  MovieHighlightBeat,
  MovieHighlightMetric,
  Project,
  ProjectHighlight,
  ProjectMovieHighlights,
} from "../types";
import {
  MAX_MEDIA_ALT_CHARS,
  normalizeDeclaredMime,
  parseProjectMediaUrl,
  sanitizeMediaAlt,
} from "./media";

export const HIGHLIGHT_KINDS = [
  "update",
  "highlight",
  "lowlight",
  "fix",
  "campaign",
  "thesis",
  "change",
  "milestone",
] as const satisfies readonly HighlightKind[];

export const HIGHLIGHT_KIND_LABELS: Record<HighlightKind, string> = {
  update: "Update",
  highlight: "Highlight",
  lowlight: "Lowlight",
  fix: "Notable fix",
  campaign: "Campaign",
  thesis: "Thesis",
  change: "Change",
  milestone: "Milestone",
};

export const HIGHLIGHT_BADGE_PRESETS: Partial<Record<HighlightKind, string[]>> = {
  campaign: ["Campaign started", "Campaign stopped", "Campaign paused"],
  thesis: ["Thesis made", "Thesis proved", "Thesis dropped"],
  fix: ["Notable fix", "Incident fix"],
  change: ["Major change", "Pivot"],
};

const HIGHLIGHT_KIND_SET = new Set<string>(HIGHLIGHT_KINDS);
const MAX_TWEET_CHARS = 280;
const ISSUE_DEDUPE_WINDOW_MS = 12 * 3600_000;

export interface SanitizedHighlightInput {
  kind: HighlightKind;
  badge: string | null;
  title: string;
  tldr: string;
  body: string | null;
  issueNumber: number | null;
  docVersion: number | null;
  linkUrl: string | null;
  linkLabel: string | null;
  mediaUrl: string | null;
  mediaMime: string | null;
  mediaAlt: string | null;
  eventIds: string[] | null;
  metric: MovieHighlightMetric | null;
}

const collapseSingleLine = (raw: string): string =>
  raw.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();

/** Strips common Markdown syntax into a clean single-line tweet string. */
export const stripMarkdownToPlainTweet = (raw: string): string => {
  let s = raw.replace(/\r\n?/g, "\n");
  // Drop fenced code block markers while keeping short inline content on lines
  s = s.replace(/```[^\n]*\n?/g, " ").replace(/```/g, " ");
  // Convert Markdown media ![alt](url) before links [label](url) so no dangling '!' remains
  s = s.replace(/!\[([^\]]*)\]\((?:https?:\/\/|\/)[^)\s]+\)/g, "$1");
  s = s.replace(/\[([^\]]+)\]\((?:https?:\/\/|\/)[^)\s]+\)/g, "$1");
  // Strip heading prefixes, blockquotes, and unordered/ordered list prefixes
  s = s
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s*/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "");
  // Strip inline emphasis and code ticks
  s = s
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, "$1$2")
    .replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?:;]|$)/g, "$1$2");
  return collapseSingleLine(s);
};

/** Clamps text cleanly at a word boundary to fit maxChars (including ellipsis). */
export const clampTweetText = (
  raw: string,
  maxChars: number = MAX_TWEET_CHARS,
): string => {
  const trimmed = collapseSingleLine(raw);
  if (trimmed.length <= maxChars) return trimmed;
  if (maxChars <= 1) return trimmed.slice(0, maxChars);
  const budget = maxChars - 1;
  const slice = trimmed.slice(0, budget).trimEnd();
  const lastSpace = slice.lastIndexOf(" ");
  return `${(lastSpace > budget * 0.6 ? slice.slice(0, lastSpace) : slice).trimEnd()}…`;
};

/** Derives a compact slide headline from a tweet-length TL;DR. */
export const deriveHeadlineFromTldr = (tldr: string): string => {
  const clean = collapseSingleLine(tldr);
  if (clean.length <= 110) return clean;
  const sentenceEnd = clean.search(/[.!?]\s/);
  if (sentenceEnd >= 12 && sentenceEnd <= 110) {
    return clean.slice(0, sentenceEnd + 1).trim();
  }
  return clampTweetText(clean, 110);
};

const mergeUniqueStrings = (
  a?: string[] | null,
  b?: string[] | null,
): string[] | null => {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const list of [a, b]) {
    if (!list) continue;
    for (const raw of list) {
      const clean = raw.trim();
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        out.push(clean);
      }
    }
  }
  return out.length > 0 ? out : null;
};

const mergeUniqueNumbers = (
  a?: number[] | null,
  b?: number[] | null,
): number[] | null => {
  const out: number[] = [];
  const seen = new Set<number>();
  for (const list of [a, b]) {
    if (!list) continue;
    for (const n of list) {
      if (Number.isInteger(n) && n > 0 && !seen.has(n)) {
        seen.add(n);
        out.push(n);
      }
    }
  }
  return out.length > 0 ? out : null;
};

const collectItemIssueNumbers = (
  item: Pick<HighlightFeedItem, "issueNumber" | "issueNumbers">,
): number[] => {
  const merged = mergeUniqueNumbers(
    item.issueNumber != null ? [item.issueNumber] : null,
    item.issueNumbers,
  );
  return merged ?? [];
};

const parseOptionalPositiveInt = (
  raw: unknown,
  prefixPattern: RegExp,
): { ok: true; value: number | null } | { ok: false } => {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  if (typeof raw === "number") {
    return Number.isInteger(raw) && raw > 0
      ? { ok: true, value: raw }
      : { ok: false };
  }
  if (typeof raw === "string") {
    const cleaned = raw.trim().replace(prefixPattern, "").trim();
    if (!cleaned) return { ok: true, value: null };
    if (/^\d+$/.test(cleaned)) {
      const parsed = Number(cleaned);
      if (Number.isSafeInteger(parsed) && parsed > 0) {
        return { ok: true, value: parsed };
      }
    }
    return { ok: false };
  }
  return { ok: false };
};

export const isMetricToneAlert = (
  metric: MovieHighlightMetric | null | undefined,
): boolean => {
  if (!metric?.delta) return false;
  const trimmed = metric.delta.trim();
  const isNeg = trimmed.startsWith("-") || trimmed.startsWith("−");
  const isPos = trimmed.startsWith("+");
  if (metric.goodDirection === "down") {
    return isPos;
  }
  return isNeg;
};

export const sanitizeHighlightMetric = (
  raw: unknown,
): MovieHighlightMetric | null => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const clampMetricStr = (val: unknown, maxLen: number): string =>
    typeof val === "string"
      ? val.replace(/\s+/g, " ").trim().slice(0, maxLen)
      : "";
  const label = clampMetricStr(obj.label, 80);
  const after = clampMetricStr(
    typeof obj.after === "number" ? String(obj.after) : obj.after,
    36,
  );
  if (!label || !after) return null;
  const before = clampMetricStr(
    typeof obj.before === "number" ? String(obj.before) : obj.before,
    36,
  );
  const delta = clampMetricStr(obj.delta, 24);
  const rawDir =
    typeof obj.goodDirection === "string"
      ? obj.goodDirection.trim().toLowerCase()
      : "";
  const goodDirection: "up" | "down" =
    rawDir === "down" || rawDir === "lower" ? "down" : "up";
  return {
    label,
    before: before || null,
    after,
    delta: delta || null,
    goodDirection,
  };
};

export const sanitizeHighlightKind = (raw: unknown): HighlightKind | null => {
  if (typeof raw !== "string") return null;
  const clean = raw.trim().toLowerCase();
  return HIGHLIGHT_KIND_SET.has(clean) ? (clean as HighlightKind) : null;
};

export const sanitizeHighlightLinkUrl = (raw: unknown): string | null => {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
};

export const sanitizeHighlightMediaUrl = (raw: unknown): string | null => {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500 || /[\s\0]/.test(trimmed)) return null;
  if (parseProjectMediaUrl(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
};

export const sanitizeHighlightInput = (
  raw: Record<string, unknown>,
): { ok: true; value: SanitizedHighlightInput } | { ok: false; error: string } => {
  const rawTldrField =
    typeof raw.tldr === "string"
      ? raw.tldr
      : typeof raw.body === "string"
        ? raw.body
        : "";
  const rawTitleField =
    typeof raw.title === "string"
      ? raw.title
      : typeof raw.headline === "string"
        ? raw.headline
        : "";

  const cleanTldr = stripMarkdownToPlainTweet(rawTldrField);
  const cleanTitle = stripMarkdownToPlainTweet(rawTitleField);

  if (cleanTldr.length > MAX_TWEET_CHARS) {
    return {
      ok: false,
      error: "Highlight tldr must be at most 280 characters (tweet-length).",
    };
  }

  let tldr: string;
  let title: string;

  if (cleanTldr.length >= 3) {
    tldr = cleanTldr;
    if (cleanTitle.length >= 3) {
      if (cleanTitle.length > 200) {
        return { ok: false, error: "Title must be at most 200 characters." };
      }
      title = cleanTitle;
    } else {
      title = deriveHeadlineFromTldr(tldr);
    }
  } else if (cleanTldr.length > 0) {
    return {
      ok: false,
      error:
        "Provide a tweet-length tldr (plain English, 1–2 short sentences, max 280 chars).",
    };
  } else {
    if (cleanTitle.length < 20) {
      return {
        ok: false,
        error:
          "Provide a tweet-length tldr (plain English, 1–2 short sentences, max 280 chars).",
      };
    }
    if (cleanTitle.length > MAX_TWEET_CHARS) {
      return {
        ok: false,
        error: "Highlight tldr must be at most 280 characters (tweet-length).",
      };
    }
    tldr = cleanTitle;
    title = clampTweetText(cleanTitle, 140);
  }

  let kind: HighlightKind = "update";
  if (
    raw.kind !== undefined &&
    raw.kind !== null &&
    String(raw.kind).trim() !== ""
  ) {
    const parsedKind = sanitizeHighlightKind(raw.kind);
    if (!parsedKind) {
      return {
        ok: false,
        error:
          "Invalid highlight kind. Expected one of: update, highlight, lowlight, fix, campaign, thesis, change, milestone.",
      };
    }
    kind = parsedKind;
  }

  let badge: string | null = null;
  if (raw.badge !== undefined && raw.badge !== null) {
    if (typeof raw.badge !== "string") {
      return { ok: false, error: "badge must be a string." };
    }
    const cleanBadge = collapseSingleLine(raw.badge).slice(0, 36).trim();
    badge = cleanBadge || null;
  }

  const issueParsed = parseOptionalPositiveInt(raw.issueNumber, /^#/);
  if (!issueParsed.ok) {
    return { ok: false, error: "issueNumber must be a positive integer." };
  }

  const docParsed = parseOptionalPositiveInt(raw.docVersion, /^v/i);
  if (!docParsed.ok) {
    return { ok: false, error: "docVersion must be a positive integer." };
  }

  let linkUrl: string | null = null;
  if (
    raw.linkUrl !== undefined &&
    raw.linkUrl !== null &&
    String(raw.linkUrl).trim() !== ""
  ) {
    const cleanUrl = sanitizeHighlightLinkUrl(raw.linkUrl);
    if (!cleanUrl) {
      return {
        ok: false,
        error: "linkUrl must be a valid http:// or https:// URL",
      };
    }
    linkUrl = cleanUrl;
  }

  let linkLabel: string | null = null;
  if (linkUrl && raw.linkLabel !== undefined && raw.linkLabel !== null) {
    if (typeof raw.linkLabel !== "string") {
      return { ok: false, error: "linkLabel must be a string." };
    }
    const cleanLabel = collapseSingleLine(raw.linkLabel).slice(0, 60).trim();
    linkLabel = cleanLabel || null;
  }

  let mediaUrl: string | null = null;
  if (
    raw.mediaUrl !== undefined &&
    raw.mediaUrl !== null &&
    String(raw.mediaUrl).trim() !== ""
  ) {
    const cleanMediaUrl = sanitizeHighlightMediaUrl(raw.mediaUrl);
    if (!cleanMediaUrl) {
      return {
        ok: false,
        error: "mediaUrl must be a valid https:// URL or declare project media path.",
      };
    }
    mediaUrl = cleanMediaUrl;
  }

  let mediaMime: string | null = null;
  if (mediaUrl && raw.mediaMime !== undefined && raw.mediaMime !== null) {
    if (typeof raw.mediaMime !== "string") {
      return { ok: false, error: "mediaMime must be a string." };
    }
    const normMime = normalizeDeclaredMime(raw.mediaMime);
    mediaMime = normMime ? normMime.slice(0, 80) : null;
  }

  let mediaAlt: string | null = null;
  if (mediaUrl && raw.mediaAlt !== undefined && raw.mediaAlt !== null) {
    if (typeof raw.mediaAlt !== "string") {
      return { ok: false, error: "mediaAlt must be a string." };
    }
    const rawAlt = raw.mediaAlt.trim();
    mediaAlt = rawAlt
      ? sanitizeMediaAlt(rawAlt).slice(0, MAX_MEDIA_ALT_CHARS)
      : null;
  }

  let eventIds: string[] | null = null;
  if (raw.eventIds !== undefined && raw.eventIds !== null) {
    let rawItems: unknown[];
    if (Array.isArray(raw.eventIds)) {
      rawItems = raw.eventIds;
    } else if (typeof raw.eventIds === "string") {
      rawItems = raw.eventIds.split(",");
    } else {
      return {
        ok: false,
        error: "eventIds must be an array of strings or comma-separated string.",
      };
    }
    const list: string[] = [];
    const seen = new Set<string>();
    for (const item of rawItems) {
      if (typeof item !== "string") {
        return { ok: false, error: "eventIds must contain strings." };
      }
      const clean = item.trim().slice(0, 64);
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        list.push(clean);
        if (list.length >= 10) break;
      }
    }
    eventIds = list.length > 0 ? list : null;
  }

  let metric: MovieHighlightMetric | null = null;
  if (raw.metric !== undefined && raw.metric !== null) {
    if (typeof raw.metric !== "object" || Array.isArray(raw.metric)) {
      return {
        ok: false,
        error: "metric must be an object with label and after.",
      };
    }
    metric = sanitizeHighlightMetric(raw.metric);
    if (!metric) {
      return {
        ok: false,
        error: "metric must include non-empty label and after.",
      };
    }
  }

  return {
    ok: true,
    value: {
      kind,
      badge,
      title,
      tldr,
      body: tldr,
      issueNumber: issueParsed.value,
      docVersion: docParsed.value,
      linkUrl,
      linkLabel,
      mediaUrl,
      mediaMime,
      mediaAlt,
      eventIds,
      metric,
    },
  };
};

export type HighlightClickTarget =
  | {
      kind: "issue";
      projectId: string;
      projectSlug: string;
      issueNumber: number;
    }
  | {
      kind: "chat";
      projectId: string;
      projectSlug: string;
    };

/** Picks the best destination for a highlight: its linked issue if one exists, otherwise project Chat referencing it. */
export const resolveHighlightClickTarget = (
  item: HighlightFeedItem,
): HighlightClickTarget => {
  const issueNumbers = collectItemIssueNumbers(item);
  const primaryIssue = issueNumbers[0] ?? null;

  if (primaryIssue != null) {
    return {
      kind: "issue",
      projectId: item.projectId,
      projectSlug: item.projectSlug,
      issueNumber: primaryIssue,
    };
  }
  return {
    kind: "chat",
    projectId: item.projectId,
    projectSlug: item.projectSlug,
  };
};

export const formatHighlightTargetLabel = (
  target: HighlightClickTarget,
): string => {
  switch (target.kind) {
    case "issue":
      return `#${target.issueNumber}`;
    case "chat":
      return "Chat";
  }
};

/** Formats a concise single-line reference to a highlight for quoting in Chat. */
export const formatHighlightChatReference = (
  item: Pick<
    HighlightFeedItem,
    "badge" | "tldr" | "title" | "metric" | "issueNumber" | "issueNumbers"
  >,
): string => {
  const badge = item.badge?.trim() || "Highlight";
  const text = collapseSingleLine(item.tldr || item.title || "");
  const suffixParts: string[] = [];
  if (item.metric?.label && item.metric.after) {
    const metricValue = item.metric.before
      ? `${item.metric.before} → ${item.metric.after}`
      : item.metric.after;
    const metricText = item.metric.delta
      ? `${item.metric.label}: ${metricValue} (${item.metric.delta})`
      : `${item.metric.label}: ${metricValue}`;
    suffixParts.push(metricText);
  }
  const issueNum = collectItemIssueNumbers(item)[0] ?? null;
  if (issueNum != null) {
    suffixParts.push(`#${issueNum}`);
  }
  const suffix = suffixParts.length > 0 ? ` — ${suffixParts.join(" · ")}` : "";
  return `[${badge}] ${text}${suffix}`.trim();
};

/** Wraps a user's chat message with a quoted highlight reference so Claire has exact context. */
export const formatHighlightChatMessage = (
  item: Pick<
    HighlightFeedItem,
    "badge" | "tldr" | "title" | "metric" | "issueNumber" | "issueNumbers"
  >,
  message: string,
): string => {
  const ref = formatHighlightChatReference(item);
  const body = message.trim();
  if (!ref) return body;
  if (!body) return `> ${ref}`;
  return `> ${ref}\n\n${body}`;
};

/** Splits leading `> ...` quote line(s) from a human chat message for clean UI rendering. */
export const parseQuotedChatMessage = (
  body: string,
): { quote: string | null; text: string } => {
  const normalized = body.replace(/\r\n?/g, "\n");
  if (!normalized.startsWith("> ")) {
    return { quote: null, text: body };
  }
  const lines = normalized.split("\n");
  const quoteLines: string[] = [];
  let idx = 0;
  while (idx < lines.length && lines[idx].startsWith("> ")) {
    quoteLines.push(lines[idx].slice(2));
    idx++;
  }
  while (idx < lines.length && lines[idx].trim() === "") {
    idx++;
  }
  const rest = lines.slice(idx).join("\n").trim();
  if (!rest) {
    return { quote: null, text: body };
  }
  return {
    quote: quoteLines.join("\n").trim() || null,
    text: rest,
  };
};

export type HighlightTone = "neutral" | "positive" | "alert";

export const resolveHighlightKindTone = (kind: HighlightKind): HighlightTone =>
  kind === "lowlight"
    ? "alert"
    : kind === "highlight"
      ? "positive"
      : "neutral";

export const resolveBeatTone = (
  beat: Pick<MovieHighlightBeat, "kind" | "tone" | "metric">,
): HighlightTone =>
  beat.tone ??
  (beat.kind === "metric"
    ? isMetricToneAlert(beat.metric)
      ? "alert"
      : "positive"
    : "neutral");

export const projectHighlightToMovieBeat = (
  h: ProjectHighlight,
): MovieHighlightBeat => {
  const eventIds = mergeUniqueStrings(
    h.eventId ? [h.eventId] : null,
    h.eventIds,
  );
  const kind: MovieHighlightBeat["kind"] = h.metric
    ? "metric"
    : h.docVersion != null ||
        h.kind === "change" ||
        h.kind === "thesis" ||
        h.kind === "campaign"
      ? "pivot"
      : "shipped";
  const tone = resolveHighlightKindTone(h.kind);
  const tldr = clampTweetText(
    stripMarkdownToPlainTweet(h.tldr || h.body || h.title),
  );

  return {
    id: h.id,
    kind,
    timestamp: h.createdAt,
    actor: h.author,
    badge: h.badge?.trim() || HIGHLIGHT_KIND_LABELS[h.kind],
    headline: h.title,
    tldr,
    tone,
    metric: h.metric ?? null,
    eventIds,
    issueNumbers: h.issueNumber != null ? [h.issueNumber] : null,
    docVersion: h.docVersion ?? null,
  };
};

const defaultMovieBeatBadge = (beat: MovieHighlightBeat): string => {
  switch (beat.kind) {
    case "directive":
      return "Directive";
    case "swarm":
      return "Parallel work";
    case "shipped":
      return "Shipped";
    case "metric":
      return "Metric";
    case "pivot":
      return "Spec pivot";
    case "time_jump":
      return "Highlight";
  }
};

export const mapMovieBeatToFeedItem = (
  beat: MovieHighlightBeat,
  project: Pick<Project, "id" | "slug" | "name">,
): HighlightFeedItem | null => {
  if (beat.kind === "time_jump") return null;
  let kind: HighlightKind;
  if (beat.tone === "alert") {
    kind = "lowlight";
  } else if (beat.tone === "positive") {
    kind = "highlight";
  } else {
    switch (beat.kind) {
      case "metric":
        kind = isMetricToneAlert(beat.metric) ? "lowlight" : "highlight";
        break;
      case "pivot":
      case "directive":
        kind = "change";
        break;
      case "shipped":
      case "swarm":
        kind = "update";
        break;
    }
  }

  const tldr = clampTweetText(
    stripMarkdownToPlainTweet(beat.tldr?.trim() || beat.headline),
  );

  return {
    id: `beat:${project.id}:${beat.id}`,
    type: "highlight",
    source: "movie",
    kind,
    badge: beat.badge?.trim() || defaultMovieBeatBadge(beat),
    projectId: project.id,
    projectSlug: project.slug,
    projectName: project.name,
    timestamp: beat.timestamp,
    author:
      beat.actor?.trim() || (beat.kind === "directive" ? "owner" : "claire"),
    title: beat.headline,
    tldr,
    body: tldr,
    eventIds: beat.eventIds ?? null,
    issueNumber: beat.issueNumbers?.[0] ?? null,
    issueNumbers: beat.issueNumbers ?? null,
    docVersion: beat.docVersion ?? null,
    metric: beat.metric ?? null,
    threads: beat.threads ?? null,
    canDelete: false,
    highlightId: null,
  };
};

export const mapExplicitHighlightToFeedItem = (
  h: ProjectHighlight,
  project: Pick<Project, "id" | "slug" | "name">,
  canDelete: boolean,
): HighlightFeedItem => {
  const eventIds = mergeUniqueStrings(
    h.eventId ? [h.eventId] : null,
    h.eventIds,
  );
  const tldr = clampTweetText(
    stripMarkdownToPlainTweet(h.tldr || h.body || h.title),
  );
  return {
    id: `hl:${h.id}`,
    type: "highlight",
    source: "explicit",
    kind: h.kind,
    badge: h.badge?.trim() || HIGHLIGHT_KIND_LABELS[h.kind],
    projectId: project.id,
    projectSlug: project.slug,
    projectName: project.name,
    timestamp: h.createdAt,
    author: h.author,
    title: h.title,
    tldr,
    body: tldr,
    issueNumber: h.issueNumber ?? null,
    issueNumbers: h.issueNumber != null ? [h.issueNumber] : null,
    docVersion: h.docVersion ?? null,
    eventIds,
    metric: h.metric ?? null,
    linkUrl: h.linkUrl ?? null,
    linkLabel: h.linkLabel ?? null,
    mediaUrl: h.mediaUrl ?? null,
    mediaMime: h.mediaMime ?? null,
    mediaAlt: h.mediaAlt ?? null,
    canDelete,
    highlightId: h.id,
  };
};

const normalizeMatchText = (raw: string): string =>
  collapseSingleLine(raw).toLowerCase();

export const dedupeAndSortHighlightFeedItems = (
  items: HighlightFeedItem[],
): HighlightFeedItem[] => {
  const workItems = items.map((item) => ({ ...item }));

  const explicitByEventKey = new Map<string, number>();
  const explicitByDocKey = new Map<string, number>();
  const explicitByTitleKey = new Map<string, number>();
  const explicitByTldrKey = new Map<string, number>();
  const explicitIndicesByIssueKey = new Map<string, number[]>();

  for (let idx = 0; idx < workItems.length; idx++) {
    const item = workItems[idx];
    if (item.source !== "explicit") continue;

    for (const eid of item.eventIds ?? []) {
      const key = `${item.projectId}:${eid}`;
      if (!explicitByEventKey.has(key)) explicitByEventKey.set(key, idx);
    }
    if (item.docVersion != null) {
      const key = `${item.projectId}:${item.docVersion}`;
      if (!explicitByDocKey.has(key)) explicitByDocKey.set(key, idx);
    }
    const normTitle = normalizeMatchText(item.title);
    if (normTitle) {
      const key = `${item.projectId}:${normTitle}`;
      if (!explicitByTitleKey.has(key)) explicitByTitleKey.set(key, idx);
    }
    const normTldr = normalizeMatchText(item.tldr);
    if (normTldr) {
      const key = `${item.projectId}:${normTldr}`;
      if (!explicitByTldrKey.has(key)) explicitByTldrKey.set(key, idx);
    }
    for (const num of collectItemIssueNumbers(item)) {
      const key = `${item.projectId}:${num}`;
      const list = explicitIndicesByIssueKey.get(key) ?? [];
      list.push(idx);
      explicitIndicesByIssueKey.set(key, list);
    }
  }

  const droppedIndices = new Set<number>();

  for (let idx = 0; idx < workItems.length; idx++) {
    const item = workItems[idx];
    if (item.source !== "movie") continue;

    let matchedExplicitIdx: number | undefined;
    for (const eid of item.eventIds ?? []) {
      const hit = explicitByEventKey.get(`${item.projectId}:${eid}`);
      if (hit !== undefined) {
        matchedExplicitIdx = hit;
        break;
      }
    }
    if (matchedExplicitIdx === undefined && item.docVersion != null) {
      matchedExplicitIdx = explicitByDocKey.get(
        `${item.projectId}:${item.docVersion}`,
      );
    }
    if (matchedExplicitIdx === undefined) {
      const normTitle = normalizeMatchText(item.title);
      if (normTitle) {
        matchedExplicitIdx = explicitByTitleKey.get(
          `${item.projectId}:${normTitle}`,
        );
      }
    }
    if (matchedExplicitIdx === undefined) {
      const normTldr = normalizeMatchText(item.tldr);
      if (normTldr) {
        matchedExplicitIdx = explicitByTldrKey.get(
          `${item.projectId}:${normTldr}`,
        );
      }
    }
    if (matchedExplicitIdx === undefined) {
      for (const num of collectItemIssueNumbers(item)) {
        const candidates =
          explicitIndicesByIssueKey.get(`${item.projectId}:${num}`) ?? [];
        const closeMatch = candidates.find(
          (candidateIdx) =>
            Math.abs(workItems[candidateIdx].timestamp - item.timestamp) <=
            ISSUE_DEDUPE_WINDOW_MS,
        );
        if (closeMatch !== undefined) {
          matchedExplicitIdx = closeMatch;
          break;
        }
      }
    }

    if (matchedExplicitIdx !== undefined) {
      const target = workItems[matchedExplicitIdx];
      const mergedIssues = mergeUniqueNumbers(
        collectItemIssueNumbers(target),
        collectItemIssueNumbers(item),
      );
      workItems[matchedExplicitIdx] = {
        ...target,
        metric: target.metric ?? item.metric ?? null,
        eventIds: mergeUniqueStrings(target.eventIds, item.eventIds),
        issueNumber: mergedIssues?.[0] ?? target.issueNumber ?? null,
        issueNumbers: mergedIssues ?? target.issueNumbers ?? null,
        docVersion: target.docVersion ?? item.docVersion ?? null,
        threads: target.threads ?? item.threads ?? null,
      };
      droppedIndices.add(idx);
    }
  }

  return workItems
    .filter((_, idx) => !droppedIndices.has(idx))
    .sort((a, b) => {
      if (b.timestamp !== a.timestamp) return b.timestamp - a.timestamp;
      if (a.source !== b.source) return a.source === "explicit" ? -1 : 1;
      return a.id.localeCompare(b.id);
    });
};

export const buildProjectHighlightsFeed = ({
  project,
  highlights = [],
  movieHighlights = [],
  highlightReads = null,
  viewerEmail,
  isProjectAdmin = false,
}: {
  project: Pick<Project, "id" | "slug" | "name">;
  highlights?: ProjectHighlight[];
  movieHighlights?: ProjectMovieHighlights[];
  highlightReads?: Record<string, number> | ReadonlyMap<string, number> | null;
  viewerEmail?: string | null;
  isProjectAdmin?: boolean;
}): HighlightFeedItem[] => {
  const items: HighlightFeedItem[] = [];
  const normalizedViewer = viewerEmail?.trim().toLowerCase() ?? "";

  for (const h of highlights) {
    const canDelete = Boolean(
      isProjectAdmin ||
        (normalizedViewer && h.author.toLowerCase() === normalizedViewer),
    );
    items.push(mapExplicitHighlightToFeedItem(h, project, canDelete));
  }

  for (const beat of movieHighlights?.[0]?.beats ?? []) {
    const mapped = mapMovieBeatToFeedItem(beat, project);
    if (mapped) items.push(mapped);
  }

  const deduped = dedupeAndSortHighlightFeedItems(items);
  if (!highlightReads) return deduped;

  const lookupSeenAt = (id: string): number | null => {
    const val =
      highlightReads instanceof Map
        ? highlightReads.get(id)
        : (highlightReads as Record<string, number>)[id];
    return typeof val === "number" && Number.isFinite(val) && val > 0
      ? val
      : null;
  };

  return deduped.map((item) => {
    const seenAt = lookupSeenAt(item.id);
    return {
      ...item,
      seenAt,
      isSeen: seenAt != null,
    };
  });
};

export const buildMovieHighlightsFromFeed = (
  feedItems: HighlightFeedItem[],
  projectId: string,
  opts?: { maxBeats?: number },
): ProjectMovieHighlights | null => {
  const projectItems = feedItems.filter((item) => item.projectId === projectId);
  if (projectItems.length === 0) return null;

  const maxBeats = Math.max(1, opts?.maxBeats ?? 20);
  const chronological = [...projectItems]
    .slice(0, maxBeats)
    .sort((a, b) => {
      if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
      return a.id.localeCompare(b.id);
    });

  const beats: MovieHighlightBeat[] = chronological.map((item) => {
    const kind: MovieHighlightBeat["kind"] = item.metric
      ? "metric"
      : item.docVersion != null ||
          item.kind === "change" ||
          item.kind === "thesis" ||
          item.kind === "campaign"
        ? "pivot"
        : "shipped";
    const tone = resolveHighlightKindTone(item.kind);
    const issueNumbers = collectItemIssueNumbers(item);

    return {
      id: item.id,
      kind,
      timestamp: item.timestamp,
      actor: item.author,
      badge: item.badge,
      headline: item.title,
      tldr: item.tldr,
      tone,
      metric: item.metric ?? null,
      threads: item.threads ?? null,
      eventIds: item.eventIds ?? null,
      issueNumbers: issueNumbers.length > 0 ? issueNumbers : null,
      docVersion: item.docVersion ?? null,
    };
  });

  const maxTimestamp = beats.reduce(
    (max, beat) => Math.max(max, beat.timestamp),
    0,
  );
  const maxDocVersion = projectItems.reduce(
    (max, item) => Math.max(max, item.docVersion ?? 0),
    0,
  );

  return {
    id: "live-feed",
    projectId,
    subtitle: "Live project highlights",
    beats,
    generatedAt: maxTimestamp,
    sourceVersion: maxDocVersion,
    sourceEventCount: projectItems.length,
  };
};

const DAY_MS = 86_400_000;
const OLDER_CLUSTER_WINDOW_MS = 7 * DAY_MS;

export type HighlightTimeBucketKey =
  | "today"
  | "yesterday"
  | "this_week"
  | "last_week"
  | "this_month"
  | "older";

export interface HighlightTimeBucket {
  key: HighlightTimeBucketKey;
  label: string;
  items: HighlightFeedItem[];
}

const TIME_BUCKET_DEFS: ReadonlyArray<{
  key: HighlightTimeBucketKey;
  label: string;
}> = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "this_week", label: "This week" },
  { key: "last_week", label: "Last week" },
  { key: "this_month", label: "This month" },
  { key: "older", label: "Older" },
];

const classifyTimeBucket = (
  timestamp: number,
  startOfToday: number,
): HighlightTimeBucketKey => {
  if (timestamp >= startOfToday) return "today";
  if (timestamp >= startOfToday - DAY_MS) return "yesterday";
  if (timestamp >= startOfToday - 6 * DAY_MS) return "this_week";
  if (timestamp >= startOfToday - 13 * DAY_MS) return "last_week";
  if (timestamp >= startOfToday - 29 * DAY_MS) return "this_month";
  return "older";
};

/** Groups feed items into local-calendar recency sections, omitting empty sections. */
export const groupHighlightsByTimeBucket = (
  items: HighlightFeedItem[],
  now = Date.now(),
): HighlightTimeBucket[] => {
  if (items.length === 0) return [];
  const nowDate = new Date(now);
  const startOfToday = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate(),
  ).getTime();

  const byKey = new Map<HighlightTimeBucketKey, HighlightFeedItem[]>();
  for (const item of items) {
    const key = classifyTimeBucket(item.timestamp, startOfToday);
    const list = byKey.get(key) ?? [];
    list.push(item);
    byKey.set(key, list);
  }

  const result: HighlightTimeBucket[] = [];
  for (const def of TIME_BUCKET_DEFS) {
    const list = byKey.get(def.key);
    if (list && list.length > 0) {
      result.push({ key: def.key, label: def.label, items: list });
    }
  }
  return result;
};

export interface HighlightProjectCluster {
  key: string;
  projectId: string;
  projectSlug: string;
  projectName: string;
  latestTimestamp: number;
  items: HighlightFeedItem[];
}

/** Collects same-project updates within a bucket (or 7d window in Older) under the project's newest entry. */
export const groupBucketItemsByProject = (
  items: HighlightFeedItem[],
  bucketKey: HighlightTimeBucketKey,
): HighlightProjectCluster[] => {
  const maxWindowMs =
    bucketKey === "older" ? OLDER_CLUSTER_WINDOW_MS : Number.POSITIVE_INFINITY;
  const clusters: HighlightProjectCluster[] = [];
  const latestClusterIdxByProject = new Map<string, number>();

  for (const item of items) {
    const existingIdx = latestClusterIdxByProject.get(item.projectId);
    if (existingIdx !== undefined) {
      const cluster = clusters[existingIdx];
      const prevItem = cluster.items[cluster.items.length - 1];
      if (Math.abs(prevItem.timestamp - item.timestamp) <= maxWindowMs) {
        cluster.items.push(item);
        continue;
      }
    }
    const nextIdx = clusters.length;
    clusters.push({
      key: `${bucketKey}:${item.projectId}:${item.id}`,
      projectId: item.projectId,
      projectSlug: item.projectSlug,
      projectName: item.projectName,
      latestTimestamp: item.timestamp,
      items: [item],
    });
    latestClusterIdxByProject.set(item.projectId, nextIdx);
  }

  return clusters;
};

export interface PartitionedHighlightsFeed {
  /** Unseen items plus items auto-seen during the current reading session (held in place to avoid scroll jumps). */
  fresh: HighlightFeedItem[];
  /** Previously seen or explicitly dismissed items moved below the caught-up divider. */
  seen: HighlightFeedItem[];
  /** Count of genuinely unseen items (neither persisted as seen nor auto-seen in this session). */
  unseenCount: number;
  /** Count of items in `fresh` that were auto-seen in this session and are ready to move to `seen`. */
  sessionSeenCount: number;
}

/**
 * Splits a reverse-chronological highlights feed into the active top stream (`fresh`)
 * and the `seen` section below, like a social feed that tracks viewed posts without
 * yanking them out from under the reader mid-scroll.
 */
export const partitionHighlightsFeed = (
  items: readonly HighlightFeedItem[],
  opts?: {
    /** Items auto-seen during the active reading session that stay in `fresh` until cleared or revisited. */
    sessionPinnedIds?: ReadonlySet<string>;
    /** Local overrides for seen state (optimistic updates before the next server poll). */
    seenOverrides?: ReadonlyMap<string, boolean>;
  },
): PartitionedHighlightsFeed => {
  const sessionPinned = opts?.sessionPinnedIds;
  const overrides = opts?.seenOverrides;

  const fresh: HighlightFeedItem[] = [];
  const seen: HighlightFeedItem[] = [];
  let unseenCount = 0;
  let sessionSeenCount = 0;

  for (const item of items) {
    const override = overrides?.get(item.id);
    const isSeen = override !== undefined ? override : Boolean(item.isSeen);
    if (!isSeen) {
      fresh.push(item);
      unseenCount += 1;
    } else if (sessionPinned?.has(item.id)) {
      fresh.push(item);
      sessionSeenCount += 1;
    } else {
      seen.push(item);
    }
  }

  return {
    fresh,
    seen,
    unseenCount,
    sessionSeenCount,
  };
};
