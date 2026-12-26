import { describe, expect, it } from "vitest";
import {
  extractRawLanguageToken,
  getCachedHighlightedCode,
  highlightCode,
  normalizeCodeLanguage,
  type HighlightLines,
} from "../src/lib/syntaxHighlight";

const reconstructText = (lines: HighlightLines): string =>
  lines.map((line) => line.map((t) => t.content).join("")).join("\n");

describe("syntaxHighlight", () => {
  it("normalizes fence class names, aliases, and metadata cleanly", () => {
    expect(normalizeCodeLanguage("language-ts")).toBe("typescript");
    expect(normalizeCodeLanguage("language-TypeScript")).toBe("typescript");
    expect(normalizeCodeLanguage("language-tsx")).toBe("tsx");
    expect(normalizeCodeLanguage("language-py")).toBe("python");
    expect(normalizeCodeLanguage("language-sh")).toBe("bash");
    expect(normalizeCodeLanguage("language-yml")).toBe("yaml");
    expect(normalizeCodeLanguage("language-c++")).toBe("cpp");
    expect(normalizeCodeLanguage("language-lean4")).toBe("lean");
    expect(normalizeCodeLanguage("language-ts title=\"compareKey.ts\"")).toBe(
      "typescript",
    );
    expect(normalizeCodeLanguage("language-ts{1-3}")).toBe("typescript");
    expect(normalizeCodeLanguage("language-unknownlang")).toBeNull();
    expect(normalizeCodeLanguage("")).toBeNull();
    expect(normalizeCodeLanguage(null)).toBeNull();

    expect(extractRawLanguageToken("language-ts title=\"foo.ts\"")).toBe("ts");
    expect(extractRawLanguageToken("lang-python")).toBe("python");
    expect(extractRawLanguageToken("   ")).toBeNull();
  });

  it("highlights TypeScript with dual light/dark colors including inline comments", async () => {
    const code = [
      "export const isValid = (c: number): boolean => {",
      "  return (",
      "    (c >= 0x61 && c <= 0x7a) || // a-z",
      "    c === 0x2d // -",
      "  );",
      "};",
    ].join("\n");

    const lines = await highlightCode(code, "language-ts");
    expect(lines).not.toBeNull();
    expect(reconstructText(lines!)).toBe(code);

    // Inline trailing comment should be tokenized as a single comment token with comment color
    const commentLine = lines![2];
    const commentTok = commentLine.find((t) => t.content.includes("// a-z"));
    expect(commentTok).toBeDefined();
    expect(commentTok!.content.trim()).toBe("// a-z");
    expect(commentTok!.light).toBe("#59636E");
    expect(commentTok!.dark).toBe("#9198A1");

    // Keywords and hex numbers should have distinct dual-theme colors
    const exportTok = lines![0].find((t) => t.content === "export");
    expect(exportTok?.light).toBeTruthy();
    expect(exportTok?.dark).toBeTruthy();
    expect(exportTok?.light).not.toBe(commentTok?.light);

    // Synchronous cache lookup should hit immediately after highlighting
    expect(getCachedHighlightedCode(code, "ts")).toBe(lines);
  });

  it("highlights Lean4, diff, SQL, and Python blocks preserving exact text", async () => {
    const samples: Array<[string, string]> = [
      ["lean4", "theorem eq_self (n : Nat) : n = n := by rfl"],
      ["diff", "- const oldVal = 1;\n+ const newVal = 2;"],
      ["sql", "SELECT count(DISTINCT person_id) FROM events WHERE day >= '2026-12-01';"],
      ["py", "def greet(name: str) -> str:\n    return f'hello {name}'"],
    ];

    for (const [lang, code] of samples) {
      const lines = await highlightCode(code, `language-${lang}`);
      expect(lines).not.toBeNull();
      expect(reconstructText(lines!)).toBe(code);
      const hasColor = lines!.some((line) =>
        line.some((tok) => Boolean(tok.light && tok.dark)),
      );
      expect(hasColor).toBe(true);
    }
  });

  it("returns null gracefully for unknown languages, empty input, and oversized blocks", async () => {
    expect(await highlightCode("hello", "language-notarealformat")).toBeNull();
    expect(await highlightCode("", "language-ts")).toBeNull();
    expect(await highlightCode("a".repeat(60_000), "language-ts")).toBeNull();
  });
});
