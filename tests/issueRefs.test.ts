import { describe, expect, it } from "vitest";
import { rewriteIssueRefs } from "../src/lib/issueRefs";

describe("rewriteIssueRefs", () => {
  it("links standalone declare issue numbers like #3 and Issue #4", () => {
    const valid = new Set([1, 2, 3, 4, 6]);
    expect(
      rewriteIssueRefs("Should I close #3 and focus on #4?", valid),
    ).toBe("Should I close [#3](#issue-ref:3) and focus on [#4](#issue-ref:4)?");

    expect(rewriteIssueRefs("See Issue #6 (#3)", valid)).toBe(
      "See Issue [#6](#issue-ref:6) ([#3](#issue-ref:3))",
    );
  });

  it("does NOT link external GitHub/PR references or nonexistent issue numbers", () => {
    const valid = new Set([1, 2, 3, 4, 6]);
    const input = [
      "Compare github#3, gh#3, and acme/other-repo#3 with #3.",
      "Also ignore PR #3, GitHub #3, GitHub issue #3, and #517.",
      "Keep `#3` in inline code and [already linked #3](https://example.com) and https://github.com/u/r/issues/3#3 untouched.",
    ].join("\n");

    const out = rewriteIssueRefs(input, valid);
    expect(out).toContain("Compare github#3, gh#3, and acme/other-repo#3 with [#3](#issue-ref:3).");
    expect(out).toContain("Also ignore PR #3, GitHub #3, GitHub issue #3, and #517.");
    expect(out).toContain("Keep `#3` in inline code");
    expect(out).toContain("[already linked #3](https://example.com)");
    expect(out).toContain("https://github.com/u/r/issues/3#3");
  });

  it("leaves fenced code blocks untouched", () => {
    const input = "Check #2:\n```\n#2 inside code\n```";
    expect(rewriteIssueRefs(input, new Set([2]))).toBe(
      "Check [#2](#issue-ref:2):\n```\n#2 inside code\n```",
    );
  });
});
