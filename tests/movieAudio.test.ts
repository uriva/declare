import { describe, expect, it } from "vitest";
import { buildMovieAudioPlan } from "../src/lib/movieAudio";
import {
  formatEventDateLabel,
  formatMoviePeriod,
  formatMoviePeriodWithSpan,
  formatMovieSpan,
  formatTimelineMarkerDate,
  pickSocialPreviewTimeSec,
  stripTicketNoise,
} from "../src/lib/movieRenderer";
import { buildPublicHighlightMovieTimeline } from "../src/lib/movieTimeline";
import type { PublicMoviePayload } from "../src/types";

const makeSamplePayload = (): PublicMoviePayload => ({
  projectName: "acme-app",
  projectSlug: "acme-app",
  ownerHandle: "uri",
  createdAt: Date.UTC(2026, 11, 6, 10, 0, 0),
  highlights: {
    subtitle: "How Berlin focus cut reply time by 56%",
    beats: [
      {
        id: "b1",
        kind: "directive",
        timestamp: Date.UTC(2026, 11, 6, 12, 0, 0),
        dateLabel: "Dec 6",
        actor: "uri",
        headline: "Win Berlin first",
        tldr: "Focus all early acquisition on Berlin creators and founders.",
      },
      {
        id: "b2",
        kind: "swarm",
        timestamp: Date.UTC(2026, 11, 7, 14, 0, 0),
        dateLabel: "Dec 7",
        actor: "Claire",
        headline: "Launched 3 parallel workstreams",
        tldr: "Dispatched growth, onboarding speed, and landing copy simultaneously.",
        threads: ["Landing page rewrite", "Fast onboarding flow", "Berlin directory"],
      },
      {
        id: "b3",
        kind: "time_jump",
        timestamp: Date.UTC(2026, 11, 9, 9, 0, 0),
        dateLabel: "Dec 7 → Dec 9",
        actor: null,
        headline: "Two days later",
        tldr: "First Berlin cohort finished onboarding.",
      },
      {
        id: "b4",
        kind: "metric",
        timestamp: Date.UTC(2026, 11, 9, 18, 0, 0),
        dateLabel: "Dec 9",
        actor: "Claire",
        headline: "Reply latency cut more than in half",
        tldr: "Median response time dropped after streaming responses went live.",
        metric: {
          label: "Median reply time",
          before: "14.1s",
          after: "6.2s",
          delta: "-56%",
          goodDirection: "down",
        },
      },
      {
        id: "b5",
        kind: "shipped",
        timestamp: Date.UTC(2026, 11, 10, 11, 0, 0),
        dateLabel: "Dec 10",
        actor: "Claire",
        headline: "Berlin launch page live",
        tldr: "Published live Berlin search with zero sign-up wall.",
      },
    ],
    generatedAt: Date.UTC(2026, 11, 10, 12, 0, 0),
    sourceVersion: 14,
    sourceEventCount: 38,
  },
  pivotDiffs: {},
  stats: {
    docEdits: 14,
    issuesOpened: 18,
    issuesClosed: 15,
    openIssuesEnd: 3,
    comments: 42,
    latestVersion: 14,
    firstTimestamp: Date.UTC(2026, 11, 6, 10, 0, 0),
    lastTimestamp: Date.UTC(2026, 11, 10, 11, 0, 0),
  },
});

