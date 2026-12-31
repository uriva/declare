import { describe, expect, it } from "vitest";
import {
  getDashboardGridClass,
  inferWidgetCardSize,
  parseDashboardLayout,
} from "../src/lib/dashboardLayout";

const STATIC_LINE_WIDGET = (title: string) =>
  `\`\`\`widget\n${JSON.stringify({
    title,
    value: "142",
    chart: "line",
    series: [
      { label: "Dec 1", value: 100 },
      { label: "Dec 2", value: 142 },
    ],
  })}\n\`\`\``;

const STATIC_KPI_WIDGET = (title: string, chart: "none" | "progress" = "none") =>
  `\`\`\`widget\n${JSON.stringify(
    chart === "progress"
      ? { title, value: "$600", current: 600, target: 1000, chart: "progress" }
      : { title, value: "42", delta: "+12%", chart: "none" },
  )}\n\`\`\``;

const STATIC_TABLE_WIDGET = (title: string, colCount: number) =>
  `\`\`\`widget\n${JSON.stringify({
    title,
    value: "10 stores",
    chart: "table",
    columns: Array.from({ length: colCount }, (_, i) => ({
      key: `c${i}`,
      label: `Col ${i}`,
    })),
    rows: [
      Object.fromEntries(
        Array.from({ length: colCount }, (_, i) => [`c${i}`, i === 0 ? "A" : i]),
      ),
    ],
  })}\n\`\`\``;

describe("inferWidgetCardSize", () => {
  it("classifies static KPI/progress as compact, rich charts as standard, and 4+ column tables as wide", () => {
    expect(
      inferWidgetCardSize(
        JSON.stringify({ title: "MRR", value: "$1,200", chart: "none" }),
      ),
    ).toBe("compact");
    expect(
      inferWidgetCardSize(
        JSON.stringify({
          title: "Goal",
          value: "60%",
          current: 60,
          target: 100,
          chart: "progress",
        }),
      ),
    ).toBe("compact");
    expect(
      inferWidgetCardSize(
        JSON.stringify({
          title: "DAU",
          value: "142",
          chart: "line",
          series: [{ label: "Dec 1", value: 142 }],
        }),
      ),
    ).toBe("standard");
    expect(
      inferWidgetCardSize(
        JSON.stringify({
          title: "Compact table",
          value: "3",
          chart: "table",
          columns: [
            { key: "store", label: "Store" },
            { key: "users", label: "Users" },
            { key: "clicks", label: "Clicks" },
          ],
          rows: [{ store: "A", users: 10, clicks: 4 }],
        }),
      ),
    ).toBe("standard");
    expect(
      inferWidgetCardSize(
        JSON.stringify({
          title: "Full breakdown",
          value: "10",
          chart: "table",
          columns: [
            { key: "store", label: "Store" },
            { key: "users", label: "Users" },
            { key: "previews", label: "Previews" },
            { key: "clicks", label: "Clicks" },
            { key: "ctr", label: "CTR" },
          ],
          rows: [{ store: "A", users: 10, previews: 20, clicks: 4, ctr: "20%" }],
        }),
      ),
    ).toBe("wide");
  });

  it("handles Safescript widgets accurately even when error branches return chart: 'none'", () => {
    const safescriptLineWithErrorBranch = `
// title: Daily Active Users
main = (ph: string) => {
  if (!ph) return { value: "Error", chart: "none" };
  return {
    value: "142",
    chart: "line",
    series: [{ label: "2026-12-01", value: 142 }],
  };
}`;
    expect(inferWidgetCardSize(safescriptLineWithErrorBranch)).toBe("standard");

    const safescriptWideTable = `
// title: Performance by Store
main = (ph: string) => {
  return {
    value: "12 stores",
    chart: "table",
    columns: [
      { key: "store", label: "Store" },
      { key: "users", label: "Users", align: "right" },
      { key: "previews", label: "Previews", align: "right" },
      { key: "clicks", label: "Clicks", align: "right" },
    ],
    rows: [],
  };
}`;
    expect(inferWidgetCardSize(safescriptWideTable)).toBe("wide");

    const safescriptPureKpi = `
// title: Active Subscriptions
main = (stripe: string) => {
  return { value: "18", delta: "+2", chart: "none" };
}`;
    expect(inferWidgetCardSize(safescriptPureKpi)).toBe("compact");
  });
});

