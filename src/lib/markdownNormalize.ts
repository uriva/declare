// Normalizes double-escaped literal newline sequences (e.g. `\n\n` or `\r\n`) that
// LLM tool calls occasionally emit inside Markdown prose, while keeping legitimate
// code spans, code blocks, double-escaped backslashes (`\\n`), and Windows paths intact.

const CODE_TOKEN_RE = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g;
const ESCAPED_NEWLINE_RE = /\\r\\n|\\n/g;
const ESCAPED_MULTI_OR_CRLF_RE = /\\r\\n|(?:\\n){2,}/g;
const PUNCT_BEFORE_NL_RE = /[.!?;)\]"'—–-\s]$/;
const COLON_BEFORE_NL_RE = /:$/;
const WINDOWS_DRIVE_PREFIX_RE = /(?:^|[\s([{"'—–-])[A-Za-z]:$/;
const BLOCK_AFTER_NL_RE = /^(?:#|>|[-*+]\s|\d+\.\s|```|~~~|---|\s|$)/;

const PRE_TAG_RE =
  /<pre(?:\s[^>]*)?>(?:\s*<code(?:\s[^>]*)?>)?([\s\S]*?)(?:<\/code>\s*)?<\/pre>/gi;
const CODE_TAG_RE = /<code(?:\s[^>]*)?>([\s\S]*?)<\/code>/gi;
const BLOCKQUOTE_TAG_RE = /<blockquote(?:\s[^>]*)?>([\s\S]*?)<\/blockquote>/gi;
const PARAGRAPH_TAG_RE = /<p>([\s\S]*?)<\/p>/gi;
const BOLD_TAG_RE = /<(?:b|strong)>([\s\S]*?)<\/(?:b|strong)>/gi;
const ITALIC_TAG_RE = /<(?:i|em)>([\s\S]*?)<\/(?:i|em)>/gi;
const STRIKE_TAG_RE = /<(?:s|del|strike)>([\s\S]*?)<\/(?:s|del|strike)>/gi;
const ANCHOR_TAG_RE =
  /<a\s+[^>]*?href=(?:"([^"]+)"|'([^']+)')[^>]*>([\s\S]*?)<\/a>/gi;
const IMG_TAG_RE = /<img\s+([^>]*?)\/?\s*>/gi;
const MULTI_BR_RE = /[ \t]*(?:<br\s*\/?>[ \t]*\r?\n?[ \t]*){2,}/gi;
const SINGLE_BR_RE = /[ \t]*<br\s*\/?>[ \t]*/gi;
const SAFE_HREF_RE = /^(?:https?:\/\/|mailto:)/i;
const SAFE_MEDIA_ATTR_RE = /^(?:https?:\/\/|\/api\/projects\/[^/]+\/media\/)/i;
const SIMPLE_HTML_HINT_RE =
  /<\/?(?:b|strong|i|em|s|del|strike|code|pre|blockquote|p|br|a|img)(?:[\s/>]|$)/i;

const decodeBasicHtmlEntities = (text: string): string =>
  text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&");

const formatCodeFence = (raw: string): string => {
  const cleaned = raw.replace(/^\r?\n/, "").replace(/\r?\n$/, "");
  const backtickRuns = cleaned.match(/`+/g) ?? [];
  const maxRun = backtickRuns.reduce((m, s) => Math.max(m, s.length), 2);
  const fence = "`".repeat(maxRun + 1);
  return `${fence}\n${cleaned}\n${fence}`;
};

const formatInlineCode = (raw: string): string => {
  if (raw.includes("\n")) {
    return formatCodeFence(raw);
  }
  const backtickRuns = raw.match(/`+/g) ?? [];
  const maxRun = backtickRuns.reduce((m, s) => Math.max(m, s.length), 0);
  const ticks = "`".repeat(maxRun + 1);
  const needsPad = raw.startsWith("`") || raw.endsWith("`");
  return needsPad ? `${ticks} ${raw} ${ticks}` : `${ticks}${raw}${ticks}`;
};

const wrapEmphasis = (inner: string, marker: string): string => {
  if (!inner.trim()) return inner;
  const parts = inner.split(/(\n{2,})/);
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part;
      const lead = part.match(/^\s*/)?.[0] ?? "";
      const trail = part.match(/\s*$/)?.[0] ?? "";
      const core = part.slice(lead.length, part.length - trail.length);
      if (!core) return part;
      return `${lead}${marker}${core}${marker}${trail}`;
    })
    .join("");
};

const convertInlineFormattingAndBreaks = (input: string): string => {
  let out = input
    .replace(MULTI_BR_RE, "\n\n")
    .replace(SINGLE_BR_RE, "  \n");

  for (let pass = 0; pass < 4; pass++) {
    const prev = out;
    out = out
      .replace(IMG_TAG_RE, (full, attrs: string) => {
        const srcMatch = /\bsrc=(?:"([^"]+)"|'([^']+)')/i.exec(attrs);
        const src = (srcMatch?.[1] ?? srcMatch?.[2] ?? "").trim();
        if (!SAFE_MEDIA_ATTR_RE.test(src) || /[\s\0]/.test(src)) return full;
        const altMatch = /\balt=(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
        const rawAlt = (altMatch?.[1] ?? altMatch?.[2] ?? "").trim();
        const safeAlt = rawAlt
          .replace(/[\r\n\t]+/g, " ")
          .replace(/\[/g, "(")
          .replace(/\]/g, ")")
          .trim();
        return `![${safeAlt || "image"}](${src})`;
      })
      .replace(ANCHOR_TAG_RE, (full, dblHref: string | undefined, sglHref: string | undefined, label: string) => {
        const href = (dblHref ?? sglHref ?? "").trim();
        if (!SAFE_HREF_RE.test(href)) return full;
        const cleanLabel = label.replace(/\s+/g, " ").trim();
        return cleanLabel ? `[${cleanLabel}](${href})` : href;
      })
      .replace(BOLD_TAG_RE, (_m, inner: string) => wrapEmphasis(inner, "**"))
      .replace(ITALIC_TAG_RE, (_m, inner: string) => wrapEmphasis(inner, "*"))
      .replace(STRIKE_TAG_RE, (_m, inner: string) => wrapEmphasis(inner, "~~"));
    if (out === prev) break;
  }

  return out;
};

const restoreTokens = (text: string, tokens: string[]): string =>
  text.replace(/\u0000HTMLTOK(\d+)\u0000/g, (_m, idx: string) => tokens[Number(idx)] ?? "");

const ensureBlockBoundaries = (
  str: string,
  offset: number,
  matchLen: number,
  block: string,
): string => {
  const before = str.slice(0, offset);
  const after = str.slice(offset + matchLen);
  const lead =
    offset === 0 || /\n\s*\n$/.test(before)
      ? ""
      : before.endsWith("\n")
        ? "\n"
        : "\n\n";
  const trail =
    offset + matchLen >= str.length || /^\s*\n\s*\n/.test(after)
      ? ""
      : after.startsWith("\n")
        ? "\n"
        : "\n\n";
  return `${lead}${block}${trail}`;
};

const convertSimpleHtmlInProse = (segment: string): string => {
  if (!SIMPLE_HTML_HINT_RE.test(segment)) return segment;

  const tokens: string[] = [];
  const stash = (value: string): string => {
    const idx = tokens.length;
    tokens.push(value);
    return `\u0000HTMLTOK${idx}\u0000`;
  };

  // 1. Convert and protect <pre> and <code> tags first so HTML inside code is never transformed.
  let out = segment.replace(PRE_TAG_RE, (_m, inner: string, offset: number, str: string) => {
    const fenced = formatCodeFence(decodeBasicHtmlEntities(inner));
    return stash(ensureBlockBoundaries(str, offset, _m.length, fenced));
  });

  out = out.replace(CODE_TAG_RE, (_m, inner: string) =>
    stash(formatInlineCode(decodeBasicHtmlEntities(inner))),
  );

  // 2. Convert <blockquote>...</blockquote> into Markdown blockquotes.
  let hadBlockTag = false;
  out = out.replace(BLOCKQUOTE_TAG_RE, (full, inner: string, offset: number, str: string) => {
    hadBlockTag = true;
    const convertedInner = restoreTokens(
      convertInlineFormattingAndBreaks(inner),
      tokens,
    ).trim();
    if (!convertedInner) return "";
    const quoted = convertedInner
      .split(/\r?\n/)
      .map((line) => (line.trim() === "" ? ">" : `> ${line}`))
      .join("\n");
    return stash(ensureBlockBoundaries(str, offset, full.length, quoted));
  });

  // 3. Convert simple <p>...</p> blocks.
  out = out.replace(PARAGRAPH_TAG_RE, (full, inner: string, offset: number, str: string) => {
    hadBlockTag = true;
    const body = convertInlineFormattingAndBreaks(inner).trim();
    if (!body) return "";
    return ensureBlockBoundaries(str, offset, full.length, body);
  });

  // 4. Convert remaining inline formatting tags and <br> breaks.
  out = convertInlineFormattingAndBreaks(out);

  const restored = restoreTokens(out, tokens);
  return hadBlockTag ? restored.replace(/\n{3,}/g, "\n\n") : restored;
};

// Normalizes simple HTML formatting tags (<b>, <i>, <blockquote>, <br>, <code>, <a>)
// that LLM tool calls occasionally emit instead of Markdown, while leaving Markdown
// code blocks, inline code spans, and unknown/unsafe tags (like <script>) untouched.
export const normalizeSimpleHtmlToMarkdown = (input: string): string => {
  if (!input || !SIMPLE_HTML_HINT_RE.test(input)) return input;
  const segments = input.split(CODE_TOKEN_RE);
  return segments
    .map((segment, idx) =>
      idx % 2 === 0 ? convertSimpleHtmlInProse(segment) : segment,
    )
    .join("");
};

const isPrecededByOddBackslashes = (str: string, index: number): boolean => {
  let backslashes = 0;
  for (let i = index - 1; i >= 0 && str[i] === "\\"; i--) {
    backslashes++;
  }
  return backslashes % 2 === 1;
};

const hasLikelyEscapedBreakInProse = (
  segment: string,
  followsCodeToken: boolean,
): boolean => {
  ESCAPED_NEWLINE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ESCAPED_NEWLINE_RE.exec(segment)) !== null) {
    const idx = match.index;
    if (isPrecededByOddBackslashes(segment, idx)) continue;
    const token = match[0];
    if (token === "\\r\\n") return true;

    const before = segment.slice(0, idx);
    const after = segment.slice(idx + token.length);
    if (after.startsWith("\\n") || after.startsWith("\\r\\n")) return true;
    if (idx === 0 && followsCodeToken) return true;
    if (BLOCK_AFTER_NL_RE.test(after)) return true;
    if (idx > 0 && PUNCT_BEFORE_NL_RE.test(before)) return true;
    if (
      idx > 0 &&
      COLON_BEFORE_NL_RE.test(before) &&
      !WINDOWS_DRIVE_PREFIX_RE.test(before)
    ) {
      return true;
    }
  }
  return false;
};

const unescapeAllNewlines = (segment: string): string =>
  segment.replace(ESCAPED_NEWLINE_RE, (match, offset: number, str: string) =>
    isPrecededByOddBackslashes(str, offset) ? match : "\n",
  );

const unescapeParagraphBreaks = (segment: string): string =>
  segment.replace(
    ESCAPED_MULTI_OR_CRLF_RE,
    (match, offset: number, str: string) => {
      if (isPrecededByOddBackslashes(str, offset)) return match;
      if (match === "\\r\\n") return "\n";
      return "\n".repeat(match.length / 2);
    },
  );

export const normalizeEscapedNewlines = (input: string): string => {
  if (!input || !input.includes("\\n")) return input;

  const hasRealNewline = input.includes("\n") || input.includes("\r");
  const segments = input.split(CODE_TOKEN_RE);

  if (!hasRealNewline) {
    let shouldUnescapeWhole = false;
    for (let i = 0; i < segments.length; i += 2) {
      if (hasLikelyEscapedBreakInProse(segments[i], i > 0)) {
        shouldUnescapeWhole = true;
        break;
      }
    }
    if (!shouldUnescapeWhole) return input;

    return segments
      .map((segment, idx) => {
        if (idx % 2 === 0) return unescapeAllNewlines(segment);
        // Inside fenced code blocks flattened onto a single line, unescape newlines too,
        // while keeping inline `...` code spans untouched.
        if (segment.startsWith("```") || segment.startsWith("~~~")) {
          return unescapeAllNewlines(segment);
        }
        return segment;
      })
      .join("");
  }

  return segments
    .map((segment, idx) =>
      idx % 2 === 0 ? unescapeParagraphBreaks(segment) : segment,
    )
    .join("");
};

export const normalizeAgentMarkdown = (input: string): string =>
  normalizeSimpleHtmlToMarkdown(normalizeEscapedNewlines(input));
