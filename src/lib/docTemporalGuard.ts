export type DocTemporalRule =
  | "relative_past_window"
  | "relative_future_window"
  | "relative_prior_period"
  | "relative_calendar_period"
  | "relative_rolling_count";

export interface DocTemporalMatch {
  rule: DocTemporalRule;
  snippet: string;
  line: string;
}

const FENCED_BLOCK_RE = /```([a-zA-Z0-9_-]*)[^\n]*\n([\s\S]*?)```|~~~([a-zA-Z0-9_-]*)[^\n]*\n([\s\S]*?)~~~/g;
const INLINE_CODE_RE = /``[^`\n]+``|`[^`\n]+`/g;
const MARKDOWN_DEST_RE = /(\]\()([^)\s]+)(\))/g;
const BARE_URL_RE = /https?:\/\/[^\s)>\]]+/g;
const MODEL_FENCE_LANGS = new Set(["model", "proof", "lean"]);

const DOC_TEMPORAL_RULES: ReadonlyArray<{ rule: DocTemporalRule; pattern: RegExp }> = [
  {
    rule: "relative_past_window",
    pattern:
      /\b(?:in|over|during|for|from)\s+the\s+(?:last|past)\s+(?:(?:\d+|two|three|four|five|six|seven|eight|nine|ten|twelve|fourteen|thirty|sixty|ninety|few|several|couple\s+of)\s+)?(?:hours?|days?|weeks?|months?|quarters?|years?)\b/gi,
  },
  {
    rule: "relative_future_window",
    pattern:
      /\b(?:over|in|during)\s+the\s+(?:coming|next)\s+(?:(?:\d+|two|three|four|five|six|seven|few|several)\s+)?(?:hours?|days?|weeks?|months?)\b/gi,
  },
  {
    rule: "relative_prior_period",
    pattern:
      /\b(?:in|from|during)\s+the\s+(?:prior|previous)\s+(?:(?:\d+|two|three|four|few)\s+)?(?:hours?|days?|weeks?|months?)\b|\bthe\s+(?:\d+|two|three|four|seven|fourteen|thirty|sixty|ninety)\s+(?:days?|weeks?|months?)\s+before\s+that\b|\bthe\s+(?:prior|previous)\s+(?:day|week|month)\b|\bthe\s+(?:day|week|month)\s+before\b|\b(?:a|one)\s+(?:day|week|month)\s+earlier\b|\ba\s+few\s+(?:days|weeks|months)\s+earlier\b/gi,
  },
  {
    rule: "relative_calendar_period",
    pattern:
      /\b(?:yesterday|this\s+(?:week|month|quarter|year)|last\s+(?:week|month|quarter|year)|in\s+(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+so\s+far)\b/gi,
  },
  {
    rule: "relative_rolling_count",
    pattern:
      /\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+of\s+the\s+last\s+(?:\d+|two|three|four|five|six|seven|eight|nine|ten)\b/gi,
  },
];

const MAX_MATCHES = 10;

const normalizeLine = (line: string): string => line.trim();

const maskInlineProtectedText = (line: string): string =>
  line
    .replace(INLINE_CODE_RE, "CODE_TOKEN")
    .replace(MARKDOWN_DEST_RE, "$1URL_TOKEN$3")
    .replace(BARE_URL_RE, "URL_TOKEN");

const extractScannableLines = (markdown: string): string[] => {
  const normalized = markdown.replace(/\r\n/g, "\n");
  const lines: string[] = [];

  let cursor = 0;
  FENCED_BLOCK_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = FENCED_BLOCK_RE.exec(normalized)) !== null) {
    const proseBefore = normalized.slice(cursor, match.index);
    for (const rawLine of proseBefore.split("\n")) {
      lines.push(maskInlineProtectedText(rawLine));
    }

    const lang = (match[1] ?? match[3] ?? "").trim().toLowerCase();
    const body = match[2] ?? match[4] ?? "";
    if (MODEL_FENCE_LANGS.has(lang)) {
      const docBlockRe = /\/--([\s\S]*?)-\//g;
      let docMatch: RegExpExecArray | null;
      while ((docMatch = docBlockRe.exec(body)) !== null) {
        for (const rawDocLine of docMatch[1].split("\n")) {
          lines.push(maskInlineProtectedText(rawDocLine));
        }
      }
    }

    cursor = match.index + match[0].length;
  }

  const trailingProse = normalized.slice(cursor);
  for (const rawLine of trailingProse.split("\n")) {
    lines.push(maskInlineProtectedText(rawLine));
  }

  return lines;
};

/**
 * Detect relative-time phrasing (e.g. "in the last 7 days", "the week before",
 * "this month", "4 of the last 6") in living document prose and model doc annotations.
 * Ignores widget, mermaid, and normal code blocks, Lean code outside `/-- ... -/`,
 * inline code spans, and URLs.
 */
export const detectDocumentRelativeTime = (markdown: string): DocTemporalMatch[] => {
  if (!markdown || !markdown.trim()) return [];
  const scannableLines = extractScannableLines(markdown);
  const matches: DocTemporalMatch[] = [];
  const seen = new Set<string>();

  for (const rawLine of scannableLines) {
    const line = normalizeLine(rawLine);
    if (!line) continue;

    for (const { rule, pattern } of DOC_TEMPORAL_RULES) {
      pattern.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = pattern.exec(line)) !== null) {
        const idx = m.index;
        const snippet = line
          .slice(Math.max(0, idx - 20), idx + m[0].length + 20)
          .trim();
        const key = `${rule}\0${line}\0${snippet}`;
        if (!seen.has(key)) {
          seen.add(key);
          matches.push({ rule, snippet, line });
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

/**
 * Return only relative-time matches whose trimmed normalized line was not already
 * present in `previousMarkdown`, so untouched legacy or human-authored lines never
 * block editing an unrelated page.
 */
export const findNewDocumentRelativeTime = (
  nextMarkdown: string,
  previousMarkdown?: string | null,
): DocTemporalMatch[] => {
  const nextMatches = detectDocumentRelativeTime(nextMarkdown);
  if (nextMatches.length === 0) return [];
  if (!previousMarkdown || !previousMarkdown.trim()) return nextMatches;

  const existingLines = new Set(
    extractScannableLines(previousMarkdown)
      .map(normalizeLine)
      .filter(Boolean),
  );
  return nextMatches.filter((m) => !existingLines.has(m.line));
};

/** Format a clear, actionable rejection message for relative-time prose in living documents. */
export const formatDocTemporalError = (
  matches: DocTemporalMatch[],
  options?: { field?: string; commandHint?: string },
): string => {
  const field = options?.field ?? "content";
  const hint = options?.commandHint ?? "dcl doc update --file <path> ...";
  const listed = matches
    .slice(0, 5)
    .map((m) => `- ${field} [${m.rule}]: "${m.snippet}"`)
    .join("\n");
  return [
    "Rejected relative-time phrasing in a living State document (phrases like \"in the last 7 days\", \"the week before\", or \"this month\" silently go stale):",
    listed,
    "Move live counts into a ```widget block (and use {{live_...}} placeholders in ```model annotations), or anchor historical findings to explicit calendar dates (for example, \"Dec 9–15, 2026\").",
    `Re-run ${hint} after updating the text, or pass --allow-raw-body (allowSuspiciousFormatting: true) only if this wording is truly intentional.`,
  ].join("\n");
};
