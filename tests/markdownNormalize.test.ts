import { describe, expect, it } from "vitest";
import {
  normalizeAgentMarkdown,
  normalizeEscapedNewlines,
  normalizeSimpleHtmlToMarkdown,
} from "../src/lib/markdownNormalize";
import { renderEmailMarkdown } from "../worker/lib/emailMarkdown";

describe("normalizeEscapedNewlines", () => {
  it("converts literal \\n\\n paragraph breaks emitted in Claire comments", () => {
    const raw =
      "Alex — both reporting pull requests are merged, the intake service at [reports.acme.example.com](https://reports.acme.example.com/health) is live, and I also fixed our GitHub webhook so new user-report issues wake me immediately.\\n\\nRight now [acme.example.com](https://acme.example.com) still serves version 0.1.0 installers.\\n\\nShould I merge pull request #9 and publish the version 0.2.0 installers?";

    const normalized = normalizeEscapedNewlines(raw);
    expect(normalized).not.toContain("\\n");
    expect(normalized.split("\n\n")).toHaveLength(3);

    const html = renderEmailMarkdown(raw);
    expect(html).not.toContain("\\n");
    expect((html.match(/<p /g) ?? []).length).toBe(3);
  });

  it("preserves inline code spans while unescaping paragraph breaks", () => {
    const raw =
      "It fixes `ohsuld` -> `should` and splits on `\\n`.\\n\\nI will wait up to 24 hours for review.";
    expect(normalizeEscapedNewlines(raw)).toBe(
      "It fixes `ohsuld` -> `should` and splits on `\\n`.\n\nI will wait up to 24 hours for review.",
    );
  });

  it("unescapes single-line markdown lists and flattened fenced code blocks", () => {
    expect(normalizeEscapedNewlines("Done:\\n- Merged PR #12\\n- Deployed v0.2.0")).toBe(
      "Done:\n- Merged PR #12\n- Deployed v0.2.0",
    );

    const doc = '# Overview\\n\\n```widget\\n{"type":"progress"}\\n```\\n\\nAll set.';
    expect(normalizeEscapedNewlines(doc)).toBe(
      '# Overview\n\n```widget\n{"type":"progress"}\n```\n\nAll set.',
    );
  });

  it("leaves inline code \\n, multi-line code blocks, Windows paths, and \\\\n untouched", () => {
    expect(normalizeEscapedNewlines("Split lines on `\\n` in the parser.")).toBe(
      "Split lines on `\\n` in the parser.",
    );

    expect(
      normalizeEscapedNewlines("Check C:\\new\\report.txt for details."),
    ).toBe("Check C:\\new\\report.txt for details.");

    expect(
      normalizeEscapedNewlines("Use \\\\n to represent a literal backslash-n."),
    ).toBe("Use \\\\n to represent a literal backslash-n.");

    const multiLineWithCode = [
      "We fixed the parser to handle \\n cleanly:",
      "```ts",
      'const lines = input.split("\\n");',
      "```",
    ].join("\n");
    expect(normalizeEscapedNewlines(multiLineWithCode)).toBe(multiLineWithCode);
  });

  it("unescapes \\n\\n in prose even when real newlines are also present", () => {
    const mixed = "First paragraph.\n\nSecond paragraph.\\n\\nThird paragraph.";
    expect(normalizeEscapedNewlines(mixed)).toBe(
      "First paragraph.\n\nSecond paragraph.\n\nThird paragraph.",
    );
  });
});

describe("normalizeSimpleHtmlToMarkdown", () => {
  it("converts inline bold, italic, strikethrough, code, and safe links to Markdown", () => {
    const raw =
      'Use the <b>Promotional</b> flair.<br><br><b>Title:</b> <i>acme</i> — <s>old</s> <a href="https://acme.example.com" target="_blank">site</a> and <code>&lt;tag&gt;</code>';
    expect(normalizeSimpleHtmlToMarkdown(raw)).toBe(
      "Use the **Promotional** flair.\n\n**Title:** *acme* — ~~old~~ [site](https://acme.example.com) and `<tag>`",
    );
  });

  it("converts blockquotes with <br><br> paragraph breaks into Markdown blockquotes", () => {
    const raw = [
      "Final text:",
      "",
      "<blockquote>First paragraph.<br><br>Second paragraph with <b>bold</b>.<br>Line after break.</blockquote>",
      "",
      "First comment: hello.",
    ].join("\n");

    expect(normalizeSimpleHtmlToMarkdown(raw)).toBe(
      [
        "Final text:",
        "",
        "> First paragraph.",
        ">",
        "> Second paragraph with **bold**.  ",
        "> Line after break.",
        "",
        "First comment: hello.",
      ].join("\n"),
    );

    const emailHtml = renderEmailMarkdown(raw);
    expect(emailHtml).not.toContain("&lt;blockquote&gt;");
    expect(emailHtml).not.toContain("&lt;br&gt;");
    expect(emailHtml).toContain("<blockquote ");
    expect(emailHtml).toContain(">bold</strong>");
  });

  it("preserves Markdown code spans, fenced code blocks, and leaves unsafe tags untouched", () => {
    const raw =
      'Keep `<b>literal</b>` and <script>alert(1)</script> and <a href="javascript:alert(1)">bad</a>:\n```html\n<b>inside fence</b>\n```';
    expect(normalizeSimpleHtmlToMarkdown(raw)).toBe(raw);
  });

  it("combines escaped newline and HTML normalization in normalizeAgentMarkdown", () => {
    const raw = "Intro:\\n\\n<b>Draft</b>\\n\\n<blockquote>Line A<br><br>Line B</blockquote>";
    expect(normalizeAgentMarkdown(raw)).toBe(
      "Intro:\n\n**Draft**\n\n> Line A\n>\n> Line B",
    );
  });
});
