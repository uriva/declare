import type {
  DocVersion,
  Issue,
  IssueComment,
  IssueKind,
  IssueStatus,
  MovieHighlightBeat,
  MovieHighlightBeatKind,
  MovieHighlightMetric,
  Project,
  ProjectMovieHighlights,
  PublicMovieDiffEntry,
  PublicMoviePayload,
} from "../types";
import { compactDiffLines } from "../../worker/lib/diff";
import { formatUserHandle } from "./format";
import { resolveIssueTag } from "./issueTag";
import { normalizeAgentMarkdown } from "./markdownNormalize";

export type MovieEventKind =
  | "doc_edit"
  | "issue_opened"
  | "comment"
  | "issue_closed";

export type MovieSpeed = "fast" | "normal" | "slow";

export interface MovieDiffLine {
  type: "same" | "add" | "remove" | "skip";
  text: string;
  count?: number;
}

export interface MovieActiveIssue {
  number: number;
  title: string;
  kind: IssueKind;
  status: IssueStatus;
}

export interface MovieEvent {
  id: string;
  index: number;
  kind: MovieEventKind;
  timestamp: number;
  actor: string;
  isClaire: boolean;
  headline: string;
  subheadline: string | null;
  excerpt: string;
  badge: string;
  actionTag: string;
  issueTagLabel: string | null;
  assigneeLabel: string | null;
  tone: "neutral" | "positive" | "alert";
  docVersion: number;
  docContent: string;
  diffLines: MovieDiffLine[] | null;
  diffStats: { added: number; removed: number } | null;
  issueNumber: number | null;
  issueNumbers?: number[] | null;
  closesIssue: boolean;
  storyKind?: MovieHighlightBeatKind;
  dateLabel?: string | null;
  metricCard?: MovieHighlightMetric | null;
  threads?: string[] | null;
  openIssues: MovieActiveIssue[];
  closedCount: number;
  commentCount: number;
  startSec: number;
  durationSec: number;
}

export interface MovieTimelineStats {
  docEdits: number;
  issuesOpened: number;
  issuesClosed: number;
  openIssuesEnd: number;
  comments: number;
  latestVersion: number;
  firstTimestamp: number;
  lastTimestamp: number;
}

export interface MovieTimeline {
  projectName: string;
  projectSlug: string;
  mode?: "full" | "highlights";
  subtitle?: string | null;
  events: MovieEvent[];
  introDurationSec: number;
  outroDurationSec: number;
  totalDurationSec: number;
  stats: MovieTimelineStats;
}

export interface BuildMovieTimelineInput {
  project: Pick<Project, "name" | "slug" | "ownerEmail" | "createdAt">;
  versions: DocVersion[];
  issues: Issue[];
  includeComments?: boolean;
  speed?: MovieSpeed;
}

const SPEED_MULTIPLIER: Record<MovieSpeed, number> = {
  fast: 0.65,
  normal: 1.0,
  slow: 1.45,
};

const CLOSE_COMMENT_MERGE_WINDOW_MS = 5_000;

export const formatMovieActor = (
  raw: string | null | undefined,
  ownerEmail: string,
): { label: string; isClaire: boolean } => {
  const clean = (raw ?? "").trim();
  const lower = clean.toLowerCase();
  if (!clean || lower === "owner" || lower === "human") {
    return { label: formatUserHandle(ownerEmail), isClaire: false };
  }
  if (lower === "claire" || lower.startsWith("bot:")) {
    return { label: "Claire", isClaire: true };
  }
  return { label: formatUserHandle(clean), isClaire: false };
};

