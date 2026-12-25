import { describe, expect, it } from "vitest";
import type {
  DocVersion,
  Issue,
  IssueComment,
  LedgerEvent,
  Project,
  ProjectMember,
  ProjectSchedule,
  ProjectUsageCompact,
  VaultSecret,
} from "../src/types";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
const SKILL_MD = readFileSync(
  resolve(process.cwd(), "skills/declare/SKILL.md"),
  "utf8",
);
import { collapseDocumentWidgets } from "../src/lib/widgetSpec";
import { formatUnifiedDiff } from "../worker/lib/diff";
import {
  buildCompactProjectState,
  buildDocumentReadResult,
  buildIssueDetailResult,
  compactIssueMutationReceipt,
  DEFAULT_STATE_MAX_PRETTY_CHARS,
} from "../worker/lib/projectState";

const makeProject = (): Project => ({
  id: "prj_synthetic_001",
  slug: "acme-app",
  name: "Acme App",
  ownerEmail: "owner@example.test",
  status: "active",
  repoSlug: "acme/app",
  githubWebhookSecret: "secret",
  claireBotId: "bot_1",
  claireChatLink: null,
  claireConversationsLink: null,
  claireViewChatGroupId: null,
  maxOpenIssues: 30,
  maxHumanIssues: 3,
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_100_000,
});

const makeMembers = (): ProjectMember[] => [
  {
    projectId: "prj_synthetic_001",
    email: "owner@example.test",
    role: "admin",
    invitedBy: null,
    createdAt: 1_700_000_000_000,
  },
];

const makeVaultSecrets = (): VaultSecret[] => [
  {
    id: "sec_1",
    projectId: "prj_synthetic_001",
    name: "GITHUB_TOKEN",
    hosts: ["api.github.com"],
    hint: "ghp_…1234",
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  },
];

const makeLargeDoc = (extraLine = ""): string => {
  const pages = [
    `# Acme App\n\nDeclarative workspace for Acme.\n\n- [[Basics]]\n- [[Goals]]\n- [[Constraints]]\n- [[Pricing]]`,
    `# Basics\n\n${Array.from({ length: 95 }, (_, i) => `- Fact ${i + 1}: durable baseline detail about Acme service module ${i + 1}.`).join("\n")}`,
    `# Goals\n\n${Array.from({ length: 95 }, (_, i) => `- Goal ${i + 1}: measurable conversion and retention objective number ${i + 1}.`).join("\n")}${extraLine ? `\n${extraLine}` : ""}`,
    `# Constraints\n\n${Array.from({ length: 95 }, (_, i) => `- Constraint ${i + 1}: invariant rule that must always hold in production ${i + 1}.`).join("\n")}`,
    `# Pricing\n\n${Array.from({ length: 95 }, (_, i) => `- Tier ${i + 1}: transparent pricing detail for plan variant ${i + 1}.`).join("\n")}`,
  ];
  return pages.join("\n\n---\n\n");
};

const makeDocVersion = (version: number, content: string): DocVersion => ({
  id: `doc_v${version}`,
  projectId: "prj_synthetic_001",
  version,
  content,
  commitMessage: `Update v${version}`,
  author: "owner@example.test",
  reason: null,
  issueNumber: null,
  createdAt: 1_700_000_000_000 + version * 1000,
});

const makeComment = (
  issueId: string,
  idx: number,
  overrides: Partial<IssueComment> = {},
): IssueComment => ({
  id: `cmt_${issueId}_${idx}`,
  issueId,
  projectId: "prj_synthetic_001",
  author: idx % 2 === 0 ? "claire" : "owner@example.test",
  body: `Comment #${idx} on ${issueId}: checked live telemetry and verified next concrete step with details.`.repeat(4),
  receipt: `commit:abc123${idx} url:https://example.test/pr/${idx} verified:true`.repeat(3),
  proposedDocEdit: null,
  actions: [],
  createdAt: 1_700_000_000_000 + idx * 1000,
  ...overrides,
});

