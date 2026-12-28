import { describe, expect, it } from "vitest";
import worker from "../worker/index";
import type { Env } from "../worker/types";
import { sha256Hex } from "../worker/lib/crypto";
import { buildMovieMaterialDigest } from "../worker/lib/store";
import type {
  DocVersion,
  HighlightFeedItem,
  Issue,
  LedgerEvent,
  Project,
  ProjectHighlight,
  ProjectMovieHighlights,
} from "../src/types";
import {
  buildMovieHighlightsFromFeed,
  buildProjectHighlightsFeed,
  formatHighlightTargetLabel,
  groupBucketItemsByProject,
  groupHighlightsByTimeBucket,
  HIGHLIGHT_KINDS,
  resolveHighlightClickTarget,
  sanitizeHighlightInput,
  stripMarkdownToPlainTweet,
} from "../src/lib/highlightsFeed";
import { mapEventsToHighlights } from "../src/lib/logHighlights";
import { buildHighlightMovieTimeline } from "../src/lib/movieTimeline";

const makeProject = (overrides: Partial<Project> = {}): Project => ({
  id: "prj_alpha",
  slug: "alpha-app",
  name: "Alpha App",
  ownerEmail: "owner@example.com",
  status: "active",
  repoSlug: null,
  githubWebhookSecret: "sec_wh",
  claireBotId: null,
  claireChatLink: null,
  claireConversationsLink: null,
  claireViewChatGroupId: null,
  maxOpenIssues: 10,
  maxHumanIssues: 3,
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_500_000,
  ...overrides,
});

const makeVersion = (
  version: number,
  content: string,
  overrides: Partial<DocVersion> = {},
): DocVersion => ({
  id: `doc_v${version}`,
  projectId: "prj_alpha",
  version,
  content,
  commitMessage: `Update v${version}`,
  author: "claire",
  reason: null,
  issueNumber: null,
  createdAt: 1_700_000_000_000 + version * 10_000,
  ...overrides,
});

const makeIssue = (
  number: number,
  overrides: Partial<Issue> = {},
): Issue => ({
  id: `iss_${number}`,
  projectId: "prj_alpha",
  number,
  title: `Issue #${number}`,
  body: "Detailed description",
  kind: "goal_blocker",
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
  createdAt: 1_700_000_050_000 + number * 1000,
  updatedAt: 1_700_000_060_000 + number * 1000,
  closedAt: null,
  comments: [],
  ...overrides,
});

const makeEvent = (overrides: Partial<LedgerEvent> & { id: string }): LedgerEvent => ({
  projectId: "prj_alpha",
  timestamp: 1_700_000_090_000,
  actor: "claire",
  action: "doc.committed",
  summary: "Committed doc",
  targetType: "doc",
  targetId: "doc_1",
  causeEventId: null,
  metadata: null,
  ...overrides,
});

describe("sanitizeHighlightInput", () => {
  it("accepts tweet-length tldr (or body), auto-derives headline, strips Markdown, and preserves metadata", () => {
    for (const kind of HIGHLIGHT_KINDS) {
      const res = sanitizeHighlightInput({
        kind,
        badge: `  ${kind}  badge \n`,
        tldr: `**${kind}**: [Verified report](https://example.com) showed conversion rose cleanly.\nNext step is live.`,
        issueNumber: "#12",
        docVersion: "v4",
        eventIds: ["evt_1", "evt_2", "evt_1"],
        metric: {
          label: "Conversion",
          before: "2.1%",
          after: "4.8%",
          delta: "+2.7pp",
          goodDirection: "up",
        },
        linkUrl: "https://example.com/report",
        linkLabel: "Report",
      });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.value.kind).toBe(kind);
        expect(res.value.tldr).toBe(
          `${kind}: Verified report showed conversion rose cleanly. Next step is live.`,
        );
        expect(res.value.body).toBe(res.value.tldr);
        expect(res.value.title.length).toBeGreaterThan(3);
        expect(res.value.badge).toBe(`${kind} badge`);
        expect(res.value.issueNumber).toBe(12);
        expect(res.value.docVersion).toBe(4);
        expect(res.value.eventIds).toEqual(["evt_1", "evt_2"]);
        expect(res.value.metric?.after).toBe("4.8%");
        expect(res.value.linkUrl).toBe("https://example.com/report");
      }
    }

    const defaultKind = sanitizeHighlightInput({
      tldr: "Shipped checkout cleanup and simplified retry messaging across payment routes.",
    });
    expect(defaultKind.ok).toBe(true);
    if (defaultKind.ok) {
      expect(defaultKind.value.kind).toBe("update");
    }

    const csvEvents = sanitizeHighlightInput({
      tldr: "Launched new paid campaign targeting Berlin search queries with strict spend cap.",
      kind: "campaign",
      eventIds: "evt_a, evt_b , ",
    });
    expect(csvEvents.ok).toBe(true);
    if (csvEvents.ok) {
      expect(csvEvents.value.eventIds).toEqual(["evt_a", "evt_b"]);
    }

    const promotedLongTitle = sanitizeHighlightInput({
      title: "Shipped one-tap checkout fix so international card upgrades clear cleanly",
      kind: "fix",
    });
    expect(promotedLongTitle.ok).toBe(true);
    if (promotedLongTitle.ok) {
      expect(promotedLongTitle.value.tldr).toBe(
        "Shipped one-tap checkout fix so international card upgrades clear cleanly",
      );
    }

    expect(
      stripMarkdownToPlainTweet("- **Shipped** [PR #12](https://github.com/a/b) cleanly\n> Verified"),
    ).toBe("Shipped PR #12 cleanly Verified");
  });

  it("rejects empty/short tl;drs, >280 char tl;drs, invalid kinds, bad metrics, and non-http URLs", () => {
    expect(sanitizeHighlightInput({ tldr: "ab" }).ok).toBe(false);
    expect(sanitizeHighlightInput({ title: "Short stub" }).ok).toBe(false);
    expect(sanitizeHighlightInput({ tldr: "a".repeat(281) }).ok).toBe(false);
    expect(
      sanitizeHighlightInput({
        tldr: "Valid tweet-length highlight describing an important change.",
        kind: "unknown",
      }).ok,
    ).toBe(false);
    expect(
      sanitizeHighlightInput({
        tldr: "Valid tweet-length highlight describing an important change.",
        linkUrl: "javascript:alert(1)",
      }).ok,
    ).toBe(false);
    expect(
      sanitizeHighlightInput({
        tldr: "Valid tweet-length highlight describing an important change.",
        metric: { label: "Signups" },
      }).ok,
    ).toBe(false);
    expect(
      sanitizeHighlightInput({
        tldr: "Valid tweet-length highlight describing an important change.",
        issueNumber: "-5",
      }).ok,
    ).toBe(false);
  });
});

