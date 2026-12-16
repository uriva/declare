import { compactDiffLines } from "../../worker/lib/diff";
import type {
  DocVersion,
  HighlightFeedDiff,
  HighlightFeedItem,
  HighlightFeedItemType,
  HighlightKind,
  Issue,
  LedgerEvent,
  MovieHighlightBeat,
  MovieHighlightMetric,
  Project,
  ProjectHighlight,
  ProjectMovieHighlights,
} from "../types";

export const HIGHLIGHT_KINDS = [
  "highlight",
  "lowlight",
  "fix",
  "campaign",
  "thesis",
  "change",
  "milestone",
] as const satisfies readonly HighlightKind[];

export const HIGHLIGHT_KIND_LABELS: Record<HighlightKind, string> = {
  highlight: "Highlight",
  lowlight: "Lowlight",
  fix: "Notable fix",
  campaign: "Campaign",
  thesis: "Thesis",
  change: "Change",
  milestone: "Milestone",
};

export type HighlightFeedFilter = "all" | "doc_edit" | HighlightKind;

export const HIGHLIGHT_FILTER_LABELS: Record<
  Exclude<HighlightFeedFilter, "all">,
  string
> = {
  doc_edit: "State edits",
  highlight: "Highlights",
  lowlight: "Lowlights",
  fix: "Fixes",
  campaign: "Campaigns",
  thesis: "Theses",
  milestone: "Milestones",
  change: "Changes",
};

export const HIGHLIGHT_FILTER_ORDER: Array<Exclude<HighlightFeedFilter, "all">> = [
  "doc_edit",
  "highlight",
  "lowlight",
  "fix",
  "campaign",
  "thesis",
  "milestone",
  "change",
];

export const HIGHLIGHT_BADGE_PRESETS: Partial<Record<HighlightKind, string[]>> = {
  campaign: ["Campaign started", "Campaign stopped", "Campaign paused"],
  thesis: ["Thesis made", "Thesis proved", "Thesis dropped"],
  fix: ["Notable fix", "Incident fix"],
  change: ["Major change", "Pivot"],
};

export const MAJOR_FEED_EVENT_ACTIONS = new Set([
  "project.renamed",
  "project.paused",
  "project.resumed",
  "wake.storm_detected",
]);

const HIGHLIGHT_KIND_SET = new Set<string>(HIGHLIGHT_KINDS);

const FEED_TYPE_PRIORITY: Record<HighlightFeedItemType, number> = {
  highlight: 0,
  doc_edit: 1,
  issue_closed: 2,
  issue_alert: 3,
  event: 4,
};

export interface SanitizedHighlightInput {
  kind: HighlightKind;
  badge: string | null;
  title: string;
  body: string | null;
  issueNumber: number | null;
  docVersion: number | null;
  linkUrl: string | null;
  linkLabel: string | null;
  eventIds: string[] | null;
  metric: MovieHighlightMetric | null;
}

const collapseSingleLine = (raw: string): string =>
  raw.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();