const makeIssue = (
  num: number,
  status: "open" | "closed",
  commentCount: number,
  proposedDocEdit: string | null = null,
): Issue => {
  const id = `iss_${num}`;
  const comments: IssueComment[] = Array.from({ length: commentCount }, (_, i) =>
    makeComment(id, i + 1, {
      proposedDocEdit:
        proposedDocEdit && i === commentCount - 1 ? proposedDocEdit : null,
    }),
  );
  return {
    id,
    projectId: "prj_synthetic_001",
    number: num,
    title: `Synthetic issue #${num} tracking a concrete goal lever`,
    body: `Detailed plain-English summary for issue #${num} explaining observed evidence and the next action.`.repeat(5),
    kind: "goal_blocker",
    tagLabel: "growth",
    tagColor: "blue",
    status,
    assigneeType: num % 3 === 0 ? "human" : "bot",
    assigneeLabel: num % 3 === 0 ? "owner@example.test" : "claire",
    workerBotId: null,
    workerConversationsLink: null,
    parentIssueId: null,
    docExcerpt: `Goal ${num}`,
    proposedDocEdit,
    actions: [],
    closureReceipt:
      status === "closed"
        ? `Merged PR #${num} and verified live metric shift on https://example.test/check/${num}`
        : null,
    lastCheckedAt: null,
    nextWakeAt: null,
    createdAt: 1_700_000_000_000 + num * 1000,
    updatedAt: 1_700_000_050_000 + num * 1000,
    closedAt: status === "closed" ? 1_700_000_080_000 + num * 1000 : null,
    comments,
  };
};

const makeEvents = (count: number): LedgerEvent[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `evt_${i + 1}`,
    projectId: "prj_synthetic_001",
    timestamp: 1_700_000_100_000 - i * 1000,
    actor: "claire",
    action: "issue.commented",
    summary: `Updated issue #${i + 1} with live check results and follow-up details.`,
    targetType: "issue",
    targetId: `iss_${i + 1}`,
    causeEventId: null,
    metadata: { verbose: "x".repeat(200) },
  }));