export const stripMarkdownForMovie = (raw: string, maxChars = 420): string => {
  if (!raw) return "";
  let text = normalizeAgentMarkdown(raw).replace(/\r\n/g, "\n");
  // Drop fenced code/diagram/widget blocks cleanly
  text = text.replace(/```(?:mermaid|diagram)\b[\s\S]*?```/gi, " [diagram] ");
  text = text.replace(/```[\s\S]*?```/g, " [code] ");
  // Drop lines that look like internal receipt dumps
  text = text
    .split("\n")
    .filter((line) => !/^\s*receipt\s*:/i.test(line))
    .join("\n");
  // Convert markdown links [label](url) -> label
  text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1");
  // Convert wiki links [[Page]] -> Page
  text = text.replace(/\[\[([^\]]+)\]\]/g, "$1");
  // Strip heading hashes, blockquotes, list markers, bold/italic/code ticks
  text = text
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "• ")
    .replace(/[*_`~]/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (text.length <= maxChars) return text;
  const slice = text.slice(0, maxChars).trimEnd();
  const lastSpace = slice.lastIndexOf(" ");
  return `${(lastSpace > maxChars * 0.6 ? slice.slice(0, lastSpace) : slice).trimEnd()}…`;
};

const buildDiffForVersion = (
  prevContent: string | null,
  nextContent: string,
): { lines: MovieDiffLine[]; stats: { added: number; removed: number } } => {
  if (prevContent == null) {
    const rawLines = nextContent.split("\n").slice(0, 28);
    const lines: MovieDiffLine[] = rawLines.map((text) => ({
      type: "add",
      text,
    }));
    const total = nextContent.split("\n").length;
    if (total > rawLines.length) {
      lines.push({
        type: "skip",
        text: "",
        count: total - rawLines.length,
      });
    }
    return { lines, stats: { added: total, removed: 0 } };
  }

  const compact = compactDiffLines(prevContent, nextContent, 2);
  let added = 0;
  let removed = 0;
  const lines: MovieDiffLine[] = compact.map((item) => {
    if (item.type === "skip") {
      return { type: "skip", text: "", count: item.count };
    }
    if (item.type === "add") added += 1;
    if (item.type === "remove") removed += 1;
    return { type: item.type, text: item.text };
  });
  return { lines, stats: { added, removed } };
};

interface RawTimelineItem {
  id: string;
  kind: MovieEventKind;
  priority: number;
  timestamp: number;
  version?: DocVersion;
  issue?: Issue;
  comment?: IssueComment;
  closesIssue?: boolean;
}

const getIssueBadge = (issue: Issue, prefix: string): {
  badge: string;
  tone: "neutral" | "positive" | "alert";
} => {
  const tag = resolveIssueTag(issue);
  if (tag) {
    const isAlert =
      tag.color === "red" ||
      tag.color === "orange" ||
      issue.kind === "rule_violation" ||
      issue.kind === "kill_proposal";
    return {
      badge: `${tag.label.toUpperCase()} · #${issue.number}`,
      tone: isAlert ? "alert" : "neutral",
    };
  }
  return { badge: `${prefix} · #${issue.number}`, tone: "neutral" };
};