describe("movieAudio gentle soundtrack planner", () => {
  it("plans deterministic ambient pads, felt piano, soft typing, and story SFX", () => {
    const timeline = buildPublicHighlightMovieTimeline(
      makeSamplePayload(),
      "normal",
    );
    const planA = buildMovieAudioPlan(timeline);
    const planB = buildMovieAudioPlan(timeline);

    expect(planA).toEqual(planB);
    expect(planA.padChords.length).toBeGreaterThanOrEqual(3);
    expect(planA.pianoNotes.length).toBeGreaterThanOrEqual(8);
    expect(planA.typingTaps.length).toBeGreaterThan(20);

    // Every beat produces its expected story-specific harmonic SFX
    const sfxKinds = planA.sfxCues.map((c) => c.kind);
    expect(sfxKinds).toContain("directive");
    expect(sfxKinds).toContain("time_jump");
    expect(sfxKinds).toContain("metric_up");
    expect(sfxKinds).toContain("shipped");
    expect(planA.sfxCues.filter((c) => c.kind === "swarm_pop")).toHaveLength(3);
  });

  it("stops typing taps before each beat's reading hold and skips time jumps", () => {
    const timeline = buildPublicHighlightMovieTimeline(
      makeSamplePayload(),
      "normal",
    );
    const plan = buildMovieAudioPlan(timeline);

    const timeJump = timeline.events.find((e) => e.storyKind === "time_jump")!;
    const tapsDuringJump = plan.typingTaps.filter(
      (t) =>
        t.timeSec >= timeJump.startSec &&
        t.timeSec < timeJump.startSec + timeJump.durationSec,
    );
    expect(tapsDuringJump).toHaveLength(0);

    // On every beat, typing finishes by ~55% so the second half holds in quiet music
    for (const evt of timeline.events) {
      const holdStart = evt.startSec + evt.durationSec * 0.56;
      const holdEnd = evt.startSec + evt.durationSec;
      const tapsDuringHold = plan.typingTaps.filter(
        (t) => t.timeSec >= holdStart && t.timeSec < holdEnd,
      );
      expect(tapsDuringHold).toHaveLength(0);
    }
  });
});

describe("movie time-period, event dates, and social preview frame selection", () => {
  it("formats unambiguous month-name movie periods and spans", () => {
    const dec6 = Date.UTC(2026, 11, 6, 10, 0, 0);
    const dec10 = Date.UTC(2026, 11, 10, 15, 0, 0);
    const dec28Prev = Date.UTC(2025, 11, 28, 12, 0, 0);
    const jan4Next = Date.UTC(2026, 0, 4, 12, 0, 0);

    expect(formatMoviePeriod(dec6, dec10)).toBe("Dec 6 – Dec 10, 2026");
    expect(formatMovieSpan(dec6, dec10)).toBe("5 days");
    expect(formatMoviePeriodWithSpan(dec6, dec10)).toBe(
      "Dec 6 – Dec 10, 2026 · 5 days",
    );
    expect(formatMoviePeriod(dec6, dec6 + 3_600_000)).toBe("Dec 6, 2026");
    expect(formatMoviePeriod(dec28Prev, jan4Next)).toBe(
      "Dec 28, 2025 – Jan 4, 2026",
    );
  });

  it("formats event dates and compact timeline axis markers", () => {
    expect(
      formatEventDateLabel(
        { dateLabel: "Dec 9", timestamp: Date.UTC(2026, 11, 9, 12, 0, 0) },
        false,
      ),
    ).toBe("Dec 9");
    expect(
      formatTimelineMarkerDate(
        { dateLabel: "Dec 7 → Dec 9", timestamp: Date.UTC(2026, 11, 9, 12, 0, 0) },
        false,
      ),
    ).toBe("Dec 9");
  });

  it("picks the positive metric win beat at its crisp reading hold for social previews", () => {
    const timeline = buildPublicHighlightMovieTimeline(
      makeSamplePayload(),
      "normal",
    );
    const metricEvent = timeline.events.find((e) => e.storyKind === "metric")!;
    const picked = pickSocialPreviewTimeSec(timeline);

    expect(picked).toBeGreaterThan(metricEvent.startSec + metricEvent.durationSec * 0.6);
    expect(picked).toBeLessThan(metricEvent.startSec + metricEvent.durationSec * 0.85);
  });

  it("strips ticket, issue, and PR number noise from movie text", () => {
    expect(stripTicketNoise("#18 Weekly updates")).toBe("Weekly updates");
    expect(stripTicketNoise("Shipped Berlin landing page (PR #1008)")).toBe(
      "Shipped Berlin landing page",
    );
    expect(stripTicketNoise("Fixed recurring server errors (#23, #24).")).toBe(
      "Fixed recurring server errors.",
    );
    expect(stripTicketNoise("Berlin weekly active users climb from 1 to 5")).toBe(
      "Berlin weekly active users climb from 1 to 5",
    );
  });
});
