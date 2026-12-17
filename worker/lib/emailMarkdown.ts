import {
  classifyMediaUrlKind,
  isMeaningfulMediaCaption,
  parseProjectMediaUrl,
} from "../../src/lib/media";
import { rewriteIssueRefs } from "../../src/lib/issueRefs";
import { normalizeAgentMarkdown } from "../../src/lib/markdownNormalize";

export interface EmailMarkdownOptions {
  /** Optional resolver for standalone declare issue refs like `#13`. */
  issueUrlForNumber?: (issueNumber: number) => string;
  /** Optional link to the issue on declare for cookie-protected declare media attachments. */
  issueUrl?: string;
}

export const escapeHtml = (unsafe: string): string =>
  unsafe
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const isSafeHref = (href: string): boolean => {
  const trimmed = href.trim();
  return (
    /^https?:\/\//i.test(trimmed) ||
    /^mailto:/i.test(trimmed)
  );
};

const ISSUE_REF_HREF_RE = /^#issue-ref:(\d+)$/;

const renderInline = (
  raw: string,
  options: EmailMarkdownOptions,
): string => {
  const tokens: string[] = [];
  const stash = (html: string): string => {
    const idx = tokens.length;
    tokens.push(html);
    return `\u0000EMTOK${idx}\u0000`;
  };

  // 1. Protect inline code spans first so markdown syntax inside code is untouched.
  let text = raw.replace(/`([^`\n]+)`/g, (_m, code: string) =>
    stash(
      `<code style="padding:1px 5px;background:#f5f5f5;border:1px solid #e5e5e5;border-radius:4px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:12px;color:#171717;">${escapeHtml(code)}</code>`,
    ),
  );

  // 2. Parse markdown media ![alt](url) before links [label](url).
  text = replaceMarkdownMedia(text, (alt, src) => {
    const trimmedSrc = src.trim();
    const kind = classifyMediaUrlKind(trimmedSrc);
    const labelText = isMeaningfulMediaCaption(alt) ? alt.trim() : null;
    const declareMedia = parseProjectMediaUrl(trimmedSrc);

    if (declareMedia) {
      const prefix = `Attached ${kind}`;
      const textLabel = labelText ? `${prefix}: ${labelText}` : prefix;
      if (options.issueUrl && isSafeHref(options.issueUrl)) {
        return stash(
          `<a href="${escapeHtml(options.issueUrl)}" style="display:inline-block;margin:6px 0;padding:8px 12px;background:#fafafa;border:1px solid #e5e5e5;border-radius:8px;font-size:13px;color:#0a0a0a;text-decoration:none;">${escapeHtml(textLabel)} — open on declare to view</a>`,
        );
      }
      return stash(
        `<span style="display:inline-block;margin:6px 0;padding:8px 12px;background:#fafafa;border:1px solid #e5e5e5;border-radius:8px;font-size:13px;color:#525252;">${escapeHtml(textLabel)} (open on declare to view)</span>`,
      );
    }

    if (isSafeHref(trimmedSrc)) {
      if (kind === "image") {
        const escapedAlt = escapeHtml(labelText ?? alt.trim() ?? "");
        return stash(
          `<img src="${escapeHtml(trimmedSrc)}" alt="${escapedAlt}" style="display:block;max-width:100%;height:auto;border-radius:8px;border:1px solid #e5e5e5;margin:8px 0;" />`,
        );
      }
      const fallbackText = labelText
        ? `Attached ${kind}: ${labelText}`
        : `Open attached ${kind}`;
      return stash(
        `<a href="${escapeHtml(trimmedSrc)}" style="color:#0a0a0a;text-decoration:underline;text-underline-offset:2px;">${escapeHtml(fallbackText)}</a>`,
      );
    }

    return stash(labelText ? escapeHtml(labelText) : "");
  });

  // 2b. Parse markdown links [label](url), allowing balanced parens inside URLs.
  text = replaceMarkdownLinks(text, (label, href) => {
    const trimmedHref = href.trim();
    const issueRefMatch = ISSUE_REF_HREF_RE.exec(trimmedHref);
    if (issueRefMatch) {
      const num = Number(issueRefMatch[1]);
      if (options.issueUrlForNumber) {
        const target = options.issueUrlForNumber(num);
        return stash(
          `<a href="${escapeHtml(target)}" style="display:inline-block;padding:0 5px;background:#f5f5f5;border:1px solid #e5e5e5;border-radius:4px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:12px;color:#0a0a0a;text-decoration:none;">#${num}</a>`,
        );
      }
      return stash(`#${num}`);
    }

    const renderedLabel = formatInlineStyles(escapeHtml(label), tokens);
    if (isSafeHref(trimmedHref)) {
      return stash(
        `<a href="${escapeHtml(trimmedHref)}" style="color:#0a0a0a;text-decoration:underline;text-underline-offset:2px;">${renderedLabel}</a>`,
      );
    }
    return stash(renderedLabel);
  });

  // 2b. Angle-bracket autolinks <https://...>
  text = text.replace(/<(https?:\/\/[^\s<>]+)>/g, (_m, href: string) =>
    stash(
      `<a href="${escapeHtml(href)}" style="color:#0a0a0a;text-decoration:underline;text-underline-offset:2px;word-break:break-all;">${escapeHtml(href)}</a>`,
    ),
  );

  // 3. Escape all remaining raw HTML.
  text = escapeHtml(text);

  // 4. Auto-link bare http(s) URLs.
  text = text.replace(/https?:\/\/[^\s<]+/g, (rawUrl) => {
    let url = rawUrl;
    let trailing = "";
    while (/[.,;:!?)]$/.test(url)) {
      if (url.endsWith(";") && /&(?:amp|lt|gt|quot|#39);$/.test(url)) {
        break;
      }
      if (url.endsWith(")")) {
        const opens = (url.match(/\(/g) ?? []).length;
        const closes = (url.match(/\)/g) ?? []).length;
        if (closes <= opens) break;
      }
      trailing = url.slice(-1) + trailing;
      url = url.slice(0, -1);
    }
    if (!url) return rawUrl;
    return (
      stash(
        `<a href="${url}" style="color:#0a0a0a;text-decoration:underline;text-underline-offset:2px;word-break:break-all;">${url}</a>`,
      ) + trailing
    );
  });

  // 5. Inline emphasis & strikethrough.
  text = formatInlineStyles(text, tokens);

  // 6. Restore stashed HTML tokens (including any nested inside link labels).
  return restoreTokens(text, tokens);
};