const clampText = (raw: string, maxChars: number): string => {
  const trimmed = raw.trim();
  if (trimmed.length <= maxChars) return trimmed;
  const slice = trimmed.slice(0, maxChars).trimEnd();
  const lastSpace = slice.lastIndexOf(" ");
  return `${(lastSpace > maxChars * 0.6 ? slice.slice(0, lastSpace) : slice).trimEnd()}…`;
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

export const sanitizeHighlightInput = (
  raw: Record<string, unknown>,
): { ok: true; value: SanitizedHighlightInput } | { ok: false; error: string } => {
  const rawTitle = typeof raw.title === "string" ? collapseSingleLine(raw.title) : "";
  if (rawTitle.length < 3) {
    return { ok: false, error: "Title must be at least 3 characters." };
  }
  if (rawTitle.length > 200) {
    return { ok: false, error: "Title must be at most 200 characters." };
  }

  let kind: HighlightKind = "highlight";
  if (raw.kind !== undefined && raw.kind !== null && String(raw.kind).trim() !== "") {
    const parsedKind = sanitizeHighlightKind(raw.kind);
    if (!parsedKind) {
      return {
        ok: false,
        error:
          "Invalid highlight kind. Expected one of: highlight, lowlight, fix, campaign, thesis, change, milestone.",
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

  let body: string | null = null;
  if (raw.body !== undefined && raw.body !== null) {
    if (typeof raw.body !== "string") {
      return { ok: false, error: "body must be a string." };
    }
    const cleanBody = raw.body.trim().slice(0, 4000).trim();
    body = cleanBody || null;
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
      title: rawTitle,
      body,
      issueNumber: issueParsed.value,
      docVersion: docParsed.value,
      linkUrl,
      linkLabel,
      eventIds,
      metric,
    },
  };
};

export const buildHighlightFeedDiff = (
  prevContent: string | null,
  nextContent: string,
  fromVersion: number | null,
  toVersion: number,
  opts?: { maxCompactItems?: number },
): HighlightFeedDiff | null => {
  if (prevContent == null) return null;
  const allCompact = compactDiffLines(prevContent, nextContent, 2);
  let added = 0;
  let removed = 0;
  for (const line of allCompact) {
    if (line.type === "add") added += 1;
    else if (line.type === "remove") removed += 1;
  }
  if (added === 0 && removed === 0) return null;

  const maxItems = opts?.maxCompactItems;
  const truncated =
    maxItems != null && maxItems > 0 && allCompact.length > maxItems;
  const items = truncated ? allCompact.slice(0, maxItems) : allCompact;

  return {
    fromVersion,
    toVersion,
    added,
    removed,
    items,
    ...(truncated ? { truncated: true } : {}),
  };
};

export const extractClosureSummaryFromComment = (
  body: string | null | undefined,
): string | null => {
  if (!body) return null;
  const stripped = body.replace(/^Closed:\s*/i, "").trim();
  if (!stripped) return null;
  return clampText(stripped, 320);
};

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
  const tone: "neutral" | "positive" | "alert" =
    h.kind === "lowlight"
      ? "alert"
      : h.kind === "highlight" || h.kind === "fix" || h.kind === "milestone"
        ? "positive"
        : "neutral";

  return {
    id: h.id,
    kind,
    timestamp: h.createdAt,
    actor: h.author,
    badge: h.badge?.trim() || HIGHLIGHT_KIND_LABELS[h.kind],
    headline: h.title,
    tldr: h.body ?? "",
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
        kind = "milestone";
        break;
    }
  }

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
    body: beat.tldr?.trim() || null,
    eventIds: beat.eventIds ?? null,
    issueNumber: beat.issueNumbers?.[0] ?? null,
    issueNumbers: beat.issueNumbers ?? null,
    docVersion: beat.docVersion ?? null,
    metric: beat.metric ?? null,
    threads: beat.threads ?? null,
    diff: null,
    canDelete: false,
    highlightId: null,
  };
};

export const mapMajorEventToFeedItem = (
  evt: Pick<LedgerEvent, "id" | "timestamp" | "actor" | "action" | "summary">,
  project: Pick<Project, "id" | "slug" | "name">,
): HighlightFeedItem | null => {
  if (!MAJOR_FEED_EVENT_ACTIONS.has(evt.action)) return null;
  let kind: HighlightKind = "change";
  let badge = "Update";
  switch (evt.action) {
    case "wake.storm_detected":
      kind = "lowlight";
      badge = "Wake storm";
      break;
    case "project.renamed":
      kind = "change";
      badge = "Renamed";
      break;
    case "project.paused":
      kind = "change";
      badge = "Paused";
      break;
    case "project.resumed":
      kind = "change";
      badge = "Resumed";
      break;
  }
  return {
    id: `evt:${evt.id}`,
    type: "event",
    source: "auto",
    kind,
    badge,
    projectId: project.id,
    projectSlug: project.slug,
    projectName: project.name,
    timestamp: evt.timestamp,
    author: evt.actor,
    title: evt.summary,
    body: null,
    eventIds: [evt.id],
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
    body: h.body ?? null,
    issueNumber: h.issueNumber ?? null,
    issueNumbers: h.issueNumber != null ? [h.issueNumber] : null,
    docVersion: h.docVersion ?? null,
    eventIds,
    metric: h.metric ?? null,
    linkUrl: h.linkUrl ?? null,
    linkLabel: h.linkLabel ?? null,
    diff: null,
    canDelete,
    highlightId: h.id,
  };
};