export const buildMovieTimeline = (
  input: BuildMovieTimelineInput,
): MovieTimeline => {
  const {
    project,
    versions,
    issues,
    includeComments = true,
    speed = "normal",
  } = input;
  const mult = SPEED_MULTIPLIER[speed];

  const sortedVersions = [...versions].sort((a, b) => a.version - b.version);
  const sortedIssues = [...issues].sort((a, b) => a.number - b.number);

  const raw: RawTimelineItem[] = [];

  for (const v of sortedVersions) {
    raw.push({
      id: `doc-${v.id}`,
      kind: "doc_edit",
      priority: 0,
      timestamp: v.createdAt,
      version: v,
    });
  }

  for (const issue of sortedIssues) {
    raw.push({
      id: `issue-open-${issue.id}`,
      kind: "issue_opened",
      priority: 1,
      timestamp: issue.createdAt,
      issue,
    });

    const comments = [...(issue.comments ?? [])].sort(
      (a, b) => a.createdAt - b.createdAt,
    );

    let mergedCloseCommentId: string | null = null;
    if (
      includeComments &&
      issue.status !== "open" &&
      issue.closedAt != null &&
      comments.length > 0
    ) {
      const last = comments[comments.length - 1];
      if (Math.abs(last.createdAt - issue.closedAt) <= CLOSE_COMMENT_MERGE_WINDOW_MS) {
        mergedCloseCommentId = last.id;
      }
    }

    if (includeComments) {
      for (const c of comments) {
        raw.push({
          id: `comment-${c.id}`,
          kind: "comment",
          priority: 2,
          timestamp: c.createdAt,
          issue,
          comment: c,
          closesIssue: c.id === mergedCloseCommentId,
        });
      }
    }

    if (
      issue.status !== "open" &&
      issue.closedAt != null &&
      mergedCloseCommentId == null
    ) {
      raw.push({
        id: `issue-close-${issue.id}`,
        kind: "issue_closed",
        priority: 3,
        timestamp: issue.closedAt,
        issue,
      });
    }
  }

  raw.sort((a, b) => {
    if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.id.localeCompare(b.id);
  });

  const introDurationSec = Number((2.4 * mult).toFixed(2));
  const outroDurationSec = Number((2.6 * mult).toFixed(2));

  let currentDocVersion = sortedVersions[0]?.version ?? 0;
  let currentDocContent = "";
  let prevDocContent: string | null = null;
  const openMap = new Map<number, MovieActiveIssue>();
  let closedCount = 0;
  let commentCount = 0;
  let cursorSec = introDurationSec;

  const events: MovieEvent[] = [];

  for (let idx = 0; idx < raw.length; idx++) {
    const item = raw[idx];

    if (item.kind === "doc_edit" && item.version) {
      const v = item.version;
      const { lines, stats } = buildDiffForVersion(prevDocContent, v.content);
      prevDocContent = v.content;
      currentDocContent = v.content;
      currentDocVersion = v.version;

      const { label: actor, isClaire } = formatMovieActor(
        v.author,
        project.ownerEmail,
      );
      const isInitial = v.version === 1;
      const headline =
        v.reason?.trim() ||
        v.commitMessage?.trim() ||
        (isInitial ? "Initial project declaration" : `Updated document to v${v.version}`);
      const subheadline = v.issueNumber
        ? `Merged from issue #${v.issueNumber}`
        : isInitial
          ? "Created project document"
          : `Document revision v${v.version}`;
      const changedLines = stats.added + stats.removed;
      const baseDur = isInitial
        ? 3.1
        : Math.min(4.1, 3.0 + Math.min(changedLines, 16) * 0.065);
      const durationSec = Number((baseDur * mult).toFixed(2));

      events.push({
        id: item.id,
        index: idx,
        kind: "doc_edit",
        timestamp: item.timestamp,
        actor,
        isClaire,
        headline,
        subheadline,
        excerpt: "",
        badge: isInitial ? "DOC CREATED · v1" : `DOC EDIT · v${v.version}`,
        actionTag: isInitial ? "DOC CREATED" : "DOC UPDATED",
        issueTagLabel: v.issueNumber ? `#${v.issueNumber}` : null,
        assigneeLabel: null,
        tone: "positive",
        docVersion: currentDocVersion,
        docContent: currentDocContent,
        diffLines: lines,
        diffStats: stats,
        issueNumber: v.issueNumber,
        closesIssue: false,
        openIssues: Array.from(openMap.values()),
        closedCount,
        commentCount,
        startSec: Number(cursorSec.toFixed(2)),
        durationSec,
      });
      cursorSec += durationSec;
    } else if (item.kind === "issue_opened" && item.issue) {
      const issue = item.issue;
      openMap.set(issue.number, {
        number: issue.number,
        title: issue.title,
        kind: issue.kind,
        status: "open",
      });
      const assignee = formatMovieActor(issue.assigneeLabel, project.ownerEmail);
      const { badge, tone } = getIssueBadge(issue, "ISSUE OPENED");
      const resolvedTag = resolveIssueTag(issue);
      const diff =
        issue.proposedDocEdit && currentDocContent
          ? buildDiffForVersion(currentDocContent, issue.proposedDocEdit)
          : null;
      const excerpt = stripMarkdownForMovie(issue.body, 360);
      const baseDur = diff ? 3.8 : excerpt.length > 160 ? 3.6 : 3.0;
      const durationSec = Number((baseDur * mult).toFixed(2));

      events.push({
        id: item.id,
        index: idx,
        kind: "issue_opened",
        timestamp: item.timestamp,
        actor: "Claire",
        isClaire: true,
        headline: issue.title,
        subheadline: `Assigned to ${assignee.label}${diff ? " · includes proposed doc edit" : ""}`,
        excerpt,
        badge,
        actionTag: "ISSUE OPENED",
        issueTagLabel: resolvedTag?.label ?? null,
        assigneeLabel: assignee.label,
        tone,
        docVersion: currentDocVersion,
        docContent: currentDocContent,
        diffLines: diff ? diff.lines : null,
        diffStats: diff ? diff.stats : null,
        issueNumber: issue.number,
        closesIssue: false,
        openIssues: Array.from(openMap.values()),
        closedCount,
        commentCount,
        startSec: Number(cursorSec.toFixed(2)),
        durationSec,
      });
      cursorSec += durationSec;
    } else if (item.kind === "comment" && item.comment && item.issue) {
      const c = item.comment;
      const issue = item.issue;
      commentCount += 1;

      const closes = Boolean(item.closesIssue);
      if (closes && openMap.has(issue.number)) {
        openMap.delete(issue.number);
        closedCount += 1;
      }

      const { label: actor, isClaire } = formatMovieActor(
        c.author,
        project.ownerEmail,
      );
      const diff =
        c.proposedDocEdit && currentDocContent
          ? buildDiffForVersion(currentDocContent, c.proposedDocEdit)
          : null;
      const excerpt = stripMarkdownForMovie(c.body, diff ? 210 : 380);
      const isShort = excerpt.length < 70 && !diff && !closes;
      const baseDur = diff
        ? 3.6
        : closes
          ? 3.1
          : isShort
            ? 2.35
            : excerpt.length > 180
              ? 3.45
              : 2.95;
      const durationSec = Number((baseDur * mult).toFixed(2));

      const badge = closes
        ? issue.status === "overridden"
          ? `OVERRIDDEN · #${issue.number}`
          : `RESOLVED · #${issue.number}`
        : diff
          ? `PROPOSED DIFF · #${issue.number}`
          : `COMMENT · #${issue.number}`;

      const actionTag = closes
        ? issue.status === "overridden"
          ? "ISSUE OVERRIDDEN"
          : "ISSUE CLOSED"
        : diff
          ? "PROPOSED DOC EDIT"
          : "COMMENT ADDED";

      events.push({
        id: item.id,
        index: idx,
        kind: "comment",
        timestamp: item.timestamp,
        actor,
        isClaire,
        headline: `#${issue.number} ${issue.title}`,
        subheadline: closes
          ? `${actor} closed issue #${issue.number}`
          : diff
            ? `${actor} proposed a document update`
            : `${actor} commented`,
        excerpt,
        badge,
        actionTag,
        issueTagLabel: resolveIssueTag(issue)?.label ?? null,
        assigneeLabel: null,
        tone: closes ? "positive" : "neutral",
        docVersion: currentDocVersion,
        docContent: currentDocContent,
        diffLines: diff ? diff.lines : null,
        diffStats: diff ? diff.stats : null,
        issueNumber: issue.number,
        closesIssue: closes,
        openIssues: Array.from(openMap.values()),
        closedCount,
        commentCount,
        startSec: Number(cursorSec.toFixed(2)),
        durationSec,
      });
      cursorSec += durationSec;
    } else if (item.kind === "issue_closed" && item.issue) {
      const issue = item.issue;
      if (openMap.has(issue.number)) {
        openMap.delete(issue.number);
        closedCount += 1;
      }
      const durationSec = Number((2.2 * mult).toFixed(2));
      const isOverridden = issue.status === "overridden";

      events.push({
        id: item.id,
        index: idx,
        kind: "issue_closed",
        timestamp: item.timestamp,
        actor: isOverridden ? formatUserHandle(project.ownerEmail) : "Claire",
        isClaire: !isOverridden,
        headline: `#${issue.number} ${issue.title}`,
        subheadline: isOverridden
          ? `Overridden and closed`
          : `Verified and resolved`,
        excerpt: "",
        badge: isOverridden
          ? `OVERRIDDEN · #${issue.number}`
          : `RESOLVED · #${issue.number}`,
        actionTag: isOverridden ? "ISSUE OVERRIDDEN" : "ISSUE CLOSED",
        issueTagLabel: resolveIssueTag(issue)?.label ?? null,
        assigneeLabel: null,
        tone: "positive",
        docVersion: currentDocVersion,
        docContent: currentDocContent,
        diffLines: null,
        diffStats: null,
        issueNumber: issue.number,
        closesIssue: true,
        openIssues: Array.from(openMap.values()),
        closedCount,
        commentCount,
        startSec: Number(cursorSec.toFixed(2)),
        durationSec,
      });
      cursorSec += durationSec;
    }
  }

  const totalDurationSec = Number((cursorSec + outroDurationSec).toFixed(2));
  const firstTimestamp = events[0]?.timestamp ?? project.createdAt;
  const lastTimestamp = events[events.length - 1]?.timestamp ?? project.createdAt;

  return {
    projectName: project.name,
    projectSlug: project.slug,
    mode: "full",
    subtitle: null,
    events,
    introDurationSec,
    outroDurationSec,
    totalDurationSec,
    stats: {
      docEdits: sortedVersions.length,
      issuesOpened: sortedIssues.length,
      issuesClosed: sortedIssues.filter((i) => i.status !== "open").length,
      openIssuesEnd: sortedIssues.filter((i) => i.status === "open").length,
      comments: includeComments
        ? commentCount
        : sortedIssues.reduce((acc, i) => acc + (i.comments?.length ?? 0), 0),
      latestVersion: sortedVersions[sortedVersions.length - 1]?.version ?? 0,
      firstTimestamp,
      lastTimestamp,
    },
  };
};

