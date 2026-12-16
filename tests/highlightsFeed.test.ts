import { describe, expect, it } from "vitest";
import worker from "../worker/index";
import type { Env } from "../worker/types";
import { sha256Hex } from "../worker/lib/crypto";
import { buildMovieMaterialDigest } from "../worker/lib/store";
import type {
  DocVersion,
  Issue,
  LedgerEvent,
  Project,
  ProjectHighlight,
  ProjectMovieHighlights,
} from "../src/types";
import {
  buildMovieHighlightsFromFeed,
  buildProjectHighlightsFeed,
  filterHighlightFeedItems,
  groupFeedItemsByDay,
  HIGHLIGHT_KINDS,
  sanitizeHighlightInput,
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
  it("accepts all 7 highlight kinds, badges, eventIds, metrics, and http(s) links", () => {
    for (const kind of HIGHLIGHT_KINDS) {
      const res = sanitizeHighlightInput({
        kind,
        badge: `  ${kind}  badge \n`,
        title: `  Valid   ${kind} title\nline  `,
        body: "  Details with **markdown**  ",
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
        expect(res.value.title).toBe(`Valid ${kind} title line`);
        expect(res.value.badge).toBe(`${kind} badge`);
        expect(res.value.issueNumber).toBe(12);
        expect(res.value.docVersion).toBe(4);
        expect(res.value.eventIds).toEqual(["evt_1", "evt_2"]);
        expect(res.value.metric?.after).toBe("4.8%");
        expect(res.value.linkUrl).toBe("https://example.com/report");
      }
    }

    const csvEvents = sanitizeHighlightInput({
      title: "Campaign launched",
      kind: "campaign",
      eventIds: "evt_a, evt_b , ",
    });
    expect(csvEvents.ok).toBe(true);
    if (csvEvents.ok) {
      expect(csvEvents.value.eventIds).toEqual(["evt_a", "evt_b"]);
    }
  });

  it("rejects short/long titles, invalid kinds, bad metrics, and non-http URLs", () => {
    expect(sanitizeHighlightInput({ title: "ab" }).ok).toBe(false);
    expect(sanitizeHighlightInput({ title: "a".repeat(201) }).ok).toBe(false);
    expect(
      sanitizeHighlightInput({ title: "Valid title", kind: "unknown" }).ok,
    ).toBe(false);
    expect(
      sanitizeHighlightInput({
        title: "Valid title",
        linkUrl: "javascript:alert(1)",
      }).ok,
    ).toBe(false);
    expect(
      sanitizeHighlightInput({
        title: "Valid title",
        metric: { label: "Signups" },
      }).ok,
    ).toBe(false);
    expect(
      sanitizeHighlightInput({
        title: "Valid title",
        issueNumber: "-5",
      }).ok,
    ).toBe(false);
  });
});