export const buildDocEditFeedItem = (input: {
  versionId: string;
  version: number;
  commitMessage: string;
  author: string;
  reason: string | null;
  issueNumber: number | null;
  createdAt: number;
  prevVersion: number | null;
  prevContent: string | null;
  content: string;
  project: Pick<Project, "id" | "slug" | "name">;
  eventIds?: string[] | null;
  maxCompactItems?: number;
}): HighlightFeedItem => ({
  id: `doc:${input.versionId}`,
  type: "doc_edit",
  source: "auto",
  kind: "change",
  badge: input.version === 1 ? "Declared" : "State edit",
  projectId: input.project.id,
  projectSlug: input.project.slug,
  projectName: input.project.name,
  timestamp: input.createdAt,
  author: input.author,
  title: input.commitMessage,
  body:
    input.reason && input.reason !== input.commitMessage ? input.reason : null,
  docVersion: input.version,
  issueNumber: input.issueNumber,
  eventIds: input.eventIds ?? null,
  diff: buildHighlightFeedDiff(
    input.prevContent,
    input.content,
    input.prevVersion,
    input.version,
    input.maxCompactItems != null
      ? { maxCompactItems: input.maxCompactItems }
      : undefined,
  ),
});

export const buildClosedIssueFeedItem = (input: {
  issueId: string;
  issueNumber: number;
  issueTitle: string;
  issueKind: string;
  closedAt: number;
  commentBody: string | null | undefined;
  commentAuthor: string | null | undefined;
  project: Pick<Project, "id" | "slug" | "name">;
  eventIds?: string[] | null;
}): HighlightFeedItem => {
  const isRuleFix = input.issueKind === "rule_violation";
  return {
    id: `closed:${input.issueId}`,
    type: "issue_closed",
    source: "auto",
    kind: isRuleFix ? "fix" : "milestone",
    badge: isRuleFix ? "Fix shipped" : "Shipped",
    projectId: input.project.id,
    projectSlug: input.project.slug,
    projectName: input.project.name,
    timestamp: input.closedAt,
    author: input.commentAuthor?.trim() || "claire",
    title: input.issueTitle,
    body: extractClosureSummaryFromComment(input.commentBody),
    issueNumber: input.issueNumber,
    issueNumbers: [input.issueNumber],
    eventIds: input.eventIds ?? null,
  };
};

export const buildAlertIssueFeedItem = (input: {
  issueId: string;
  issueNumber: number;
  issueTitle: string;
  issueBody: string;
  issueKind: string;
  tagLabel: string | null | undefined;
  createdAt: number;
  project: Pick<Project, "id" | "slug" | "name">;
  eventIds?: string[] | null;
}): HighlightFeedItem | null => {
  if (input.issueKind !== "rule_violation" && input.issueKind !== "kill_proposal") {
    return null;
  }
  const bodyText = input.issueBody.trim();
  return {
    id: `alert:${input.issueId}`,
    type: "issue_alert",
    source: "auto",
    kind: "lowlight",
    badge:
      input.issueKind === "kill_proposal"
        ? "Kill proposal"
        : input.tagLabel?.trim() || "Rule broken",
    projectId: input.project.id,
    projectSlug: input.project.slug,
    projectName: input.project.name,
    timestamp: input.createdAt,
    author: "claire",
    title: input.issueTitle,
    body: bodyText ? clampText(bodyText, 240) : null,
    issueNumber: input.issueNumber,
    issueNumbers: [input.issueNumber],
    eventIds: input.eventIds ?? null,
  };
};

