import { describe, expect, it } from "vitest";
import type { DocVersion, Issue } from "../src/types";
import {
  buildHighlightMovieTimeline,
  buildMovieTimeline,
  buildPublicHighlightMovieTimeline,
  findEventAtTime,
  formatMovieActor,
  stripMarkdownForMovie,
} from "../src/lib/movieTimeline";
import { sanitizeMovieHighlightBeats } from "../worker/lib/store";

const project = {
  name: "acme-app",
  slug: "acme-app",
  ownerEmail: "owner@example.com",
  createdAt: 1_700_000_000_000,
};

const versions: DocVersion[] = [
  {
    id: "ver_2",
    projectId: "prj_1",
    version: 2,
    content: "# acme-app\n\nWin Berlin first.\nStay under $500/mo.",
    commitMessage: "Add Berlin focus and budget constraint",
    author: "claire",
    reason: "Clarified city focus and spend cap",
    issueNumber: 1,
    createdAt: 1_700_000_300_000,
  },
  {
    id: "ver_1",
    projectId: "prj_1",
    version: 1,
    content: "# acme-app\n\nGrow globally.",
    commitMessage: "Initial declaration",
    author: "owner",
    reason: null,
    issueNumber: null,
    createdAt: 1_700_000_000_000,
  },
];

const issues: Issue[] = [
  {
    id: "iss_1",
    projectId: "prj_1",
    number: 1,
    title: "Goal is too broad — pick one city first",
    body: "Please narrow down from global growth.\n\nreceipt: internal-123",
    kind: "goal_too_far",
    status: "closed",
    assigneeType: "human",
    assigneeLabel: "owner@example.com",
    workerBotId: null,
    workerConversationsLink: null,
    parentIssueId: null,
    docExcerpt: null,
    proposedDocEdit: null,
    closureReceipt: "doc@v2",
    lastCheckedAt: null,
    nextWakeAt: null,
    createdAt: 1_700_000_100_000,
    updatedAt: 1_700_000_310_000,
    closedAt: 1_700_000_310_000,
    comments: [
      {
        id: "cmt_1",
        issueId: "iss_1",
        projectId: "prj_1",
        author: "owner@example.com",
        body: "Let's win Berlin first and cap spend at $500/mo.",
        receipt: null,
        proposedDocEdit: null,
        createdAt: 1_700_000_200_000,
      },
      {
        id: "cmt_2",
        issueId: "iss_1",
        projectId: "prj_1",
        author: "claire",
        body: "May I update the main document with Berlin and the $500/mo cap?",
        receipt: null,
        proposedDocEdit: "# acme-app\n\nWin Berlin first.\nStay under $500/mo.",
        createdAt: 1_700_000_250_000,
      },
      {
        id: "cmt_3",
        issueId: "iss_1",
        projectId: "prj_1",
        author: "claire",
        body: "Merged into doc@v2. Closing this issue.",
        receipt: "doc@v2",
        proposedDocEdit: null,
        createdAt: 1_700_000_310_000,
      },
    ],
  },
  {
    id: "iss_2",
    projectId: "prj_1",
    number: 2,
    title: "Monthly spend exceeded $500",
    body: "Meta Ads spent $540.",
    kind: "rule_violation",
    status: "open",
    assigneeType: "human",
    assigneeLabel: "owner@example.com",
    workerBotId: null,
    workerConversationsLink: null,
    parentIssueId: null,
    docExcerpt: null,
    proposedDocEdit: null,
    closureReceipt: null,
    lastCheckedAt: null,
    nextWakeAt: null,
    createdAt: 1_700_000_400_000,
    updatedAt: 1_700_000_400_000,
    closedAt: null,
    comments: [],
  },
];