const formatInlineStyles = (escaped: string, tokens: string[]): string => {
  let out = escaped;
  // Bold + italic ***text***
  out = out.replace(
    /\*\*\*([^*\n]+?)\*\*\*/g,
    '<strong style="font-weight:600;color:#0a0a0a;"><em>$1</em></strong>',
  );
  // Bold **text**
  out = out.replace(
    /\*\*([^*\n]+?)\*\*/g,
    '<strong style="font-weight:600;color:#0a0a0a;">$1</strong>',
  );
  // Bold __text__ (word-boundary safe)
  out = out.replace(
    /(^|[^\w])__([^_\n]+?)__(?=[^\w]|$)/g,
    '$1<strong style="font-weight:600;color:#0a0a0a;">$2</strong>',
  );
  // Strikethrough ~~text~~
  out = out.replace(
    /~~([^~\n]+?)~~/g,
    '<del style="color:#737373;">$1</del>',
  );
  // Italic *text*
  out = out.replace(
    /(^|[^*])\*([^*\n]+?)\*(?!\*)/g,
    "$1<em>$2</em>",
  );
  // Italic _text_ (word-boundary safe so snake_case is preserved)
  out = out.replace(
    /(^|[^\w])_([^_\n]+?)_(?=[^\w]|$)/g,
    "$1<em>$2</em>",
  );
  return restoreTokens(out, tokens);
};

