export type ShellMangleRule =
  | "empty_list_slot"
  | "space_before_punct"
  | "space_after_open_paren"
  | "empty_parens"
  | "double_space_mid"
  | "empty_markdown_link"
  | "bare_00"
  | "article_zero_noun"
  | "bare_slash_unit"
  | "bare_zero_per_unit"
  | "bare_dot_cents";

export interface ShellMangleMatch {
  rule: ShellMangleRule;
  snippet: string;
}

export interface ShellMangleFieldMatch extends ShellMangleMatch {
  field: string;
}

const CODE_TOKEN_RE = /```[\s\S]*?```|~~~[\s\S]*?~~~|``[^`\n]+``|`[^`\n]+`/g;
const MARKDOWN_DEST_RE = /(\]\()([^)\s]+)(\))/g;
const BARE_URL_RE = /https?:\/\/[^\s)>\]]+/g;
const TABLE_LINE_RE = /^\s*\|/;
const HR_LINE_RE = /^\s*(?:[*_-]\s*){3,}$/;
const LEADING_MD_PREFIX_RE = /^\s*(?:>\s*)*(?:(?:#{1,6}|[-*+]|\d+\.)\s+)?/;

const SHELL_MANGLE_RULES: ReadonlyArray<{ rule: ShellMangleRule; pattern: RegExp }> = [
  { rule: "empty_list_slot", pattern: /,\s*,|\(\s*,|,\s*\)/g },
  {
    rule: "space_before_punct",
    pattern:
      /[A-Za-z0-9\u0590-\u05FF*)"'\]]+[ \t]+(?:[,;](?=$|[\s)"'\]])|\.(?=$|[\s)"'\]])|\))/gu,
  },
  { rule: "space_after_open_paren", pattern: /\([ \t]+[A-Za-z0-9\u0590-\u05FF]/gu },
  {
    rule: "empty_parens",
    pattern:
      /\([ \t]+\)|\b(?:in|on|at|as|to|of|for|from|with|by|via|under|use|uses|using|allow|allows|same as|such as|like|named|called|is|are|was|were)\s+\(\s*\)/gi,
  },
  {
    rule: "double_space_mid",
    pattern: /(?<=[A-Za-z0-9\u0590-\u05FF,)])[ ]{2,}(?=[A-Za-z0-9(\u0590-\u05FF*_])/gu,
  },
  { rule: "empty_markdown_link", pattern: /(?<!!)\[\s*\]\(URL_TOKEN\)/g },
  { rule: "bare_00", pattern: /(?<![:\d.\-\/$₪€£,])\b0{2,3}\b(?![:\d.%])/g },
  {
    rule: "article_zero_noun",
    pattern:
      /(?<![\d.$₪€£,\-])\b(?:a|an|the)\s+0\s+(?!(?:to|or|and|vs|versus|percent|%|out\s+of)\b)[A-Za-z][A-Za-z0-9-]*/gi,
  },
  {
    rule: "bare_slash_unit",
    pattern: /(?:^|[\s(])\/(?:mo|month|yr|year|wk|week|day|hr|hour|seat)\b/gi,
  },
  {
    rule: "bare_zero_per_unit",
    pattern: /(?<![\d.$₪€£,\-])\b0\/(?:mo|month|yr|year|wk|week|day|hr|hour|seat)\b/gi,
  },
  {
    rule: "bare_dot_cents",
    pattern:
      /\b(?:at|for|is|was|costs?|priced|only|just|pay|paid|spend|spent|charged|fee|plan|tier|from|under|over|about|around)\s+\.\d{2}\b/gi,
  },
];

const MAX_MATCHES = 10;

/**
 * Replace code blocks, inline code spans, and URLs with placeholders so prose-only
 * shell-mangle checks do not inspect literal code syntax or URL paths.
 */
export const maskProtectedText = (input: string): string => {
  let out = input.replace(CODE_TOKEN_RE, "CODE_TOKEN");
  out = out.replace(MARKDOWN_DEST_RE, "$1URL_TOKEN$3");
  out = out.replace(BARE_URL_RE, "URL_TOKEN");
  return out;
};

/**
 * Detect likely bash double-quote or unquoted-heredoc expansion artifacts
 * (erased `backticks`, mangled `$50`/`$100`/`$20/mo`, etc.) in Markdown prose.
 */
export const detectShellMangledText = (input: string): ShellMangleMatch[] => {
  if (!input || !input.trim()) return [];
  const masked = maskProtectedText(input);
  const lines = masked.split(/\r?\n/);
  const matches: ShellMangleMatch[] = [];
  const seen = new Set<string>();

  for (const rawLine of lines) {
    if (
      TABLE_LINE_RE.test(rawLine) ||
      (/\|/.test(rawLine) && (rawLine.match(/\|/g) ?? []).length >= 2) ||
      HR_LINE_RE.test(rawLine)
    ) {
      continue;
    }

    const line = rawLine
      .replace(LEADING_MD_PREFIX_RE, "")
      .replace(/[ \t]+$/, "");
    if (!line) continue;

    for (const { rule, pattern } of SHELL_MANGLE_RULES) {
      pattern.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = pattern.exec(line)) !== null) {
        const idx = m.index;
        const snippet = line
          .slice(Math.max(0, idx - 18), idx + m[0].length + 18)
          .trim();
        const key = `${rule}\0${snippet}`;
        if (!seen.has(key)) {
          seen.add(key);
          matches.push({ rule, snippet });
          if (matches.length >= MAX_MATCHES) return matches;
        }
        if (m[0].length === 0) {
          pattern.lastIndex += 1;
        }
      }
    }
  }

  return matches;
};

/** Inspect named string fields and return any shell-mangle matches with field names. */
export const findShellMangledFields = (
  fields: Record<string, string | null | undefined>,
): ShellMangleFieldMatch[] => {
  const results: ShellMangleFieldMatch[] = [];
  for (const [field, value] of Object.entries(fields)) {
    if (typeof value !== "string" || !value.trim()) continue;
    for (const match of detectShellMangledText(value)) {
      results.push({ field, ...match });
    }
  }
  return results;
};

/** Format a clear, actionable error explaining shell interpolation and how to fix it. */
export const formatShellMangledError = (
  matches: ShellMangleFieldMatch[],
  options?: { commandHint?: string },
): string => {
  const listed = matches
    .slice(0, 5)
    .map((m) => `- ${m.field} [${m.rule}]: "${m.snippet}"`)
    .join("\n");
  const hint =
    options?.commandHint ?? "dcl issue comment <N> --body-file - <<'EOF'";
  return [
    "Rejected text that looks corrupted by bash shell expansion (double quotes `--body \"...\"` or unquoted heredocs `<<EOF` strip backticks `...` and expand `$50`/`$VAR`):",
    listed,
    `Re-run with a single-quoted heredoc (${hint} ... EOF) or --body-file <path>, or pass --allow-raw-body (allowSuspiciousFormatting: true) if this text is intentional.`,
  ].join("\n");
};
