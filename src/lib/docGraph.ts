import type { Issue } from "../types";
import { extractDocumentModelCodes } from "./modelSpec";
import { extractDocumentWidgetCodes } from "./widgetSpec";

export interface DocLinkRef {
  raw: string;
  targetLabel: string;
  displayText: string;
  targetPageId: string | null;
}

export interface DocPage {
  id: string;
  title: string;
  bodyMarkdown: string;
  rawMarkdown: string;
  summary: string;
  isHome: boolean;
  widgetCount: number;
  modelCount?: number;
  startOffset: number;
  endOffset: number;
  links: DocLinkRef[];
  issues: Issue[];
}

export interface DocGraph {
  pages: DocPage[];
  homePage: DocPage | null;
  pagesById: Record<string, DocPage>;
  hasMultiplePages: boolean;
  totalLinks: number;
}

export interface DocSearchMatch {
  page: DocPage;
  snippet: string;
}

export interface DocSearchResult {
  matches: DocSearchMatch[];
  matchCount: number;
}

export const slugifyDocId = (value: string): string => {
  const base = value
    .toLowerCase()
    .replace(/[`*_~[\]()]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return base || "page";
};

/**
 * Returns true when a document is completely blank or only contains a single
 * heading line (such as the `# Project Name` starter created for a new project).
 */
export const isStarterDocContent = (markdown: string): boolean => {
  const nonEmptyLines = markdown
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (nonEmptyLines.length === 0) return true;
  return (
    nonEmptyLines.length === 1 &&
    /^#{1,6}(?:\s+.*)?$/.test(nonEmptyLines[0])
  );
};

const stripMarkdownInline = (md: string): string =>
  md
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/_([^_]+)_/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^[-*+]\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();

const WIKI_LINK_RE = /\[\[([^\]|\n]+?)(?:\|([^\]\n]+?))?\]\]/g;
const HR_RE = /^(-{3,}|\*{3,}|_{3,})$/;

/**
 * Extracts [[Target]] and [[Target|Display]] references while ignoring fenced code blocks and inline code.
 */
export const extractWikiLinks = (
  markdown: string,
): Array<{ raw: string; targetLabel: string; displayText: string }> => {
  const cleaned = markdown
    .replace(/```[\s\S]*?```/g, "")
    .replace(/~~~[\s\S]*?~~~/g, "")
    .replace(/`[^`\n]+`/g, "");
  const results: Array<{
    raw: string;
    targetLabel: string;
    displayText: string;
  }> = [];
  const seen = new Set<string>();

  for (const match of cleaned.matchAll(WIKI_LINK_RE)) {
    const raw = match[0];
    const targetLabel = (match[1] ?? "").trim();
    const displayText = (match[2] ?? match[1] ?? "").trim();
    if (!targetLabel) continue;
    const key = `${targetLabel.toLowerCase()}::${displayText.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({ raw, targetLabel, displayText });
  }
  return results;
};

/**
 * Rewrites [[Target]] and [[Target|Display]] into markdown links with `#doc-ref:<encoded>` hrefs
 * so react-markdown renders them cleanly without being stripped by URL sanitizers.
 */
export const rewriteWikiLinks = (markdown: string): string => {
  const segments = markdown.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g);
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg;
      return seg.replace(
        WIKI_LINK_RE,
        (_full, target: string, alias?: string) => {
          const cleanTarget = target.trim();
          const label = (alias ?? target).trim();
          if (!cleanTarget) return _full;
          return `[${label}](#doc-ref:${encodeURIComponent(cleanTarget)})`;
        },
      );
    })
    .join("");
};

const WIKI_NAV_LABEL_PREFIX_RE =
  /^(?:see\s+also|more(?:\s+pages)?|other\s+pages|related(?:\s+pages)?|pages|wiki|links|knowledge(?:\s+base)?|reference|details|full\s+details|deep\s+dive|read\s+more|explore|jump\s+to|index|docs?|documentation|sections?)\s*:?\s*/i;

const WIKI_NAV_HEADING_RE =
  /^(?:see\s+also|more(?:\s+pages)?|other\s+pages|related(?:\s+pages)?|pages|wiki|links|knowledge(?:\s+base)?|reference|details|full\s+details|deep\s+dive|read\s+more|explore|index|docs?|documentation|sections?)$/i;