describe("buildProjectHighlightsFeed & shared movie/log integration", () => {
  const project = makeProject();

  it("builds State diffs, explicit highlights, alerts, closed issues without closureReceipt, and merges movie beats cleanly", () => {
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

    const explicitHighlight: ProjectHighlight = {
      id: "hl_thesis",
      projectId: project.id,
      kind: "thesis",
      badge: "Thesis proved",
      title: "Referral shares drive 38% of paid upgrades",
      body: "Verified across 400 signups.",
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

    const closedWithoutExplicit = makeIssue(2, {
      title: "Fix broken Stripe webhook signature check",
      kind: "rule_violation",
      status: "closed",
      closureReceipt: "SECRET_INTERNAL_SHA_999",
      createdAt: 1_700_000_250_000,
      closedAt: 1_700_000_320_000,
      comments: [
        {
          id: "c1",
          issueId: "iss_2",
          projectId: project.id,
          author: "claire",
          body: "Closed: Rotated webhook signing secret and confirmed 200 OK.",
          receipt: "SECRET_INTERNAL_SHA_999",
          proposedDocEdit: null,
          createdAt: 1_700_000_320_000,
        },
      ],
    });

    const closedCoveredByHighlight = makeIssue(3, {
      title: "Test referral share thesis",
      status: "closed",
      closureReceipt: "INTERNAL_RECEIPT_3",
      createdAt: 1_700_000_350_000,
      closedAt: 1_700_000_440_000,
      comments: [
        {
          id: "c2",
          issueId: "iss_3",
          projectId: project.id,
          author: "claire",
          body: "Closed: Referral link live.",
          receipt: "INTERNAL_RECEIPT_3",
          proposedDocEdit: null,
          createdAt: 1_700_000_440_000,
        },
      ],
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
            // Enriches doc_edit v2 in place instead of duplicating it
            id: "beat_pivot",
            kind: "pivot",
            timestamp: 1_700_000_200_000,
            headline: "Shifted strategy to paid conversion and $500 cap",
            tldr: "Moved away from top-of-funnel vanity traffic.",
            docVersion: 2,
            eventIds: ["evt_doc2"],
          },
          {
            // Matches explicitHighlight via issueNumbers [3] & enriches its metric without duplicating
            id: "beat_thesis_metric",
            kind: "metric",
            timestamp: 1_700_000_450_000,
            headline: "Referral conversion surged",
            tldr: "Shared links lifted upgrades.",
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
            tldr: "Shipped both channels simultaneously.",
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
        id: "evt_storm",
        action: "wake.storm_detected",
        timestamp: 1_700_000_390_000,
        summary: "GitHub webhook triggered 12 wakes in 10m and was throttled",
      }),
      makeEvent({
        id: "evt_renamed",
        action: "project.renamed",
        timestamp: 1_700_000_150_000,
        actor: "owner@example.com",
        summary: 'Renamed project from "Old" to "Alpha App"',
      }),
    ];

    const feed = buildProjectHighlightsFeed({
      project,
      highlights: [explicitHighlight],
      movieHighlights: movieCuts,
      versions: [v2, v1],
      issues: [closedWithoutExplicit, closedCoveredByHighlight],
      events,
      viewerEmail: "owner@example.com",
      isProjectAdmin: true,
    });

    // Reverse chronological
    for (let i = 1; i < feed.length; i++) {
      expect(feed[i - 1].timestamp).toBeGreaterThanOrEqual(feed[i].timestamp);
    }

    // Issue #3 closed card is suppressed because explicit highlight covers #3
    expect(feed.some((i) => i.id === "closed:iss_3")).toBe(false);

    // Explicit highlight #hl_thesis was enriched with metric from movie beat
    const thesisItem = feed.find((i) => i.highlightId === "hl_thesis");
    expect(thesisItem?.metric?.after).toBe("4.8%");
    expect(feed.some((i) => i.id.includes("beat_thesis_metric"))).toBe(false);

    // doc_edit v2 was enriched by beat_pivot while keeping its compact diff!
    const doc2 = feed.find((i) => i.id === "doc:doc_v2");
    expect(doc2?.title).toBe("Shifted strategy to paid conversion and $500 cap");
    expect(doc2?.diff?.added).toBe(2);
    expect(doc2?.diff?.removed).toBe(1);
    expect(feed.some((i) => i.id.includes("beat_pivot"))).toBe(false);

    // v1 initial declaration has NO giant diff wall
    const doc1 = feed.find((i) => i.id === "doc:doc_v1");
    expect(doc1?.badge).toBe("Declared");
    expect(doc1?.diff).toBeNull();

    // Issue #2 shows rule_violation alert AND Fix shipped closed card, and NEVER exposes closureReceipt
    const alert2 = feed.find((i) => i.id === "alert:iss_2");
    expect(alert2?.kind).toBe("lowlight");
    const closed2 = feed.find((i) => i.id === "closed:iss_2");
    expect(closed2?.badge).toBe("Fix shipped");
    expect(closed2?.body).toBe(
      "Rotated webhook signing secret and confirmed 200 OK.",
    );
    expect(JSON.stringify(feed)).not.toContain("SECRET_INTERNAL_SHA_999");

    // Major events included
    expect(feed.find((i) => i.id === "evt:evt_storm")?.badge).toBe("Wake storm");
    expect(feed.find((i) => i.id === "evt:evt_renamed")?.badge).toBe("Renamed");

    // Movie timeline built directly from the same feed items works chronologically
    const liveMovie = buildMovieHighlightsFromFeed(feed, project.id);
    expect(liveMovie).not.toBeNull();
    expect(liveMovie!.beats.length).toBeGreaterThan(0);
    // Skips no-diff v1 because richer beats exist
    expect(liveMovie!.beats.some((b) => b.id === "doc:doc_v1")).toBe(false);
    for (let i = 1; i < liveMovie!.beats.length; i++) {
      expect(liveMovie!.beats[i - 1].timestamp).toBeLessThanOrEqual(
        liveMovie!.beats[i].timestamp,
      );
    }
    const timeline = buildHighlightMovieTimeline({
      project,
      versions: [v2, v1],
      issues: [closedWithoutExplicit, closedCoveredByHighlight],
      highlights: liveMovie!,
    });
    expect(timeline.events.length).toBe(liveMovie!.beats.length);
    const stormTimelineEvt = timeline.events.find(
      (e) => e.id === "evt:evt_storm",
    );
    expect(stormTimelineEvt?.tone).toBe("alert");

    // Log highlighting matches both explicit project_highlights and movie cuts on the same events
    const logMap = mapEventsToHighlights(events, {
      movieHighlights: movieCuts,
      highlights: [explicitHighlight],
    });
    expect(logMap.has("evt_doc2")).toBe(true);
    expect(logMap.has("evt_issue3_close")).toBe(true);
  });

  it("filters by kind, doc_edit, projectId, and search query including diff lines, and groups by day", () => {
    const v1 = makeVersion(1, "# App\n- Goal 1", {
      createdAt: new Date(2026, 11, 15, 10, 0).getTime(),
    });
    const v2 = makeVersion(2, "# App\n- Goal 1\n- Launch Berlin promo", {
      commitMessage: "Add Berlin promo",
      createdAt: new Date(2026, 11, 16, 9, 0).getTime(),
    });
    const campaign: ProjectHighlight = {
      id: "hl_camp",
      projectId: project.id,
      kind: "campaign",
      badge: "Campaign started",
      title: "Started holiday search ads",
      body: null,
      author: "claire",
      issueNumber: null,
      docVersion: null,
      linkUrl: null,
      linkLabel: null,
      createdAt: new Date(2026, 11, 16, 11, 0).getTime(),
    };

    const feed = buildProjectHighlightsFeed({
      project,
      highlights: [campaign],
      versions: [v2, v1],
      issues: [],
      events: [],
    });

    expect(
      filterHighlightFeedItems(feed, { filter: "doc_edit" }).map((i) => i.id),
    ).toEqual(["doc:doc_v2", "doc:doc_v1"]);
    expect(
      filterHighlightFeedItems(feed, { filter: "campaign" }).map((i) => i.id),
    ).toEqual(["hl:hl_camp"]);
    // Matches text inside diff line!
    expect(
      filterHighlightFeedItems(feed, { query: "berlin promo" }).map((i) => i.id),
    ).toEqual(["doc:doc_v2"]);

    const now = new Date(2026, 11, 16, 14, 0).getTime();
    const groups = groupFeedItemsByDay(feed, now);
    expect(groups.map((g) => g.label)).toEqual(["Today", "Yesterday"]);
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
          title: "Launched search campaign",
          metric: { label: "CPC", after: "$0.42" },
        }),
      }),
      env,
    );
    expect(ownerRes.status).toBe(201);
    const ownerJson = (await ownerRes.json()) as { highlight: ProjectHighlight };
    expect(ownerJson.highlight.author).toBe("owner@example.com");
    expect(ownerJson.highlight.kind).toBe("campaign");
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
          title: "Ad spend spiked without conversions",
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
          title: "Onboarding checklist lifted activation",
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
          title: "Fixed mobile checkout redirect",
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
          title: "Valid title",
        }),
      }),
      env,
    );
    expect(badRes.status).toBe(400);

    const killedRes = await worker.fetch(
      new Request("https://declare.test/api/projects/prj_killed/highlights", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `declare_session=${ownerSession}`,
        },
        body: JSON.stringify({ title: "Should fail on killed project" }),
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

  it("serves unified cross-project feed via GET /api/highlights with movie beats, compact diffs, access filtering, and pre-migration safety", async () => {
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
          title: "Reached 100 paying users",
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
      items: Array<{ id: string; projectId: string; diff?: unknown }>;
      hasMore: boolean;
    };

    // Includes Alpha milestone, Alpha doc_edit v2, Beta movie beat, Beta closed issue
    expect(
      unified.items.some(
        (i) => i.projectId === "prj_alpha" && i.id === "doc:dv_2",
      ),
    ).toBe(true);
    expect(
      unified.items.some(
        (i) => i.projectId === "prj_beta" && i.id === "beat:prj_beta:beat_beta_1",
      ),
    ).toBe(true);
    expect(
      unified.items.some(
        (i) => i.projectId === "prj_beta" && i.id === "closed:iss_b1",
      ),
    ).toBe(true);

    // Excludes killed and stranger projects
    expect(
      unified.items.some(
        (i) => i.projectId === "prj_killed" || i.projectId === "prj_stranger",
      ),
    ).toBe(false);

    // Never leaks unchanged full-document text or closureReceipt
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