describe("curated buildProjectHighlightsFeed, click targets, and shared movie/log integration", () => {
  const project = makeProject();

  it("stays curated-only, avoids over-deduping across days, syncs 1:1 with movie & log, and resolves deep-link targets", () => {
    const v1 = makeVersion(1, "# Alpha\n\nGrow signups.", {
      commitMessage: "Initial declaration",
      author: "owner@example.com",
      createdAt: 1_700_000_100_000,
    });
    const v2 = makeVersion(2, "# Alpha\n\nGrow paid signups.\nStay under $500/mo.", {
      commitMessage: "Focus on paid signups & cap spend",
      reason: "Narrowed focus from free traffic to paid conversions",
      issueNumber: 1,
      createdAt: 1_700_000_200_000,
    });

    const explicitThesis: ProjectHighlight = {
      id: "hl_thesis",
      projectId: project.id,
      kind: "thesis",
      badge: "Thesis proved",
      title: "Referral shares drive 38% of paid upgrades",
      tldr: "Proved our referral thesis: 38% of paid upgrades this week came directly from shared member links.",
      body: "Proved our referral thesis: 38% of paid upgrades this week came directly from shared member links.",
      author: "claire",
      issueNumber: 3,
      docVersion: null,
      linkUrl: null,
      linkLabel: null,
      eventId: "evt_hl_thesis",
      eventIds: ["evt_issue3_close"],
      metric: null,
      createdAt: 1_700_000_450_000,
    };

    const explicitLaterOnSameIssue: ProjectHighlight = {
      id: "hl_followup",
      projectId: project.id,
      kind: "milestone",
      badge: "Milestone",
      title: "Referral shares doubled weekly upgrades",
      tldr: "Referral traffic doubled weekly paid upgrades across two full cohorts.",
      body: "Referral traffic doubled weekly paid upgrades across two full cohorts.",
      author: "claire",
      issueNumber: 3,
      docVersion: null,
      linkUrl: null,
      linkLabel: null,
      eventId: "evt_hl_followup",
      eventIds: null,
      metric: null,
      createdAt: 1_700_000_450_000 + 24 * 3600_000,
    };

    const closedIssue = makeIssue(2, {
      title: "Routine background cleanup",
      status: "closed",
      closureReceipt: "SECRET_INTERNAL_SHA_999",
      closedAt: 1_700_000_320_000,
    });

    const movieCuts: ProjectMovieHighlights[] = [
      {
        id: "cut_1",
        projectId: project.id,
        subtitle: "Turnaround",
        generatedAt: 1_700_000_500_000,
        sourceVersion: 2,
        sourceEventCount: 5,
        beats: [
          {
            id: "beat_pivot",
            kind: "pivot",
            timestamp: 1_700_000_200_000,
            headline: "Shifted strategy to paid conversion and $500 cap",
            tldr: "Shifted strategy from free traffic to paid conversions with a $500 monthly spend cap.",
            docVersion: 2,
            eventIds: ["evt_doc2"],
          },
          {
            // Matches explicitThesis via close timestamp & issueNumbers [3] -> enriches metric without duplicating
            id: "beat_thesis_metric",
            kind: "metric",
            timestamp: 1_700_000_450_000,
            headline: "Referral conversion surged",
            tldr: "Shared links lifted paid conversion.",
            issueNumbers: [3],
            metric: {
              label: "Paid conversion",
              before: "2.1%",
              after: "4.8%",
              delta: "+2.7pp",
              goodDirection: "up",
            },
          },
          {
            id: "beat_campaign",
            kind: "swarm",
            timestamp: 1_700_000_480_000,
            headline: "Parallel launch across email and onboarding",
            tldr: "Shipped email lifecycle nudges and onboarding prompts in parallel.",
            eventIds: ["evt_swarm"],
            threads: ["Lifecycle email", "Referral prompt"],
          },
        ],
      },
    ];

    const events: LedgerEvent[] = [
      makeEvent({
        id: "evt_doc2",
        action: "doc.committed",
        timestamp: 1_700_000_200_000,
        metadata: { version: 2 },
      }),
      makeEvent({
        id: "evt_issue3_close",
        action: "issue.closed",
        timestamp: 1_700_000_440_000,
        metadata: { issueNumber: 3 },
      }),
      makeEvent({
        id: "evt_swarm",
        action: "issue.opened",
        timestamp: 1_700_000_480_000,
        summary: "Started parallel onboarding launch",
      }),
    ];

    const feed = buildProjectHighlightsFeed({
      project,
      highlights: [explicitThesis, explicitLaterOnSameIssue],
      movieHighlights: movieCuts,
      viewerEmail: "owner@example.com",
      isProjectAdmin: true,
    });

    // Reverse chronological order
    for (let i = 1; i < feed.length; i++) {
      expect(feed[i - 1].timestamp).toBeGreaterThanOrEqual(feed[i].timestamp);
    }

    // Curated-only: 2 explicit + beat_pivot + beat_campaign (beat_thesis_metric merged into hl_thesis)
    expect(feed).toHaveLength(4);
    expect(feed.some((i) => i.id.startsWith("doc:") || i.id.startsWith("closed:"))).toBe(
      false,
    );
    expect(JSON.stringify(feed)).not.toContain("SECRET_INTERNAL_SHA_999");

    // hl_thesis enriched with metric from movie beat; explicitLaterOnSameIssue kept separate (>12h apart)
    const thesisItem = feed.find((i) => i.highlightId === "hl_thesis");
    expect(thesisItem?.metric?.after).toBe("4.8%");
    expect(feed.some((i) => i.highlightId === "hl_followup")).toBe(true);

    // Click target resolution
    const docBeat = feed.find((i) => i.docVersion === 2)!;
    const docTarget = resolveHighlightClickTarget(docBeat);
    expect(docTarget).toEqual({
      kind: "doc_version",
      projectId: project.id,
      projectSlug: project.slug,
      docVersion: 2,
    });
    expect(formatHighlightTargetLabel(docTarget)).toBe("v2");

    const thesisTarget = resolveHighlightClickTarget(thesisItem!);
    expect(thesisTarget).toEqual({
      kind: "issue",
      projectId: project.id,
      projectSlug: project.slug,
      issueNumber: 3,
    });
    expect(formatHighlightTargetLabel(thesisTarget)).toBe("#3");

    const eventBeat = feed.find((i) => i.id.includes("beat_campaign"))!;
    const eventTarget = resolveHighlightClickTarget(eventBeat);
    expect(eventTarget).toEqual({
      kind: "event",
      projectId: project.id,
      projectSlug: project.slug,
      eventId: "evt_swarm",
    });
    expect(formatHighlightTargetLabel(eventTarget)).toBe("Log");

    const fallbackItem: HighlightFeedItem = {
      ...thesisItem!,
      issueNumber: null,
      issueNumbers: null,
      docVersion: null,
      eventIds: null,
    };
    const projectTarget = resolveHighlightClickTarget(fallbackItem);
    expect(projectTarget).toEqual({
      kind: "project",
      projectId: project.id,
      projectSlug: project.slug,
      tab: "doc",
    });
    expect(formatHighlightTargetLabel(projectTarget)).toBe("State");

    // Change highlight with both docVersion and issueNumber prefers docVersion
    const changeItem: HighlightFeedItem = {
      ...thesisItem!,
      kind: "change",
      docVersion: 14,
      issueNumber: 5,
      issueNumbers: [5],
    };
    expect(resolveHighlightClickTarget(changeItem)).toEqual({
      kind: "doc_version",
      projectId: project.id,
      projectSlug: project.slug,
      docVersion: 14,
    });

    // Movie timeline mirrors feed 1:1 chronologically
    const liveMovie = buildMovieHighlightsFromFeed(feed, project.id);
    expect(liveMovie?.beats.length).toBe(feed.length);
    for (let i = 1; i < liveMovie!.beats.length; i++) {
      expect(liveMovie!.beats[i - 1].timestamp).toBeLessThanOrEqual(
        liveMovie!.beats[i].timestamp,
      );
    }
    const timeline = buildHighlightMovieTimeline({
      project,
      versions: [v2, v1],
      issues: [closedIssue],
      highlights: liveMovie!,
    });
    expect(timeline.events.length).toBe(liveMovie!.beats.length);

    // Log highlighting matches both explicit project_highlights and movie cuts on the same events
    const logMap = mapEventsToHighlights(events, {
      movieHighlights: movieCuts,
      highlights: [explicitThesis],
    });
    expect(logMap.has("evt_doc2")).toBe(true);
    expect(logMap.has("evt_issue3_close")).toBe(true);
  });

  it("groups highlights into local time buckets and clusters nearby updates by project", () => {
    const now = new Date(2026, 11, 16, 14, 0, 0).getTime();
    const startOfToday = new Date(2026, 11, 16, 0, 0, 0).getTime();
    const DAY = 86_400_000;

    const makeItem = (
      id: string,
      projectId: string,
      timestamp: number,
    ): HighlightFeedItem => ({
      id,
      type: "highlight",
      source: "explicit",
      kind: "highlight",
      badge: "Highlight",
      projectId,
      projectSlug: projectId,
      projectName: projectId,
      timestamp,
      author: "claire",
      title: `Title ${id}`,
      tldr: `TL;DR for ${id}`,
    });

    const items: HighlightFeedItem[] = [
      makeItem("t1", "alpha", startOfToday + 9 * 3600_000),
      makeItem("y1", "alpha", startOfToday - 3 * 3600_000),
      makeItem("y2", "beta", startOfToday - 6 * 3600_000),
      makeItem("y3", "alpha", startOfToday - 10 * 3600_000),
      makeItem("tw1", "gamma", startOfToday - 4 * DAY),
      // last_week intentionally empty to verify empty buckets are omitted
      makeItem("tm1", "beta", startOfToday - 20 * DAY),
      makeItem("o1", "alpha", startOfToday - 35 * DAY),
      makeItem("o2", "alpha", startOfToday - 38 * DAY), // within 7d of o1 -> same cluster
      makeItem("o3", "alpha", startOfToday - 60 * DAY), // >7d earlier than o2 -> separate cluster
    ];

    const buckets = groupHighlightsByTimeBucket(items, now);
    expect(buckets.map((b) => b.key)).toEqual([
      "today",
      "yesterday",
      "this_week",
      "this_month",
      "older",
    ]);
    expect(buckets.map((b) => b.label)).toEqual([
      "Today",
      "Yesterday",
      "This week",
      "This month",
      "Older",
    ]);
    expect(buckets[1].items.map((i) => i.id)).toEqual(["y1", "y2", "y3"]);

    // Empty buckets (like last_week above) are omitted; full bucket sequence includes Last week
    const withLastWeek = groupHighlightsByTimeBucket(
      [...items, makeItem("lw1", "alpha", startOfToday - 10 * DAY)],
      now,
    );
    expect(withLastWeek.map((b) => b.label)).toEqual([
      "Today",
      "Yesterday",
      "This week",
      "Last week",
      "This month",
      "Older",
    ]);

    // Within Yesterday: alpha's interleaved y1 and y3 collect together under alpha's newest slot, leaving beta as singleton
    const yClusters = groupBucketItemsByProject(buckets[1].items, "yesterday");
    expect(yClusters).toHaveLength(2);
    expect(yClusters[0].projectId).toBe("alpha");
    expect(yClusters[0].latestTimestamp).toBe(startOfToday - 3 * 3600_000);
    expect(yClusters[0].items.map((i) => i.id)).toEqual(["y1", "y3"]);
    expect(yClusters[1].projectId).toBe("beta");
    expect(yClusters[1].items.map((i) => i.id)).toEqual(["y2"]);

    // Within Older: o1 and o2 (3d apart) cluster together, while o3 (22d earlier) stays in a second cluster
    const olderClusters = groupBucketItemsByProject(buckets[4].items, "older");
    expect(olderClusters).toHaveLength(2);
    expect(olderClusters[0].items.map((i) => i.id)).toEqual(["o1", "o2"]);
    expect(olderClusters[1].items.map((i) => i.id)).toEqual(["o3"]);
  });
});