describe("bounded read_project_state, read_document, and read_issue", () => {
  it("inlines small documents directly while summarizing closed issues", () => {
    const smallDocV1 = "# Acme\n\n- [[Goals]]\n\n---\n\n# Goals\n\n- Reach 10 active teams.";
    const smallDocV2 = "# Acme\n\n- [[Goals]]\n\n---\n\n# Goals\n\n- Reach 25 active teams.";
    const state = buildCompactProjectState({
      project: makeProject(),
      members: makeMembers(),
      vaultSecrets: makeVaultSecrets(),
      latest: makeDocVersion(2, smallDocV2),
      previous: makeDocVersion(1, smallDocV1),
      issues: [makeIssue(2, "open", 1), makeIssue(1, "closed", 5, smallDocV2)],
      events: makeEvents(3),
    });

    const doc = state.latestDocument as Record<string, unknown>;
    expect(doc.content).toBe(smallDocV2);
    expect(doc.truncated).toBeUndefined();
    expect(state.diffFromPrevious).toContain("+ - Reach 25 active teams.");

    const closed = state.recentlyClosedIssues as Array<Record<string, unknown>>;
    expect(closed).toHaveLength(1);
    expect(closed[0].comments).toBeUndefined();
    expect(closed[0].proposedDocEdit).toBeUndefined();
    expect(closed[0].commentCount).toBe(5);
  });

  it("bounds a >350KB raw project snapshot comfortably under the 20KB scratchpad spill threshold", () => {
    const prevDoc = makeLargeDoc();
    const latestDoc = makeLargeDoc("- Goal 81: ship compact state reads with zero scratchpad spill.");
    expect(latestDoc.length).toBeGreaterThan(22_000);

    const openIssues = [
      makeIssue(51, "open", 0),
      makeIssue(50, "open", 3),
      makeIssue(49, "open", 2, latestDoc),
      makeIssue(26, "open", 0),
      makeIssue(15, "open", 1),
      makeIssue(13, "open", 37, prevDoc),
      makeIssue(12, "open", 13),
      makeIssue(11, "open", 12),
      makeIssue(10, "open", 10, latestDoc),
      makeIssue(6, "open", 15),
    ];
    const closedIssues = [
      makeIssue(48, "closed", 2),
      makeIssue(47, "closed", 4, latestDoc),
      makeIssue(46, "closed", 10),
      makeIssue(45, "closed", 2),
      makeIssue(44, "closed", 2),
      makeIssue(43, "closed", 2, prevDoc),
      makeIssue(42, "closed", 7),
      makeIssue(41, "closed", 4),
      makeIssue(40, "closed", 2, prevDoc),
    ];

    const state = buildCompactProjectState({
      project: makeProject(),
      members: makeMembers(),
      vaultSecrets: makeVaultSecrets(),
      latest: makeDocVersion(20, latestDoc),
      previous: makeDocVersion(19, prevDoc),
      issues: [...openIssues, ...closedIssues],
      events: makeEvents(30),
    });

    const prettyJson = JSON.stringify(state, null, 2);
    expect(prettyJson.length).toBeLessThanOrEqual(DEFAULT_STATE_MAX_PRETTY_CHARS);

    const doc = state.latestDocument as Record<string, unknown>;
    expect(doc.version).toBe(20);
    expect(doc.truncated).toBe(true);
    expect(doc.content).toBeUndefined();
    expect(Array.isArray(doc.pages)).toBe(true);
    expect((doc.pages as Array<{ title: string }>).map((p) => p.title)).toEqual([
      "Acme App",
      "Basics",
      "Goals",
      "Constraints",
      "Pricing",
    ]);
    expect(
      (doc.pages as Array<{ isHome: boolean; widgetCount: number }>).map((p) => ({
        isHome: p.isHome,
        widgetCount: p.widgetCount,
      })),
    ).toEqual([
      { isHome: true, widgetCount: 0 },
      { isHome: false, widgetCount: 0 },
      { isHome: false, widgetCount: 0 },
      { isHome: false, widgetCount: 0 },
      { isHome: false, widgetCount: 0 },
    ]);

    // Diff collapses unchanged lines instead of dumping the whole 25KB document
    const diff = String(state.diffFromPrevious);
    expect(diff.length).toBeLessThan(2_000);
    expect(diff).toContain("unchanged lines");
    expect(diff).toContain("+ - Goal 81: ship compact state reads");

    // Open issues never embed raw proposedDocEdit blobs and expose omission counts
    const open = state.openIssues as Array<Record<string, unknown>>;
    expect(open).toHaveLength(10);
    const issue13 = open.find((i) => i.number === 13)!;
    expect(issue13.commentCount).toBe(37);
    expect(Number(issue13.omittedCommentCount)).toBeGreaterThanOrEqual(35);
    expect(issue13.hasProposedDocEdit).toBe(true);
    expect(issue13.proposedDocEdit).toBeUndefined();
    expect(prettyJson).not.toContain("Fact 75: durable baseline detail");

    expect(state.totalClosedIssues).toBe(9);
    expect(typeof state.readMoreHint).toBe("string");
  });

  it("stays under budget even with 30 open issues via progressive tightening", () => {
    const latestDoc = makeLargeDoc();
    const issues = Array.from({ length: 30 }, (_, i) =>
      makeIssue(i + 1, "open", 10, i % 4 === 0 ? latestDoc : null),
    );
    const state = buildCompactProjectState({
      project: makeProject(),
      members: makeMembers(),
      vaultSecrets: makeVaultSecrets(),
      latest: makeDocVersion(10, latestDoc),
      previous: makeDocVersion(9, makeLargeDoc()),
      issues,
      events: makeEvents(20),
    });

    const prettyJson = JSON.stringify(state, null, 2);
    expect(prettyJson.length).toBeLessThanOrEqual(DEFAULT_STATE_MAX_PRETTY_CHARS);
    expect((state.openIssues as unknown[]).length).toBe(30);
  });

  it("supports includeDocument=false and includeFullDocument=true overrides", () => {
    const latestDoc = makeLargeDoc();
    const omitted = buildCompactProjectState({
      project: makeProject(),
      members: makeMembers(),
      vaultSecrets: makeVaultSecrets(),
      latest: makeDocVersion(2, latestDoc),
      previous: null,
      issues: [],
      events: [],
      options: { includeDocument: false },
    });
    expect((omitted.latestDocument as Record<string, unknown>).omitted).toBe(true);
    expect((omitted.latestDocument as Record<string, unknown>).content).toBeUndefined();

    const full = buildCompactProjectState({
      project: makeProject(),
      members: makeMembers(),
      vaultSecrets: makeVaultSecrets(),
      latest: makeDocVersion(2, latestDoc),
      previous: null,
      issues: [],
      events: [],
      options: { includeFullDocument: true },
    });
    expect((full.latestDocument as Record<string, unknown>).content).toBe(latestDoc);
  });

  it("read_document reads specific pages by name/slug and paginates full raw docs losslessly", () => {
    const content = makeLargeDoc("- Goal 81: unique line");
    const doc = makeDocVersion(5, content);

    const pageRes = buildDocumentReadResult(doc, { page: "goals" });
    expect("error" in pageRes).toBe(false);
    if (!("error" in pageRes) && "page" in pageRes && pageRes.page) {
      expect(pageRes.page.title).toBe("Goals");
      expect(pageRes.page.content).toContain("Goal 81: unique line");
      expect(pageRes.page.content).not.toContain("Fact 1:");
      expect(JSON.stringify(pageRes, null, 2).length).toBeLessThan(18_000);
    }

    const missing = buildDocumentReadResult(doc, { page: "nonexistent" });
    expect("error" in missing).toBe(true);
    expect(missing.availablePages?.length).toBe(5);

    // Reconstruct full raw doc across paginated slices
    let reconstructed = "";
    let offset = 0;
    let guard = 0;
    while (guard++ < 10) {
      const chunk = buildDocumentReadResult(doc, { offset, limit: 10_000 });
      expect("content" in chunk).toBe(false);
      expect("document" in chunk).toBe(true);
      if ("document" in chunk && chunk.document) {
        reconstructed += chunk.document.content;
        if (!chunk.document.hasMore) break;
        offset = chunk.document.nextOffset ?? 0;
      }
    }
    expect(reconstructed).toBe(content);
  });

  it("read_issue paginates comments (newest window by default) and returns compact proposedDocEdit diff unless full text requested", () => {
    const currentDoc = makeLargeDoc();
    const proposedDoc = makeLargeDoc("- Goal 81: owner-approved addition");
    const issue = makeIssue(13, "open", 25, proposedDoc);

    const defaultView = buildIssueDetailResult(issue, currentDoc);
    expect("body" in defaultView).toBe(false);
    expect("content" in defaultView).toBe(false);
    expect(defaultView.totalComments).toBe(25);
    expect(defaultView.commentOffset).toBe(10);
    expect(defaultView.hasEarlierComments).toBe(true);
    expect(defaultView.hasMoreComments).toBe(false);
    expect((defaultView.comments as unknown[]).length).toBe(15);
    const issueObj = defaultView.issue as Record<string, unknown>;
    expect(issueObj.hasProposedDocEdit).toBe(true);
    expect(issueObj.proposedDocEdit).toBeUndefined();
    expect(String(issueObj.latestProposedDocEditDiff)).toContain(
      "+ - Goal 81: owner-approved addition",
    );
    expect(JSON.stringify(defaultView, null, 2).length).toBeLessThan(18_000);

    const firstPage = buildIssueDetailResult(issue, currentDoc, {
      commentOffset: 0,
      commentLimit: 5,
    });
    expect(firstPage.commentOffset).toBe(0);
    expect(firstPage.hasEarlierComments).toBe(false);
    expect(firstPage.hasMoreComments).toBe(true);
    expect((firstPage.comments as Array<{ id: string }>)[0].id).toBe("cmt_iss_13_1");

    const withFullProposal = buildIssueDetailResult(issue, currentDoc, {
      commentLimit: 3,
      includeProposedDocEdit: true,
    });
    const lastComment = (
      withFullProposal.comments as Array<Record<string, unknown>>
    )[2];
    expect(lastComment.proposedDocEdit).toBe(proposedDoc);
  });

  it("compactIssueMutationReceipt strips comments and proposedDocEdit blobs", () => {
    const bigDoc = makeLargeDoc();
    const issue = makeIssue(49, "open", 12, bigDoc);
    const receipt = compactIssueMutationReceipt(issue);
    expect(receipt.id).toBe("iss_49");
    expect(receipt.number).toBe(49);
    expect(receipt.commentCount).toBe(12);
    expect(receipt.hasProposedDocEdit).toBe(true);
    expect("comments" in receipt).toBe(false);
    expect("proposedDocEdit" in receipt).toBe(false);
  });

  it("formatUnifiedDiff collapses unchanged lines and honors maxChars", () => {
    const before = makeLargeDoc();
    const after = makeLargeDoc("- Added final goal");
    const diff = formatUnifiedDiff(before, after, { context: 2, maxChars: 600 });
    expect(diff).toContain("unchanged lines");
    expect(diff).toContain("+ - Added final goal");
    expect(diff.length).toBeLessThanOrEqual(600);
  });

  it("collapses verbose widget code in read_project_state so all declarative prose and rules stay visible under budget", () => {
    const bigWidget = (title: string) =>
      [
        "```widget",
        `// title: ${title}`,
        "// link: https://analytics.example.test/project/1",
        "// secrets: token=ANALYTICS_TOKEN",
        "// refresh: 10m",
        `main = (token: string) => { query = "${"SELECT metric FROM events WHERE ".repeat(110)}1=1"; return { value: "42", chart: "line" } }`,
        "```",
      ].join("\n");

    const widgetHeavyDoc = [
      "# Acme App\n\n- [[Basics]]\n- [[Goals]]\n- [[Marketing]]",
      `# Basics\n\n${"Durable product facts and pricing tiers. ".repeat(30)}`,
      [
        "# Goals",
        "Reach 50 active paying customers ($1,500 MRR).",
        bigWidget("Monthly Recurring Revenue"),
        bigWidget("Paywall to Checkout"),
        bigWidget("Daily Active Agents"),
        bigWidget("Funnel Breakdown"),
        bigWidget("Traffic Sources"),
        bigWidget("Search & AI Discovery"),
        "Every new paying customer, plan upgrade, credit-pack purchase, and cancellation is analyzed and relayed to the team in its own dedicated issue.",
      ].join("\n\n"),
      `# Marketing\n\n${"Channel rules and acquisition guardrails. ".repeat(40)}`,
    ].join("\n\n---\n\n");

    expect(widgetHeavyDoc.length).toBeGreaterThan(25_000);

    const collapsed = collapseDocumentWidgets(widgetHeavyDoc);
    expect(collapsed.widgetCount).toBe(6);
    expect(collapsed.content).toContain("[widget: Monthly Recurring Revenue]");
    expect(collapsed.content).not.toContain("SELECT metric FROM events");

    const state = buildCompactProjectState({
      project: makeProject(),
      members: makeMembers(),
      vaultSecrets: makeVaultSecrets(),
      latest: makeDocVersion(36, widgetHeavyDoc),
      previous: makeDocVersion(35, widgetHeavyDoc),
      issues: [
        ...Array.from({ length: 8 }, (_, i) => makeIssue(i + 1, "open", 4)),
        ...Array.from({ length: 8 }, (_, i) => makeIssue(i + 20, "closed", 2)),
      ],
      events: makeEvents(12),
    });

    const prettyJson = JSON.stringify(state, null, 2);
    expect(prettyJson.length).toBeLessThanOrEqual(DEFAULT_STATE_MAX_PRETTY_CHARS);

    const doc = state.latestDocument as Record<string, unknown>;
    expect(doc.widgetsCollapsed).toBe(true);
    expect(doc.truncated).toBeUndefined();
    expect(doc.content).toBeUndefined();
    expect(typeof doc.proseContent).toBe("string");
    expect(String(doc.proseContent)).toContain(
      "Every new paying customer, plan upgrade, credit-pack purchase, and cancellation is analyzed and relayed to the team in its own dedicated issue.",
    );
    expect(String(doc.proseContent)).toContain("[widget: Monthly Recurring Revenue]");
    expect(String(doc.proseContent)).not.toContain("SELECT metric FROM events");
    expect(String(state.readMoreHint)).toContain("read_document");

    const full = buildCompactProjectState({
      project: makeProject(),
      members: makeMembers(),
      vaultSecrets: makeVaultSecrets(),
      latest: makeDocVersion(36, widgetHeavyDoc),
      previous: null,
      issues: [],
      events: [],
      options: { includeFullDocument: true },
    });
    expect((full.latestDocument as Record<string, unknown>).content).toBe(
      widgetHeavyDoc,
    );
  });

  it("includes compact usage burn summary and oneShot schedule flags under the 18KB budget", () => {
    const latestDoc = makeLargeDoc();
    const issues = Array.from({ length: 12 }, (_, i) =>
      makeIssue(i + 1, "open", 6, i % 3 === 0 ? latestDoc : null),
    );
    const usage: ProjectUsageCompact = {
      last1h: {
        turns: 2,
        uncachedTokens: 15_000,
        cachedTokens: 120_000,
        totalTokens: 135_000,
        costUsd: null,
        avgUncachedTokensPerTurn: 7_500,
      },
      last24h: {
        turns: 8,
        uncachedTokens: 60_000,
        cachedTokens: 420_000,
        totalTokens: 480_000,
        costUsd: 0.42,
        avgUncachedTokensPerTurn: 7_500,
        uncachedTokensPerHour: 2_500,
      },
      last7d: {
        turns: 20,
        uncachedTokens: 150_000,
        cachedTokens: 1_050_000,
        totalTokens: 1_200_000,
        costUsd: 1.1,
        avgUncachedTokensPerTurn: 7_500,
        uncachedTokensPerDay: 21_429,
      },
      allTime: {
        turns: 40,
        uncachedTokens: 300_000,
        cachedTokens: 2_100_000,
        totalTokens: 2_400_000,
        costUsd: 2.5,
        avgUncachedTokensPerTurn: 7_500,
      },
      lastTurnAt: 1_700_000_090_000,
    };
    const schedules: ProjectSchedule[] = [
      {
        id: "sch_recur",
        projectId: "prj_synthetic_001",
        name: "Daily check",
        prompt: "Check metrics",
        intervalMinutes: 1440,
        nextRunAt: 1_700_086_400_000,
        lastRunAt: null,
        enabled: true,
        createdBy: "claire",
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      },
      {
        id: "sch_once",
        projectId: "prj_synthetic_001",
        name: "Resume growth backlog",
        prompt: "Continue lower-priority levers if burn is normal",
        intervalMinutes: 0,
        oneShot: true,
        nextRunAt: 1_700_043_200_000,
        lastRunAt: null,
        enabled: true,
        createdBy: "claire",
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      },
    ];

    const state = buildCompactProjectState({
      project: makeProject(),
      members: makeMembers(),
      vaultSecrets: makeVaultSecrets(),
      latest: makeDocVersion(10, latestDoc),
      previous: makeDocVersion(9, makeLargeDoc()),
      issues,
      events: makeEvents(20),
      schedules,
      usage,
    });

    const prettyJson = JSON.stringify(state, null, 2);
    expect(prettyJson.length).toBeLessThanOrEqual(DEFAULT_STATE_MAX_PRETTY_CHARS);
    expect(state.usage).toEqual({
      last1h: {
        turns: 2,
        uncachedTokens: 15_000,
        cachedTokens: 120_000,
        totalTokens: 135_000,
        avgUncachedTokensPerTurn: 7_500,
      },
      last24h: {
        turns: 8,
        uncachedTokens: 60_000,
        cachedTokens: 420_000,
        totalTokens: 480_000,
        costUsd: 0.42,
        avgUncachedTokensPerTurn: 7_500,
        uncachedTokensPerHour: 2_500,
      },
      last7d: {
        turns: 20,
        uncachedTokens: 150_000,
        cachedTokens: 1_050_000,
        totalTokens: 1_200_000,
        costUsd: 1.1,
        avgUncachedTokensPerTurn: 7_500,
        uncachedTokensPerDay: 21_429,
      },
      allTime: {
        turns: 40,
        uncachedTokens: 300_000,
        cachedTokens: 2_100_000,
        totalTokens: 2_400_000,
        costUsd: 2.5,
        avgUncachedTokensPerTurn: 7_500,
      },
      lastTurnAt: 1_700_000_090_000,
    });

    const stateSchedules = state.schedules as Array<Record<string, unknown>>;
    expect(stateSchedules[0].oneShot).toBeUndefined();
    expect(stateSchedules[1].oneShot).toBe(true);
    expect(stateSchedules[1].intervalMinutes).toBe(0);
  });

  it("documents state, doc, issue, lock, and webhook CLI commands in the declare skill", () => {
    expect(SKILL_MD).toContain("dcl state");
    expect(SKILL_MD).toContain("dcl doc read");
    expect(SKILL_MD).toContain("dcl issue read");
    expect(SKILL_MD).toContain("dcl lock acquire");
    expect(SKILL_MD).toContain("dcl webhook create");
  });
});