describe("movieTimeline", () => {
  it("interleaves doc edits, issues, and comments chronologically and merges closing comments", () => {
    const timeline = buildMovieTimeline({
      project,
      versions,
      issues,
      includeComments: true,
      speed: "normal",
    });

    expect(timeline.events.map((e) => `${e.kind}:${e.badge}`)).toEqual([
      "doc_edit:DOC CREATED · v1",
      "issue_opened:ISSUE OPENED · #1",
      "comment:COMMENT · #1",
      "comment:PROPOSED DIFF · #1",
      "doc_edit:DOC EDIT · v2",
      "comment:RESOLVED · #1",
      "issue_opened:CONSTRAINT VIOLATION · #2",
    ]);

    // First doc edit normalizes legacy "owner" to owner handle
    expect(timeline.events[0].actor).toBe("owner");
    expect(timeline.events[0].docVersion).toBe(1);

    // Issue #1 opened: no cosmetic "goal_too_far" tag, strips internal receipt line
    expect(timeline.events[1].tone).toBe("neutral");
    expect(timeline.events[1].excerpt).not.toContain("receipt:");
    expect(timeline.events[1].openIssues).toHaveLength(1);

    // Proposed diff comment computes compact diff against current doc@v1
    expect(timeline.events[3].diffLines).not.toBeNull();
    expect(timeline.events[3].diffStats?.added).toBeGreaterThan(0);

    // Doc edit v2 tracks linked issue #1 and exact diff stats
    expect(timeline.events[4].docVersion).toBe(2);
    expect(timeline.events[4].subheadline).toBe("Merged from issue #1");
    expect(timeline.events[4].diffStats).toEqual({ added: 2, removed: 1 });

    // Closing comment merged with closedAt decrements openIssues and increments closedCount
    expect(timeline.events[5].closesIssue).toBe(true);
    expect(timeline.events[5].openIssues).toHaveLength(0);
    expect(timeline.events[5].closedCount).toBe(1);

    // Constraint violation gets alert tone & badge
    expect(timeline.events[6].tone).toBe("alert");
    expect(timeline.events[6].badge).toBe("CONSTRAINT VIOLATION · #2");
    expect(timeline.events[6].openIssues).toHaveLength(1);
  });

  it("emits standalone issue_closed frames when comments are excluded", () => {
    const timeline = buildMovieTimeline({
      project,
      versions,
      issues,
      includeComments: false,
      speed: "fast",
    });

    expect(timeline.events.map((e) => e.kind)).toEqual([
      "doc_edit",
      "issue_opened",
      "doc_edit",
      "issue_closed",
      "issue_opened",
    ]);
    expect(timeline.events[3].badge).toBe("RESOLVED · #1");
    expect(timeline.events[3].openIssues).toHaveLength(0);
    expect(timeline.events[3].closedCount).toBe(1);
  });

  it("scales duration by speed and resolves frames cleanly via findEventAtTime", () => {
    const fast = buildMovieTimeline({ project, versions, issues, speed: "fast" });
    const normal = buildMovieTimeline({ project, versions, issues, speed: "normal" });
    const slow = buildMovieTimeline({ project, versions, issues, speed: "slow" });

    expect(fast.totalDurationSec).toBeLessThan(normal.totalDurationSec);
    expect(normal.totalDurationSec).toBeLessThan(slow.totalDurationSec);

    expect(findEventAtTime(normal, 0).phase).toBe("intro");
    const firstEv = normal.events[0];
    const mid = findEventAtTime(normal, firstEv.startSec + 0.5);
    expect(mid.phase).toBe("event");
    if (mid.phase === "event") {
      expect(mid.event.id).toBe(firstEv.id);
    }

    const end = findEventAtTime(normal, normal.totalDurationSec - 0.1);
    expect(end.phase).toBe("outro");
  });

  it("formats actors cleanly without leaking email domains or 'human'", () => {
    expect(formatMovieActor("owner", "owner@example.com")).toEqual({
      label: "owner",
      isClaire: false,
    });
    expect(formatMovieActor("human", "owner@example.com")).toEqual({
      label: "owner",
      isClaire: false,
    });
    expect(formatMovieActor("claire", "owner@example.com")).toEqual({
      label: "Claire",
      isClaire: true,
    });
    expect(formatMovieActor("bot:audit", "owner@example.com")).toEqual({
      label: "Claire",
      isClaire: true,
    });
    expect(formatMovieActor("alex@example.com", "owner@example.com")).toEqual({
      label: "alex",
      isClaire: false,
    });
  });

  it("strips markdown noise and internal receipt lines for readable subtitles", () => {
    const cleaned = stripMarkdownForMovie(
      "## Summary\nCheck [PostHog](https://us.posthog.com) and [[Constraints]].\n\nreceipt: secret-abc\n```ts\nconst x = 1;\n```",
    );
    expect(cleaned).toContain("Summary");
    expect(cleaned).toContain("PostHog");
    expect(cleaned).toContain("Constraints");
    expect(cleaned).not.toContain("https://");
    expect(cleaned).not.toContain("receipt:");
    expect(cleaned).toContain("[code]");
  });

  it("sanitizes Claire-curated highlight beats and builds a Highlight Story timeline with diffs and metric polarity", () => {
    const beats = sanitizeMovieHighlightBeats(
      [
        {
          kind: "directive",
          timestamp: 1_700_000_000_000,
          dateLabel: "Nov 8",
          actor: "owner@example.com",
          headline: "Uri narrowed focus to Berlin first",
          tldr: "Instead of chasing every city, the team focused all growth on Berlin.",
          eventIds: ["evt_1"],
        },
        {
          kind: "swarm",
          timestamp: 1_700_000_500_000,
          dateLabel: "Nov 10",
          headline: "Claire spun up 3 parallel workstreams",
          tldr: "Launched Berlin landing page, weekly updates, and reply-speed fixes together.",
          threads: ["#18 Weekly updates", "#19 Berlin page", "#21 Live errors"],
          issueNumbers: ["#18", 19, 21],
        },
        {
          kind: "pivot",
          timestamp: 1_700_000_800_000,
          headline: "Added $500 monthly spend cap",
          tldr: "Locked in budget guardrails on the main document.",
          docVersion: 2,
        },
        {
          kind: "time_jump",
          timestamp: 1_700_250_000_000,
          dateLabel: "Nov 8 → Dec 6",
          headline: "A month later…",
          tldr: "The parallel shipping wave started moving live Berlin numbers.",
        },
        {
          kind: "metric",
          timestamp: 1_700_300_000_000,
          dateLabel: "Dec 6",
          headline: "WhatsApp reply latency dropped under target",
          tldr: "Median response time fell below the 8-second goal.",
          metric: {
            label: "Median Reply Time",
            before: "14s",
            after: "6.2s",
            delta: "-56%",
            goodDirection: "down",
          },
        },
        {
          // Empty headline should be filtered out cleanly
          kind: "shipped",
          headline: "   ",
          tldr: "Ignored",
        },
      ],
      1_700_000_000_000,
    );

    expect(beats).toHaveLength(5);
    expect(beats[1].issueNumbers).toEqual([18, 19, 21]);
    expect(beats[4].metric?.goodDirection).toBe("down");

    const timeline = buildHighlightMovieTimeline({
      project,
      versions,
      issues,
      highlights: {
        projectId: "prj_1",
        subtitle: "How Berlin focus cut reply time by 56%",
        beats,
        generatedAt: 1_700_300_100_000,
        sourceVersion: 2,
        sourceEventCount: 12,
      },
      speed: "normal",
    });

    expect(timeline.mode).toBe("highlights");
    expect(timeline.subtitle).toBe("How Berlin focus cut reply time by 56%");
    expect(timeline.events).toHaveLength(5);
    // Directive formatted owner cleanly
    expect(timeline.events[0].actor).toBe("owner");
    expect(timeline.events[0].actionTag).toBe("OWNER DIRECTIVE");
    // Swarm carries thread list and automatic count tag
    expect(timeline.events[1].actionTag).toBe("3 PARALLEL THREADS");
    expect(timeline.events[1].threads).toHaveLength(3);
    // Pivot resolves real diff lines from doc v1 -> v2
    expect(timeline.events[2].diffLines?.some((d) => d.type === "add")).toBe(true);
    // Time jump is punchy
    expect(timeline.events[3].storyKind).toBe("time_jump");
    expect(timeline.events[3].durationSec).toBeLessThan(timeline.events[4].durationSec);
    // Lower-is-better metric drop (-56%) is positive tone!
    expect(timeline.events[4].tone).toBe("positive");
    expect(timeline.events[4].actionTag).toBe("METRIC IMPROVED");
    expect(timeline.events[4].metricCard?.after).toBe("6.2s");
  });

  it("builds an identical highlight timeline from a sanitized PublicMoviePayload", () => {
    const timeline = buildPublicHighlightMovieTimeline(
      {
        projectName: "acme-app",
        projectSlug: "acme-app",
        ownerHandle: "uri",
        createdAt: 1_700_000_000_000,
        highlights: {
          subtitle: "Berlin launch story",
          beats: [
            {
              id: "b1",
              kind: "directive",
              timestamp: 1_700_000_100_000,
              dateLabel: "Dec 8",
              actor: "uri",
              headline: "Win Berlin first",
              tldr: "Focused all growth efforts on Berlin.",
            },
            {
              id: "b2",
              kind: "pivot",
              timestamp: 1_700_000_200_000,
              dateLabel: "Dec 9",
              actor: "Claire",
              headline: "Updated main constraints",
              tldr: "Locked in free search and Berlin focus.",
              docVersion: 8,
            },
          ],
          generatedAt: 1_700_000_300_000,
          sourceVersion: 8,
          sourceEventCount: 20,
        },
        pivotDiffs: {
          8: {
            lines: [{ type: "add", text: "Win Berlin first." }],
            stats: { added: 1, removed: 0 },
          },
        },
        stats: {
          docEdits: 8,
          issuesOpened: 10,
          issuesClosed: 7,
          openIssuesEnd: 3,
          comments: 18,
          latestVersion: 8,
          firstTimestamp: 1_700_000_000_000,
          lastTimestamp: 1_700_000_200_000,
        },
      },
      "normal",
    );

    expect(timeline.mode).toBe("highlights");
    expect(timeline.events).toHaveLength(2);
    expect(timeline.events[0].actor).toBe("uri");
    expect(timeline.events[1].kind).toBe("doc_edit");
    expect(timeline.events[1].diffLines).toEqual([
      { type: "add", text: "Win Berlin first." },
    ]);
    expect(timeline.stats.issuesClosed).toBe(7);
  });
});