export const dedupeAndSortHighlightFeedItems = (
  items: HighlightFeedItem[],
): HighlightFeedItem[] => {
  const workItems = items.map((item) => ({ ...item }));

  const explicitByEventKey = new Map<string, number>();
  const explicitByDocKey = new Map<string, number>();
  const explicitByIssueKey = new Map<string, number>();
  const docEditByKey = new Map<string, number>();
  const enrichedDocEditIndices = new Set<number>();

  for (let idx = 0; idx < workItems.length; idx++) {
    const item = workItems[idx];
    if (item.type === "highlight" && item.source !== "movie") {
      for (const eid of item.eventIds ?? []) {
        const key = `${item.projectId}:${eid}`;
        if (!explicitByEventKey.has(key)) explicitByEventKey.set(key, idx);
      }
      if (item.docVersion != null) {
        const key = `${item.projectId}:${item.docVersion}`;
        if (!explicitByDocKey.has(key)) explicitByDocKey.set(key, idx);
      }
      for (const num of collectItemIssueNumbers(item)) {
        const key = `${item.projectId}:${num}`;
        if (!explicitByIssueKey.has(key)) explicitByIssueKey.set(key, idx);
      }
    } else if (item.type === "doc_edit" && item.docVersion != null) {
      const key = `${item.projectId}:${item.docVersion}`;
      if (!docEditByKey.has(key)) docEditByKey.set(key, idx);
    }
  }

  const droppedIndices = new Set<number>();

  for (let idx = 0; idx < workItems.length; idx++) {
    const item = workItems[idx];
    if (item.type !== "highlight" || item.source !== "movie") continue;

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
      for (const num of collectItemIssueNumbers(item)) {
        const hit = explicitByIssueKey.get(`${item.projectId}:${num}`);
        if (hit !== undefined) {
          matchedExplicitIdx = hit;
          break;
        }
      }
    }

    if (matchedExplicitIdx !== undefined) {
      const target = workItems[matchedExplicitIdx];
      workItems[matchedExplicitIdx] = {
        ...target,
        metric: target.metric ?? item.metric ?? null,
        eventIds: mergeUniqueStrings(target.eventIds, item.eventIds),
        threads: target.threads ?? item.threads ?? null,
      };
      droppedIndices.add(idx);
      continue;
    }

    if (item.docVersion != null) {
      const docIdx = docEditByKey.get(`${item.projectId}:${item.docVersion}`);
      if (docIdx !== undefined) {
        const docItem = workItems[docIdx];
        const mergedIssues = mergeUniqueNumbers(
          docItem.issueNumber != null ? [docItem.issueNumber] : null,
          mergeUniqueNumbers(docItem.issueNumbers, item.issueNumbers),
        );
        workItems[docIdx] = {
          ...docItem,
          title: item.title,
          body: item.body || docItem.body || null,
          metric: item.metric ?? docItem.metric ?? null,
          eventIds: mergeUniqueStrings(docItem.eventIds, item.eventIds),
          issueNumbers: mergedIssues,
          threads: item.threads ?? docItem.threads ?? null,
        };
        enrichedDocEditIndices.add(docIdx);
        droppedIndices.add(idx);
      }
    }
  }

  const coveredIssueKeys = new Set<string>();
  const coveredLowlightIssueKeys = new Set<string>();
  const coveredEventKeys = new Set<string>();

  for (let idx = 0; idx < workItems.length; idx++) {
    if (droppedIndices.has(idx)) continue;
    const item = workItems[idx];
    const isHighlightAnchor =
      item.type === "highlight" || enrichedDocEditIndices.has(idx);
    if (!isHighlightAnchor) continue;

    for (const num of collectItemIssueNumbers(item)) {
      const key = `${item.projectId}:${num}`;
      coveredIssueKeys.add(key);
      if (item.kind === "lowlight") {
        coveredLowlightIssueKeys.add(key);
      }
    }
    for (const eid of item.eventIds ?? []) {
      coveredEventKeys.add(`${item.projectId}:${eid}`);
    }
  }

  const deduped = workItems.filter((item, idx) => {
    if (droppedIndices.has(idx)) return false;
    if (item.type === "issue_closed") {
      for (const num of collectItemIssueNumbers(item)) {
        if (coveredIssueKeys.has(`${item.projectId}:${num}`)) return false;
      }
    }
    if (item.type === "issue_alert") {
      for (const num of collectItemIssueNumbers(item)) {
        if (coveredLowlightIssueKeys.has(`${item.projectId}:${num}`)) return false;
      }
    }
    if (item.type === "event") {
      const evtId = item.id.startsWith("evt:") ? item.id.slice(4) : null;
      if (evtId && coveredEventKeys.has(`${item.projectId}:${evtId}`)) {
        return false;
      }
    }
    return true;
  });

  return deduped.sort((a, b) => {
    if (b.timestamp !== a.timestamp) return b.timestamp - a.timestamp;
    const prioDiff = FEED_TYPE_PRIORITY[a.type] - FEED_TYPE_PRIORITY[b.type];
    if (prioDiff !== 0) return prioDiff;
    return a.id.localeCompare(b.id);
  });
};

