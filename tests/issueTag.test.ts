import { describe, expect, it } from "vitest";
import {
  getDocPillPresentation,
  getTagBadgePresentation,
  resolveIssueTag,
  sanitizeTagColor,
  sanitizeTagLabel,
} from "../src/lib/issueTag";

describe("issueTag", () => {
  it("sanitizes tag labels and strips leading hashes", () => {
    expect(sanitizeTagLabel("  #billing   bug  ")).toBe("billing bug");
    expect(sanitizeTagLabel("   ")).toBeNull();
    expect(sanitizeTagLabel(null)).toBeNull();
    expect(sanitizeTagLabel("a".repeat(50))?.length).toBe(32);
  });

  it("normalizes named colors, aliases, and hex colors", () => {
    expect(sanitizeTagColor("red")).toBe("red");
    expect(sanitizeTagColor("GREEN")).toBe("emerald");
    expect(sanitizeTagColor("purple")).toBe("violet");
    expect(sanitizeTagColor("#f0a")).toBe("#ff00aa");
    expect(sanitizeTagColor("#1a2B3c")).toBe("#1a2b3c");
    expect(sanitizeTagColor("not-a-color")).toBeNull();
  });

  it("resolves custom Claire tags with legacy fallbacks", () => {
    expect(
      resolveIssueTag({
        kind: "goal_blocker",
        tagLabel: "goal",
        tagColor: "blue",
      }),
    ).toEqual({ label: "goal", color: "blue" });

    expect(
      resolveIssueTag({
        kind: "rule_violation",
        tagLabel: null,
        tagColor: null,
      }),
    ).toEqual({ label: "constraint violation", color: "red" });

    expect(
      resolveIssueTag({
        kind: "rule_violation",
        tagLabel: "billing outage",
        tagColor: "orange",
      }),
    ).toEqual({ label: "billing outage", color: "orange" });

    expect(
      resolveIssueTag({
        kind: "kill_proposal",
        tagLabel: null,
        tagColor: null,
      }),
    ).toEqual({ label: "kill proposal", color: "red" });

    expect(
      resolveIssueTag({
        kind: "goal_blocker",
        tagLabel: null,
        tagColor: null,
      }),
    ).toBeNull();
  });

  it("produces clean badge and doc pill presentations for named and hex colors", () => {
    expect(getTagBadgePresentation("emerald").className).toContain("emerald");
    expect(getTagBadgePresentation("#22c55e").style?.color).toBe("#22c55e");

    expect(
      getDocPillPresentation({ label: "goal", color: "blue" }, false).className,
    ).toContain("bg-blue-600");
    expect(getDocPillPresentation(null, true).className).toContain("bg-black");
    expect(
      getDocPillPresentation({ label: "note", color: "neutral" }, false).className,
    ).toContain("border-neutral-300");
  });
});
