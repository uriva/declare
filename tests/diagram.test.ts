import { describe, expect, it } from "vitest";
import {
  DIAGRAM_LANG_RE,
  extractDocumentDiagramCodes,
  parseDiagramBlock,
} from "../src/lib/diagramSpec";
import { stripMarkdownForMovie } from "../src/lib/movieTimeline";

describe("diagramSpec", () => {
  it("matches mermaid and diagram code block language classes", () => {
    expect(DIAGRAM_LANG_RE.test("language-mermaid")).toBe(true);
    expect(DIAGRAM_LANG_RE.test("language-diagram")).toBe(true);
    expect(DIAGRAM_LANG_RE.test("language-MERMAID")).toBe(true);
    expect(DIAGRAM_LANG_RE.test("language-widget")).toBe(false);
    expect(DIAGRAM_LANG_RE.test("language-ts")).toBe(false);
  });

  it("extracts optional leading title directive and cleans code", () => {
    const parsed = parseDiagramBlock(`
%% title: Growth Strategy Loop
flowchart LR
  A["Landing Page"] --> B["Signups"]
  B --> C["Paid Upgrades"]
`);
    expect(parsed.title).toBe("Growth Strategy Loop");
    expect(parsed.code).toBe(
      `flowchart LR\n  A["Landing Page"] --> B["Signups"]\n  B --> C["Paid Upgrades"]`,
    );
  });

  it("supports slash-comment title directives and keeps other mermaid comments", () => {
    const parsed = parseDiagramBlock(
      "// title: Paywall Flow\r\n%% keep this comment\r\nflowchart TD\r\n  A --> B\r\n",
    );
    expect(parsed.title).toBe("Paywall Flow");
    expect(parsed.code).toBe("%% keep this comment\nflowchart TD\n  A --> B");
  });

  it("returns null title when no directive is present", () => {
    const parsed = parseDiagramBlock("sequenceDiagram\n  User->>App: Sign up");
    expect(parsed.title).toBeNull();
    expect(parsed.code).toBe("sequenceDiagram\n  User->>App: Sign up");
  });

  it("strips mermaid blocks cleanly in movie summaries", () => {
    const stripped = stripMarkdownForMovie(
      "Current strategy:\n```mermaid\nflowchart LR\n  A --> B\n```\nFocused on conversion.",
    );
    expect(stripped).toContain("[diagram]");
    expect(stripped).toContain("Focused on conversion.");
    expect(stripped).not.toContain("flowchart");
  });

  it("extracts mermaid and diagram blocks while ignoring other fences", () => {
    const md = [
      "# Strategy",
      "",
      "```mermaid",
      "%% title: Revenue Loop",
      "flowchart LR",
      "  A --> B",
      "```",
      "",
      "```widget",
      '{"title":"MRR","value":"$410"}',
      "```",
      "",
      "```diagram",
      "sequenceDiagram",
      "  User->>App: Sign up",
      "```",
    ].join("\n");

    const blocks = extractDocumentDiagramCodes(md);
    expect(blocks).toEqual([
      "%% title: Revenue Loop\nflowchart LR\n  A --> B",
      "sequenceDiagram\n  User->>App: Sign up",
    ]);
  });
});