export interface BuildHighlightMovieTimelineInput {
  project: Pick<Project, "name" | "slug" | "ownerEmail" | "createdAt">;
  versions: DocVersion[];
  issues: Issue[];
  highlights: ProjectMovieHighlights;
  speed?: MovieSpeed;
}

const isMetricToneAlert = (metric: MovieHighlightMetric | null | undefined): boolean => {
  if (!metric?.delta) return false;
  const trimmed = metric.delta.trim();
  const isNeg = trimmed.startsWith("-") || trimmed.startsWith("−");
  const isPos = trimmed.startsWith("+");
  if (metric.goodDirection === "down") {
    return isPos;
  }
  return isNeg;
};

const buildHighlightEvents = (input: {
  beats: MovieHighlightBeat[];
  ownerEmailOrHandle: string;
  latestVersion: number;
  closedCount: number;
  commentCount: number;
  resolveDiff: (docVersion: number) => PublicMovieDiffEntry | null;
  mult: number;
  introDurationSec: number;
}): { events: MovieEvent[]; cursorSec: number } => {
  const {
    beats,
    ownerEmailOrHandle,
    latestVersion,
    closedCount,
    commentCount,
    resolveDiff,
    mult,
    introDurationSec,
  } = input;
  let cursorSec = introDurationSec;

  const events: MovieEvent[] = beats.map((beat, idx) => {
    const actorInfo = beat.actor
      ? formatMovieActor(beat.actor, ownerEmailOrHandle)
      : beat.kind === "directive"
        ? { label: formatUserHandle(ownerEmailOrHandle), isClaire: false }
        : { label: "Claire", isClaire: true };

    let diffLines: MovieDiffLine[] | null = null;
    let diffStats: { added: number; removed: number } | null = null;
    if (beat.docVersion != null) {
      const built = resolveDiff(beat.docVersion);
      if (built && built.lines.length > 0) {
        diffLines = built.lines;
        diffStats = built.stats;
      }
    }

    const defaultActionTag =
      beat.kind === "directive"
        ? "OWNER DIRECTIVE"
        : beat.kind === "swarm"
          ? beat.threads && beat.threads.length > 1
            ? `${beat.threads.length} PARALLEL THREADS`
            : "PARALLEL WORK"
          : beat.kind === "metric"
            ? isMetricToneAlert(beat.metric)
              ? "METRIC SHIFT"
              : "METRIC IMPROVED"
            : beat.kind === "pivot"
              ? "SPEC PIVOT"
              : beat.kind === "time_jump"
                ? "TIME JUMP"
                : "SHIPPED";

    const actionTag = (beat.badge || defaultActionTag).toUpperCase();
    const tone: "neutral" | "positive" | "alert" =
      beat.kind === "metric"
        ? isMetricToneAlert(beat.metric)
          ? "alert"
          : "positive"
        : beat.kind === "shipped"
          ? "positive"
          : "neutral";

    const textLen = beat.headline.length + beat.tldr.length;
    const baseDur =
      beat.kind === "time_jump"
        ? 2.2
        : beat.kind === "metric"
          ? 4.4
          : beat.kind === "swarm"
            ? 4.3
            : diffLines
              ? 4.3
              : Math.min(4.6, Math.max(3.4, 2.7 + textLen * 0.0085));
    const durationSec = Number((baseDur * mult).toFixed(2));
    const startSec = Number(cursorSec.toFixed(2));
    cursorSec += durationSec;

    const issueNums = beat.issueNumbers ?? null;
    const mappedKind: MovieEventKind =
      beat.kind === "pivot" && diffLines
        ? "doc_edit"
        : beat.kind === "shipped" || beat.kind === "metric"
          ? "issue_closed"
          : beat.kind === "swarm"
            ? "issue_opened"
            : "comment";

    return {
      id: beat.id,
      index: idx,
      kind: mappedKind,
      storyKind: beat.kind,
      timestamp: beat.timestamp,
      dateLabel: beat.dateLabel ?? null,
      actor: actorInfo.label,
      isClaire: actorInfo.isClaire,
      headline: beat.headline,
      subheadline: null,
      excerpt: beat.tldr,
      badge: actionTag,
      actionTag,
      issueTagLabel: null,
      assigneeLabel: null,
      tone,
      docVersion: beat.docVersion ?? latestVersion,
      docContent: "",
      diffLines,
      diffStats,
      issueNumber: issueNums && issueNums.length === 1 ? issueNums[0] : null,
      issueNumbers: issueNums,
      closesIssue: beat.kind === "shipped" || beat.kind === "metric",
      metricCard: beat.metric ?? null,
      threads: beat.threads ?? null,
      openIssues: [],
      closedCount,
      commentCount,
      startSec,
      durationSec,
    };
  });

  return { events, cursorSec };
};