// --- Worker HTTP Integration Tests for Highlights & Unified Cross-Project Feed ---

const createHighlightsMockEnv = async () => {
  const projects: Array<Record<string, unknown>> = [
    {
      id: "prj_alpha",
      slug: "alpha",
      name: "Alpha",
      owner_email: "owner@example.com",
      status: "active",
      repo_slug: null,
      github_webhook_secret: "wh1",
      claire_bot_id: null,
      claire_chat_link: null,
      claire_conversations_link: null,
      claire_view_chat_group_id: null,
      max_open_issues: 10,
      max_human_issues: 3,
      created_at: 1000,
      updated_at: 2000,
    },
    {
      id: "prj_beta",
      slug: "beta",
      name: "Beta",
      owner_email: "owner@example.com",
      status: "paused",
      repo_slug: null,
      github_webhook_secret: "wh2",
      claire_bot_id: null,
      claire_chat_link: null,
      claire_conversations_link: null,
      claire_view_chat_group_id: null,
      max_open_issues: 10,
      max_human_issues: 3,
      created_at: 1000,
      updated_at: 2500,
    },
    {
      id: "prj_killed",
      slug: "killed-app",
      name: "Killed App",
      owner_email: "owner@example.com",
      status: "killed",
      repo_slug: null,
      github_webhook_secret: "wh3",
      claire_bot_id: null,
      claire_chat_link: null,
      claire_conversations_link: null,
      claire_view_chat_group_id: null,
      max_open_issues: 10,
      max_human_issues: 3,
      created_at: 1000,
      updated_at: 2600,
    },
    {
      id: "prj_stranger",
      slug: "stranger",
      name: "Stranger",
      owner_email: "stranger@example.com",
      status: "active",
      repo_slug: null,
      github_webhook_secret: "wh4",
      claire_bot_id: null,
      claire_chat_link: null,
      claire_conversations_link: null,
      claire_view_chat_group_id: null,
      max_open_issues: 10,
      max_human_issues: 3,
      created_at: 1000,
      updated_at: 2700,
    },
  ];

  const members: Array<Record<string, unknown>> = [
    { project_id: "prj_alpha", email: "owner@example.com", role: "admin" },
    { project_id: "prj_alpha", email: "collab@example.com", role: "member" },
    { project_id: "prj_beta", email: "owner@example.com", role: "admin" },
    { project_id: "prj_killed", email: "owner@example.com", role: "admin" },
    { project_id: "prj_stranger", email: "stranger@example.com", role: "admin" },
  ];

  const docVersions: Array<Record<string, unknown>> = [
    {
      id: "dv_1",
      project_id: "prj_alpha",
      version: 1,
      content: "# Alpha\n\nSECRET_FULL_DOC_LINE\nContext 1\nContext 2\nContext 3\nOriginal goal",
      commit_message: "Initial declaration",
      author: "owner@example.com",
      reason: null,
      issue_number: null,
      created_at: 1000,
    },
    {
      id: "dv_2",
      project_id: "prj_alpha",
      version: 2,
      content: "# Alpha\n\nSECRET_FULL_DOC_LINE\nContext 1\nContext 2\nContext 3\nUpdated goal for launch",
      commit_message: "Tightened launch goal",
      author: "claire",
      reason: "Clarified target",
      issue_number: 1,
      created_at: 3000,
    },
    {
      id: "dv_k1",
      project_id: "prj_killed",
      version: 1,
      content: "# Killed",
      commit_message: "Killed project doc",
      author: "owner@example.com",
      reason: null,
      issue_number: null,
      created_at: 9000,
    },
    {
      id: "dv_s1",
      project_id: "prj_stranger",
      version: 1,
      content: "# Stranger",
      commit_message: "Stranger secret doc",
      author: "stranger@example.com",
      reason: null,
      issue_number: null,
      created_at: 9500,
    },
  ];

  const issues: Array<Record<string, unknown>> = [
    {
      id: "iss_b1",
      project_id: "prj_beta",
      number: 1,
      title: "Shipped checkout fix",
      body: "Checkout failed",
      kind: "rule_violation",
      tag_label: null,
      status: "closed",
      closure_receipt: "SECRET_INTERNAL_RECEIPT_XYZ",
      created_at: 2000,
      updated_at: 4000,
      closed_at: 4000,
    },
  ];
  const issueComments: Array<Record<string, unknown>> = [
    {
      id: "cmt_b1",
      issue_id: "iss_b1",
      project_id: "prj_beta",
      author: "claire",
      body: "Closed: Restored Stripe session redirect.",
      created_at: 4000,
    },
  ];
  const events: Array<Record<string, unknown>> = [];
  const highlights: Array<Record<string, unknown>> = [];
  const movieCuts: Array<Record<string, unknown>> = [
    {
      id: "cut_beta",
      project_id: "prj_beta",
      subtitle: "Beta reel",
      beats_json: JSON.stringify([
        {
          id: "beat_beta_1",
          kind: "shipped",
          timestamp: 5500,
          headline: "Launched self-serve onboarding",
          tldr: "Cut setup from 3 days to 5 minutes.",
        },
      ]),
      generated_at: 5500,
      source_version: 1,
      source_event_count: 2,
    },
  ];

  const ownerSession = "sess_owner";
  const collabSession = "sess_collab";
  const humanApiToken = "dcl_human_tok";
  const agentApiToken = "dcl_agent_tok";
  const scopedAgentToken = "dcl_scoped_alpha";

  const sessions = new Map([
    [await sha256Hex(ownerSession), { email: "owner@example.com", expires_at: Date.now() + 60_000 }],
    [await sha256Hex(collabSession), { email: "collab@example.com", expires_at: Date.now() + 60_000 }],
  ]);
  const apiTokens = new Map([
    [
      await sha256Hex(humanApiToken),
      {
        id: "tok_h",
        user_email: "owner@example.com",
        project_id: null,
        scope: "human",
        revoked_at: null,
      },
    ],
    [
      await sha256Hex(agentApiToken),
      {
        id: "tok_a",
        user_email: "owner@example.com",
        project_id: null,
        scope: "agent",
        revoked_at: null,
      },
    ],
    [
      await sha256Hex(scopedAgentToken),
      {
        id: "tok_sa",
        user_email: "owner@example.com",
        project_id: "prj_alpha",
        scope: "agent",
        revoked_at: null,
      },
    ],
  ]);

  let simulateMissingHighlightsTable = false;

  const isAccessibleProject = (p: Record<string, unknown>, email: string) =>
    String(p.owner_email).toLowerCase() === email ||
    members.some(
      (m) => m.project_id === p.id && String(m.email).toLowerCase() === email,
    );

  const isAdminOnProject = (p: Record<string, unknown>, email: string) =>
    String(p.owner_email).toLowerCase() === email ||
    members.some(
      (m) =>
        m.project_id === p.id &&
        String(m.email).toLowerCase() === email &&
        m.role === "admin",
    );

  const db = {
    prepare(sql: string) {
      const exec = (args: unknown[]) => ({
        async first() {
          if (sql.includes("FROM auth_sessions")) {
            return sessions.get(String(args[0])) ?? null;
          }
          if (sql.includes("FROM api_tokens")) {
            return apiTokens.get(String(args[0])) ?? null;
          }
          if (sql.includes("FROM projects WHERE id = ? OR slug = ?")) {
            const ref = String(args[0]);
            return projects.find((p) => p.id === ref || p.slug === ref) ?? null;
          }
          if (sql.includes("SELECT role FROM project_members")) {
            const pid = String(args[0]);
            const email = String(args[1]).toLowerCase();
            return (
              members.find(
                (m) => m.project_id === pid && String(m.email).toLowerCase() === email,
              ) ?? null
            );
          }
          if (sql.includes("SELECT * FROM project_highlights") && sql.includes("WHERE id = ?")) {
            const id = String(args[0]);
            const pid = String(args[1]);
            return highlights.find((h) => h.id === id && h.project_id === pid) ?? null;
          }
          return null;
        },
        async run() {
          if (sql.includes("INSERT INTO project_highlights")) {
            if (simulateMissingHighlightsTable) {
              throw new Error("no such table: project_highlights");
            }
            highlights.push({
              id: args[0],
              project_id: args[1],
              kind: args[2],
              badge: args[3],
              title: args[4],
              body: args[5],
              author: args[6],
              issue_number: args[7],
              doc_version: args[8],
              link_url: args[9],
              link_label: args[10],
              event_id: args[11],
              event_ids_json: args[12],
              metric_json: args[13],
              created_at: args[14],
              media_url: args[15] ?? null,
              media_mime: args[16] ?? null,
              media_alt: args[17] ?? null,
            });
          } else if (sql.includes("DELETE FROM project_highlights WHERE id = ?")) {
            const id = String(args[0]);
            const pid = String(args[1]);
            const idx = highlights.findIndex(
              (h) => h.id === id && h.project_id === pid,
            );
            if (idx >= 0) highlights.splice(idx, 1);
          } else if (sql.includes("INSERT INTO events")) {
            events.push({
              id: args[0],
              project_id: args[1],
              timestamp: args[2],
              actor: args[3],
              action: args[4],
              summary: args[5],
              target_type: args[6],
              target_id: args[7],
              cause_event_id: args[8],
              metadata_json: args[9],
            });
          }
          return { success: true, meta: { changes: 1 } };
        },
        async all() {
          // Single-project queries
          if (sql.includes("FROM project_highlights") && !sql.includes("INNER JOIN projects")) {
            if (simulateMissingHighlightsTable) {
              throw new Error("no such table: project_highlights");
            }
            const pid = String(args[0]);
            return {
              results: highlights
                .filter((h) => h.project_id === pid)
                .sort((a, b) => Number(b.created_at) - Number(a.created_at)),
            };
          }
          if (sql.includes("FROM doc_versions WHERE project_id = ?")) {
            const pid = String(args[0]);
            return {
              results: docVersions
                .filter((v) => v.project_id === pid)
                .sort((a, b) => Number(b.version) - Number(a.version)),
            };
          }
          if (sql.includes("FROM issues WHERE project_id = ?")) {
            const pid = String(args[0]);
            return { results: issues.filter((i) => i.project_id === pid) };
          }
          if (sql.includes("FROM issue_comments WHERE project_id = ?")) {
            const pid = String(args[0]);
            return { results: issueComments.filter((c) => c.project_id === pid) };
          }
          if (sql.includes("FROM events") && !sql.includes("INNER JOIN projects")) {
            const pid = String(args[0]);
            return { results: events.filter((e) => e.project_id === pid) };
          }
          if (sql.includes("FROM project_movie_cuts") && !sql.includes("INNER JOIN projects")) {
            const pid = String(args[0]);
            return { results: movieCuts.filter((c) => c.project_id === pid) };
          }
          if (sql.includes("FROM project_members") && sql.includes("WHERE project_id = ?")) {
            const pid = String(args[0]);
            return { results: members.filter((m) => m.project_id === pid) };
          }

          // Unified feed JOIN queries
          if (sql.includes("FROM project_highlights h")) {
            if (simulateMissingHighlightsTable) {
              throw new Error("no such table: project_highlights");
            }
            const viewer = String(args[2]).toLowerCase();
            const hasProjectFilter = sql.includes("AND p.id = ?");
            const filterPid = hasProjectFilter ? String(args[4]) : null;
            return {
              results: highlights
                .filter((h) => {
                  const p = projects.find((pr) => pr.id === h.project_id);
                  return (
                    p &&
                    p.status !== "killed" &&
                    isAccessibleProject(p, viewer) &&
                    (!filterPid || p.id === filterPid)
                  );
                })
                .map((h) => {
                  const p = projects.find((pr) => pr.id === h.project_id)!;
                  return {
                    ...h,
                    project_slug: p.slug,
                    project_name: p.name,
                    is_admin: isAdminOnProject(p, viewer) ? 1 : 0,
                  };
                }),
            };
          }

          if (sql.includes("FROM project_movie_cuts c")) {
            const viewer = String(args[0]).toLowerCase();
            const hasProjectFilter = sql.includes("AND p.id = ?");
            const filterPid = hasProjectFilter ? String(args[2]) : null;
            return {
              results: movieCuts
                .filter((c) => {
                  const p = projects.find((pr) => pr.id === c.project_id);
                  return (
                    p &&
                    p.status !== "killed" &&
                    isAccessibleProject(p, viewer) &&
                    (!filterPid || p.id === filterPid)
                  );
                })
                .map((c) => {
                  const p = projects.find((pr) => pr.id === c.project_id)!;
                  return {
                    ...c,
                    project_slug: p.slug,
                    project_name: p.name,
                  };
                }),
            };
          }

          if (sql.includes("FROM doc_versions v")) {
            const viewer = String(args[0]).toLowerCase();
            const hasProjectFilter = sql.includes("AND p.id = ?");
            const filterPid = hasProjectFilter ? String(args[2]) : null;
            return {
              results: docVersions
                .filter((v) => {
                  const p = projects.find((pr) => pr.id === v.project_id);
                  return (
                    p &&
                    p.status !== "killed" &&
                    isAccessibleProject(p, viewer) &&
                    (!filterPid || p.id === filterPid)
                  );
                })
                .map((v) => {
                  const p = projects.find((pr) => pr.id === v.project_id)!;
                  const prev = docVersions.find(
                    (pv) =>
                      pv.project_id === v.project_id &&
                      Number(pv.version) === Number(v.version) - 1,
                  );
                  return {
                    ...v,
                    prev_version: prev?.version ?? null,
                    prev_content: prev?.content ?? null,
                    project_slug: p.slug,
                    project_name: p.name,
                  };
                }),
            };
          }

          if (sql.includes("FROM issues i")) {
            const viewer = String(args[0]).toLowerCase();
            const hasProjectFilter = sql.includes("AND p.id = ?");
            const filterPid = hasProjectFilter ? String(args[2]) : null;
            return {
              results: issues
                .filter((i) => {
                  const p = projects.find((pr) => pr.id === i.project_id);
                  return (
                    p &&
                    p.status !== "killed" &&
                    isAccessibleProject(p, viewer) &&
                    (!filterPid || p.id === filterPid) &&
                    (i.status === "closed" ||
                      i.kind === "rule_violation" ||
                      i.kind === "kill_proposal")
                  );
                })
                .map((i) => {
                  const p = projects.find((pr) => pr.id === i.project_id)!;
                  const closedCmt = issueComments.find(
                    (c) =>
                      c.issue_id === i.id &&
                      /^closed:/i.test(String(c.body).trim()),
                  );
                  return {
                    ...i,
                    project_slug: p.slug,
                    project_name: p.name,
                    closed_comment_body: closedCmt?.body ?? null,
                    closed_comment_author: closedCmt?.author ?? null,
                  };
                }),
            };
          }

          if (sql.includes("FROM events e")) {
            const viewer = String(args[0]).toLowerCase();
            const hasProjectFilter = sql.includes("AND p.id = ?");
            const filterPid = hasProjectFilter ? String(args[2]) : null;
            return {
              results: events
                .filter((e) => {
                  const p = projects.find((pr) => pr.id === e.project_id);
                  return (
                    p &&
                    p.status !== "killed" &&
                    isAccessibleProject(p, viewer) &&
                    (!filterPid || p.id === filterPid) &&
                    [
                      "project.renamed",
                      "project.paused",
                      "project.resumed",
                      "wake.storm_detected",
                    ].includes(String(e.action))
                  );
                })
                .map((e) => {
                  const p = projects.find((pr) => pr.id === e.project_id)!;
                  return {
                    ...e,
                    project_slug: p.slug,
                    project_name: p.name,
                  };
                }),
            };
          }

          return { results: [] };
        },
      });
      return { bind: (...args: unknown[]) => exec(args) };
    },
  } as unknown as D1Database;

  return {
    env: { DB: db } as unknown as Env,
    ownerSession,
    collabSession,
    humanApiToken,
    agentApiToken,
    scopedAgentToken,
    highlights,
    events,
    setMissingTable: (val: boolean) => {
      simulateMissingHighlightsTable = val;
    },
  };
};

