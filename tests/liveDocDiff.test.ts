import { describe, expect, it } from "vitest";
import type { DocVersion } from "../src/types";
import {
  findRecentClaireEditBase,
  isClaireAuthor,
  resolveLiveClaireDiff,
} from "../src/lib/liveDocDiff";

const makeVersion = (
  version: number,
  author: string,
  content: string,
  createdAt: number,
): DocVersion => ({
  id: `doc_${version}`,
  projectId: "prj_1",
  version,
  content,
  commitMessage: `Update v${version}`,
  author,
  reason: null,
  issueNumber: null,
  createdAt,
});

describe("liveDocDiff", () => {
  it("identifies Claire and bot authors", () => {
    expect(isClaireAuthor("claire")).toBe(true);
    expect(isClaireAuthor("Claire")).toBe(true);
    expect(isClaireAuthor("bot:worker")).toBe(true);
    expect(isClaireAuthor("owner@example.com")).toBe(false);
    expect(isClaireAuthor(null)).toBe(false);
  });

  it("walks back a contiguous recent Claire editing burst to the pre-edit baseline", () => {
    const now = 1_000_000;
    const versions = [
      makeVersion(4, "claire", "# App\n- Goal A2\n- Goal B", now - 5_000),
      makeVersion(3, "claire", "# App\n- Goal A2", now - 20_000),
      makeVersion(2, "owner@example.com", "# App\n- Goal A", now - 60_000),
      makeVersion(1, "owner@example.com", "# App\n", now - 120_000),
    ];

    const base = findRecentClaireEditBase(versions, now);
    expect(base?.version).toBe(2);

    const live = resolveLiveClaireDiff({
      versions,
      baselineVersionNumber: null,
      dismissedAtVersion: null,
      isClaireActive: true,
      now,
    });
    expect(live?.baseVersion.version).toBe(2);
    expect(live?.latestVersion.version).toBe(4);
    expect(live?.additions).toBe(2);
    expect(live?.removals).toBe(1);
  });

  it("shows live diff when Claire commits while watching even after the run finishes", () => {
    const now = 2_000_000;
    const versions = [
      makeVersion(3, "claire", "# App\n- Reach 500 users", now - 1_000),
      makeVersion(2, "owner@example.com", "# App\n- Reach 100 users", now - 30_000),
    ];

    const live = resolveLiveClaireDiff({
      versions,
      baselineVersionNumber: 2,
      dismissedAtVersion: null,
      isClaireActive: false,
      now,
    });
    expect(live?.baseVersion.version).toBe(2);
    expect(live?.latestVersion.version).toBe(3);
    expect(live?.additions).toBe(1);
    expect(live?.removals).toBe(1);

    // Dismissing at v3 hides it until v4 arrives
    expect(
      resolveLiveClaireDiff({
        versions,
        baselineVersionNumber: 2,
        dismissedAtVersion: 3,
        isClaireActive: true,
        now,
      }),
    ).toBeNull();
  });

  it("returns null when the latest edit is by a human or has no textual diff", () => {
    const now = 3_000_000;
    const humanLatest = [
      makeVersion(2, "owner@example.com", "# App\n- Updated", now - 1_000),
      makeVersion(1, "claire", "# App\n- Old", now - 10_000),
    ];
    expect(
      resolveLiveClaireDiff({
        versions: humanLatest,
        baselineVersionNumber: 1,
        dismissedAtVersion: null,
        isClaireActive: true,
        now,
      }),
    ).toBeNull();

    const identical = [
      makeVersion(2, "claire", "# App\n- Same", now - 1_000),
      makeVersion(1, "owner@example.com", "# App\n- Same", now - 10_000),
    ];
    expect(
      resolveLiveClaireDiff({
        versions: identical,
        baselineVersionNumber: 1,
        dismissedAtVersion: null,
        isClaireActive: true,
        now,
      }),
    ).toBeNull();
  });
});