export const buildHighlightMovieTimeline = (
  input: BuildHighlightMovieTimelineInput,
): MovieTimeline => {
  const { project, versions, issues, highlights, speed = "normal" } = input;
  const mult = SPEED_MULTIPLIER[speed] ?? 1.0;

  const sortedVersions = [...versions].sort((a, b) => a.version - b.version);
  const versionByNum = new Map(sortedVersions.map((v) => [v.version, v]));
  const totalComments = issues.reduce(
    (acc, i) => acc + (i.comments?.length ?? 0),
    0,
  );
  const closedCount = issues.filter((i) => i.status !== "open").length;
  const latestVersion = sortedVersions[sortedVersions.length - 1]?.version ?? 0;

  const introDurationSec = Number((2.5 * mult).toFixed(2));
  const outroDurationSec = Number((2.6 * mult).toFixed(2));

  const { events, cursorSec } = buildHighlightEvents({
    beats: highlights.beats,
    ownerEmailOrHandle: project.ownerEmail,
    latestVersion,
    closedCount,
    commentCount: totalComments,
    resolveDiff: (docVersion) => {
      const targetVer = versionByNum.get(docVersion);
      if (!targetVer) return null;
      const prevVer =
        sortedVersions.find((v) => v.version === targetVer.version - 1) ?? null;
      return buildDiffForVersion(
        prevVer ? prevVer.content : null,
        targetVer.content,
      );
    },
    mult,
    introDurationSec,
  });

  const totalDurationSec = Number((cursorSec + outroDurationSec).toFixed(2));
  const beatTimestamps = events
    .map((e) => e.timestamp)
    .filter((t) => Number.isFinite(t) && t > 0);
  const firstBeatTs =
    beatTimestamps.length > 0 ? Math.min(...beatTimestamps) : null;
  const lastBeatTs =
    beatTimestamps.length > 0 ? Math.max(...beatTimestamps) : null;
  const firstCandidates = [
    sortedVersions[0]?.createdAt,
    firstBeatTs,
    project.createdAt,
  ].filter((t): t is number => typeof t === "number" && Number.isFinite(t) && t > 0);
  const lastCandidates = [
    lastBeatTs,
    sortedVersions[sortedVersions.length - 1]?.createdAt,
    project.createdAt,
  ].filter((t): t is number => typeof t === "number" && Number.isFinite(t) && t > 0);
  const firstTimestamp =
    firstCandidates.length > 0 ? Math.min(...firstCandidates) : project.createdAt;
  const lastTimestamp =
    lastCandidates.length > 0 ? Math.max(...lastCandidates) : firstTimestamp;

  return {
    projectName: project.name,
    projectSlug: project.slug,
    mode: "highlights",
    subtitle: highlights.subtitle,
    events,
    introDurationSec,
    outroDurationSec,
    totalDurationSec,
    stats: {
      docEdits: sortedVersions.length,
      issuesOpened: issues.length,
      issuesClosed: closedCount,
      openIssuesEnd: issues.filter((i) => i.status === "open").length,
      comments: totalComments,
      latestVersion,
      firstTimestamp,
      lastTimestamp,
    },
  };
};

