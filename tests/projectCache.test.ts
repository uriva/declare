import { describe, expect, it } from "vitest";
import type { Issue, ProjectDetail } from "../src/types";
import {
  getUsableCachedDetail,
  shouldPrefetchProject,
  updateCachedProjectDetail,
  type ProjectDetailCache,
} from "../src/lib/projectCache";

const makeIssue = (number: number, isUnread = false): Issue => ({
  id: `iss_${number}`,
  projectId: "prj_1",
  number,
  kind: "goal_blocker",
  tagLabel: null,
  tagColor: null,
  status: "open",
  title: `Issue ${number}`,
  body: "Details",
  docExcerpt: null,
  proposedDocEdit: null,
  actions: [],
  assigneeType: "human",
  assigneeLabel: "owner@example.com",
  workerBotId: null,
  workerConversationsLink: null,
  parentIssueId: null,
  closureReceipt: null,
  lastCheckedAt: null,
  nextWakeAt: null,
  createdAt: 1000,
  updatedAt: 1000,
  closedAt: null,
  isUnread,
  lastReadAt: null,
  comments: [],
});

const makeDetail = (projectId: string, issueNumbers: number[]): ProjectDetail => ({
  project: {
    id: projectId,
    name: projectId,
    slug: projectId,
    ownerEmail: "owner@example.com",
    status: "active",
    repoSlug: null,
    githubWebhookSecret: "",
    claireBotId: "bot_1",
    claireChatLink: null,
    claireConversationsLink: null,
    claireViewChatGroupId: null,
    maxOpenIssues: 8,
    maxHumanIssues: 5,
    createdAt: 1000,
    updatedAt: 1000,
  },
  viewerRole: "admin",
  members: [],
  versions: [],
  issues: issueNumbers.map((n) => makeIssue(n, true)),
  secrets: [],
  runs: [],
  events: [],
  movieHighlights: [],
  scheduledWakeups: [],
});

describe("projectCache", () => {
  it("hydrates cached detail only when required issue number exists", () => {
    const cache: ProjectDetailCache = new Map();
    const detail = makeDetail("prj_b", [12, 33]);
    cache.set("prj_b", { detail, fetchedAt: 10_000 });

    expect(getUsableCachedDetail(cache, "prj_missing")).toBeNull();
    expect(getUsableCachedDetail(cache, "prj_b")).toBe(detail);
    expect(getUsableCachedDetail(cache, "prj_b", 33)).toBe(detail);
    expect(getUsableCachedDetail(cache, "prj_b", 99)).toBeNull();
  });

  it("prefetches when uncached, stale, or missing the target issue", () => {
    const cache: ProjectDetailCache = new Map();
    expect(shouldPrefetchProject(cache, "prj_b", 33, 20_000, 15_000)).toBe(true);

    cache.set("prj_b", { detail: makeDetail("prj_b", [12, 33]), fetchedAt: 10_000 });

    // Fresh cache containing target issue -> skip prefetch
    expect(shouldPrefetchProject(cache, "prj_b", 33, 20_000, 15_000)).toBe(false);
    // Fresh cache missing target issue -> must prefetch
    expect(shouldPrefetchProject(cache, "prj_b", 42, 20_000, 15_000)).toBe(true);
    // Stale cache -> must prefetch
    expect(shouldPrefetchProject(cache, "prj_b", 33, 25_000, 15_000)).toBe(true);
  });

  it("applies optimistic updates without resetting fetchedAt", () => {
    const cache: ProjectDetailCache = new Map();
    cache.set("prj_b", { detail: makeDetail("prj_b", [33]), fetchedAt: 10_000 });

    updateCachedProjectDetail(cache, "prj_b", (prev) => ({
      ...prev,
      issues: prev.issues.map((i) =>
        i.number === 33 ? { ...i, isUnread: false } : i,
      ),
    }));

    const entry = cache.get("prj_b");
    expect(entry?.fetchedAt).toBe(10_000);
    expect(entry?.detail.issues[0].isUnread).toBe(false);
  });
});