describe("parseDashboardLayout", () => {
  it("keeps prose-only and single-standard-widget dashboards at standard width", () => {
    const proseOnly = parseDashboardLayout("Checkout is up 12%.\n\n- Keep shipping");
    expect(proseOnly.isWide).toBe(false);
    expect(proseOnly.cardCount).toBe(0);

    const singleChart = parseDashboardLayout(STATIC_LINE_WIDGET("DAU"));
    expect(singleChart.isWide).toBe(false);
    expect(singleChart.cardCount).toBe(1);
  });

  it("groups 4 widgets into a balanced 2x2 grid (not 3+1 on 2xl) and 3 or 5+ widgets into 2-col/3-col", () => {
    const fourCharts = parseDashboardLayout(
      [
        STATIC_LINE_WIDGET("DAU"),
        STATIC_LINE_WIDGET("MRR"),
        STATIC_LINE_WIDGET("Signups"),
        STATIC_LINE_WIDGET("Retention"),
      ].join("\n\n"),
    );
    expect(fourCharts.isWide).toBe(true);
    expect(fourCharts.sections).toHaveLength(1);
    const grid4 = fourCharts.sections[0];
    expect(grid4.kind).toBe("grid");
    if (grid4.kind === "grid") {
      expect(getDashboardGridClass(grid4)).toBe(
        "grid grid-cols-1 lg:grid-cols-2 gap-4 lg:gap-5",
      );
    }

    const threeCharts = parseDashboardLayout(
      [
        STATIC_LINE_WIDGET("DAU"),
        STATIC_LINE_WIDGET("MRR"),
        STATIC_LINE_WIDGET("Signups"),
      ].join("\n\n"),
    );
    expect(threeCharts.isWide).toBe(true);
    const grid3 = threeCharts.sections[0];
    expect(grid3.kind).toBe("grid");
    if (grid3.kind === "grid") {
      expect(getDashboardGridClass(grid3)).toBe(
        "grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-4 lg:gap-5",
      );
    }
  });

  it("splits 2+ consecutive compact KPI/progress cards into a KPI strip above rich charts and wide tables", () => {
    const md = [
      STATIC_KPI_WIDGET("MRR", "none"),
      STATIC_KPI_WIDGET("Active Users", "none"),
      STATIC_KPI_WIDGET("Monthly Target", "progress"),
      STATIC_LINE_WIDGET("DAU"),
      STATIC_LINE_WIDGET("Signups"),
      STATIC_TABLE_WIDGET("By Store", 5),
    ].join("\n\n");

    const layout = parseDashboardLayout(md);
    expect(layout.isWide).toBe(true);
    expect(layout.sections).toHaveLength(2);

    const kpiSection = layout.sections[0];
    expect(kpiSection.kind).toBe("grid");
    if (kpiSection.kind === "grid") {
      expect(kpiSection.layout).toBe("kpi");
      expect(kpiSection.items).toHaveLength(3);
      expect(getDashboardGridClass(kpiSection)).toContain("lg:grid-cols-3");
    }

    const chartSection = layout.sections[1];
    expect(chartSection.kind).toBe("grid");
    if (chartSection.kind === "grid") {
      expect(chartSection.layout).toBe("cards");
      expect(chartSection.items).toHaveLength(3);
      expect(chartSection.items[2].size).toBe("wide");
      // 2 standard charts + 1 wide table -> stays 2-col so the 2 charts pair evenly above the full-width table
      expect(getDashboardGridClass(chartSection)).toBe(
        "grid grid-cols-1 lg:grid-cols-2 gap-4 lg:gap-5",
      );
    }
  });

  it("folds consecutive individually-titled single-widget sections into a side-by-side grid while keeping multi-card section headers full-width", () => {
    const titledSingles = parseDashboardLayout(
      [
        "## Daily Active Users",
        STATIC_LINE_WIDGET("DAU"),
        "## Monthly Revenue",
        "Net of refunds.",
        STATIC_LINE_WIDGET("MRR"),
      ].join("\n\n"),
    );

    expect(titledSingles.isWide).toBe(true);
    expect(titledSingles.sections).toHaveLength(1);
    const grid = titledSingles.sections[0];
    expect(grid.kind).toBe("grid");
    if (grid.kind === "grid") {
      expect(grid.items).toHaveLength(2);
      expect(grid.items[0].headingMarkdown).toBe("## Daily Active Users");
      expect(grid.items[1].headingMarkdown).toBe(
        "## Monthly Revenue\n\nNet of refunds.",
      );
    }

    const groupedBySection = parseDashboardLayout(
      [
        "## Growth",
        STATIC_LINE_WIDGET("DAU"),
        STATIC_LINE_WIDGET("Signups"),
        "## Revenue",
        STATIC_LINE_WIDGET("MRR"),
        STATIC_LINE_WIDGET("ARPU"),
      ].join("\n\n"),
    );

    expect(groupedBySection.isWide).toBe(true);
    expect(groupedBySection.sections.map((s) => s.kind)).toEqual([
      "prose",
      "grid",
      "prose",
      "grid",
    ]);
  });

  it("treats horizontal Mermaid diagrams as wide and vertical ones as standard", () => {
    const md = [
      "```mermaid\nflowchart LR\n  A[Visit] --> B[Signup] --> C[Paid]\n```",
      "```mermaid\nflowchart TD\n  A[Top] --> B[Bottom]\n```",
    ].join("\n\n");

    const layout = parseDashboardLayout(md);
    expect(layout.isWide).toBe(true);
    expect(layout.hasWideCard).toBe(true);
    const grid = layout.sections[0];
    expect(grid.kind).toBe("grid");
    if (grid.kind === "grid") {
      expect(grid.items[0].size).toBe("wide");
      expect(grid.items[1].size).toBe("standard");
    }
  });
});