const restoreTokens = (text: string, tokens: string[]): string => {
  let prev = text;
  for (let pass = 0; pass < 4; pass++) {
    const next = prev.replace(/\u0000EMTOK(\d+)\u0000/g, (_m, i: string) => {
      return tokens[Number(i)] ?? "";
    });
    if (next === prev) break;
    prev = next;
  }
  return prev;
};

const replaceMarkdownMedia = (
  input: string,
  replacer: (alt: string, src: string) => string,
): string => {
  let out = "";
  let i = 0;
  while (i < input.length) {
    const bang = input.indexOf("![", i);
    if (bang === -1) {
      out += input.slice(i);
      break;
    }
    let closeBracket = -1;
    let bracketDepth = 0;
    for (let j = bang + 1; j < input.length; j++) {
      const ch = input[j];
      if (ch === "\n") break;
      if (ch === "[") bracketDepth++;
      else if (ch === "]") {
        bracketDepth--;
        if (bracketDepth === 0) {
          closeBracket = j;
          break;
        }
      }
    }
    if (closeBracket === -1 || input[closeBracket + 1] !== "(") {
      out += input.slice(i, bang + 2);
      i = bang + 2;
      continue;
    }
    let closeParen = -1;
    let parenDepth = 0;
    for (let j = closeBracket + 1; j < input.length; j++) {
      const ch = input[j];
      if (ch === "\n") break;
      if (ch === "(") parenDepth++;
      else if (ch === ")") {
        parenDepth--;
        if (parenDepth === 0) {
          closeParen = j;
          break;
        }
      }
    }
    if (closeParen === -1) {
      out += input.slice(i, bang + 2);
      i = bang + 2;
      continue;
    }
    out += input.slice(i, bang);
    const alt = input.slice(bang + 2, closeBracket);
    const src = input.slice(closeBracket + 2, closeParen);
    out += replacer(alt, src);
    i = closeParen + 1;
  }
  return out;
};

const replaceMarkdownLinks = (
  input: string,
  replacer: (label: string, href: string) => string,
): string => {
  let out = "";
  let i = 0;
  while (i < input.length) {
    const openBracket = input.indexOf("[", i);
    if (openBracket === -1) {
      out += input.slice(i);
      break;
    }
    // Find matching closing bracket on the same line
    let closeBracket = -1;
    let bracketDepth = 0;
    for (let j = openBracket; j < input.length; j++) {
      const ch = input[j];
      if (ch === "\n") break;
      if (ch === "[") bracketDepth++;
      else if (ch === "]") {
        bracketDepth--;
        if (bracketDepth === 0) {
          closeBracket = j;
          break;
        }
      }
    }
    if (closeBracket === -1 || input[closeBracket + 1] !== "(") {
      out += input.slice(i, openBracket + 1);
      i = openBracket + 1;
      continue;
    }
    // Find matching closing paren on the same line, allowing nested parens
    let closeParen = -1;
    let parenDepth = 0;
    for (let j = closeBracket + 1; j < input.length; j++) {
      const ch = input[j];
      if (ch === "\n") break;
      if (ch === "(") parenDepth++;
      else if (ch === ")") {
        parenDepth--;
        if (parenDepth === 0) {
          closeParen = j;
          break;
        }
      }
    }
    if (closeParen === -1) {
      out += input.slice(i, openBracket + 1);
      i = openBracket + 1;
      continue;
    }
    out += input.slice(i, openBracket);
    const label = input.slice(openBracket + 1, closeBracket);
    const href = input.slice(closeBracket + 2, closeParen);
    out += replacer(label, href);
    i = closeParen + 1;
  }
  return out;
};

