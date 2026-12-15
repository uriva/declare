import { describe, expect, it } from "vitest";
import {
  groupUnreadIdsByProject,
  sortAssignedIssues,
} from "../src/lib/assignedIssues";
import type { AssignedIssueSummary } from "../src/types";

const makeIssue = (
  overrides: Partial<AssignedIssueSummary> & {
    id: string;
    projectId: string;
    projectSlug: string;
    projectName: string;
    number: number;
  },
): AssignedIssueSummary => ({
  title: `Issue #${overrides.number}`,
  updatedAt: 1000,
  isUnread: false,
  ...overrides,
});

describe("sortAssignedIssues", () => {
  it("orders unread issues first, then newest updatedAt, then higher issue number", () => {
    const readNewest = makeIssue({
      id: "i1",
      projectId: "p1",
      projectSlug: "alpha",
      projectName: "Alpha",
      number: 1,
      updatedAt: 9000,
      isUnread: false,
    });
    const unreadOlder = makeIssue({
      id: "i2",
      projectId: "p2",
      projectSlug: "beta",
      projectName: "Beta",
      number: 2,
      updatedAt: 2000,
      isUnread: true,
    });
    const unreadNewer = makeIssue({
      id: "i3",
      projectId: "p1",
      projectSlug: "alpha",
      projectName: "Alpha",
      number: 3,
      updatedAt: 5000,
      isUnread: true,
    });
    const readTieLow = makeIssue({
      id: "i4",
      projectId: "p2",
      projectSlug: "beta",
      projectName: "Beta",
      number: 4,
      updatedAt: 4000,
      isUnread: false,
    });
    const readTieHigh = makeIssue({
      id: "i5",
      projectId: "p1",
      projectSlug: "alpha",
      projectName: "Alpha",
      number: 8,
      updatedAt: 4000,
      isUnread: false,
    });

    const input = [readNewest, unreadOlder, readTieLow, unreadNewer, readTieHigh];
    const sorted = sortAssignedIssues(input);

    // Does not mutate caller array
    expect(input.map((i) => i.id)).toEqual(["i1", "i2", "i4", "i3", "i5"]);
    expect(sorted.map((i) => i.id)).toEqual(["i3", "i2", "i1", "i5", "i4"]);
  });
});

describe("groupUnreadIdsByProject", () => {
  it("groups only unread issues by projectId", () => {
    const grouped = groupUnreadIdsByProject([
      makeIssue({
        id: "a1",
        projectId: "pA",
        projectSlug: "alpha",
        projectName: "Alpha",
        number: 1,
        isUnread: true,
      }),
      makeIssue({
        id: "a2",
        projectId: "pA",
        projectSlug: "alpha",
        projectName: "Alpha",
        number: 2,
        isUnread: false,
      }),
      makeIssue({
        id: "b1",
        projectId: "pB",
        projectSlug: "beta",
        projectName: "Beta",
        number: 5,
        isUnread: true,
      }),
      makeIssue({
        id: "a3",
        projectId: "pA",
        projectSlug: "alpha",
        projectName: "Alpha",
        number: 3,
        isUnread: true,
      }),
    ]);

    expect([...grouped.entries()]).toEqual([
      ["pA", ["a1", "a3"]],
      ["pB", ["b1"]],
    ]);
  });

  it("returns an empty map when no issues are unread", () => {
    const grouped = groupUnreadIdsByProject([
      makeIssue({
        id: "a1",
        projectId: "pA",
        projectSlug: "alpha",
        projectName: "Alpha",
        number: 1,
        isUnread: false,
      }),
    ]);
    expect(grouped.size).toBe(0);
  });
});