const deLinkInlineOutsideCode = (line: string): string => {
  const segments = line.split(/(`[^`\n]+`)/g);
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg;
      return seg.replace(
        WIKI_LINK_RE,
        (_full, target: string, alias?: string) => (alias ?? target).trim(),
      );
    })
    .join("");
};

const isPureWikiNavLine = (line: string): boolean => {
  const withoutCode = line.replace(/`[^`\n]+`/g, "");
  if (!/\[\[[^\]|\n]+?(?:\|[^\]\n]+?)?\]\]/.test(withoutCode)) return false;
  let s = withoutCode
    .trim()
    .replace(/^(?:>\s*)+/, "")
    .replace(/^#{1,6}\s+/, "")
    .replace(/^(?:[-*+]|\d+[.)])\s+/, "")
    .replace(/[*_~]+/g, "")
    .trim();
  s = s.replace(WIKI_NAV_LABEL_PREFIX_RE, "").trim();
  const remainder = s
    .replace(WIKI_LINK_RE, " ")
    .replace(/\b(?:and|or)\b/gi, " ")
    .replace(/[\s·•|,;/–—\-:→↗()[\]&.]+/g, "")
    .trim();
  return remainder.length === 0;
};

const isWikiDirectoryBullet = (line: string): boolean => {
  const withoutCode = line.replace(/`[^`\n]+`/g, "").trim();
  return /^(?:[-*+]|\d+[.)])\s+(?:\*{1,2}|_{1,2})?\[\[[^\]|\n]+?(?:\|[^\]\n]+?)?\]\]/.test(
    withoutCode,
  );
};

/**
 * Cleans Status Home markdown for display by removing standalone wiki-link
 * navigation rows/lists/sections (e.g. `[[Goals]] · [[Strategy]]`,
 * `See also: [[...]]`, `- [[Basics]]`, `## More` / `## Pages` followed only by
 * wiki links) and converting any remaining inline `[[Page|label]]` -> `label`
 * and `[[Page]]` -> `Page`, while leaving fenced code blocks and inline code
 * completely untouched.
 */