export const buildProjectHighlightsFeed = ({
  project,
  highlights = [],
  movieHighlights = [],
  versions,
  issues,
  events,
  viewerEmail,
  isProjectAdmin = false,
}: {
  project: Pick<Project, "id" | "slug" | "name">;
  highlights?: ProjectHighlight[];
  movieHighlights?: ProjectMovieHighlights[];
  versions: DocVersion[];
  issues: Issue[];
  events: LedgerEvent[];
  viewerEmail?: string | null;
  isProjectAdmin?: boolean;
}): HighlightFeedItem[] => {
  const items: HighlightFeedItem[] = [];
  const normalizedViewer = viewerEmail?.trim().toLowerCase() ?? "";

  const docEventIdByVersion = new Map<number, string>();
  const closedEventIdByIssueNumber = new Map<number, string>();
  const openedEventIdByIssueNumber = new Map<number, string>();

  for (const evt of events) {
    if (evt.action === "doc.committed") {
      const ver = Number(evt.metadata?.version);
      if (Number.isInteger(ver) && ver > 0 && !docEventIdByVersion.has(ver)) {
        docEventIdByVersion.set(ver, evt.id);
      }
    } else if (evt.action === "issue.closed") {
      const num = Number(evt.metadata?.issueNumber ?? evt.metadata?.number);
      if (
        Number.isInteger(num) &&
        num > 0 &&
        !closedEventIdByIssueNumber.has(num)
      ) {
        closedEventIdByIssueNumber.set(num, evt.id);
      }
    } else if (
      evt.action === "issue.opened" ||
      evt.action === "issue.expanded"
    ) {
      const num = Number(evt.metadata?.issueNumber ?? evt.metadata?.number);
      if (
        Number.isInteger(num) &&
        num > 0 &&
        !openedEventIdByIssueNumber.has(num)
      ) {
        openedEventIdByIssueNumber.set(num, evt.id);
      }
    }
  }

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

  const sortedVersions = [...versions].sort((a, b) => b.version - a.version);
  const versionByNumber = new Map<number, DocVersion>(
    sortedVersions.map((v) => [v.version, v]),
  );

  for (let idx = 0; idx < sortedVersions.length; idx++) {
    const ver = sortedVersions[idx];
    const prev =
      versionByNumber.get(ver.version - 1) ?? sortedVersions[idx + 1] ?? null;
    const docEvtId = docEventIdByVersion.get(ver.version);
    items.push(
      buildDocEditFeedItem({
        versionId: ver.id,
        version: ver.version,
        commitMessage: ver.commitMessage,
        author: ver.author,
        reason: ver.reason,
        issueNumber: ver.issueNumber,
        createdAt: ver.createdAt,
        prevVersion: prev ? prev.version : null,
        prevContent: prev ? prev.content : null,
        content: ver.content,
        project,
        eventIds: docEvtId ? [docEvtId] : null,
      }),
    );
  }

  for (const issue of issues) {
    if (issue.status === "closed") {
      const comments = issue.comments ?? [];
      let closedComment: { body: string; author: string } | null = null;
      for (let i = comments.length - 1; i >= 0; i--) {
        if (/^Closed:/i.test(comments[i].body.trim())) {
          closedComment = comments[i];
          break;
        }
      }
      const closedEvtId = closedEventIdByIssueNumber.get(issue.number);
      items.push(
        buildClosedIssueFeedItem({
          issueId: issue.id,
          issueNumber: issue.number,
          issueTitle: issue.title,
          issueKind: issue.kind,
          closedAt: issue.closedAt ?? issue.updatedAt,
          commentBody: closedComment?.body,
          commentAuthor: closedComment?.author,
          project,
          eventIds: closedEvtId ? [closedEvtId] : null,
        }),
      );
    }

    const openedEvtId = openedEventIdByIssueNumber.get(issue.number);
    const alertItem = buildAlertIssueFeedItem({
      issueId: issue.id,
      issueNumber: issue.number,
      issueTitle: issue.title,
      issueBody: issue.body,
      issueKind: issue.kind,
      tagLabel: issue.tagLabel,
      createdAt: issue.createdAt,
      project,
      eventIds: openedEvtId ? [openedEvtId] : null,
    });
    if (alertItem) items.push(alertItem);
  }

  for (const evt of events) {
    const mapped = mapMajorEventToFeedItem(evt, project);
    if (mapped) items.push(mapped);
  }

  return dedupeAndSortHighlightFeedItems(items);
};

