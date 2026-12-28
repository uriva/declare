import { describe, expect, it } from "vitest";
import type {
  LedgerEvent,
  MovieHighlightBeat,
  ProjectMovieHighlights,
} from "../src/types";
import {
  formatHighlightBadge,
  mapEventsToMovieHighlights,
} from "../src/lib/logHighlights";
import {
  resolveBeatTone,
  resolveHighlightKindTone,
} from "../src/lib/highlightsFeed";

const makeEvent = (overrides: Partial<LedgerEvent> & { id: string }): LedgerEvent => ({
  projectId: "prj_1",
  timestamp: 1_700_000_000_000,
  actor: "claire",
  action: "issue.opened",
  summary: "Opened issue",
  targetType: "issue",
  targetId: "iss_1",
  causeEventId: null,
  metadata: null,
  ...overrides,
});

const makeBeat = (
  overrides: Partial<MovieHighlightBeat> & { id: string },
): MovieHighlightBeat => ({
  kind: "shipped",
  timestamp: 1_700_000_000_000,
  headline: "Shipped checkout fix",
  tldr: "Fixed the broken checkout link so paying upgrades go through.",
  ...overrides,
});

describe("logHighlights", () => {
  it("matches explicit eventIds directly", () => {
    const events = [
      makeEvent({ id: "evt_1", action: "doc.committed", summary: "Saved doc@v2" }),
      makeEvent({ id: "evt_2", action: "issue.closed", summary: "Closed #4" }),
      makeEvent({ id: "evt_3", action: "claire.finished", summary: "Done" }),
    ];
    const beat = makeBeat({
      id: "hl_1",
      eventIds: ["evt_2"],
      headline: "Checkout fixed",
    });
    const cuts: ProjectMovieHighlights[] = [
      {
        id: "cut_1",
        projectId: "prj_1",
        subtitle: "Turnaround",
        beats: [beat],
        generatedAt: 1_700_000_100_000,
        sourceVersion: 2,
        sourceEventCount: 3,
      },
    ];

    const map = mapEventsToMovieHighlights(events, cuts);
    expect(map.size).toBe(1);
    expect(map.get("evt_2")?.[0].headline).toBe("Checkout fixed");
    expect(map.has("evt_1")).toBe(false);
  });

  it("falls back to docVersion and issueNumbers when eventIds are omitted", () => {
    const events = [
      makeEvent({
        id: "evt_doc4",
        action: "doc.committed",
        actor: "owner@example.com",
        summary: "Saved doc@v4",
        metadata: { version: 4 },
        timestamp: 1_000,
      }),
      makeEvent({
        id: "evt_i5_open",
        action: "issue.opened",
        summary: "Opened #5",
        metadata: { number: 5 },
        timestamp: 2_000,
      }),
      makeEvent({
        id: "evt_i5_close",
        action: "issue.closed",
        summary: "Closed #5",
        metadata: { issueNumber: 5 },
        timestamp: 3_000,
      }),
    ];

    const cuts: ProjectMovieHighlights[] = [
      {
        id: "cut_latest",
        projectId: "prj_1",
        subtitle: "Story",
        generatedAt: 5_000,
        sourceVersion: 4,
        sourceEventCount: 3,
        beats: [
          makeBeat({
            id: "hl_pivot",
            kind: "pivot",
            docVersion: 4,
            issueNumbers: [5],
            eventIds: null,
            headline: "Focused on Berlin first",
            timestamp: 1_000,
          }),
          makeBeat({
            id: "hl_shipped",
            kind: "shipped",
            issueNumbers: [5],
            eventIds: null,
            headline: "Shipped Berlin landing page",
            timestamp: 3_000,
          }),
          makeBeat({
            id: "hl_jump",
            kind: "time_jump",
            headline: "Two weeks later",
            timestamp: 4_000,
          }),
        ],
      },
    ];

    const map = mapEventsToMovieHighlights(events, cuts);
    expect(map.get("evt_doc4")?.[0].id).toBe("hl_pivot");
    // Shipped beat should pick issue.closed over issue.opened
    expect(map.get("evt_i5_close")?.[0].id).toBe("hl_shipped");
    expect(map.has("evt_i5_open")).toBe(false);
  });

  it("uses only the latest movie highlight cut", () => {
    const events = [
      makeEvent({ id: "evt_old" }),
      makeEvent({ id: "evt_new" }),
    ];
    const cuts: ProjectMovieHighlights[] = [
      {
        id: "cut_new",
        projectId: "prj_1",
        subtitle: null,
        generatedAt: 2_000,
        sourceVersion: 2,
        sourceEventCount: 2,
        beats: [makeBeat({ id: "hl_new", eventIds: ["evt_new"] })],
      },
      {
        id: "cut_old",
        projectId: "prj_1",
        subtitle: null,
        generatedAt: 1_000,
        sourceVersion: 1,
        sourceEventCount: 1,
        beats: [makeBeat({ id: "hl_old", eventIds: ["evt_old"] })],
      },
    ];

    const map = mapEventsToMovieHighlights(events, cuts);
    expect(map.has("evt_new")).toBe(true);
    expect(map.has("evt_old")).toBe(false);
  });

  it("formats highlight badges cleanly with fallback defaults", () => {
    expect(
      formatHighlightBadge(makeBeat({ id: "1", kind: "pivot", badge: "SPEC PIVOT" })),
    ).toBe("SPEC PIVOT");
    expect(formatHighlightBadge(makeBeat({ id: "2", kind: "swarm", badge: null }))).toBe(
      "Parallel work",
    );
    expect(formatHighlightBadge(makeBeat({ id: "3", kind: "metric" }))).toBe(
      "Metric",
    );
  });

  it("resolves positive, alert, and neutral highlight tones consistently", () => {
    expect(resolveHighlightKindTone("highlight")).toBe("positive");
    expect(resolveHighlightKindTone("lowlight")).toBe("alert");
    expect(resolveHighlightKindTone("update")).toBe("neutral");
    expect(resolveHighlightKindTone("fix")).toBe("neutral");
    expect(resolveHighlightKindTone("milestone")).toBe("neutral");
    expect(resolveHighlightKindTone("campaign")).toBe("neutral");
    expect(resolveHighlightKindTone("thesis")).toBe("neutral");
    expect(resolveHighlightKindTone("change")).toBe("neutral");

    expect(resolveBeatTone(makeBeat({ id: "1", kind: "shipped" }))).toBe(
      "neutral",
    );
    expect(
      resolveBeatTone(makeBeat({ id: "1b", kind: "shipped", tone: "positive" })),
    ).toBe("positive");
    expect(resolveBeatTone(makeBeat({ id: "2", kind: "pivot" }))).toBe(
      "neutral",
    );
    expect(
      resolveBeatTone(
        makeBeat({ id: "3", kind: "shipped", tone: "alert" }),
      ),
    ).toBe("alert");
    expect(
      resolveBeatTone(
        makeBeat({
          id: "4",
          kind: "metric",
          metric: { label: "MRR", after: "$200", delta: "-15%", goodDirection: "up" },
        }),
      ),
    ).toBe("alert");
    expect(
      resolveBeatTone(
        makeBeat({
          id: "5",
          kind: "metric",
          metric: { label: "Errors", after: "2", delta: "-40%", goodDirection: "down" },
        }),
      ),
    ).toBe("positive");
  });
});
