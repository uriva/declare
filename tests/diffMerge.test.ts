import { describe, expect, it } from "vitest";
import {
  buildWordDiffRows,
  compactDiffLines,
  computeProposedDocDiff,
  diffLines,
  diffWords,
  hasConflictMarkers,
  mergeThreeWay,
} from "../worker/lib/diff";

describe("mergeThreeWay", () => {
  it("cleanly merges non-overlapping edits on different sections", () => {
    const base = [
      "# Project",
      "",
      "# Goals",
      "- Reach $5k MRR.",
      "",
      "# Marketing",
      "- Post twice a week on X.",
      "- Track relevant threads.",
    ].join("\n");

    const theirs = [
      "# Project",
      "",
      "# Goals",
      "- Reach $10k MRR.",
      "",
      "# Marketing",
      "- Post twice a week on X.",
      "- Track relevant threads.",
    ].join("\n");

    const ours = [
      "# Project",
      "",
      "# Goals",
      "- Reach $5k MRR.",
      "",
      "# Marketing",
      "- Post twice a week on X.",
      "- Automated alerts monitor relevant conversations.",
    ].join("\n");

    const res = mergeThreeWay(base, theirs, ours);
    expect(res.hasConflicts).toBe(false);
    expect(res.conflictCount).toBe(0);
    expect(res.merged).toContain("- Reach $10k MRR.");
    expect(res.merged).toContain("- Automated alerts monitor relevant conversations.");
  });

  it("cleanly merges adjacent edit + appended bullet (like concurrent Claire + human edit)", () => {
    const base = [
      "# Marketing",
      "- Post twice a week on X.",
      "- Track relevant threads.",
    ].join("\n");

    // Claire appends a new bullet at the end
    const theirs = [
      "# Marketing",
      "- Post twice a week on X.",
      "- Track relevant threads.",
      "- Founder response is a rare resource and should be used sparingly.",
    ].join("\n");

    // Human edits the previous line in edit mode
    const ours = [
      "# Marketing",
      "- Post twice a week on X.",
      "- Automated alerts monitor relevant conversations across social channels.",
    ].join("\n");

    const res = mergeThreeWay(base, theirs, ours);
    expect(res.hasConflicts).toBe(false);
    expect(res.merged).toBe(
      [
        "# Marketing",
        "- Post twice a week on X.",
        "- Automated alerts monitor relevant conversations across social channels.",
        "- Founder response is a rare resource and should be used sparingly.",
      ].join("\n"),
    );
  });

  it("deduplicates identical overlapping edits without conflict", () => {
    const base = "Line 1\nOld line\nLine 3";
    const theirs = "Line 1\nSame new line\nLine 3";
    const ours = "Line 1\nSame new line\nLine 3";

    const res = mergeThreeWay(base, theirs, ours);
    expect(res.hasConflicts).toBe(false);
    expect(res.merged).toBe("Line 1\nSame new line\nLine 3");
  });

  it("emits clear conflict markers when both sides edit the same line differently", () => {
    const base = "# Goals\n- Reach $5k MRR.\n- Ship fast.";
    const theirs = "# Goals\n- Reach $10k MRR.\n- Ship fast.";
    const ours = "# Goals\n- Reach $8k MRR.\n- Ship fast.";

    const res = mergeThreeWay(base, theirs, ours, {
      oursLabel: "Your draft",
      theirsLabel: "v4 (claire)",
    });

    expect(res.hasConflicts).toBe(true);
    expect(res.conflictCount).toBe(1);
    expect(hasConflictMarkers(res.merged)).toBe(true);
    expect(res.merged).toContain("<<<<<<< Your draft\n- Reach $8k MRR.\n=======\n- Reach $10k MRR.\n>>>>>>> v4 (claire)");
    expect(res.merged).toContain("- Ship fast.");
  });

  it("detects conflict markers accurately", () => {
    expect(hasConflictMarkers("plain markdown\n---\n# Page")).toBe(false);
    expect(
      hasConflictMarkers("<<<<<<< Your draft\na\n=======\nb\n>>>>>>> v2 (claire)"),
    ).toBe(true);
  });

  it("diffs and 3-way merges large 600+ line documents accurately without hitting the old 250k cell bailout", () => {
    const baseLines = Array.from({ length: 620 }, (_, i) => `Line ${i + 1}: steady project content`);
    const base = baseLines.join("\n");

    const theirsLines = [...baseLines];
    theirsLines.splice(400, 0, ...Array.from({ length: 120 }, (_, i) => `Widget line ${i + 1}`));
    const theirs = theirsLines.join("\n");

    const oursLines = [...baseLines];
    oursLines[12] = "Line 13: updated Basics fact";
    oursLines[580] = "Line 581: updated Constraints rule";
    const ours = oursLines.join("\n");

    // 620 x 740 = 458,800 (> old 250k bailout); must show only the 120 added lines, not -620/+740
    const compact = compactDiffLines(base, theirs, 2);
    expect(compact.filter((d) => d.type === "add").length).toBe(120);
    expect(compact.filter((d) => d.type === "remove").length).toBe(0);

    // Non-overlapping 3-way merge on >600-line doc must succeed cleanly
    const merged = mergeThreeWay(base, theirs, ours);
    expect(merged.hasConflicts).toBe(false);
    expect(merged.merged).toContain("Line 13: updated Basics fact");
    expect(merged.merged).toContain("Line 581: updated Constraints rule");
    expect(merged.merged).toContain("Widget line 120");
  });

  it("rebases stale-base proposedDocEdit onto latestDoc so concurrent additions are not shown as deletions", () => {
    const v24 = Array.from({ length: 445 }, (_, i) => `Doc line ${i + 1}`).join("\n");

    // Another issue (#21) merges +121 lines (creating 566-line v26) while #22 is still open
    const v26Lines = v24.split("\n");
    v26Lines.splice(300, 0, ...Array.from({ length: 121 }, (_, i) => `Prod exception widget ${i + 1}`));
    const v26 = v26Lines.join("\n");

    // Issue #22's proposal was drafted against v24 and only adds 1 Basics line and 1 Constraints line
    const propLines = v24.split("\n");
    propLines.splice(25, 0, "- Automated GitHub issues fact in Basics");
    propLines.splice(420, 0, "- Handle system-created GitHub issues in Constraints");
    const proposed = propLines.join("\n");

    const preview = computeProposedDocDiff(v26, proposed, "# Goals", v24, 2);
    expect(preview.rebasedFromBase).toBe(true);
    expect(preview.additions).toBe(2);
    expect(preview.removals).toBe(0);
    expect(
      preview.items.some(
        (d) => d.type === "add" && d.text === "- Automated GitHub issues fact in Basics",
      ),
    ).toBe(true);
    expect(
      preview.items.some(
        (d) =>
          d.type === "add" &&
          d.text === "- Handle system-created GitHub issues in Constraints",
      ),
    ).toBe(true);

    // And when a proposal IS already based on latestDoc (v26), do not rebase against older v24
    const freshLines = v26.split("\n");
    freshLines.splice(10, 0, "- Fresh note on latest");
    const freshPreview = computeProposedDocDiff(v26, freshLines.join("\n"), null, v24, 2);
    expect(freshPreview.rebasedFromBase).toBe(false);
    expect(freshPreview.additions).toBe(1);
    expect(freshPreview.removals).toBe(0);
  });

  it("preserves exact line reconstruction on Myers diffLines", () => {
    const before = "a\nb\nc\nd\ne\nf";
    const after = "a\nx\nc\nd\ny\nz\nf";
    const d = diffLines(before, after);
    const reconBefore = d.filter((l) => l.type !== "add").map((l) => l.text).join("\n");
    const reconAfter = d.filter((l) => l.type !== "remove").map((l) => l.text).join("\n");
    expect(reconBefore).toBe(before);
    expect(reconAfter).toBe(after);
  });

  it("highlights only changed words within modified lines", () => {
    const before =
      "# Goals\n- Convert at least 5% of started Stripe checkouts into paid subscriptions.\n- Keep latency low.";
    const after =
      "# Goals\n- Convert at least 8% of started Stripe checkouts into annual subscriptions.\n- Keep latency low.";

    const rows = buildWordDiffRows(diffLines(before, after));
    expect(rows).toEqual([
      { type: "same", text: "# Goals" },
      {
        type: "modify",
        segments: [
          { type: "same", text: "- Convert at least " },
          { type: "remove", text: "5" },
          { type: "add", text: "8" },
          { type: "same", text: "% of started Stripe checkouts into " },
          { type: "remove", text: "paid" },
          { type: "add", text: "annual" },
          { type: "same", text: " subscriptions." },
        ],
      },
      { type: "same", text: "- Keep latency low." },
    ]);
  });

  it("keeps completely unrelated replaced lines as full remove/add rows and pairs edits next to insertions", () => {
    const unrelated = buildWordDiffRows(
      diffLines("- Launch on Product Hunt.", "## Analytics Stack"),
    );
    expect(unrelated).toEqual([
      { type: "remove", text: "- Launch on Product Hunt." },
      { type: "add", text: "## Analytics Stack" },
    ]);

    const editPlusAdd = buildWordDiffRows(
      diffLines(
        "- Reach 100 active users.",
        "- Reach 500 active users.\n- Keep churn below 3%.",
      ),
    );
    expect(editPlusAdd).toEqual([
      {
        type: "modify",
        segments: [
          { type: "same", text: "- Reach " },
          { type: "remove", text: "100" },
          { type: "add", text: "500" },
          { type: "same", text: " active users." },
        ],
      },
      { type: "add", text: "- Keep churn below 3%." },
    ]);
  });

  it("reconstructs both sides cleanly with diffWords", () => {
    const before = "Ship v1 by Friday (strictly under $500).";
    const after = "Ship v2 by Monday (under $250).";
    const segs = diffWords(before, after);
    expect(segs.filter((s) => s.type !== "add").map((s) => s.text).join("")).toBe(before);
    expect(segs.filter((s) => s.type !== "remove").map((s) => s.text).join("")).toBe(after);
  });
});