export const stripStatusWikiLinks = (markdown: string): string => {
  if (!markdown) return "";
  const rawLines = markdown.replace(/\r\n/g, "\n").split("\n");

  interface AnnotatedLine {
    text: string;
    inFence: boolean;
    headingLevel: number | null;
    headingTitle: string;
    isBlank: boolean;
    isHr: boolean;
    removed: boolean;
    removedBecauseWiki: boolean;
  }

  let activeFence: { char: string; len: number } | null = null;
  const annotated: AnnotatedLine[] = rawLines.map((text) => {
    const trimmed = text.trim();
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
    let inFence = Boolean(activeFence);
    if (fenceMatch) {
      const char = fenceMatch[1][0];
      const len = fenceMatch[1].length;
      if (!activeFence) {
        activeFence = { char, len };
        inFence = true;
      } else if (activeFence.char === char && len >= activeFence.len) {
        activeFence = null;
        inFence = true;
      }
    }

    if (inFence) {
      return {
        text,
        inFence: true,
        headingLevel: null,
        headingTitle: "",
        isBlank: false,
        isHr: false,
        removed: false,
        removedBecauseWiki: false,
      };
    }

    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    const headingLevel = headingMatch ? headingMatch[1].length : null;
    const headingTitle = headingMatch
      ? headingMatch[2].replace(/[*_~`]+/g, "").trim()
      : "";
    const isBlank = trimmed === "";
    const isHr = !isBlank && HR_RE.test(trimmed);
    const pureWiki = !isBlank && !isHr && isPureWikiNavLine(text);

    return {
      text,
      inFence: false,
      headingLevel,
      headingTitle,
      isBlank,
      isHr,
      removed: pureWiki,
      removedBecauseWiki: pureWiki,
    };
  });

  // Pass 2: Collapse headings whose bodies consisted solely of wiki-link navigation
  for (let i = annotated.length - 1; i >= 0; i -= 1) {
    const row = annotated[i];
    if (row.inFence || row.headingLevel == null || row.removed) continue;

    let end = annotated.length;
    for (let j = i + 1; j < annotated.length; j += 1) {
      const next = annotated[j];
      if (
        !next.inFence &&
        next.headingLevel != null &&
        next.headingLevel <= row.headingLevel
      ) {
        end = j;
        break;
      }
    }

    let hasRemovedWiki = false;
    let allRemovedOrEmpty = true;
    let hasWikiBullet = false;
    let allRemainingAreWikiBullets = true;

    for (let k = i + 1; k < end; k += 1) {
      const item = annotated[k];
      if (item.removedBecauseWiki) hasRemovedWiki = true;
      if (!item.isBlank && !item.isHr && !item.removed) {
        allRemovedOrEmpty = false;
        if (!item.inFence && isWikiDirectoryBullet(item.text)) {
          hasWikiBullet = true;
        } else {
          allRemainingAreWikiBullets = false;
        }
      }
    }

    const isEmptyFromWikiRemoval = allRemovedOrEmpty && hasRemovedWiki;
    const isNavDirectorySection =
      WIKI_NAV_HEADING_RE.test(row.headingTitle) &&
      allRemainingAreWikiBullets &&
      (hasWikiBullet || hasRemovedWiki);

    if (isEmptyFromWikiRemoval || isNavDirectorySection) {
      row.removed = true;
      row.removedBecauseWiki = true;
      for (let k = i + 1; k < end; k += 1) {
        if (!annotated[k].isBlank) {
          annotated[k].removed = true;
          annotated[k].removedBecauseWiki = true;
        }
      }
    }
  }

  // Pass 3: Drop horizontal rules orphaned directly before removed wiki-link blocks
  for (let i = 0; i < annotated.length; i += 1) {
    const row = annotated[i];
    if (row.removed || !row.isHr) continue;
    let sawRemovedWiki = false;
    let hitKeptContent = false;
    for (let k = i + 1; k < annotated.length; k += 1) {
      const next = annotated[k];
      if (next.removedBecauseWiki) {
        sawRemovedWiki = true;
        continue;
      }
      if (next.removed || next.isBlank) continue;
      if (!next.inFence && (next.headingLevel != null || next.isHr)) break;
      hitKeptContent = true;
      break;
    }
    if (sawRemovedWiki && !hitKeptContent) {
      row.removed = true;
    }
  }

  // Pass 4: Collect kept lines, de-link inline wiki syntax outside code, and tidy blank runs
  const kept: Array<{ text: string; inFence: boolean; isBlank: boolean }> = [];
  for (const row of annotated) {
    if (row.removed) continue;
    const text = row.inFence ? row.text : deLinkInlineOutsideCode(row.text);
    const isBlank = !row.inFence && text.trim() === "";
    if (isBlank && kept.length > 0 && kept[kept.length - 1].isBlank) {
      continue;
    }
    kept.push({ text, inFence: row.inFence, isBlank });
  }

  while (kept.length > 0 && kept[0].isBlank) kept.shift();
  while (kept.length > 0 && kept[kept.length - 1].isBlank) kept.pop();

  return kept.map((k) => k.text).join("\n");
};

const normalizeForMatch = (s: string): string =>
  stripMarkdownInline(s).toLowerCase().replace(/\s+/g, " ").trim();

export const issueMatchesMarkdown = (issue: Issue, markdown: string): boolean => {
  const excerpt = issue.docExcerpt?.trim();
  if (!excerpt) return false;
  const normExcerpt = normalizeForMatch(excerpt);
  if (!normExcerpt) return false;

  const normText = normalizeForMatch(markdown);
  const rawLower = markdown.toLowerCase();
  const excerptLower = excerpt.toLowerCase();

  if (rawLower.includes(excerptLower.slice(0, 40))) return true;
  if (normText.includes(normExcerpt.slice(0, 40))) return true;

  // Fallback for slightly edited excerpts: match any substantial clause (>= 28 chars)
  const clauses = normExcerpt
    .split(/[:.;—–,]/)
    .map((c) => c.trim().replace(/^(and|or|but|while)\s+/i, ""))
    .filter((c) => c.length >= 28);
  for (const clause of clauses) {
    if (normText.includes(clause)) return true;
  }

  return false;
};

const makeUniqueSlug = (title: string, used: Set<string>): string => {
  const base = slugifyDocId(title);
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  let n = 2;
  while (used.has(`${base}-${n}`)) n += 1;
  const next = `${base}-${n}`;
  used.add(next);
  return next;
};

interface DocLine {
  text: string;
  start: number;
  end: number;
}

const stripTrailingPageDivider = (lines: DocLine[]): DocLine[] => {
  const out = [...lines];
  while (out.length > 0 && out[out.length - 1].text.trim() === "") {
    out.pop();
  }
  if (out.length > 0 && HR_RE.test(out[out.length - 1].text.trim())) {
    out.pop();
    while (out.length > 0 && out[out.length - 1].text.trim() === "") {
      out.pop();
    }
  }
  return out;
};

const trimBlankEdges = (lines: DocLine[]): DocLine[] => {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start].text.trim() === "") start += 1;
  while (end > start && lines[end - 1].text.trim() === "") end -= 1;
  return lines.slice(start, end);
};

const buildSummary = (bodyMarkdown: string): string => {
  const plain = stripMarkdownInline(bodyMarkdown);
  if (plain.length <= 180) return plain;
  return `${plain.slice(0, 177).trimEnd()}…`;
};

/**
 * Parses a single canonical Markdown file into separate pages (docs).
 * Convention: separate docs are delimited by `---` (optional) and start with `# Page Name`.
 * The first `# Headline` of each doc is its page name. The first doc is the Home page.
 * Inside each page, Markdown is left completely untouched (no synthetic structure for bold bullets or sub-headings).
 */
export const parseDocGraph = (
  markdown: string,
  openIssues: Issue[] = [],
): DocGraph => {
  const normalized = markdown.replace(/\r\n/g, "\n");
  const rawLines = normalized.split("\n");
  const lines: DocLine[] = [];
  let cursor = 0;
  for (const text of rawLines) {
    const start = cursor;
    const end = start + text.length;
    lines.push({ text, start, end });
    cursor = end + 1;
  }

  const rawPages: Array<{
    title: string;
    titleLine: DocLine | null;
    bodyLines: DocLine[];
  }> = [];

  let activeFence: { char: string; len: number } | null = null;
  let current: {
    title: string;
    titleLine: DocLine | null;
    bodyLines: DocLine[];
  } | null = null;
  const preambleLines: DocLine[] = [];

  for (const line of lines) {
    const trimmed = line.text.trim();

    // Track fenced code blocks so `# comments` inside code never start a page
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      const char = fenceMatch[1][0];
      const len = fenceMatch[1].length;
      if (!activeFence) {
        activeFence = { char, len };
      } else if (activeFence.char === char && len >= activeFence.len) {
        activeFence = null;
      }
      if (current) current.bodyLines.push(line);
      else preambleLines.push(line);
      continue;
    }

    if (!activeFence) {
      const h1Match = trimmed.match(/^#\s+(.+)$/);
      if (h1Match) {
        if (current) {
          current.bodyLines = stripTrailingPageDivider(current.bodyLines);
          rawPages.push(current);
        } else {
          const cleanPreamble = stripTrailingPageDivider(
            trimBlankEdges(preambleLines),
          );
          if (cleanPreamble.length > 0) {
            rawPages.push({
              title: "Overview",
              titleLine: null,
              bodyLines: cleanPreamble,
            });
          }
        }
        current = {
          title: h1Match[1].trim(),
          titleLine: line,
          bodyLines: [],
        };
        continue;
      }
    }

    if (current) {
      current.bodyLines.push(line);
    } else {
      preambleLines.push(line);
    }
  }

  if (current) {
    current.bodyLines = trimBlankEdges(current.bodyLines);
    rawPages.push(current);
  } else {
    const cleanPreamble = trimBlankEdges(preambleLines);
    if (cleanPreamble.length > 0) {
      rawPages.push({
        title: "",
        titleLine: null,
        bodyLines: cleanPreamble,
      });
    }
  }

  const usedIds = new Set<string>();
  const pages: DocPage[] = rawPages.map((raw, idx) => {
    const cleanBodyLines = trimBlankEdges(raw.bodyLines);
    const bodyMarkdown = cleanBodyLines.map((l) => l.text).join("\n");
    const rawMarkdown = raw.title
      ? bodyMarkdown
        ? `# ${raw.title}\n\n${bodyMarkdown}`
        : `# ${raw.title}`
      : bodyMarkdown;
    const firstItem = raw.titleLine ?? cleanBodyLines[0] ?? null;
    const lastItem =
      cleanBodyLines[cleanBodyLines.length - 1] ?? raw.titleLine ?? null;
    const startOffset = firstItem ? firstItem.start : 0;
    const endOffset = lastItem ? lastItem.end : startOffset;

    return {
      id: makeUniqueSlug(raw.title || `page-${idx + 1}`, usedIds),
      title: raw.title,
      bodyMarkdown,
      rawMarkdown,
      summary: buildSummary(bodyMarkdown),
      isHome: idx === 0,
      widgetCount: extractDocumentWidgetCodes(bodyMarkdown).length,
      modelCount: extractDocumentModelCodes(bodyMarkdown).length,
      startOffset,
      endOffset,
      links: [],
      issues: [],
    };
  });

  const pagesById: Record<string, DocPage> = {};
  const pagesByLowerTitle = new Map<string, DocPage>();
  const pagesBySlug = new Map<string, DocPage>();

  for (const page of pages) {
    pagesById[page.id] = page;
    if (page.title) {
      const lower = page.title.toLowerCase();
      if (!pagesByLowerTitle.has(lower)) pagesByLowerTitle.set(lower, page);
      const slug = slugifyDocId(page.title);
      if (!pagesBySlug.has(slug)) pagesBySlug.set(slug, page);
    }
  }

  const resolvePageTarget = (targetLabel: string): DocPage | null => {
    const clean = targetLabel.trim();
    if (!clean) return null;
    const lower = clean.toLowerCase();
    const slug = slugifyDocId(clean);
    return (
      pagesById[clean] ??
      pagesByLowerTitle.get(lower) ??
      pagesById[slug] ??
      pagesBySlug.get(slug) ??
      null
    );
  };

  let totalLinks = 0;
  for (const page of pages) {
    const extracted = extractWikiLinks(page.bodyMarkdown);
    page.links = extracted.map((ref) => {
      const target = resolvePageTarget(ref.targetLabel);
      return {
        ...ref,
        targetPageId: target?.id ?? null,
      };
    });
    totalLinks += page.links.length;
  }

  // Attach open issues to matching pages
  const activeIssues = openIssues.filter((i) => i.status === "open");
  for (const issue of activeIssues) {
    for (const page of pages) {
      if (issueMatchesMarkdown(issue, page.rawMarkdown)) {
        page.issues.push(issue);
      }
    }
  }

  return {
    pages,
    homePage: pages[0] ?? null,
    pagesById,
    hasMultiplePages: pages.length > 1,
    totalLinks,
  };
};

/**
 * Replaces a single page slice in a normalized multi-page document while keeping
 * surrounding `---` separators and sibling pages intact.
 */
export const replaceDocPageMarkdown = (
  markdown: string,
  pageIndex: number,
  nextPageMarkdown: string,
): string => {
  const normalized = markdown.replace(/\r\n/g, "\n");
  const graph = parseDocGraph(normalized);
  const page = graph.pages[pageIndex];
  if (!page) return normalized;
  const prefix = normalized.slice(0, page.startOffset);
  const suffix = normalized.slice(page.endOffset);
  const cleanNext = nextPageMarkdown.replace(/\r\n/g, "\n").trim();
  if (!cleanNext) {
    const trimmedSuffix = suffix.replace(/^\s*(?:-{3,}|\*{3,}|_{3,})\s*/, "");
    if (trimmedSuffix !== suffix) {
      return `${prefix.replace(/\s+$/, "")}${trimmedSuffix ? `\n\n${trimmedSuffix}` : ""}`.trimStart();
    }
    const trimmedPrefix = prefix.replace(/\s*(?:-{3,}|\*{3,}|_{3,})\s*$/, "");
    return `${trimmedPrefix}${suffix}`.trimStart();
  }
  return `${prefix}${cleanNext}${suffix}`;
};

export const resolveDocPage = (
  graph: DocGraph,
  target: string,
): DocPage | null => {
  const clean = target.trim();
  if (!clean) return null;
  const lower = clean.toLowerCase();
  const slug = slugifyDocId(clean);

  if (graph.pagesById[clean]) return graph.pagesById[clean];
  if (graph.pagesById[slug]) return graph.pagesById[slug];

  for (const page of graph.pages) {
    if (page.title.toLowerCase() === lower) return page;
  }
  for (const page of graph.pages) {
    if (slugifyDocId(page.title) === slug) return page;
  }
  return null;
};

const pickMatchingSnippet = (bodyMarkdown: string, tokens: string[]): string => {
  const lines = bodyMarkdown
    .split(/\n+/)
    .map((l) => stripMarkdownInline(l))
    .filter(Boolean);

  for (const line of lines) {
    const lower = line.toLowerCase();
    if (tokens.some((t) => lower.includes(t))) {
      return line.length <= 180 ? line : `${line.slice(0, 177).trimEnd()}…`;
    }
  }
  return buildSummary(bodyMarkdown);
};

export const searchDocGraph = (
  graph: DocGraph,
  query: string,
): DocSearchResult => {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  if (tokens.length === 0) {
    return { matches: [], matchCount: 0 };
  }

  const matches: DocSearchMatch[] = [];

  for (const page of graph.pages) {
    const issueHaystack = page.issues
      .map((i) => `#${i.number} ${i.title}`)
      .join(" ");
    const haystack =
      `${page.title} ${stripMarkdownInline(page.bodyMarkdown)} ${issueHaystack}`.toLowerCase();

    if (tokens.every((tok) => haystack.includes(tok))) {
      matches.push({
        page,
        snippet: pickMatchingSnippet(page.bodyMarkdown, tokens),
      });
    }
  }

  return {
    matches,
    matchCount: matches.length,
  };
};