const scoreFeedItemForMovie = (item: HighlightFeedItem): number => {
  if (item.type === "highlight") return 0;
  if (item.type === "issue_closed" || item.type === "issue_alert") return 1;
  if (
    item.type === "doc_edit" &&
    item.diff &&
    (item.diff.added > 0 || item.diff.removed > 0)
  ) {
    return 2;
  }
  if (item.type === "event") return 3;
  return 4;
};

export const buildMovieHighlightsFromFeed = (
  feedItems: HighlightFeedItem[],
  projectId: string,
  opts?: { maxBeats?: number },
): ProjectMovieHighlights | null => {
  const projectItems = feedItems.filter((item) => item.projectId === projectId);
  if (projectItems.length === 0) return null;

  const maxBeats = Math.max(1, opts?.maxBeats ?? 16);
  const hasRichItems = projectItems.some(
    (item) => scoreFeedItemForMovie(item) < 4,
  );
  const candidates = hasRichItems
    ? projectItems.filter((item) => scoreFeedItemForMovie(item) < 4)
    : projectItems;

  if (candidates.length === 0) return null;

  const picked = [...candidates]
    .sort((a, b) => {
      const scoreDiff = scoreFeedItemForMovie(a) - scoreFeedItemForMovie(b);
      if (scoreDiff !== 0) return scoreDiff;
      if (b.timestamp !== a.timestamp) return b.timestamp - a.timestamp;
      return a.id.localeCompare(b.id);
    })
    .slice(0, maxBeats)
    .sort((a, b) => {
      if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
      return a.id.localeCompare(b.id);
    });

  const beats: MovieHighlightBeat[] = picked.map((item) => {
    const kind: MovieHighlightBeat["kind"] = item.metric
      ? "metric"
      : item.type === "doc_edit" ||
          item.kind === "change" ||
          item.kind === "thesis" ||
          item.kind === "campaign"
        ? "pivot"
        : "shipped";
    const tone: "neutral" | "positive" | "alert" =
      item.kind === "lowlight"
        ? "alert"
        : item.kind === "highlight" ||
            item.kind === "fix" ||
            item.kind === "milestone"
          ? "positive"
          : "neutral";
    const issueNumbers = collectItemIssueNumbers(item);

    return {
      id: item.id,
      kind,
      timestamp: item.timestamp,
      actor: item.author,
      badge: item.badge,
      headline: item.title,
      tldr: item.body ?? "",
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

export const getHighlightFilterBucket = (
  item: Pick<HighlightFeedItem, "type" | "kind">,
): Exclude<HighlightFeedFilter, "all"> => {
  if (item.type === "doc_edit") return "doc_edit";
  return item.kind;
};

export const getAvailableHighlightFilters = (
  items: HighlightFeedItem[],
): Array<Exclude<HighlightFeedFilter, "all">> => {
  const present = new Set<Exclude<HighlightFeedFilter, "all">>();
  for (const item of items) {
    present.add(getHighlightFilterBucket(item));
  }
  return HIGHLIGHT_FILTER_ORDER.filter((f) => present.has(f));
};

export const filterHighlightFeedItems = (
  items: HighlightFeedItem[],
  {
    query = "",
    filter = "all",
    projectId = null,
  }: {
    query?: string;
    filter?: HighlightFeedFilter;
    projectId?: string | null;
  } = {},
): HighlightFeedItem[] => {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  return items.filter((item) => {
    if (projectId && item.projectId !== projectId) {
      return false;
    }
    if (filter !== "all" && getHighlightFilterBucket(item) !== filter) {
      return false;
    }
    if (tokens.length === 0) return true;

    const diffText =
      item.diff?.items
        .map((line) => ("text" in line ? line.text : ""))
        .join(" ") ?? "";
    const issueText = collectItemIssueNumbers(item)
      .map((n) => `#${n}`)
      .join(" ");
    const haystack = [
      item.title,
      item.body ?? "",
      item.badge,
      item.author,
      item.projectName,
      issueText,
      item.docVersion != null ? `v${item.docVersion}` : "",
      item.metric
        ? `${item.metric.label} ${item.metric.before ?? ""} ${item.metric.after} ${item.metric.delta ?? ""}`
        : "",
      ...(item.threads ?? []),
      diffText,
    ]
      .join(" ")
      .toLowerCase();

    return tokens.every((tok) => haystack.includes(tok));
  });
};

export interface HighlightDayGroup {
  dateKey: string;
  label: string;
  items: HighlightFeedItem[];
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

const toLocalDateKey = (date: Date): string =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;

export const groupFeedItemsByDay = (
  items: HighlightFeedItem[],
  now = Date.now(),
): HighlightDayGroup[] => {
  if (items.length === 0) return [];
  const nowDate = new Date(now);
  const todayKey = toLocalDateKey(nowDate);
  const yesterdayDate = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate() - 1,
  );
  const yesterdayKey = toLocalDateKey(yesterdayDate);

  const groups: HighlightDayGroup[] = [];
  const byKey = new Map<string, HighlightDayGroup>();

  for (const item of items) {
    const date = new Date(item.timestamp);
    const key = toLocalDateKey(date);
    let group = byKey.get(key);
    if (!group) {
      const label =
        key === todayKey
          ? "Today"
          : key === yesterdayKey
            ? "Yesterday"
            : date.toLocaleDateString(undefined, {
                month: "short",
                day: "numeric",
                ...(date.getFullYear() !== nowDate.getFullYear()
                  ? { year: "numeric" }
                  : {}),
              });
      group = { dateKey: key, label, items: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.items.push(item);
  }

  return groups;
};
