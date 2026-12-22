import type {
  LedgerEvent,
  MovieHighlightBeat,
  ProjectHighlight,
  ProjectMovieHighlights,
} from "../types";
import { projectHighlightToMovieBeat } from "./highlightsFeed";

const ISSUE_EVENT_ACTIONS = new Set([
  "issue.opened",
  "issue.expanded",
  "issue.commented",
  "issue.assigned",
  "issue.closed",
  "issue.reopened",
  "issue.overridden",
]);

const getEventDocVersion = (event: LedgerEvent): number | null => {
  if (event.action !== "doc.committed") return null;
  const raw = event.metadata?.version;
  const num = typeof raw === "number" ? raw : Number(raw);
  return Number.isInteger(num) && num > 0 ? num : null;
};

const getEventIssueNumber = (event: LedgerEvent): number | null => {
  if (!ISSUE_EVENT_ACTIONS.has(event.action)) return null;
  const raw = event.metadata?.issueNumber ?? event.metadata?.number;
  const num = typeof raw === "number" ? raw : Number(raw);
  return Number.isInteger(num) && num > 0 ? num : null;
};

const scoreIssueEventForBeat = (
  event: LedgerEvent,
  beat: MovieHighlightBeat,
): number => {
  let priority = 0;
  if (beat.kind === "shipped" || beat.kind === "metric") {
    if (event.action === "issue.closed" || event.action === "issue.overridden") {
      priority = 3;
    } else if (
      event.action === "issue.commented" ||
      event.action === "issue.assigned"
    ) {
      priority = 2;
    } else {
      priority = 1;
    }
  } else if (beat.kind === "swarm") {
    if (event.action === "issue.opened" || event.action === "issue.expanded") {
      priority = 3;
    } else {
      priority = 1;
    }
  } else if (beat.kind === "directive") {
    const isHuman = event.actor !== "claire" && !event.actor.startsWith("bot:");
    if (isHuman && (event.action === "issue.commented" || event.action === "issue.assigned")) {
      priority = 3;
    } else if (event.action === "issue.opened" || event.action === "issue.expanded") {
      priority = 2;
    } else {
      priority = 1;
    }
  } else {
    priority = 1;
  }
  return priority;
};

export const formatHighlightBadge = (beat: MovieHighlightBeat): string => {
  const raw = beat.badge?.trim();
  if (raw) {
    // Keep concise uppercase/mixed badges clean in the monochrome log UI
    return raw.length <= 24 ? raw : `${raw.slice(0, 23).trimEnd()}…`;
  }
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

/**
 * Maps ledger event IDs to the movie highlight beat(s) from the project's
 * latest curated highlight reel that selected them.
 *
 * Uses explicit `beat.eventIds` first, and gracefully falls back to matching
 * `docVersion` (`doc.committed`) and `issueNumbers` (best matching issue event)
 * so existing saved movie cuts without `eventIds` still highlight cleanly.
 */
export const mapEventsToMovieHighlights = (
  events: LedgerEvent[],
  movieHighlights?: ProjectMovieHighlights[] | null,
): Map<string, MovieHighlightBeat[]> =>
  mapEventsToBeats(events, movieHighlights?.[0]?.beats ?? []);

export const mapEventsToHighlights = (
  events: LedgerEvent[],
  input: {
    movieHighlights?: ProjectMovieHighlights[] | null;
    highlights?: ProjectHighlight[] | null;
  },
): Map<string, MovieHighlightBeat[]> => {
  const combinedBeats: MovieHighlightBeat[] = [
    ...(input.highlights ?? []).map(projectHighlightToMovieBeat),
    ...(input.movieHighlights?.[0]?.beats ?? []),
  ];
  return mapEventsToBeats(events, combinedBeats);
};

const mapEventsToBeats = (
  events: LedgerEvent[],
  beats: MovieHighlightBeat[],
): Map<string, MovieHighlightBeat[]> => {
  const result = new Map<string, MovieHighlightBeat[]>();
  if (beats.length === 0 || events.length === 0) {
    return result;
  }

  const eventById = new Map<string, LedgerEvent>();
  const docEventByVersion = new Map<number, LedgerEvent>();
  const eventsByIssueNumber = new Map<number, LedgerEvent[]>();

  for (const evt of events) {
    eventById.set(evt.id, evt);
    const ver = getEventDocVersion(evt);
    if (ver != null && !docEventByVersion.has(ver)) {
      docEventByVersion.set(ver, evt);
    }
    const issueNum = getEventIssueNumber(evt);
    if (issueNum != null) {
      const list = eventsByIssueNumber.get(issueNum);
      if (list) list.push(evt);
      else eventsByIssueNumber.set(issueNum, [evt]);
    }
  }

  const attach = (eventId: string, beat: MovieHighlightBeat) => {
    const existing = result.get(eventId);
    if (!existing) {
      result.set(eventId, [beat]);
      return;
    }
    if (!existing.some((b) => b.id === beat.id)) {
      existing.push(beat);
    }
  };

  for (const beat of beats) {
    let matchedDirect = false;
    if (Array.isArray(beat.eventIds) && beat.eventIds.length > 0) {
      for (const rawId of beat.eventIds) {
        const id = typeof rawId === "string" ? rawId.trim() : "";
        if (id && eventById.has(id)) {
          attach(id, beat);
          matchedDirect = true;
        }
      }
    }

    if (matchedDirect || beat.kind === "time_jump") {
      continue;
    }

    let matchedDoc = false;
    if (beat.docVersion != null) {
      const docEvt = docEventByVersion.get(beat.docVersion);
      if (docEvt) {
        attach(docEvt.id, beat);
        matchedDoc = true;
      }
    }

    if (
      Array.isArray(beat.issueNumbers) &&
      beat.issueNumbers.length > 0 &&
      (!matchedDoc || beat.kind === "swarm")
    ) {
      for (const num of beat.issueNumbers) {
        const candidates = eventsByIssueNumber.get(num);
        if (!candidates || candidates.length === 0) continue;
        let best = candidates[0];
        let bestPriority = scoreIssueEventForBeat(best, beat);
        let bestDist = Math.abs(best.timestamp - beat.timestamp);
        for (let i = 1; i < candidates.length; i++) {
          const cand = candidates[i];
          const prio = scoreIssueEventForBeat(cand, beat);
          const dist = Math.abs(cand.timestamp - beat.timestamp);
          if (prio > bestPriority || (prio === bestPriority && dist < bestDist)) {
            best = cand;
            bestPriority = prio;
            bestDist = dist;
          }
        }
        attach(best.id, beat);
      }
    }
  }

  return result;
};