const FENCE_RE = /^(`{3,}|~{3,})/;
const HEADING_RE = /^(#{1,4})\s+(.+?)\s*#*\s*$/;
const HR_RE = /^(?:[-*_]\s*){3,}$/;
const BLOCKQUOTE_RE = /^>\s?(.*)$/;
const UL_RE = /^(\s*)[-*+]\s+(.*)$/;
const OL_RE = /^(\s*)\d+\.\s+(.*)$/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{3,}:?(?:\s*\|\s*:?-{3,}:?)*\s*\|?\s*$/;

const isTableStart = (lines: string[], idx: number): boolean => {
  if (idx + 1 >= lines.length) return false;
  const header = lines[idx];
  const sep = lines[idx + 1];
  return header.includes("|") && TABLE_SEP_RE.test(sep);
};

const parseTableRow = (line: string): string[] => {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  return trimmed.split("|").map((cell) => cell.trim());
};

const isBlockOpener = (lines: string[], idx: number): boolean => {
  const line = lines[idx];
  if (!line.trim()) return true;
  if (FENCE_RE.test(line.trim())) return true;
  if (HEADING_RE.test(line.trim())) return true;
  if (HR_RE.test(line.trim())) return true;
  if (BLOCKQUOTE_RE.test(line)) return true;
  if (UL_RE.test(line) || OL_RE.test(line)) return true;
  if (isTableStart(lines, idx)) return true;
  return false;
};

const renderBlocks = (
  markdown: string,
  options: EmailMarkdownOptions,
): string => {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Array<{ kind: string; html: (isFirst: boolean, isLast: boolean) => string }> = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    const fenceMatch = FENCE_RE.exec(trimmed);
    if (fenceMatch) {
      const fenceChar = fenceMatch[1][0];
      const fenceLen = fenceMatch[1].length;
      const closeRe = new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`);
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !closeRe.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // consume closing fence
      const escapedCode = escapeHtml(codeLines.join("\n"));
      blocks.push({
        kind: "pre",
        html: (_isFirst, isLast) =>
          `<pre style="margin:0 0 ${isLast ? "0" : "12px"};padding:12px 14px;background:#f5f5f5;border:1px solid #e5e5e5;border-radius:8px;overflow-x:auto;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:12px;line-height:1.55;color:#171717;white-space:pre-wrap;word-break:break-word;"><code>${escapedCode}</code></pre>`,
      });
      continue;
    }

    // Heading
    const headingMatch = HEADING_RE.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = renderInline(headingMatch[2], options);
      blocks.push({
        kind: `h${level}`,
        html: (isFirst, isLast) => {
          const mb = isLast ? "0" : level === 1 ? "10px" : "6px";
          if (level === 1) {
            return `<h2 style="margin:${isFirst ? "0" : "18px"} 0 ${mb};font-size:17px;line-height:1.35;font-weight:600;color:#0a0a0a;">${content}</h2>`;
          }
          if (level === 2) {
            return `<h3 style="margin:${isFirst ? "0" : "16px"} 0 ${mb};font-size:11px;line-height:1.4;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;color:#737373;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;">${content}</h3>`;
          }
          return `<h4 style="margin:${isFirst ? "0" : "14px"} 0 ${mb};font-size:15px;line-height:1.4;font-weight:600;color:#171717;">${content}</h4>`;
        },
      });
      i++;
      continue;
    }

    // Horizontal rule
    if (HR_RE.test(trimmed)) {
      blocks.push({
        kind: "hr",
        html: (_isFirst, isLast) =>
          `<hr style="border:none;border-top:1px solid #e5e5e5;margin:16px 0 ${isLast ? "0" : "16px"};">`,
      });
      i++;
      continue;
    }

    // Blockquote
    if (BLOCKQUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && BLOCKQUOTE_RE.test(lines[i])) {
        const m = BLOCKQUOTE_RE.exec(lines[i])!;
        quoteLines.push(m[1]);
        i++;
      }
      const inner = renderBlocks(quoteLines.join("\n"), options);
      blocks.push({
        kind: "blockquote",
        html: (_isFirst, isLast) =>
          `<blockquote style="margin:0 0 ${isLast ? "0" : "12px"};padding:2px 0 2px 14px;border-left:2px solid #d4d4d4;color:#525252;">${inner}</blockquote>`,
      });
      continue;
    }

    // GFM Table
    if (isTableStart(lines, i)) {
      const headers = parseTableRow(lines[i]);
      i += 2; // skip header & separator
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        rows.push(parseTableRow(lines[i]));
        i++;
      }
      const headerHtml = headers
        .map(
          (cell) =>
            `<th style="text-align:left;padding:7px 10px;border-bottom:1px solid #e5e5e5;font-size:12px;font-weight:600;color:#525252;background:#fafafa;">${renderInline(cell, options)}</th>`,
        )
        .join("");
      const bodyHtml = rows
        .map((row, rIdx) => {
          const border =
            rIdx === rows.length - 1 ? "" : "border-bottom:1px solid #f0f0f0;";
          const cells = headers
            .map(
              (_h, cIdx) =>
                `<td style="padding:7px 10px;${border}font-size:13px;color:#262626;vertical-align:top;">${renderInline(row[cIdx] ?? "", options)}</td>`,
            )
            .join("");
          return `<tr>${cells}</tr>`;
        })
        .join("");
      blocks.push({
        kind: "table",
        html: (_isFirst, isLast) =>
          `<table role="presentation" style="width:100%;border-collapse:collapse;margin:0 0 ${isLast ? "0" : "14px"};border:1px solid #e5e5e5;border-radius:8px;overflow:hidden;"><thead><tr>${headerHtml}</tr></thead><tbody>${bodyHtml}</tbody></table>`,
      });
      continue;
    }

    // Unordered or ordered list
    const ulMatch = UL_RE.exec(line);
    const olMatch = !ulMatch ? OL_RE.exec(line) : null;
    if (ulMatch || olMatch) {
      const isOrdered = Boolean(olMatch);
      const itemRe = isOrdered ? OL_RE : UL_RE;
      const items: string[] = [];
      while (i < lines.length) {
        const m = itemRe.exec(lines[i]);
        if (!m) break;
        const itemLines = [m[2]];
        i++;
        // Gather indented continuation lines
        while (
          i < lines.length &&
          lines[i].trim() &&
          /^\s{2,}/.test(lines[i]) &&
          !UL_RE.test(lines[i]) &&
          !OL_RE.test(lines[i])
        ) {
          itemLines.push(lines[i].trim());
          i++;
        }
        items.push(
          itemLines.map((l) => renderInline(l, options)).join("<br>"),
        );
      }
      const tag = isOrdered ? "ol" : "ul";
      blocks.push({
        kind: tag,
        html: (_isFirst, isLast) => {
          const liHtml = items
            .map(
              (item, idx) =>
                `<li style="margin:0 0 ${idx === items.length - 1 ? "0" : "6px"};line-height:1.6;">${item}</li>`,
            )
            .join("");
          return `<${tag} style="margin:0 0 ${isLast ? "0" : "12px"};padding-left:20px;color:#262626;">${liHtml}</${tag}>`;
        },
      });
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (i < lines.length && lines[i].trim()) {
      if (paraLines.length > 0 && isBlockOpener(lines, i)) break;
      paraLines.push(lines[i]);
      i++;
    }
    const paraHtml = paraLines
      .map((l) => renderInline(l, options))
      .join("<br>");
    blocks.push({
      kind: "p",
      html: (_isFirst, isLast) =>
        `<p style="margin:0 0 ${isLast ? "0" : "12px"};line-height:1.6;color:#262626;">${paraHtml}</p>`,
    });
  }

  return blocks
    .map((b, idx) => b.html(idx === 0, idx === blocks.length - 1))
    .join("");
};

export const renderEmailMarkdown = (
  markdown: string,
  options: EmailMarkdownOptions = {},
): string => {
  const normalized = normalizeAgentMarkdown(markdown);
  const prepared = options.issueUrlForNumber
    ? rewriteIssueRefs(normalized)
    : normalized;
  return renderBlocks(prepared, options);
};
