import { DIAGRAM_LANG_RE, parseDiagramBlock } from "./diagramSpec";
import { normalizeAgentMarkdown } from "./markdownNormalize";
import { MODEL_LANG_RE } from "./modelSpec";
import { parseWidgetBlock } from "./widgetSpec";

const WIDGET_LANG_RE = /^language-(widget|safescript-widget|metric)$/i;
const FENCE_OPEN_RE = /^(`{3,}|~{3,})\s*([^\s`~]*)\s*$/;
const HEADING_RE = /^(#{2,6})\s+(.+?)\s*#*$/;
const HR_RE = /^(-{3,}|\*{3,}|_{3,})$/;

export type DashboardCardKind = "widget" | "diagram" | "model";
export type DashboardCardSize = "compact" | "standard" | "wide";

export interface DashboardCardItem {
  kind: "card";
  cardKind: DashboardCardKind;
  size: DashboardCardSize;
  rawCode: string;
  /** Optional heading (and short caption) folded into a titled-card grid cell. */
  headingMarkdown?: string;
}

export type DashboardSection =
  | {
      kind: "prose";
      markdown: string;
    }
  | {
      kind: "grid";
      layout: "kpi" | "cards";
      items: DashboardCardItem[];
    };

export interface DashboardLayout {
  sections: DashboardSection[];
  cardCount: number;
  hasWideCard: boolean;
  /** True when the dashboard benefits from expanding past the prose reading width. */
  isWide: boolean;
}

type RawBlock =
  | DashboardCardItem
  | { kind: "heading"; level: number; markdown: string }
  | { kind: "divider"; markdown: string }
  | { kind: "prose"; markdown: string };

const classifyFenceLanguage = (info: string): DashboardCardKind | null => {
  const token = info.trim().split(/\s+/)[0] ?? "";
  if (!token) return null;
  const lang = `language-${token}`;
  if (WIDGET_LANG_RE.test(lang)) return "widget";
  if (DIAGRAM_LANG_RE.test(lang)) return "diagram";
  if (MODEL_LANG_RE.test(lang)) return "model";
  return null;
};

const stripJsComments = (code: string): string =>
  code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const countSafescriptTableColumns = (cleanCode: string): number | "dynamic" | 0 => {
  const colIdx = cleanCode.search(/\bcolumns\s*:/);
  if (colIdx === -1) return 0;
  const afterColon = cleanCode.slice(colIdx).replace(/^columns\s*:\s*/, "");
  if (!afterColon.startsWith("[")) return "dynamic";

  let depth = 0;
  let objCount = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escaped = false;

  for (let i = 0; i < afterColon.length; i += 1) {
    const ch = afterColon[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inSingle || inDouble || inTemplate) {
      if (ch === "\\") {
        escaped = true;
      } else if (inSingle && ch === "'") {
        inSingle = false;
      } else if (inDouble && ch === '"') {
        inDouble = false;
      } else if (inTemplate && ch === "`") {
        inTemplate = false;
      }
      continue;
    }
    if (ch === "'") {
      inSingle = true;
    } else if (ch === '"') {
      inDouble = true;
    } else if (ch === "`") {
      inTemplate = true;
    } else if (ch === "[") {
      depth += 1;
    } else if (ch === "]") {
      depth -= 1;
      if (depth === 0) break;
    } else if (ch === "{" && depth === 1) {
      objCount += 1;
    }
  }

  return objCount > 0 ? objCount : "dynamic";
};

export const inferWidgetCardSize = (rawCode: string): DashboardCardSize => {
  const parsed = parseWidgetBlock(rawCode);
  if (parsed.kind === "static") {
    const { chart, columns } = parsed.data;
    if (chart === "none" || chart === "progress") return "compact";
    if (chart === "table" && (columns?.length ?? 0) >= 4) return "wide";
    return "standard";
  }

  const clean = stripJsComments(parsed.code);
  const hasTableChart = /\bchart\s*:\s*["']table["']/.test(clean);
  if (hasTableChart) {
    const colCount = countSafescriptTableColumns(clean);
    if (colCount === "dynamic" || colCount >= 4) return "wide";
    return "standard";
  }

  const hasRichChart =
    /\bchart\s*:\s*["'](?:line|bar|funnel)["']/.test(clean) ||
    /\b(?:series|lines|rows)\s*:/.test(clean);

  if (/\bchart\s*:\s*["']progress["']/.test(clean) && !hasRichChart) {
    return "compact";
  }
  if (/\bchart\s*:\s*["']none["']/.test(clean) && !hasRichChart) {
    return "compact";
  }
  return "standard";
};

const inferDiagramCardSize = (rawCode: string): DashboardCardSize => {
  const parsed = parseDiagramBlock(rawCode);
  const firstMeaningful =
    parsed.code
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l.length > 0 && !l.startsWith("%%")) ?? "";
  if (
    /^(?:flowchart|graph)\s+(?:LR|RL)\b/i.test(firstMeaningful) ||
    /^sequenceDiagram\b/i.test(firstMeaningful)
  ) {
    return "wide";
  }
  return "standard";
};

const inferCardSize = (
  cardKind: DashboardCardKind,
  rawCode: string,
): DashboardCardSize => {
  if (cardKind === "widget") return inferWidgetCardSize(rawCode);
  if (cardKind === "diagram") return inferDiagramCardSize(rawCode);
  return "standard";
};

const isShortCaptionProse = (markdown: string): boolean => {
  const trimmed = markdown.trim();
  if (!trimmed || trimmed.length > 180) return false;
  if (trimmed.includes("\n\n")) return false;
  const lines = trimmed.split("\n").map((l) => l.trim());
  if (lines.length > 2) return false;
  return lines.every(
    (line) =>
      !/^(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|>\s|\||`{3}|~{3}|!\[)/.test(line),
  );
};

const tokenizeDashboardMarkdown = (markdown: string): RawBlock[] => {
  const normalized = normalizeAgentMarkdown(markdown).replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const blocks: RawBlock[] = [];

  let proseLines: string[] = [];
  const flushProse = () => {
    const joined = proseLines.join("\n").trim();
    proseLines = [];
    if (joined) {
      blocks.push({ kind: "prose", markdown: joined });
    }
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    const fenceOpen = trimmed.match(FENCE_OPEN_RE);
    if (fenceOpen) {
      const fenceChar = fenceOpen[1][0];
      const fenceLen = fenceOpen[1].length;
      const info = fenceOpen[2] ?? "";
      const cardKind = classifyFenceLanguage(info);

      // Find closing fence
      let endIdx = i + 1;
      let closed = false;
      while (endIdx < lines.length) {
        const closeTrim = lines[endIdx].trim();
        if (
          closeTrim.startsWith(fenceChar.repeat(fenceLen)) &&
          new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`).test(closeTrim)
        ) {
          closed = true;
          break;
        }
        endIdx += 1;
      }

      if (cardKind && closed) {
        flushProse();
        const rawCode = lines.slice(i + 1, endIdx).join("\n");
        blocks.push({
          kind: "card",
          cardKind,
          size: inferCardSize(cardKind, rawCode),
          rawCode,
        });
        i = endIdx + 1;
        continue;
      }

      // Non-card fenced code block (or unclosed fence) stays part of prose
      const sliceEnd = closed ? endIdx + 1 : lines.length;
      for (let k = i; k < sliceEnd; k += 1) {
        proseLines.push(lines[k]);
      }
      i = sliceEnd;
      continue;
    }

    if (HEADING_RE.test(trimmed)) {
      flushProse();
      const match = trimmed.match(HEADING_RE)!;
      blocks.push({
        kind: "heading",
        level: match[1].length,
        markdown: trimmed,
      });
      i += 1;
      continue;
    }

    if (trimmed && HR_RE.test(trimmed)) {
      flushProse();
      blocks.push({ kind: "divider", markdown: trimmed });
      i += 1;
      continue;
    }

    proseLines.push(line);
    i += 1;
  }

  flushProse();
  return blocks;
};

/**
 * Folds runs of 2+ consecutive individually-titled single cards
 * (e.g. `## Metric A` + widget A, `## Metric B` + widget B) into card items
 * with `headingMarkdown` attached so they flow side by side on wide screens.
 * Section headings followed by 2+ cards stay full-width section headers.
 */
const foldTitledCardRuns = (blocks: RawBlock[]): RawBlock[] => {
  const result: RawBlock[] = [];
  let i = 0;

  while (i < blocks.length) {
    const startBlock = blocks[i];
    if (startBlock.kind !== "heading") {
      result.push(startBlock);
      i += 1;
      continue;
    }

    const level = startBlock.level;
    const runCards: DashboardCardItem[] = [];
    let cursor = i;

    while (cursor < blocks.length) {
      const h = blocks[cursor];
      if (h.kind !== "heading" || h.level !== level) break;

      let nextIdx = cursor + 1;
      let caption: string | null = null;
      const maybeCaption = blocks[nextIdx];
      if (
        maybeCaption &&
        maybeCaption.kind === "prose" &&
        isShortCaptionProse(maybeCaption.markdown)
      ) {
        caption = maybeCaption.markdown;
        nextIdx += 1;
      }

      if (nextIdx >= blocks.length || blocks[nextIdx].kind !== "card") break;
      const card = blocks[nextIdx] as DashboardCardItem;

      // If this heading actually introduces 2+ cards, treat it as a full-width section heading.
      if (nextIdx + 1 < blocks.length && blocks[nextIdx + 1].kind === "card") {
        break;
      }

      runCards.push({
        ...card,
        headingMarkdown: caption ? `${h.markdown}\n\n${caption}` : h.markdown,
      });
      cursor = nextIdx + 1;
    }

    if (runCards.length >= 2) {
      result.push(...runCards);
      i = cursor;
    } else {
      result.push(startBlock);
      i += 1;
    }
  }

  return result;
};

const emitCardRun = (
  cards: DashboardCardItem[],
  sections: DashboardSection[],
) => {
  if (cards.length === 0) return;

  let i = 0;
  let pendingStandard: DashboardCardItem[] = [];
  const flushStandard = () => {
    if (pendingStandard.length === 0) return;
    sections.push({
      kind: "grid",
      layout: "cards",
      items: pendingStandard,
    });
    pendingStandard = [];
  };

  while (i < cards.length) {
    if (cards[i].size === "compact" && !cards[i].headingMarkdown) {
      let j = i;
      while (
        j < cards.length &&
        cards[j].size === "compact" &&
        !cards[j].headingMarkdown
      ) {
        j += 1;
      }
      if (j - i >= 2) {
        flushStandard();
        sections.push({
          kind: "grid",
          layout: "kpi",
          items: cards.slice(i, j),
        });
        i = j;
        continue;
      }
    }

    pendingStandard.push(cards[i]);
    i += 1;
  }

  flushStandard();
};

export const parseDashboardLayout = (markdown: string): DashboardLayout => {
  if (!markdown.trim()) {
    return { sections: [], cardCount: 0, hasWideCard: false, isWide: false };
  }

  const rawBlocks = foldTitledCardRuns(tokenizeDashboardMarkdown(markdown));
  const sections: DashboardSection[] = [];
  let proseParts: string[] = [];
  let cardRun: DashboardCardItem[] = [];
  let cardCount = 0;
  let hasWideCard = false;

  const flushProse = () => {
    if (proseParts.length === 0) return;
    sections.push({
      kind: "prose",
      markdown: proseParts.join("\n\n"),
    });
    proseParts = [];
  };

  const flushCards = () => {
    if (cardRun.length === 0) return;
    emitCardRun(cardRun, sections);
    cardRun = [];
  };

  for (const block of rawBlocks) {
    if (block.kind === "card") {
      flushProse();
      cardRun.push(block);
      cardCount += 1;
      if (block.size === "wide") hasWideCard = true;
    } else {
      flushCards();
      proseParts.push(block.markdown);
    }
  }

  flushProse();
  flushCards();

  return {
    sections,
    cardCount,
    hasWideCard,
    isWide: cardCount >= 2 || hasWideCard,
  };
};

export const getDashboardGridClass = (
  section: Extract<DashboardSection, { kind: "grid" }>,
): string => {
  if (section.layout === "kpi") {
    const n = section.items.length;
    if (n === 2) return "grid grid-cols-1 sm:grid-cols-2 gap-4 lg:gap-5";
    if (n === 3 || n === 6) {
      return "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 lg:gap-5";
    }
    return "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 lg:gap-5";
  }

  const regularCount = section.items.filter((i) => i.size !== "wide").length;
  if (section.items.length <= 1) {
    return "grid grid-cols-1 gap-4 lg:gap-5";
  }
  if (regularCount === 2 || regularCount === 4 || section.items.length === 2) {
    return "grid grid-cols-1 lg:grid-cols-2 gap-4 lg:gap-5";
  }
  return "grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-4 lg:gap-5";
};