describe("Highlights HTTP API & Unified Feed", () => {
  it("creates, lists, and deletes project highlights with proper attribution and permissions", async () => {
    const {
      env,
      ownerSession,
      collabSession,
      humanApiToken,
      agentApiToken,
      events,
    } = await createHighlightsMockEnv();

    // 1. Human session post
    const ownerRes = await worker.fetch(
      new Request("https://declare.test/api/projects/prj_alpha/highlights", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `declare_session=${ownerSession}`,
        },
        body: JSON.stringify({
          kind: "campaign",
          badge: "Campaign started",
          tldr: "Launched Berlin search ad campaign targeting event discovery at $0.42 CPC.",
          metric: { label: "CPC", after: "$0.42" },
        }),
      }),
      env,
    );
    expect(ownerRes.status).toBe(201);
    const ownerJson = (await ownerRes.json()) as { highlight: ProjectHighlight };
    expect(ownerJson.highlight.author).toBe("owner@example.com");
    expect(ownerJson.highlight.kind).toBe("campaign");
    expect(ownerJson.highlight.tldr).toBe(
      "Launched Berlin search ad campaign targeting event discovery at $0.42 CPC.",
    );
    expect(ownerJson.highlight.eventId).toBeTruthy();

    // Verify linked event was created
    expect(
      events.some(
        (e) =>
          e.id === ownerJson.highlight.eventId &&
          e.action === "highlight.posted",
      ),
    ).toBe(true);

    // 2. Human-scoped token post -> attributed to human email
    const humanTokRes = await worker.fetch(
      new Request("https://declare.test/api/projects/prj_alpha/highlights", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${humanApiToken}`,
        },
        body: JSON.stringify({
          kind: "lowlight",
          tldr: "Ad spend spiked without conversions over the weekend.",
        }),
      }),
      env,
    );
    expect(humanTokRes.status).toBe(201);
    const humanTokJson = (await humanTokRes.json()) as {
      highlight: ProjectHighlight;
    };
    expect(humanTokJson.highlight.author).toBe("owner@example.com");

    // 3. Agent-scoped token post -> attributed to claire
    const agentTokRes = await worker.fetch(
      new Request("https://declare.test/api/projects/prj_alpha/highlights", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${agentApiToken}`,
        },
        body: JSON.stringify({
          kind: "thesis",
          badge: "Thesis proved",
          tldr: "Onboarding checklist lifted new member activation across the week.",
        }),
      }),
      env,
    );
    expect(agentTokRes.status).toBe(201);
    const agentTokJson = (await agentTokRes.json()) as {
      highlight: ProjectHighlight;
    };
    expect(agentTokJson.highlight.author).toBe("claire");

    // 4. Agent action post_highlight
    const agentActionRes = await worker.fetch(
      new Request("https://declare.test/api/projects/prj_alpha/agent/post_highlight", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${agentApiToken}`,
        },
        body: JSON.stringify({
          kind: "fix",
          tldr: "Fixed the broken mobile checkout redirect after card verification.",
        }),
      }),
      env,
    );
    expect(agentActionRes.status).toBe(200);
    const agentActionJson = (await agentActionRes.json()) as {
      ok: boolean;
      highlight: ProjectHighlight;
    };
    expect(agentActionJson.ok).toBe(true);
    expect(agentActionJson.highlight.author).toBe("claire");

    // 5. Validation & killed project guards
    const badRes = await worker.fetch(
      new Request("https://declare.test/api/projects/prj_alpha/highlights", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `declare_session=${ownerSession}`,
        },
        body: JSON.stringify({
          kind: "bad_kind",
          tldr: "Valid tweet-length highlight summary.",
        }),
      }),
      env,
    );
    expect(badRes.status).toBe(400);

    const shortTitleRes = await worker.fetch(
      new Request("https://declare.test/api/projects/prj_alpha/highlights", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `declare_session=${ownerSession}`,
        },
        body: JSON.stringify({
          title: "Too short",
        }),
      }),
      env,
    );
    expect(shortTitleRes.status).toBe(400);

    const tooLongRes = await worker.fetch(
      new Request("https://declare.test/api/projects/prj_alpha/highlights", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `declare_session=${ownerSession}`,
        },
        body: JSON.stringify({
          tldr: "a".repeat(281),
        }),
      }),
      env,
    );
    expect(tooLongRes.status).toBe(400);

    const killedRes = await worker.fetch(
      new Request("https://declare.test/api/projects/prj_killed/highlights", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `declare_session=${ownerSession}`,
        },
        body: JSON.stringify({ tldr: "Should fail on killed project because it is archived." }),
      }),
      env,
    );
    expect(killedRes.status).toBe(400);

    // 6. GET /highlights & GET /projects/:id return highlights
    const listRes = await worker.fetch(
      new Request("https://declare.test/api/projects/prj_alpha/highlights", {
        headers: { Cookie: `declare_session=${ownerSession}` },
      }),
      env,
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { highlights: ProjectHighlight[] };
    expect(listJson.highlights).toHaveLength(4);

    const detailRes = await worker.fetch(
      new Request("https://declare.test/api/projects/prj_alpha", {
        headers: { Cookie: `declare_session=${ownerSession}` },
      }),
      env,
    );
    expect(detailRes.status).toBe(200);
    const detailJson = (await detailRes.json()) as {
      highlights: ProjectHighlight[];
    };
    expect(detailJson.highlights).toHaveLength(4);

    // 7. Collaborator member cannot delete someone else's highlight (403)
    const forbidDelRes = await worker.fetch(
      new Request(
        `https://declare.test/api/projects/prj_alpha/highlights/${ownerJson.highlight.id}`,
        {
          method: "DELETE",
          headers: { Cookie: `declare_session=${collabSession}` },
        },
      ),
      env,
    );
    expect(forbidDelRes.status).toBe(403);

    // Missing highlight -> 404
    const missingDelRes = await worker.fetch(
      new Request(
        "https://declare.test/api/projects/prj_alpha/highlights/hl_missing",
        {
          method: "DELETE",
          headers: { Cookie: `declare_session=${ownerSession}` },
        },
      ),
      env,
    );
    expect(missingDelRes.status).toBe(404);

    // Admin can delete
    const okDelRes = await worker.fetch(
      new Request(
        `https://declare.test/api/projects/prj_alpha/highlights/${ownerJson.highlight.id}`,
        {
          method: "DELETE",
          headers: { Cookie: `declare_session=${ownerSession}` },
        },
      ),
      env,
    );
    expect(okDelRes.status).toBe(200);

    // buildMovieMaterialDigest includes project highlights
    const digest = await buildMovieMaterialDigest(env.DB, makeProject());
    expect(digest.highlights.length).toBe(3);
  });

  it("serves curated-only unified feed via GET /api/highlights with movie beats, access filtering, and pre-migration safety", async () => {
    const {
      env,
      ownerSession,
      scopedAgentToken,
      setMissingTable,
    } = await createHighlightsMockEnv();

    // Post an explicit highlight on Alpha
    await worker.fetch(
      new Request("https://declare.test/api/projects/prj_alpha/highlights", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `declare_session=${ownerSession}`,
        },
        body: JSON.stringify({
          kind: "milestone",
          tldr: "Reached 100 paying users across self-serve upgrades.",
          issueNumber: 1,
        }),
      }),
      env,
    );

    const unifiedRes = await worker.fetch(
      new Request("https://declare.test/api/highlights", {
        headers: { Cookie: `declare_session=${ownerSession}` },
      }),
      env,
    );
    expect(unifiedRes.status).toBe(200);
    const rawBody = await unifiedRes.text();
    const unified = JSON.parse(rawBody) as {
      items: Array<{ id: string; projectId: string; tldr: string }>;
      hasMore: boolean;
    };

    // Includes curated Alpha milestone + Beta movie beat, NOT raw doc edits or closed issues
    expect(
      unified.items.some(
        (i) =>
          i.projectId === "prj_alpha" &&
          i.tldr.includes("Reached 100 paying users"),
      ),
    ).toBe(true);
    expect(
      unified.items.some(
        (i) => i.projectId === "prj_beta" && i.id === "beat:prj_beta:beat_beta_1",
      ),
    ).toBe(true);
    expect(
      unified.items.some(
        (i) => i.id.startsWith("doc:") || i.id.startsWith("closed:"),
      ),
    ).toBe(false);

    // Excludes killed and stranger projects
    expect(
      unified.items.some(
        (i) => i.projectId === "prj_killed" || i.projectId === "prj_stranger",
      ),
    ).toBe(false);

    // Never leaks full-document text or closureReceipt
    expect(rawBody).not.toContain("SECRET_FULL_DOC_LINE");
    expect(rawBody).not.toContain("SECRET_INTERNAL_RECEIPT_XYZ");

    // Respects project-scoped token
    const scopedRes = await worker.fetch(
      new Request("https://declare.test/api/highlights", {
        headers: { Authorization: `Bearer ${scopedAgentToken}` },
      }),
      env,
    );
    expect(scopedRes.status).toBe(200);
    const scoped = (await scopedRes.json()) as {
      items: Array<{ projectId: string }>;
    };
    expect(scoped.items.every((i) => i.projectId === "prj_alpha")).toBe(true);

    // Pre-migration graceful fallback when project_highlights table doesn't exist
    setMissingTable(true);
    const fallbackRes = await worker.fetch(
      new Request("https://declare.test/api/highlights", {
        headers: { Cookie: `declare_session=${ownerSession}` },
      }),
      env,
    );
    expect(fallbackRes.status).toBe(200);
  });
});