export const buildPublicHighlightMovieTimeline = (
  payload: PublicMoviePayload,
  speed: MovieSpeed = "normal",
): MovieTimeline => {
  const mult = SPEED_MULTIPLIER[speed] ?? 1.0;
  const introDurationSec = Number((2.5 * mult).toFixed(2));
  const outroDurationSec = Number((2.6 * mult).toFixed(2));

  const { events, cursorSec } = buildHighlightEvents({
    beats: payload.highlights.beats,
    ownerEmailOrHandle: payload.ownerHandle,
    latestVersion: payload.stats.latestVersion,
    closedCount: payload.stats.issuesClosed,
    commentCount: payload.stats.comments,
    resolveDiff: (docVersion) => payload.pivotDiffs[docVersion] ?? null,
    mult,
    introDurationSec,
  });

  const totalDurationSec = Number((cursorSec + outroDurationSec).toFixed(2));
  return {
    projectName: payload.projectName,
    projectSlug: payload.projectSlug,
    mode: "highlights",
    subtitle: payload.highlights.subtitle,
    events,
    introDurationSec,
    outroDurationSec,
    totalDurationSec,
    stats: payload.stats,
  };
};

export const findEventAtTime = (
  timeline: MovieTimeline,
  timeSec: number,
):
  | { phase: "intro"; progress: number }
  | { phase: "event"; event: MovieEvent; localSec: number; progress: number }
  | { phase: "outro"; progress: number } => {
  const t = Math.max(0, Math.min(timeSec, timeline.totalDurationSec));
  const outroStart = timeline.totalDurationSec - timeline.outroDurationSec;
  if (t < timeline.introDurationSec) {
    return {
      phase: "intro",
      progress:
        timeline.introDurationSec > 0
          ? Math.min(1, t / timeline.introDurationSec)
          : 1,
    };
  }

  if (t >= outroStart || timeline.events.length === 0) {
    return {
      phase: "outro",
      progress:
        timeline.outroDurationSec > 0
          ? Math.min(1, (t - outroStart) / timeline.outroDurationSec)
          : 1,
    };
  }

  // Binary search for current event
  let lo = 0;
  let hi = timeline.events.length - 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi + 1) / 2);
    if (timeline.events[mid].startSec <= t) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  const event = timeline.events[lo];
  const localSec = Math.max(0, t - event.startSec);
  const progress =
    event.durationSec > 0 ? Math.min(1, localSec / event.durationSec) : 1;
  return { phase: "event", event, localSec, progress };
};
